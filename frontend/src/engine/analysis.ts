import {
  CURRENT_ENGINE_VERSION, type FinanceResult, type NzpResult, type PersonnelMetrics,
  type ProcessSheet, type SheetAnalysisResult, type ValidationDiagnostic,
} from '../types/domain';
import { computeCriticalPathLowerBound } from './criticalPath';
import { computeInputHash } from './hash';
import { computeMetricsAndBzp, resolveMetricsOutput } from './metrics';
import { calculateFinance, calculateNzp } from './nzpAndFinance';
import { runDiscreteSimulation, SimulationInputError, type SimulationRun } from './simulator';
import { validateAndNormalizeSheet } from './validator';

function numericFailure(error: RangeError, fieldPath: string): ValidationDiagnostic {
  return { code: 'NEGATIVE_VALUE', severity: 'error', entityIds: [], fieldPath,
    messageRu: `Расчёт недоступен: ${error.message}` };
}

function unique(items: ValidationDiagnostic[]): ValidationDiagnostic[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function unavailablePersonnel(sheet: ProcessSheet): PersonnelMetrics {
  return { totalOperatorsCount: 0, totalAvailablePersonSec: 0, totalBusyPersonSec: 0,
    personnelIdlePct: null, stationIdlePct: null, exceedsIdleLimit: false,
    idleLimitPct: Number.isFinite(sheet.personnel.idleLimitPct) ? sheet.personnel.idleLimitPct : 0,
    workScore: Number.isFinite(sheet.personnel.workScore) ? sheet.personnel.workScore : 0,
    teamScore: Number.isFinite(sheet.personnel.teamScore) ? sheet.personnel.teamScore : 0,
    leaderScore: Number.isFinite(sheet.personnel.leaderScore) ? sheet.personnel.leaderScore : 0 };
}

/** Frozen numeric result fields use explicit unavailable diagnostics and a scope label. */
function unavailableFinance(sheet: ProcessSheet): FinanceResult {
  return { accountingStatus: 'PROVISIONAL', costPeriod: sheet.finance.costPeriod,
    costAccountingMode: sheet.finance.costAccountingMode, depreciationMode: sheet.finance.depreciationMode,
    derivedOperatorCount: 0, derivedOtkCount: 0, derivedLogistCount: 0, derivedTablesCount: 0,
    breakdown: { operatorsLaborRub: 0, otkLaborRub: 0, logistLaborRub: 0, managementLaborRub: 0,
      areaRentRub: 0, tablesAndEquipmentRub: 0, fixedOverheadRub: 0, nodeOverheadRub: 0,
      transportCostRub: 0, materialsConsumedRub: 0, safetyFinesRub: 0, clientClaimsRub: 0,
      endingWipReferenceRub: 0 },
    totalPeriodCostRub: 0, revenueRub: 0, profitRub: 0, unitCostRub: null, divisionByZero: false,
    costScopeLabelRu: 'Финансовая модель не рассчитана: исправьте ошибки ввода. Числовые поля являются служебными заполнителями.' };
}

/** Composes one deterministic analysis; timestamps are supplied by the UI, never read here. */
export function analyzeSheet(sheet: ProcessSheet, calculatedAt = ''): SheetAnalysisResult {
  const validation = validateAndNormalizeSheet(sheet);
  // The validator deliberately clears topology on any error, including manual
  // observations. Normalize the separate automatic scenario as its own input.
  const forecastSheet = sheet.shiftConfig.marksMode === 'manual'
    ? { ...sheet, shiftConfig: { ...sheet.shiftConfig, marksMode: 'auto' as const } } : sheet;
  const forecastValidation = forecastSheet === sheet ? validation : validateAndNormalizeSheet(forecastSheet);
  const graph = forecastValidation.normalizedGraph;
  const cp = computeCriticalPathLowerBound(graph);
  const diagnostics = [...validation.diagnostics, ...cp.diagnostics];
  let run: SimulationRun | null = null;
  try {
    // Manual observations do not constrain the separate scenario forecast. They are
    // validated against the original sheet and selected below, never replaced by DES.
    run = runDiscreteSimulation(graph, forecastSheet);
    diagnostics.push(...run.diagnostics);
  } catch (error) {
    if (!(error instanceof SimulationInputError)) throw error;
    diagnostics.push(...error.diagnostics);
  }
  const basis = resolveMetricsOutput(sheet, run?.simulation ?? null);
  diagnostics.push(...basis.diagnostics);
  let nzp: NzpResult;
  try { nzp = calculateNzp(sheet.nzpItems); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    diagnostics.push(numericFailure(error, 'nzpItems'));
    nzp = { totalQtyWithoutFasteners: 0, totalRubWithoutFasteners: 0,
      deltaQtyWithoutFasteners: 0, fastenersQty: 0, items: [] };
  }
  let finance: FinanceResult;
  try {
    const defects = sheet.shiftConfig.marksMode === 'manual'
      ? sheet.shiftConfig.defectUnits : run?.simulation.defectUnits ?? 0;
    const calculation = calculateFinance(sheet, graph, basis.effectiveGoodOutput, defects);
    finance = calculation.finance; diagnostics.push(...calculation.diagnostics);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    diagnostics.push(numericFailure(error, 'finance'));
    finance = unavailableFinance(sheet);
  }
  const personnel = run?.personnel ?? unavailablePersonnel(sheet);
  const metrics = computeMetricsAndBzp(sheet, graph, { simulation: run?.simulation ?? null,
    stationMetrics: run?.stationMetrics ?? [], personnel, diagnostics }, finance);
  const all = unique(metrics.diagnostics);
  const errors = all.filter((item) => item.severity === 'error');
  const manualInvalid = validation.errors.some((item) => item.fieldPath.startsWith('manualMarks'));
  const marks = sheet.shiftConfig.marksMode === 'manual'
    ? manualInvalid ? [] : sheet.manualMarks.map((mark) => ({ ...mark, deviation: mark.fact - mark.plan }))
    : run?.marks ?? [];
  return { isValid: errors.length === 0, validation: all, errors,
    warnings: all.filter((item) => item.severity === 'warning'), normalizedGraph: graph,
    stationMetrics: metrics.stationMetrics, criticalPathLowerBoundSec: cp.criticalPathLowerBoundSec,
    criticalPathStationIds: cp.criticalPathStationIds, simulatedVppSec: run?.simulation.simulatedVppSec ?? null,
    simulatedValidOutput: run?.simulation.goodOutput ?? 0, simulatedRawOutput: run?.simulation.rawOutput ?? 0,
    effectiveValidOutput: basis.effectiveGoodOutput,
    outputStatus: !forecastValidation.isValid ? 'INVALID_GRAPH'
      : sheet.shiftConfig.marksMode === 'manual' && basis.effectiveGoodOutput === null
      ? 'INCOMPLETE_MANUAL_DATA' : 'OK',
    simulation: run?.simulation ?? null, marks, nzp, finance, bottleneck: metrics.bottleneck,
    personnel, bzp: metrics.bzp, taktStatus: metrics.taktStatus,
    calculationMetadata: { engineVersion: CURRENT_ENGINE_VERSION, schemaVersion: sheet.schemaVersion,
      inputHash: computeInputHash(sheet), calculatedAt, isProvisional: true } };
}
