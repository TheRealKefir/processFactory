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
  const maxY = Math.ceil(Math.max(1, sheet.shiftConfig.targetOutput, ...displayedMarks.flatMap(mark => [mark.plan, mark.fact]), ...forecast.map(mark => mark.fact)));
  const chartLeft = 48, chartWidth = 688, chartTop = 26, chartBottom = 224, chartHeight = chartBottom - chartTop;
  const slotWidth = chartWidth / Math.max(1, minutes.length);
  const barWidth = Math.max(8, Math.min(26, (slotWidth - 10) / 2));
  const forecastLine = minutes.flatMap((minute, index) => {
    const point = forecast.find(item => item.minute === minute);
    if (!point || !Number.isFinite(point.fact)) return [];
    const cx = chartLeft + slotWidth * index + slotWidth / 2;
    const cy = chartBottom - (point.fact / maxY) * chartHeight;
    return [`${cx},${cy}`];
  }).join(' ');
  const yTicks = [0, Math.round(maxY * 0.5), maxY];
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
      <svg className="mx-line-chart mx-column-chart" data-orientation="vertical" viewBox="0 0 760 264" role="img" aria-label="План и факт выпуска. Числовые значения доступны в таблице ниже.">
        {yTicks.map(tick => {
          const y = chartBottom - (tick / maxY) * chartHeight;
          return <g key={tick}>
            <line x1={chartLeft} y1={y} x2={chartLeft + chartWidth} y2={y} className={tick === 0 ? 'mx-chart-axis' : 'mx-chart-grid'} />
            <text x={chartLeft - 8} y={y + 4} textAnchor="end">{num(tick)}{tick === maxY ? ' шт' : ''}</text>
          </g>;
        })}
        <line x1={chartLeft} y1={chartTop} x2={chartLeft} y2={chartBottom} className="mx-chart-axis" />
        {minutes.map((minute, index) => {
          const cx = chartLeft + slotWidth * index + slotWidth / 2;
          const mark = displayedMarks.find(item => item.minute === minute);
          const planVal = sheet.shiftConfig.marksMode === 'manual' ? (markValue(minute)?.plan ?? planValue(minute)) : mark?.plan;
          const factVal = mark?.fact;
          const hasPlan = !stale && planVal !== undefined && Number.isFinite(planVal);
          const hasFact = !stale && factVal !== undefined && Number.isFinite(factVal);
          const planH = hasPlan ? Math.max(planVal! > 0 ? 3 : 0, (planVal! / maxY) * chartHeight) : 0;
          const factH = hasFact ? Math.max(factVal! > 0 ? 3 : 0, (factVal! / maxY) * chartHeight) : 0;
          const lagging = hasPlan && hasFact && factVal! < planVal!;
          return <g key={minute} className="mx-shift-col-group" onClick={() => focusMark(minute)}>
            {hasPlan && <rect x={cx - barWidth - 2} y={chartBottom - planH} width={barWidth} height={planH} rx="2" className="mx-bar-plan" />}
            {hasFact && <>
              <rect x={cx + 2} y={chartBottom - factH} width={barWidth} height={factH} rx="2" className={lagging ? 'mx-bar-fact mx-bar-lag' : 'mx-bar-fact'} />
              <text x={cx + 2 + barWidth / 2} y={Math.max(14, chartBottom - factH - 5)} textAnchor="middle" className="mx-bar-value">{num(factVal!)}</text>
            </>}
            <text x={cx} y={chartBottom + 20} textAnchor="middle">{num(minute)}{index === minutes.length - 1 ? ' мин' : ''}</text>
          </g>;
        })}
        {!stale && sheet.shiftConfig.marksMode === 'manual' && forecastLine && <polyline points={forecastLine} fill="none" className="mx-forecast-line" />}
      </svg>
      {stale && <p className="ui-help">График неактуален: завершите числовой ввод.</p>}
      <p className="mx-chart-legend"><span className="mx-plan-bar-key">План — светлый столбец</span><span className="mx-fact-bar-key">{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : 'Прогноз модели'} — вертикальный столбец</span><span className="mx-lag-bar-key">Отставание от плана</span>{sheet.shiftConfig.marksMode === 'manual' && <span className="mx-forecast-key">Отдельный прогноз модели — пунктир</span>}</p>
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
