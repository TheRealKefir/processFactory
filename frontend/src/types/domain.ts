/**
 * Канонические типы доменной модели и расчётного ядра.
 * Версия контракта: schemaVersion = 3, engineVersion = '2.2.0-provisional'.
 * Модуль полностью изолирован от React, DOM, сети и Web Storage.
 */

import { assertSupportedDocumentVersions } from './documentVersion';
import type { ProcessHierarchy } from '../hierarchy/types';

export const CURRENT_SCHEMA_VERSION = 3 as const;
export const CURRENT_ENGINE_VERSION = '2.2.0-provisional' as const;

export type TimeUnit = 'сек' | 'мин' | null;

export type NodeKind =
  | 'warehouse' // Склад (источник)
  | 'output' // Клиент / Выпуск (сток)
  | 'workstation' // Рабочее место (самостоятельная операция)
  | 'machine' // Станок / обработка
  | 'assembly' // Сборка
  | 'otk' // Контроль ОТК
  | 'operation' // Общая операция
  | 'step' // Атомарный шаг внутри WorkstationGroup
  | 'ref'; // Ссылка на другой лист (только навигация, в DAG не участвует)

export type TransportMethod =
  | 'Вручную'
  | 'Тележка'
  | 'Машина'
  | 'Грузовик'
  | 'Последовательность'
  | 'Переход между столами';

export type MudaType =
  | 'Перепроизводство'
  | 'Избыточные запасы'
  | 'Излишняя транспортировка'
  | 'Лишние движения'
  | 'Избыточная обработка'
  | 'Брак и переделка'
  | 'Ожидание';

export const ISHIKAWA_BRANCHES = ['Люди', 'Оборудование', 'Материалы', 'Методы', 'Среда', 'Измерения'] as const;
export type IshikawaBranch = typeof ISHIKAWA_BRANCHES[number];

export type ExecutionMode =
  | 'serial' // Последовательное выполнение одним ресурсом / очередью
  | 'parallel_independent' // Несколько операторов выполняют разные изделия параллельно
  | 'parallel_split'; // Несколько операторов совместно ускоряют 1 изделие (требует elapsedCycleSec)

export type CycleTimeSource =
  | 'steps_sum' // Сумма последовательных шагов группы / timeValue узла
  | 'measured_elapsed' // Явно подтверждённый замер времени цикла
  | 'parallel_split_confirmed'; // Подтверждённое совместное разделение работы над 1 изделием

export interface WorkstationGroup {
  id: string;
  code: string;
  title: string;
  kind: 'workstation' | 'assembly' | 'otk' | 'zone';
  x: number;
  y: number;
  w: number;
  h: number;
  staff: number; // Целое >= 1 для активного рабочего места; не делит timeValue автоматически
  executionMode?: ExecutionMode;
  elapsedCycleSec?: number | null;
  cycleTimeSource?: CycleTimeSource;
  assignedStaffIds?: string[];
  tableCostRub: number;
  equipmentCostRub: number;
  areaSqm: number;
  locked: boolean;
  collapsed?: boolean;
}

export interface ProcessNode {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  // Раздельное хранение времени и единицы (ФТ-5.1.1)
  timeValue: number | null;
  timeUnit: TimeUnit;
  staff: number;
  executionMode?: ExecutionMode;
  elapsedCycleSec?: number | null;
  cycleTimeSource?: CycleTimeSource;
  assignedStaffIds?: string[];
  overheadRub: number;
  locked: boolean;
  // Для kind === 'step':
  stationGroupId?: string;
  stepNo?: number;
  dependsOnStepIds?: string[];
  qualityCriterion?: string;
  tooling?: string;
  requiredSkill?: string;
  // Для kind === 'warehouse' | 'output':
  stockQty?: number;
  capacityQty?: number;
  unitPriceRub?: number;
  targetRatePerShift?: number;
  storageRule?: string;
  // Для kind === 'ref':
  refSheetId?: string;
}

