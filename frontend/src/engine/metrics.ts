import type {
  BottleneckResult, BzpSummary, FinanceResult, NormalizedGraph, NormalizedStation,
  PersonnelMetrics, ProcessSheet, SimulationResult, StationMetrics, TaktStatus, ValidationDiagnostic,
} from '../types/domain';
import { compareIds, topologicalSort } from './graphValidation';
import { validateAndNormalizeSheet } from './validator';

export interface MetricsOutputBasis {
  source: 'simulation' | 'manual' | 'test_zero' | 'unavailable';
  effectiveGoodOutput: number | null;
  qualitySource: 'simulation' | 'unavailable';
  qualityYieldPct: number | null;
  diagnostics: ValidationDiagnostic[];
}

export interface MetricsSimulationInput {
  simulation: SimulationResult | null;
  stationMetrics: readonly StationMetrics[];
  personnel: PersonnelMetrics;
  diagnostics: readonly ValidationDiagnostic[];
}

function diagnostic(code: ValidationDiagnostic['code'], messageRu: string, fieldPath = '',
  entityIds: string[] = [], severity: ValidationDiagnostic['severity'] = 'warning'): ValidationDiagnostic {
  return { code, messageRu, fieldPath, entityIds, severity };
}

function uniqueDiagnostics(items: ValidationDiagnostic[]): ValidationDiagnostic[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = JSON.stringify([item.code, item.severity, item.messageRu, item.entityIds, item.fieldPath]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Resolves one coherent output source; manual facts never fall back to DES. */
export function resolveMetricsOutput(sheet: ProcessSheet, simulation: SimulationResult | null): MetricsOutputBasis {
  const basis: MetricsOutputBasis = { source: 'unavailable', effectiveGoodOutput: null,
    qualitySource: 'unavailable', qualityYieldPct: null, diagnostics: [] };
  if (sheet.shiftConfig.marksMode === 'manual') {
    const manualDiagnostics = validateAndNormalizeSheet(sheet).diagnostics.filter((item) => item.fieldPath.startsWith('manualMarks'));
    basis.diagnostics.push(...manualDiagnostics);
    const finals = sheet.manualMarks.filter((mark) => mark.minute === sheet.shiftConfig.durationMin);
    const valid = finals.length === 1 && !manualDiagnostics.some((item) => item.severity === 'error')
      && Number.isFinite(finals[0]!.fact) && finals[0]!.fact >= 0;
    if (valid) {
      basis.source = 'manual';
      basis.effectiveGoodOutput = finals[0]!.fact;
    } else {
      basis.diagnostics.push(diagnostic('INCOMPLETE_MANUAL_DATA', 'Конечный ручной выпуск неизвестен: нужна единственная корректная отметка конца смены.', 'manualMarks'));
    }
    basis.diagnostics.push(diagnostic('PROVISIONAL_QUALITY_APPROXIMATION', 'Ручной годный выпуск не содержит числа первичных предъявлений; фактическое качество неизвестно.', 'manualMarks', [], 'info'));
  } else if (simulation) {
    basis.source = 'simulation';
    basis.effectiveGoodOutput = simulation.goodOutput;
    basis.qualitySource = 'simulation';
    basis.qualityYieldPct = simulation.rawOutput > 0 ? 100 * (simulation.goodOutput / simulation.rawOutput) : null;
  }
  if (sheet.testDivZeroMode) {
    basis.source = 'test_zero';
    basis.effectiveGoodOutput = 0;
  }
  basis.diagnostics = uniqueDiagnostics(basis.diagnostics);
  return basis;
}

function activeStation(station: NormalizedStation): boolean {
  return station.kind !== 'warehouse' && station.kind !== 'output' && station.kind !== 'ref';
}

function validTopology(graph: NormalizedGraph): boolean {
  const ids = graph.stations.map((station) => station.id);
  const idsSet = new Set(ids);
  if (idsSet.size !== ids.length || graph.topologicalOrder.length !== ids.length
    || new Set(graph.topologicalOrder).size !== ids.length || graph.topologicalOrder.some((id) => !idsSet.has(id))) return false;
  if (new Set(graph.edges.map((edge) => edge.id)).size !== graph.edges.length
    || graph.edges.some((edge) => !idsSet.has(edge.from) || !idsSet.has(edge.to))) return false;
  const rank = new Map(graph.topologicalOrder.map((id, index) => [id, index]));
  if (graph.edges.some((edge) => rank.get(edge.from)! >= rank.get(edge.to)!)) return false;
  return topologicalSort(ids, graph.edges).blockedIds.length === 0;
}

/** Exact positive-double decomposition avoids overflow when ranking ratios. */
function binaryNumber(value: number): { significand: bigint; exponent: number } {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  return exponent === 0 ? { significand: fraction, exponent: -1074 }
    : { significand: (1n << 52n) | fraction, exponent: exponent - 1023 - 52 };
}

interface Demand { station: NormalizedStation; duration: number; slots: number; load: number | null }

/** Compares D/slots exactly, without multiplying floating values into Infinity. */
function compareDemand(left: Demand, right: Demand): number {
  const a = binaryNumber(left.duration), b = binaryNumber(right.duration);
  let numerator = a.significand * BigInt(right.slots);
  let denominator = b.significand * BigInt(left.slots);
  if (a.exponent > b.exponent) numerator <<= BigInt(a.exponent - b.exponent);
  else denominator <<= BigInt(b.exponent - a.exponent);
  return numerator > denominator ? -1 : numerator < denominator ? 1 : compareIds(left.station.id, right.station.id);
}

/** Normalizes powers of two before division so finite results survive extremes. */
function demandLoad(duration: number, slots: number, takt: number): number | null {
  if (duration === 0) return 0;
  const a = binaryNumber(duration), b = binaryNumber(takt);
  let mantissa = Number(a.significand) / Number(b.significand) / slots * 100;
  let exponent = a.exponent - b.exponent;
  while (mantissa >= 2) { mantissa /= 2; exponent++; }
  while (mantissa < 1) { mantissa *= 2; exponent--; }
  const load = exponent < -1022 ? (mantissa * 2 ** (exponent + 1074)) * Number.MIN_VALUE
    : mantissa * 2 ** exponent;
  return Number.isFinite(load) ? load : null;
}

function unavailableBottleneck(reasonRu: string): BottleneckResult {
  return { stationId: null, title: null, loadPct: null, elapsedCycleSec: null,
    confidence: 'UNAVAILABLE', reasonRu };
}

function emptyMeasurement(station: NormalizedStation): StationMetrics {
  return { stationId: station.id, title: station.title, code: station.code,
    durationSec: station.durationSec, elapsedCycleSec: station.elapsedCycleSec, staff: station.staff,
    loadPct: null, isOverTakt: null, simulatedUtilizationPct: 0, busyTimeSec: 0,
    availableTimeSec: 0, processedUnits: 0 };
}

function modelDemand(station: NormalizedStation, sheet: ProcessSheet, takt: number,
  diagnostics: ValidationDiagnostic[]): Demand | null {
  const duration = station.elapsedCycleSec ?? station.durationSec;
  const entity = station.isGroup ? sheet.groups.find((group) => group.id === station.id) : sheet.nodes.find((node) => node.id === station.id);
  const splitValid = station.executionMode !== 'parallel_split'
    || (typeof entity?.elapsedCycleSec === 'number' && Number.isFinite(entity.elapsedCycleSec) && entity.elapsedCycleSec > 0);
  if (duration === null || !Number.isFinite(duration) || duration < 0 || !Number.isSafeInteger(station.staff)
    || station.staff < 1 || !['serial', 'parallel_independent', 'parallel_split'].includes(station.executionMode) || !splitValid) {
    diagnostics.push(diagnostic('MISSING_TIME_VALUE', 'Для ресурсной загрузки нужны корректные время цикла, staff и явный цикл совместной операции.', 'stations', [station.id]));
    return null;
  }
  const slots = station.executionMode === 'parallel_independent' ? station.staff : 1;
  const load = Number.isFinite(takt) && takt > 0 ? demandLoad(duration, slots, takt) : null;
  if (load === null && Number.isFinite(takt) && takt > 0) diagnostics.push(diagnostic('NEGATIVE_VALUE', 'Ресурсная загрузка выходит за представимый числовой диапазон.', 'shiftConfig.taktSec', [station.id]));
  return { station, duration, slots, load };
}

/** Computes demand/capacity metrics without rerunning simulation or finances. */
export function computeMetricsAndBzp(sheet: ProcessSheet, graph: NormalizedGraph,
  simOut: MetricsSimulationInput, finance: FinanceResult): {
    taktStatus: TaktStatus; bottleneck: BottleneckResult; bzp: BzpSummary;
    stationMetrics: StationMetrics[]; diagnostics: ValidationDiagnostic[];
  } {
  const basis = resolveMetricsOutput(sheet, simOut.simulation);
  const diagnostics = [...simOut.diagnostics, ...basis.diagnostics];
  if (!simOut.simulation && simOut.diagnostics.length === 0) diagnostics.push(diagnostic('SIMULATION_INPUT_UNSUPPORTED', 'Симуляционные измерения отсутствуют; нулевые числовые заполнители не являются фактом выпуска или простоя.'));
  let orderCompletionPct = 0;
  const target = sheet.shiftConfig.targetOutput;
  if (target === 0) diagnostics.push(diagnostic('DIVISION_BY_ZERO', 'Процент выполнения не определён при нулевой цели; поле содержит служебный ноль.', 'shiftConfig.targetOutput'));
  else if (basis.effectiveGoodOutput !== null && Number.isFinite(target) && target > 0) {
    const ratio = demandLoad(basis.effectiveGoodOutput, 1, target);
    if (ratio === null) diagnostics.push(diagnostic('NEGATIVE_VALUE', 'Процент выполнения не представим; поле содержит служебный ноль.', 'shiftConfig.targetOutput'));
    else orderCompletionPct = ratio;
  } else if (basis.effectiveGoodOutput === null) {
    diagnostics.push(diagnostic(sheet.shiftConfig.marksMode === 'manual' ? 'INCOMPLETE_MANUAL_DATA' : 'SIMULATION_INPUT_UNSUPPORTED',
      'Фактический процент выполнения неизвестен; числовое поле содержит служебный ноль.', 'bzp.orderCompletionPct'));
  } else diagnostics.push(diagnostic('NEGATIVE_VALUE', 'Нужна конечная положительная цель для процента выполнения.', 'shiftConfig.targetOutput'));
  const active = graph.stations.filter(activeStation);
  const activeIds = new Set(active.map((station) => station.id));
  const observations = new Map<string, StationMetrics>();
  let observationsValid = true;
  for (const measurement of simOut.stationMetrics) {
    if (!activeIds.has(measurement.stationId) || observations.has(measurement.stationId)) observationsValid = false;
    observations.set(measurement.stationId, measurement);
  }
  if (!observationsValid) diagnostics.push(diagnostic('SIMULATION_INPUT_UNSUPPORTED', 'Симуляционные метрики содержат чужие или повторные ID станций.', 'stationMetrics'));
  const topologyValid = validTopology(graph);
  const takt = sheet.shiftConfig.taktSec;
  const globalApplicable = topologyValid && Number.isFinite(takt) && takt > 0 && observationsValid;
  if (!globalApplicable) diagnostics.push(diagnostic('BOTTLENECK_ESTIMATE_ONLY', 'Для сравнения с тактом требуется корректный DAG, положительный такт и однозначные метрики станций.', 'graph'));
  const byId = new Map(active.map((station) => [station.id, station]));
  const ordered = topologyValid ? graph.topologicalOrder.filter((id) => activeIds.has(id)).map((id) => byId.get(id)!)
    : [...active].sort((a, b) => compareIds(a.id, b.id));
  const demands = new Map<string, Demand | null>();
  const stationMetrics = ordered.map((station) => {
    const demand = modelDemand(station, sheet, takt, diagnostics);
    demands.set(station.id, demand);
    const observed = observations.get(station.id);
    if (!observed) diagnostics.push(diagnostic('BOTTLENECK_ESTIMATE_ONLY', 'Симуляционные измерения станции отсутствуют; нулевые поля являются заполнителями.', 'stationMetrics', [station.id]));
    const loadPct = globalApplicable && sheet.shiftConfig.timeUnitConfirmed ? demand?.load ?? null : null;
    return { ...(observed ?? emptyMeasurement(station)), loadPct, isOverTakt: loadPct === null ? null : loadPct > 100 };
  });
  let taktStatus: TaktStatus;
  if (!globalApplicable) taktStatus = 'NOT_APPLICABLE';
  else if (!sheet.shiftConfig.timeUnitConfirmed) {
    taktStatus = 'UNCONFIRMED_UNITS';
    diagnostics.push(diagnostic('UNCONFIRMED_TIME_UNIT', 'Единицы времени не подтверждены: сравнение с тактом заблокировано.', 'shiftConfig.timeUnitConfirmed'));
  } else if (stationMetrics.length === 0 || stationMetrics.some((station) => station.loadPct === null)) taktStatus = 'NOT_APPLICABLE';
  else taktStatus = stationMetrics.some((station) => station.isOverTakt) ? 'OVER_TAKT' : 'WITHIN_TAKT';
  const candidates = [...demands.values()].filter((demand): demand is Demand => demand !== null && demand.duration > 0).sort(compareDemand);
  let bottleneck = unavailableBottleneck('Нет станции с известным положительным временем цикла и корректными ресурсами.');
  if (globalApplicable && candidates[0]) {
    const candidate = candidates[0];
    const gateReason = sheet.shiftConfig.timeUnitConfirmed ? 'Предполагаемая станция по требуемой ресурсной нагрузке.'
      : 'Предполагаемая станция по введённым длительностям; сравнение с тактом заблокировано.';
    const incomplete = !simOut.simulation || stationMetrics.some((station) => !observations.has(station.stationId)
      || demands.get(station.stationId)?.load == null);
    bottleneck = { stationId: candidate.station.id, title: candidate.station.title,
      elapsedCycleSec: candidate.station.elapsedCycleSec, loadPct: sheet.shiftConfig.timeUnitConfirmed ? candidate.load : null,
      confidence: 'PROVISIONAL_ESTIMATE', reasonRu: `${gateReason} ${incomplete ? 'Симуляционные измерения или модель неполны. ' : ''}Конечная подача и ограничения логистики не подтверждают глобальное узкое место.` };
    diagnostics.push(diagnostic('BOTTLENECK_ESTIMATE_ONLY', bottleneck.reasonRu, 'bottleneck', [candidate.station.id]));
  }
  return { taktStatus, bottleneck, stationMetrics,
    bzp: { safetyOk: sheet.safety.accidentsCount === 0 && sheet.safety.nearMissCount === 0
      && sheet.safety.violations.every((violation) => violation.count === 0), qualityYieldPct: basis.qualityYieldPct,
      orderCompletionPct, profitRub: finance.profitRub,
      personnelIdlePct: simOut.simulation ? simOut.personnel.personnelIdlePct : null },
    diagnostics: uniqueDiagnostics(diagnostics) };
}
