import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { applyOptimizationProposal, proposeOptimizations } from '../../engine';
import type { OptimizationSnapshotSummary } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { num, rub, withSheetIdentity } from './model';
import { ErrorMessage, Provisional, TableRegion } from './primitives';

export function OptimizerPanel(props: MetricsViewProps & { stale?: boolean; onClose(): void; onStatus(message: string): void }) {
  const [previewSheet, setPreviewSheet] = useState(props.sheet);
  const changed = previewSheet !== props.sheet;
  const previewStale = !!props.stale || changed;
  const proposals = useMemo(() => props.stale ? [] : proposeOptimizations(previewSheet), [previewSheet, props.stale]);
  const [selected, setSelected] = useState(proposals[0]?.id ?? 'pei_batch_1');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setConfirmed(false); }, [props.sheet, props.stale]);
  const proposal = proposals.find(item => item.id === selected);
  const blocked = previewStale || !proposal?.applicable || !confirmed || props.readOnly || busy;
  const apply = async (newSheet: boolean) => {
    if (blocked || !proposal || (newSheet && props.project.sheets.length >= 30)) return;
    if (!newSheet && !window.confirm('Применить оптимизацию к текущему листу? Действие можно отменить через «Правка → Отменить».')) return;
    setBusy(true); setError('');
    try {
      const next = applyOptimizationProposal(props.sheet, proposal.id, crypto.randomUUID(), newSheet ? `${props.sheet.name} — улучшение` : props.sheet.name);
      if (newSheet) { await props.onAddSheet(next); await props.onSetBaseline(props.sheet.id); props.onSheetChange(next.id); }
      else await props.onEdit(sheet => Object.assign(sheet, withSheetIdentity(next, sheet)), props.editScope);
      props.onStatus(newSheet ? 'Создан новый лист для сравнения оптимизации.' : 'Оптимизация применена. Правку можно отменить.'); props.onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось применить предложение.'); }
    finally { setBusy(false); }
  };
  const rows: { label: string; key: keyof OptimizationSnapshotSummary; money?: boolean; unit?: string }[] = [
    { label: 'Годный выпуск', key: 'effectiveValidOutput', unit: 'шт' }, { label: 'ВПП первой годной единицы', key: 'simulatedVppSec', unit: 'с' },
    { label: 'Критический путь (нижняя оценка)', key: 'criticalPathLowerBoundSec', unit: 'с' }, { label: 'Загрузка узкого места', key: 'bottleneckLoadPct', unit: '%' },
    { label: 'Число рабочих мест', key: 'stationCount' }, { label: 'Себестоимость', key: 'unitCostRub', money: true }, { label: 'Прибыль', key: 'profitRub', money: true },
  ];
  const entityName = (id: string) => [...previewSheet.nodes, ...previewSheet.groups].find(item => item.id === id)?.title ?? 'Объект';
  const edgeChanges = proposal?.proposedSheet.edges.flatMap(edge => { const before = previewSheet.edges.find(item => item.id === edge.id); return before && edge.batchSize !== before.batchSize ? [`Переход ${entityName(edge.from)} → ${entityName(edge.to)}: партия ${num(before.batchSize)} → ${num(edge.batchSize)} шт`] : []; }) ?? [];
  return <Dialog title="Предложить оптимизацию" onClose={() => { if (!busy) props.onClose(); }} wide busy={busy}><div className="mx-optimizer"><Provisional /><p>Прогноз модели до и после изменения. Производственную выполнимость нужно подтвердить до применения.</p><ErrorMessage error={error} />
    {props.stale ? <p className="ui-alert ui-alert--warning" role="alert">Завершите числовой ввод или отмените черновик клавишей Escape перед просмотром и применением оптимизации.</p> : <label className="ui-field">Предложение<select value={selected} disabled={busy} onChange={event => { setSelected(event.target.value as typeof selected); setConfirmed(false); }}>{proposals.map(item => <option key={item.id} value={item.id}>{item.titleRu}</option>)}</select></label>}
    {changed && <p className="ui-alert ui-alert--warning" role="alert">Лист изменился. Согласие сброшено; предыдущий просмотр неактуален. <button type="button" disabled={props.stale || busy} onClick={() => { setPreviewSheet(props.sheet); setConfirmed(false); }}>Обновить просмотр</button></p>}
    {props.readOnly && <p className="ui-help">Только просмотр: роль не разрешает применять оптимизацию или создавать лист.</p>}
    {props.project.sheets.length >= 30 && <p className="ui-help">Достигнут предел 30 листов. Создание листа улучшения недоступно.</p>}
    {proposal && <><h2>{proposal.titleRu}</h2><p>{proposal.descriptionRu}</p><h3>Условия и ограничения</h3><ul>{proposal.preconditionsRu.map((item, index) => <li key={index}>{item}</li>)}{proposal.warningsRu.map((item, index) => <li key={`warning-${index}`}>{item}</li>)}</ul>
      <TableRegion label="Предпросмотр оптимизации Было Стало"><table><caption>{previewStale ? 'Неактуальный просмотр' : 'Прогноз изменения'} · {previewSheet.name}</caption><thead><tr><th scope="col">Показатель</th><th scope="col">До</th><th scope="col">После</th><th scope="col">Изменение</th></tr></thead><tbody>{rows.map(row => { const before = proposal.before[row.key], after = proposal.after[row.key]; const delta = typeof before === 'number' && typeof after === 'number' ? after - before : null; return <tr key={row.key}><th scope="row">{row.label}</th>{[before, after, delta].map((value, index) => <td key={index}>{row.money ? rub(typeof value === 'number' ? value : null) : num(typeof value === 'number' ? value : null)} {row.unit}</td>)}</tr>; })}<tr><th scope="row">Узкое место</th><td>{proposal.before.bottleneckTitle ?? '—'}</td><td>{proposal.after.bottleneckTitle ?? '—'}</td><td>—</td></tr></tbody></table></TableRegion>
      <h3>Состав изменений</h3>{edgeChanges.length > 0 && <ul>{edgeChanges.map(text => <li key={text}>{text}</li>)}</ul>}
      {!!proposal.movedSteps.length && <ul>{proposal.movedSteps.map(move => <li key={move.stepId}>{move.stepTitle}: {move.fromStationCode} → {move.toStationCode}, {num(move.durationSec)} с</li>)}</ul>}
      {!edgeChanges.length && !proposal.movedSteps.length && <p>Изменений для безопасного применения нет.</p>}
      <label className="checkbox mx-feasibility"><input type="checkbox" checked={confirmed && !previewStale} disabled={previewStale || !proposal.applicable || props.readOnly || busy} onChange={event => setConfirmed(event.target.checked)} /> Подтверждаю технологическую выполнимость и проверку условий предложения</label>
      <div className="mx-toolbar"><button type="button" className="ui-button--primary" disabled={blocked || props.project.sheets.length >= 30} onClick={() => void apply(true)}>Создать новый лист</button><button type="button" disabled={blocked} onClick={() => void apply(false)}>Применить к текущему листу</button></div>
      {!proposal.applicable && <p className="ui-alert">В текущих условиях безопасное предложение недоступно. Проверьте диагностику и параметры процесса; исходный лист не изменён. <button type="button" onClick={props.onBack}>Открыть исходные данные</button></p>}</>}
  </div></Dialog>;
}
