# Контракт доменной модели и расчётного ядра (`domain-and-engine.md`)

- **Версия контракта:** входной `schemaVersion = 2`; baseline `engineVersion = "2.0.0-provisional"`, принятая целевая версия Q0 — **`"2.1.0-provisional"`** ([ADR-0005](../decisions/ADR-0005-des-buffer-history.md)). До реализации Q0 код может оставаться на baseline; принятие не означает готовность реализации.
- **Статус:** Заморожено на Волне 0; 29.11.2026 root принял только additive Q0 output contract (§4.6). Числовые/финансовые допущения остаются `PROVISIONAL`; H/M/schema v3 не приняты этим дополнением.
- **Целевые файлы реализации (Волна 1):**
  - `frontend/src/types/domain.ts`
  - `frontend/src/engine/*` (`index.ts`, `validator.ts`, `criticalPath.ts`, `simulator.ts`, `metrics.ts`, `nzpAndFinance.ts`, `optimizer.ts`, `hash.ts`)

---

## 1. Границы чистого ядра и инварианты (§0, §0.2, §4)

1. `frontend/src/types/domain.ts` и `frontend/src/engine/*` не имеют права импортировать `react`, `react-dom`, `window`, `document`, `fetch`, `localStorage`, `indexedDB`.
2. Запрещены `Math.random()` и неконтролируемый `Date.now()` внутри расчётных функций. Временная метка `calculatedAt` передаётся снаружи (или добавляется обёрткой вне хешируемого результата) и **не участвует** в вычислениях и `inputHash`.
3. В движке **запрещены** любые ветвления по `sheet.id`, `sheet.name` или `project.templateCode` (критерий У1/C4).
4. Все времена внутри движка переводятся в канонические **секунды с дробной частью** (`number`); `null` всегда означает «не задано/не подтверждено», а не `0`.
5. Все денежные суммы внутри `nzpAndFinance.ts` накапливаются в **целых копейках** (`integer`) и округляются только при формировании итоговых рублёвых значений (`roundMoney`).

---

## 2. Канонические TypeScript-интерфейсы (`frontend/src/types/domain.ts`)

Объединяет §2.1, §2.3, §2.4, §2.5 и §4.1–§4.9 в единую непротиворечивую модель (`schemaVersion = 2`):

