# VERSION: preimplementation audit editable boundaries

**Актуальный статус на 2026-12-03:** frontend VERSION и backend run-create APPROVED; V-R01 закрыт повторным review35/35, backend32/32. M-RAW одобрен только как containment. Первые разделы ниже — сохранённая история находок, актуальные verdict находятся в датированных разделах в конце. Полные root gates и браузерные результаты записаны отдельно в PROGRESS.

Дата: 2026-12-02. Scope назначен root. Это read-only аудит границ и план проверок до интеграции VERSION, а не review незавершённой работы архитектора. Единственная запись reviewer — этот отчёт.

Основание: ADR-0006 §2 — самостоятельный gate VERSION. H, schema v3 и остальные proposals ADR не приняты этим аудитом. Миграционный gate в `domain.ts` уже появляется в параллельной работе архитектора; его текущая незавершённая реализация здесь не оценивается.

## Подтверждённые незакрытые границы

### V-B01 · Major: REST decode/encode пропускает future/mixed editable document

**Места:** `frontend/src/api/dto.ts:83–97`.

`projectFromDto` проверяет отдельные поля envelope, losses и active-sheet identity, затем копирует `schema_version` и клонирует все sheets без version preflight. DTO с root3/sheets3 либо root2/вторым sheet3 проходит эту границу при остальных пригодных полях. `projectToUpdateDto` аналогично клонирует sheets и готовит UPDATE payload без проверки версии.

**Минимальное исправление:** общий `assertSupportedDocumentVersions` до clone, с wire-adapter `{ schemaVersion: dto.schema_version, sheets: dto.sheets }` после минимальной проверки пригодности envelope. Outbound проверяет канонический project целиком. Не ограничиваться active sheet и не подменять неизвестную версию текущей. Обычные format errors остаются для структурно непригодного envelope. Preflight не заменяет остальные существующие проверки.

### V-B02 · Major: отдельный CREATE import обходит UPDATE encoder, API catch теряет VERSION

**Места:** `frontend/src/api/client.ts:119–126,162–171`.

`createProject(name, initialDocument)` самостоятельно делает `structuredClone` и POST, не вызывая `projectToUpdateDto`. Проверка только в `dto.ts` этот outbound-путь не закрывает. Кроме того, catch вокруг `projectFromDto` превращает новую типизированную VERSION-ошибку в generic invalid-response; путь поля и русское объяснение не доходят до вызывающего кода.

**Минимальное исправление:** проверять initialDocument до clone/POST; отдельно пропускать `UnsupportedSchemaVersionError` через decode catch GET/CREATE/UPDATE, сохраняя прежнюю обработку остальных невалидных ответов. Root потребуется разрешить малую сопутствующую правку `client.ts`, если эта граница включена в интеграцию. Серверный отказ не заменяет frontend gate до исходящего запроса.

### V-B03 · Major: неизвестная локальная запись может быть перезаписана поддерживаемой

**Места:** `frontend/src/storage/indexedDb.ts:56–64,70–89`; связанный caller — `frontend/src/store/useProjectStore.ts:261–272`.

`loadOwner` возвращает все документы без preflight. `mutate` передаёт существующий документ callback без проверки, затем проверяет только ownership/operation keys. Конкретный destructive-путь: в `projects[owner,id]` лежит future-document без outbox; приходит поддерживаемый server-project с тем же ID; `openProject` клонирует вход и `mutate` заменяет локальный document. Даже gate только на `next.project` это не остановит.

**Минимальное исправление:** внутри уже существующей readwrite transaction проверить `current.document` **до вызова update callback**, затем проверить `next.project` до первого `projects.put` и до удаления прежних outbox. Ошибка должна abort существующей транзакции, сохраняя document, outbox, lossGenerations и остальные stores. `commit` наследует gate через `mutate`. `loadOwner` не должен публиковать unsupported document как editable.

### V-B04 · Major: templates — самостоятельная editable read/write граница

**Места:** `frontend/src/storage/indexedDb.ts:112–116`.

`putTemplate` пишет любой ProjectDocument, `getTemplate` возвращает его без version preflight. Если добавить проверку только project store, template-путь останется обходом. При замене template с тем же ключом проверка только нового значения также позволит затереть future template поддерживаемым документом.

