import { useState } from 'react';
import type { FinanceCostBreakdown, SheetAnalysisResult } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { createEmptySheet } from '../../data/defaultConfigs';
import { financialAvailable, num, rub, visibleOutput } from './model';
import { ErrorMessage, NumberField, Provisional, TableRegion } from './primitives';

const COST_NAMES: Record<keyof FinanceCostBreakdown, string> = {
  operatorsLaborRub: 'ФОТ операторов', otkLaborRub: 'ФОТ ОТК', logistLaborRub: 'ФОТ логистов',
  managementLaborRub: 'Распределённый ФОТ руководителей', areaRentRub: 'Аренда площади',
  tablesAndEquipmentRub: 'Столы и оборудование', fixedOverheadRub: 'Постоянные ОХР', nodeOverheadRub: 'Накладные операций',
  transportCostRub: 'Транспорт', materialsConsumedRub: 'Потреблённые материалы', safetyFinesRub: 'Штрафы за безопасность',
  clientClaimsRub: 'Претензии клиента', endingWipReferenceRub: 'Конечный НЗП (справочно)',
};
const periodNames = { shift: 'Смена', month: 'Месяц', year: 'Год' };
function focusSection(id: string) {
  const target = document.getElementById(id);
  if (target instanceof HTMLDetailsElement) target.open = true;
  target?.scrollIntoView?.({ block: 'start' }); target?.focus({ preventScroll: true });
}
interface SummaryProps extends MetricsViewProps {
  stale: boolean; slice: string; onShift(): void; onInventory?(): void; onSliceChange?(slice: string): void;
}
export function SummaryTab(props: SummaryProps) {
  const { sheet, project, analysis, stale, readOnly, onEdit } = props;
  const output = visibleOutput(sheet, analysis, stale);
  const knownFinance = !stale && financialAvailable(analysis);
  const [comparisonBusy, setComparisonBusy] = useState(false);
  const [comparisonError, setComparisonError] = useState('');
  const baseline = project.sheets.find(item => item.id === project.compareBaselineSheetId);
  const before = baseline ? props.analyses[baseline.id] : undefined;
  const stationRows = analysis.stationMetrics.filter(station => !props.slice || station.stationId === props.slice);
  const knownLoads = stationRows.flatMap(station => !stale && sheet.shiftConfig.timeUnitConfirmed && station.loadPct !== null && Number.isFinite(station.loadPct) ? [station.loadPct] : []);
  const maxLoad = Math.ceil(Math.max(100, ...knownLoads) * 1.1 / 10) * 10;
  const updateSafety = (key: 'accidentsCount' | 'nearMissCount', value: number) => onEdit(next => { next.safety[key] = value; });
  const selectBaseline = async (id: string) => {
    if (!id) return;
    setComparisonError('');
    try { await props.onSetBaseline(id); focusSection('mx-comparison'); }
    catch (caught) { setComparisonError(caught instanceof Error ? caught.message : 'Не удалось выбрать базовый лист.'); }
  };
  const addComparisonSheet = async (duplicate: boolean) => {
    if (comparisonBusy || props.readOnly || props.recoveryReadOnly || stale || project.sheets.length >= 30) return;
    setComparisonBusy(true); setComparisonError('');
    try {
      const id = crypto.randomUUID();
      const next = duplicate
        ? { ...structuredClone(sheet), id, name: `${sheet.name} (сравнение)` }
        : createEmptySheet(id, 'Новый лист');
      if (duplicate) next.nodes = next.nodes.map(node => node.refSheetId === sheet.id ? { ...node, refSheetId: id } : node);
      await props.onAddSheet(next);
      await props.onSetBaseline(sheet.id);
      props.onSheetChange(next.id);
      focusSection('mx-comparison');
    } catch (caught) {
      setComparisonError(caught instanceof Error ? caught.message : 'Не удалось создать лист для сравнения.');
    } finally { setComparisonBusy(false); }
  };
  const comparisonActionsDisabled = comparisonBusy || props.readOnly || !!props.recoveryReadOnly || stale || project.sheets.length >= 30;
  const comparison: { label: string; get(a: SheetAnalysisResult): number | null; unit: string; better?: 'higher' | 'lower' }[] = [
    { label: 'Выпуск годных', get: a => a.effectiveValidOutput, unit: 'шт', better: 'higher' },
    { label: 'ВПП первой годной единицы', get: a => a.simulatedVppSec === null ? null : a.simulatedVppSec / 60, unit: 'мин', better: 'lower' },
    { label: 'НЗП без метизов', get: a => financialAvailable(a) ? a.nzp.totalQtyWithoutFasteners : null, unit: 'шт', better: 'lower' },
    { label: 'Стоимость НЗП', get: a => financialAvailable(a) ? a.nzp.totalRubWithoutFasteners : null, unit: '₽', better: 'lower' },
    { label: 'Простои персонала (прогноз)', get: a => a.simulation ? a.personnel.personnelIdlePct : null, unit: '%', better: 'lower' },
    { label: 'Прибыль за смену', get: a => a.effectiveValidOutput === null || !financialAvailable(a) ? null : a.finance.profitRub, unit: '₽', better: 'higher' },
    { label: 'Себестоимость единицы', get: a => financialAvailable(a) ? a.finance.unitCostRub : null, unit: '₽', better: 'lower' },
  ];
  const otherSheets = project.sheets.filter(item => item.id !== sheet.id);
  const sameSheetComparison = !!baseline && baseline.id === sheet.id;
  const freshness = stale ? 'Неактуально · завершите числовой ввод' : 'Нет подтверждённых данных';
  const yamaColsStyle = { gridTemplateColumns: `repeat(${Math.max(1, stationRows.length)}, minmax(88px, 1fr))` };
  return <div className="mx-summary">
    <section className="mx-bkizp" aria-label="Стенд БКИЗП">
      <details className="ui-disclosure" data-tone={stale ? 'neutral' : analysis.bzp.safetyOk ? 'ok' : 'danger'}><summary><b aria-hidden="true">Б</b><span>Безопасность<strong>{stale ? 'Неактуально' : analysis.bzp.safetyOk ? 'Нарушений нет' : 'Есть нарушения'}</strong></span><span className="mx-bkizp-caret" aria-hidden="true">▾</span></summary><div className="mx-detail-body">
        <NumberField label="Несчастные случаи" value={sheet.safety.accidentsCount} integer disabled={readOnly} onCommit={value => updateSafety('accidentsCount', value)} />
        <NumberField label="Опасные ситуации" value={sheet.safety.nearMissCount} integer disabled={readOnly} onCommit={value => updateSafety('nearMissCount', value)} />
        {sheet.safety.violations.map(violation => <NumberField key={violation.id} label={violation.title} value={violation.count} integer disabled={readOnly} onCommit={value => onEdit(next => { next.safety.violations.find(item => item.id === violation.id)!.count = value; })} />)}</div></details>
      <details className="ui-disclosure" data-tone={stale || analysis.bzp.qualityYieldPct === null ? 'neutral' : analysis.bzp.qualityYieldPct >= 95 ? 'ok' : 'warn'}><summary><b aria-hidden="true">К</b><span>Качество<strong>{stale ? 'Неактуально' : `${num(analysis.bzp.qualityYieldPct)} %`}</strong></span><span className="mx-bkizp-caret" aria-hidden="true">▾</span></summary><div className="mx-detail-body">
        <p>{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной годный выпуск не определяет первичные предъявления: фактическое качество неизвестно.' : 'Прогноз качества по первичному выпуску.'}</p>
        <NumberField label="Годность в модели, %" value={sheet.shiftConfig.qualityYieldPct} max={100} disabled={readOnly} onCommit={value => onEdit(next => { next.shiftConfig.qualityYieldPct = value; })} />
        <NumberField label="Фактический брак, шт" value={sheet.shiftConfig.defectUnits} disabled={readOnly} onCommit={value => onEdit(next => { next.shiftConfig.defectUnits = value; })} />
        <p>Прогноз: первичный выпуск {num(stale ? null : analysis.simulation?.rawOutput)}, брак {num(stale ? null : analysis.simulation?.defectUnits)}, направлено на доработку {num(stale ? null : analysis.simulation?.reworkUnits)}.</p></div></details>
      <details className="ui-disclosure" data-tone={output === null ? 'neutral' : output >= sheet.shiftConfig.targetOutput ? 'ok' : 'warn'}><summary><b aria-hidden="true">И</b><span>Исполнение<strong>{num(output)} / {num(sheet.shiftConfig.targetOutput)} шт</strong></span><span className="mx-bkizp-caret" aria-hidden="true">▾</span></summary><div className="mx-detail-body"><p>Источник: {sheet.shiftConfig.marksMode === 'manual' ? 'ручные отметки' : 'прогноз модели'}. План не создаёт материалы на складе.</p><button type="button" onClick={props.onShift}>Открыть отметки смены</button></div></details>
      <details className="ui-disclosure" data-tone={output === null || !knownFinance ? 'neutral' : analysis.finance.profitRub >= 0 ? 'ok' : 'danger'}><summary><b aria-hidden="true">З</b><span>Затраты<strong>{rub(output === null || !knownFinance ? null : analysis.finance.profitRub)}</strong></span><span className="mx-bkizp-caret" aria-hidden="true">▾</span></summary><div className="mx-detail-body"><p>{analysis.finance.costScopeLabelRu}</p><button type="button" onClick={() => focusSection('mx-finance')}>Расшифровка финансов</button></div></details>
      <details className="ui-disclosure" data-tone={stale || !analysis.simulation || analysis.personnel.personnelIdlePct === null ? 'neutral' : analysis.personnel.personnelIdlePct <= sheet.personnel.idleLimitPct ? 'ok' : 'warn'}><summary><b aria-hidden="true">П</b><span>Персонал<strong>{num(stale || !analysis.simulation ? null : analysis.personnel.personnelIdlePct)} % простоя</strong></span><span className="mx-bkizp-caret" aria-hidden="true">▾</span></summary><div className="mx-detail-body">
        <p>Прогноз по человеко-времени назначенных ресурсов. Простой рабочих мест: {num(stale || !analysis.simulation ? null : analysis.personnel.stationIdlePct)} %.</p>
        {(['workScore', 'teamScore', 'leaderScore', 'idleLimitPct'] as const).map(key => <NumberField key={key} label={{ workScore: 'Удовлетворённость работой, 0–10', teamScore: 'Работа команды, 0–10', leaderScore: 'Руководство, 0–10', idleLimitPct: 'Предельный простой, %' }[key]} value={sheet.personnel[key]} max={key === 'idleLimitPct' ? 100 : 10} disabled={readOnly} onCommit={value => onEdit(next => { next.personnel[key] = value; })} />)}</div></details>
    </section>
    <div className="mx-kpis" aria-label="Краткий итог листа">
      <button type="button" className="mx-kpi-card" onClick={props.onShift}><span>Выпуск годных</span><strong>{num(output)} <small>шт</small></strong><small>{output === null ? freshness : sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : `План: ${num(sheet.shiftConfig.targetOutput)} шт · Прогноз`}</small></button>
      <button type="button" className="mx-kpi-card" onClick={() => focusSection('mx-yamazumi')}><span>ВПП и такт</span><strong>{num(stale || analysis.simulatedVppSec === null ? null : analysis.simulatedVppSec / 60)} <small>мин</small></strong><small>{stale ? 'Неактуально' : sheet.shiftConfig.timeUnitConfirmed ? `Такт ${num(sheet.shiftConfig.taktSec)} с · Прогноз` : 'Секунды не подтверждены'}</small></button>
      <button type="button" className="mx-kpi-card" onClick={props.onInventory ?? props.onShift}><span>НЗП без метизов</span><strong>{num(knownFinance ? analysis.nzp.totalQtyWithoutFasteners : null)} <small>шт</small></strong><small>{knownFinance ? rub(analysis.nzp.totalRubWithoutFasteners) : freshness}</small></button>
      <button type="button" className="mx-kpi-card" onClick={() => focusSection('mx-finance')}><span>Себестоимость единицы</span><strong>{rub(knownFinance ? analysis.finance.unitCostRub : null)}</strong><small>{!knownFinance ? freshness : output === 0 ? 'При нулевом выпуске не рассчитывается' : 'За смену · предварительно'}</small></button>
    </div>
    <section id="mx-yamazumi" className="mx-card mx-yamazumi-card" tabIndex={-1}>
      <div className="mx-section-heading">
        <div>
          <h2>Ямазуми — загрузка РМ</h2>
          <p className="ui-help mx-card-subtitle">{props.slice ? `Срез: ${stationRows[0]?.title ?? 'Не найден'}` : 'Все рабочие места'} · К такту, % (клик по столбцу открывает РМ на схеме)</p>
        </div>
        {!stale && analysis.bottleneck.title && <span className={`mx-bottleneck-pill${analysis.bottleneck.loadPct !== null && analysis.bottleneck.loadPct > 100 ? ' is-over' : ''}`}>Узкое место: <strong>{analysis.bottleneck.title}</strong>{sheet.shiftConfig.timeUnitConfirmed && analysis.bottleneck.loadPct !== null ? ` · ${num(analysis.bottleneck.loadPct)} %` : ''}</span>}
      </div>
      {!sheet.shiftConfig.timeUnitConfirmed && <p className="ui-alert ui-alert--warning">Подтвердите секунды для оценки такта.</p>}
      <div className="mx-yama-chart" data-orientation="vertical" role="img" aria-label={`Загрузка РМ, шкала от 0 до ${maxLoad} процентов. Точные значения в таблице ниже.`}>
        {stationRows.length > 0 ? <div className="mx-yama-vertical-wrap" aria-hidden="true">
          <div className="mx-yama-yaxis">
            <span>{num(maxLoad)} %</span>
            <span>{num(Math.round(maxLoad / 2))} %</span>
            <span>0 %</span>
          </div>
          <div className="mx-yama-stage">
            <div className="mx-yama-plot">
              <div className="mx-yama-gridline" style={{ bottom: '100%' }} />
              <div className="mx-yama-gridline" style={{ bottom: '50%' }} />
              <div className="mx-yama-gridline mx-yama-baseline" style={{ bottom: '0%' }} />
              {!stale && sheet.shiftConfig.timeUnitConfirmed && knownLoads.length > 0 && <i className="mx-yama-takt-line" style={{ bottom: `${(100 / maxLoad) * 100}%` }}><em className="mx-yama-takt-badge">Такт 100%</em></i>}
              <div className="mx-yama-bars-row" style={yamaColsStyle}>
                {stationRows.map(station => {
                  const hasLoad = !stale && sheet.shiftConfig.timeUnitConfirmed && station.loadPct !== null && Number.isFinite(station.loadPct);
                  return <div className="mx-yama-bar-cell" key={station.stationId}>
                    {hasLoad ? <div className="mx-yama-track" onClick={() => props.onFocus(station.stationId)} title={`${station.title}: ${num(station.loadPct)} % к такту — нажмите для перехода к РМ`}>
                      <span className={station.isOverTakt ? 'mx-yama-bar mx-overload' : 'mx-yama-bar'} style={{ height: `${Math.min(100, (station.loadPct! / maxLoad) * 100)}%` }}>
                        <strong>{num(station.loadPct)} %</strong>
                      </span>
                    </div> : <div className="mx-yama-empty-col">
                      <span className="ui-help">{stale ? 'Неактуально' : !sheet.shiftConfig.timeUnitConfirmed ? 'Секунды не подтверждены' : 'Загрузка не рассчитана'}</span>
                    </div>}
                  </div>;
                })}
              </div>
            </div>
            <div className="mx-yama-xlabels" style={yamaColsStyle}>
              {stationRows.map(station => <span className="mx-yama-col-label" key={station.stationId} title={station.title} onClick={() => props.onFocus(station.stationId)}>{station.title}</span>)}
            </div>
          </div>
        </div> : <p>Нет рабочих мест для выбранного фильтра.</p>}
      </div>
      <div className="mx-yama-footer">
        <p className="ui-help">Узкое место: <strong>{stale ? 'Неактуально' : analysis.bottleneck.title ?? 'Не задано'}</strong>. {!stale && analysis.bottleneck.reasonRu} · Критический путь: {num(stale ? null : analysis.criticalPathLowerBoundSec)} с (нижняя оценка).</p>
      </div>
      <TableRegion label="Ямазуми: значения по рабочим местам"><table><caption className="mx-visually-hidden">Точные значения загрузки рабочих мест</caption><thead><tr><th scope="col">РМ</th><th scope="col">Цикл, с</th><th scope="col">К такту, %</th><th scope="col">Занятость, %</th></tr></thead><tbody>
        {stationRows.map(station => <tr key={station.stationId}><th scope="row"><button type="button" className="mx-station-link ui-button--text" data-spotlight-origin={station.stationId} onClick={() => props.onFocus(station.stationId)}>{station.title}</button></th><td>{num(stale ? null : station.elapsedCycleSec ?? station.durationSec)}</td><td className={station.isOverTakt && !stale && sheet.shiftConfig.timeUnitConfirmed ? 'mx-cell-overload' : undefined}>{num(stale || !sheet.shiftConfig.timeUnitConfirmed ? null : station.loadPct)}</td><td>{num(stale || !analysis.simulation ? null : station.simulatedUtilizationPct)}</td></tr>)}
        {!stationRows.length && <tr><td colSpan={4}>Добавьте рабочие места для анализа.</td></tr>}</tbody></table></TableRegion>
    </section>
    <section id="mx-comparison" className="mx-bottom-grid" tabIndex={-1}>
      <div className="mx-card mx-comparison-card">
        <div className="mx-section-heading mx-comparison-head">
          <div>
            <h2>Было → Стало</h2>
            <p className="ui-help mx-card-subtitle">Было: {baseline?.name ?? 'Не выбран'} → Стало: {sheet.name}</p>
          </div>
          <label className="mx-filter mx-baseline-picker">Было: базовый лист<select aria-label="Было: базовый лист" value={project.compareBaselineSheetId ?? ''} disabled={props.readOnly || project.sheets.length <= 1} onChange={event => { void selectBaseline(event.target.value); }}>
            <option value="">Выберите лист</option>{otherSheets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </div>
        {project.sheets.length === 1 && <div className="mx-comparison-actions">
          <button type="button" disabled={comparisonActionsDisabled} onClick={() => { void addComparisonSheet(true); }}>Дублировать для сравнения</button>
          <button type="button" disabled={comparisonActionsDisabled} onClick={() => { void addComparisonSheet(false); }}>Новый пустой лист</button>
        </div>}
        {sameSheetComparison && otherSheets.length > 0 && <div className="mx-same-sheet-hint">
          <span>Сейчас открыт сам базовый лист. Выберите лист для сравнения:</span>
          <div className="mx-quick-compare-chips">{otherSheets.map(item => <button type="button" key={item.id} onClick={() => props.onSheetChange(item.id)}>Открыть «{item.name}»</button>)}</div>
        </div>}
        {stale && <p className="ui-help">Завершите числовой ввод перед созданием листа сравнения.</p>}
        <ErrorMessage error={comparisonError} />
        {before && baseline ? <>{before.calculationMetadata.engineVersion !== analysis.calculationMetadata.engineVersion && <p className="ui-alert ui-alert--warning">Версии расчётного ядра отличаются; сравнение предварительное.</p>}
          <TableRegion label="Сравнение смен"><table><caption className="mx-visually-hidden">Сравнение двух названных листов</caption><thead><tr><th scope="col">Показатель</th><th scope="col">{baseline.name}</th><th scope="col">{sheet.name}</th><th scope="col">Изменение</th></tr></thead><tbody>{comparison.map(row => {
            const a = row.get(before), b = stale ? null : row.get(analysis);
            const delta = a === null || b === null ? null : b - a;
            const tone = delta === null || Math.abs(delta) < 1e-9 ? undefined : (row.better === 'higher' ? delta > 0 : delta < 0) ? 'mx-delta-good' : 'mx-delta-bad';
            return <tr key={row.label}><th scope="row">{row.label}</th><td>{num(a)} {row.unit}</td><td>{num(b)} {row.unit}</td><td className={tone}>{delta !== null && delta > 0 ? '+' : ''}{num(delta)} {row.unit}</td></tr>;
          })}
            <tr><th scope="row">Передаточные партии</th><td>{[...new Set(baseline.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>шт</td></tr>
            <tr><th scope="row">Способы передачи</th><td>{[...new Set(baseline.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>—</td></tr></tbody></table></TableRegion></> : <p className="ui-help">Добавьте или дублируйте лист, затем выберите базовое состояние в поле «Было».</p>}
      </div>
      <div className="mx-card mx-finance-card">
        <details className="mx-finance ui-disclosure" id="mx-finance" open tabIndex={-1}><summary>Финансы и статьи · Весь лист</summary>
          <div className="mx-finance-head">
            <p className="mx-finance-context ui-help"><Provisional /> База ставок: {periodNames[sheet.finance.costPeriod]} · Отчёт за смену.</p>
            {props.onOpenSheetSettings && <button type="button" className="ui-button--secondary" onClick={() => props.onOpenSheetSettings?.('finance')}>Ставки и учёт</button>}
          </div>
          <p className="ui-help">{knownFinance ? analysis.finance.costScopeLabelRu : 'Расчёт недоступен: исправьте числовой ввод.'}</p>
          {knownFinance && output === 0 && <p className="ui-alert ui-alert--warning">При нулевом выпуске себестоимость не рассчитывается.</p>}
          <p className={`mx-profit-summary${knownFinance && output !== null ? (analysis.finance.profitRub < 0 ? ' is-loss' : ' is-profit') : ''}`}>{knownFinance && output !== null && analysis.finance.profitRub < 0 ? 'Убыток' : 'Прибыль'} за смену: <strong>{rub(knownFinance && output !== null ? analysis.finance.profitRub : null)}</strong></p>
          <TableRegion label="Статьи финансовой модели"><table><caption className="mx-visually-hidden">Статьи затрат за смену</caption><thead><tr><th scope="col">Статья</th><th scope="col">За смену, ₽</th></tr></thead><tbody>{(Object.keys(COST_NAMES) as (keyof FinanceCostBreakdown)[]).map(key => <tr key={key}><th scope="row">{COST_NAMES[key]}</th><td>{num(knownFinance ? analysis.finance.breakdown[key] : null)}</td></tr>)}
            <tr className="mx-total-row"><th scope="row">Итого расходы</th><td>{rub(knownFinance ? analysis.finance.totalPeriodCostRub : null)}</td></tr><tr className="mx-total-row"><th scope="row">Выручка</th><td>{rub(knownFinance && output !== null ? analysis.finance.revenueRub : null)}</td></tr><tr className="mx-total-row"><th scope="row">Прибыль</th><td>{rub(knownFinance && output !== null ? analysis.finance.profitRub : null)}</td></tr></tbody></table></TableRegion>
        </details>
      </div>
    </section>
  </div>;
}
