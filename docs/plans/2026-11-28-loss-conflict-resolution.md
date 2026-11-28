# Разрешение конфликтов карточек потерь — Implementation Plan

> **Для исполнителя Codex:** root передаёт реализацию senior-developer; два этапа ниже выполняются последовательно, затем независимые QA/review. Этот план не изменяет код.

**Goal:** разрешать конфликт конкретной карточки по ID, сохраняя локальный граф, другие карточки и их очереди.
**Architecture:** отдельное решение для `SAVE_LOSS`; существующий `resolveConflict` остаётся для `UPDATE_PROJECT`. Использовать текущие GET проекта и POST/PUT карточек, без нового API, merge и миграции IndexedDB.
**Tech Stack:** TypeScript, Zustand, IndexedDB (`ClientRepository.mutate`), Vitest/fake-indexeddb, React.
**Spec:** [ADR-0002 §2.2](../decisions/ADR-0002-offline-sync-and-concurrency.md), [API Loss Cases](../contracts/api-and-db.md), [домен LossCase8D](../contracts/domain-and-engine.md).

## Причина и проверенные границы

В `useProjectStore.ts` `sync()` помечает `SAVE_LOSS` после 409 как `conflict`, `saveLoss()` сохраняет этот статус при повторном редактировании. `resolveConflict()` требует конфликт `UPDATE_PROJECT`; App предлагает его три стратегии при любом `syncState='conflict'`. Поэтому повторное сохранение и все кнопки диалога не разрешают loss-only конфликт.

`LossCase8D.version` независима от `ProjectDocument.version`. `GET /projects/{id}` уже возвращает **все** `losses` с актуальными `version/updatedAt`: это подтверждено `project_service.detail/loss_document`, `LossDocument` и `projectFromDto`. `saveLoss(id, loss, expectedVersion)` отправляет POST при `null`, PUT с `expected_version` иначе. POST существующего UUID возвращает `409 RESOURCE_ALREADY_EXISTS`, PUT устаревшей версии — `409 VERSION_CONFLICT`, отсутствующая карточка — 404. `PUT /projects` карточки не обновляет.

## Ограничения и фокус review

- Запрещён silent LWW: редактирование конфликтного draft не снимает конфликт; повторные `sync()` его не отправляют до явного решения.
- Решение касается **одного** `lossId`; остальные операции/их версии, листы, история undo, `project.version` и `syncMetadata.serverVersion` сохраняются.
- Свежий GET для карточки не заменяет локальный проект/граф и не повышает его OCC-базу. Нельзя вызывать `openProject(server)` или `changed()` для этой операции.
- Локальная правка той же карточки во время GET делает выбор устаревшим; независимая правка графа/другой карточки сохраняется и не отменяет выбор.
- Удалённая карточка, удалённый проект/нет доступа, смена владельца и потерянный ответ POST — разные состояния; ни одно не означает автоматическое восстановление/удаление данных.

## Контракт store и алгоритм

Новые экспорты в `frontend/src/store/useProjectStore.ts`; `ProjectGateway` и REST не меняются:

```ts
type LossConflictView = {
  projectId: string; lossId: string; operationRevision: number;
  local: LossCase8D; server: LossCase8D | null;
};
type LossConflictDecision = { operationRevision: number } & (
  | { strategy: 'server'; observedServerVersion: number | null }
  | { strategy: 'overwrite'; observedServerVersion: number }
  | { strategy: 'recreate'; observedServerVersion: null }
);
// Дополнить ProjectState:
loadLossConflict(projectId: string, lossId: string): Promise<LossConflictView>;
resolveLossConflict(projectId: string, lossId: string,
  decision: LossConflictDecision): Promise<void>;
```

`loadLossConflict`: найти целевой `SAVE_LOSS/status=conflict`, запомнить его `localRevision`; выполнить `api.getProject`, проверить owner/generation, team/project ID и положительную целую `serverLoss.version`, если запись найдена. Вернуть клоны **локального op.loss** и серверной карточки по ID; отсутствие карточки при успешном GET проекта означает `server:null`. Не менять outbox/проект при загрузке preview.

`resolveLossConflict`: если выполняется `sync()`, вернуть понятную ошибку ожидания без изменений; повторить эту проверку перед финальной записью. Это не даёт старому ответу UPDATE перезаписать только что принятую серверную карточку. Повторно загрузить server project, проверить owner/generation, наличие той же конфликтной SAVE и равенство её `localRevision` токену решения. Сравнить свежую **версию карточки**/отсутствие с `observedServerVersion`; изменение требует обновить preview и повторить явный выбор. В одной сериализованной `repository.mutate` выполнить только следующее:

