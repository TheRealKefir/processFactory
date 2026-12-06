import { useMemo, useState } from 'react';
import { analyzeSheet } from '../../engine';
import type { ComputedShiftMark } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { num } from './model';
import { ErrorMessage, NumberField, TableRegion } from './primitives';
import { InventoryPanel } from './InventoryPanel';

export function ShiftTab(props: MetricsViewProps & { stale: boolean; section?: 'shift' | 'nzp'; onSectionChange?(section: 'shift' | 'nzp'): void }) {
  const { sheet, analysis, readOnly, onEdit, stale } = props;
  const [localSection, setLocalSection] = useState<'shift' | 'nzp'>('shift');
  const section = props.section ?? localSection;
  const changeSection = (next: 'shift' | 'nzp') => { setLocalSection(next); props.onSectionChange?.(next); };
  const [error, setError] = useState('');
  const minutes = [...new Set([...(sheet.shiftConfig.controlMarkMinutes ?? Array.from({ length: 10 }, (_, i) => (i + 1) * 2)).filter(minute => minute <= sheet.shiftConfig.durationMin), sheet.shiftConfig.durationMin])].sort((a, b) => a - b);
  const forecast = useMemo(() => sheet.shiftConfig.marksMode === 'manual' ? analyzeSheet({ ...sheet, shiftConfig: { ...sheet.shiftConfig, marksMode: 'auto' } }).marks : analysis.marks, [sheet, analysis.marks]);
  const markValue = (minute: number) => sheet.manualMarks.find(mark => mark.minute === minute);
  const planValue = (minute: number) => sheet.shiftConfig.planProfile === 'custom' ? sheet.shiftConfig.customPlanByMinute?.[minute] : Math.round(sheet.shiftConfig.targetOutput * minute / sheet.shiftConfig.durationMin);
  const changeMark = (minute: number, field: 'plan' | 'fact' | 'reason', value: number | string) => onEdit(next => {
    let mark = next.manualMarks.find(item => item.minute === minute);
    if (!mark) { mark = { minute, plan: planValue(minute) ?? Number.NaN, fact: Number.NaN, reason: '' }; next.manualMarks.push(mark); next.manualMarks.sort((a, b) => a.minute - b.minute); }
    if (field === 'reason') mark.reason = String(value); else mark[field] = Number(value);
  });
  const edit = (action: Promise<void>) => { void action.catch(caught => setError(caught instanceof Error ? caught.message : 'Не удалось записать отметку.')); };
  const displayedMarks: ComputedShiftMark[] = sheet.shiftConfig.marksMode === 'manual' ? sheet.manualMarks.filter(mark => Number.isFinite(mark.fact) && Number.isFinite(mark.plan)).map(mark => ({ ...mark, deviation: mark.fact - mark.plan })) : analysis.marks;
  const maxY = Math.max(1, sheet.shiftConfig.targetOutput, ...displayedMarks.flatMap(mark => [mark.plan, mark.fact]), ...forecast.map(mark => mark.fact));
  const line = (marks: readonly ComputedShiftMark[], key: 'plan' | 'fact') => marks.filter(mark => Number.isFinite(mark[key])).map(mark => `${40 + mark.minute / sheet.shiftConfig.durationMin * 620},${210 - mark[key] / maxY * 180}`).join(' ');
  const completed = minutes.filter(minute => { const mark = markValue(minute); return mark && Number.isFinite(mark.fact) && Number.isFinite(mark.plan); }).length;
  const markErrors = analysis.errors.filter(item => item.fieldPath.startsWith('manualMarks'));
  const errorMinute = (fieldPath: string) => { const index = Number(fieldPath.match(/^manualMarks\[(\d+)\]/)?.[1]); return Number.isFinite(index) ? sheet.manualMarks[index]?.minute ?? sheet.shiftConfig.durationMin : sheet.shiftConfig.durationMin; };
  const focusMark = (minute: number) => { const row = document.getElementById(`mx-mark-${minute}`); row?.scrollIntoView?.({ block: 'nearest' }); row?.querySelector('input')?.focus(); };
  return <div className="mx-shift">
    <div className="mx-toolbar" aria-label="Подрежим производственного анализа"><button type="button" aria-pressed={section === 'shift'} onClick={() => changeSection('shift')}>Хронометраж</button><button type="button" aria-pressed={section === 'nzp'} onClick={() => changeSection('nzp')}>Запасы (НЗП)</button></div>
    <section hidden={section !== 'shift'}><div className="mx-section-heading"><h2>Смена — план и факт</h2><label className="ui-field mx-source-field">Источник отметок<select value={sheet.shiftConfig.marksMode} disabled={readOnly} onChange={event => { const value = event.currentTarget.value as 'auto' | 'manual'; edit(onEdit(next => { next.shiftConfig.marksMode = value; })); }}><option value="auto">Прогноз модели</option><option value="manual">Ручной факт</option></select></label>{props.onOpenSheetSettings && <button type="button" className="ui-button--text" onClick={() => props.onOpenSheetSettings?.('shift')}>Параметры смены</button>}</div>
      <p className="ui-help">{sheet.shiftConfig.marksMode === 'manual' ? `Ручной факт · заполнено ${completed} из ${minutes.length} отметок. Прогноз показан отдельно и не заменяет неполные отметки.` : 'Прогноз модели по конечному запасу склада. Это не производственный замер.'}</p>
      <ErrorMessage error={error} />
      {sheet.shiftConfig.marksMode === 'manual' && analysis.effectiveValidOutput === null && <p className="ui-alert ui-alert--warning">Ручные данные неполны или немонотонны. Заполните отметки, включая конец смены {num(sheet.shiftConfig.durationMin)} мин. <button type="button" className="ui-button--text" onClick={() => focusMark(sheet.shiftConfig.durationMin)}>К последней отметке</button></p>}
      {!!markErrors.length && <div className="mx-mark-error-summary"><p>Проверьте отметки смены:</p><ul>{markErrors.map((item, index) => <li key={index}><button type="button" className="ui-button--text" onClick={() => focusMark(errorMinute(item.fieldPath))}>{item.messageRu}</button></li>)}</ul></div>}
      <svg className="mx-line-chart" viewBox="0 0 700 245" role="img" aria-label="План и факт выпуска. Числовые значения доступны в таблице ниже.">
        <line x1="40" y1="210" x2="660" y2="210" className="mx-chart-axis" /><line x1="40" y1="30" x2="40" y2="210" className="mx-chart-axis" /><text x="4" y="22">{num(maxY)} шт</text><text x="12" y="214">0</text><text x="605" y="237">{num(sheet.shiftConfig.durationMin)} мин</text>
        {!stale && <><polyline points={line(displayedMarks, 'plan')} fill="none" className="mx-plan-line" /><polyline points={line(displayedMarks, 'fact')} fill="none" className="mx-fact-line" />{sheet.shiftConfig.marksMode === 'manual' && <polyline points={line(forecast, 'fact')} fill="none" className="mx-forecast-line" />}</>}
      </svg>
      {stale && <p className="ui-help">График неактуален: завершите числовой ввод.</p>}
      <p className="mx-chart-legend"><span className="mx-plan-key">План — штрих</span><span className="mx-fact-key">{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : 'Прогноз модели'} — сплошная линия</span>{sheet.shiftConfig.marksMode === 'manual' && <span>Отдельный прогноз модели — пунктир</span>}</p>
      <TableRegion label="Отметки смены: план, факт и причины"><table className={sheet.shiftConfig.marksMode === 'manual' ? 'mx-manual-marks' : undefined}><caption className="mx-visually-hidden">{sheet.shiftConfig.marksMode === 'manual' ? 'Ручные отметки смены' : 'Прогнозные отметки модели'}</caption><thead><tr><th scope="col">Минута</th><th scope="col">План, шт</th><th scope="col">{sheet.shiftConfig.marksMode === 'manual' ? 'Факт, шт' : 'Прогноз, шт'}</th><th scope="col">Отклонение, шт</th><th scope="col">Причина</th></tr></thead><tbody>{minutes.map(minute => {
        const manual = markValue(minute), automatic = analysis.marks.find(mark => mark.minute === minute), row = sheet.shiftConfig.marksMode === 'manual' ? manual : automatic;
        const errors = markErrors.filter(item => errorMinute(item.fieldPath) === minute);
        return <tr key={minute} id={`mx-mark-${minute}`}><th scope="row">{num(minute)}<span className="mx-mark-mobile-label"> мин</span>{errors.map((item, index) => <p className="ui-error" key={index}>{item.messageRu}</p>)}</th>
          <td>{sheet.shiftConfig.marksMode === 'manual' ? <NumberField label={`План на ${minute} мин`} value={manual?.plan ?? planValue(minute)} disabled={readOnly} onCommit={value => changeMark(minute, 'plan', value)} /> : num(automatic?.plan)}</td>
          <td>{sheet.shiftConfig.marksMode === 'manual' ? <NumberField label={`Факт на ${minute} мин`} value={manual?.fact} step={1} disabled={readOnly} onCommit={value => changeMark(minute, 'fact', value)} /> : num(stale ? null : automatic?.fact)}</td>
          <td><span className="mx-mark-mobile-label">Отклонение, шт: </span>{num(stale || !row || !Number.isFinite(row.fact) || !Number.isFinite(row.plan) ? null : row.fact - row.plan)}</td>
          <td>{sheet.shiftConfig.marksMode === 'manual' ? <><label className="mx-mark-reason-field"><span className="mx-mark-mobile-label">Причина</span><input aria-label={`Причина на ${minute} мин`} disabled={readOnly} value={manual?.reason ?? ''} onChange={event => { const reason = event.target.value; edit(changeMark(minute, 'reason', reason)); }} /></label><div className="mx-reason-chips">{['Ожидание', 'Брак', 'Переналадка'].map(reason => <button type="button" className="ui-button--text" key={reason} disabled={readOnly} onClick={() => edit(changeMark(minute, 'reason', reason))}>{reason}</button>)}</div></> : automatic?.reason || '—'}</td></tr>;
      })}</tbody></table></TableRegion>
      {sheet.shiftConfig.marksMode === 'manual' && <details className="ui-disclosure"><summary>Числовой прогноз модели отдельно от факта</summary><TableRegion label="Отдельный прогноз DES"><table><caption className="mx-visually-hidden">Прогноз модели, а не ручной факт</caption><thead><tr><th scope="col">Минута</th><th scope="col">Прогноз годных, шт</th></tr></thead><tbody>{forecast.map(mark => <tr key={mark.minute}><th scope="row">{num(mark.minute)}</th><td>{num(stale ? null : mark.fact)}</td></tr>)}</tbody></table></TableRegion></details>}
    </section>
    <div hidden={section !== 'nzp'}><InventoryPanel {...props} /></div>
  </div>;
}