export interface ProcessEdge {
  id: string;
  from: string;
  to: string;
  method: TransportMethod;
  timeValue: number | null;
  timeUnit: TimeUnit;
  batchSize: number;
  bufferCapacity?: number | null;
  costRub: number;
}

export interface StickyNote {
  id: string;
  x: number;
  y: number;
  title?: string;
  text: string;
}

export type PlanProfile = 'linear' | 'custom';

export interface ShiftConfig {
  shiftLabel: string;
  durationMin: number;
  taktSec: number;
  targetOutput: number;
  vppLimitMin: number;
  timeUnitConfirmed: boolean;
  qualityYieldPct: number;
  reworkUnits: number;
  defectUnits: number;
  initialPipelineWip: boolean;
  initialWipByEdge?: Record<string, number>;
  singleSharedLogist: boolean;
  simulationSeed?: number;
  marksMode: 'auto' | 'manual';
  controlMarkMinutes?: number[];
  planProfile?: PlanProfile;
  customPlanByMinute?: Record<number, number>;
  defectSequence?: boolean[];
  reworkSequence?: boolean[];
}

export interface ShiftMark {
  minute: number;
  plan: number;
  fact: number;
  reason: string;
}

export interface ComputedShiftMark extends ShiftMark {
  deviation: number;
}

export interface NzpItem {
  id: string;
  name: string;
  priceRub: number;
  qtyStart: number;
  qtyEnd: number;
  isFastener: boolean;
}

export interface SafetyViolationItem {
  id: string;
  title: string;
  count: number;
}

export interface SafetyBlock {
  accidentsCount: number;
  nearMissCount: number;
  violations: SafetyViolationItem[];
}

export interface PersonnelSatisfaction {
  workScore: number;
  teamScore: number;
  leaderScore: number;
  idleLimitPct: number;
}

export type CostPeriod = 'shift' | 'month' | 'year';

export type DepreciationMode =
  | 'per_period_allocated'
  | 'full_capex_shift_provisional'
  | 'excluded_from_unit_cost';

export type CostAccountingMode =
  | 'normalized_period'
  | 'rck_stand_provisional';

export interface FinancialConfig {
  operatorWageRub: number;
  logistWageRub: number;
  logistCount: number;
  otkWageRub: number;
  otkCount: number;
  prodLeadWageRub: number;
  laborManagerWageRub: number;
  imprManagerWageRub: number;
  imprManagerCount: number;
  areaRatePerSqmRub: number;
  totalAreaSqm: number;
  tableCostRub: number;
  screwdriverCostRub: number;
  screwdriversCount: number;
  materialCostPerUnitRub: number;
  fixedOverheadOhrRub: number;
  safetyFinePerViolationRub: number;
  revenuePerUnitRub: number;
  clientClaimsRub: number;
  costPeriod: CostPeriod;
  shiftCountPerPeriod: number;
  workingDaysPerPeriod: number;
  depreciationPeriodShifts: number;
  depreciationMode: DepreciationMode;
  costAccountingMode: CostAccountingMode;
  deriveCountsFromGraph: boolean;
  fixedOverheadAllocationFactor: number;
}

export interface LossCase8D {
  id: string;
  sheetId: string;
  nodeOrEdgeId: string;
  nodeTitle: string;
  mudaType: MudaType;
  observation: string;
  whys: string[];
  rootWhyIndex: number;
  rootIshikawaBranch?: IshikawaBranch | null;
  ishikawa6M: {
    Люди: string;
    Оборудование: string;
    Материалы: string;
    Методы: string;
    Среда: string;
    Измерения: string;
  };
  d3Containment: string;
  d5Action: string;
  targetMetric: 'vpp' | 'output' | 'nzp';
  d8Standardization: string;
  status: 'draft' | 'applied';
  linkedOptimizationAction?: 'pei_batch_1' | 'rebalance_bottleneck' | 'custom';
  version?: number;
  updatedAt?: string;
}

