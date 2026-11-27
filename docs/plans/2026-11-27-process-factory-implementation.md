# Конструктор производства (Цифровой двойник Фабрики процессов) Implementation Plan

> **For agentic workers:** Antigravity execution: delegate tasks via `workforce-orchestrator` using `invoke_subagent` (parallel for independent tasks, sequential for dependent tasks; isolated Git worktrees `Workspace: "share"` when modifying parallel directories) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Построить автономный offline-first PWA-конструктор производственных процессов с чистым детерминированным TypeScript-ядром симуляции/финансов/оптимизации, синхронизацией через FastAPI + PostgreSQL 17 с изоляцией команд `team_id` и единым Docker Compose развёртыванием.

> **Уточнение scope от владельца продукта (27.11.2026):** Встроенные шаблоны процессов (`factoryTemplate.ts` — ФП 10 РМ/58 шагов, `furnitureTemplate.ts` — Мебельный завод) и их seed **отложены на следующий этап**. Сейчас реализуется чистый универсальный конструктор (пустые проекты/листы с нуля, палитра узлов, ручное/импортное создание графа, НЗП, финансов и 8D, `GET /api/templates` возвращает `{ "items": [] }`, а тесты ядра и E2E проверяются на компактных синтетических графах-фикстурах). Все параметры расчётного ядра и `PROVISIONAL`-дефолты из `ADR-0004` + `AUTH_MODE=demo` в `.env.example` подтверждены.

**Architecture:** Трёхуровневый модульный монолит за единым Nginx reverse-proxy: (1) изолированное чистое TS-ядро (`frontend/src/engine/*`) и React/PWA UI поверх IndexedDB outbox + optimistic concurrency (`409` без silent LWW); (2) FastAPI + SQLAlchemy 2.0 async + Alembic/seed под `pg_advisory_xact_lock`; (3) PostgreSQL 17. Вся математика исполняется на клиенте, а сервер хранит проекты, версии, неизменяемые снимки `shift_runs`, карточки `loss_cases` и аудит `acceptance_checks`.

**Tech Stack:** React `19.3.x`, TypeScript (`strict: true`, `~6.0` или `^7.0`), Vite `8.3.x`, `vite-plugin-pwa` `2.0.x`, `idb` `8.0.x`, Vitest `5.1.x`, `fast-check` `4.11.x`, `@playwright/test` `1.65.x`; Python `3.12` (Docker `python:3.12-slim`), FastAPI `>=0.165`, Pydantic `>=2.14`, SQLAlchemy `>=2.0.31,<2.1`, `psycopg[binary]>=3.3`, Alembic `>=1.20`, `argon2-cffi`, `PyJWT`, `structlog`, `pytest`, `httpx`; Docker: `postgres:17-alpine`, `node:22-alpine`, `nginx`.

