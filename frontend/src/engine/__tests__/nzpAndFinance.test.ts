import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type {
  NormalizedEdge,
  NormalizedGraph,
  NormalizedStation,
  NzpItem,
  ProcessSheet,
} from '../../types/domain';
import { calculateFinance, calculateNzp } from '../nzpAndFinance';
import serialFixture from './fixtures/serial_and_branching.fixture.json';
import { currentFixtureSheet } from './fixtureMigration';

function station(id: string, patch: Partial<NormalizedStation> = {}): NormalizedStation {
  return {
    id, kind: 'workstation', title: id, code: id, isGroup: true, isOtk: false,
    locked: false, staff: 1, executionMode: 'serial', durationSec: 10,
    elapsedCycleSec: null, cycleTimeSource: 'steps_sum', stepIds: [],
    overheadRub: 0, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0,
    ...patch,
  };
}

function edge(id: string, patch: Partial<NormalizedEdge> = {}): NormalizedEdge {
  return {
    id, from: 'work', to: 'otk', method: 'Вручную', transportTimeSec: 1,
    batchSize: 1, bufferCapacity: null, requiresSharedLogist: false, costRub: 0,
    ...patch,
  };
}

function graph(stations: NormalizedStation[] = [], edges: NormalizedEdge[] = []): NormalizedGraph {
  return {
    stations, edges, sourceIds: [], outputIds: [], excludedRefNodeIds: [],
    topologicalOrder: stations.map((item) => item.id),
  };
}

function zeroCostSheet(): ProcessSheet {
  const sheet = createEmptySheet('finance');
  Object.assign(sheet.finance, {
    operatorWageRub: 0, logistWageRub: 0, logistCount: 0, otkWageRub: 0, otkCount: 0,
    prodLeadWageRub: 0, laborManagerWageRub: 0, imprManagerWageRub: 0, imprManagerCount: 0,
    areaRatePerSqmRub: 0, totalAreaSqm: 0, tableCostRub: 0, screwdriverCostRub: 0,
    screwdriversCount: 0, materialCostPerUnitRub: 0, fixedOverheadOhrRub: 0,
    safetyFinePerViolationRub: 0, revenuePerUnitRub: 0, clientClaimsRub: 0,
  });
  return sheet;
}

function costExample(): { sheet: ProcessSheet; normalized: NormalizedGraph } {
  const sheet = zeroCostSheet();
  Object.assign(sheet.finance, {
    operatorWageRub: 100, otkWageRub: 80, otkCount: 99, logistWageRub: 50, logistCount: 2,
    prodLeadWageRub: 100, laborManagerWageRub: 60, imprManagerWageRub: 20, imprManagerCount: 2,
    areaRatePerSqmRub: 12, totalAreaSqm: 10, tableCostRub: 999, screwdriverCostRub: 1000,
    screwdriversCount: 3, materialCostPerUnitRub: 10, fixedOverheadOhrRub: 300,
    safetyFinePerViolationRub: 7, revenuePerUnitRub: 40, clientClaimsRub: 9,
    costPeriod: 'month', shiftCountPerPeriod: 2, workingDaysPerPeriod: 22,
    depreciationPeriodShifts: 10, fixedOverheadAllocationFactor: 0.25,
  });
  sheet.safety.violations[0]!.count = 3;
  sheet.nzpItems = [
    { id: 'wip', name: 'Деталь', priceRub: 100, qtyStart: 1, qtyEnd: 3, isFastener: false },
    { id: 'bolts', name: 'Метизы', priceRub: 10000, qtyStart: 100, qtyEnd: 999, isFastener: true },
  ];
  const normalized = graph([
    station('work', { staff: 2, overheadRub: 40, areaSqm: 2, tableCostRub: 100, equipmentCostRub: 200 }),
    station('otk', { kind: 'otk', isOtk: true, overheadRub: 20, areaSqm: 3, tableCostRub: 120 }),
  ], [
    edge('cart', { method: 'Тележка', requiresSharedLogist: true, costRub: 2 }),
    edge('manual', { costRub: 3 }),
  ]);
  return { sheet, normalized };
}

