import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';
import { validateAndNormalizeSheet } from '../validator';
import { runDiscreteSimulation } from '../simulator';
import { calculateFinance } from '../nzpAndFinance';
import { computeMetricsAndBzp, resolveMetricsOutput, type MetricsSimulationInput } from '../metrics';

function model(duration = 5, staff = 1, mode: 'serial' | 'parallel_independent' | 'parallel_split' = 'serial') {
  const sheet = createEmptySheet('qa-metrics');
  sheet.nodes[0]!.stockQty = 4;
  Object.assign(sheet.nodes[1]!, { timeValue: duration, staff, executionMode: mode });
  if (mode === 'parallel_split') sheet.nodes[1]!.elapsedCycleSec = duration;
  for (const edge of sheet.edges) { edge.timeValue = 0; edge.batchSize = 1; }
  Object.assign(sheet.shiftConfig, { durationMin: 1, controlMarkMinutes: [], timeUnitConfirmed: true,
    taktSec: 5, targetOutput: 4 });
  return sheet;
}

function inputs(sheet: ProcessSheet) {
  const validation = validateAndNormalizeSheet(sheet);
  expect(validation.errors).toEqual([]);
  const graph = validation.normalizedGraph;
  const run = runDiscreteSimulation(graph, sheet);
  const basis = resolveMetricsOutput(sheet, run.simulation);
  const financeResult = calculateFinance(sheet, graph, basis.effectiveGoodOutput, run.simulation.defectUnits);
  return { graph, run, basis, finance: financeResult.finance };
}

function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

