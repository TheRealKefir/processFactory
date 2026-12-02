# ADR-0006 — Иерархия процесса на одном листе и производные граничные порты

- **Дата:** 2026-12-02.
- **Статус:** PROPOSAL для технического принятия root; не разрешает реализацию H, изменение MASTER/замороженных контрактов или выпуск schema v3.
- **Основания:** [materials-model-contracts §5](../plans/2026-11-29-materials-model-contracts.md#5-h-минимальная-полная-декомпозиция-без-межлистового-исполнения), [независимый remaining-scope audit](../reviews/2026-12-02-materials-next-scope.md), CUST-05/07/09 в [реестре требований](../research/materials/customer-requirements.md). Q0 принят отдельно [ADR-0005](ADR-0005-des-buffer-history.md).
- **Граница:** только структурная H; M/компоненты/BOM, неизвестные B2-входы, периодическая подача Q1 и производственные шаблоны не входят. Same-sheet — технический выбор, а не новая реплика заказчика.

## 1. Контекст и решение

Минимум CUST-05 уже определён: внешние участники → процесс одним блоком → рабочие места → действия выбранного РМ; раскрытие сохраняет входы/выходы. Нынешний переключатель «Столы/Шаги» этого не обеспечивает. `ProcessSheet` содержит плоские производственные массивы; `WorkstationGroup` — ресурс/цикл, `stationGroupId` — назначение действия, `refSheetId` — навигация в другой сценарий. Ни одно из этих полей не является контейнерным деревом.

Предлагается необязательное persisted дерево представления **внутри того же листа**, поверх неизменённых `groups/nodes/edges`. Контейнер не исполняется, не вводит staff/время/запас/цену/выпуск и не создаёт вторую копию графа. Листы «было/стало» остаются сценариями; `ref` не становится исполняемой ссылкой. Никаких контейнерных финансов, суммирования родителя с детьми и автоматического материального маршрута к первому шагу.

Warehouse/output показываются с исходными названиями как внешние узлы; интерфейс не объявляет любой склад доказанным фактическим поставщиком. Пользователь явно собирает производственные сущности в контейнер и даёт ему название. Старому листу доступен неперсистентный обзор, но он не считается созданной H. Цех — обычный вложенный контейнер по выбору пользователя, не обязательный дополнительный уровень.

## 2. Предварительный самостоятельный gate VERSION

До любых v3-writes закрыть текущий Major VERSION: `domain.ts:migrateSheet/migrateProjectDocument` заменяет любую не-v2 версию на 2. Исправление — отдельная малая задача и коммит **без типов H**.

1. `assertSupportedDocumentVersions(raw: unknown): void` выполняет read-only preflight **до clone/defaults/normalize/store** по корню и **каждому** `ProcessSheet`. Точный allowlist после чтения `engine/__tests__/defaultConfigs.test.ts` (fixture “документ v1” действительно не содержит schemaVersion): root missing/1 допускает только sheets missing/1; root 2 — только sheets 2. Missing включает отсутствующее поле/undefined, не null. Явные future/0/negative/fraction/string/null и все остальные сочетания, включая root 2 + sheet missing/1 и root missing/1 + sheet 2, отвергаются. Gate не делает неизвестную версию legacy; raw envelope/arrays должны быть структурно пригодны для проверки, иначе обычная format error. Рекурсивный clone со своими проверками формата остаётся следующим этапом для поддержанного источника.
2. Ошибка `UnsupportedSchemaVersionError` содержит `code: 'UNSUPPORTED_SCHEMA_VERSION'`, `fieldPath`, `receivedVersion: unknown`, `supportedVersions: readonly number[]` и русское объяснение. Не изменять исходный объект/файл, текущий открытый проект, историю, IndexedDB или outbox. Исходный импорт остаётся у пользователя; не экспортировать его как «исправленный v2».
3. Один проверяющий модуль используется на import/migration, REST project decode и входах editable IndexedDB/store. Для неизвестной локальной записи — явная ошибка восстановления/недоступная запись без перезаписи; остальные записи владельца не удаляются. Не прогонять исторические снимки через destructive migration ради чтения.
4. Server DTO уже отвергает не-v2: добавить проверку отсутствия побочных записей. Gate не разрешает v3, не «лечит» остальные поля и сохраняет существующий no-mutation/invalid-numeric migration контракт.

**Тесты gate:** versionless/v1→2 и v2→2; future на корне/втором листе при пригодных v2-полях; все некорректные типы версий; mixed version; неизменность источника/открытого проекта/IDB/outbox при отказе. Только после независимой проверки gate расширяется до 3 отдельным H-пакетом.

## 3. Точный предлагаемый persisted v3-контракт

```ts
export interface ProcessContainer {
  id: string;
  title: string;
  parentContainerId: string | null;
  memberEntityIds: string[];
}
export interface ProcessHierarchy {
  containers: ProcessContainer[];
}
// Только ProcessSheet schemaVersion=3:
// hierarchy?: ProcessHierarchy;
```

- `memberEntityIds` — только непосредственные IDs существующих `WorkstationGroup` либо самостоятельных производственных `ProcessNode`, исключая `step`, `ref`, `warehouse`, `output`. Шаги включаются через собственную группу; внешние склад/выпуск и navigation refs остаются на корне. Контейнеры входят друг в друга только через `parentContainerId`, не через members.
- Виртуальный корень листа объединяет все root-контейнеры и неназначенные сущности; это одно дерево с неперсистентным корнем. Допустимы несколько root-контейнеров. Не требовать, чтобы каждая станция была назначена.
- Entity состоит непосредственно максимум в одном контейнере; транзитивные descendants — объединение непосредственных entities и дочерних контейнеров без повторений. Нельзя подменять `stationGroupId` членством в контейнере.
- IDs непустые, <=64 символов, уникальны в пределах листа также относительно nodes/groups/edges/stickies; title 1–200 символов. Нет дубликатов members, неизвестных ссылок, self-parent, циклов или пересечения membership. Каждый существующий контейнер содержит хотя бы одну производственную entity непосредственно или через потомков. `hierarchy` отсутствует — допустимый старый/плоский вид; явный `containers: []` отвергается, а не тихо удаляется.
- Технические bounds: <=1000 контейнеров, глубина <=32, суммарное непосредственное membership <=6000 и не больше числа допустимых entities; действующий лимит JSON 2 МБ не увеличивается. Дерево хранится плоским, без рекурсивного JSON и дублирования потомков.
- Нет собственного `x/y/w/h`, ports, метрик и collapsed/focus в persisted H1. Геометрия выводится из descendant geometry, focus/viewport — состояние UI с ключом owner/project/sheet. Имена/порядок контейнеров не влияют на производственный порядок.

Новый чистый `frontend/src/hierarchy/validation.ts` возвращает `HierarchyValidationResult { isValid: boolean; diagnostics: HierarchyDiagnostic[] }`. У diagnostic есть `code`, `messageRu`, `fieldPath`, `entityIds`; коды: `HIERARCHY_INVALID_STRUCTURE`, `HIERARCHY_DUPLICATE_ID`, `HIERARCHY_PARENT_CYCLE`, `HIERARCHY_DANGLING_REFERENCE`, `HIERARCHY_DUPLICATE_MEMBERSHIP`, `HIERARCHY_EMPTY_CONTAINER`, `HIERARCHY_LIMIT_EXCEEDED`. Engine не импортирует feature/UI. Некорректная H запрещает её применение/сохранение и даёт явный плоский recovery-view; это не основание выдумать цикл/ошибку физического DAG или обнулить его результаты. Backend проверяет те же инварианты и возвращает 422 с путём поля.

## 4. Cut и граничные порты: derived, без новой физики

```ts
export type HierarchyFocus =
  | { kind: 'sheet' }
  | { kind: 'container'; containerId: string }
  | { kind: 'group'; groupId: string };

export interface BoundaryPort {
  id: string;
  ownerKind: 'container' | 'group';
  ownerId: string;
  direction: 'in' | 'out';
  edgeId: string;
}
export type HierarchyEndpoint =
  | { kind: 'entity'; entityId: string }
  | { kind: 'port'; portId: string };
export interface HierarchyMaterialLink {
  edgeId: string;
  from: HierarchyEndpoint;
  to: HierarchyEndpoint;
}
export interface HierarchyProjection {
  isValid: boolean;
  focus: HierarchyFocus;
  entities: Array<{ id: string; kind: 'container' | 'entity' | 'step' }>;
  ports: BoundaryPort[];
  materialLinks: HierarchyMaterialLink[];
  stepDependencies: Array<{
    id: string; fromStepId: string; toStepId: string;
    source: 'explicit' | 'implicit';
  }>;
  edgeCoverage: Array<{
    edgeId: string;
    visibility: 'visible' | 'internal' | 'outside' | 'navigation' | 'invalid';
  }>;
  diagnostics: HierarchyDiagnostic[];
}
```

Чистый `projectHierarchy(sheet, focus: HierarchyFocus): HierarchyProjection` живёт в `frontend/src/hierarchy/projection.ts`; `features/editor/hierarchyModel.ts` — UI-adapter, не новый канонический граф. Projection содержит focus, видимые IDs/виды containers/entities/steps, `ports`, `materialLinks`, отдельные step dependencies и классификацию **каждого** исходного edgeId как `visible | internal | outside | navigation | invalid`. Отказ/неизвестный focus диагностируется без мутации. Для одинакового входа порядок — стабильное сравнение ID, не locale/случайность.

1. Для контейнера C определить множество S(C) всех транзитивных производственных leaves. Ребро e входит в cut, если ровно один endpoint в S(C). `from outside/to inside` → `in`, обратное → `out`. Для группы S(G) = `{groupId}`: текущие material edges указывают на группу/standalone, не на step.
2. Ровно один порт на `(ownerKind, ownerId, direction, edgeId)`. ID: `'hport:' + JSON.stringify([ownerKind, ownerId, direction, edgeId])`, без неоднозначной конкатенации. Не сохранять его в `ProcessEdge.from/to` или JSON документа. Несколько границ одного потока имеют разные ports, но всегда **тот же edgeId**.
3. На root видны root-контейнеры и entities вне них. Внутри C видны непосредственные child-контейнеры и member entities; входящие/исходящие потоки доходят до производных ports границы C. Ребро между видимыми блоками отображается однажды, с собственным edgeId, даже при параллельных потоках между теми же блоками. Поля batch/transport/capacity/ресурс и Q0 history читаются по исходному edgeId, а не копируются в порт.
4. Internal edges скрываются только как внутренняя детализация текущего collapsed-блока и остаются в edge classification. Outside edges не превращаются в потоки текущего focus. `ref`-связи — navigation; invalid endpoints — issue с исходным ID. Ничего не склеивается в «общую стрелку» без сохранения отдельных потоков.
5. На focus группы видны её steps и существующий **локальный** порядок `dependsOnStepIds`/`stepNo` (отсутствует ≠ явное `[]`). Их визуальные dependency-links имеют отдельные derived IDs и не выдаются за `ProcessEdge`. Material ports остаются на границе РМ с подписью «Действие-получатель/отправитель не задано»; не привязывать их к первому/последнему шагу. Компонент, его количество и потребляющее действие — будущий M.
6. Контейнер может объединять несмежные leaves. При сворачивании валидного DAG его quotient-view способен визуально содержать цикл (A,C внутри; B снаружи; A→B→C). Это не цикл исполнения: сохранить оба cut-ребра и дать пояснение/раскрытие. Не удалять ребро, не соединять endpoints напрямую и не вводить новую бизнес-валидацию «процесс обязан быть convex».
7. Один и тот же projection используется схемой/КПСЦ. Агрегаты только из уникальных descendant leaves; H1 не вводит новый финансовый итог. Раскрытие/назад/фокус никогда не вызывает сохранение, undo-команду или DES mutation.

## 5. Версии, миграция, hash и старые runs

После принятия root предлагаются `CURRENT_SCHEMA_VERSION=3`, `CURRENT_ENGINE_VERSION='2.2.0-provisional'` (поддержка нового input envelope; семантика DES/Q0 не меняется). Отдельная schema H1 не резервирует поля M/BOM/unknown и не принимает весь proposal §6–7.

- **Миграция editable document:** явные цепочки legacy/v1→2→3 и 2→3; 3→3 no-op; future>3 и malformed/mixed версии — fail closed. Для v3 проект и все sheets имеют 3. Переход 2→3 меняет только schema labels; `hierarchy` не синтезируется, IDs/количества/времена/dependencies/цены/невалидные черновые значения сохраняются. Existing v1-defaults остаются только частью legacy migration, не поводом заполнить неизвестные B2-данные.
- **Старые editable локальные/серверные записи:** миграция на копии при открытии, без автоматического PUT/смены serverVersion. До первого изменения сохраняются исходный server version и unsent/outbox operation identity; первый save записывает полный v3 проект одной OCC-операцией. Миграция existing pending проекта выполняется атомарно с его project+outbox, не теряя earliest expectedServerVersion; не создавать двойной outbox. Неподдержанная запись не перезаписывается. IndexedDB physical version остаётся 1: stores/keys не меняются.
- **Hash:** явная calculation-проекция `computeInputHash` по-прежнему включает schema/engine versions, но **не включает** `hierarchy` и UI focus. При одной версии создание/rename/reparent/membership/dissolve/раскрытие H дают тот же inputHash, normalized graph и числовой результат. Сам переход schema2/engine2.1→schema3/engine2.2 ожидаемо даёт другой hash: пересчитать analysis и не переатрибутировать старый. Исходные v2 fixtures не переписывать ради нового digest: читать через явную migration fixture-path и отдельно хранить legacy goldens.
- **Новые snapshots:** `runToDto` требует current analysis/schema/hash как сейчас, сохраняет точный v3 `input_snapshot` с hierarchy; Q0 compaction остаётся прежним. Снимок фиксируется по текущей durable project revision и whole-sheet snapshot, а не только inputHash: H может измениться без изменения calculation hash.
- **Исторические snapshots:** split read DTO от current-create validation. Схемы input snapshots 2 и 3 читаются по discriminator, исходные engineVersion/schemaVersion/hash/summary остаются неизменными; old schema2/engine2.0/2.1 не переводятся в 3 на GET, не получают новые ports/history и не считаются повторно рассчитанными. Повторный расчёт — явное создание нового editable сценария/нового run. Не записывать мигрированные данные поверх сохранённого run. Неизвестный future snapshot — недоступен для исполнения, исходные данные сохраняются для чтения метаданных/экспорта без приведения к v3.

## 6. Backend DTO и хранение без потерь

1. `ProcessSheetV2` остаётся точным старым DTO; `ProcessSheetV3` добавляет optional hierarchy, `extra='forbid'`; tagged union по `schemaVersion`. Для editable REST envelope принять schema_version 2/3 при совпадении всех sheets; новая create-empty/клиент пишет 3. На import/PUT никогда не принимать hierarchy под v2 или mixed parent/sheet versions. Если прежнее имя `ProcessSheet` станет union alias, все runtime-вызовы `ProcessSheet.model_validate(...)` заменить общим `TypeAdapter` validator, а не вызывать метод на union; это касается seed, sheet_document и run input validation.
2. `Project.schema_version` при создании задаётся явно из incoming canonical document/new default, не остаётся случайным default=2. `sheet_record` добавляет `hierarchy` в `graph_jsonb` **только когда поле присутствует**; `sheet_document` сохраняет отсутствующее/существующее поле и discriminator. Не заменять whitelist на бесконтрольный dict.
3. Проверки дерева/limits/membership симметричны FE; IDs контейнеров не входят в executable adjacency, сравнение/валидность производственного графа остаётся прежним. Проект/листы сохраняются атомарно с прежним OCC/team lock/RBAC; loss/runs остаются отдельными сущностями.
4. После v3-save старый клиент не вправе заменить проект v2-документом даже с актуальным expected_version: явная 422 `UNSUPPORTED_SCHEMA_VERSION` с полем `schema_version`; version/project/sheets/losses не меняются. Не молча выкидывать hierarchy ради совместимости. Параллельная обычная старая версия по-прежнему даёт 409.
5. `ShiftRunCreateRequest` проверяет соответствие `schema_version == input_snapshot.schemaVersion` и допустимый known input DTO; read response не наследует требование «только current» и не мигрирует immutable input. В metadata/summary не менять чужую версию. Действующий request-size guard обязателен и для нового поля.
6. SQL layout уже имеет integer schema_version с CHECK >=1 и JSONB graph; для H1 не нужны новый столбец/таблица, массовый data UPDATE или переписывание migrations 0001/0002. Если меняется DB server default новой версии, это отдельная маленькая Alembic metadata migration без обработки старых JSON; иначе current version присваивается приложением явно. Downgrade приложения после первого v3-write не предполагает преобразование в v2: старый version gate должен честно отказать.

## 7. Команды, undo, сохранность и M-RAW

- Pure command layer `frontend/src/hierarchy/commands.ts` принимает current sheet + intent + выданные приложением IDs, возвращает целый candidate либо diagnostics; не меняет input. Минимальные intents: create/rename/reparent контейнер, заменить его непосредственное membership, dissolve контейнер. Reparent проверяет descendants/cycle; dissolve поднимает непосредственные members/child containers к parent (или virtual root), не удаляя производственные entities/edges/steps.
- Apply H-preview проверяет **owner generation + projectId + sheetId + durable localRevision** и повторяет validation на текущем snapshot внутри существующей `repository.mutate`. Только inputHash недостаточно, потому что H исключена из него. Stale/invalid/role-denied apply — ноль частичных изменений.
- Один persisted intent = один `editSheet`, один snapshot undo и один localRevision/outbox update. Undo/redo возвращает точные hierarchy и исходные производственные массивы/IDs. Навигация focus/breadcrumb не создаёт историю. После undo/deletion недоступный focus безопасно переходит к ближайшему существующему предку/root, не редактируя документ.
- Physical delete entity также удаляет соответствующее прямое membership той же командой и явно предлагает dissolve опустевших контейнеров; не оставляет висячих IDs. Копия группы получает новую membership в том же контейнере вместе с новым group ID; whole-sheet copy сохраняет своё дерево целиком (IDs scoped к sheet). Копирование контейнера как дублирование реального подграфа в H1 не поддерживается: не клонировать те же leaves в два родителя. No hidden canonical graph rewrite.
- Текущий **Major M-RAW независим и срочен**: raw `Inspector stationGroupId` на существующем шаге не является H membership. До принятого M-planner запретить неподдержанный raw reassign с объяснением; создание нового шага в выбранной группе остаётся другой операцией. Это containment небезопасной операции, **не сдача M**: один disabled select не выполняет CUST-07/09. H не утверждает переносимость tooling/skill/BOM и не переобъявляет старый measured cycle. Любая M implementation — отдельный контракт после предметных решений, не побочный эффект этого ADR.

## 8. Ограниченные пакеты и зависимость writers

Перед началом root завершает Q0 full-tests/browser gate, принимает/корректирует ADR и фиксирует контракт H отдельным документным коммитом. Ниже — будущие назначения, не уже запущенные работы.

| Пакет | Единственный writer и bounded paths | Выход/зависимость |
|---|---|---|
| V — VERSION | Senior: `frontend/src/types/domain.ts` (только version gate/migration), новый `types/documentVersion.ts`, tests `types/documentVersion.test.ts`; client owner последовательно `api/dto.ts`, `storage/indexedDb.ts`, `store/useProjectStore.ts`, relevant boundary tests | Версии 1/2, future rejection без H; QA/review до v3. Backend owner только целевые negative DTO tests. |
| S — M-RAW containment | Frontend: `features/editor/Inspector.tsx`, `Inspector.test.tsx` | Отдельная срочная ограниченная правка, не H/M реализация. Не писать Inspector параллельно с H-UI. |
| H1 — типы/migration/pure model | Senior: `types/domain.ts`, `types/documentVersion.ts`, `data/defaultConfigs.ts`, новые `hierarchy/{types,validation,projection,commands}.ts`, `hierarchy/*.test.ts`, целевые `engine/hash.ts`/hash+analysis compatibility tests | Принятый v3, tree/cut/command API; engineVersion/metadata adapter и golden compatibility. Single owner domain/hash; никакого M/runtime изменения. |
| H2 — backend persistence | Backend: `schemas/projects.py`, `schemas/runs.py`, новый `schemas/hierarchy.py`, `services/project_service.py`, `seed/defaults.py`, нужные default declarations в `models/tables.py`, `tests/test_hierarchy_and_versions.py` | После H1 frozen types; v2+v3 round-trip, saved-v3 downgrade guard, old runs. New Alembic только если действительно меняется server default; не менять 0001/0002. |
| H3 — client/store integration | Client/frontend: `api/dto.ts`, `api/runDto.ts`, relevant API tests; `storage/indexedDb.ts`, `store/useProjectStore.ts`, `store/__tests__/hierarchyPersistence.test.ts`, migration/IDB tests | После H1/H2 contract agreement: atomic migration/outbox, revision stale guard, undo, snapshots, future rejection. Никаких новых stores/межлистовых транзакций. |
| UX→UI→UX | UX: новый `docs/design/process-hierarchy-flows.md`; UI: новый `docs/design/process-hierarchy-ui.md`; UX независимо принимает второй | После контракта: overview→C→РМ→steps→back, edge inspection и unknown step binding; keyboard/mobile, recovery, no double count. До H4. |
| H4 — UI projections | Frontend: `features/editor/hierarchyModel.ts`, новые `HierarchyNavigation.tsx`, `HierarchyDialog.tsx` и tests; целевые `Canvas.tsx`, `EditorView.tsx`, `Inspector.tsx`, `App.tsx`/stylesheet | После H3 и UX gate. Не пересоздавать edges; схема/КПСЦ/Q0 читают исходный edgeId; persisted wrapper edits через одну команду. Координировать существующего writer App/Canvas. |
| H5 — QA/review | QA: отдельные regression tests и `frontend/e2e/hierarchy.spec.ts`; reviewer read-only | Проверяет фактическое итоговое дерево и результаты; implementation defects возвращает единственному writer. |

H2 может идти параллельно pure H1 только после публикации exact type/validation contract; H3/H4 не должны читать движущиеся DTO. Не расширять пакеты M/B2 под предлогом общей v3 и не начинать всех исполнителей одновременно.

## 9. Приёмка технической H

1. V-gate отдельно проходит known/legacy/future cases и no-write после отказа; старый клиент с этим gate не downgrades будущий документ.
2. Synthetic graph с supplier warehouse → несколькими ветками РМ/AND merge → output имеет persisted process и nested-container. На каждом cut сопоставить точное множество `(edgeId,direction)`, включая параллельные рёбра и вложенные границы; ни один ID не пропадает при edge classification. Проверить nonconvex quotient-view, invalid/navigation links, empty/duplicate/cycle/limits и deterministic no-mutation projection.
3. Root→process→выбранное РМ→его steps→back работает на схеме и КПСЦ; соседнее РМ показывает свои действия. Group ports не прикреплены к случайному действию; scope M явно не заявляется закрытым.
4. В пределах schema3/engine2.2 все операции H и focus дают идентичные calculation hash, normalized graph, DES aggregates/trace/Q0 history, NZP и finance; labels/schema metadata тестируются отдельно. У migration2→3 числовое равенство проверяется при ожидаемо другом versioned hash.
5. Guest save/reload/export/import и team create/PUT/GET возвращают идентичное дерево; pending edits/migration/409 сохраняют local data и earliest expectedVersion. Race stale H-preview, owner switch, checker readonly и offline undo/redo дают целые операции. Исторические schema2 runs и hashes остаются байтово/структурно неизменными по своему исходному DTO; новое сохранение — другой run.
6. После последней правки: целевые unit/component/API/IDB suites, full frontend tests/typecheck/build, backend lint/types/real PostgreSQL integration и browser desktop/mobile/keyboard H-flow. Проверяются новые поля, не только прежняя матрица. Root обновляет статусы только по фактическому выводу; H не означает закрытие M/B2/Q1 или производственную приёмку ФП.

## 10. Альтернативы и последствия

- UI-only `viewLevel`/автоматический wrapper не хранит выбранное дерево и не закрывает H. Повторное использование `stationGroupId` смешивает представление с назначением ресурса. Эти альтернативы отклоняются.
- Cross-sheet executable definitions потребуют revisioned definitions/ports, запрета межлистовых циклов, общего набора ресурсов и project-level atomic history. Это больше необходимой H и нарушает существующую navigation-семантику `ref`; оставить отдельным ADR при реальной потребности.
- Цена same-sheet решения — два графа разной природы: production DAG и дерево отображения. Их раздельные validators/projections, явный version gate и cut-инварианты исключают двойной учёт. Неподтверждённые предметные правила это решение не разрешает.