| Выбор | Предусловие и изменение |
|---|---|
| `server` | Заменить локальную карточку свежей серверной либо удалить локальную при подтверждённом `server:null`; убрать только целевую SAVE. Это явное принятие серверного варианта/удаления, с подтверждением в UI. |
| `overwrite` | Карточка существует; `sheetId` совпадает (PUT не переносит между листами). Сохранить локальное содержимое, поставить только её SAVE в `pending` с `expectedServerVersion=serverLoss.version`, новой ревизией/idempotencyKey, очистить `serverVersion/serverUpdatedAt` конфликта. Версию локальной карточки/queued payload привести к известной серверной базе; не брать версию проекта или старое `409.meta` как актуальную. |
| `recreate` | Карточки нет, её лист существует на сервере. Сохранить локальное содержимое с тем же UUID без старых `version/updatedAt`; только её SAVE → `pending`, `expectedServerVersion:null`, `submitted:false`, новая ревизия/idempotencyKey, без полей конфликта. Если лист ещё локальный/конфликтует, оставить всё и объяснить: сначала синхронизировать лист. |

После выбора увеличить локальную ревизию; вычислить `syncState` по **оставшимся** операциям: любой conflict → conflict, иначе offline/pending/synced по текущим правилам. Не очищать состояние/сообщение другого конфликта. Серверные записи других карточек из GET не подменяют локальные. Отправка выполняется обычным `sync()`; новая гонка PUT/POST снова даёт conflict, без автоматического обхода OCC.

В `sync()` предусмотреть также `SAVE_LOSS` PUT→404 как требующий решения случай: сохранить payload и пометить его conflict. Только успешный GET **доступного проекта** позволяет показать «карточка удалена»; GET проекта→404/401/offline оставляет данные/очереди и сообщает недоступность, не предлагает принять удаление/восстановить. DELETE_LOSS и существующая логика неопределённого POST не меняются. Если SAVE успела стать DELETE/исчезнуть во время GET, решение отклонить без записи.

## Этап 1 — store и регрессия

**Владение:** `frontend/src/store/useProjectStore.ts`; создать `frontend/src/store/__tests__/lossConflictResolution.test.ts`. Типы outbox/DB/API и backend не менять.

- [ ] RED: воспроизвести SAVE-only409 и заблокированный project-resolver; проверить сохранение конфликтного payload после повторного `saveLoss`/reload и отсутствие повторной отправки до выбора.
- [ ] RED→GREEN: реализовать методы/переходы выше. Проверить обе стороны существующей карточки; восстановление/принятие удаления; POST→RESOURCE_ALREADY_EXISTS после потерянного ответа; свежую serverLoss.version при неизменной/иной версии проекта и устаревшем `409.meta`.
- [ ] Проверить одновременные UPDATE+две SAVE conflicts: решение одной SAVE не меняет другие, graph resolver сохраняет SAVE; оба порядка разрешения работают. Независимые pending SAVE/DELETE и локальная правка графа/undo остаются побитно прежними.
- [ ] Deferred GET: правка той же loss/удаление → отказ устаревшему решению; правка другого объекта → сохранение обеих правок; смена owner/clear → никакой записи старого ответа. In-flight UPDATE → решение ждёт завершения через отказ без изменений, затем доступно повторно. Новое изменение serverLoss между preview/выбором → refresh, между GET/PUT → повторный409 без потерь. GET проекта404/offline и отсутствующий серверный лист ничего не удаляют.
- [ ] Запустить `npm test -- src/store/__tests__/lossConflictResolution.test.ts src/store/__tests__/store_and_sync.test.ts src/store/__tests__/projectSync.regression.test.ts --maxWorkers=1` из `frontend`; ожидается PASS новых и существующих регрессий. Проверить diff; root фиксирует тематический store-коммит.

## Этап 2 — диалог синхронизации

**Владение:** `frontend/src/App.tsx`; создать `frontend/src/app/lossConflictDialog.test.tsx`, используя существующий harness `offlineWorkspace.test.tsx`. Один senior-writer после этапа 1; выделение компонента необязательно.

- [ ] RED→GREEN: строить список конфликтов **активного проекта по outbox.kind/status**, не по одному `syncState`. UPDATE показывает прежние project-кнопки; каждая SAVE — отдельную карточку с названием/листом, локальным/серверным наблюдением, версией и временем. Без UPDATE не показывать project-resolver/«копию листа».
- [ ] Для SAVE загрузить preview; показать «Принять серверную карточку»/«Заменить серверную моей» либо «Принять удаление»/«Восстановить мою карточку». Последствия подтвердить явно; ошибки/ожидание сохраняют локальные данные, повторный клик и решение при `state.syncing` заблокированы. Не вводить выбор объединения полей/fork и не применять 8D-действие.
- [ ] При обоих видах конфликтов показать оба блока; после решения одного оставить диалог с оставшимися. Доступна обычная синхронизация независимых pending операций. При смене проекта/владельца сбросить preview; нет сети/прав записи — действия отключены, текст доступен. Загрузку/ошибки объявлять доступно; сохранить focus/возврат существующего Dialog.
- [ ] Проверить loss-only путь до пустой очереди, mixed-conflicts, серверное удаление/GET404 и двойной клик. Запустить целевые app-тесты, затем `npm test -- --maxWorkers=1`, `npm run typecheck`, `npm run build`; проверить сценарий в браузере. Root делает отдельный UI-коммит после diff/проверок, QA/review проверяют итоговый снимок.

План завершает конкретный путь конфликта карточки. Он не объявляет UI/приложение готовыми и не расширяет scope до автоматического merge, новой схемы причин или глобального рефакторинга синхронизации.