export type LossRoot =
  | { source: 'why'; index: number; text: string }
  | { source: 'ishikawa'; branch: IshikawaBranch; text: string };

/** Validates only the loss-analysis root fields used by import and API boundaries. */
export function isValidLossRootSource(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const whys = value['whys'];
  const rootWhyIndex = value['rootWhyIndex'];
  const ishikawa = value['ishikawa6M'];
  const branch = value['rootIshikawaBranch'];
  if (!Array.isArray(whys) || whys.length > 5 || !whys.every(item => typeof item === 'string')
    || !Number.isInteger(rootWhyIndex) || typeof rootWhyIndex !== 'number'
    || rootWhyIndex < -1 || rootWhyIndex >= whys.length
    || !isPlainRecord(ishikawa) || !ISHIKAWA_BRANCHES.every(key => typeof ishikawa[key] === 'string')) return false;
  if (branch === undefined || branch === null) return true;
  return typeof branch === 'string' && (ISHIKAWA_BRANCHES as readonly string[]).includes(branch)
    && rootWhyIndex === -1 && typeof ishikawa[branch] === 'string' && ishikawa[branch].trim().length > 0;
}

/** Returns the selected non-empty root without changing the source strings. */
export function getLossRoot(loss: Pick<LossCase8D, 'whys' | 'rootWhyIndex' | 'ishikawa6M' | 'rootIshikawaBranch'>): LossRoot | null {
  if (loss.rootIshikawaBranch != null) {
    const branch = loss.rootIshikawaBranch;
    const text = loss.ishikawa6M?.[branch];
    return loss.rootWhyIndex === -1 && typeof text === 'string' && text.trim()
      ? { source: 'ishikawa', branch, text } : null;
  }
  const text = loss.whys[loss.rootWhyIndex];
  return Number.isInteger(loss.rootWhyIndex) && loss.rootWhyIndex >= 0 && typeof text === 'string' && text.trim()
    ? { source: 'why', index: loss.rootWhyIndex, text } : null;
}

export interface ProcessSheet {
  id: string;
  name: string;
  schemaVersion: number;
  viewLevel: 'stations' | 'steps';
  shiftConfig: ShiftConfig;
  groups: WorkstationGroup[];
  nodes: ProcessNode[];
  edges: ProcessEdge[];
  stickies: StickyNote[];
  manualMarks: ShiftMark[];
  nzpItems: NzpItem[];
  safety: SafetyBlock;
  personnel: PersonnelSatisfaction;
  finance: FinancialConfig;
  testDivZeroMode: boolean;
  hierarchy?: ProcessHierarchy;
}

export type SyncState = 'synced' | 'pending' | 'conflict' | 'offline';

export interface SyncMetadata {
  localRevision: number;
  serverVersion: number | null;
  syncState: SyncState;
  lastSyncedAt: string | null;
  conflictServerVersion?: number | null;
  conflictServerUpdatedAt?: string | null;
}

