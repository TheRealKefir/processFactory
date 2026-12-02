import { useMemo, useState } from 'react';
import { analyzeSheet } from '../../engine';
import type { ComputedShiftMark } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { financialAvailable, num, rub } from './model';
import { NumberField, TableRegion } from './primitives';

export function ShiftTab(props: MetricsViewProps & { stale: boolean }) {
  const { sheet, analysis, readOnly, onEdit, stale } = props;
  const [mode, setMode] = useState<'marks' | 'nzp'>('marks');
  const [showFasteners, setShowFasteners] = useState(true);
  const [newName, setNewName] = useState('');
  const [newFastener, setNewFastener] = useState(false);
  const minutes = sheet.shiftConfig.controlMarkMinutes ?? Array.from({ length: 10 }, (_, i) => (i + 1) * 2);
  const forecast = useMemo(() => sheet.shiftConfig.marksMode === 'manual'
    ? analyzeSheet({ ...sheet, shiftConfig: { ...sheet.shiftConfig, marksMode: 'auto' } }).marks : analysis.marks,
  [sheet, analysis.marks]);
  const markValue = (minute: number) => sheet.manualMarks.find(mark => mark.minute === minute);
  const planValue = (minute: number) => sheet.shiftConfig.planProfile === 'custom'
    ? sheet.shiftConfig.customPlanByMinute?.[minute] : Math.round(sheet.shiftConfig.targetOutput * minute / sheet.shiftConfig.durationMin);
  const changeMark = (minute: number, field: 'plan' | 'fact' | 'reason', value: number | string) => onEdit(next => {
    let mark = next.manualMarks.find(item => item.minute === minute);
    if (!mark) { mark = { minute, plan: planValue(minute) ?? Number.NaN, fact: Number.NaN, reason: '' }; next.manualMarks.push(mark); next.manualMarks.sort((a, b) => a.minute - b.minute); }
    if (field === 'reason') mark.reason = String(value); else mark[field] = Number(value);
  });
  const displayedMarks: ComputedShiftMark[] = sheet.shiftConfig.marksMode === 'manual'
    ? sheet.manualMarks.filter(mark => Number.isFinite(mark.fact) && Number.isFinite(mark.plan)).map(mark => ({ ...mark, deviation: mark.fact - mark.plan })) : analysis.marks;
  const maxY = Math.max(1, sheet.shiftConfig.targetOutput, ...displayedMarks.flatMap(mark => [mark.plan, mark.fact]), ...forecast.map(mark => mark.fact));
  const line = (marks: readonly ComputedShiftMark[], key: 'plan' | 'fact') => marks.filter(mark => Number.isFinite(mark[key]))
    .map(mark => `${40 + mark.minute / sheet.shiftConfig.durationMin * 620},${210 - mark[key] / maxY * 180}`).join(' ');
  const inventoryAvailable = !stale && financialAvailable(analysis);
  return <div className="mx-shift">
    <div className="mx-toolbar" aria-label="Подрежим производственного анализа"><button type="button" aria-pressed={mode === 'marks'} onClick={() => setMode('marks')}>Хронометраж</button><button type="button" aria-pressed={mode === 'nzp'} onClick={() => setMode('nzp')}>Запасы (НЗП)</button></div>
    <section hidden={mode !== 'marks'}><h2>Производственный анализ: план и факт</h2>
      <label className="mx-inline-field">Источник отметок <select value={sheet.shiftConfig.marksMode} disabled={readOnly} onChange={event => { const value = event.currentTarget.value as 'auto' | 'manual'; void onEdit(next => { next.shiftConfig.marksMode = value; }); }}><option value="auto">Авто-расчёт симуляции</option><option value="manual">Ручной ввод с бланка</option></select></label>
      <p>{sheet.shiftConfig.marksMode === 'manual' ? 'Факт вводится с бланка. Прогноз показан отдельно и не заменяет неполные отметки.' : 'Сценарный прогноз по конечному запасу склада. Это не производственный замер.'}</p>
      {sheet.shiftConfig.marksMode === 'manual' && analysis.effectiveValidOutput === null && <p className="mx-alert">Ручные данные неполны или немонотонны. Заполните отметки, включая конец смены {num(sheet.shiftConfig.durationMin)} мин.</p>}
      <svg className="mx-line-chart" viewBox="0 0 700 245" role="img" aria-label="План и факт выпуска. Числовые значения доступны в таблице ниже.">
        <line x1="40" y1="210" x2="660" y2="210" className="mx-chart-axis" /><line x1="40" y1="30" x2="40" y2="210" className="mx-chart-axis" />
        <text x="4" y="34">{num(maxY)} шт</text><text x="12" y="214">0</text><text x="605" y="237">{num(sheet.shiftConfig.durationMin)} мин</text>
        <polyline points={line(forecast, 'plan')} fill="none" className="mx-plan-line" />
        {!stale && <polyline points={line(displayedMarks, 'fact')} fill="none" className="mx-fact-line" />}
        {sheet.shiftConfig.marksMode === 'manual' && !stale && <polyline points={line(forecast, 'fact')} fill="none" className="mx-forecast-line" />}
      </svg>
      <p className="mx-chart-legend"><span className="mx-plan-key">План</span><span className="mx-fact-key">{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : 'Прогноз'}</span>{sheet.shiftConfig.marksMode === 'manual' && <span>Пунктир: отдельный прогноз</span>}</p>
      <TableRegion label="Отметки смены: план, факт и причины"><table className={sheet.shiftConfig.marksMode === 'manual' ? 'mx-manual-marks' : undefined}><thead><tr><th scope="col">Мин</th><th scope="col">План, шт</th><th scope="col">{sheet.shiftConfig.marksMode === 'manual' ? 'Факт, шт' : 'Прогноз, шт'}</th><th scope="col">Отклонение</th><th scope="col">Причина</th></tr></thead><tbody>
        {minutes.filter(minute => minute <= sheet.shiftConfig.durationMin).map(minute => {
          const manual = markValue(minute), automatic = analysis.marks.find(mark => mark.minute === minute);
          const row = sheet.shiftConfig.marksMode === 'manual' ? manual : automatic;
          return <tr key={minute}><th scope="row">{num(minute)}<span className="mx-mark-mobile-label"> мин</span></th><td>{sheet.shiftConfig.marksMode === 'manual'
            ? <NumberField label={`План на ${minute} мин`} value={manual?.plan ?? planValue(minute)} disabled={readOnly} onCommit={value => changeMark(minute, 'plan', value)} /> : num(automatic?.plan)}</td>
            <td>{sheet.shiftConfig.marksMode === 'manual' ? <NumberField label={`Факт на ${minute} мин`} value={manual?.fact} step={1} disabled={readOnly} onCommit={value => changeMark(minute, 'fact', value)} /> : num(stale ? null : automatic?.fact)}</td>
            <td><span className="mx-mark-mobile-label">Отклонение: </span>{num(stale || !row || !Number.isFinite(row.fact) || !Number.isFinite(row.plan) ? null : row.fact - row.plan)}</td>
            <td>{sheet.shiftConfig.marksMode === 'manual' ? <><label className="mx-mark-reason-field"><span className="mx-mark-mobile-label">Причина</span><input aria-label={`Причина на ${minute} мин`} disabled={readOnly} value={manual?.reason ?? ''} onChange={event => changeMark(minute, 'reason', event.target.value)} /></label><div className="mx-reason-chips">{['Ожидание', 'Брак', 'Переналадка'].map(reason => <button type="button" key={reason} disabled={readOnly} onClick={() => changeMark(minute, 'reason', reason)}>{reason}</button>)}</div></> : automatic?.reason || '—'}</td></tr>;
        })}</tbody></table></TableRegion>
      {sheet.shiftConfig.marksMode === 'manual' && <details><summary>Числовой сценарный прогноз отдельно от факта</summary><TableRegion label="Отдельный прогноз DES"><table><thead><tr><th scope="col">Минута</th><th scope="col">Прогноз годных</th></tr></thead><tbody>{forecast.map(mark => <tr key={mark.minute}><th scope="row">{num(mark.minute)}</th><td>{num(stale ? null : mark.fact)}</td></tr>)}</tbody></table></TableRegion></details>}
    </section>
    <section hidden={mode !== 'nzp'}><h2>Незавершённое производство</h2><p>Метизы видны отдельно и не входят в итоги количества, стоимости и себестоимости.</p>
      <div className="mx-toolbar"><label><input type="checkbox" checked={showFasteners} onChange={event => setShowFasteners(event.target.checked)} /> Показывать метизы</label><strong>Итого: {num(inventoryAvailable ? analysis.nzp.totalQtyWithoutFasteners : null)} шт · {rub(inventoryAvailable ? analysis.nzp.totalRubWithoutFasteners : null)}</strong></div>
      <TableRegion label="Бланк НЗП"><table><thead><tr><th scope="col">Позиция</th><th scope="col">Цена, ₽/шт</th><th scope="col">Начало, шт</th><th scope="col">Конец, шт</th><th scope="col">Сумма, ₽</th><th scope="col">Доля, %</th><th scope="col">Учёт</th></tr></thead><tbody>
        {sheet.nzpItems.filter(item => showFasteners || !item.isFastener).map(item => {
          const computed = analysis.nzp.items.find(value => value.id === item.id);
          return <tr key={item.id}><th scope="row"><input aria-label={`Название позиции ${item.name}`} disabled={readOnly} value={item.name} onChange={event => { const name = event.currentTarget.value; void onEdit(next => { next.nzpItems.find(value => value.id === item.id)!.name = name; }); }} /></th>
            {(['priceRub', 'qtyStart', 'qtyEnd'] as const).map(key => <td key={key}><NumberField label={`${{ priceRub: 'Цена', qtyStart: 'Начало', qtyEnd: 'Конец' }[key]}: ${item.name}`} fieldKey={`nzp:${item.id}:${key}`} value={item[key]} disabled={readOnly} onCommit={value => onEdit(next => { next.nzpItems.find(row => row.id === item.id)![key] = value; })} /></td>)}
            <td>{num(inventoryAvailable ? computed?.rowTotalRub : null)}</td><td>{num(inventoryAvailable ? computed?.sharePct : null)}</td><td><label><input type="checkbox" disabled={readOnly} checked={item.isFastener} onChange={event => { const checked = event.currentTarget.checked; void onEdit(next => { next.nzpItems.find(value => value.id === item.id)!.isFastener = checked; }); }} />{item.isFastener ? 'Метизы · не входит' : 'Входит'}</label><button type="button" disabled={readOnly} aria-label={`Удалить позицию ${item.name}`} onClick={() => { if (window.confirm(`Удалить позицию «${item.name}»? Действие можно отменить.`)) void onEdit(next => { next.nzpItems = next.nzpItems.filter(value => value.id !== item.id); }); }}>Удалить</button></td></tr>;
        })}{!sheet.nzpItems.length && <tr><td colSpan={7}>Позиции не добавлены. Внесите фактические запасы с бланка.</td></tr>}</tbody></table></TableRegion>
      {!readOnly && <form className="mx-inline-form" onSubmit={event => { event.preventDefault(); if (!newName.trim()) return; void onEdit(next => { next.nzpItems.push({ id: crypto.randomUUID(), name: newName.trim(), priceRub: 0, qtyStart: 0, qtyEnd: 0, isFastener: newFastener }); }); setNewName(''); }}>
        <label>Новая позиция<input required value={newName} maxLength={200} onChange={event => setNewName(event.target.value)} /></label><label><input type="checkbox" checked={newFastener} onChange={event => setNewFastener(event.target.checked)} /> Метизы</label><button type="submit">Добавить позицию</button></form>}
      <h3>Доля в стоимости НЗП</h3><div className="mx-nzp-bars">{analysis.nzp.items.filter(item => item.includedInTotal).map(item => <div key={item.id}><span>{item.name}</span><span className="mx-stock-track"><i style={{ width: `${stale ? 0 : item.sharePct}%` }} /></span><span>{num(stale ? null : item.sharePct)} %</span></div>)}</div>
    </section>
  </div>;
}
