import type { DiagnosticCode, DiagnosticSeverity, FinancialConfig, ProcessSheet, TimeUnit, ValidationDiagnostic } from '../types/domain';

interface NumberRules {
  min?: number;
  max?: number;
  integer?: boolean;
  exclusiveMin?: boolean;
  code?: DiagnosticCode;
}

/** Collects field-specific errors while keeping the submitted sheet untouched. */
export class ValidationContext {
  readonly diagnostics: ValidationDiagnostic[] = [];

  add(code: DiagnosticCode, messageRu: string, fieldPath: string, entityIds: string[] = [], severity: DiagnosticSeverity = 'error'): void {
    this.diagnostics.push({ code, severity, messageRu, entityIds, fieldPath });
  }

  number(value: unknown, path: string, ids: string[] = [], rules: NumberRules = {}): value is number {
    const { min = 0, max = Infinity, integer = false, exclusiveMin = false, code = 'NEGATIVE_VALUE' } = rules;
    const valid = typeof value === 'number' && Number.isFinite(value)
      && (exclusiveMin ? value > min : value >= min) && value <= max && (!integer || Number.isInteger(value));
    if (!valid) {
      const range = Number.isFinite(max) ? `от ${min} до ${max}` : `${exclusiveMin ? 'больше' : 'не меньше'} ${min}`;
      this.add(code, `Укажите конечное ${integer ? 'целое ' : ''}число ${range}.`, path, ids);
    }
    return valid;
  }

  time(value: number | null, unit: TimeUnit, path: string, ids: string[], optional = false): number | null {
    if (value === null || value === undefined) {
      if (!optional) this.add('MISSING_TIME_VALUE', 'Укажите длительность операции или передачи.', `${path}.timeValue`, ids);
      return optional ? 0 : null;
    }
    const validValue = this.number(value, `${path}.timeValue`, ids);
    if (unit !== 'сек' && unit !== 'мин') {
      this.add('MISSING_TIME_UNIT', 'Укажите единицу времени: секунды или минуты.', `${path}.timeUnit`, ids);
      return null;
    }
    if (!validValue) return null;
    const seconds = value * (unit === 'мин' ? 60 : 1);
    return this.number(seconds, `${path}.timeValue`, ids) ? seconds : null;
  }

  elapsed(value: number | null | undefined, path: string, ids: string[]): number | null {
    if (value === null || value === undefined) return null;
    return this.number(value, path, ids, { exclusiveMin: true }) ? value : null;
  }
}

function validateShiftConfig(sheet: ProcessSheet, context: ValidationContext): void {
  const config = sheet.shiftConfig;
  for (const key of ['durationMin', 'taktSec', 'vppLimitMin'] as const) {
    context.number(config[key], `shiftConfig.${key}`, [], { exclusiveMin: true });
  }
  if (Number.isFinite(config.durationMin) && !Number.isFinite(config.durationMin * 60)) {
    context.add('NEGATIVE_VALUE', 'Длительность смены в секундах превышает числовой диапазон.', 'shiftConfig.durationMin');
  }
  for (const key of ['targetOutput', 'reworkUnits', 'defectUnits'] as const) context.number(config[key], `shiftConfig.${key}`);
  context.number(config.qualityYieldPct, 'shiftConfig.qualityYieldPct', [], { max: 100 });
  if (config.simulationSeed !== undefined) context.number(config.simulationSeed, 'shiftConfig.simulationSeed', [], { integer: true });
  for (const [index, minute] of (config.controlMarkMinutes ?? []).entries()) {
    const path = `shiftConfig.controlMarkMinutes[${index}]`;
    context.number(minute, path, [], { exclusiveMin: true, max: config.durationMin });
    const previous = config.controlMarkMinutes?.[index - 1];
    if (previous !== undefined && minute <= previous) context.add('NON_MONOTONIC_MANUAL_MARKS', 'Минуты контрольных отметок должны строго возрастать и не повторяться.', path);
  }
  for (const [minute, plan] of Object.entries(config.customPlanByMinute ?? {})) {
    context.number(Number(minute), `shiftConfig.customPlanByMinute.${minute}`, [], { exclusiveMin: true, max: config.durationMin });
    context.number(plan, `shiftConfig.customPlanByMinute.${minute}`);
  }
  const edgeIds = new Set(sheet.edges.map((edge) => edge.id));
  for (const [id, quantity] of Object.entries(config.initialWipByEdge ?? {})) {
    const path = `shiftConfig.initialWipByEdge.${id}`;
    context.number(quantity, path, [id]);
    if (!edgeIds.has(id)) context.add('DANGLING_EDGE_REF', 'Начальный задел ссылается на отсутствующую связь.', path, [id]);
  }
  if (!config.timeUnitConfirmed) context.add('UNCONFIRMED_TIME_UNIT', 'Единицы времени не подтверждены: сравнение с тактом недоступно.', 'shiftConfig.timeUnitConfirmed', [], 'warning');
  if (config.initialPipelineWip && Object.keys(config.initialWipByEdge ?? {}).length === 0) {
    context.add('INITIAL_WIP_QUANTITIES_REQUIRED', 'Укажите начальное количество задела по связям; флаг начального задела не создаёт изделия.', 'shiftConfig.initialWipByEdge', [], 'warning');
  }
}