```ts
export const CURRENT_SCHEMA_VERSION = 2 as const;
export const CURRENT_ENGINE_VERSION = '2.1.0-provisional' as const; // Целевая версия принятого Q0; input schema не меняется

export type TimeUnit = 'сек' | 'мин' | null;

export type NodeKind =
  | 'warehouse'   // Склад (источник)
  | 'output'      // Клиент / Выпуск (сток)
  | 'workstation' // Рабочее место (самостоятельная операция)
  | 'machine'     // Станок / обработка
  | 'assembly'    // Сборка
  | 'otk'         // Контроль ОТК
  | 'operation'   // Общая операция
  | 'step'        // Атомарный шаг внутри WorkstationGroup
  | 'ref';        // Ссылка на другой лист (только навигация, в DAG не участвует по §2.4)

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

export type ExecutionMode =
  | 'serial'                // Последовательное выполнение одним ресурсом / очередью
  | 'parallel_independent'  // Несколько операторов выполняют разные изделия параллельно (время операции на 1 ед. НЕ делится на staff)
  | 'parallel_split';       // Несколько операторов совместно ускоряют 1 изделие (требует подтверждённого elapsedCycleSec)

export type CycleTimeSource =
  | 'steps_sum'                // Сумма последовательных шагов группы / timeValue узла
  | 'measured_elapsed'         // Явно подтверждённый замер времени цикла (например, целевой РМ8 = 85.5 с)
  | 'parallel_split_confirmed';// Подтверждённое совместное разделение работы над 1 изделием

export interface WorkstationGroup {
  id: string;
  code: string;                  // напр. 'РМ 1' или 'Стол 6'
  title: string;
  kind: 'workstation' | 'assembly' | 'otk' | 'zone';
  x: number;
  y: number;
  w: number;
  h: number;
  staff: number;                 // Целое >= 1 для активного рабочего места; НЕ делит timeValue!
  executionMode?: ExecutionMode; // По умолчанию 'serial' при staff===1, 'parallel_independent' при staff>1 без elapsedCycleSec
  /**
   * Явный подтверждённый цикл выпуска (сек) при совместной работе или замере (например, 85.5 для целевого РМ8).
   * Если задано (number > 0), используется как длительность цикла группы без формулы time/staff.
   * Если null/undefined — вычисляется из дочерних шагов (при условии serial) без деления на staff.
   */
  elapsedCycleSec?: number | null;
  cycleTimeSource?: CycleTimeSource;
  /** Явные идентификаторы ресурсов/операторов (опционально для учёта совмещения по §2.3) */
  assignedStaffIds?: string[];
  tableCostRub: number;          // Стоимость стола, ₽ (>= 0)
  equipmentCostRub: number;      // Стоимость оборудования на столе, ₽ (>= 0)
  areaSqm: number;               // Площадь стола, м² (>= 0)
  locked: boolean;               // Запрет изменения при оптимизации
  collapsed?: boolean;           // UI-флаг: свёрнут (вид столов) или развёрнут (вид шагов)
}

export interface ProcessNode {
  id: string;
  kind: NodeKind;
  title: string;
  x: number;
  y: number;
  // Раздельное хранение времени и единицы (ФТ-5.1.1)!
  timeValue: number | null;      // null если время не задано/не требуется (напр. warehouse/output/ref)
  timeUnit: TimeUnit;            // 'сек' | 'мин' | null
  staff: number;                 // Целое >= 0 (0 допустимо для warehouse/output/ref, >= 1 для активной операции)
  executionMode?: ExecutionMode;
  elapsedCycleSec?: number | null; // Явное подтверждённое время цикла (без деления на staff)
  cycleTimeSource?: CycleTimeSource;
  assignedStaffIds?: string[];
  overheadRub: number;           // Дополнительные накладные узла за период, ₽ (>= 0)
  locked: boolean;
  // Для kind === 'step':
  stationGroupId?: string;       // Ссылка на WorkstationGroup.id
  stepNo?: number;               // Порядковый номер шага внутри группы (>= 1)
  dependsOnStepIds?: string[];   // Опциональные технологические зависимости внутри группы (если нелинейно)
  qualityCriterion?: string;
  tooling?: string;
  requiredSkill?: string;        // Ограничение квалификации для оптимизатора (§4.9)
  // Для kind === 'warehouse' | 'output':
  stockQty?: number;             // >= 0
  capacityQty?: number;          // >= 0
  unitPriceRub?: number;         // >= 0
  targetRatePerShift?: number;   // >= 0
  storageRule?: string;
  // Для kind === 'ref':
  refSheetId?: string;
}

export interface ProcessEdge {
  id: string;
  from: string;                  // ID сущности верхнего уровня (WorkstationGroup.id или standalone ProcessNode.id)
  to: string;                    // ID сущности верхнего уровня
  method: TransportMethod;
  timeValue: number | null;      // Раздельно от timeUnit! null -> ошибка/неполные данные
  timeUnit: TimeUnit;
  batchSize: number;             // Целое >= 1
  bufferCapacity?: number | null;// Ёмкость буфера/очереди на ребре в шт; null = не ограничена
  costRub: number;               // Прямая стоимость перевозки за передачу/единицу, ₽ (>= 0)
}

export interface StickyNote {
  id: string;
  x: number;
  y: number;
  text: string;
}

export type PlanProfile = 'linear' | 'custom';

export interface ShiftConfig {
  shiftLabel: string;
  durationMin: number;           // > 0 (напр. 20 для ФП, 480 для Мебельного завода)
  taktSec: number;               // > 0 (напр. 120 для ФП, 600 для Мебельного завода)
  targetOutput: number;          // >= 0 (целевой выпуск годных, напр. 10)
  vppLimitMin: number;           // > 0 (лимит ВПП, напр. 10)
  timeUnitConfirmed: boolean;    // Гейт ФТ-5.1.1: без true сравнение с тактом заблокировано!
  qualityYieldPct: number;       // 0..100 (доля годных с 1 предъявления)
  reworkUnits: number;           // >= 0 (ручной ввод / факт доработок)
  defectUnits: number;           // >= 0 (ручной ввод / факт брака)
  initialPipelineWip: boolean;   // Legacy-флаг совместимости; без initialWipByEdge НЕ синтезирует WIP!
  /**
   * Каноническое место хранения стартового НЗП по ID ребра (`edgeId -> qty >= 0`).
   * Объединяет дублирование §2.1 и §2.3 (внутри ProcessSheet хранится только здесь).
   */
  initialWipByEdge?: Record<string, number>;
  singleSharedLogist: boolean;   // 1 общий ресурс логиста на смене для перевозок 'Тележка'
  simulationSeed?: number;       // Зарезервировано; случайность в ядре запрещена
  marksMode: 'auto' | 'manual';
  controlMarkMinutes?: number[]; // Явный список минут контрольных отметок (по умолчанию [2,4,...,20])
  planProfile?: PlanProfile;     // По умолчанию 'linear' (PROVISIONAL §11.6)
  customPlanByMinute?: Record<number, number>;
  defectSequence?: boolean[];    // Опциональная точная последовательность брака (приоритет над qualityYieldPct)
  reworkSequence?: boolean[];    // Опциональная точная последовательность доработок
}

export interface ShiftMark {
  minute: number;                // > 0, уникально и отсортировано по возрастанию
  plan: number;                  // >= 0
  fact: number;                  // >= 0, не убывает по времени
  reason: string;
}

export interface ComputedShiftMark extends ShiftMark {
  deviation: number;             // fact - plan
}

export interface NzpItem {
  id: string;
  name: string;
  priceRub: number;              // >= 0
  qtyStart: number;              // >= 0
  qtyEnd: number;                // >= 0
  isFastener: boolean;           // true -> исключено из итогов НЗП и себестоимости!
}

export interface SafetyViolationItem {
  id: string;
  title: string;
  count: number;                 // Целое >= 0
}

export interface SafetyBlock {
  accidentsCount: number;        // Целое >= 0
  nearMissCount: number;         // Целое >= 0
  violations: SafetyViolationItem[];
}

export interface PersonnelSatisfaction {
  workScore: number;             // 0..10
  teamScore: number;             // 0..10
  leaderScore: number;           // 0..10
  idleLimitPct: number;          // 0..100 (по умолчанию 10)
}

export type CostPeriod = 'shift' | 'month' | 'year';

export type DepreciationMode =
  | 'per_period_allocated'          // Стоимость оборудования / depreciationPeriodShifts
  | 'full_capex_shift_provisional'  // 100% стоимости столов и инструмента в смену (как на стенде §3.4)
  | 'excluded_from_unit_cost';      // Инвестиции показаны отдельной строкой, не входят в себестоимость

export type CostAccountingMode =
  | 'normalized_period'             // По умолчанию (§4.7): без двойного счёта НЗП, нормализованный период
  | 'rck_stand_provisional';        // Справочный режим сверки с §3.4 (добавляет endingWipRub и full capex с предупреждением)

export interface FinancialConfig {
  // Ставки базовой модели (§2.1 / §3.4):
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

  // Обязательные поля периода и амортизации (§4.7):
  costPeriod: CostPeriod;                   // Период, к которому относятся ставки ФОТ/аренды/ОХР (provisional: 'shift')
  shiftCountPerPeriod: number;              // Кол-во смен в выбранном периоде (целое >= 1; для 'shift' = 1)
  workingDaysPerPeriod: number;             // Рабочих дней в периоде (целое >= 1)
  depreciationPeriodShifts: number;         // Срок списания оборудования в сменах (>= 1)
  depreciationMode: DepreciationMode;       // Правило учёта столов/оборудования
  costAccountingMode: CostAccountingMode;   // По умолчанию 'normalized_period'
  deriveCountsFromGraph: boolean;           // Автопривязка числа столов, операторов, логиста от графа (§3.4)
  fixedOverheadAllocationFactor: number;    // Доля постоянных затрат, относимая на смену (0..1, по умолчанию 1 / shiftCountPerPeriod)
}

export interface LossCase8D {
  id: string;                    // UUID
  sheetId: string;               // sheet_key листа
  nodeOrEdgeId: string;
  nodeTitle: string;
  mudaType: MudaType;
  observation: string;
  whys: string[];                // 0..5 строк; прямой корень 6M не требует why
  rootWhyIndex: number;          // Для 5 почему: -1 или индекс 0..whys.length-1
  rootIshikawaBranch?: 'Люди' | 'Оборудование' | 'Материалы' | 'Методы' | 'Среда' | 'Измерения' | null;
                                  // Прямой корень 6M; при выборе rootWhyIndex = -1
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
  version?: number;              // Серверная версия карточки для независимого OCC
  updatedAt?: string;            // ISO UTC
}

export interface ProcessSheet {
  id: string;                    // Соответствует sheet_key в БД (напр. 'shift_1', 'shift_2_3', 'furniture')
  name: string;
  schemaVersion: number;         // CURRENT_SCHEMA_VERSION = 2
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
}

export type SyncState = 'synced' | 'pending' | 'conflict' | 'offline';

export interface SyncMetadata {
  localRevision: number;         // Монотонно растущая ревизия устройства (>= 0)
  serverVersion: number | null;  // Последняя подтверждённая версия с сервера (null для гостя/нового локального)
  syncState: SyncState;
  lastSyncedAt: string | null;   // ISO UTC
  conflictServerVersion?: number | null;
  conflictServerUpdatedAt?: string | null;
}

export interface ProjectDocument {
  id: string;                    // UUID
  teamId: string;                // UUID команды (или 'guest' в гостевом режиме)
  name: string;
  templateCode: string;          // 'factory_processes' | 'furniture_plant' | 'custom'
  schemaVersion: number;         // CURRENT_SCHEMA_VERSION = 2
  activeSheetId: string;
  compareBaselineSheetId: string | null;
  sheets: ProcessSheet[];
  losses: LossCase8D[];
  version: number;               // Серверная версия проекта для OCC (HTTP 409)
  updatedAt: string;             // ISO UTC
  syncMetadata?: SyncMetadata;   // Локальные метаданные синхронизации (не уходят как доменное поле расчёта)
}
```