describe('independent DES → output basis → finance → metrics integration', () => {
  it('keeps simulated quality coherent and charges the resolved good output once', () => {
    const sheet = model(); sheet.shiftConfig.qualityYieldPct = 50;
    const { graph, run, basis, finance } = inputs(sheet);
    const result = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(run.simulation).toMatchObject({ rawOutput: 4, goodOutput: 2, defectUnits: 2, reworkUnits: 0 });
    expect(basis).toMatchObject({ source: 'simulation', effectiveGoodOutput: 2, qualityYieldPct: 50 });
    expect(finance.revenueRub).toBe(2 * sheet.finance.revenuePerUnitRub);
    expect(result.bzp).toMatchObject({ qualityYieldPct: 50, orderCompletionPct: 50,
      profitRub: finance.profitRub, personnelIdlePct: run.personnel.personnelIdlePct });
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: 100, elapsedCycleSec: 5,
      busyTimeSec: 20, availableTimeSec: 60, processedUnits: 4 });
    expect(result.taktStatus).toBe('WITHIN_TAKT');
    expect(result.bottleneck.confidence).toBe('PROVISIONAL_ESTIMATE');
  });

  it.each([
    ['serial', 180, 2, 150, 'OVER_TAKT'],
    ['parallel_independent', 180, 2, 75, 'WITHIN_TAKT'],
    ['parallel_split', 90, 2, 75, 'WITHIN_TAKT'],
  ] as const)('retains measured %s utilization while applying required capacity', (mode, duration, staff, load, status) => {
    const sheet = model(duration, staff, mode);
    sheet.nodes[0]!.stockQty = 1;
    sheet.shiftConfig.durationMin = 20; sheet.shiftConfig.taktSec = 120;
    const { graph, run, finance } = inputs(sheet);
    const result = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(result.stationMetrics[0]).toEqual({ ...run.stationMetrics[0], loadPct: load, isOverTakt: load > 100 });
    expect(result.taktStatus).toBe(status);
    expect(result.stationMetrics[0]!.elapsedCycleSec).toBe(duration);
    expect(result.stationMetrics[0]!.simulatedUtilizationPct).toBeLessThan(20);
  });

  it('gates takt without deleting measured utilization, manual facts or finance', () => {
    const sheet = model(8); sheet.shiftConfig.timeUnitConfirmed = false;
    sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [{ minute: 1, plan: 4, fact: 3, reason: 'Подтверждённый факт' }];
    const { graph, run, basis, finance } = inputs(sheet);
    const result = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(basis).toMatchObject({ source: 'manual', effectiveGoodOutput: 3, qualityYieldPct: null });
    expect(result.taktStatus).toBe('UNCONFIRMED_UNITS');
    expect(result.stationMetrics[0]).toEqual({ ...run.stationMetrics[0], loadPct: null, isOverTakt: null });
    expect(result.bottleneck).toMatchObject({ loadPct: null, confidence: 'PROVISIONAL_ESTIMATE' });
    expect(result.bzp).toMatchObject({ orderCompletionPct: 75, qualityYieldPct: null, profitRub: finance.profitRub });
    expect(run.simulation.goodOutput).toBe(4);
    expect(finance.revenueRub).toBe(3 * sheet.finance.revenuePerUnitRub);
  });

  it('distinguishes manual unknown from manual zero while preserving physical forecast', () => {
    const sheet = model(); sheet.shiftConfig.marksMode = 'manual';
    const { graph, run, basis, finance } = inputs(sheet);
    const unknown = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(basis).toMatchObject({ source: 'unavailable', effectiveGoodOutput: null, qualityYieldPct: null });
    expect(finance).toMatchObject({ divisionByZero: false, unitCostRub: null });
    expect(unknown.bzp.orderCompletionPct).toBe(0);
    expect(unknown.diagnostics.some((d) => d.code === 'INCOMPLETE_MANUAL_DATA'
      && d.fieldPath === 'bzp.orderCompletionPct' && /служебный ноль/.test(d.messageRu))).toBe(true);
    sheet.manualMarks = [{ minute: 1, plan: 4, fact: 0, reason: '' }];
    const knownBasis = resolveMetricsOutput(sheet, run.simulation);
    const knownFinance = calculateFinance(sheet, graph, knownBasis.effectiveGoodOutput, run.simulation.defectUnits).finance;
    expect(knownBasis).toMatchObject({ source: 'manual', effectiveGoodOutput: 0 });
    expect(knownFinance).toMatchObject({ divisionByZero: true, unitCostRub: null });
    expect(run.simulation.goodOutput).toBe(4);
  });

  it('test zero overrides only monetary/output basis without changing simulated quality', () => {
    const sheet = model(); sheet.shiftConfig.qualityYieldPct = 50; sheet.testDivZeroMode = true;
    const { graph, run, basis, finance } = inputs(sheet);
    expect(basis).toMatchObject({ source: 'test_zero', effectiveGoodOutput: 0, qualityYieldPct: 50 });
    expect(finance).toMatchObject({ revenueRub: 0, divisionByZero: true, unitCostRub: null });
    expect(computeMetricsAndBzp(sheet, graph, run, finance).bzp)
      .toMatchObject({ qualityYieldPct: 50, orderCompletionPct: 0 });
    expect(run.simulation).toMatchObject({ rawOutput: 4, goodOutput: 2, defectUnits: 2 });
  });

  it('unknown DES and zero target expose placeholders instead of known utilization or completion', () => {
    const sheet = model(); const { graph, run } = inputs(sheet);
    const basis = resolveMetricsOutput(sheet, null);
    const finance = calculateFinance(sheet, graph, basis.effectiveGoodOutput, 0).finance;
    const noSimulation: MetricsSimulationInput = { simulation: null, stationMetrics: [],
      personnel: run.personnel, diagnostics: [] };
    const result = computeMetricsAndBzp(sheet, graph, noSimulation, finance);
    expect(result.bzp).toMatchObject({ qualityYieldPct: null, orderCompletionPct: 0, personnelIdlePct: null });
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: 100, busyTimeSec: 0, availableTimeSec: 0 });
    expect(result.diagnostics.some((d) => /заполнител|служебный ноль/.test(d.messageRu))).toBe(true);
    expect(finance).toMatchObject({ divisionByZero: false, unitCostRub: null });
    sheet.shiftConfig.targetOutput = 0;
    const zero = computeMetricsAndBzp(sheet, graph, noSimulation, finance);
    expect(zero.bzp.orderCompletionPct).toBe(0);
    expect(zero.diagnostics.some((d) => d.code === 'DIVISION_BY_ZERO' && d.fieldPath === 'shiftConfig.targetOutput')).toBe(true);
  });

  it('computes safely from frozen actual DES, finance, graph and sheet inputs', () => {
    const sheet = model(7); const { graph, run, finance } = inputs(sheet);
    for (const value of [sheet, graph, run, finance]) freeze(value);
    const first = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(computeMetricsAndBzp(sheet, graph, run, finance)).toEqual(first);
    expect(resolveMetricsOutput(sheet, run.simulation).effectiveGoodOutput).toBe(4);
  });
});