**Spec & Wave 0 Contracts:**
- [MASTER_SPEC_FOR_AGENTS.md](file:///Users/therealkefir/processFactory/MASTER_SPEC_FOR_AGENTS.md)
- [ADR-0001..0004](file:///Users/therealkefir/processFactory/docs/decisions/ADR-0001-architecture-and-boundaries.md)
- [domain-and-engine.md](file:///Users/therealkefir/processFactory/docs/contracts/domain-and-engine.md)
- [api-and-db.md](file:///Users/therealkefir/processFactory/docs/contracts/api-and-db.md)
- [open-questions.md](file:///Users/therealkefir/processFactory/docs/open-questions.md)
- [assumptions-and-validation.md](file:///Users/therealkefir/processFactory/docs/assumptions-and-validation.md)
- [tech-stack-verification.md](file:///Users/therealkefir/processFactory/docs/research/tech-stack-verification.md)

## Global Constraints

- **Процесс = данные (У1/C4):** Никакого хардкода метрик или логики по `sheet.id`, `sheet.name` или `templateCode`.
- **Чистое ядро:** `frontend/src/engine/*` и `frontend/src/types/domain.ts` не импортируют `react`, `react-dom`, `window`, `document`, `fetch`, `localStorage`, `indexedDB`; `Math.random()` и неконтролируемый `Date.now()` запрещены.
- **Раздельное время и гейт секунд (`ФТ-5.1.1`):** `timeValue` и `timeUnit` (`'сек' | 'мин' | null`) разделены; `null` означает «Не задано», а не `0`. При `timeUnitConfirmed === false` линия такта скрыта и оценка такта заблокирована (`taktStatus = 'UNCONFIRMED_UNITS'`).
- **Время и персонал:** Внутри ядра время хранится в секундах с дробной частью; **запрещено** автоматически делить `durationSec / staff` (целевой РМ8 использует явное `elapsedCycleSec: 85.5`).
- **Деньги и `div/0` (`ФТ-3.3.1`):** Денежные вычисления в TS выполняются в целых копейках, в Python/Postgres — `Decimal` / `NUMERIC(14, 2)`. При `effectiveValidOutput <= 0` возвращается `unitCostRub: null, divisionByZero: true` (в UI `—`, никогда `NaN`/`Infinity`/`0`).
- **Метизы (`ФТ-3.2.1`):** Позиции с `isFastener: true` не входят в итоги штук, рублей НЗП и себестоимость.
- **Статус `PROVISIONAL`:** Все неподтверждённые допущения (`OQ-01..OQ-21`, фикстуры до подтверждения владельцем) явно маркируются `PROVISIONAL` в ядре, API и UI.
- **100% Русский интерфейс:** Все меню, кнопки, статусы, графики и ошибки API (`{ detail, code, field_errors, meta }`) на русском; даты `ДД.ММ.ГГГГ`, единицы `сек`, `шт`, `₽`.
- **152-ФЗ и изоляция `team_id`:** Запрещено собирать, хранить и логировать ФИО, телефоны, email, паспортные данные; чужие ресурсы команды возвращают `404 RESOURCE_NOT_FOUND`.
- **Офлайн и OCC:** IndexedDB + outbox, `vite-plugin-pwa` с `NetworkOnly` для `/api/*` и `navigateFallbackDenylist: [/^\/api\//]`, без Workbox `backgroundSync` и без silent LWW (`409 VERSION_CONFLICT`).
- **Локальный стек:** В Docker frontend использовать `node:22-alpine` (не Node 25), в backend `python:3.12-slim` и `sqlalchemy>=2.0.31,<2.1`; `nginx.conf` использует `proxy_pass http://api:8000;` без завершающего `/`.

## Review Focus

1. **Неполные, немонотонные или пустые ручные отметки (`marksMode === 'manual'`):** При вводе немонотонного `fact`, удалении отметки `minute === durationMin` или очистке поля пользовательский ввод **не сбрасывается**, валидатор возвращает русскую диагностику, а выпуск переходит в `INCOMPLETE_MANUAL_DATA` (`effectiveValidOutput: null`) вместо подстановки `0` или `manualMarks[last]`.
2. **Невалидные графы на холсте (цикл, самопетля, висячий узел, `ref`-узел с рёбрами):** При создании цикла/самопетли или обрыва пути симуляция не запускается и не падает, `errors` содержат `entityIds` для spotlight-перехода на холсте, а `kind: 'ref'` исключается из расчётного DAG без ошибки падения.
3. **Конфликт офлайн-синхронизации (`409 VERSION_CONFLICT`) с одновременной работой над листами и карточками 8D:** `PUT /projects/{id}` не затирает `loss_cases`, локальные правки из IndexedDB outbox сохраняются при `409`, и пользователь получает выбор (принять сервер / перезаписать / сохранить лист как копию).
4. **Нулевой выпуск (`validOutput === 0`), отрицательные/пустые числовые поля в НЗП и финансах:** Значения полей в форме сохраняются при ошибке валидации, `div/0` корректно блокирует расчёт себестоимости в TS-ядре, на странице и на сервере (`POST /runs` с `CHECK`-инвариантом БД).
5. **Переключение единиц (`сек` ↔ `мин`) и несохранение флага `timeUnitConfirmed` при смене листов:** Каждый `ProcessSheet` изолированно хранит `timeUnitConfirmed` и собственный стек Undo/Redo; отключение галочки немедленно скрывает линию такта на Ямазуми.

---

## Карта файлов и владения по волнам

- **Базовый шаг (перед Волной 1):** `git init` (для поддержки `Workspace: "share"`), `.gitignore`, базовый commit с `MASTER_SPEC_FOR_AGENTS.md` и `docs/*`.
- **Волна 1A (`types + data + engine`, владелец: `senior-developer`):**
  - `frontend/package.json`, `frontend/tsconfig.json`, `frontend/tsconfig.engine.json`, `frontend/vitest.config.ts`
  - `frontend/src/types/domain.ts`
  - `frontend/src/data/defaultConfigs.ts`, `frontend/src/engine/__tests__/fixtures/*.fixture.json` (без `factoryTemplate.ts` / `furnitureTemplate.ts` — отложено)
  - `frontend/src/engine/{hash,validator,criticalPath,simulator,metrics,nzpAndFinance,optimizer,index}.ts`
  - `frontend/src/engine/__tests__/{defaultConfigs.test.ts,validator_cp.test.ts,simulator.test.ts,engine.unit.test.ts,engine.property.test.ts}`
- **Волна 1B (`backend + postgres + docker`, владельцы: `backend-developer` + `devops-engineer` по непересекающимся файлам):**
  - `backend/`: `pyproject.toml`, `alembic.ini`, `migrations/*`, `app/**`, `tests/**`
  - Инфраструктура: `docker-compose.yml`, `.env.example`, `README.md`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`
- **Волна 2 (`UX/UI -> Frontend Editor & Metrics`, строго по §4 `GEMINI.md`):**
  - Этап 2.0 (UX/UI): `ux-designer` (`docs/design/ux-flows-and-ia.md`) → `ui-designer` (`docs/design/design-system.md`) → `ux-designer` (независимая проверка UI-концепции)
  - Этап 2.1 (`frontend-developer`, store + editor + VSM): `frontend/src/api/*`, `frontend/src/storage/*`, `frontend/src/store/*`, `frontend/src/components/{auth,layout,editor,vsm,modals}/*`, `frontend/src/styles/*`, `frontend/vite.config.ts`
  - Этап 2.2 (`frontend-developer` / второй параллельный writer с непересекающимися путями после фиксации store-интерфейсов): `frontend/src/components/metrics/*`
- **Волна 3 (`Integration + Review + Visual/UX Audit + QA E2E`):**
  - `senior-developer`: финальная интеграция `App.tsx`, print CSS, сборка и разрешение стыковочных багов
  - `code-reviewer`: независимый аудит безопасности, 152-ФЗ, OCC, границ ядра и копеечной/decimal-арифметики
  - `browser` + `ui-designer` + `ux-designer`: живая проверка скриншотов desktop/mobile и юзабилити-аудит
  - `qa-engineer`: `frontend/e2e/acceptance.spec.ts` (`T1..T24`), `docker compose up --build` smoke и приёмочный прогон

---

## Волна 0.5 — Инициализация Git-базы (G0 -> G1)

### Task 0: Инициализация Git-репозитория и базового состояния

**Files:**
- Create: `.gitignore`
- Verify: `git status`

- [ ] **Step 1: Создать `.gitignore`** (исключить `node_modules/`, `dist/`, `.venv/`, `__pycache__/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`, `.env`, `playwright-report/`, `test-results/`, `*.tsbuildinfo`).
- [ ] **Step 2: Инициализировать репозиторий и зафиксировать базовый commit**
  Run: `git init && git add .gitignore GEMINI.md MASTER_SPEC_FOR_AGENTS.md docs/ .agents/ && git commit -m "chore: baseline Wave 0 spec, ADRs, contracts and plan"`
  Expected: чистая рабочая директория (`git status --short` пуст), что позволяет запускать параллельных субагентов с `Workspace: "share"`.

---

## Волна 1 — Расчётное ядро, эталонные данные, Backend и Docker (параллельно)

### Task 1: Скаффолдинг TypeScript-проекта, канонические типы (`domain.ts`), базовые фабрики и синтетические фикстуры

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`, `frontend/tsconfig.engine.json`, `frontend/vitest.config.ts`
- Create: `frontend/src/types/domain.ts`
- Create: `frontend/src/data/defaultConfigs.ts`
- Create: `frontend/src/engine/__tests__/fixtures/serial_and_branching.fixture.json`, `frontend/src/engine/__tests__/fixtures/bottleneck_and_batch.fixture.json`
- Test: `frontend/src/engine/__tests__/defaultConfigs.test.ts`

**Interfaces:**
- Produces: Все типы, константы `CURRENT_SCHEMA_VERSION = 2`, `CURRENT_ENGINE_VERSION = '2.0.0-provisional'` и интерфейсы из `docs/contracts/domain-and-engine.md`; фабрики пустых сущностей `createEmptySheet(id, name)`, `createEmptyProject(id, teamId, name)`, `DEFAULT_SAFETY_VIOLATIONS` (8 пунктов ОТ), `DEFAULT_SHIFT_CONFIG`, `DEFAULT_FINANCIAL_CONFIG`.

- [ ] **Step 1: Настроить `frontend/package.json` и `tsconfig.engine.json`**
  Установить `react@^19.3.1`, `react-dom@^19.3.1`, `idb@^8.0.4`, `zustand@^5`, `vite@^8.3.8`, `vite-plugin-pwa@^2.0.0`, `vitest@^5.1.2`, `fast-check@^4.11.0`, `@testing-library/react@^16.3.3`, `@playwright/test@^1.65.1`. Проверить `typescript` (`^7.0.2` или `~6.0` при конфликте плагинов, см. `tech-stack-verification.md`). В `tsconfig.engine.json` включить `strict: true`, `noUncheckedIndexedAccess: true`, без `"dom"` в `lib` (кроме WebCrypto/подключаемого чистого SHA-256) для гарантии изоляции от DOM/React.
- [ ] **Step 2: Написать failing test (`defaultConfigs.test.ts`)**
  Проверить:
  - `createEmptyProject()` создаёт валидный `ProjectDocument` (`schemaVersion: 2`, `templateCode: 'custom'`, 1 пустой стартовый лист `Склад -> Выпуск` или минимальный стартовый лист, `timeUnitConfirmed: false` по умолчанию);
  - `createEmptySheet()` создаёт уникальный лист с раздельными `timeValue`/`timeUnit`, 8 правилами ОТ и `PROVISIONAL` финансовыми полями периода;
  - синтетические фикстуры валидны по схеме v2 (`serial_and_branching`, `bottleneck_and_batch`).
- [ ] **Step 3: Запустить тест и убедиться, что падает**
  Run: `cd frontend && npm test -- src/engine/__tests__/defaultConfigs.test.ts`
  Expected: FAIL (`Cannot find module ...`).
- [ ] **Step 4: Реализовать `domain.ts`, `defaultConfigs.ts` и синтетические фикстуры**
- [ ] **Step 5: Запустить тест и проверить компиляцию типов**
  Run: `cd frontend && npm test -- src/engine/__tests__/defaultConfigs.test.ts && npx tsc -p tsconfig.engine.json --noEmit`
  Expected: PASS.
- [ ] **Step 6: Commit**
  `git add frontend/package.json frontend/tsconfig*.json frontend/vitest.config.ts frontend/src/types frontend/src/data frontend/src/engine/__tests__/defaultConfigs.test.ts frontend/src/engine/__tests__/fixtures && git commit -m "feat(domain): add canonical domain types, empty project factories and synthetic fixtures"`

---

### Task 2: Валидатор DAG, нормализатор, SHA-256 `inputHash` и критический путь (`hash.ts`, `validator.ts`, `criticalPath.ts`)

**Files:**
- Create: `frontend/src/engine/hash.ts`
- Create: `frontend/src/engine/validator.ts`
- Create: `frontend/src/engine/criticalPath.ts`
- Create: `frontend/src/engine/__tests__/validator_cp.test.ts`

**Interfaces:**
- Consumes: `ProcessSheet`, `CURRENT_ENGINE_VERSION`, `CURRENT_SCHEMA_VERSION` из `frontend/src/types/domain.ts`.
- Produces:
  - `computeInputHash(sheet: ProcessSheet): string` (чистый синхронный SHA-256 в TS по канонической JSON-проекции без `x, y, w, h, collapsed, viewLevel, stickies`, чтобы работал и в Node Vitest, и в браузере синхронно)
  - `validateAndNormalizeSheet(sheet: ProcessSheet): { isValid: boolean; diagnostics: ValidationDiagnostic[]; errors: ValidationDiagnostic[]; warnings: ValidationDiagnostic[]; normalizedGraph: NormalizedGraph }`
  - `computeCriticalPathLowerBound(graph: NormalizedGraph): { criticalPathLowerBoundSec: number | null; criticalPathStationIds: string[]; diagnostics: ValidationDiagnostic[] }`

- [ ] **Step 1: Написать failing tests (`validator_cp.test.ts`)**
  Покрыть:
  - детерминированный `computeInputHash` (не меняется при сдвиге `x, y` узла или добавлении `StickyNote`, меняется при изменении `timeValue`/`batchSize`);
  - ошибки DAG: `CYCLE_DETECTED`, `SELF_LOOP_EDGE`, `DANGLING_EDGE_REF`, `MISSING_SOURCE_NODE`, `MISSING_OUTPUT_NODE`, `UNREACHABLE_FROM_SOURCE`, `NO_PATH_TO_OUTPUT`, `ORPHAN_STEP_GROUP`, `DUPLICATE_ENTITY_ID`, `DUPLICATE_STEP_NO`;
  - исключение `kind: 'ref'` из DAG (`REF_NODE_EXCLUDED_FROM_DAG`);
  - ошибки значений: `NEGATIVE_VALUE`, `INVALID_BATCH_SIZE`, `INVALID_STAFF_COUNT`, `MISSING_TIME_VALUE`, `MISSING_TIME_UNIT`;
  - ручные отметки: `NON_MONOTONIC_MANUAL_MARKS`, `DUPLICATE_MANUAL_MARK_MINUTE`, `INCOMPLETE_MANUAL_DATA` (Review Focus #1);
  - критический путь без деления `durationSec / staff` (проверить `T13`: `staff: 3` не уменьшает `durationSec`, но явный `elapsedCycleSec: 85.5` используется с `PROVISIONAL_ELAPSED_CYCLE_TIME`);
  - для ФП без транспорта и ожидания чистая сумма узлов крит. пути `1→2→4→7→8→9→10` = `587 с`, с `batchSize=2` и `15 с` по §4.4 `criticalPathLowerBoundSec = 1257 с`.
- [ ] **Step 2: Запустить тест и убедиться, что падает**
  Run: `cd frontend && npm test -- src/engine/__tests__/validator_cp.test.ts`
  Expected: FAIL.
- [ ] **Step 3: Реализовать `hash.ts`, `validator.ts`, `criticalPath.ts`**
  Все сообщения `messageRu` строго на русском языке с точными `entityIds` и `fieldPath`.
- [ ] **Step 4: Запустить тест и убедиться в прохождении**
  Run: `cd frontend && npm test -- src/engine/__tests__/validator_cp.test.ts && npx tsc -p tsconfig.engine.json --noEmit`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add frontend/src/engine/hash.ts frontend/src/engine/validator.ts frontend/src/engine/criticalPath.ts frontend/src/engine/__tests__/validator_cp.test.ts && git commit -m "feat(engine): add canonical inputHash, DAG validator and critical path lower bound"`

---

### Task 3: Детерминированный дискретно-событийный симулятор (`simulator.ts`) и метрики Ямазуми/БКИЗП (`metrics.ts`)

**Files:**
- Create: `frontend/src/engine/simulator.ts`
- Create: `frontend/src/engine/metrics.ts`
- Create: `frontend/src/engine/__tests__/simulator.test.ts`

**Interfaces:**
- Consumes: `NormalizedGraph`, `ProcessSheet`, `ShiftConfig`, `FinanceResult` / derived staff counts.
- Produces:
  - `runDiscreteSimulation(graph: NormalizedGraph, sheet: ProcessSheet): { simulation: SimulationResult; stationMetrics: StationMetrics[]; marks: ComputedShiftMark[]; personnel: PersonnelMetrics; diagnostics: ValidationDiagnostic[] }`
  - `computeMetricsAndBzp(sheet: ProcessSheet, graph: NormalizedGraph, simOut, finance: FinanceResult): { taktStatus: TaktStatus; bottleneck: BottleneckResult; bzp: BzpSummary; stationMetrics: StationMetrics[]; diagnostics: ValidationDiagnostic[] }`

- [ ] **Step 1: Написать failing tests (`simulator.test.ts`)**
  Покрыть обязательные сценарии из §4.10 и матрицы `T1..T24`:
  - `T1` / `T2`: воспроизводимые прогоны ФП 1-й смены (узкое место `РМ 8`, выпуск 1-й смены существенно ниже целевой 2–3-й смены, ВПП 1-й смены > 10 мин);
  - `T4`: гейт `timeUnitConfirmed === false` -> `taktStatus === 'UNCONFIRMED_UNITS'`, `stationMetrics[i].loadPct === null`, `isOverTakt === null`;
  - `T13`: несколько операторов (`staff > 1`) в `parallel_independent` обрабатывают изделия параллельно без деления длительности на `staff`;
  - `T14`: `personnelIdlePct` вычисляется от суммы `availablePersonSec` всех назначенных ресурсов и отличается от `stationIdlePct`;
  - `T15`: два параллельных ребра `'Тележка'` при `singleSharedLogist: true` не занимают логиста одновременно (одно ждёт окончания другого);
  - `T16`: `initialPipelineWip: true` без `initialWipByEdge` выдаёт `INITIAL_WIP_QUANTITIES_REQUIRED` и не синтезирует WIP; явный `initialWipByEdge` корректно запускает задел с буферов;
  - `T17`: при `marksMode === 'manual'` без отметки конца смены `outputStatus === 'INCOMPLETE_MANUAL_DATA'`;
  - ограниченный буфер (`bufferCapacity: 1`) вызывает downstream blocking предыдущей станции;
  - слияние ветвей (узел `assembly` с 2–3 входами ждёт по комплекту из каждого входящего буфера);
  - `defectSequence` / `reworkSequence` vs накопитель `qualityYieldPct`.
- [ ] **Step 2: Запустить тест и убедиться, что падает**
  Run: `cd frontend && npm test -- src/engine/__tests__/simulator.test.ts`
  Expected: FAIL.
- [ ] **Step 3: Реализовать `simulator.ts` (Min-Heap `(timeSec, eventSequence, entityId)`) и `metrics.ts`**
- [ ] **Step 4: Запустить тест и проверить прохождение**
  Run: `cd frontend && npm test -- src/engine/__tests__/simulator.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add frontend/src/engine/simulator.ts frontend/src/engine/metrics.ts frontend/src/engine/__tests__/simulator.test.ts && git commit -m "feat(engine): implement deterministic DES simulator, Min-Heap scheduler and Yamazumi/BZP metrics"`

---

### Task 4: НЗП, финансовое ядро в копейках (`nzpAndFinance.ts`), оптимизатор (`optimizer.ts`), точка входа (`index.ts`) и property-тесты (`fast-check`)

**Files:**
- Create: `frontend/src/engine/nzpAndFinance.ts`
- Create: `frontend/src/engine/optimizer.ts`
- Create: `frontend/src/engine/index.ts`
- Create: `frontend/src/engine/__tests__/engine.unit.test.ts`
- Create: `frontend/src/engine/__tests__/engine.property.test.ts`

**Interfaces:**
- Consumes: `ProcessSheet`, результаты Tasks 1–3.
- Produces:
  - `calculateNzp(items: NzpItem[]): NzpResult`
  - `calculateFinance(sheet: ProcessSheet, graph: NormalizedGraph, goodOutput: number | null, defectUnits: number): { finance: FinanceResult; diagnostics: ValidationDiagnostic[] }`
  - `proposeOptimizations(sheet: ProcessSheet): OptimizationProposal[]`
  - `applyOptimizationProposal(sheet: ProcessSheet, proposalId: string, newSheetId: string, newSheetName: string): ProcessSheet`
  - `analyzeSheet(sheet: ProcessSheet, calculatedAt?: string): SheetAnalysisResult`

- [ ] **Step 1: Написать failing unit & property tests (`engine.unit.test.ts`, `engine.property.test.ts`)**
  Покрыть:
  - `T3`: `effectiveValidOutput === 0` и `testDivZeroMode === true` → `unitCostRub === null`, `divisionByZero === true`, диагностика `DIVISION_BY_ZERO`, никогда `NaN`/`Infinity`;
  - `T5`: `isFastener: true` (60 или 600 шт) полностью исключён из `totalQtyWithoutFasteners`, `totalRubWithoutFasteners`, `sharePct` и не влияет на себестоимость;
  - `T18`: нормализация финансового периода (`costPeriod = 'month'`, `shiftCountPerPeriod = 22`, `depreciationPeriodShifts = 100`) пропорционально пересчитывает ФОТ/аренду/амортизацию;
  - `T19`: в режиме по умолчанию `normalized_period` конечный НЗП (`endingWipReferenceRub`) НЕ прибавляется к `totalPeriodCostRub`, а в режиме `rck_stand_provisional` добавляется с предупреждением `LEGACY_RCK_WIP_DOUBLE_COUNT_RISK`;
  - Целочисленная арифметика копеек (проверить точность `0.1 + 0.2` и округление `unitCostRub` до копеек);
  - `optimizer.ts`: ПЕИ (`batchSize -> 1`) не мутирует входной лист; топологическая перебалансировка шагов не переносит `locked` станции/узлы, не нарушает порядок шагов `stepNo`/`dependsOnStepIds` и инструментарий `otk`;
  - `T8` & `T23` (`fast-check`): 100+ случайных валидных DAG — двойной вызов `analyzeSheet` даёт побитово идентичные `inputHash`, `marks`, `finance`, `simulatedValidOutput` и без `NaN`/`Infinity`.
- [ ] **Step 2: Запустить тесты и убедиться, что падают**
  Run: `cd frontend && npm test -- src/engine/__tests__/engine.unit.test.ts src/engine/__tests__/engine.property.test.ts`
  Expected: FAIL.
- [ ] **Step 3: Реализовать `nzpAndFinance.ts`, `optimizer.ts`, `index.ts`**
- [ ] **Step 4: Запустить весь набор тестов ядра и проверку изоляции `tsconfig.engine.json`**
  Run: `cd frontend && npm test && npx tsc -p tsconfig.engine.json --noEmit`
  Expected: PASS (все тесты зелёные, 0 ошибок компиляции).
- [ ] **Step 5: Commit**
  `git add frontend/src/engine frontend/src/data/fixtures && git commit -m "feat(engine): add integer-kopeck finance, fastener exclusion, optimizer and full test suite"`

---

### Task 5: Backend ядро, ORM-модели PostgreSQL 17, Alembic async + advisory lock, RBAC/Auth и seed (Волна 1B — параллельно с Tasks 1–4)

**Files:**
- Create: `backend/pyproject.toml`, `backend/alembic.ini`
- Create: `backend/app/core/{config,db,security,errors,logging,rate_limit}.py`
- Create: `backend/app/models/tables.py`
- Create: `backend/migrations/env.py`, `backend/migrations/versions/0001_initial_schema.py`
- Create: `backend/app/seed/default_data.py`
- Create: `backend/app/schemas/{common,auth,projects,runs,losses,acceptance}.py`
- Create: `backend/app/services/{auth_service,project_service,run_service,loss_service,acceptance_service}.py`
- Create: `backend/app/routers/{health,auth,teams,templates,projects,runs,losses}.py`
- Create: `backend/app/main.py`
- Create: `backend/tests/{conftest,test_auth_and_isolation,test_projects_and_validation,test_runs_and_div0}.py`

**Interfaces:**
- Consumes: `docs/contracts/api-and-db.md`, `docs/decisions/ADR-0002`, `ADR-0003`, `tech-stack-verification.md`.
- Produces: Все REST-маршруты `/api/*`, SQL-схема из 10 таблиц, идемпотентный seed демо-команд (`team1`/`team2`, логины `team1_leader`, `team1_analyst`, `team1_developer`, `team1_checker`, `team2_leader`); `GET /api/templates` возвращает `{ "items": [] }` (встроенные шаблоны процессов отложены на следующий этап).

- [ ] **Step 1: Настроить `pyproject.toml` и `core/*`**
  `requires-python = ">=3.12,<3.14"`, `sqlalchemy>=2.0.31,<2.1`, `psycopg[binary]>=3.3`, `fastapi>=0.165`, `pydantic>=2.14`, `pydantic-settings>=2.16` (`SettingsConfigDict(extra="ignore")`), `argon2-cffi`, `PyJWT`, `structlog`, `alembic`, `ruff` (`target-version = "py312"`), `mypy` (`pydantic.mypy`). В `db.py` задать `expire_on_commit=False`. В `logging.py` маскировать секреты и запрещённые ПДн-поля. В `errors.py` перехватывать `RequestValidationError`, `HTTPException` и кастомные доменные исключения в `{ detail, code, field_errors, meta }` на русском.
- [ ] **Step 2: Реализовать модели SQLAlchemy 2.0, Alembic `env.py` и миграцию `0001_initial_schema.py`**
  В `env.py` поддержать `config.attributes.get("connection")`. В `main.py` lifespan открыть транзакцию `pg_advisory_xact_lock`, прогнать `connection.run_sync(command.upgrade, cfg, "head")` и идемпотентный `seed_initial_data(session)` (с проверкой таблицы `seed_history`, без перезаписи пользовательских проектов).
- [ ] **Step 3: Написать failing tests (`test_auth_and_isolation.py`, `test_projects_and_validation.py`, `test_runs_and_div0.py`)**
  Покрыть:
  - `T9`, `T20`, `T21`: нельзя зарегистрировать `leader` в чужую команду; одноразовый invite-код (SHA-256) работает 1 раз; команда B получает `404 RESOURCE_NOT_FOUND` на `projects`, `runs`, `losses`, `acceptance-check`, `invites` команды A; `checker` получает `403 FORBIDDEN_ROLE` на `PUT /projects` и `201` на `POST /acceptance-check`; в ответах и логах отсутствуют ФИО/email/phone;
  - `T22` (серверный OCC): `PUT /projects/{id}` с устаревшим `expected_version` возвращает `409 VERSION_CONFLICT` с `meta.server_version` и не трогает `loss_cases`;
  - `T3`: `POST /runs` отклоняет `422` при `valid_output=0, division_by_zero=False` или `unit_cost_rub != None` и корректно сохраняет `valid_output=0, division_by_zero=True, unit_cost_rub=None`;
  - `POST /acceptance-check`: вычисляет 4 критерия (`output_ok`, `vpp_ok`, `time_unit_confirmed_ok`, `no_div_zero_ok`) из реальной БД и сохраняет запись;
  - `refresh` token rotation & reuse detection (`401 AUTH_REFRESH_REUSED` отзывает всю `family_id`); rate limit (`429`);
  - `extra="forbid"` на write-схемах (`422 VALIDATION_ERROR` на русском).
- [ ] **Step 4: Реализовать schemas, services, routers и `main.py` и прогнать проверки**
  Run: `cd backend && ruff check . && mypy app && pytest -v`
  Expected: `ruff` 0 errors, `mypy` 0 errors, все тесты `pytest` PASS.
- [ ] **Step 5: Commit**
  `git add backend/ && git commit -m "feat(backend): add FastAPI modular monolith, PostgreSQL schema, RBAC/152-FZ auth, OCC and tests"`

---

### Task 6: Docker Compose и Nginx Reverse Proxy (единая точка входа `T12`)

**Files:**
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `README.md`
- Create: `backend/Dockerfile`
- Create: `frontend/Dockerfile`
- Create: `frontend/nginx.conf`

**Interfaces:**
- Consumes: `tech-stack-verification.md` §3.3 (healthcheck `-h localhost`, `node:22-alpine`, `python:3.12-slim`, `proxy_pass http://api:8000;` без `/`, MIME `application/manifest+json webmanifest;`, `no-cache` на `sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html`).

- [ ] **Step 1: Создать `backend/Dockerfile`, `frontend/Dockerfile` (с базовым `index.html` заглушкой или после Task 8 — для smoke можно иметь минимальный `frontend/index.html` и `src/main.tsx`), `frontend/nginx.conf`, `docker-compose.yml`, `.env.example`, `README.md`.**
- [ ] **Step 2: Проверить синтаксис и config Docker Compose**
  Run: `docker compose config -q`
  Expected: exit code 0.
- [ ] **Step 3: Commit**
  `git add docker-compose.yml .env.example README.md backend/Dockerfile frontend/Dockerfile frontend/nginx.conf && git commit -m "chore(infra): configure Docker Compose single-origin stack with Postgres 17 and Nginx"`

---

## Волна 2 — Процесс UX/UI и Frontend-реализация (по §4 `GEMINI.md`)

### Task 7: Согласованный цикл UX -> UI -> UX Review (строго по §4 `GEMINI.md`)

**Files:**
- Create: `docs/design/ux-flows-and-ia.md` (владелец: `ux-designer`)
- Create: `docs/design/design-system.md` (владелец: `ui-designer`)
- Update: `docs/design/ux-review-of-ui.md` (владелец: `ux-designer`)

**Interfaces:**
- Consumes: `MASTER_SPEC_FOR_AGENTS.md` §5.0–§5.4, `docs/open-questions.md` (`OQ-15`, `OQ-16`), (и `docs/design/constructor_ui_v2.html` / `metrics_window.html`, если будут добавлены пользователем).

- [ ] **Step 1 (`ux-designer`):** Спроектировать User Flows (авторизация/гость -> редактор -> КПСЦ -> Метрики/БКИЗП/Ямазуми/Сравнение смен `<= 3` кликов -> Прогон 2–20 и НЗП -> Мастер 8D -> Оптимизатор -> Разрешение конфликта `409` -> Acceptance Check), ИА, состояния данных (`Подтверждено`, `Предварительно`, `Не задано`, `Ошибка`, `Не синхронизировано`, `Конфликт`), клавиатурную навигацию, валидацию без сброса ввода и адаптивность (desktop `1280+`, tablet `>=768`, mobile `>=360`).
- [ ] **Step 2 (`ui-designer`):** На основе `ux-flows-and-ia.md` создать инженерную светлую дизайн-систему (CSS-переменные, цветовые токены без градиентного/карточного слопа, типографика с табличными цифрами `tabular-nums`, сетка 20 px, статусы перегрузки/такта/PROVISIONAL, спецификации компонентов и `@media print` макет отчёта) + провести self-critique.
- [ ] **Step 3 (`ux-designer`):** Провести независимую проверку `design-system.md` на когнитивную нагрузку, контрастность WCAG, различимость статусов `PROVISIONAL` vs `Подтверждено` и ручной ввод без потерь.
- [ ] **Step 4: Commit**
  `git add docs/design/ && git commit -m "docs(design): complete UX IA/flows, engineering UI design system and UX audit"`

---

### Task 8: Клиентское хранилище (IndexedDB + Outbox), API-клиент, Auth и Store листов (`frontend/src/{api,storage,store}`)

**Files:**
- Create: `frontend/src/storage/indexedDb.ts`
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/store/useAuthStore.ts`
- Create: `frontend/src/store/useProjectStore.ts`
- Create: `frontend/src/store/__tests__/store_and_sync.test.ts`

**Interfaces:**
- Consumes: `domain.ts`, `engine/index.ts`, `docs/contracts/api-and-db.md`, `ADR-0002`, `ADR-0003`.
- Produces:
  - Типизированный IndexedDB (`idb`) слой для `projects`, `outbox`, `draftRuns`, `templates`, разделённый по `ownerKey`;
  - API-клиент с автоматическим refresh (`X-Requested-With: XMLHttpRequest`), русским разбором `ErrorResponse` и переводом в offline при сетевом сбое;
  - `useProjectStore` с независимым стеком Undo/Redo на каждый `sheet.id`, синхронизацией `outbox`, обработкой `409 VERSION_CONFLICT` (выбор: принять сервер / перезаписать / сохранить как копию листа), раздельным каналом `/losses*`, расчётным кэшем `analysisBySheetId[sheetId]` через `analyzeSheet()`.

- [ ] **Step 1: Написать failing tests (`store_and_sync.test.ts`)**
  Проверить:
  - независимость `Ctrl+Z` / `Ctrl+Shift+Z` между листами (`shift_1` и `shift_2_3`);
  - сохранение в IndexedDB в гостевом и офлайн режимах + восстановление после переинициализации стора (`T11`, `T24`);
  - при получении `409` от mock API `syncState === 'conflict'`, локальные изменения не затираются, работают все 3 стратегии разрешения конфликта (`T22`).
- [ ] **Step 2: Запустить тест и убедиться, что падает**
  Run: `cd frontend && npm test -- src/store/__tests__/store_and_sync.test.ts`
  Expected: FAIL.
- [ ] **Step 3: Реализовать `indexedDb.ts`, `client.ts`, `useAuthStore.ts`, `useProjectStore.ts`**.
- [ ] **Step 4: Проверить прохождение тестов**
  Run: `cd frontend && npm test -- src/store/__tests__/store_and_sync.test.ts`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git add frontend/src/storage frontend/src/api frontend/src/store && git commit -m "feat(frontend): add IndexedDB outbox, OCC conflict store, per-sheet undo/redo and auth client"`

---

### Task 9: Экран входа, каркас навигации, Графовый редактор (10 РМ ↔ 58 шагов), Инспектор и КПСЦ (VSM)

*(Можно выполнять параллельно с Task 10 после фиксации `useProjectStore` и `design-system.md`!)*

**Files:**
- Create: `frontend/index.html`, `frontend/vite.config.ts` (PWA: `NetworkOnly` для `/api/*`, `navigateFallbackDenylist: [/^\/api\//]`), `frontend/public/icons/*`
- Create: `frontend/src/styles/{tokens.css,layout.css,editor.css,print.css}`
- Create: `frontend/src/components/auth/AuthScreen.tsx`
- Create: `frontend/src/components/layout/{TopMenuBar.tsx,SheetTabsBar.tsx,ConflictBannerModal.tsx}`
- Create: `frontend/src/components/editor/{ToolbarLeft.tsx,ProcessCanvas.tsx,InspectorRight.tsx,ValidatorStrip.tsx}`
- Create: `frontend/src/components/vsm/VsmCanvasView.tsx`
- Create: `frontend/src/components/modals/{ProjectSettingsModal.tsx,ImportExportModal.tsx,HelpModal.tsx,TeamInvitesModal.tsx}`

**Interfaces:**
- Consumes: `useAuthStore`, `useProjectStore`, `SheetAnalysisResult`, `docs/design/design-system.md`, `docs/design/ux-flows-and-ia.md`.
- Produces: Полностью локализованный (100% RU) UI-контур редактора и VSM + PWA-манифест и print CSS.

- [ ] **Step 1: Реализовать `AuthScreen.tsx` (логин/пароль без ФИО, регистрация команды, присоединение по invite-коду, гостевой режим, пометка 152-ФЗ) и `TopMenuBar.tsx` / `SheetTabsBar.tsx` (меню `Файл, Правка, Вставка, Формат, Метрики, Параметры, О программе`, индикатор статуса синхронизации, вкладки листов + кнопка `+ Новый лист`, переключатель `Схема ↔ КПСЦ`).**
- [ ] **Step 2: Реализовать графовый редактор (`ToolbarLeft`, `ProcessCanvas`, `InspectorRight`, `ValidatorStrip`):**
  - Сетка 20 px, выбор/сдвиг/масштаб, добавление узлов и связей из каталога, двусторонняя синхронизация связей в правой панели;
  - Тумблер `Столы (10 РМ)` ↔ `Шаги (58)` с отображением вложенных шагов внутри групп;
  - Раздельные поля `timeValue` и `timeUnit` (`сек / мин`), чекбокс `locked`, кнопка `+ Зафиксировать потерю (8D)` (переход в Мастер 8D с предвыбранным узлом), spotlight-фокус на элемент по клику из валидатора или Ямазуми;
  - Сохранение невалидного числового ввода пользователя с показом русской ошибки рядом с полем (без сброса значения!).
- [ ] **Step 3: Реализовать `VsmCanvasView.tsx`** (синхронный вид поверх того же графа: блоки данных ВЦ/персонала/загрузки, жёлтые треугольники запасов `I` с количеством партии, стрелки передачи и нижняя лестница VA vs NVA) и модалки экспорта JSON / `window.print()` PDF / инвайтов / разрешения конфликта `409`.
- [ ] **Step 4: Добавить компонентные тесты (`@testing-library/react`) на гейт валидации без сброса ввода, отсутствие английских пунктов меню и переключение уровней `Столы ↔ Шаги`.**
- [ ] **Step 5: Commit**
  `git add frontend/index.html frontend/vite.config.ts frontend/public frontend/src/styles frontend/src/components/{auth,layout,editor,vsm,modals} && git commit -m "feat(ui): implement RU workspace shell, graph editor, VSM view, PWA config and conflict UI"`

---

### Task 10: Экран «Метрики и Инфоцентр» (Сводка + БКИЗП + Ямазуми + Сравнение + 2–20 мин + НЗП + Мастер 8D + Оптимизатор)

*(Параллельно с Task 9, не трогает файлы `editor/` и `vsm/`)*

**Files:**
- Create: `frontend/src/styles/metrics.css`
- Create: `frontend/src/components/metrics/{MetricsHeader.tsx,SummaryBzpTab.tsx,YamazumiChart.tsx,ComparisonAndFinancePanel.tsx,ShiftMarksTab.tsx,NzpBlankTab.tsx,Losses8DTab.tsx,OptimizerDrawer.tsx,AcceptancePanel.tsx}`

**Interfaces:**
- Consumes: `useProjectStore` (активный лист, `analysisBySheetId`, действия переключения листа/оптимизации/сохранения `LossCase8D`/отправки `run` и `acceptance-check`), `design-system.md`.

- [ ] **Step 1: Реализовать `MetricsHeader.tsx`** (`← К схеме`, единый переключатель активного листа для всех 3 вкладок, срез, чекбокс `Подтверждаю: время в секундах (такт 120 с)`, кнопка `Тест: 0 изделий (div/0)`, кнопка `Предложить оптимизацию`, явный красный баннер `div/0` и индикатор `PROVISIONAL`).
- [ ] **Step 2: Реализовать Вкладку 1 (`SummaryBzpTab`, `YamazumiChart`, `ComparisonAndFinancePanel`, `AcceptancePanel`):**
  - Компактный стенд БКИЗП (5 плиток с поповером и чеклистом 8 нарушений ОТ);
  - 4 KPI-карточки (себестоимость пуста `—` при `div/0`, статус такта заблокирован при `!timeUnitConfirmed`);
  - Ямазуми со скрытой линией такта `120 с` при `!timeUnitConfirmed`, клик по столу переводит в редактор со spotlight и кнопкой возврата;
  - Таблица «Было → Стало» с выбором базового листа (`<= 3` переходов от главного экрана) + сворачиваемая расшифровка статей финансов РЦК (показывающая период, `PROVISIONAL`-бейдж, отдельно НЗП и `normalized_period` vs справочный стенд);
  - Панель кнопки «Запустить прогон приёмки» (`POST /runs` + `POST /acceptance-check`) с выводом 4 критериев (`БСА-5.2`).
- [ ] **Step 3: Реализовать Вкладку 2 (`ShiftMarksTab`, `NzpBlankTab`):**
  - Подрежим А: переключатель `Авто-расчёт симуляции` vs `Ручной ввод с бланка`, SVG-график «План vs Факт» (2..20 мин) с зоной отставания, таблица со степпером `±`, быстрыми чипами причин и валидацией монотонности без сброса ввода;
  - Подрежим Б: бланк 9 позиций НЗП + метизы (`Метизы · не входит`), фильтр показа метизов, % доли, добавление новой позиции.
- [ ] **Step 4: Реализовать Вкладку 3 (`Losses8DTab`) и `OptimizerDrawer.tsx`:**
  - Master–Detail журнал наблюдений; 3-шаговый мастер (7 потерь чипами → `5 почему` с кнопкой `Это корень` / визуальный `Исикава 6M` → автозаполненный 8D с кнопками «Применить к этой схеме» и «Создать новый лист (эксперимент)»);
  - Шторка Оптимизатора (ПЕИ + перебалансировка шагов с диффом `before/after/delta`, списком перенесённых шагов и выбором: создать новый лист или применить к текущему с подтверждением).
- [ ] **Step 5: Написать компонентные тесты (`MetricsView.test.tsx`) на `div/0`, гейт секунд, исключение метизов, ручные отметки 2..20 и 8D мастер.**
- [ ] **Step 6: Commit**
  `git add frontend/src/styles/metrics.css frontend/src/components/metrics && git commit -m "feat(ui): implement Metrics & Infocenter, BZP, Yamazumi, 2-20 run, NZP blank, 8D wizard and optimizer drawer"`

---

## Волна 3 — Интеграция, аудит, живая визуальная/UX проверка и приёмка E2E

### Task 11: Финальная интеграция `App.tsx`, аудит кода (`code-reviewer`) и визуально-юзабилити аудит (`browser` + `ui-designer` + `ux-designer`)

**Files:**
- Create / Update: `frontend/src/App.tsx`, `frontend/src/main.tsx`
- Fixes: точечные исправления по результатам аудита

- [ ] **Step 1 (`senior-developer`):** Связать `App.tsx`, проверить production build (`npm run build`), отсутствие >2 MiB чанков для Workbox `vite-plugin-pwa`, печатный режим `@media print`.
- [ ] **Step 2 (`code-reviewer`):** Независимый аудит всего diff:
  - отсутствие хардкода метрик по ID листа;
  - чистота `frontend/src/engine/*`;
  - копейки/Decimal в расчётах;
  - 152-ФЗ (отсутствие ПДн в БД, API, UI, логах);
  - RBAC, Argon2id, PyJWT `algorithms=["HS256"]`, `404` anti-IDOR изоляция по `team_id`;
  - OCC `409` без LWW.
- [ ] **Step 3 (`browser` + `ui-designer` + `ux-designer`):** Запустить стек, снять скриншоты desktop (`1440×900`) и mobile/tablet (`390×844` / `768×1024`) на экране входа, редакторе (10 РМ и 58 шагов), КПСЦ, Сводке БКИЗП/Ямазуми, Прогоне/НЗП и Мастере 8D; `ui-designer` оценивает скриншоты на визуальное качество и отсутствие AI-шаблонности, `ux-designer` проверяет сценарии и доступность. При замечаниях — 1–2 итерации правок + повторный просмотр.

---

### Task 12: Полная E2E и Docker Compose приёмка `T1..T24` (`qa-engineer`)

**Files:**
- Create: `frontend/playwright.config.ts`
- Create: `frontend/e2e/acceptance.spec.ts`

- [ ] **Step 1 (`qa-engineer`):** Реализовать и прогнать сквозные Playwright E2E тесты по всей матрице `T1–T12, T17, T22, T24` (включая `launchPersistentContext` для офлайн PWA `T24` и проверку отсутствия англицизмов/неразрешённых `NaN`/`Infinity`).
- [ ] **Step 2:** Выполнить чистую сборку и проверку на едином URL:
  Run: `docker compose up --build -d` → проверить `GET /api/health`, `GET /`, автологин `team1` / `team2`, прогон Playwright против живого Docker-стенда (если порты доступны).
- [ ] **Step 3:** Запустить финальный прогон всех слоёв на зафиксированном commit:
  - `cd frontend && npm test && npm run build`
  - `cd backend && ruff check . && mypy app && pytest -v`
  - `cd frontend && npx playwright test`
  Expected: 0 ошибок, все обязательные тесты `T1–T24` зелёные, статус `PROVISIONAL` сохранён для неподтверждённых производственных пунктов `docs/open-questions.md`.
- [ ] **Step 4: Commit**
  `git add frontend/src/App.tsx frontend/src/main.tsx frontend/playwright.config.ts frontend/e2e && git commit -m "test(e2e): verify acceptance suite T1-T24 and production Docker Compose bundle"`