### 2.1 Примечания по миграции v1 -> v2 (`schemaVersion`)

1. При импорте JSON или чтении старого документа (`schemaVersion` отсутствует или `1`):
   - `ProcessSheet.schemaVersion` устанавливается в `2`;
   - если у старого листа присутствовало корневое поле `sheet.initialWipByEdge`, оно переносится в `sheet.shiftConfig.initialWipByEdge` (если последнее не задано), а дубликат на верхнем уровне удаляется;
   - недостающие поля `FinancialConfig` заполняются явными дефолтами с предупреждением `PROVISIONAL_FINANCE_DEFAULTS_APPLIED`.

### 2.2 Источник коренной причины 8D (дополнение 2026-11-28)

**Контракт принят; реализация проходит отдельную приёмку** по
[плану](../plans/2026-11-28-ishikawa-root-source.md). Дополнение выполняет
[UX-поток 8D](../design/ux-flows-and-ia.md): D4 наследует выбранный why или
фактор 6M без повторного ввода. `schemaVersion = 2` сохраняется.

`rootIshikawaBranch` — необязательное поле для выбора одного из шести ключей
`ishikawa6M`. Отсутствие поля и `null` означают, что корень 6M не выбран;
старые документы остаются допустимыми. `rootWhyIndex` по-прежнему равен -1
либо целому индексу 0..`whys.length - 1`, не больше 4. Пустой draft допускает
`whys=[]`, индекс -1 и отсутствие выбранной ветки.