export interface ProjectDocument {
  id: string;
  teamId: string;
  name: string;
  templateCode: string;
  schemaVersion: number;
  activeSheetId: string;
  compareBaselineSheetId: string | null;
  sheets: ProcessSheet[];
  losses: LossCase8D[];
  version: number;
  updatedAt: string;
  syncMetadata?: SyncMetadata;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export type DiagnosticCode =
  | 'DUPLICATE_ENTITY_ID'
  | 'DANGLING_EDGE_REF'
  | 'SELF_LOOP_EDGE'
  | 'CYCLE_DETECTED'
  | 'MISSING_SOURCE_NODE'
  | 'MISSING_OUTPUT_NODE'
  | 'UNREACHABLE_FROM_SOURCE'
  | 'NO_PATH_TO_OUTPUT'
  | 'ORPHAN_STEP_GROUP'
  | 'DUPLICATE_STEP_NO'
  | 'NEGATIVE_VALUE'
  | 'INVALID_BATCH_SIZE'
  | 'INVALID_STAFF_COUNT'
  | 'MISSING_TIME_VALUE'
  | 'MISSING_TIME_UNIT'
  | 'UNCONFIRMED_TIME_UNIT'
  | 'REF_NODE_EXCLUDED_FROM_DAG'
  | 'INITIAL_WIP_QUANTITIES_REQUIRED'
  | 'INCOMPLETE_MANUAL_DATA'
  | 'NON_MONOTONIC_MANUAL_MARKS'
  | 'DUPLICATE_MANUAL_MARK_MINUTE'
  | 'MANUAL_OUTPUT_EXCEEDS_PRESENTED'
  | 'DIVISION_BY_ZERO'
  | 'PROVISIONAL_ELAPSED_CYCLE_TIME'
  | 'PROVISIONAL_FINANCE_PERIOD'
  | 'PROVISIONAL_FINANCE_DEFAULTS_APPLIED'
  | 'LEGACY_RCK_WIP_DOUBLE_COUNT_RISK'
  | 'PROVISIONAL_PLAN_PROFILE'
  | 'PROVISIONAL_QUALITY_APPROXIMATION'
  | 'SIMULATION_INPUT_UNSUPPORTED'
  | 'SIMULATION_LIMIT_EXCEEDED'
  | 'BUFFER_HISTORY_LIMIT_EXCEEDED'
  | 'SIMULATION_STALLED'
  | 'PROVISIONAL_SIMULATION_POLICY'
  | 'BOTTLENECK_ESTIMATE_ONLY'
  | 'CROSS_VERSION_COMPARISON';

export interface ValidationDiagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  messageRu: string;
  entityIds: string[];
  fieldPath: string;
}

export interface CalculationMetadata {
  engineVersion: string;
  schemaVersion: number;
  inputHash: string;
  calculatedAt: string;
  isProvisional: boolean;
}

export interface NormalizedStation {
  id: string;
  kind: NodeKind | 'zone';
  title: string;
  code: string;
  isGroup: boolean;
  isOtk: boolean;
  locked: boolean;
  staff: number;
  executionMode: ExecutionMode;
  durationSec: number | null;
  elapsedCycleSec: number | null;
  cycleTimeSource: CycleTimeSource;
  stepIds: string[];
  overheadRub: number;
  tableCostRub: number;
  equipmentCostRub: number;
  areaSqm: number;
}

export interface NormalizedEdge {
  id: string;
  from: string;
  to: string;
  method: TransportMethod;
  transportTimeSec: number | null;
  batchSize: number;
  bufferCapacity: number | null;
  requiresSharedLogist: boolean;
  costRub: number;
}

export interface NormalizedGraph {
  stations: NormalizedStation[];
  edges: NormalizedEdge[];
  sourceIds: string[];
  outputIds: string[];
  excludedRefNodeIds: string[];
  topologicalOrder: string[];
}

export interface StationMetrics {
  stationId: string;
  title: string;
  code: string;
  durationSec: number | null;
  elapsedCycleSec: number | null;
  staff: number;
  loadPct: number | null;
  isOverTakt: boolean | null;
  simulatedUtilizationPct: number;
  busyTimeSec: number;
  availableTimeSec: number;
  processedUnits: number;
}

export interface BottleneckResult {
  stationId: string | null;
  title: string | null;
  loadPct: number | null;
  elapsedCycleSec: number | null;
  confidence: 'CONFIRMED_MODEL' | 'PROVISIONAL_ESTIMATE' | 'UNAVAILABLE';
  reasonRu: string;
}

export type TaktStatus =
  | 'UNCONFIRMED_UNITS'
  | 'WITHIN_TAKT'
  | 'OVER_TAKT'
  | 'NOT_APPLICABLE';

/** Exact model quantities on one calculated edge; not monetary or total WIP. */
export interface EdgeBufferState {
  edgeId: string;
  readyQty: number;
  inTransitQty: number;
  receivedQty: number;
}