describe('calculateNzp', () => {
  it('excludes fasteners from ending quantities, delta, monetary totals and shares', () => {
    const items: NzpItem[] = [
      { id: 'a', name: 'A', priceRub: 10, qtyStart: 5, qtyEnd: 2, isFastener: false },
      { id: 'b', name: 'B', priceRub: 20, qtyStart: 0, qtyEnd: 3, isFastener: false },
      { id: 'c', name: 'C', priceRub: 500, qtyStart: 0, qtyEnd: 100, isFastener: true },
    ];
    const result = calculateNzp(items);
    expect(result).toMatchObject({
      totalQtyWithoutFasteners: 5, totalRubWithoutFasteners: 80,
      deltaQtyWithoutFasteners: 0, fastenersQty: 100,
    });
    expect(result.items.map(({ rowTotalRub, sharePct, includedInTotal }) =>
      ({ rowTotalRub, sharePct, includedInTotal }))).toEqual([
      { rowTotalRub: 20, sharePct: 25, includedInTotal: true },
      { rowTotalRub: 60, sharePct: 75, includedInTotal: true },
      { rowTotalRub: 50000, sharePct: 0, includedInTotal: false },
    ]);
    expect(result.items[0]).not.toBe(items[0]);
  });

  it('returns zero shares for zero value stock and an empty inventory', () => {
    expect(calculateNzp([])).toEqual({
      totalQtyWithoutFasteners: 0, totalRubWithoutFasteners: 0,
      deltaQtyWithoutFasteners: 0, fastenersQty: 0, items: [],
    });
    expect(calculateNzp([
      { id: 'a', name: 'A', priceRub: 0, qtyStart: 3, qtyEnd: 1, isFastener: false },
    ]).items[0]?.sharePct).toBe(0);
  });

  it('rounds decimal prices to kopecks before multiplying and avoids binary float drift', () => {
    const result = calculateNzp([
      { id: 'a', name: 'A', priceRub: 0.1 + 0.2, qtyStart: 0, qtyEnd: 3, isFastener: false },
      { id: 'b', name: 'B', priceRub: 0.105, qtyStart: 0, qtyEnd: 3, isFastener: false },
    ]);
    expect(result.items.map((item) => item.rowTotalRub)).toEqual([0.9, 0.33]);
    expect(result.totalRubWithoutFasteners).toBe(1.23);
  });

  it.each([
    { priceRub: -1 }, { priceRub: Number.NaN }, { priceRub: Number.POSITIVE_INFINITY },
    { qtyStart: -1 }, { qtyEnd: Number.MAX_SAFE_INTEGER + 1 },
    { priceRub: Number.MAX_SAFE_INTEGER },
  ])('rejects invalid or unsafe stock values: %j', (patch) => {
    expect(() => calculateNzp([
      { id: 'a', name: 'A', priceRub: 1, qtyStart: 0, qtyEnd: 1, isFastener: false, ...patch },
    ])).toThrow(RangeError);
  });

  it('rejects overflow in money and count accumulation', () => {
    expect(() => calculateNzp([
      { id: 'a', name: 'A', priceRub: 1, qtyStart: 0, qtyEnd: Number.MAX_SAFE_INTEGER, isFastener: false },
    ])).toThrow(RangeError);
    expect(() => calculateNzp([
      { id: 'a', name: 'A', priceRub: 0, qtyStart: 0, qtyEnd: Number.MAX_SAFE_INTEGER, isFastener: true },
      { id: 'b', name: 'B', priceRub: 0, qtyStart: 0, qtyEnd: 1, isFastener: true },
    ])).toThrow(RangeError);
  });

  it('accepts fractional inventory quantities and rounds each monetary row half up', () => {
    const result = calculateNzp([
      { id: 'a', name: 'A', priceRub: 0.01, qtyStart: 0.2, qtyEnd: 0.5, isFastener: false },
      { id: 'b', name: 'B', priceRub: 0.01, qtyStart: 0.1, qtyEnd: 0.5, isFastener: false },
      { id: 'c', name: 'C', priceRub: 1, qtyStart: 0, qtyEnd: 0.25, isFastener: true },
    ]);
    expect(result.totalQtyWithoutFasteners).toBe(1);
    expect(result.deltaQtyWithoutFasteners).toBe(0.7);
    expect(result.totalRubWithoutFasteners).toBe(0.02);
    expect(result.fastenersQty).toBe(0.25);
    expect(result.items.map((item) => item.sharePct)).toEqual([50, 50, 0]);
  });
});

