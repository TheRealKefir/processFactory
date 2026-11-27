import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { NormalizedGraph, PersonnelMetrics, ProcessSheet, SimulationResult, StationMetrics, ValidationDiagnostic } from '../../types/domain';
import { validateAndNormalizeSheet } from '../validator';
import { calculateFinance } from '../nzpAndFinance';

async function api() {
  const module = await import('../metrics').catch(() => null);
  expect(module, 'metrics module must exist').not.toBeNull();
  return module!;
}

function model(duration = 180, staff = 2, mode: 'serial' | 'parallel_independent' | 'parallel_split' = 'serial') {
  const sheet = createEmptySheet('metrics');
  sheet.shiftConfig.timeUnitConfirmed = true;
  Object.assign(sheet.nodes[1]!, { timeValue: duration, staff, executionMode: mode });
  if (mode === 'parallel_split') sheet.nodes[1]!.elapsedCycleSec = duration;
  return sheet;
}

function sim(counts: Partial<SimulationResult> = {}): SimulationResult {
  return { completed: true, horizonSec: 1200, rawOutput: 10, goodOutput: 6, defectUnits: 3, reworkUnits: 1,
    firstRawOutputLeadTimeSec: 10, firstGoodOutputLeadTimeSec: 20, meanGoodLeadTimeSec: 50,
    medianGoodLeadTimeSec: 50, simulatedVppSec: 20, logistBusyTimeSec: 0, logistUtilizationPct: null,
    vaTimeSec: 240, nvaTimeSec: 60, ...counts };
}

const people: PersonnelMetrics = { totalOperatorsCount: 2, totalAvailablePersonSec: 2400,
  totalBusyPersonSec: 1800, personnelIdlePct: 25, stationIdlePct: 20, idleLimitPct: 10,
  exceedsIdleLimit: true, workScore: 8, teamScore: 8, leaderScore: 8 };

function measurements(graph: NormalizedGraph): StationMetrics[] {
  return graph.stations.filter((s) => s.kind !== 'warehouse' && s.kind !== 'output').map((s) => ({
    stationId: s.id, title: s.title, code: s.code, durationSec: s.durationSec, elapsedCycleSec: s.elapsedCycleSec,
    staff: s.staff, loadPct: null, isOverTakt: null, simulatedUtilizationPct: 10, busyTimeSec: 24,
    availableTimeSec: 240, processedUnits: 1,
  }));
}

async function compute(sheet: ProcessSheet, simulation: SimulationResult | null = sim()) {
  const module = await api();
  const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
  const output = module.resolveMetricsOutput(sheet, simulation);
  const finance = calculateFinance(sheet, graph, output.effectiveGoodOutput, simulation?.defectUnits ?? 0).finance;
  const simOut = { simulation, stationMetrics: measurements(graph), personnel: people, diagnostics: [] };
  return { result: module.computeMetricsAndBzp(sheet, graph, simOut, finance), graph, simOut, finance };
}

