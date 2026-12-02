import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { applyOptimizationProposal, proposeOptimizations } from '../../engine';
import type { OptimizationSnapshotSummary } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { num, rub, withSheetIdentity } from './model';
import { ErrorMessage, Provisional, TableRegion } from './primitives';

export function OptimizerPanel(props: MetricsViewProps & { stale?: boolean; onClose(): void; onStatus(message: string): void }) {
  const proposals = useMemo(() => props.stale ? [] : proposeOptimizations(props.sheet), [props.sheet, props.stale]);
  const [selected, setSelected] = useState(proposals[0]?.id ?? 'pei_batch_1');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setConfirmed(false); }, [props.sheet, props.stale]);
  const proposal = proposals.find(item => item.id === selected);
  const apply = async (newSheet: boolean) => {
    if (props.stale || !proposal?.applicable || !confirmed || props.readOnly || busy) return;
    if (!newSheet && !window.confirm('Применить оптимизацию к текущему листу? Действие можно отменить через «Правка → Отменить».')) return;
    setBusy(true); setError('');
    try {
      const next = applyOptimizationProposal(props.sheet, proposal.id, crypto.randomUUID(),
        newSheet ? `${props.sheet.name} — улучшение` : props.sheet.name);
      if (newSheet) { await props.onAddSheet(next); await props.onSetBaseline(props.sheet.id); props.onSheetChange(next.id); }
      else await props.onEdit(sheet => Object.assign(sheet, withSheetIdentity(next, sheet)));
      props.onStatus(newSheet ? 'Создан новый лист для сравнения оптимизации.' : 'Оптимизация применена. Правку можно отменить.'); props.onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось применить предложение.'); }
    finally { setBusy(false); }
  };
  const rows: { label: string; key: keyof OptimizationSnapshotSummary; money?: boolean; unit?: string }[] = [
    { label: 'Годный выпуск', key: 'effectiveValidOutput', unit: 'шт' }, { label: 'ВПП первой годной единицы', key: 'simulatedVppSec', unit: 'с' },
    { label: 'Критический путь (нижняя оценка)', key: 'criticalPathLowerBoundSec', unit: 'с' }, { label: 'Загрузка узкого места', key: 'bottleneckLoadPct', unit: '%' },
    { label: 'Число рабочих мест', key: 'stationCount' }, { label: 'Себестоимость', key: 'unitCostRub', money: true }, { label: 'Прибыль', key: 'profitRub', money: true },
  ];
  return <Dialog title="Предложить оптимизацию" onClose={props.onClose} wide><div className="mx-optimizer"><Provisional /><p>Предложения пересчитываются тем же ядром. Производственную выполнимость нужно подтвердить до применения.</p><ErrorMessage error={error} />
    {props.stale ? <p className="mx-alert" role="alert">Завершите числовой ввод или отмените черновик клавишей Escape перед просмотром и применением оптимизации.</p> : <label>Предложение<select value={selected} onChange={event => { setSelected(event.target.value as typeof selected); setConfirmed(false); }}>{proposals.map(item => <option key={item.id} value={item.id}>{item.titleRu}</option>)}</select></label>}
    {proposal && <><h2>{proposal.titleRu}</h2><p>{proposal.descriptionRu}</p><h3>Условия</h3><ul>{proposal.preconditionsRu.map((item, index) => <li key={index}>{item}</li>)}</ul><ul className="mx-warnings">{proposal.warningsRu.map((item, index) => <li key={index}>{item}</li>)}</ul>
      <TableRegion label="Предпросмотр оптимизации Было Стало"><table><thead><tr><th scope="col">Показатель</th><th scope="col">Было</th><th scope="col">Стало</th></tr></thead><tbody>{rows.map(row => <tr key={row.key}><th scope="row">{row.label}</th>{[proposal.before, proposal.after].map((value, index) => <td key={index}>{row.money ? rub(value[row.key] as number | null) : num(value[row.key] as number | null)} {row.unit}</td>)}</tr>)}<tr><th scope="row">Узкое место</th><td>{proposal.before.bottleneckTitle ?? '—'}</td><td>{proposal.after.bottleneckTitle ?? '—'}</td></tr></tbody></table></TableRegion>
      {!!proposal.movedSteps.length && <><h3>Переносимые шаги</h3><ul>{proposal.movedSteps.map(move => <li key={move.stepId}>{move.stepTitle}: {move.fromStationCode} → {move.toStationCode}, {num(move.durationSec)} с</li>)}</ul></>}
      <label className="mx-feasibility"><input type="checkbox" checked={confirmed} disabled={!proposal.applicable || props.readOnly} onChange={event => setConfirmed(event.target.checked)} /> Подтверждаю технологическую выполнимость и проверку условий предложения</label>
      <div className="mx-toolbar"><button type="button" className="primary" disabled={!proposal.applicable || !confirmed || props.readOnly || busy || props.project.sheets.length >= 30} onClick={() => void apply(true)}>Создать новый лист</button><button type="button" disabled={!proposal.applicable || !confirmed || props.readOnly || busy} onClick={() => void apply(false)}>Применить к текущему листу</button></div>
      {!proposal.applicable && <p className="mx-alert">В текущих условиях безопасное предложение недоступно. Исправьте диагностику или параметры процесса.</p>}</>}
  </div></Dialog>;
}