export interface EdgeBufferChange extends EdgeBufferState {
  timeSec: number;
  observationSequence: number;
  cause: 'release' | 'transport_start' | 'transport_arrive' | 'station_start';
}

export type EdgeBufferHistory = {
  timelineVersion: 1;
  source: 'simulation';
  status: 'available';
  initial: EdgeBufferState[];
  changes: EdgeBufferChange[];
  final: EdgeBufferState[];
} | {
  timelineVersion: 1;
  source: 'simulation';
  status: 'not_recorded' | 'limit_exceeded';
  final: EdgeBufferState[];
};

export interface SimulationResult {
  /** Optional for historical snapshots; every new successful DES supplies it. */
  edgeBufferHistory?: EdgeBufferHistory;
  completed: boolean;
  horizonSec: number;
  rawOutput: number;
  goodOutput: number;
  defectUnits: number;
  reworkUnits: number;
  firstRawOutputLeadTimeSec: number | null;
  firstGoodOutputLeadTimeSec: number | null;
  meanGoodLeadTimeSec: number | null;
  medianGoodLeadTimeSec: number | null;
  simulatedVppSec: number | null;
  logistBusyTimeSec: number;
  logistUtilizationPct: number | null;
  vaTimeSec: number;
  nvaTimeSec: number;
}

export interface NzpResult {
  totalQtyWithoutFasteners: number;
  totalRubWithoutFasteners: number;
  deltaQtyWithoutFasteners: number;
  fastenersQty: number;
  items: Array<
    NzpItem & {
      rowTotalRub: number;
      sharePct: number;
      includedInTotal: boolean;
    }
  >;
}

export interface FinanceCostBreakdown {
  operatorsLaborRub: number;
  otkLaborRub: number;
  logistLaborRub: number;
  managementLaborRub: number;
  areaRentRub: number;
  tablesAndEquipmentRub: number;
  fixedOverheadRub: number;
  nodeOverheadRub: number;
  transportCostRub: number;
  materialsConsumedRub: number;
  safetyFinesRub: number;
  clientClaimsRub: number;
  endingWipReferenceRub: number;
}

export interface FinanceResult {
  accountingStatus: 'PROVISIONAL' | 'CONFIRMED';
  costPeriod: CostPeriod;
  costAccountingMode: CostAccountingMode;
  depreciationMode: DepreciationMode;
  derivedOperatorCount: number;
  derivedOtkCount: number;
  derivedLogistCount: number;
  derivedTablesCount: number;
  breakdown: FinanceCostBreakdown;
  totalPeriodCostRub: number;
  revenueRub: number;
  profitRub: number;
  unitCostRub: number | null;
  divisionByZero: boolean;
  costScopeLabelRu: string;
}

export interface PersonnelMetrics {
  totalOperatorsCount: number;
  totalAvailablePersonSec: number;
  totalBusyPersonSec: number;
  personnelIdlePct: number | null;
  stationIdlePct: number | null;
  idleLimitPct: number;
  exceedsIdleLimit: boolean;
  workScore: number;
  teamScore: number;
  leaderScore: number;
}

export interface BzpSummary {
  safetyOk: boolean;
  qualityYieldPct: number | null;
  orderCompletionPct: number;
  profitRub: number;
  personnelIdlePct: number | null;
}

export interface SheetAnalysisResult {
  isValid: boolean;
  validation: ValidationDiagnostic[];
  errors: ValidationDiagnostic[];
  warnings: ValidationDiagnostic[];
  normalizedGraph: NormalizedGraph;
  stationMetrics: StationMetrics[];
  criticalPathLowerBoundSec: number | null;
  criticalPathStationIds: string[];
  simulatedVppSec: number | null;
  simulatedValidOutput: number;
  simulatedRawOutput: number;
  effectiveValidOutput: number | null;
  outputStatus: 'OK' | 'INCOMPLETE_MANUAL_DATA' | 'INVALID_GRAPH';
  simulation: SimulationResult | null;
  marks: ComputedShiftMark[];
  nzp: NzpResult;
  finance: FinanceResult;
  bottleneck: BottleneckResult;
  personnel: PersonnelMetrics;
  bzp: BzpSummary;
  taktStatus: TaktStatus;
  calculationMetadata: CalculationMetadata;
}