**Минимальное исправление:** gate на возвращаемом template и на новом документе до записи; replacement проверяет также существующий template в одной транзакции. Никакой автоматической миграции/удаления неизвестного template. Явные пользовательские команды удаления owner/project не следует превращать в автоматический recovery.

### V-B05 · Major: store доверяет editable snapshots и gateway responses

**Места:** `frontend/src/store/useProjectStore.ts:158–165,191–218,243–272,275–310,376–410,422–458,560–601`.

Initialize помещает `loadOwner`-данные в editable state и передаёт в analysis. `openProject` принимает ProjectDocument напрямую. Любой `editSheet`/addSheet callback способен создать mixed/future sheet. Sync и conflict resolution получают ProjectDocument через injected gateway, а ответ может заменить локальный snapshot и снять точную outbox operation. Проверка только JSON import или только реального ApiClient не закрывает эти paths.

**Минимальное исправление:** проверять incoming editable project перед клонированием/publication; общий repository pre/post mutation gate защищает все persistent callbacks, включая undo, sheet operations и loss-only изменения. Дополнительно проверять gateway project сразу после GET/UPDATE и до ack/reconcile/conflict merge. Unknown response не должен снимать outbox, менять idempotency/expectedServerVersion/history/current project или уходить в overwrite/fork. Не ограничивать gate только UPDATE_PROJECT: даже подготовка SAVE_LOSS сейчас записывает `submitted:true` в родительскую project/outbox transaction.

### V-B06 · Major для recovery UX: initialize error остаётся вне рабочего error UI

**Места:** `frontend/src/store/useProjectStore.ts:243–258`; `frontend/src/store/useAuthStore.ts:33–42,122–125`; `frontend/src/App.tsx:45,128–140,210,217`.

Initialize сохраняет failure в `state.error`; auth owner-change ловит её в `auth.error` асинхронно. В рабочем App выводится собственная строка `error`, а не store/auth error. Поэтому простое добавление throw в loadOwner может выглядеть как пустой список проектов. Для authenticated route эффект App:133 способен повторно запрашивать проект с тем же ID; current-record gate V-B03 обязателен, чтобы такой recovery-fetch не затёр неподдерживаемую запись.

**Минимальное исправление:** показать явный VERSION recovery error/недоступность записи через существующую область ошибок и исключить автоматическую замену неподдерживаемой записи. Root потребуется ограниченная UI/error-route правка либо transient recovery contract; показывать пустой список как успешное восстановление нельзя. При смене owner прежний UI по-прежнему очищается ради изоляции; нельзя сохранять чужой workspace на экране под видом recovery.

## Политика локального отказа без destructive migration

1. Физическую версию IndexedDB1/stores/keys не менять. Не выполнять UPDATE labels, PUT, deleteProject/deleteOwner/clear-store при чтении неизвестного документа.
2. Самый малый безопасный вариант `loadOwner`: проверка каждого документа и типизированный отказ всего snapshot с явной recovery error; содержимое всех локальных записей остаётся нетронутым. Если нужны доступные supported sibling-проекты того же owner, возвращать transient issues/blocked project IDs и supported subset, исключая связанные unsupported outbox только из **in-memory sync**, но не удаляя их из IDB. Не делать молчаливый skip без ошибки.
3. Для same-owner failed open/import/edit/sync сохранить текущий открытый supported проект, историю и durable outbox. Не назначать новый activeProjectId до успешного gate/transaction. При owner switch прежнее содержимое не показывать.
4. При supported legacy missing/v1 использовать существующую явную миграцию на копии. Version preflight сам по себе не является миграцией/default normalization. Он должен пройти до clone; принятие legacy не разрешает отправить non-v2 server payload или автоматически переписать локальные записи.
5. Historical `listDraftRuns`, GET run/input_snapshot/summary не проводить через editable migration/current-version rewrite. `putDraftRun` (`indexedDb.ts:96–102`) должен как минимум не создавать новый draft под неподдерживаемым editable parent project; существующие historical snapshots должны остаться читаемыми и неизменными. Не изобретать root envelope из historical run для его переписи.

## Предлагаемые регрессии для реализации root

