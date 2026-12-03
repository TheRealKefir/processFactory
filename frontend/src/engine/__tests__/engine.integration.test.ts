import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';
import { computeCriticalPathLowerBound } from '../criticalPath';
import { computeInputHash } from '../hash';
import { calculateFinance, calculateNzp } from '../nzpAndFinance';
import { validateAndNormalizeSheet } from '../validator';
import serialFixture from './fixtures/serial_and_branching.fixture.json';
import batchFixture from './fixtures/bottleneck_and_batch.fixture.json';
import { currentFixtureSheet } from './fixtureMigration';

function freezeDeep(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  for (const child of Object.values(value)) freezeDeep(child);
  Object.freeze(value);
}

function expectFiniteNumbers(value: unknown): void {
  if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
  else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) expectFiniteNumbers(child);
  }
}

function runFoundation(sheet: ProcessSheet, goodOutput: number | null, defects: number) {
  const validation = validateAndNormalizeSheet(sheet);
  expect(validation.errors).toEqual([]);
  return {
    inputHash: computeInputHash(sheet),
    graph: validation.normalizedGraph,
    cp: computeCriticalPathLowerBound(validation.normalizedGraph),
    nzp: calculateNzp(sheet.nzpItems),
    ...calculateFinance(sheet, validation.normalizedGraph, goodOutput, defects),
  };
}

function clearRates(sheet: ProcessSheet): void {
  Object.assign(sheet.finance, {
    operatorWageRub: 0, logistWageRub: 0, logistCount: 0, otkWageRub: 0, otkCount: 0,
    prodLeadWageRub: 0, laborManagerWageRub: 0, imprManagerWageRub: 0, imprManagerCount: 0,
    areaRatePerSqmRub: 0, totalAreaSqm: 0, tableCostRub: 0, screwdriverCostRub: 0,
    screwdriversCount: 0, materialCostPerUnitRub: 0, fixedOverheadOhrRub: 0,
    safetyFinePerViolationRub: 0, revenuePerUnitRub: 0, clientClaimsRub: 0,
  });
}

function groupedSheet(): ProcessSheet {
  const sheet = createEmptySheet('grouped');
  const template = sheet.nodes[1]!;
  sheet.groups = [{
    id: 'station', code: 'РМ 1', title: 'Сборка', kind: 'assembly',
    x: 0, y: 0, w: 100, h: 100, staff: 2, executionMode: 'serial',
    tableCostRub: 12, equipmentCostRub: 18, areaSqm: 1.25, locked: false, collapsed: false,
  }];
  // Explicit roots coexist with a legacy step whose omitted dependency retains stepNo order.
  const children: ProcessNode[] = [
    { ...template, id: 'a', kind: 'step', stationGroupId: 'station', stepNo: 1,
      timeValue: 10, elapsedCycleSec: 4, dependsOnStepIds: [], staff: 5, overheadRub: 1.01 },
    { ...template, id: 'b', kind: 'step', stationGroupId: 'station', stepNo: 2,
      timeValue: 20, staff: 5, overheadRub: 2.02 },
    { ...template, id: 'c', kind: 'step', stationGroupId: 'station', stepNo: 3,
      timeValue: 30, elapsedCycleSec: 8, dependsOnStepIds: [], staff: 5, overheadRub: 3.03 },
  ];
  sheet.nodes = [sheet.nodes[0]!, ...children, sheet.nodes[2]!];
  sheet.edges[0] = { ...sheet.edges[0]!, to: 'station', timeValue: 3, costRub: 0.1 };
  sheet.edges[1] = { ...sheet.edges[1]!, from: 'station', timeValue: 4, costRub: 0.2 };
  clearRates(sheet);
  Object.assign(sheet.finance, {
    operatorWageRub: 100, areaRatePerSqmRub: 4, materialCostPerUnitRub: 2.01,
    revenuePerUnitRub: 10.03, fixedOverheadOhrRub: 10, safetyFinePerViolationRub: 0.03,
    clientClaimsRub: 0.07, shiftCountPerPeriod: 2, workingDaysPerPeriod: 22,
    fixedOverheadAllocationFactor: 0.25, depreciationPeriodShifts: 1.5,
    // The graph's equipment ledger wins over this deliberately conflicting inventory.
    screwdriverCostRub: 1000, screwdriversCount: 99,
  });
  sheet.safety.violations[0]!.count = 1;
  sheet.nzpItems = [
    { id: 'wip-a', name: 'Деталь A', priceRub: 1.005, qtyStart: 0.25, qtyEnd: 1.25, isFastener: false },
    { id: 'wip-b', name: 'Деталь B', priceRub: 2.02, qtyStart: 0.5, qtyEnd: 0.75, isFastener: false },
  ];
  return sheet;
}

