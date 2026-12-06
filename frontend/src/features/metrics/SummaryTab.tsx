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
  const comparison: { label: string; get(a: SheetAnalysisResult): number | null; unit: string }[] = [
    { label: 'Выпуск годных', get: a => a.effectiveValidOutput, unit: 'шт' },
    { label: 'ВПП первой годной единицы', get: a => a.simulatedVppSec === null ? null : a.simulatedVppSec / 60, unit: 'мин' },
    { label: 'НЗП без метизов', get: a => financialAvailable(a) ? a.nzp.totalQtyWithoutFasteners : null, unit: 'шт' },
    { label: 'Стоимость НЗП', get: a => financialAvailable(a) ? a.nzp.totalRubWithoutFasteners : null, unit: '₽' },
    { label: 'Простои персонала (прогноз)', get: a => a.simulation ? a.personnel.personnelIdlePct : null, unit: '%' },
    { label: 'Прибыль за смену', get: a => a.effectiveValidOutput === null || !financialAvailable(a) ? null : a.finance.profitRub, unit: '₽' },
    { label: 'Себестоимость единицы', get: a => financialAvailable(a) ? a.finance.unitCostRub : null, unit: '₽' },
  ];
  const freshness = stale ? 'Неактуально · завершите числовой ввод' : 'Нет подтверждённых данных';
  return <div className="mx-summary">
    <div className="mx-summary-controls" aria-label="Настройка сравнения смен">
      <label className="mx-filter">Было: базовый лист<select aria-label="Было: базовый лист" value={project.compareBaselineSheetId ?? ''} disabled={props.readOnly || project.sheets.length <= 1} onChange={event => { void selectBaseline(event.target.value); }}>
        <option value="">Выберите лист</option>{project.sheets.filter(item => item.id !== sheet.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {project.sheets.length === 1 && <div className="mx-comparison-actions">
        <button type="button" disabled={comparisonActionsDisabled} onClick={() => { void addComparisonSheet(true); }}>Дублировать для сравнения</button>
        <button type="button" disabled={comparisonActionsDisabled} onClick={() => { void addComparisonSheet(false); }}>Новый пустой лист</button>
      </div>}
      {stale && <p className="ui-help">Завершите числовой ввод перед созданием листа сравнения.</p>}
      <ErrorMessage error={comparisonError} />
    </div>
    <section className="mx-bkizp" aria-label="Стенд БКИЗП">
      <details className="ui-disclosure"><summary><b aria-hidden="true">Б</b><span>Безопасность<strong>{stale ? 'Неактуально' : analysis.bzp.safetyOk ? 'Нарушений нет' : 'Есть нарушения'}</strong></span></summary><div className="mx-detail-body">
        <NumberField label="Несчастные случаи" value={sheet.safety.accidentsCount} integer disabled={readOnly} onCommit={value => updateSafety('accidentsCount', value)} />
        <NumberField label="Опасные ситуации" value={sheet.safety.nearMissCount} integer disabled={readOnly} onCommit={value => updateSafety('nearMissCount', value)} />
        {sheet.safety.violations.map(violation => <NumberField key={violation.id} label={violation.title} value={violation.count} integer disabled={readOnly} onCommit={value => onEdit(next => { next.safety.violations.find(item => item.id === violation.id)!.count = value; })} />)}</div></details>
      <details className="ui-disclosure"><summary><b aria-hidden="true">К</b><span>Качество<strong>{stale ? 'Неактуально' : `${num(analysis.bzp.qualityYieldPct)} %`}</strong></span></summary><div className="mx-detail-body">
        <p>{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной годный выпуск не определяет первичные предъявления: фактическое качество неизвестно.' : 'Прогноз качества по первичному выпуску.'}</p>
        <NumberField label="Годность в модели, %" value={sheet.shiftConfig.qualityYieldPct} max={100} disabled={readOnly} onCommit={value => onEdit(next => { next.shiftConfig.qualityYieldPct = value; })} />
        <NumberField label="Фактический брак, шт" value={sheet.shiftConfig.defectUnits} disabled={readOnly} onCommit={value => onEdit(next => { next.shiftConfig.defectUnits = value; })} />
        <p>Прогноз: первичный выпуск {num(stale ? null : analysis.simulation?.rawOutput)}, брак {num(stale ? null : analysis.simulation?.defectUnits)}, направлено на доработку {num(stale ? null : analysis.simulation?.reworkUnits)}.</p></div></details>
      <details className="ui-disclosure"><summary><b aria-hidden="true">И</b><span>Исполнение<strong>{num(output)} / {num(sheet.shiftConfig.targetOutput)} шт</strong></span></summary><div className="mx-detail-body"><p>Источник: {sheet.shiftConfig.marksMode === 'manual' ? 'ручные отметки' : 'прогноз модели'}. План не создаёт материалы на складе.</p><button type="button" onClick={props.onShift}>Открыть отметки смены</button></div></details>
      <details className="ui-disclosure"><summary><b aria-hidden="true">З</b><span>Затраты<strong>{rub(output === null || !knownFinance ? null : analysis.finance.profitRub)}</strong></span></summary><div className="mx-detail-body"><p>{analysis.finance.costScopeLabelRu}</p><button type="button" onClick={() => focusSection('mx-finance')}>Расшифровка финансов</button></div></details>
      <details className="ui-disclosure"><summary><b aria-hidden="true">П</b><span>Персонал<strong>{num(stale || !analysis.simulation ? null : analysis.personnel.personnelIdlePct)} % простоя</strong></span></summary><div className="mx-detail-body">
        <p>Прогноз по человеко-времени назначенных ресурсов. Простой рабочих мест: {num(stale || !analysis.simulation ? null : analysis.personnel.stationIdlePct)} %.</p>
        {(['workScore', 'teamScore', 'leaderScore', 'idleLimitPct'] as const).map(key => <NumberField key={key} label={{ workScore: 'Удовлетворённость работой, 0–10', teamScore: 'Работа команды, 0–10', leaderScore: 'Руководство, 0–10', idleLimitPct: 'Предельный простой, %' }[key]} value={sheet.personnel[key]} max={key === 'idleLimitPct' ? 100 : 10} disabled={readOnly} onCommit={value => onEdit(next => { next.personnel[key] = value; })} />)}</div></details>
    </section>
    <div className="mx-kpis" aria-label="Краткий итог листа">
      <button type="button" onClick={props.onShift}><span>Выпуск годных</span><strong>{num(output)} <small>шт</small></strong><small>{output === null ? freshness : sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : 'Прогноз модели'}</small></button>
      <button type="button" onClick={() => focusSection('mx-yamazumi')}><span>ВПП и такт</span><strong>{num(stale || analysis.simulatedVppSec === null ? null : analysis.simulatedVppSec / 60)} <small>мин</small></strong><small>{stale ? 'Неактуально' : sheet.shiftConfig.timeUnitConfirmed ? `Прогноз · такт ${num(sheet.shiftConfig.taktSec)} с` : 'Секунды не подтверждены'}</small></button>
      <button type="button" onClick={props.onInventory ?? props.onShift}><span>НЗП без метизов</span><strong>{num(knownFinance ? analysis.nzp.totalQtyWithoutFasteners : null)} <small>шт</small></strong><small>{knownFinance ? rub(analysis.nzp.totalRubWithoutFasteners) : freshness}</small></button>
      <button type="button" onClick={() => focusSection('mx-finance')}><span>Себестоимость единицы</span><strong>{rub(knownFinance ? analysis.finance.unitCostRub : null)}</strong><small>{!knownFinance ? freshness : output === 0 ? 'При нулевом выпуске не рассчитывается' : 'За смену · предварительно'}</small></button>
    </div>
    <div className="mx-summary-columns">
      <section id="mx-yamazumi" tabIndex={-1}><div className="mx-section-heading"><h2>Ямазуми — загрузка РМ</h2><span className="ui-help">{props.slice ? `Показан РМ: ${stationRows[0]?.title ?? 'Не найден'}` : 'Все рабочие места'}</span></div>
        <p className="ui-help">К такту, %. Требуемая загрузка для такта и занятость — разные показатели.</p>
        {!sheet.shiftConfig.timeUnitConfirmed && <p className="ui-alert ui-alert--warning">Подтвердите секунды для оценки такта.</p>}
        <div className="mx-yama-chart" role="img" aria-label={`Загрузка РМ, шкала от 0 до ${maxLoad} процентов. Точные значения в таблице ниже.`}>
          <div className="mx-yama-axis" aria-hidden="true"><span>0 %</span><span>{num(maxLoad)} %</span></div>
          {stationRows.map(station => <div className="mx-yama-row" key={station.stationId} aria-hidden="true"><span>{station.title}</span>{!stale && sheet.shiftConfig.timeUnitConfirmed && station.loadPct !== null && Number.isFinite(station.loadPct) ? <div className="mx-yama-track"><span className={station.isOverTakt ? 'mx-overload' : undefined} style={{ width: `${station.loadPct / maxLoad * 100}%` }} />{sheet.shiftConfig.timeUnitConfirmed && <i style={{ left: `${100 / maxLoad * 100}%` }} />}<strong>{num(station.loadPct)} %</strong></div> : <span className="ui-help">{stale ? 'Неактуально' : !sheet.shiftConfig.timeUnitConfirmed ? 'Секунды не подтверждены' : 'Загрузка не рассчитана'}</span>}</div>)}
          {!stationRows.length && <p>Нет рабочих мест для выбранного фильтра.</p>}
        </div>
        <p className="ui-help">{sheet.shiftConfig.timeUnitConfirmed && !stale ? 'Пунктир — такт, 100%. ' : ''}Название РМ в таблице открывает объект с возвратом в анализ.</p>
        <TableRegion label="Ямазуми: значения по рабочим местам"><table><caption className="mx-visually-hidden">Точные значения загрузки рабочих мест</caption><thead><tr><th scope="col">РМ</th><th scope="col">Цикл, с</th><th scope="col">К такту, %</th><th scope="col">Занятость, %</th></tr></thead><tbody>
          {stationRows.map(station => <tr key={station.stationId}><th scope="row"><button type="button" className="mx-station-link ui-button--text" data-spotlight-origin={station.stationId} onClick={() => props.onFocus(station.stationId)}>{station.title}</button></th><td>{num(stale ? null : station.elapsedCycleSec ?? station.durationSec)}</td><td>{num(stale || !sheet.shiftConfig.timeUnitConfirmed ? null : station.loadPct)}</td><td>{num(stale || !analysis.simulation ? null : station.simulatedUtilizationPct)}</td></tr>)}
          {!stationRows.length && <tr><td colSpan={4}>Добавьте рабочие места для анализа.</td></tr>}</tbody></table></TableRegion>
        <p>Узкое место: <strong>{stale ? 'Неактуально' : analysis.bottleneck.title ?? 'Не задано'}</strong>. {!stale && analysis.bottleneck.reasonRu}</p>
        <p className="ui-help">Критический путь: {num(stale ? null : analysis.criticalPathLowerBoundSec)} с — нижняя оценка, не симуляционное ВПП.</p>
      </section>
      <section id="mx-comparison" tabIndex={-1}><div className="mx-section-heading"><h2>Было → Стало</h2></div>
        <p className="ui-help">Весь лист · Было: {baseline?.name ?? 'Не выбран'} / Стало: {sheet.name}</p>
        {before && baseline ? <>{before.calculationMetadata.engineVersion !== analysis.calculationMetadata.engineVersion && <p className="ui-alert ui-alert--warning">Версии расчётного ядра отличаются; сравнение предварительное.</p>}
          <TableRegion label="Сравнение смен"><table><caption className="mx-visually-hidden">Сравнение двух названных листов</caption><thead><tr><th scope="col">Показатель</th><th scope="col">{baseline.name}</th><th scope="col">{sheet.name}</th><th scope="col">Изменение</th></tr></thead><tbody>{comparison.map(row => { const a = row.get(before), b = stale ? null : row.get(analysis); return <tr key={row.label}><th scope="row">{row.label}</th><td>{num(a)} {row.unit}</td><td>{num(b)} {row.unit}</td><td>{num(a === null || b === null ? null : b - a)} {row.unit}</td></tr>; })}
            <tr><th scope="row">Передаточные партии</th><td>{[...new Set(baseline.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>шт</td></tr>
            <tr><th scope="row">Способы передачи</th><td>{[...new Set(baseline.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>—</td></tr></tbody></table></TableRegion></> : <p>Добавьте или дублируйте лист, затем выберите базовое состояние в поле «Было».</p>}
    <p className="mx-finance-context ui-help"><Provisional /> База исходных ставок: {periodNames[sheet.finance.costPeriod]}. Отчёт приведён к одной смене.</p>
    <details className="mx-finance ui-disclosure" id="mx-finance" tabIndex={-1}><summary>Финансы и статьи · Весь лист</summary>
      {props.onOpenSheetSettings && <button type="button" className="ui-button--secondary" onClick={() => props.onOpenSheetSettings?.('finance')}>Ставки и учёт</button>}
      <p>{knownFinance ? analysis.finance.costScopeLabelRu : 'Расчёт недоступен: исправьте числовой ввод.'}</p>
      {knownFinance && output === 0 && <p>При нулевом выпуске себестоимость не рассчитывается.</p>}
      <p>{knownFinance && output !== null && analysis.finance.profitRub < 0 ? 'Убыток' : 'Прибыль'} за смену: {rub(knownFinance && output !== null ? analysis.finance.profitRub : null)}.</p>
      <TableRegion label="Статьи финансовой модели"><table><caption>Статьи затрат за смену</caption><thead><tr><th scope="col">Статья</th><th scope="col">За смену, ₽</th></tr></thead><tbody>{(Object.keys(COST_NAMES) as (keyof FinanceCostBreakdown)[]).map(key => <tr key={key}><th scope="row">{COST_NAMES[key]}</th><td>{num(knownFinance ? analysis.finance.breakdown[key] : null)}</td></tr>)}
        <tr><th scope="row">Итого расходы</th><td>{rub(knownFinance ? analysis.finance.totalPeriodCostRub : null)}</td></tr><tr><th scope="row">Выручка</th><td>{rub(knownFinance && output !== null ? analysis.finance.revenueRub : null)}</td></tr><tr><th scope="row">Прибыль</th><td>{rub(knownFinance && output !== null ? analysis.finance.profitRub : null)}</td></tr></tbody></table></TableRegion>
    </details>
      </section>
    </div>

  </div>;
}