export interface MovedStepRecord {
  stepId: string;
  stepTitle: string;
  fromStationId: string;
  fromStationCode: string;
  toStationId: string;
  toStationCode: string;
  durationSec: number;
}

export interface OptimizationSnapshotSummary {
  effectiveValidOutput: number | null;
  criticalPathLowerBoundSec: number | null;
  simulatedVppSec: number | null;
  bottleneckStationId: string | null;
  bottleneckTitle: string | null;
  bottleneckLoadPct: number | null;
  stationCount: number;
  unitCostRub: number | null;
  profitRub: number;
}

export interface OptimizationDeltaSummary {
  outputDelta: number | null;
  criticalPathDeltaSec: number | null;
  vppDeltaSec: number | null;
  bottleneckLoadDeltaPct: number | null;
  unitCostDeltaRub: number | null;
  profitDeltaRub: number;
}

export type OptimizationProposalKind = 'pei_batch_1' | 'rebalance_bottleneck';

export interface OptimizationProposal {
  id: OptimizationProposalKind;
  kind: OptimizationProposalKind;
  titleRu: string;
  descriptionRu: string;
  applicable: boolean;
  preconditionsRu: string[];
  warningsRu: string[];
  movedSteps: MovedStepRecord[];
  before: OptimizationSnapshotSummary;
  after: OptimizationSnapshotSummary;
  delta: OptimizationDeltaSummary;
  proposedSheet: ProcessSheet;
}

export interface DocumentMigrationResult {
  document: ProjectDocument;
  migrated: boolean;
  warnings: ValidationDiagnostic[];
}

const DEFAULT_FINANCE_PERIOD_FIELDS: Pick<
  FinancialConfig,
  | 'costPeriod'
  | 'shiftCountPerPeriod'
  | 'workingDaysPerPeriod'
  | 'depreciationPeriodShifts'
  | 'depreciationMode'
  | 'costAccountingMode'
  | 'deriveCountsFromGraph'
  | 'fixedOverheadAllocationFactor'
> = {
  costPeriod: 'shift',
  shiftCountPerPeriod: 1,
  workingDaysPerPeriod: 1,
  depreciationPeriodShifts: 1,
  depreciationMode: 'per_period_allocated',
  costAccountingMode: 'normalized_period',
  deriveCountsFromGraph: true,
  fixedOverheadAllocationFactor: 1,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringRecordOfNumbers(value: unknown): value is Record<string, number> {
  if (!isPlainRecord(value)) {
    return false;
  }
  return Object.values(value).every((v) => typeof v === 'number' && Number.isFinite(v));
}

function cloneDocumentValue(value: unknown, ancestors = new Set<object>()): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'number'
  ) {
    // Preserve invalid numeric form values for validation; JSON serialization would erase them.
    return value;
  }

  if (typeof value !== 'object') {
    throw new Error('Некорректный формат значения документа проекта.');
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    throw new Error('Некорректный формат объекта документа проекта.');
  }
  if (ancestors.has(value)) {
    throw new Error('Документ проекта содержит циклическую ссылку.');
  }

  ancestors.add(value);
  const cloned = Array.isArray(value)
    ? value.map((item: unknown) => cloneDocumentValue(item, ancestors))
    : Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, cloneDocumentValue(item, ancestors)]),
      );
  ancestors.delete(value);
  return cloned;
}

