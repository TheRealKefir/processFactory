# OCC hardening: durable loss generations and coalesced failure handling

**Статус:** архитектурное решение для review root; production-код этим документом не изменяется.

**Область:** два дефекта внутри уже принятого in-flight guard для клиентского
`UPDATE_PROJECT` и независимых `SAVE_LOSS`/`DELETE_LOSS`. API, PostgreSQL,
доменный `ProjectDocument` и IndexedDB object-store schema не меняются.

## Что доказано воспроизводителями

Независимый аудит после `af6d1c5` подтвердил, что прежние гонки с уже принятым
вариантом карточки исправлены, но остаются две отдельные границы:

1. `UPDATE_PROJECT` или `SAVE_LOSS` отправлен с базой `expectedServerVersion=v`,
   затем пользователь меняет тот же проект/UUID карточки до ответа. Ответ `409`
   относится к отправленной операции, но текущая coalesced операция имеет новый
   `localRevision` и `idempotencyKey`. Текущий guard игнорирует ответ, оставляет
   новую операцию `pending`, а autosync повторно отправляет её без явного решения.
   Это silent retry и потеря конфликта. Аудит: `/tmp/loss-coalesced-409-audit.mjs`.
2. Проектный UPDATE начал с отсутствующей карточкой UUID `x` и захватил
   `losses=[]`. Пока ответ задержан, другая вкладка создала `x`, получила
   конфликт, а затем явно приняла серверное удаление и убрала локальную карточку.
   Поздний UPDATE всё равно содержит `x`; content-only merge видит одинаковое
   отсутствие в request/current и восстанавливает устаревший `x`. Это absence ABA.
   Аудит: `/tmp/loss-absence-aba-audit.mjs`.

Текущий набор unit/regression-тестов не опровергает эти случаи: исходный целевой
набор проходит, но оба независимых воспроизводителя завершаются успешным
assertion дефекта. Исправление должно сохранять уже принятые гарантии:
проектный OCC и карточечный OCC остаются раздельными, другие очереди не теряются,
а GET/сеть не выполняются внутри IndexedDB-транзакции.

## Решение A: поколение ресурса в существующей записи проекта

В `ProjectRecord` добавить необязательный внутренний sidecar:

```ts
type LossGenerationMap = Record<string, number>;

interface ProjectRecord {
  ownerKey: OwnerKey;
  id: string;
  document: ProjectDocument;
  lossGenerations?: LossGenerationMap;
}
```

Это локальная служебная метаинформация. Она не является полем
`ProjectDocument`, не проходит через `ApiClient`, JSON export/import, Pydantic
DTO или backend schema. Старые записи без sidecar читаются как `{}`; миграция
версии IndexedDB не нужна. Запись sidecar выполняется в том же `readwrite`
transaction, что и документ и outbox.

Поколение — целое неотрицательное число для каждого UUID карточки. Отсутствие
ключа эквивалентно `0`; tombstone — это ключ с последним поколением при
отсутствующей карточке. `bumpLossGeneration(map, id)` увеличивает число ровно
на один с проверкой `Number.isSafeInteger`; переполнение должно быть явной
ошибкой, а не rollover в ABA.

### Контракты storage

`ClientRepository` расширяет внутренние контракты без изменения публичной
доменной модели:

```ts
interface ProjectSnapshot {
  project: ProjectDocument | undefined;
  operations: OutboxOperation[];
  lossGenerations: LossGenerationMap;
}

interface ProjectMutation {
  project: ProjectDocument;
  operations: OutboxOperation[];
  // Optional for source compatibility with existing repository tests/callers.
  // Repository preserves the current map when omitted.
  lossGenerations?: LossGenerationMap;
}

interface OwnerSnapshot {
  projects: ProjectDocument[];
  outbox: OutboxOperation[];
  lossGenerations: Record<string, LossGenerationMap>;
}
```

`mutate` нормализует legacy/invalid absence sidecar в пустую map, передаёт её
callback и атомарно сохраняет `next.lossGenerations ?? before.lossGenerations`.
`commit` получает необязательную map, но при замене существующего проекта без
нее сохраняет старую map; новый проект начинает с `{}`. `loadOwner` возвращает
копии map по `project.id`, чтобы `resolveConflict` мог захватить их до GET.
Удаление проекта/owner удаляет map вместе с существующей записью.