describe('resource demand metrics', () => {
  it.each([
    ['serial', 180, 150, 'OVER_TAKT'],
    ['parallel_independent', 180, 75, 'WITHIN_TAKT'],
    ['parallel_split', 90, 75, 'WITHIN_TAKT'],
  ] as const)('M1–M3 %s retains per-unit elapsed', async (mode, duration, load, status) => {
    const { result } = await compute(model(duration, 2, mode));
    expect(result.taktStatus).toBe(status);
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: load, isOverTakt: load > 100,
      elapsedCycleSec: duration, simulatedUtilizationPct: 10, busyTimeSec: 24, availableTimeSec: 240 });
    expect(result.bottleneck.confidence).toBe('PROVISIONAL_ESTIMATE');
  });

  it('M4 compares full precision at the 100% boundary', async () => {
    expect((await compute(model(240, 2, 'parallel_independent'))).result.taktStatus).toBe('WITHIN_TAKT');
    const over = (await compute(model(240.0001, 2, 'parallel_independent'))).result;
    expect(over.taktStatus).toBe('OVER_TAKT');
    expect(over.stationMetrics[0]!.loadPct).toBeGreaterThan(100);
  });

  it.each(['serial', 'parallel_independent', 'parallel_split'] as const)('M5 blocks takt comparison for unconfirmed %s', async (mode) => {
    const sheet = model(180, 2, mode); sheet.shiftConfig.timeUnitConfirmed = false;
    const { result } = await compute(sheet);
    expect(result.taktStatus).toBe('UNCONFIRMED_UNITS');
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: null, isOverTakt: null });
    expect(result.bottleneck).toMatchObject({ stationId: sheet.nodes[1]!.id, loadPct: null, confidence: 'PROVISIONAL_ESTIMATE' });
    expect(result.bottleneck.reasonRu).toMatch(/заблокировано/i);
  });

  it('M6 selects the stable ID tie independent of utilization and array order', async () => {
    const sheet = model(120, 1);
    sheet.nodes[1]!.id = 'z'; sheet.edges[0]!.to = 'z'; sheet.edges[1]!.from = 'z';
    sheet.nodes.push({ ...sheet.nodes[1]!, id: 'a', staff: 2, executionMode: 'parallel_independent', timeValue: 240 });
    sheet.edges.push({ ...sheet.edges[0]!, id: 'branch_in', to: 'a' }, { ...sheet.edges[1]!, id: 'branch_out', from: 'a' });
    const { result, graph, simOut, finance } = await compute(sheet);
    expect(result.bottleneck.stationId).toBe('a');
    simOut.stationMetrics.find((s) => s.stationId === 'z')!.simulatedUtilizationPct = 99;
    graph.stations.reverse(); graph.edges.reverse(); simOut.stationMetrics.reverse();
    expect((await api()).computeMetricsAndBzp(sheet, graph, simOut, finance).bottleneck.stationId).toBe('a');
  });

  it('M7 demand load remains over takt despite finite-supply underutilization', async () => {
    const { result } = await compute(model(240, 1));
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: 200, simulatedUtilizationPct: 10 });
    expect(result.bottleneck.confidence).toBe('PROVISIONAL_ESTIMATE');
  });

  it('M8 zero cycles meet takt but do not invent a bottleneck', async () => {
    const { result } = await compute(model(0, 1));
    expect(result.taktStatus).toBe('WITHIN_TAKT');
    expect(result.bottleneck).toMatchObject({ stationId: null, loadPct: null, confidence: 'UNAVAILABLE' });
  });

  it('M8 passive-only DAG has no applicable station takt', async () => {
    const sheet = model();
    sheet.nodes.splice(1, 1); sheet.edges.splice(1, 1); sheet.edges[0]!.to = sheet.nodes[1]!.id;
    const { result } = await compute(sheet);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.stationMetrics).toEqual([]);
    expect(result.bottleneck.confidence).toBe('UNAVAILABLE');
  });

  it('invalid graph or takt blocks all load values', async () => {
    const sheet = model();
    const { graph, simOut, finance } = await compute(sheet);
    const module = await api();
    graph.topologicalOrder = [];
    expect(module.computeMetricsAndBzp(sheet, graph, simOut, finance)).toMatchObject({ taktStatus: 'NOT_APPLICABLE', bottleneck: { confidence: 'UNAVAILABLE' } });
    graph.topologicalOrder = validateAndNormalizeSheet(sheet).normalizedGraph.topologicalOrder;
    sheet.shiftConfig.taktSec = NaN;
    const result = module.computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.stationMetrics[0]!.loadPct).toBeNull();
  });

  it('missing station observation preserves demand with explicit measurement diagnostic', async () => {
    const sheet = model();
    const { graph, simOut, finance } = await compute(sheet); simOut.stationMetrics = [];
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.stationMetrics[0]).toMatchObject({ loadPct: 150, busyTimeSec: 0, processedUnits: 0 });
    expect(result.diagnostics.some((d) => d.code === 'BOTTLENECK_ESTIMATE_ONLY')).toBe(true);
  });

  it.each(['duplicate', 'foreign'])('rejects ambiguous %s station measurements', async (kind) => {
    const sheet = model();
    const { graph, simOut, finance } = await compute(sheet);
    simOut.stationMetrics.push({ ...simOut.stationMetrics[0]!, ...(kind === 'foreign' ? { stationId: 'ghost' } : {}) });
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.diagnostics.some((d) => d.code === 'SIMULATION_INPUT_UNSUPPORTED')).toBe(true);
  });

  it('unrepresentable ratios stay null and give no false within-takt result', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!.elapsedCycleSec = Number.MAX_VALUE;
    sheet.shiftConfig.taktSec = Number.MIN_VALUE;
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.stationMetrics[0]!.loadPct).toBeNull();
  });

  it('retains representable subnormal load instead of underflowing the scale first', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!.elapsedCycleSec = Number.MIN_VALUE;
    sheet.shiftConfig.taktSec = 200;
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.stationMetrics[0]!.loadPct).toBe(0);
    sheet.shiftConfig.taktSec = 150;
    expect((await api()).computeMetricsAndBzp(sheet, graph, simOut, finance).stationMetrics[0]!.loadPct).toBe(Number.MIN_VALUE);
  });

  it('handles large finite load without overflowing numerator or capacity', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    const station = graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!;
    station.elapsedCycleSec = Number.MAX_VALUE;
    sheet.shiftConfig.taktSec = Number.MAX_VALUE;
    expect((await api()).computeMetricsAndBzp(sheet, graph, simOut, finance).stationMetrics[0]!.loadPct).toBe(100);
  });

  it('keeps valid station loads while rejecting an incomplete cycle model overall', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!.elapsedCycleSec = null;
    graph.stations.find((s) => s.id === sheet.nodes[1]!.id)!.durationSec = null;
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.taktStatus).toBe('NOT_APPLICABLE');
    expect(result.stationMetrics[0]!.loadPct).toBeNull();
    expect(result.bottleneck.confidence).toBe('UNAVAILABLE');
  });
});