- **DTO/API:** пригодный root3/sheets3; root2 с future на втором листе; обе mixed-комбинации; null/string/0/fractional versions. Проверить typed code/path/receivedVersion, неизменность raw и отсутствие clone/transport до отказа. GET/CREATE/UPDATE сохраняют VERSION, outbound create-import и update делают ноль fetch при отказе. Существующие malformed-response и исторические run tests остаются.
- **IDB raw-seeded future:** записать raw запись напрямую в fake IndexedDB, поскольку guarded repository уже не позволит создать её. Отдельно future project с пустым outbox и с pending UPDATE/SAVE/DELETE; root2 со вторым future sheet; future template. Reopen, load/read/mutate/commit/replace-template должны отказать без изменения исходных record/outbox/lossGenerations. Проверить, что callback на unknown current вообще не вызван.
- **IDB proposed mutation:** начать с supported проекта, callback создаёт mixed sheet/schema. Проверить rollback и ноль удаления старых outbox; затем reopen и сравнить raw stores, а не читать запрещённую запись через guarded loader. Повторить same project/template/run IDs для guest, другого пользователя той же команды и другой команды.
- **Store:** failed direct open сохраняет прежний active/history/state/IDB; same-ID supported open не заменяет raw-seeded future local record; initialize unknown не вызывает analyzeSheet на нём и завершает loading с явной ошибкой; edit/add/undo не записывают mixed version. Не считать очищение UI при реальной смене owner потерей/разрешением показать чужой проект.
- **Sync/conflict:** fake gateway GET/UPDATE возвращает future/mixed document; verify no publication, no ack/removal/rekey/rebase изначальной outbox, no overwrite/fork/server replacement, no submitted-flag write на unknown local parent. Сохранить conflict, OCC, owner-generation и lost-response regressions.
- **UI:** raw-seeded future local record → guest/auth initialize показывает VERSION recovery, не пустой успешный список; импорт future при уже открытом supported проекте не меняет route/project/history/outbox, исходный файл не выдаётся как исправленный экспорт. Поддерживаемый другой owner продолжает открываться.

Рекомендуемые существующие test targets: `api/__tests__/applicationEndpoints.test.ts`, `client.regression.test.ts`, `storage/__tests__/indexedDb.test.ts`, `indexedDb.regression.test.ts`, `store/__tests__/projectLifecycle.test.ts`, `projectSync.regression.test.ts`, `store_and_sync.test.ts`; дополнительные VERSION suites можно сгруппировать рядом. После реализации reviewer отдельно перечитает diff и выполнит релевантные suites с одним worker.

## Фактические действия этого аудита

Прочитаны ADR-0006 §2, DTO/client, IndexedDB, store initialize/open/edit/sync/conflicts, import/export и error propagation. Код и тесты не менялись, новые агенты/процессы не создавались; тесты, full suite, build, browser, restart и commit не запускались. Точные номера строк относятся к прочитанному состоянию до интеграционных правок root.

## Независимый review реализации VERSION · 2026-12-02

**Вердикт: CHANGES_REQUESTED — один подтверждённый Major, V-R01.** Предыдущие V-B01–V-B06 — исторический preimplementation audit. Основные интеграционные guards теперь присутствуют: domain preflight до clone, DTO/API encode/decode и typed error propagation, current/next IDB project checks, template current check, store publication/gateway checks, отдельный VERSION branch без sync ack и видимое recovery объяснение. Новая schema3/H или смена engine version не вводились.

### V-R01 · Major: template argument может стать future после preflight и до записи

**Файл:** `frontend/src/storage/indexedDb.ts:118–124` (состояние первого review реализации).

`putTemplate` проверяет переданный `document` на строке119, затем `await tx.store.get(...)` на строке122 отдаёт управление вызывающему коду. До `put` тот же mutable object повторно не проверяется и не фиксируется копией. Caller может изменить его root/sheet version во время этого await. Запись завершается успешно и сохраняет unsupported document; при существующем ключе он заменит прежний supported template.

**Точный repro:**

```ts
const input = supportedProjectV2;
const pending = repository.putTemplate('guest', 'template', input);
input.sheets[0].schemaVersion = 99;
await pending;
// Raw IndexedDB: templates[['guest','template']].document.sheets[0].schemaVersion === 99.
```