Sidecar нельзя хранить только в Zustand: два `ClientRepository` на одной БД
должны видеть одно поколение. Все сравнения и bump выполняются внутри callback
`mutate`; сеть остаётся снаружи транзакции.

## Когда поколение увеличивается

Поколение отражает локальное семантическое решение по UUID, а не только отличие
JSON. Поэтому одинаковое содержимое после явного решения тоже получает новый
номер.

| Путь | Действие с `lossGenerations` |
|---|---|
| `saveLoss` | bump целевого UUID до создания/замены `SAVE_LOSS`; даже повторное сохранение того же JSON bump-ится. Другие UUID не затрагиваются. |
| `deleteLoss` | bump UUID, включая удаление карточки, которая уже отсутствует локально, если действие дошло до durable mutation; сохраняется tombstone. |
| `sync()` preparation | Не bump-ить. Захватить deep clone map из того же `ProjectSnapshot`, из которого взят отправленный документ/operation. |
| успешный `SAVE_LOSS`/`DELETE_LOSS` ack | Не bump-ить второй раз: операция уже получила поколение при локальной записи; сохранить актуальную map. |
| ошибка/409/PUT404 | Не bump-ить. Перевести подходящую текущую операцию в conflict по правилам ниже; map остаётся у последнего локального решения. |
| `loadLossConflict` | Не bump-ить: preview не является решением и не меняет durable snapshot. |
| `resolveLossConflict` | Bump целевого UUID ровно один раз внутри финальной mutation, для `server`, `overwrite` и `recreate`, даже если выбранное содержимое байтово равно прежнему. |
| `resolveConflict` проекта | Захватить map до GET. При принятии результата bump-ить UUID, чьё durable состояние меняется или явно принимается (`server` — все UUID, затронутые принятым snapshot, включая удалённые; `overwrite`/`fork` — только реально заменённые/принятые UUID). UUID с текущей pending/conflict-операцией сохраняется по reconcile и получает bump только если его состояние/решение действительно изменено. |
| `openProject`/server commit/import | Preserve existing map при том же локальном проекте; для нового проекта создать `{}`. Это загрузка базового snapshot, не локальное решение, поэтому автоматически bump-ить все карточки нельзя. |

При `resolveConflict` изменение map и документа должно происходить в одной
`repository.mutate`. Если поколение изменилось в другой вкладке после preview,
существующий local-revision guard отклоняет устаревшее решение; mutation не
частично применяется.

## Reconcile позднего `UPDATE_PROJECT` response

В момент подготовки **каждого** UPDATE захватить рядом с request:

```ts
const requestLosses = clone(prepared.project.losses);
const requestLossOperations = clone(lossOperations(prepared.operations));
const requestLossGenerations = clone(prepared.lossGenerations);
```

Snapshot должен быть одним durable snapshot; нельзя читать map позже из Zustand.
`reconcileLosses` получает `requestLossGenerations` и
`before.lossGenerations`. Для каждого UUID из объединения response, durable
project, request, pending operations, request operations и обеих generation map:

1. `currentGeneration !== requestGeneration` означает локальное изменение после
   отправки. Выбрать **текущее durable состояние** целиком: текущую карточку
   либо отсутствие. Это покрывает create→delete и delete→recreate ABA, включая
   UUID, отсутствовавший в request. Текущий `DELETE_LOSS` означает отсутствие;
   текущий `SAVE_LOSS` означает его payload.
2. При равных поколениях сохранить прежние правила: pending SAVE/DELETE имеет
   приоритет; неизменённый локальный ресурс принимает response; известная
   локальная версия не понижается меньшей response-версией; независимое новое
   remote-добавление принимается. Content fingerprint остаётся вторичной
   защитой для legacy/неполных sidecar и не заменяет generation comparison.
3. Если UUID есть только в response и обе map дают `0`, это независимое
   серверное добавление и оно должно появиться. Нельзя считать любой remote
   addition tombstone-конфликтом.

Результат и `lossGenerations` записываются одной mutation. Reconcile не удаляет
старые tombstone-ключи: sidecar намеренно является durable history для UUID. Это
ограниченный рост метаданных; безопасная compaction требует отдельного durable
request watermark/collection epoch и не входит в этот фикс.

## Решение B: ошибка после coalesced same-resource edit