describe('independent exact ranking and number-boundary regressions', () => {
  it('ranks actual required ratios above rounded equal percentages and ID order', () => {
    const sheet = model(1); const { graph, run, finance } = inputs(sheet);
    const original = graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!;
    const second: ProcessNode = { ...sheet.nodes[1]!, id: 'z', staff: 9007199254740991,
      executionMode: 'parallel_independent' };
    sheet.nodes.push(second);
    // N/(N+1) is greater than (N-1)/N even when both round to the same double.
    const a = { ...original, id: 'a', elapsedCycleSec: 9007199254740989,
      staff: 9007199254740990, executionMode: 'parallel_independent' as const };
    const z = { ...original, id: 'z', elapsedCycleSec: 9007199254740990,
      staff: 9007199254740991, executionMode: 'parallel_independent' as const };
    graph.stations = graph.stations.map((s) => s.id === original.id ? a : s).concat(z);
    graph.edges = [
      { ...graph.edges[0]!, id: 'source_a', to: 'a' },
      { ...graph.edges[0]!, id: 'source_z', to: 'z' },
      { ...graph.edges[1]!, id: 'a_output', from: 'a' },
      { ...graph.edges[1]!, id: 'z_output', from: 'z' },
    ];
    graph.topologicalOrder = [graph.sourceIds[0]!, 'a', 'z', graph.outputIds[0]!];
    sheet.shiftConfig.taktSec = 1;
    const simOut = { ...run, stationMetrics: [] };
    const result = computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.stationMetrics[0]!.loadPct).toBe(result.stationMetrics[1]!.loadPct);
    expect(result.bottleneck.stationId).toBe('z');
    sheet.shiftConfig.timeUnitConfirmed = false;
    expect(computeMetricsAndBzp(sheet, graph, simOut, finance).bottleneck)
      .toMatchObject({ stationId: 'z', loadPct: null, confidence: 'PROVISIONAL_ESTIMATE' });
  });

  it.each([
    [Number.MIN_VALUE, 1, 150, Number.MIN_VALUE],
    [Number.MIN_VALUE, 1, 200, 0],
    [Number.MIN_VALUE, 1, 100, Number.MIN_VALUE],
    [Number.MIN_VALUE * 2, 2, 100, Number.MIN_VALUE],
    [Number.MAX_VALUE, 2, Number.MAX_VALUE, 50],
    [Number.MAX_VALUE, 1, Number.MAX_VALUE, 100],
  ])('retains representable load for D=%s / slots=%s / T=%s', (duration, slots, takt, expected) => {
    const sheet = model(); const { graph, run, finance } = inputs(sheet);
    const station = graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!;
    Object.assign(station, { elapsedCycleSec: duration, staff: slots, executionMode: 'parallel_independent' });
    sheet.shiftConfig.taktSec = takt;
    const result = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(result.stationMetrics[0]!.loadPct).toBe(expected);
    expect(result.taktStatus).toBe('WITHIN_TAKT');
  });

  it('does not substitute available utilization for invalid resource demand', () => {
    const sheet = model(); const { graph, run, finance } = inputs(sheet);
    const station = graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!;
    station.staff = 1.5;
    const result = computeMetricsAndBzp(sheet, graph, run, finance);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: null, isOverTakt: null,
      busyTimeSec: run.stationMetrics[0]!.busyTimeSec });
    expect(result.bottleneck.confidence).toBe('UNAVAILABLE');
  });
});