describe('engine foundation module integration', () => {
  it.each([
    { name: 'branching', input: serialFixture.inputSheet, cp: 148, total: 442500,
      operators: 3, logists: 0, endingWip: 6000 },
    { name: 'batch and shared logist', input: batchFixture.inputSheet, cp: 560, total: 443100,
      operators: 2, logists: 1, endingWip: 16000 },
  ])('normalizes $name and computes independently budgeted CP and finance', (fixture) => {
    const sheet = currentFixtureSheet(fixture.input as ProcessSheet);
    const before = structuredClone(sheet);
    freezeDeep(sheet);
    const result = runFoundation(sheet, 8, 2);
    expect(result.cp.criticalPathLowerBoundSec).toBe(fixture.cp);
    expect(result.finance).toMatchObject({
      accountingStatus: 'PROVISIONAL', derivedOperatorCount: fixture.operators,
      derivedOtkCount: 1, derivedLogistCount: fixture.logists, derivedTablesCount: 3,
      totalPeriodCostRub: fixture.total, revenueRub: 560000,
      profitRub: 560000 - fixture.total, unitCostRub: fixture.total / 8,
      divisionByZero: false,
      breakdown: { tablesAndEquipmentRub: 30000, endingWipReferenceRub: fixture.endingWip },
    });
    expect(result.graph.stations.some((station) => station.kind === 'step')).toBe(false);
    expect(result).toEqual(runFoundation(sheet, 8, 2));
    expectFiniteNumbers(result);
    expect(sheet).toEqual(before);
  });

  it('preserves raw dependency duration but uses child elapsed time and mixed dependencies for CP', () => {
    const sheet = groupedSheet();
    const result = runFoundation(sheet, 1.25, 0.75);
    expect(result.graph.stations.find((station) => station.id === 'station')).toMatchObject({
      durationSec: 30, elapsedCycleSec: 24, stepIds: ['a', 'b', 'c'], staff: 2,
    });
    // a(4) -> b(20) dominates independent c(8), plus transfers 3 + 4.
    expect(result.cp.criticalPathLowerBoundSec).toBe(31);
  });

  it('accepts fractional WIP, output, defects and depreciation through the real validator', () => {
    const sheet = groupedSheet();
    const before = structuredClone(sheet);
    freezeDeep(sheet);
    const result = runFoundation(sheet, 1.25, 0.75);
    expect(result.finance).toMatchObject({
      derivedOperatorCount: 2, derivedOtkCount: 0, derivedLogistCount: 0, derivedTablesCount: 1,
      breakdown: {
        operatorsLaborRub: 100, otkLaborRub: 0, logistLaborRub: 0, managementLaborRub: 0,
        areaRentRub: 2.5, tablesAndEquipmentRub: 20, fixedOverheadRub: 2.5,
        nodeOverheadRub: 3.03, transportCostRub: 0.6, materialsConsumedRub: 4.02,
        safetyFinesRub: 0.03, clientClaimsRub: 0.07, endingWipReferenceRub: 2.78,
      },
      totalPeriodCostRub: 132.75, revenueRub: 12.54, profitRub: -120.21, unitCostRub: 106.2,
    });
    expect(result.nzp).toMatchObject({
      totalQtyWithoutFasteners: 2, deltaQtyWithoutFasteners: 1.25, totalRubWithoutFasteners: 2.78,
    });
    expect(result.nzp.items.map((item) => item.rowTotalRub)).toEqual([1.26, 1.52]);
    expect(result.nzp.items.reduce((sum, item) => sum + item.sharePct, 0)).toBeCloseTo(100, 10);
    expectFiniteNumbers(result);
    expect(sheet).toEqual(before);
  });

  it('rounds each child overhead rate to kopecks before grouping without changing its financial cost', () => {
    const grouped = groupedSheet();
    grouped.nodes = grouped.nodes.filter((node) => node.id !== 'c');
    for (const node of grouped.nodes.filter((node) => node.kind === 'step')) node.overheadRub = 1.005;
    grouped.finance.shiftCountPerPeriod = 1;
    const standalone = structuredClone(grouped);
    standalone.groups = [];
    standalone.nodes = standalone.nodes.map((node) => node.kind === 'step'
      ? { ...node, kind: 'workstation', stationGroupId: undefined, stepNo: undefined, dependsOnStepIds: undefined }
      : node);
    standalone.edges = [
      { ...grouped.edges[0]!, to: 'a' },
      { ...grouped.edges[0]!, id: 'between-steps', from: 'a', to: 'b', costRub: 0 },
      { ...grouped.edges[1]!, from: 'b' },
    ];
    const groupedResult = runFoundation(grouped, 1, 0);
    const standaloneResult = runFoundation(standalone, 1, 0);
    // Each submitted rate becomes 101 kopecks before aggregation: 101 + 101 = 202.
    expect(standaloneResult.finance.breakdown.nodeOverheadRub).toBe(2.02);
    expect.soft(groupedResult.graph.stations.find((station) => station.id === 'station')!.overheadRub).toBe(2.02);
    expect.soft(groupedResult.finance.breakdown.nodeOverheadRub).toBe(2.02);
    expect.soft(groupedResult.finance.breakdown.nodeOverheadRub)
      .toBe(standaloneResult.finance.breakdown.nodeOverheadRub);
  });

  it.each([
    { placement: 'grouped', label: 'negative', value: -0.01 },
    { placement: 'grouped', label: 'NaN', value: NaN },
    { placement: 'grouped', label: 'Infinity', value: Infinity },
    { placement: 'grouped', label: 'unsafe kopecks', value: Number.MAX_SAFE_INTEGER / 100 + 1 },
    { placement: 'standalone', label: 'negative', value: -0.01 },
    { placement: 'standalone', label: 'NaN', value: NaN },
    { placement: 'standalone', label: 'Infinity', value: Infinity },
    { placement: 'standalone', label: 'unsafe kopecks', value: Number.MAX_SAFE_INTEGER / 100 + 1 },
  ])('diagnoses $placement $label overhead without throwing or changing submitted input', ({ placement, value }) => {
    const sheet = placement === 'grouped' ? groupedSheet() : createEmptySheet('invalid-money');
    sheet.nodes[1]!.overheadRub = value;
    const before = structuredClone(sheet);
    freezeDeep(sheet);
    const validation = validateAndNormalizeSheet(sheet);
    expect(validation.isValid).toBe(false);
    expect(validation.errors).toContainEqual(expect.objectContaining({ fieldPath: 'nodes[1].overheadRub' }));
    expect(computeCriticalPathLowerBound(validation.normalizedGraph).criticalPathLowerBoundSec).toBeNull();
    expect(sheet).toEqual(before);
  });

  it('diagnoses grouped overhead sum overflow without a partial CP or input mutation', () => {
    const sheet = groupedSheet();
    sheet.nodes = sheet.nodes.filter((node) => node.id !== 'c');
    // Each 5 quadrillion kopecks fits safely; the combined 10 quadrillion does not.
    for (const node of sheet.nodes.filter((node) => node.kind === 'step')) node.overheadRub = 50000000000000;
    const before = structuredClone(sheet);
    freezeDeep(sheet);
    const validation = validateAndNormalizeSheet(sheet);
    expect(validation.isValid).toBe(false);
    expect(validation.errors).toContainEqual(expect.objectContaining({ fieldPath: 'groups[0].overheadRub' }));
    expect(computeCriticalPathLowerBound(validation.normalizedGraph).criticalPathLowerBoundSec).toBeNull();
    expect(sheet).toEqual(before);
  });

  it.each(['normalized_period', 'rck_stand_provisional'] as const)(
    'keeps fasteners out of normalized financial totals and shares in %s', (mode) => {
      const sheet = groupedSheet();
      sheet.finance.costAccountingMode = mode;
      const baseline = runFoundation(sheet, 1.25, 0.75);
      sheet.nzpItems.push({
        id: 'fasteners', name: 'Метизы', priceRub: 987.65,
        qtyStart: 1000.5, qtyEnd: 2000.75, isFastener: true,
      });
      const withFasteners = runFoundation(sheet, 1.25, 0.75);
      expect(withFasteners.finance).toEqual(baseline.finance);
      expect(withFasteners.nzp.totalQtyWithoutFasteners).toBe(2);
      expect(withFasteners.nzp.deltaQtyWithoutFasteners).toBe(1.25);
      expect(withFasteners.nzp.totalRubWithoutFasteners).toBe(2.78);
      expect(withFasteners.nzp.items.at(-1)).toMatchObject({ includedInTotal: false, sharePct: 0 });
      expect(withFasteners.cp).toEqual(baseline.cp);
      expect(withFasteners.finance.totalPeriodCostRub).toBe(mode === 'normalized_period' ? 132.75 : 135.53);
      expect(withFasteners.diagnostics.some((d) => d.code === 'LEGACY_RCK_WIP_DOUBLE_COUNT_RISK'))
        .toBe(mode === 'rck_stand_provisional');
    },
  );

  it('distinguishes unknown manual output, confirmed zero and forced division by zero', () => {
    const sheet = createEmptySheet('manual');
    sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [{ minute: 2, fact: 1, plan: 1, reason: '' }];
    const validation = validateAndNormalizeSheet(sheet);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toContainEqual(expect.objectContaining({ code: 'INCOMPLETE_MANUAL_DATA' }));
    const unknown = calculateFinance(sheet, validation.normalizedGraph, null, 1);
    const zero = calculateFinance(sheet, validation.normalizedGraph, 0, 1);
    expect(unknown.finance).toMatchObject({ unitCostRub: null, divisionByZero: false, revenueRub: 0 });
    expect(unknown.diagnostics).toContainEqual(expect.objectContaining({ code: 'INCOMPLETE_MANUAL_DATA' }));
    expect(unknown.diagnostics.some((d) => d.code === 'DIVISION_BY_ZERO')).toBe(false);
    expect(zero.finance).toMatchObject({ unitCostRub: null, divisionByZero: true, revenueRub: 0 });
    expect(zero.diagnostics).toContainEqual(expect.objectContaining({ code: 'DIVISION_BY_ZERO' }));
    expect(unknown.finance.breakdown.materialsConsumedRub).toBe(15000);
    sheet.testDivZeroMode = true;
    expect(calculateFinance(sheet, validation.normalizedGraph, 100, 1)).toEqual(zero);
    expectFiniteNumbers(unknown);
    expectFiniteNumbers(zero);
  });

  it.each([
    { name: 'control minute past shift', mutate: (sheet: ProcessSheet) => { sheet.shiftConfig.controlMarkMinutes = [5, 10, 21]; }, path: 'shiftConfig.controlMarkMinutes[2]' },
    { name: 'manual minute past shift', mutate: (sheet: ProcessSheet) => { sheet.manualMarks[2]!.minute = 21; }, path: 'manualMarks[2]' },
    { name: 'manual minute outside control grid', mutate: (sheet: ProcessSheet) => { sheet.manualMarks[1]!.minute = 7; }, path: 'manualMarks[1]' },
    { name: 'decreasing manual output', mutate: (sheet: ProcessSheet) => { sheet.manualMarks[1]!.fact = 0; }, path: 'manualMarks[1]' },
  ])('preserves invalid $name and closes the CP calculation', ({ mutate, path }) => {
    const sheet = createEmptySheet('invalid-manual');
    sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.controlMarkMinutes = [5, 10, 20];
    sheet.manualMarks = [
      { minute: 5, fact: 1, plan: 1, reason: '' },
      { minute: 10, fact: 2, plan: 2, reason: '' },
      { minute: 20, fact: 3, plan: 3, reason: '' },
    ];
    mutate(sheet);
    const before = structuredClone(sheet);
    freezeDeep(sheet);
    const validation = validateAndNormalizeSheet(sheet);
    expect(validation.isValid).toBe(false);
    expect(validation.errors.some((diagnostic) => diagnostic.fieldPath.startsWith(path))).toBe(true);
    expect(computeCriticalPathLowerBound(validation.normalizedGraph).criticalPathLowerBoundSec).toBeNull();
    expect(sheet).toEqual(before);
  });

  it('matches independent path enumeration and remains deterministic on 150 seeded DAGs', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 90 }), { minLength: 1, maxLength: 6 }),
      fc.array(fc.record({
        from: fc.nat({ max: 20 }), to: fc.nat({ max: 20 }),
        batch: fc.integer({ min: 1, max: 4 }), transport: fc.integer({ min: 0, max: 15 }),
      }), { maxLength: 10 }),
      fc.integer({ min: 0, max: 30 }),
      fc.integer({ min: 0, max: 5 }),
      (durations, shortcuts, output, defects) => {
        const sheet = createEmptySheet('generated');
        const base = sheet.nodes[1]!;
        const ids = ['generated_wh', ...durations.map((_, i) => `op-${i}`), 'generated_out'];
        const seconds = [0, ...durations, 0];
        sheet.nodes = [sheet.nodes[0]!, ...durations.map((duration, i) => ({
          ...base, id: ids[i + 1]!, timeValue: duration, staff: 1 + i % 3,
        })), sheet.nodes[2]!];
        const arcs = ids.slice(1).map((_, i) => ({ from: i, to: i + 1, batch: 1, transport: 1 }));
        for (const shortcut of shortcuts) {
          const from = shortcut.from % (ids.length - 1);
          const to = from + 1 + shortcut.to % (ids.length - from - 1);
          arcs.push({ ...shortcut, from, to });
        }
        sheet.edges = arcs.map((arc, i) => ({
          id: `edge-${i}`, from: ids[arc.from]!, to: ids[arc.to]!, method: 'Вручную' as const,
          batchSize: arc.batch, timeValue: arc.transport, timeUnit: 'сек' as const,
          bufferCapacity: null, costRub: 0,
        }));
        clearRates(sheet);
        sheet.finance.materialCostPerUnitRub = 0.1;
        sheet.finance.revenuePerUnitRub = 0.3;
        // Enumerate every source-to-output path rather than repeat the production topological DP.
        const pathCosts = (at: number, accumulated: number): number[] => {
          if (at === ids.length - 1) return [accumulated];
          return arcs.filter((arc) => arc.from === at).flatMap((arc) => pathCosts(
            arc.to, accumulated + seconds[at]! * (arc.batch - 1) + arc.transport + seconds[arc.to]!,
          ));
        };
        const expectedCp = Math.max(...pathCosts(0, 0));
        const before = structuredClone(sheet);
        freezeDeep(sheet);
        const first = runFoundation(sheet, output, defects);
        expect(first.cp.criticalPathLowerBoundSec).toBe(expectedCp);
        expect(first.finance.totalPeriodCostRub).toBe((output + defects) * 10 / 100);
        expect(first.finance.revenueRub).toBe(output * 30 / 100);
        expect(first).toEqual(runFoundation(sheet, output, defects));
        expectFiniteNumbers(first);
        expect(sheet).toEqual(before);
        const reordered = structuredClone(sheet);
        reordered.nodes.reverse();
        reordered.edges.reverse();
        const reorderedResult = runFoundation(reordered, output, defects);
        expect(reorderedResult.inputHash).toBe(first.inputHash);
        expect(reorderedResult.cp).toEqual(first.cp);
        expect(reorderedResult.finance).toEqual(first.finance);
      },
    ), { seed: 20261128, numRuns: 150 });
  });
});