function validateFinancialAndQuantityFields(sheet: ProcessSheet, context: ValidationContext): void {
  const fields = [
    'operatorWageRub', 'logistWageRub', 'logistCount', 'otkWageRub', 'otkCount', 'prodLeadWageRub',
    'laborManagerWageRub', 'imprManagerWageRub', 'imprManagerCount', 'areaRatePerSqmRub', 'totalAreaSqm',
    'tableCostRub', 'screwdriverCostRub', 'screwdriversCount', 'materialCostPerUnitRub', 'fixedOverheadOhrRub',
    'safetyFinePerViolationRub', 'revenuePerUnitRub', 'clientClaimsRub', 'shiftCountPerPeriod',
    'workingDaysPerPeriod', 'depreciationPeriodShifts', 'fixedOverheadAllocationFactor',
  ] as const satisfies readonly (keyof FinancialConfig)[];
  const integerFinance = new Set(['logistCount', 'otkCount', 'imprManagerCount', 'screwdriversCount', 'shiftCountPerPeriod', 'workingDaysPerPeriod']);
  const positiveFinance = new Set(['shiftCountPerPeriod', 'workingDaysPerPeriod', 'depreciationPeriodShifts']);
  for (const key of fields) {
    context.number(sheet.finance[key], `finance.${key}`, [], {
      min: positiveFinance.has(key) ? 1 : 0,
      max: key === 'fixedOverheadAllocationFactor' ? 1 : Infinity,
      integer: integerFinance.has(key),
    });
  }
  context.number(sheet.safety.accidentsCount, 'safety.accidentsCount', [], { integer: true });
  context.number(sheet.safety.nearMissCount, 'safety.nearMissCount', [], { integer: true });
  for (const [index, violation] of sheet.safety.violations.entries()) {
    context.number(violation.count, `safety.violations[${index}].count`, [violation.id], { integer: true });
  }
  for (const [key, value] of Object.entries(sheet.personnel)) context.number(value, `personnel.${key}`, [], { max: key === 'idleLimitPct' ? 100 : 10 });
  for (const [index, item] of sheet.nzpItems.entries()) {
    for (const key of ['priceRub', 'qtyStart', 'qtyEnd'] as const) context.number(item[key], `nzpItems[${index}].${key}`, [item.id]);
  }
}

function validateManualMarks(sheet: ProcessSheet, context: ValidationContext): void {
  if (sheet.shiftConfig.marksMode !== 'manual') return;
  const seen = new Set<number>();
  const minutes = sheet.shiftConfig.controlMarkMinutes ?? [2, 4, 6, 8, 10, 12, 14, 16, 18, 20].filter((minute) => minute <= sheet.shiftConfig.durationMin);
  const permittedMinutes = new Set([...minutes, sheet.shiftConfig.durationMin]);
  for (const [index, mark] of sheet.manualMarks.entries()) {
    const path = `manualMarks[${index}]`;
    const validMinute = context.number(mark.minute, `${path}.minute`, [], { exclusiveMin: true, max: sheet.shiftConfig.durationMin });
    if (validMinute && !permittedMinutes.has(mark.minute)) context.add('INCOMPLETE_MANUAL_DATA', 'Минута ручной отметки должна совпадать с контрольной отметкой или концом смены.', `${path}.minute`);
    context.number(mark.plan, `${path}.plan`);
    context.number(mark.fact, `${path}.fact`);
    if (seen.has(mark.minute)) context.add('DUPLICATE_MANUAL_MARK_MINUTE', 'Контрольная отметка на эту минуту уже задана.', `${path}.minute`);
    seen.add(mark.minute);
    const previous = sheet.manualMarks[index - 1];
    if (previous && (!(mark.minute > previous.minute) || mark.fact < previous.fact)) {
      context.add('NON_MONOTONIC_MANUAL_MARKS', 'Минуты должны строго возрастать, а фактический выпуск не должен уменьшаться.', path);
    }
  }
  if ([...permittedMinutes].some((minute) => !seen.has(minute))) {
    context.add('INCOMPLETE_MANUAL_DATA', 'Заполните контрольные отметки, включая отметку на конец смены; итоговый фактический выпуск пока не определён.', 'manualMarks', [], 'warning');
  }
}

/** Validates non-graph inputs, including quantities, financial bounds and manual marks. */
export function validateSheetValues(sheet: ProcessSheet, context: ValidationContext): void {
  validateShiftConfig(sheet, context);
  validateFinancialAndQuantityFields(sheet, context);
  validateManualMarks(sheet, context);
}
