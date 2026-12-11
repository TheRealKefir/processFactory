/**
 * Базовые фабрики пустых проектов, листов и справочников по умолчанию.
 * Встроенные отраслевые шаблоны на этом этапе не создаются — универсальный конструктор с нуля.
 */

import defaultProjectJson from './defaultProject.json';
import {
  CURRENT_SCHEMA_VERSION,
  type FinancialConfig,
  type PersonnelSatisfaction,
  type ProcessSheet,
  type ProjectDocument,
  type SafetyBlock,
  type SafetyViolationItem,
  type ShiftConfig,
} from '../types/domain';

const DEFAULT_SAFETY_TITLES: readonly string[] = [
  'Работа без СИЗов (перчатки, очки, кепка)',
  'Хождение операторов по площадке / покидание рабочего места',
  'Выполнение участниками не своих функций',
  'Складирование тары в несколько ярусов',
  'Пользование мобильными телефонами',
  'Перемещение тары с комплектующими в руках',
  'Падение комплектующих со стола',
  'Подвижность (ножки не закреплены) рабочих столов',
];

export const DEFAULT_SAFETY_VIOLATIONS: readonly SafetyViolationItem[] = DEFAULT_SAFETY_TITLES.map(
  (title, idx) => ({
    id: `ot_${idx + 1}`,
    title,
    count: 0,
  }),
);

/**
 * Возвращает независимую копию стандартных 8 пунктов охраны труда из §3.5.
 */
export function createDefaultSafetyBlock(): SafetyBlock {
  return {
    accidentsCount: 0,
    nearMissCount: 0,
    violations: DEFAULT_SAFETY_TITLES.map((title, idx) => ({
      id: `ot_${idx + 1}`,
      title,
      count: 0,
    })),
  };
}

/**
 * Создаёт настройки смены по умолчанию (`timeUnitConfirmed: false` по гейту ФТ-5.1.1).
 */
export function createDefaultShiftConfig(shiftLabel = 'Новая смена'): ShiftConfig {
  return {
    shiftLabel,
    durationMin: 20,
    taktSec: 120,
    targetOutput: 10,
    vppLimitMin: 10,
    timeUnitConfirmed: false,
    qualityYieldPct: 100,
    reworkUnits: 0,
    defectUnits: 0,
    initialPipelineWip: false,
    initialWipByEdge: {},
    singleSharedLogist: true,
    marksMode: 'auto',
    controlMarkMinutes: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
    planProfile: 'linear',
  };
}

export const DEFAULT_SHIFT_CONFIG: ShiftConfig = createDefaultShiftConfig();

/**
 * Создаёт финансовую конфигурацию по умолчанию с явным периодом и режимом `normalized_period` (`PROVISIONAL`).
 */
export function createDefaultFinancialConfig(): FinancialConfig {
  return {
    operatorWageRub: 15000,
    logistWageRub: 17000,
    logistCount: 0,
    otkWageRub: 8000,
    otkCount: 0,
    prodLeadWageRub: 40000,
    laborManagerWageRub: 25000,
    imprManagerWageRub: 20000,
    imprManagerCount: 2,
    areaRatePerSqmRub: 1800,
    totalAreaSqm: 0,
    tableCostRub: 6000,
    screwdriverCostRub: 12000,
    screwdriversCount: 0,
    materialCostPerUnitRub: 15000,
    fixedOverheadOhrRub: 95000,
    safetyFinePerViolationRub: 2000,
    revenuePerUnitRub: 70000,
    clientClaimsRub: 0,
    costPeriod: 'shift',
    shiftCountPerPeriod: 1,
    workingDaysPerPeriod: 1,
    depreciationPeriodShifts: 1,
    depreciationMode: 'per_period_allocated',
    costAccountingMode: 'normalized_period',
    deriveCountsFromGraph: true,
    fixedOverheadAllocationFactor: 1,
  };
}

export const DEFAULT_FINANCIAL_CONFIG: FinancialConfig = createDefaultFinancialConfig();

export function createDefaultPersonnelSatisfaction(): PersonnelSatisfaction {
  return {
    workScore: 8,
    teamScore: 8,
    leaderScore: 8,
    idleLimitPct: 10,
  };
}

/**
 * Создаёт пустой валидный стартовый лист конструктора (`Склад -> Операция 1 -> Выпуск`)
 * со схемой версии 2 и неподтверждёнными единицами времени (`timeUnitConfirmed: false`).
 */
export function createEmptySheet(id: string, name = 'Лист 1'): ProcessSheet {
  const whId = `${id}_wh`;
  const opId = `${id}_op_1`;
  const outId = `${id}_out`;

  return {
    id,
    name,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    viewLevel: 'stations',
    shiftConfig: createDefaultShiftConfig(name),
    groups: [],
    nodes: [
      {
        id: whId,
        kind: 'warehouse',
        title: 'Склад',
        x: 80,
        y: 180,
        timeValue: 0,
        timeUnit: 'сек',
        staff: 0,
        overheadRub: 0,
        locked: false,
      },
      {
        id: opId,
        kind: 'workstation',
        title: 'Рабочее место 1',
        x: 320,
        y: 180,
        timeValue: 60,
        timeUnit: 'сек',
        staff: 1,
        executionMode: 'serial',
        overheadRub: 0,
        locked: false,
      },
      {
        id: outId,
        kind: 'output',
        title: 'Выпуск',
        x: 560,
        y: 180,
        timeValue: 0,
        timeUnit: 'сек',
        staff: 0,
        overheadRub: 0,
        locked: false,
      },
    ],
    edges: [
      {
        id: `${id}_edge_1`,
        from: whId,
        to: opId,
        method: 'Вручную',
        timeValue: 2,
        timeUnit: 'сек',
        batchSize: 1,
        bufferCapacity: null,
        costRub: 0,
      },
      {
        id: `${id}_edge_2`,
        from: opId,
        to: outId,
        method: 'Вручную',
        timeValue: 2,
        timeUnit: 'сек',
        batchSize: 1,
        bufferCapacity: null,
        costRub: 0,
      },
    ],
    stickies: [],
    manualMarks: [],
    nzpItems: [],
    safety: createDefaultSafetyBlock(),
    personnel: createDefaultPersonnelSatisfaction(),
    finance: createDefaultFinancialConfig(),
    testDivZeroMode: false,
  };
}

/**
 * Создаёт новый пользовательский проект со стартовым листом.
 * Поле `updatedAt` передаётся снаружи, чтобы избежать недетерминированного `Date.now()`.
 */
export function createEmptyProject(
  id: string,
  teamId: string,
  name = 'Новый процесс',
  updatedAt = '1970-01-01T00:00:00.000Z',
): ProjectDocument {
  const firstSheetId = 'sheet_1';
  return {
    id,
    teamId,
    name,
    templateCode: 'custom',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    activeSheetId: firstSheetId,
    compareBaselineSheetId: null,
    sheets: [createEmptySheet(firstSheetId, 'Смена 1 (Базовая)')],
    losses: [],
    version: 1,
    updatedAt,
  };
}

/**
 * Создаёт преднастроенный проект по умолчанию из `defaultProject.json`.
 */
export function createDefaultProject(
  id: string,
  teamId: string,
  name?: string,
  updatedAt = '1970-01-01T00:00:00.000Z',
): ProjectDocument {
  const base = structuredClone(defaultProjectJson) as unknown as ProjectDocument;
  return {
    ...base,
    id,
    teamId,
    name: name ?? base.name,
    updatedAt,
  };
}