Независимо воспроизведено на фактических текущих `indexedDb.ts`/`documentVersion.ts` и `fake-indexeddb` в отдельном Node-процессе. Для исполнения TypeScript удалён в памяти штатным Node `stripTypeScriptTypes`, заменена только module-обвязка, исходные функции не менялись; файлов/проектной сборки не создавалось. Фактический stdout: `{"saveResolved":true,"storedSheetVersion":99}`. Node отдельно выдал штатное ExperimentalWarning для stripTypeScriptTypes. Предварительная попытка через TypeScript7 compiler API не исполнила repro из-за отсутствующего runtime API; успешное воспроизведение выше выполнено нативным Node parser.

**Минимальное исправление:** сохранить current-template preflight, затем повторить `assertSupportedDocumentVersions(document)` непосредственно перед `tx.store.put`, без await между проверкой и put. Альтернатива — синхронно проверить и клонировать аргумент до первого await и записывать только эту проверенную копию. При отказе транзакция должна сохранить существующий template.

**Нужная регрессия:** начать `putTemplate` с v2, синхронно изменить root или sheet version после получения Promise, до его завершения; новый unsupported template не появляется, прежний supported template по тому же ключу остаётся неизменным. Source object не переименовывается/нормализуется. Проверить обе ветки — новый ключ и replacement.

### Независимые проверки реализации

Из `frontend` реально выполнено:

```text
npm test -- src/types/documentVersion.test.ts src/engine/__tests__/defaultConfigs.test.ts src/store/__tests__/documentVersionBoundaries.test.ts src/api/__tests__/applicationEndpoints.test.ts src/api/__tests__/client.regression.test.ts src/api/__tests__/runBufferHistory.test.ts src/storage/__tests__/indexedDb.test.ts src/storage/__tests__/indexedDb.regression.test.ts src/store/__tests__/store_and_sync.test.ts src/store/__tests__/projectSync.regression.test.ts src/store/__tests__/lossConflictResolution.test.ts src/app/documentVersionRecovery.test.tsx src/features/editor/Inspector.test.tsx src/app/inspectorDraftScope.test.tsx --maxWorkers=1
```

Фактический результат: **14 test files passed, 203 tests passed**, exit0, 5,30с. Существующие tests гонку V-R01 не покрывают. Полный suite/typecheck/build/browser/restart/commit и новые агенты не запускались. Проверенный diff whitespace — exit0. Production/test files reviewer не изменял.

### M-RAW containment — отдельный verdict

**APPROVED как временное ограничение опасной операции, не как завершение M.** В `frontend/src/features/editor/Inspector.tsx:1,7` добавлен стабильный `useId` для связанного объяснения; selector текущего `stationGroupId` всегда disabled и его unsafe onChange handler удалён. Поэтому интерфейс не сохраняет новый стол без проверки dependencies/tooling/measured cycles. Другие поля шага не переписаны.

Прочитаны две новые Inspector-регрессии для editable/readOnly с сохранением assignment и исходного документа; они вошли в независимый запуск203tests вместе с реальными App inspector-draft guards. Подтверждённых дефектов этого ограниченного containment diff не найдено. M/safe move остаётся самостоятельной незавершённой задачей.

## Повторный review после V-R01 · 2026-12-03

**Актуальный вердикт VERSION: APPROVED.** Этот verdict заменяет предыдущий `CHANGES_REQUESTED` реализации: V-R01 закрыт. Других открытых Blocker/Major/Minor по ранее проверенному scope нет.

Перечитан окончательный `frontend/src/storage/indexedDb.ts:118–130`. Preflight существующего template сохранён; после `await tx.store.get` на строке124 повторно проверяется именно переданный candidate, непосредственно перед `tx.store.put`, без промежуточного await. Если caller успел изменить root/sheet version, ошибка прерывает transaction до записи, существующий template остаётся нетронутым.

Перечитаны новые parameterized-регрессии `frontend/src/store/__tests__/documentVersionBoundaries.test.ts:38–50`: candidate становится sheet99 после вызова putTemplate; обе ветки — новый ключ и replacement — ожидают typed VERSION rejection и проверяют raw IndexedDB. Это воспроизводит ранее подтверждённый race и защищает исправление. Guard не меняет исходный candidate и не нормализует его версию.