describe('calculateFinance', () => {
  it('allocates period costs once and includes every cost category with WIP kept as reference', () => {
    const { sheet, normalized } = costExample();
    const { finance, diagnostics } = calculateFinance(sheet, normalized, 4, 1);
    expect(finance).toMatchObject({
      accountingStatus: 'PROVISIONAL', costPeriod: 'month', derivedOperatorCount: 2,
      derivedOtkCount: 1, derivedLogistCount: 2, derivedTablesCount: 2,
      totalPeriodCostRub: 602, revenueRub: 160, profitRub: -442, unitCostRub: 150.5,
      divisionByZero: false,
    });
    expect(finance.breakdown).toEqual({
      operatorsLaborRub: 100, otkLaborRub: 40, logistLaborRub: 50, managementLaborRub: 100,
      areaRentRub: 60, tablesAndEquipmentRub: 42, fixedOverheadRub: 75, nodeOverheadRub: 30,
      transportCostRub: 25, materialsConsumedRub: 50, safetyFinesRub: 21, clientClaimsRub: 9,
      endingWipReferenceRub: 300,
    });
    expect(diagnostics.some((item) => item.code === 'PROVISIONAL_FINANCE_PERIOD')).toBe(true);
    expect(diagnostics.some((item) => item.fieldPath === 'edges.costRub')).toBe(true);
    expect(diagnostics.every((item) => item.messageRu.length > 0)).toBe(true);
  });

  it('adds ending WIP only in explicit legacy mode, with a warning and without fasteners', () => {
    const { sheet, normalized } = costExample();
    sheet.finance.costAccountingMode = 'rck_stand_provisional';
    const { finance, diagnostics } = calculateFinance(sheet, normalized, 4, 1);
    expect(finance.totalPeriodCostRub).toBe(902);
    expect(finance.unitCostRub).toBe(225.5);
    expect(diagnostics.some((item) => item.code === 'LEGACY_RCK_WIP_DOUBLE_COUNT_RISK')).toBe(true);
  });

  it('treats null output as an incomplete subtotal with only known defects and no division error', () => {
    const { sheet, normalized } = costExample();
    const { finance, diagnostics } = calculateFinance(sheet, normalized, null, 1);
    expect(finance.unitCostRub).toBeNull();
    expect(finance.divisionByZero).toBe(false);
    expect(finance.revenueRub).toBe(0);
    expect(finance.breakdown.materialsConsumedRub).toBe(10);
    expect(finance.totalPeriodCostRub).toBe(542);
    expect(finance.costScopeLabelRu).toMatch(/неполн/i);
    expect(diagnostics.some((item) => item.code === 'INCOMPLETE_MANUAL_DATA')).toBe(true);
    expect(diagnostics.some((item) => item.code === 'DIVISION_BY_ZERO')).toBe(false);
  });

  it.each([false, true])('zero output has no unit cost and an explicit division diagnostic (test mode %s)', (testMode) => {
    const { sheet, normalized } = costExample();
    sheet.testDivZeroMode = testMode;
    const { finance, diagnostics } = calculateFinance(sheet, normalized, testMode ? 999 : 0, 1);
    expect(finance.unitCostRub).toBeNull();
    expect(finance.divisionByZero).toBe(true);
    expect(finance.revenueRub).toBe(0);
    expect(finance.breakdown.materialsConsumedRub).toBe(10);
    expect(diagnostics.some((item) => item.code === 'DIVISION_BY_ZERO')).toBe(true);
  });

  it('uses the passed output rather than auto/manual marks or a configured defect count', () => {
    const sheet = zeroCostSheet();
    sheet.shiftConfig.marksMode = 'manual';
    sheet.shiftConfig.defectUnits = 999;
    sheet.manualMarks = [{ minute: 20, plan: 99, fact: 99, reason: '' }];
    sheet.finance.materialCostPerUnitRub = 2;
    sheet.finance.revenuePerUnitRub = 3;
    const { finance } = calculateFinance(sheet, graph(), 4, 1);
    expect(finance.breakdown.materialsConsumedRub).toBe(10);
    expect(finance.revenueRub).toBe(12);
  });

  it('derives operators from stations without charging OTK, source or output twice', () => {
    const sheet = zeroCostSheet();
    const normalized = graph([
      station('work', { staff: 3 }),
      station('otk', { kind: 'otk', isOtk: true, staff: 2 }),
      station('source', { kind: 'warehouse', isGroup: false, staff: 100 }),
      station('output', { kind: 'output', isGroup: false, staff: 100 }),
      station('machine', { kind: 'machine', isGroup: false, staff: 4 }),
    ]);
    const result = calculateFinance(sheet, normalized, 1, 0).finance;
    expect(result.derivedOperatorCount).toBe(7);
    expect(result.derivedOtkCount).toBe(2);
  });

  it('uses configured OTK and logist counts when graph derivation is disabled', () => {
    const { sheet, normalized } = costExample();
    Object.assign(sheet.finance, { deriveCountsFromGraph: false, otkCount: 3, logistCount: 4 });
    const { finance } = calculateFinance(sheet, normalized, 4, 1);
    expect(finance.derivedOperatorCount).toBe(2);
    expect(finance.derivedTablesCount).toBe(2);
    expect(finance.derivedOtkCount).toBe(3);
    expect(finance.derivedLogistCount).toBe(4);
    expect(finance.breakdown.otkLaborRub).toBe(120);
    expect(finance.breakdown.logistLaborRub).toBe(100);
  });

  it('derives shared-logist need without multiplying the configured pool by cart edges', () => {
    const sheet = zeroCostSheet();
    const carts = [edge('one', { requiresSharedLogist: true }), edge('two', { requiresSharedLogist: true })];
    expect(calculateFinance(sheet, graph([], carts), 1, 0).finance.derivedLogistCount).toBe(1);
    sheet.finance.logistCount = 3;
    expect(calculateFinance(sheet, graph([], carts), 1, 0).finance.derivedLogistCount).toBe(3);
    expect(calculateFinance(sheet, graph(), 1, 0).finance.derivedLogistCount).toBe(0);
  });

  it('uses graph area unless a positive explicit area override is supplied', () => {
    const { sheet, normalized } = costExample();
    sheet.finance.totalAreaSqm = 0;
    expect(calculateFinance(sheet, normalized, 4, 1).finance.breakdown.areaRentRub).toBe(30);
  });

  it.each([
    { mode: 'per_period_allocated', expected: 42 },
    { mode: 'full_capex_shift_provisional', expected: 420 },
    { mode: 'excluded_from_unit_cost', expected: 0 },
  ] as const)('uses explicit equipment accounting mode $mode', ({ mode, expected }) => {
    const { sheet, normalized } = costExample();
    sheet.finance.depreciationMode = mode;
    expect(calculateFinance(sheet, normalized, 4, 1).finance.breakdown.tablesAndEquipmentRub).toBe(expected);
  });

  it('uses configured table/equipment costs only as fallbacks, avoiding screwdriver duplication', () => {
    const sheet = zeroCostSheet();
    Object.assign(sheet.finance, { tableCostRub: 100, screwdriverCostRub: 200, screwdriversCount: 3 });
    const normalized = graph([station('one'), station('two', { tableCostRub: 120 })]);
    expect(calculateFinance(sheet, normalized, 1, 0).finance.breakdown.tablesAndEquipmentRub).toBe(720);
    normalized.stations[0]!.equipmentCostRub = 50;
    expect(calculateFinance(sheet, normalized, 1, 0).finance.breakdown.tablesAndEquipmentRub).toBe(170);
  });

  it('preserves explicit group table zero and supplies standalone table prices from config', () => {
    const sheet = zeroCostSheet();
    sheet.finance.tableCostRub = 100;
    const normalized = graph([
      station('group'),
      station('standalone', { isGroup: false }),
      station('machine', { kind: 'machine', isGroup: false }),
      station('zone', { kind: 'zone', areaSqm: 10 }),
    ]);
    const { finance } = calculateFinance(sheet, normalized, 1, 0);
    expect(finance.derivedTablesCount).toBe(2);
    expect(finance.breakdown.tablesAndEquipmentRub).toBe(100);
  });

  it('accepts fractional output, defects and depreciation periods without losing kopecks', () => {
    const sheet = zeroCostSheet();
    Object.assign(sheet.finance, {
      materialCostPerUnitRub: 1, revenuePerUnitRub: 2, depreciationPeriodShifts: 1.5,
    });
    const normalized = graph([station('table', { tableCostRub: 3 })]);
    const { finance } = calculateFinance(sheet, normalized, 0.5, 0.25);
    expect(finance.breakdown.tablesAndEquipmentRub).toBe(2);
    expect(finance.breakdown.materialsConsumedRub).toBe(0.75);
    expect(finance.revenueRub).toBe(1);
    expect(finance.totalPeriodCostRub).toBe(2.75);
    expect(finance.unitCostRub).toBe(5.5);
  });

  it('rounds fractional allocations and unit costs to integer kopecks', () => {
    const sheet = zeroCostSheet();
    Object.assign(sheet.finance, {
      materialCostPerUnitRub: 0.105, revenuePerUnitRub: 0.1 + 0.2,
      operatorWageRub: 1, shiftCountPerPeriod: 3,
    });
    const { finance } = calculateFinance(sheet, graph([station('one')]), 2, 0);
    expect(finance.breakdown.operatorsLaborRub).toBe(0.33);
    expect(finance.breakdown.materialsConsumedRub).toBe(0.22);
    expect(finance.totalPeriodCostRub).toBe(0.55);
    expect(finance.revenueRub).toBe(0.6);
    expect(finance.profitRub).toBe(0.05);
    expect(finance.unitCostRub).toBe(0.28);
  });

  it('does not let working days multiply or divide already allocated shift costs', () => {
    const { sheet, normalized } = costExample();
    sheet.finance.workingDaysPerPeriod = 365;
    expect(calculateFinance(sheet, normalized, 4, 1).finance.totalPeriodCostRub).toBe(602);
  });

  it.each([
    ['operatorWageRub', -1], ['operatorWageRub', Number.NaN], ['shiftCountPerPeriod', 0],
    ['shiftCountPerPeriod', 1.5], ['depreciationPeriodShifts', 0], ['logistCount', 0.5],
    ['fixedOverheadAllocationFactor', Number.POSITIVE_INFINITY], ['totalAreaSqm', -1],
    ['fixedOverheadAllocationFactor', 1.01],
  ] as const)('rejects invalid finance %s=%s', (key, value) => {
    const sheet = zeroCostSheet();
    sheet.finance[key] = value;
    expect(() => calculateFinance(sheet, graph(), 1, 0)).toThrow(RangeError);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid production/defect quantity %s', (quantity) => {
      const sheet = zeroCostSheet();
      expect(() => calculateFinance(sheet, graph(), quantity, 0)).toThrow(RangeError);
      expect(() => calculateFinance(sheet, graph(), 1, quantity)).toThrow(RangeError);
    },
  );

  it('rejects invalid normalized/safety inputs and overflowing totals', () => {
    const sheet = zeroCostSheet();
    expect(() => calculateFinance(sheet, graph([station('bad', { overheadRub: Number.NaN })]), 1, 0)).toThrow(RangeError);
    expect(() => calculateFinance(sheet, graph([], [edge('bad', { costRub: -1 })]), 1, 0)).toThrow(RangeError);
    sheet.safety.violations[0]!.count = -1;
    expect(() => calculateFinance(sheet, graph(), 1, 0)).toThrow(RangeError);
    sheet.safety.violations[0]!.count = 0;
    sheet.finance.materialCostPerUnitRub = 1;
    expect(() => calculateFinance(sheet, graph(), Number.MAX_SAFE_INTEGER, 0)).toThrow(RangeError);
  });

  it('preserves input sheets/graphs and produces isolated, deterministic results', () => {
    const { sheet, normalized } = costExample();
    const before = JSON.stringify({ sheet, normalized });
    const result = calculateFinance(sheet, normalized, 4, 1);
    expect(calculateFinance(sheet, normalized, 4, 1)).toEqual(result);
    result.finance.breakdown.clientClaimsRub = 123;
    result.diagnostics[0]!.entityIds.push('mutated');
    expect(JSON.stringify({ sheet, normalized })).toBe(before);
    expect(calculateFinance(sheet, normalized, 4, 1).finance.breakdown.clientClaimsRub).toBe(9);
  });

  it('accepts the synthetic fixture independently from validator/simulator output', () => {
    const sheet = currentFixtureSheet(serialFixture.inputSheet as ProcessSheet);
    const normalized = graph([
      station('grp_a', { tableCostRub: 6000, areaSqm: 1.5 }),
      station('grp_merge', { kind: 'assembly', tableCostRub: 6000, equipmentCostRub: 12000, areaSqm: 2 }),
      station('nd_branch', { kind: 'machine', isGroup: false, overheadRub: 500 }),
      station('nd_otk', { kind: 'otk', isGroup: false, isOtk: true }),
    ]);
    const { finance } = calculateFinance(sheet, normalized, 2, 0);
    expect(finance.derivedOperatorCount).toBe(3);
    expect(finance.derivedOtkCount).toBe(1);
    expect(finance.breakdown.endingWipReferenceRub).toBe(6000);
    expect(finance.breakdown.materialsConsumedRub).toBe(30000);
  });
});
