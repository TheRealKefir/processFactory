import type {
  DiagnosticCode,
  FinanceCostBreakdown,
  FinanceResult,
  FinancialConfig,
  NormalizedGraph,
  NormalizedStation,
  NzpItem,
  NzpResult,
  ProcessSheet,
  ValidationDiagnostic,
} from '../types/domain';
import { decimal, kopecks, nonNegative, roundedRatio, rubles, safeNumber, type Rational } from './money';

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
type MoneyBreakdown = { [K in keyof FinanceCostBreakdown]: bigint };

function count(value: number, path: string, minimum = 0): bigint {
  nonNegative(value, path);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${path}: требуется целое безопасное число не меньше ${minimum}.`);
  }
  return BigInt(value);
}

function sum(values: bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}

function sumDecimals(values: number[], path: string): Rational {
  // Decimal denominators are powers of ten: choosing the largest gives an exact sum.
  const parts = values.map((value) => decimal(value, path));
  const denominator = parts.reduce((max, item) => item.denominator > max ? item.denominator : max, 1n);
  return {
    numerator: sum(parts.map((item) => item.numerator * (denominator / item.denominator))),
    denominator,
  };
}

function quantityNumber(value: Rational, path: string): number {
  if (value.numerator > MAX_SAFE * value.denominator || value.numerator < -MAX_SAFE * value.denominator) {
    throw new RangeError(`${path}: результат превышает безопасный диапазон чисел.`);
  }
  // Quantity denominators are powers of ten. Parsing the decimal exponent also handles subnormals
  // without overflowing Number(numerator) or Number(denominator) in an intermediate division.
  return Number(`${value.numerator}e-${value.denominator.toString().length - 1}`);
}

function scaleMoney(amount: bigint, factor: Rational): bigint {
  return roundedRatio(amount * factor.numerator, factor.denominator);
}

function calculateInventory(items: NzpItem[]): { nzp: NzpResult; totalKopecks: bigint } {
  const included = items.filter((item) => !item.isFastener);
  const totalQty = sumDecimals(included.map((item) => item.qtyEnd), 'nzpItems.qtyEnd');
  const startQty = sumDecimals(included.map((item) => item.qtyStart), 'nzpItems.qtyStart');
  const fastenersQty = sumDecimals(items.filter((item) => item.isFastener).map((item) => item.qtyEnd), 'nzpItems.qtyEnd');
  const deltaDenominator = totalQty.denominator > startQty.denominator ? totalQty.denominator : startQty.denominator;
  const delta = {
    numerator: totalQty.numerator * (deltaDenominator / totalQty.denominator)
      - startQty.numerator * (deltaDenominator / startQty.denominator),
    denominator: deltaDenominator,
  };
  let totalKopecks = 0n;
  const rows = items.map((item, index) => {
    const path = `nzpItems[${index}]`;
    nonNegative(item.qtyStart, `${path}.qtyStart`);
    const end = decimal(item.qtyEnd, `${path}.qtyEnd`);
    const rowKopecks = scaleMoney(kopecks(item.priceRub, `${path}.priceRub`), end);
    safeNumber(rowKopecks, `${path}.rowTotalRub`);
    if (!item.isFastener) totalKopecks += rowKopecks;
    return { item, rowKopecks };
  });
  quantityNumber(startQty, 'nzpItems.qtyStart');
  const nzp: NzpResult = {
    totalQtyWithoutFasteners: quantityNumber(totalQty, 'nzp.totalQtyWithoutFasteners'),
    totalRubWithoutFasteners: rubles(totalKopecks, 'nzp.totalRubWithoutFasteners'),
    deltaQtyWithoutFasteners: quantityNumber(delta, 'nzp.deltaQtyWithoutFasteners'),
    fastenersQty: quantityNumber(fastenersQty, 'nzp.fastenersQty'),
    items: rows.map(({ item, rowKopecks }) => ({
      ...item,
      rowTotalRub: rubles(rowKopecks, 'nzp.rowTotalRub'),
      // Shares are percentages, not money; convert only after the integer-money total is checked.
      sharePct: item.isFastener || totalKopecks === 0n ? 0 : Number(rowKopecks) / Number(totalKopecks) * 100,
      includedInTotal: !item.isFastener,
    })),
  };
  return { nzp, totalKopecks };
}

/** Calculates ending WIP in kopecks; fasteners remain visible but never enter totals or shares. */
export function calculateNzp(items: NzpItem[]): NzpResult {
  return calculateInventory(items).nzp;
}

const MONEY_FIELDS = [
  'operatorWageRub', 'logistWageRub', 'otkWageRub', 'prodLeadWageRub', 'laborManagerWageRub',
  'imprManagerWageRub', 'areaRatePerSqmRub', 'tableCostRub', 'screwdriverCostRub',
  'materialCostPerUnitRub', 'fixedOverheadOhrRub', 'safetyFinePerViolationRub',
  'revenuePerUnitRub', 'clientClaimsRub',
] as const satisfies readonly (keyof FinancialConfig)[];

function validateFinanceInputs(
  sheet: ProcessSheet,
  graph: NormalizedGraph,
  goodOutput: number | null,
  defectUnits: number,
): void {
  const config = sheet.finance;
  for (const key of MONEY_FIELDS) kopecks(config[key], `finance.${key}`);
  for (const key of ['logistCount', 'otkCount', 'imprManagerCount', 'screwdriversCount'] as const) {
    count(config[key], `finance.${key}`);
  }
  for (const key of ['shiftCountPerPeriod', 'workingDaysPerPeriod'] as const) {
    count(config[key], `finance.${key}`, 1);
  }
  nonNegative(config.depreciationPeriodShifts, 'finance.depreciationPeriodShifts');
  if (config.depreciationPeriodShifts < 1) {
    throw new RangeError('finance.depreciationPeriodShifts: срок амортизации должен быть не меньше 1.');
  }
  nonNegative(config.totalAreaSqm, 'finance.totalAreaSqm');
  nonNegative(config.fixedOverheadAllocationFactor, 'finance.fixedOverheadAllocationFactor');
  if (config.fixedOverheadAllocationFactor > 1) {
    throw new RangeError('finance.fixedOverheadAllocationFactor: доля должна быть в диапазоне 0..1.');
  }
  if (goodOutput !== null) nonNegative(goodOutput, 'goodOutput');
  nonNegative(defectUnits, 'defectUnits');
  for (const station of graph.stations) {
    count(station.staff, `stations.${station.id}.staff`);
    nonNegative(station.areaSqm, `stations.${station.id}.areaSqm`);
    for (const key of ['tableCostRub', 'equipmentCostRub', 'overheadRub'] as const) {
      kopecks(station[key], `stations.${station.id}.${key}`);
    }
  }
  for (const edge of graph.edges) kopecks(edge.costRub, `edges.${edge.id}.costRub`);
  for (const item of sheet.safety.violations) count(item.count, `safety.violations.${item.id}.count`);
}

function isProductive(station: NormalizedStation): boolean {
  return !['warehouse', 'output', 'ref'].includes(station.kind);
}

function isTable(station: NormalizedStation): boolean {
  return station.kind !== 'zone' && (station.isGroup || ['workstation', 'assembly', 'otk'].includes(station.kind));
}

function deriveCounts(config: FinancialConfig, graph: NormalizedGraph) {
  const productive = graph.stations.filter(isProductive);
  const operators = sum(productive.filter((item) => !item.isOtk && item.kind !== 'otk')
    .map((item) => count(item.staff, `stations.${item.id}.staff`)));
  const otk = config.deriveCountsFromGraph
    ? sum(productive.filter((item) => item.isOtk || item.kind === 'otk')
      .map((item) => count(item.staff, `stations.${item.id}.staff`)))
    : count(config.otkCount, 'finance.otkCount');
  const needsLogist = graph.edges.some((item) => item.requiresSharedLogist || item.method === 'Тележка');
  const logists = config.deriveCountsFromGraph
    ? needsLogist ? count(config.logistCount || 1, 'finance.logistCount') : 0n
    : count(config.logistCount, 'finance.logistCount');
  return { operators, otk, logists, tables: productive.filter(isTable) };
}

function capitalCost(config: FinancialConfig, graph: NormalizedGraph, tables: NormalizedStation[]): bigint {
  // Groups carry explicit table prices, including intentional zero. Standalone physical tables
  // originate from ProcessNode, which has no table price: their normalized zero uses the fallback.
  const tableCost = sum(tables.map((station) => kopecks(
    station.isGroup || station.tableCostRub > 0 ? station.tableCostRub : config.tableCostRub,
    `stations.${station.id}.tableCostRub`,
  )));
  // Under graph derivation the graph equipment ledger replaces the global screwdriver inventory;
  // a ledger with no positive amounts falls back to the inventory. Manual mode uses that inventory.
  const graphEquipment = sum(graph.stations.filter(isProductive)
    .map((station) => kopecks(station.equipmentCostRub, `stations.${station.id}.equipmentCostRub`)));
  const equipment = config.deriveCountsFromGraph && graphEquipment > 0n ? graphEquipment
    : kopecks(config.screwdriverCostRub, 'finance.screwdriverCostRub') * BigInt(config.screwdriversCount);
  const capex = tableCost + equipment;
  safeNumber(capex, 'finance.capex');
  switch (config.depreciationMode) {
    case 'per_period_allocated': {
      const period = decimal(config.depreciationPeriodShifts, 'finance.depreciationPeriodShifts');
      return roundedRatio(capex * period.denominator, period.numerator);
    }
    case 'full_capex_shift_provisional': return capex;
    case 'excluded_from_unit_cost': return 0n;
  }
}

function financeDiagnostics(
  sheet: ProcessSheet,
  graph: NormalizedGraph,
  output: number | null,
): ValidationDiagnostic[] {
  const diagnostics: ValidationDiagnostic[] = [];
  const add = (code: DiagnosticCode, messageRu: string, fieldPath: string, entityIds = [sheet.id]) => {
    diagnostics.push({ code, severity: 'warning', messageRu, entityIds, fieldPath });
  };
  add('PROVISIONAL_FINANCE_PERIOD',
    'Финансовая модель предварительная: ставки периода приведены к одной смене; правила периода и амортизации требуют подтверждения.',
    'finance.costPeriod');
  if (sheet.finance.costAccountingMode === 'rck_stand_provisional') {
    add('LEGACY_RCK_WIP_DOUBLE_COUNT_RISK',
      'Режим стенда РЦК прибавляет конечный НЗП к расходам; возможен двойной учёт материалов.',
      'finance.costAccountingMode');
  }
  if (output === null) {
    add('INCOMPLETE_MANUAL_DATA',
      'Выпуск неизвестен: показана неполная сумма затрат с материалами только известного брака; выручка и себестоимость не определены.',
      'manualMarks');
  } else if (output === 0) {
    add('DIVISION_BY_ZERO', 'При нулевом выпуске себестоимость единицы не определена.', 'finance.unitCostRub');
  }
  const pricedEdges = graph.edges.filter((edge) => edge.costRub > 0);
  if (pricedEdges.length > 0) {
    add('PROVISIONAL_FINANCE_PERIOD',
      'Транспорт предварительно оценён как сумма ставок всех рёбер на каждое выпущенное и бракованное изделие; фактическое число перевозок не передано.',
      'edges.costRub', pricedEdges.map((edge) => edge.id));
  }
  return diagnostics;
}

/**
 * Returns a provisional cost subtotal for one shift, using costPeriod only as the source-rate period.
 * Wages, rent and node overhead divide by shiftCountPerPeriod; fixed overhead uses its explicit
 * allocation factor directly. Equipment divides only by depreciationPeriodShifts. Working days
 * are metadata. Each allocated line rounds half up to kopecks before totals; all sums stay integral.
 * The caller selects manual/automatic output; testDivZeroMode alone overrides it. Unknown output
 * gives an incomplete subtotal. Transport assumes each produced unit traverses every priced edge.
 */
export function calculateFinance(
  sheet: ProcessSheet,
  graph: NormalizedGraph,
  goodOutput: number | null,
  defectUnits: number,
): { finance: FinanceResult; diagnostics: ValidationDiagnostic[] } {
  validateFinanceInputs(sheet, graph, goodOutput, defectUnits);
  const config = sheet.finance;
  const output = sheet.testDivZeroMode ? 0 : goodOutput;
  const produced = sumDecimals([output ?? 0, defectUnits], 'finance.producedUnits');
  quantityNumber(produced, 'finance.producedUnits');
  const { operators, otk, logists, tables } = deriveCounts(config, graph);
  const shifts = BigInt(config.shiftCountPerPeriod);
  const rate = (key: typeof MONEY_FIELDS[number]) => kopecks(config[key], `finance.${key}`);
  const labor = (key: typeof MONEY_FIELDS[number], headcount: bigint) => roundedRatio(rate(key) * headcount, shifts);
  const area = config.totalAreaSqm > 0
    ? decimal(config.totalAreaSqm, 'finance.totalAreaSqm')
    : sumDecimals(graph.stations.map((station) => station.areaSqm), 'stations.areaSqm');
  const allocation = decimal(config.fixedOverheadAllocationFactor, 'finance.fixedOverheadAllocationFactor');
  const { totalKopecks: endingWipKopecks } = calculateInventory(sheet.nzpItems);
  const money: MoneyBreakdown = {
    operatorsLaborRub: labor('operatorWageRub', operators),
    otkLaborRub: labor('otkWageRub', otk),
    logistLaborRub: labor('logistWageRub', logists),
    managementLaborRub: roundedRatio(rate('prodLeadWageRub') + rate('laborManagerWageRub')
      + rate('imprManagerWageRub') * BigInt(config.imprManagerCount), shifts),
    areaRentRub: roundedRatio(rate('areaRatePerSqmRub') * area.numerator, area.denominator * shifts),
    tablesAndEquipmentRub: capitalCost(config, graph, tables),
    fixedOverheadRub: roundedRatio(rate('fixedOverheadOhrRub') * allocation.numerator, allocation.denominator),
    nodeOverheadRub: roundedRatio(sum(graph.stations.map((station) =>
      kopecks(station.overheadRub, `stations.${station.id}.overheadRub`))), shifts),
    transportCostRub: scaleMoney(sum(graph.edges.map((edge) => kopecks(edge.costRub, `edges.${edge.id}.costRub`))), produced),
    materialsConsumedRub: scaleMoney(rate('materialCostPerUnitRub'), produced),
    safetyFinesRub: rate('safetyFinePerViolationRub') * sum(sheet.safety.violations
      .map((item) => BigInt(item.count))),
    clientClaimsRub: rate('clientClaimsRub'),
    endingWipReferenceRub: endingWipKopecks,
  };
  const expenseKeys = (Object.keys(money) as Array<keyof MoneyBreakdown>)
    .filter((key) => key !== 'endingWipReferenceRub');
  const total = sum(expenseKeys.map((key) => money[key]))
    + (config.costAccountingMode === 'rck_stand_provisional' ? money.endingWipReferenceRub : 0n);
  const outputQuantity = decimal(output ?? 0, 'goodOutput');
  const revenue = scaleMoney(rate('revenuePerUnitRub'), outputQuantity);
  const breakdown = Object.fromEntries(Object.entries(money).map(([key, value]) =>
    [key, rubles(value, `finance.breakdown.${key}`)])) as unknown as FinanceCostBreakdown;
  return {
    finance: {
      accountingStatus: 'PROVISIONAL',
      costPeriod: config.costPeriod,
      costAccountingMode: config.costAccountingMode,
      depreciationMode: config.depreciationMode,
      derivedOperatorCount: safeNumber(operators, 'finance.derivedOperatorCount'),
      derivedOtkCount: safeNumber(otk, 'finance.derivedOtkCount'),
      derivedLogistCount: safeNumber(logists, 'finance.derivedLogistCount'),
      derivedTablesCount: tables.length,
      breakdown,
      totalPeriodCostRub: rubles(total, 'finance.totalPeriodCostRub'),
      revenueRub: rubles(revenue, 'finance.revenueRub'),
      profitRub: rubles(revenue - total, 'finance.profitRub'),
      unitCostRub: output === null || output === 0 ? null
        : rubles(roundedRatio(total * outputQuantity.denominator, outputQuantity.numerator), 'finance.unitCostRub'),
      divisionByZero: output === 0,
      costScopeLabelRu: output === null
        ? 'Предварительная неполная сумма затрат одной смены: выпуск неизвестен.'
        : config.costAccountingMode === 'rck_stand_provisional'
          ? 'Предварительные затраты одной смены с конечным НЗП (стенд РЦК).'
          : 'Предварительные затраты одной смены без конечного НЗП.',
    },
    diagnostics: financeDiagnostics(sheet, graph, output),
  };
}