После финального изменения reviewer независимо выполнил из `frontend`:

```text
npm test -- src/store/__tests__/documentVersionBoundaries.test.ts src/storage/__tests__/indexedDb.test.ts src/storage/__tests__/indexedDb.regression.test.ts --maxWorkers=1
```

Фактический результат: **3 test files passed, 35 tests passed**, exit0, 692мс. Whitespace-проверка изменённых storage/boundary files — exit0. Предыдущие203tests остаются доказательством review до этой локальной правки; текущий запуск35tests подтверждает финальную guard/regression-итерацию, но не заявляет повтор всего предыдущего набора.

M-RAW containment verdict **APPROVED** сохраняется отдельно: по сообщению root его два production/test файла после предыдущего review не менялись; настоящая повторная проверка ограничена V-R01. Это по-прежнему временное безопасное отключение unchecked move, не реализация полной M/safe-move функции.

Reviewer изменил только этот отчёт. Full suite, build, browser, restart, commit и новые агенты в повторной проверке не запускались; последующие общие gates выполняет root.

## Backend run-create VERSION · независимый review 2026-12-03

**Вердикт: APPROVED** для двух переданных файлов: `backend/app/schemas/runs.py` и нового `backend/tests/test_document_version_rejection.py`. Подтверждённых Blocker/Major/Minor в этом diff не обнаружено. Frontend VERSION и M-RAW в этой итерации не переоценивались.

### Source review

- `runs.py:48–56` проверяет сырую outer `schema_version` до Pydantic coercion для **точного** create-класса. Строка `"2"`, bool, null, нецелые/future/иные версии не превращаются в допустимую2. Числовая2.0 равна2 и допустима как та же JSON numeric version; True/False хотя и являются Python int subclasses, не равны2 и guard не обходят.
- Outer version сверяется с исходной `input_snapshot.schemaVersion`. Для malformed/missing/non-dict snapshot сохраняются существующие field validation и `ProcessSheet.model_validate` в after-validator; поддерживается только snapshot2. Новый код читает поля, не переименовывает metadata и не нормализует исходный snapshot.
- Identity-условие `cls is ShiftRunCreateRequest` не применяется к наследующему `ShiftRunResponse`. Поэтому ранее сохранённый outer schema_version, в том числе исторически допущенное несовпадение outer3/snapshot2, остаётся читаемым. Существующая проверка содержимого snapshot и остальные privacy/size/decimal guards не ослаблены. POST route действительно использует точный create-класс, клиент не может выбрать response subclass для обхода.
- Сопутствующее чтение существующих patterns/route/service подтвердило, что rejected create не доходит до add/flush/commit run-service. Новые тесты не ограничиваются status assertion: они предварительно создают валидные project+второй sheet+loss+run через authenticated API, затем меняют только проверяемую версию и сравнивают project detail, project list, losses и runs до/после. Positive engine2.0/2.1 cases проходят с201; отдельный response test проверяет historical metadata/hash/input.

### Фактический независимый запуск

Прочитаны relevant security/Postgres skills и conftest с отдельной случайной schema на каждый integration case. Использован существующий тестовый PostgreSQL по `127.0.0.1:55440` из `docker-compose.test.yml`, с его default-expanded test database/user/password через environment. URL/пароль в отчёт не копируются.

Первый sandboxed запуск остановился до PostgreSQL из-за TCP `Operation not permitted`: **1 passed, 31 setup errors**, exit1. Это ограничение среды, не результат поведения API. После разрешённого sandbox escalation повторён только тот же новый файл; сокращённый output дополнительно маскировал пароль:

```text
.venv/bin/python -m pytest -q --tb=short tests/test_document_version_rejection.py
# cwd: backend; TEST_DATABASE_URL настроен только в environment дочернего процесса.
................................                                         [100%]
32 passed in 12.42s
```

Фактический итог повторного запуска: **32 passed**, exit0, без skips. Конфигурация conftest создавала/удаляла только собственные случайные schemas; reviewer не перезапускал, не пересоздавал и не сбрасывал сервисы/базу. `git diff --check` по двум backend-файлам — exit0.

Production/test files reviewer не изменял. Full backend suite, build, browser, commit и новые агенты не запускались. Полный backend gate остаётся за root.