У выбранного why ветка отсутствует/`null`, а выбранная строка непуста. У корня
6M `rootWhyIndex = -1`, а выбранная ветка непуста после `trim`. Одновременный
выбор обоих источников и пустая выбранная ветка недопустимы. Непустоту why для
применения и отображения D4 проверяет общий resolver; legacy draft с пустой
строкой не переписывается.

Выбор/правка 6M не меняет `whys`: все пять независимых причин сохраняются
побитно. Действительное изменение выбранного текста снимает выбор этого
источника; правка другого текста и переключение инструмента его не снимают.
D4 и проверка возможности применения используют единый resolver выбранного
источника; текст корня не дублируется в новом поле или `whys`.

Старые строки `whys` с префиксом `Исикава (...)` остаются обычным текстом:
импорт/чтение не определяют происхождение по префиксу, не удаляют и не
переписывают строки. Пользователь может явно выбрать 6M заново без изменения
старых why. Транспорт и совместимость старых клиентов описаны в
[API-контракте, §6](api-and-db.md#6-источник-коренной-причины-6m-дополнение-2026-11-28).

---

## 3. Диагностика и результаты расчётного ядра (`SheetAnalysisResult`)

```ts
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
  | 'LEGACY_RCK_WIP_DOUBLE_COUNT_RISK'
  | 'PROVISIONAL_PLAN_PROFILE'
  | 'PROVISIONAL_QUALITY_APPROXIMATION'
  | 'BOTTLENECK_ESTIMATE_ONLY'
  | 'BUFFER_HISTORY_LIMIT_EXCEEDED' // Q0: warning, история недоступна; агрегаты DES продолжают рассчитываться
  | 'CROSS_VERSION_COMPARISON';

export interface ValidationDiagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  messageRu: string;             // Строго на русском языке!
  entityIds: string[];           // ID затронутых узлов/групп/рёбер для spotlight на холсте
  fieldPath: string;             // Путь до поля (напр. 'edges[2].timeValue' или 'shiftConfig.timeUnitConfirmed')
}

export interface CalculationMetadata {
  engineVersion: string;
  schemaVersion: number;
  inputHash: string;             // SHA-256 hex (64 символа) канонического расчётного входа
  calculatedAt: string;          // ISO UTC
  isProvisional: boolean;        // true, если активны неподтверждённые допущения/предупреждения
}

export interface NormalizedStation {
  id: string;                    // ID WorkstationGroup или standalone ProcessNode
  kind: NodeKind | 'zone';
  title: string;
  code: string;
  isGroup: boolean;
  isOtk: boolean;
  locked: boolean;
  staff: number;
  executionMode: ExecutionMode;
  durationSec: number | null;    // Сумма шагов или нормализованный timeValue без деления на staff
  elapsedCycleSec: number | null;// Явное время цикла (равно durationSec или переопределено явным elapsedCycleSec)
  cycleTimeSource: CycleTimeSource;
  stepIds: string[];             // В порядке выполнения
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
  requiresSharedLogist: boolean; // true для 'Тележка' при singleSharedLogist === true
  costRub: number;
}

export interface NormalizedGraph {
  stations: NormalizedStation[];
  edges: NormalizedEdge[];
  sourceIds: string[];           // kind === 'warehouse' или входные узлы
  outputIds: string[];           // kind === 'output'
  excludedRefNodeIds: string[];  // kind === 'ref' (исключены из DAG по §2.4)
  topologicalOrder: string[];    // Пусто, если обнаружен цикл
}

export interface StationMetrics {
  stationId: string;
  title: string;
  code: string;
  durationSec: number | null;
  elapsedCycleSec: number | null;
  staff: number;
  /** Загрузка к такту (%), null если timeUnitConfirmed === false или время не задано */
  loadPct: number | null;
  isOverTakt: boolean | null;
  /** Ресурсная загрузка из симулятора (busyTime / availableTime * 100) */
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
  | 'UNCONFIRMED_UNITS'          // Гейт ФТ-5.1.1: timeUnitConfirmed === false
  | 'WITHIN_TAKT'                // Все активные станции <= 100%
  | 'OVER_TAKT'                  // Хотя бы одна станция > 100%
  | 'NOT_APPLICABLE';            // Граф невалиден или времена не заданы

/** Q0: точное состояние одного расчётного ребра, не стоимость/суммарный НЗП. */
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
  /** Optional только для чтения исторических run; новый успешный DES задаёт поле. */
  edgeBufferHistory?: EdgeBufferHistory;
  completed: boolean;
  horizonSec: number;
  rawOutput: number;             // Всего дошедших до выхода (до/без вычета внешнего брака)
  goodOutput: number;            // Годные изделия
  defectUnits: number;
  reworkUnits: number;
  firstRawOutputLeadTimeSec: number | null;
  firstGoodOutputLeadTimeSec: number | null;
  meanGoodLeadTimeSec: number | null;
  medianGoodLeadTimeSec: number | null;
  simulatedVppSec: number | null;// null, если за смену не вышло ни одного годного изделия
  logistBusyTimeSec: number;
  logistUtilizationPct: number | null;
  vaTimeSec: number;             // Чистое время обработки (Value-Added)
  nvaTimeSec: number;            // Ожидание + транспорт + очереди (Non-Value-Added)
}

export interface NzpResult {
  totalQtyWithoutFasteners: number;
  totalRubWithoutFasteners: number;
  deltaQtyWithoutFasteners: number;
  fastenersQty: number;          // Отображается отдельно с бейджем «Метизы · не входит»
  items: Array<NzpItem & {
    rowTotalRub: number;
    sharePct: number;            // 0 для метизов
    includedInTotal: boolean;
  }>;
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
  endingWipReferenceRub: number; // Показывается отдельно; входит в итог только в legacy-режиме при явном выборе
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
  unitCostRub: number | null;    // Строго null при goodOutput <= 0 (div/0!)
  divisionByZero: boolean;
  costScopeLabelRu: string;      // напр. 'Предварительная сменная оценка (PROVISIONAL)'
}

export interface PersonnelMetrics {
  totalOperatorsCount: number;
  totalAvailablePersonSec: number;
  totalBusyPersonSec: number;
  /** Процент простоев персонала по человеко-времени (§4.5) */
  personnelIdlePct: number | null;
  /** Процент простоя рабочих мест по календарному времени столов */
  stationIdlePct: number | null;
  idleLimitPct: number;
  exceedsIdleLimit: boolean;
  workScore: number;
  teamScore: number;
  leaderScore: number;
}

export interface BzpSummary {
  safetyOk: boolean;             // accidents===0 && nearMiss===0 && sum(violations)===0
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
  /** Итоговый фактический выпуск листа (учитывает marksMode === 'manual' и testDivZeroMode) */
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
```

---

## 4. Спецификация алгоритмов модулей ядра (`frontend/src/engine/*`)

### 4.1 `validator.ts` — Валидация и двухуровневый граф (§2.4, §4.3)
- **Уникальность ID:** все ID в `groups ∪ nodes ∪ edges` уникальны (`DUPLICATE_ENTITY_ID`, severity `'error'`).
- **Двухуровневая модель (`groups` + `nodes` + `edges`):**
  - Узлы `kind === 'step'` обязаны ссылаться на существующий `stationGroupId` в `groups` (`ORPHAN_STEP_GROUP`, `'error'`) и иметь уникальный `stepNo >= 1` в пределах группы (`DUPLICATE_STEP_NO`, `'error'`).
  - Рёбра `ProcessEdge` связывают верхнеуровневые сущности: `WorkstationGroup.id` (если стол представлен группой) либо standalone `ProcessNode.id` (`warehouse`, `output`, `workstation`, `machine`, `assembly`, `otk`, `operation`). Ссылка на несуществующий ID или на `step` напрямую из внешнего ребра запрещена (`DANGLING_EDGE_REF`, `'error'`).
  - Самопетли (`from === to`) запрещены (`SELF_LOOP_EDGE`, `'error'`).
  - Узлы `kind === 'ref'` исключаются из расчётного DAG с предупреждением `REF_NODE_EXCLUDED_FROM_DAG` (`'info'`/`'warning'`). Если на `ref` ведут рёбра, они также исключаются из расчётного потока либо диагностируются, не вызывая падения ядра.
- **Проверка DAG и связности:**
  - Поиск циклов (алгоритм Кана / 3-цветный DFS) на верхнеуровневом графе (и внутри `dependsOnStepIds`, если заданы). Цикл -> `CYCLE_DETECTED` (`'error'`).
  - Наличие хотя бы одного источника (`kind === 'warehouse'` или явно выделенного старта) и выхода (`kind === 'output'`) -> `MISSING_SOURCE_NODE`, `MISSING_OUTPUT_NODE` (`'error'`).
  - Достижимость: каждый производственный узел/группа достижим от источника (`UNREACHABLE_FROM_SOURCE`) и имеет путь к выходу (`NO_PATH_TO_OUTPUT`) (`'error'`).
  - Стикеры (`stickies`) в валидации графа не участвуют.
- **Корректность значений:**
  - `batchSize` — целое `>= 1`; `staff` активной станции `>= 1`; `timeValue >= 0` (`null` -> `MISSING_TIME_VALUE`, `'error'`), при заданном `timeValue !== null` обязателен `timeUnit !== null` (`MISSING_TIME_UNIT`, `'error'`); отсутствие отрицательных чисел во всех количественных и денежных полях.
- **Ручные отметки (`marksMode === 'manual'`):**
  - Проверяются уникальность и строгий рост `minute`, неотрицательность и неубывание `fact` (`NON_MONOTONIC_MANUAL_MARKS`, `'error'`).
  - Если среди `manualMarks` отсутствует отметка, равная `shiftConfig.durationMin`, результат `outputStatus = 'INCOMPLETE_MANUAL_DATA'`, а `effectiveValidOutput = null` (`INCOMPLETE_MANUAL_DATA`, `'warning'`).

### 4.2 `criticalPath.ts` — Нижняя оценка критического пути (§4.4)
- Выполняется только если граф валиден и ацикличен.
- Для каждой станции берётся `stationDurationSec`:
  - при наличии явного `elapsedCycleSec > 0` используется `elapsedCycleSec` (с диагностикой `PROVISIONAL_ELAPSED_CYCLE_TIME`, если `cycleTimeSource === 'measured_elapsed'`);
  - иначе для `WorkstationGroup` с последовательными шагами: `sum(step.durationSec)`;
  - иначе `node.durationSec`.
  - **Запрещено** делить длительность на `staff`.
- Для ребра `e = (u -> v)`:
  - `batchWaitSec(e) = (e.batchSize - 1) * stationCycleSec(u)` (при допущении блокирующей пакетной передачи);
  - `edgeLowerBoundSec(e) = batchWaitSec(e) + transportTimeSec(e)`.
- Топологическое DP по DAG даёт `criticalPathLowerBoundSec` и `criticalPathStationIds`.

### 4.3 `simulator.ts` — Дискретно-событийная симуляция (§4.5)
- **Детерминированная Min-Heap очередь событий:** ключ сравнения `(timeSec ASC, eventSequence ASC, entityId ASC)`.
- **Начальный НЗП:**
  - Используются только количества из `shiftConfig.initialWipByEdge`.
  - Если `initialPipelineWip === true`, но `initialWipByEdge` пуст или не задан, стартовый WIP не синтезируется и добавляется диагностика `INITIAL_WIP_QUANTITIES_REQUIRED`.
- **Параллелизм и ресурсы:**
  - На каждой станции создаётся пул из `staff` операторов/слотов.
  - В режиме `parallel_independent` каждый свободный оператор обрабатывает своё изделие полную длительность `durationSec` (не делённую на `staff`).
  - В режиме `parallel_split` с явным `elapsedCycleSec` все участвующие операторы занимаются на время `elapsedCycleSec`.
  - При `singleSharedLogist === true` все рёбра со способом `'Тележка'` конкурируют за общий пул из `finance.logistCount` (или `1`) логистов.
  - При `bufferCapacity !== null` станция блокируется, если выходной буфер заполнен (downstream blocking).
- **Качество и выпуск:**
  - Если задана `defectSequence` / `reworkSequence`, они используются детерминированно по индексу изделия.
  - Иначе применяется детерминированный накопительный аккумулятор по `qualityYieldPct` (с предупреждением `PROVISIONAL_QUALITY_APPROXIMATION`).
- **Простои:**
  - `personnelIdlePct = 100 * (1 - sum(busyPersonSec) / sum(availablePersonSec))`, где знаменатель — реальная сумма доступного человеко-времени всех назначенных операторов (`staff` активных станций + `logistCount` + отдельный `otkCount`, если не совмещён в группе).
  - `stationIdlePct` считается отдельно по календарному времени занятости самих рабочих мест.
- **Сборка и слияние (Assembly / Merge):**
  - Станция с несколькими входящими рёбрами (напр. `РМ 4` от `РМ 2` и `РМ 3`; `РМ 7` от `РМ 4, 5, 6`) стартует обработку очередной единицы только при наличии как минимум по 1 комплекту из **каждого** входящего ребра.

### 4.4 `nzpAndFinance.ts` — НЗП и финансовое ядро (§4.7)
- **Исключение метизов:** элементы с `isFastener === true` не участвуют в `totalQtyWithoutFasteners`, `totalRubWithoutFasteners`, `deltaQtyWithoutFasteners` и `sharePct`.
- **Выбор `effectiveValidOutput`:**
  - При `testDivZeroMode === true` принудительно `effectiveValidOutput = 0`.
  - При `marksMode === 'manual'`: из отметки с `minute === durationMin` (или `null`, если `INCOMPLETE_MANUAL_DATA`).
  - При `marksMode === 'auto'`: `simulation.goodOutput`.
- **Денежная арифметика в копейках:**
  - Все расценки переводятся в целые копейки `toKopecks(rub)`.
  - При `costAccountingMode === 'normalized_period'` (по умолчанию): `endingWipRub` **не** добавляется в `totalPeriodCostRub`, а постоянные затраты и оборудование масштабируются через `fixedOverheadAllocationFactor` и `depreciationPeriodShifts`.
  - При `effectiveValidOutput === 0` (или `null`): `unitCostRub = null`, `divisionByZero = (effectiveValidOutput === 0)`. Никогда не возвращает `NaN`, `Infinity` или `0`.

### 4.5 `metrics.ts` и `optimizer.ts` (§4.8, §4.9)
- **Ямазуми и гейт секунд (`metrics.ts`):**
  - Если `shiftConfig.timeUnitConfirmed === false`, `taktStatus = 'UNCONFIRMED_UNITS'`, `StationMetrics[i].loadPct = null`, `isOverTakt = null`.
  - Узкое место при неподтверждённых единицах или неполной ресурсной модели маркируется `confidence = 'PROVISIONAL_ESTIMATE'`.
- **Оптимизатор (`optimizer.ts`):**
  - Работает над глубокой копией листа, никогда не мутирует входной `ProcessSheet`.
  - Формирует `OptimizationProposal`:
    - `pei_batch_1`: перевод `batchSize -> 1` (с указанием явных предусловий и предупреждением, если `method/timeValue` заданы как предположение);
    - `rebalance_bottleneck`: перенос дочерних `step` узлов с перегруженной незаблокированной (`!locked`) станции на соседние незаблокированные станции с сохранением топологического порядка шагов (нельзя переносить шаг через predecessor/successor или при нарушении `tooling`/`requiredSkill`/`otk`).
  - Возвращает `before`, `after`, `delta` и список перемещённых шагов `movedSteps`.

### 4.6 Q0 — публичная история буферов (принято 29.11.2026)

**Решение:** [ADR-0005](../decisions/ADR-0005-des-buffer-history.md). Изменяется только наблюдаемость текущей DES и сохранение её результата. Конечная подача в `t=0`, полные партии, fork/AND, ресурсы, начальный WIP, качество и входной schema v2 прежние. Неизвестные BOM/supply ФП или частота графика не являются блокерами Q0.

**Данные:** `EdgeBufferState` выше содержит safe integer >=0. `readyQty` — выпущено источником/станцией, ожидает отправки; `inTransitQty` — перевозит транспорт; `receivedQty` — доставлено, ожидает запуска downstream. Только расчётные edge IDs; initial/final полные и отсортированы по ID. `EdgeBufferChange` — абсолютный post-state одного изменённого ребра, не snapshot всех рёбер. Нет глобальной интерпретации суммы через fork/AND как количества изделий или денежного НЗП.

| Место мутации | Наблюдение | Локальный учёт |
|---|---|---|
| После размещения explicit WIP, перед первым `wake()` | `initial` | Обычный edge: received = effective initial WIP, остальные 0. WIP к output уже выпущен в `t=0`, его initial state нулевой. Исходный `initialWipByEdge` при этом не меняется. |
| `release()` после добавления в ready каждого исходящего ребра | cause `release` | ready +=1. У fork наблюдается каждое ребро по текущей модели, без изменения recipe. |
| Dispatch полной партии после установки inTransit | `transport_start` | ready -= batch, inTransit += batch, occupancy не меняется. |
| Обработка всей прибывшей партии | `transport_arrive` | inTransit -= batch; обычный получатель received += batch, output-получатель received=0 и raw output += batch. |
| Потребление каждого входа при запуске станции | `station_start` | received -=1 с каждого AND-входа. |
| Окончание обработки/заблокированный station slot | Нет edge change до release | Обработка и заблокированная единица не учитываются в edge occupancy заранее. |

`occupancy = readyQty + inTransitQty + receivedQty`. Для обычного edge: `occupancy(t) = initialOccupancy + releases - stationConsumes`; для output edge вычитаются прибывшие output units. Final occupancy в точности равна `SimulationRun.remainingByEdge[edgeId]`, capacity — прежняя. Невыпущенный складской материал и station slots не добавляются к рёбрам.

**Порядок:** отдельный `observationSequence` 0,1,… только для changes. Observer не использует `nextSequence()` и не меняет scheduler/trace/event cap/ресурсы. `timeSec` конечен в `[0,horizonSec]`. При одном timestamp сохраняется порядок реальных мутаций. Срез — после всех changes с `timeSec <= t`; никаких линейных интерполяций. В `t=0` учитываются также нулевые transport/process transitions, initial сам по себе — только технический срез до wake.

**Pure reader:** `frontend/src/engine/bufferHistory.ts`, экспорт через `engine/index.ts`:

```ts
edgeBuffersAt(history: EdgeBufferHistory, timeSec: number, horizonSec: number): EdgeBufferState[] | null
```

Reader сначала проверяет finite `horizonSec >=0` и finite `timeSec` в `[0,horizonSec]`, иначе `RangeError`; затем при status != available возвращает null. Available: применяет prefix changes к initial, возвращает **новый** полный отсортированный массив, не мутирует history. Caller проверяет optional поле исторического summary до вызова; отсутствие не заменяется empty array/нулевым final. Ряд не сохраняется в ProcessSheet, playback time не участвует в inputHash/undo.

**Лимит:** `MAX_BUFFER_HISTORY_CHANGES=200_000`. Попытка записать change 200 001 переводит history в `limit_exceeded` без initial/changes; prefix освобождается, DES продолжается и final остаётся точным. Добавляется один warning `BUFFER_HISTORY_LIMIT_EXCEEDED`, `fieldPath='simulation.edgeBufferHistory'`, `entityIds=[]`; русское сообщение: «История очередей не записана: превышен лимит 200 000 изменений. Итоговое состояние буферов доступно.» Старые числовые агрегаты/trace unchanged; новые history/metadata и warning не участвуют в сравнении numeric parity. Пространство наблюдателя O(E+M), без O(E×events) snapshots.

**Сохранение:** `runToDto` создаёт компактный summary: существующие поля сохраняются, `simulation.edgeBufferHistory` становится `{timelineVersion:1,source:'simulation',status:'not_recorded',final}`. Если у legacy analysis history отсутствует, поле не синтезируется и final не выдумывается; однако старый analysis нельзя отправлять как новый прогон без fresh analyze. Компактная проекция строится **до** deep clone, sheet/analysis не мутируются. Новое поле не должно проникать в project JSON/IndexedDB/outbox или draft run в полном виде. Backend DTO/SQL и общий guard `2_000_000` байт не меняются; сохранение больших самих входов может быть отклонено прежним guard, Q0 не повышает лимит.

**Версии:** новый engine `2.1.0-provisional`, вход schema `2`. `computeInputHash` уже включает CURRENT_ENGINE_VERSION: bump намеренно даёт новый hash при прежнем input projection; `hash.ts` изменять ради Q0 не нужно. Stored run 2.0 остаётся append-only со старым hash/engine/summary; historical GET не проходит current-run stale check и не переписывает metadata. `runToDto` перед сохранением проверяет analysis engineVersion=current, metadata schemaVersion=sheet.schemaVersion=CURRENT_SCHEMA_VERSION, иначе typed `RUN_ANALYSIS_STALE`; затем проверяет текущий hash и прежние gates. Новый `analyzeSheet(old.input_snapshot)` — отдельный прогноз новой версии, не восстановление старого результата. Разные engine/schema versions при сравнении явно обозначаются.

Backend `engine_version` — строка длиной 1…32 и summary — JSON dict; FE run decoder допускает разные строковые версии. Missing history → «История очередей не сохранена», без final; `not_recorded` → тот же unavailable playback, но известен сохранённый final; `limit_exceeded` → unavailable playback с причиной и точным final. Эти режимы не являются нулевой очередью и не изменяют stored snapshot при чтении.

**Проверки и handoff:** exact file ownership и команды — [ADR-0005 §4–5](../decisions/ADR-0005-des-buffer-history.md#4-implementer-handoff-и-порядок). Обязательны parity прежних агрегатов/trace, финальный local accounting, t=0/output WIP, coincident/zero transport, finite capacity/partial batch/AND/fork/shared logist, лимит 200 000/200 001, reader failures/no mutation, legacy missing/not_recorded, current-save version-stale и компактный DTO. UI обозначает все значения модельными; ручные marks/исходные нормы/производственная приёмка ФП этим контрактом не меняются.