В `sync()` catch сначала вычислить обычный `isConflict` (409 и существующая
семантика `SAVE_LOSS PUT 404`; `DELETE_LOSS 404` остаётся идемпотентным успехом).
Если ошибка относится к отправленной operation, применить следующие ветви в
одной `repository.mutate`:

1. Точная `sameOperation(current, sent)` — отметить её `conflict`, сохранив
   payload, idempotency key и `serverVersion/serverUpdatedAt` из ответа.
2. Точная операция уже исчезла — ничего не восстанавливать: другой context мог
   явно принять решение или завершить её.
3. Точная операция отличается, но существует **superseding same-resource
   operation**: тот же project + kind, для `SAVE_LOSS` тот же `lossId`, для
   `UPDATE_PROJECT` тот же project key; `status === pending`,
   `localRevision > sent.localRevision`, и
   `expectedServerVersion === sent.expectedServerVersion`. Отметить именно эту
   последнюю operation `conflict`, оставить её новый payload и idempotency key,
   записать metadata ответа. Это предотвращает автоматический retry coalesced
   edit.
4. Если kind/resource отличается, expected base отличается, текущая операция
   уже `conflict`, либо superseding operation не `pending`, не retag-ить её и не
   менять её payload. Старый ответ не имеет права изменить независимую/новую
   базу.

После ветви 3 `syncState=conflict`, `error` отражает исходный 409/PUT404, а
`sync()` не должен продолжать отправку этой операции в том же проходе. Новый
`sync()` также пропускает все `status=conflict` до явного
`resolveLossConflict` или `resolveConflict`. Явное решение создаёт новый
idempotency key/поколение, поэтому прежний ответ не может поглотить замену.

Для PUT404 граница остаётся узкой: stale-version `SAVE_LOSS` с ненулевой
`expectedServerVersion` требует решения; `DELETE_LOSS` 404 — успешная
компенсация; offline/5xx и неизвестные ошибки остаются retryable/offline по
текущим правилам и не превращаются в ложный OCC conflict.

## Совместимость и ограничения

- Нет новой API/DB/JSON-схемы и нет Web Lock, который удерживается через сеть.
- Legacy ProjectRecord без map продолжает открываться. Первое локальное
  `saveLoss`/`deleteLoss` создаёт map и tombstone корректно.
- `syncMetadata.localRevision` остаётся UI/OCC clock проекта; generation map —
  отдельная per-loss identity. Нельзя заменять одно другим или брать
  `project.version` для карточки.
- Sidecar не обещает глобальный порядок всех remote snapshots после завершения
  in-flight окна и не защищает UUID reincarnation после удаления tombstone при
  ручной compaction. Это осознанный ограниченный scope.
- Ошибки владения, owner generation, GET404/offline и permission paths должны
  по-прежнему сохранять локальный payload; они не являются доказательством
  серверного удаления.

## Разделение реализации и приёмки

**Senior / store + repository:**

- `frontend/src/storage/indexedDb.ts`: sidecar type, snapshot/mutation/record
  contracts, legacy defaults, atomic read/write.
- `frontend/src/store/useProjectStore.ts`: generation bumps, request capture,
  generation-aware reconcile, superseding same-resource conflict classification,
  graph/loss resolver propagation. Не менять API client/backend.

**QA:** создать отдельные регрессии рядом с существующими store suites:

- coalesced `SAVE_LOSS` 409 → latest payload/status conflict, same loss не
  отправляется вторично до explicit resolution;
- coalesced stale `SAVE_LOSS PUT404` с той же базой;
- coalesced `UPDATE_PROJECT` 409 → latest graph payload conflict;
- different expected base, different loss, already-conflict replacement и
  independent pending operation остаются нетронутыми;
- отсутствие→локальная draft→явное server deletion→late UPDATE не resurrect;
- same-content explicit server/overwrite decision всё равно увеличивает
  generation;
- remote addition с generation `0/0` принимается;
- две реальные `openRepository` connections и обе очередности ack/decision;
- legacy ProjectRecord без sidecar открывается и получает map при первой записи.

**Root acceptance gate:** сначала `npm test` целевых store suites, затем полный
`npm test -- --maxWorkers=1`, `npm run typecheck`, `npm run build`, повтор обоих
предоставленных `/tmp` repro (они должны перестать воспроизводить дефект), затем
независимый code review. Только после этого root делает небольшой тематический
commit store hardening; UI/live cadence остаются отдельными блоками.
