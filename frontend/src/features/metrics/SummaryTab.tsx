import type { FinanceCostBreakdown, SheetAnalysisResult } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { financialAvailable, num, rub, visibleOutput } from './model';
import { NumberField, Provisional, TableRegion } from './primitives';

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
  target?.scrollIntoView({ block: 'start' });
  target?.focus({ preventScroll: true });
}
export function SummaryTab(props: MetricsViewProps & { stale: boolean; slice: string; onShift(): void }) {
  const { sheet, project, analysis, stale, readOnly, onEdit } = props;
  const output = visibleOutput(sheet, analysis, stale);
  const knownFinance = !stale && financialAvailable(analysis);
  const baseline = project.sheets.find(item => item.id === project.compareBaselineSheetId);
  const before = baseline ? props.analyses[baseline.id] : undefined;
  const stationRows = analysis.stationMetrics.filter(station => !props.slice || station.stationId === props.slice);
  const updateSafety = (key: 'accidentsCount' | 'nearMissCount', value: number) => onEdit(next => { next.safety[key] = value; });
  const comparison: { label: string; get(a: SheetAnalysisResult): number | null; unit: string }[] = [
    { label: 'Выпуск годных', get: a => a.effectiveValidOutput, unit: 'шт' },
    { label: 'ВПП первой годной единицы', get: a => a.simulatedVppSec === null ? null : a.simulatedVppSec / 60, unit: 'мин' },
    { label: 'НЗП без метизов', get: a => financialAvailable(a) ? a.nzp.totalQtyWithoutFasteners : null, unit: 'шт' },
    { label: 'Стоимость НЗП', get: a => financialAvailable(a) ? a.nzp.totalRubWithoutFasteners : null, unit: '₽' },
    { label: 'Простои персонала (прогноз)', get: a => a.simulation ? a.personnel.personnelIdlePct : null, unit: '%' },
    { label: 'Прибыль за смену', get: a => a.effectiveValidOutput === null || !financialAvailable(a) ? null : a.finance.profitRub, unit: '₽' },
    { label: 'Себестоимость единицы', get: a => financialAvailable(a) ? a.finance.unitCostRub : null, unit: '₽' },
  ];
  return <div className="mx-summary">
    <div className="mx-comparison-control"><label>Было: базовый лист <select value={project.compareBaselineSheetId ?? ''}
      onChange={event => { if (event.target.value) void props.onSetBaseline(event.target.value); }}><option value="">Выберите лист</option>
      {project.sheets.filter(item => item.id !== sheet.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button type="button" onClick={() => focusSection('mx-comparison')}>К сравнению</button></div>
    <section className="mx-bkizp" aria-label="Стенд БКИЗП">
      <details><summary><b>Б</b><span>Безопасность<strong>{analysis.bzp.safetyOk ? 'Нарушений нет' : 'Есть нарушения'}</strong></span></summary><div className="mx-detail-body">
        <NumberField label="Несчастные случаи" value={sheet.safety.accidentsCount} integer disabled={readOnly} onCommit={value => updateSafety('accidentsCount', value)} />
        <NumberField label="Опасные ситуации" value={sheet.safety.nearMissCount} integer disabled={readOnly} onCommit={value => updateSafety('nearMissCount', value)} />
        {sheet.safety.violations.map(violation => <NumberField key={violation.id} label={violation.title} value={violation.count} integer disabled={readOnly}
          onCommit={value => onEdit(next => { next.safety.violations.find(item => item.id === violation.id)!.count = value; })} />)}</div></details>
      <details><summary><b>К</b><span>Качество<strong>{num(stale ? null : analysis.bzp.qualityYieldPct)} %</strong></span></summary><div className="mx-detail-body">
        <p>{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной годный выпуск не определяет первичные предъявления: фактическое качество неизвестно.' : 'Прогноз качества по первичному выпуску.'}</p>
        <NumberField label="Годность в модели, %" value={sheet.shiftConfig.qualityYieldPct} max={100} disabled={readOnly}
          onCommit={value => onEdit(next => { next.shiftConfig.qualityYieldPct = value; })} />
        <NumberField label="Фактический брак, шт" value={sheet.shiftConfig.defectUnits} disabled={readOnly}
          onCommit={value => onEdit(next => { next.shiftConfig.defectUnits = value; })} />
        <p>Прогноз: первичный выпуск {num(stale ? null : analysis.simulation?.rawOutput)}, брак {num(stale ? null : analysis.simulation?.defectUnits)}, направлено на доработку {num(stale ? null : analysis.simulation?.reworkUnits)}.</p></div></details>
      <details><summary><b>И</b><span>Исполнение<strong>{num(output)} / {num(sheet.shiftConfig.targetOutput)} шт</strong></span></summary><div className="mx-detail-body"><p>Источник: {sheet.shiftConfig.marksMode === 'manual' ? 'ручные отметки' : 'сценарный прогноз DES'}. План не создаёт материалы на складе.</p><button type="button" onClick={props.onShift}>Открыть отметки смены</button></div></details>
      <details><summary><b>З</b><span>Затраты<strong>{rub(output === null || !knownFinance ? null : analysis.finance.profitRub)}</strong></span></summary><div className="mx-detail-body"><p>{analysis.finance.costScopeLabelRu}</p><button type="button" onClick={() => focusSection('mx-finance')}>Расшифровка финансов</button></div></details>
      <details><summary><b>П</b><span>Персонал<strong>{num(stale || !analysis.simulation ? null : analysis.personnel.personnelIdlePct)} % простоя</strong></span></summary><div className="mx-detail-body">
        <p>Прогноз по человеко-времени назначенных ресурсов. Простой рабочих мест: {num(stale || !analysis.simulation ? null : analysis.personnel.stationIdlePct)} %.</p>
        {(['workScore', 'teamScore', 'leaderScore', 'idleLimitPct'] as const).map(key => <NumberField key={key}
          label={{ workScore: 'Удовлетворённость работой, 0–10', teamScore: 'Работа команды, 0–10', leaderScore: 'Руководство, 0–10', idleLimitPct: 'Предельный простой, %' }[key]}
          value={sheet.personnel[key]} max={key === 'idleLimitPct' ? 100 : 10} disabled={readOnly} onCommit={value => onEdit(next => { next.personnel[key] = value; })} />)}</div></details>
    </section>
    <p className="mx-caption mx-scroll-hint">Прокрутите полосу вправо, чтобы увидеть все показатели БКИЗП.</p>
    <div className="mx-kpis">
      <button type="button" onClick={props.onShift}><span>Выпуск годных</span><strong>{num(output)} <small>шт</small></strong><small>{sheet.shiftConfig.marksMode === 'manual' ? 'Ручной факт' : 'Сценарный прогноз'}</small></button>
      <button type="button" onClick={() => focusSection('mx-yamazumi')}><span>ВПП и такт</span><strong>{num(stale || analysis.simulatedVppSec === null ? null : analysis.simulatedVppSec / 60)} <small>мин</small></strong><small>Сценарный прогноз · {sheet.shiftConfig.timeUnitConfirmed ? `Такт ${num(sheet.shiftConfig.taktSec)} с` : 'Секунды не подтверждены'}</small></button>
      <button type="button" onClick={props.onShift}><span>НЗП без метизов</span><strong>{num(knownFinance ? analysis.nzp.totalQtyWithoutFasteners : null)} <small>шт</small></strong><small>{rub(knownFinance ? analysis.nzp.totalRubWithoutFasteners : null)}</small></button>
      <button type="button" onClick={() => focusSection('mx-finance')}><span>Себестоимость единицы</span><strong>{rub(knownFinance ? analysis.finance.unitCostRub : null)}</strong><small>За одну смену · предварительно</small></button>
    </div>
    <div className="mx-summary-columns">
      <section id="mx-yamazumi" tabIndex={-1}><h2>Ямазуми: загрузка мощностей</h2><p className="mx-caption">Требуемая загрузка для такта и фактическая занятость — разные показатели.</p>
        {!sheet.shiftConfig.timeUnitConfirmed && <p className="mx-alert">Подтвердите секунды для оценки такта.</p>}
        <TableRegion label="Ямазуми: значения по рабочим местам"><table><thead><tr><th scope="col">Рабочее место</th><th scope="col">Цикл, с</th><th scope="col">К такту, %</th><th scope="col">Занятость, %</th></tr></thead><tbody>
          {stationRows.map(station => <tr key={station.stationId}><th scope="row"><button className="mx-station-link" data-spotlight-origin={station.stationId} onClick={() => props.onFocus(station.stationId)}>{station.title}</button>
            <div className="mx-yama-track" aria-hidden="true"><span style={{ width: `${Math.min(100, (stale ? 0 : station.loadPct ?? 0) / 2)}%` }} className={station.isOverTakt ? 'mx-overload' : ''} />{sheet.shiftConfig.timeUnitConfirmed && <i title="Такт = 100%" />}</div></th>
            <td>{num(stale ? null : station.elapsedCycleSec ?? station.durationSec)}</td><td>{num(stale ? null : station.loadPct)}</td><td>{num(stale || !analysis.simulation ? null : station.simulatedUtilizationPct)}</td></tr>)}
          {!stationRows.length && <tr><td colSpan={4}>Добавьте рабочие места для анализа.</td></tr>}</tbody></table></TableRegion>
        <p className="mx-caption">Пунктир — требуемый такт 100%; шкала полосы 0–200%. Нажмите название для перехода на схему.</p>
        <p>Узкое место: <strong>{analysis.bottleneck.title ?? 'Не задано'}</strong>. {analysis.bottleneck.reasonRu}</p>
        <p>Критический путь: {num(stale ? null : analysis.criticalPathLowerBoundSec)} с — нижняя оценка, не симуляционное ВПП.</p>
      </section>
      <section id="mx-comparison" tabIndex={-1}><h2>Было → Стало</h2>{before && baseline ? <>
        {before.calculationMetadata.engineVersion !== analysis.calculationMetadata.engineVersion && <p className="mx-alert">Версии расчётного ядра отличаются; сравнение предварительное.</p>}
        <TableRegion label="Сравнение смен"><table><thead><tr><th scope="col">Показатель</th><th scope="col">{baseline.name}</th><th scope="col">{sheet.name}</th><th scope="col">Изменение</th></tr></thead><tbody>
          {comparison.map(row => { const a = row.get(before), b = stale ? null : row.get(analysis); return <tr key={row.label}><th scope="row">{row.label}</th><td>{num(a)} {row.unit}</td><td>{num(b)} {row.unit}</td><td>{num(a === null || b === null ? null : b - a)} {row.unit}</td></tr>; })}
          <tr><th scope="row">Передаточные партии</th><td>{[...new Set(baseline.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.batchSize))].join(', ') || '—'}</td><td>шт</td></tr>
          <tr><th scope="row">Способы передачи</th><td>{[...new Set(baseline.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>{[...new Set(sheet.edges.map(edge => edge.method))].join(', ') || '—'}</td><td>—</td></tr>
        </tbody></table></TableRegion></> : <p>Добавьте или дублируйте лист, затем выберите базовое состояние в поле «Было».</p>}
        <section id="mx-finance" tabIndex={-1}><h2>Финансовая модель</h2><p><Provisional /> База исходных ставок: {periodNames[sheet.finance.costPeriod]}. Отчёт приведён к одной смене.</p>
          <p>{knownFinance ? analysis.finance.costScopeLabelRu : 'Расчёт недоступен: исправьте числовой ввод.'}</p>
          <details><summary>Постатейная расшифровка</summary><TableRegion label="Статьи финансовой модели"><table><thead><tr><th scope="col">Статья</th><th scope="col">За смену, ₽</th></tr></thead><tbody>
            {(Object.keys(COST_NAMES) as (keyof FinanceCostBreakdown)[]).map(key => <tr key={key}><th scope="row">{COST_NAMES[key]}</th><td>{num(knownFinance ? analysis.finance.breakdown[key] : null)}</td></tr>)}
            <tr><th scope="row">Итого расходы</th><td>{rub(knownFinance ? analysis.finance.totalPeriodCostRub : null)}</td></tr><tr><th scope="row">Выручка</th><td>{rub(knownFinance && output !== null ? analysis.finance.revenueRub : null)}</td></tr><tr><th scope="row">Прибыль</th><td>{rub(knownFinance && output !== null ? analysis.finance.profitRub : null)}</td></tr>
          </tbody></table></TableRegion></details></section>
      </section>
    </div>
  </div>;
}