function migrateLegacySheetToV2(
  rawSheet: unknown,
  sheetIndex: number,
  warnings: ValidationDiagnostic[],
): { sheet: ProcessSheet; migrated: boolean } {
  if (!isPlainRecord(rawSheet)) {
    throw new Error(`Лист с индексом ${sheetIndex} имеет некорректную структуру.`);
  }

  let migrated = false;
  const cloned = cloneDocumentValue(rawSheet) as Record<string, unknown>;
  const sheetId = typeof cloned['id'] === 'string' ? cloned['id'] : `sheet_${sheetIndex + 1}`;

  if (cloned['schemaVersion'] !== 2) {
    cloned['schemaVersion'] = 2;
    migrated = true;
  }

  if (cloned['viewLevel'] !== 'stations' && cloned['viewLevel'] !== 'steps') {
    cloned['viewLevel'] = 'stations';
    migrated = true;
  }

  const rawShiftConfig = isPlainRecord(cloned['shiftConfig']) ? cloned['shiftConfig'] : {};
  const shiftConfig: Record<string, unknown> = { ...rawShiftConfig };

  // Перенос корневого sheet.initialWipByEdge в sheet.shiftConfig.initialWipByEdge по §2.1
  if ('initialWipByEdge' in cloned) {
    const legacyWip = cloned['initialWipByEdge'];
    if (shiftConfig['initialWipByEdge'] === undefined && isStringRecordOfNumbers(legacyWip)) {
      shiftConfig['initialWipByEdge'] = legacyWip;
    }
    delete cloned['initialWipByEdge'];
    migrated = true;
  }
  cloned['shiftConfig'] = shiftConfig;

  const rawFinance = isPlainRecord(cloned['finance']) ? cloned['finance'] : {};
  const finance: Record<string, unknown> = { ...rawFinance };
  let financeDefaultApplied = false;

  const shiftCountRaw = finance['shiftCountPerPeriod'];
  const effectiveShiftCount =
    typeof shiftCountRaw === 'number' && Number.isFinite(shiftCountRaw) && shiftCountRaw >= 1
      ? Math.trunc(shiftCountRaw)
      : DEFAULT_FINANCE_PERIOD_FIELDS.shiftCountPerPeriod;

  const periodDefaults: Record<string, unknown> = {
    costPeriod: DEFAULT_FINANCE_PERIOD_FIELDS.costPeriod,
    shiftCountPerPeriod: effectiveShiftCount,
    workingDaysPerPeriod: DEFAULT_FINANCE_PERIOD_FIELDS.workingDaysPerPeriod,
    depreciationPeriodShifts: DEFAULT_FINANCE_PERIOD_FIELDS.depreciationPeriodShifts,
    depreciationMode: DEFAULT_FINANCE_PERIOD_FIELDS.depreciationMode,
    costAccountingMode: DEFAULT_FINANCE_PERIOD_FIELDS.costAccountingMode,
    deriveCountsFromGraph: DEFAULT_FINANCE_PERIOD_FIELDS.deriveCountsFromGraph,
    fixedOverheadAllocationFactor: 1 / effectiveShiftCount,
  };

  for (const [key, fallback] of Object.entries(periodDefaults)) {
    if (finance[key] === undefined || finance[key] === null) {
      finance[key] = fallback;
      financeDefaultApplied = true;
    }
  }

  if (financeDefaultApplied) {
    migrated = true;
    warnings.push({
      code: 'PROVISIONAL_FINANCE_DEFAULTS_APPLIED',
      severity: 'warning',
      messageRu:
        'Для листа применены предварительные значения по умолчанию для периода и амортизации финансов (PROVISIONAL).',
      entityIds: [sheetId],
      fieldPath: `sheets[${sheetIndex}].finance`,
    });
  }

  cloned['finance'] = finance;
  if (!Array.isArray(cloned['groups'])) cloned['groups'] = [];
  if (!Array.isArray(cloned['nodes'])) cloned['nodes'] = [];
  if (!Array.isArray(cloned['edges'])) cloned['edges'] = [];
  if (!Array.isArray(cloned['stickies'])) cloned['stickies'] = [];
  if (!Array.isArray(cloned['manualMarks'])) cloned['manualMarks'] = [];
  if (!Array.isArray(cloned['nzpItems'])) cloned['nzpItems'] = [];
  if (typeof cloned['testDivZeroMode'] !== 'boolean') cloned['testDivZeroMode'] = false;

  return {
    sheet: cloned as unknown as ProcessSheet,
    migrated,
  };
}