describe('output provenance and BZP', () => {
  it('M9 copies coherent simulated quality/output and existing finance/personnel', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    finance.profitRub = -123.45;
    const result = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(result.bzp).toMatchObject({ qualityYieldPct: 60, orderCompletionPct: 60, profitRub: -123.45, personnelIdlePct: 25 });
  });

  it('M10 known zero differs from missing simulation and never fabricates idle', async () => {
    const sheet = model(); const module = await api();
    const zero = module.resolveMetricsOutput(sheet, sim({ rawOutput: 0, goodOutput: 0, defectUnits: 0, reworkUnits: 0 }));
    expect(zero).toMatchObject({ source: 'simulation', effectiveGoodOutput: 0, qualityYieldPct: null });
    const unknown = module.resolveMetricsOutput(sheet, null);
    expect(unknown).toMatchObject({ source: 'unavailable', effectiveGoodOutput: null, qualityYieldPct: null });
    const { result } = await compute(sheet, null);
    expect(result.bzp).toMatchObject({ orderCompletionPct: 0, personnelIdlePct: null });
    expect(result.diagnostics.some((d) => d.code === 'SIMULATION_INPUT_UNSUPPORTED')).toBe(true);
  });

  it('M11 manual final good never uses simulated good or simulated raw quality', async () => {
    const sheet = model(); sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [20];
    sheet.manualMarks = [{ minute: 20, plan: 10, fact: 6, reason: '' }];
    const basis = (await api()).resolveMetricsOutput(sheet, sim({ goodOutput: 8 }));
    expect(basis).toMatchObject({ source: 'manual', effectiveGoodOutput: 6, qualitySource: 'unavailable', qualityYieldPct: null });
    const { result } = await compute(sheet);
    expect(result.bzp).toMatchObject({ orderCompletionPct: 60, qualityYieldPct: null });
  });

  it.each(['missing final', 'duplicate final', 'decreasing fact'])('M12 %s manual data never falls back to simulation', async (kind) => {
    const sheet = model(); sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [10, 20];
    sheet.manualMarks = [{ minute: 10, plan: 5, fact: 7, reason: '' }, { minute: 20, plan: 10, fact: 8, reason: '' }];
    if (kind === 'missing final') sheet.manualMarks.pop();
    if (kind === 'duplicate final') sheet.manualMarks.push({ ...sheet.manualMarks[1]! });
    if (kind === 'decreasing fact') sheet.manualMarks[1]!.fact = 6;
    const basis = (await api()).resolveMetricsOutput(sheet, sim());
    expect(basis).toMatchObject({ source: 'unavailable', effectiveGoodOutput: null, qualityYieldPct: null });
    expect(basis.diagnostics.some((d) => d.code === 'INCOMPLETE_MANUAL_DATA')).toBe(true);
  });

  it('manual terminal zero stays known despite unrelated sheet errors', async () => {
    const sheet = model(); sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [20];
    sheet.manualMarks = [{ minute: 20, plan: 10, fact: 0, reason: '' }];
    sheet.finance.operatorWageRub = NaN;
    expect((await api()).resolveMetricsOutput(sheet, sim())).toMatchObject({ source: 'manual', effectiveGoodOutput: 0 });
  });

  it('M13 permits overfulfilment and diagnoses zero target without touching finance', async () => {
    const sheet = model(); sheet.shiftConfig.targetOutput = 2;
    const { result, graph, simOut, finance } = await compute(sheet, sim({ rawOutput: 3, goodOutput: 3, defectUnits: 0, reworkUnits: 0 }));
    expect(result.bzp.orderCompletionPct).toBe(150);
    sheet.shiftConfig.targetOutput = 0;
    const zero = (await api()).computeMetricsAndBzp(sheet, graph, simOut, finance);
    expect(zero.bzp.orderCompletionPct).toBe(0);
    expect(zero.diagnostics.some((d) => d.code === 'DIVISION_BY_ZERO' && d.fieldPath === 'shiftConfig.targetOutput')).toBe(true);
    expect(finance.divisionByZero).toBe(false);
  });

  it('M14 test-zero changes effective output only', async () => {
    const sheet = model(); sheet.testDivZeroMode = true;
    const physical = sim();
    const basis = (await api()).resolveMetricsOutput(sheet, physical);
    expect(basis).toMatchObject({ source: 'test_zero', effectiveGoodOutput: 0, qualityYieldPct: 60 });
    expect(physical).toMatchObject({ rawOutput: 10, goodOutput: 6 });
    expect((await compute(sheet, physical)).result.bzp).toMatchObject({ qualityYieldPct: 60, orderCompletionPct: 0 });
  });

  it.each(['none', 'accident', 'nearMiss', 'violation'])('M15 safety reflects %s independently of profit', async (kind) => {
    const sheet = model();
    if (kind === 'accident') sheet.safety.accidentsCount = 1;
    if (kind === 'nearMiss') sheet.safety.nearMissCount = 1;
    if (kind === 'violation') sheet.safety.violations[0]!.count = 1;
    expect((await compute(sheet)).result.bzp.safetyOk).toBe(kind === 'none');
  });

  it('preserves distinct diagnostic reasons while removing exact duplicates', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet);
    const diagnostic: ValidationDiagnostic = { code: 'BOTTLENECK_ESTIMATE_ONLY', severity: 'warning', messageRu: 'Причина', entityIds: [], fieldPath: 'a' };
    const first = { ...simOut, diagnostics: [diagnostic, { ...diagnostic }, { ...diagnostic, fieldPath: 'b' }] };
    const result = (await api()).computeMetricsAndBzp(sheet, graph, first, finance);
    expect(result.diagnostics.filter((d) => d.messageRu === 'Причина').map((d) => d.fieldPath)).toEqual(['a', 'b']);
  });

  it('is repeatable and leaves frozen graph/results/finance unchanged', async () => {
    const sheet = model(); const { graph, simOut, finance } = await compute(sheet); const module = await api();
    const freeze = (value: object): void => { for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child); Object.freeze(value); };
    for (const value of [sheet, graph, simOut, finance]) freeze(value);
    expect(module.computeMetricsAndBzp(sheet, graph, simOut, finance)).toEqual(module.computeMetricsAndBzp(sheet, graph, simOut, finance));
  });
});