/**
 * Мигрирует editable JSON: legacy/v1 -> v2 -> v3; v2 -> v3 меняет только метки.
 * Сохранённые snapshots прогонов через эту функцию не проходят.
 * Не использует `Date.now()` или `Math.random()`.
 */
export function migrateProjectDocument(raw: unknown): DocumentMigrationResult {
  assertSupportedDocumentVersions(raw);
  if (!isPlainRecord(raw)) {
    throw new Error('Некорректный формат документа проекта: ожидался JSON-объект.');
  }

  const warnings: ValidationDiagnostic[] = [];
  const cloned = cloneDocumentValue(raw) as Record<string, unknown>;
  let migrated = false;

  const projectLosses = Array.isArray(cloned['losses']) ? cloned['losses'] : [];
  for (let i = 0; i < projectLosses.length; i++) {
    if (!isValidLossRootSource(projectLosses[i])) {
      throw new Error(`Карточка потерь losses[${i}] содержит некорректный источник коренной причины.`);
    }
  }

  if (cloned['schemaVersion'] === 2 || cloned['schemaVersion'] === CURRENT_SCHEMA_VERSION) {
    // Known current envelopes retain every draft value and optional field as-is.
    // In particular, neither v2 nor v3 inherits the legacy finance defaults.
    migrated = cloned['schemaVersion'] !== CURRENT_SCHEMA_VERSION;
    if (migrated) {
      cloned['schemaVersion'] = CURRENT_SCHEMA_VERSION;
      for (const sheet of cloned['sheets'] as Record<string, unknown>[]) sheet['schemaVersion'] = CURRENT_SCHEMA_VERSION;
    }
    return { document: cloned as unknown as ProjectDocument, migrated, warnings };
  }

  if (cloned['schemaVersion'] !== CURRENT_SCHEMA_VERSION) {
    cloned['schemaVersion'] = CURRENT_SCHEMA_VERSION;
    migrated = true;
  }

  if (typeof cloned['templateCode'] !== 'string' || cloned['templateCode'].length === 0) {
    cloned['templateCode'] = 'custom';
    migrated = true;
  }

  if (cloned['compareBaselineSheetId'] === undefined) {
    cloned['compareBaselineSheetId'] = null;
  }

  if (projectLosses !== cloned['losses']) cloned['losses'] = projectLosses;

  if (typeof cloned['version'] !== 'number' || !Number.isFinite(cloned['version'])) {
    cloned['version'] = 1;
    migrated = true;
  }

  if (typeof cloned['updatedAt'] !== 'string' || cloned['updatedAt'].length === 0) {
    cloned['updatedAt'] = '1970-01-01T00:00:00.000Z';
  }

  const rawSheets = Array.isArray(cloned['sheets']) ? cloned['sheets'] : [];
  const migratedSheets: ProcessSheet[] = [];
  for (let i = 0; i < rawSheets.length; i++) {
    const res = migrateLegacySheetToV2(rawSheets[i], i, warnings);
    res.sheet.schemaVersion = CURRENT_SCHEMA_VERSION;
    migratedSheets.push(res.sheet);
    if (res.migrated) {
      migrated = true;
    }
  }
  cloned['sheets'] = migratedSheets;

  if (
    typeof cloned['activeSheetId'] !== 'string' ||
    (migratedSheets.length > 0 && !migratedSheets.some((s) => s.id === cloned['activeSheetId']))
  ) {
    cloned['activeSheetId'] = migratedSheets[0]?.id ?? '';
  }

  return {
    document: cloned as unknown as ProjectDocument,
    migrated,
    warnings,
  };
}
