# ADR-0005: Наблюдаемая история буферов действующей DES (Q0)

- **Статус:** Принято root-оркестратором 29.11.2026; core/save реализованы и независимо проверены 01.12.2026; UI/общая приёмка ещё открыты
- **Дата:** 2026-11-29
- **Владелец:** Software Architect; принятие технического Q0 — root
- **Решение ограничено:** публичным результатом наблюдения текущей DES, pure reader и компактным сохранением run
- **Вне этого решения:** H/M, schema v3, BOM, новые правила допустимости переноса, периодическая подача и новая семантика суммарного/денежного НЗП
- **Контракт:** [domain-and-engine §4.6](../contracts/domain-and-engine.md#46-q0--публичная-история-буферов-принято-29112026)
- **Обоснование и последующие proposals:** [materials-model-contracts §4](../plans/2026-11-29-materials-model-contracts.md#4-q0-точный-контракт-наблюдаемости-des--принято-следующим-этапом)

## 1. Контекст

CUST-10 (`1792.66–1882.51s` [первичного текста](../../материалы_фабрики_и_правки/edits_text_с_таймкодами.txt)) требует видеть накопление запасов перед/после операций во времени. Текущий `simulationRuntime.ts` уже хранит на каждом ребре `ready`, `inTransit`, `received`. Внутренний `SimulationRun` отдаёт только итоговую occupancy и trace, недостаточный для восстановления всех мутаций. Публичный `SimulationResult` содержит агрегаты; UI не может честно получить историю из `batchSize`, `NzpItem.qtyEnd` или финансового НЗП.

Действующая DES моделирует конечную подачу в `t=0`, полные партии, AND-комплектацию, fork и заданные транспортные/ресурсные ограничения. Q0 делает эту модель наблюдаемой и не меняет её производственную семантику. Неизвестные данные ФП, расписание supply и вопрос графика 1/2 минуты не блокируют Q0 на поддержанном полном входе.

## 2. Принятое решение

1. Добавить optional `SimulationResult.edgeBufferHistory?: EdgeBufferHistory`. Optional нужен для чтения прежних snapshots; каждый новый успешный run возвращает поле явно. Структура определена в доменном контракте: `timelineVersion:1`, `source:'simulation'`, status `available|limit_exceeded|not_recorded`.
2. У available есть начальный и конечный массивы `EdgeBufferState` и sparse `changes`: абсолютный post-state **одного изменённого** ребра с `timeSec`, отдельным `observationSequence` и cause. Три числа: `readyQty`, `inTransitQty`, `receivedQty`. Числа >=0 и safe integer, массивы initial/final полные и отсортированы по edge ID.
3. Наблюдать только реальные мутации `release`, `transport_start`, `transport_arrive`, `station_start`. Начальный срез снимается после размещения explicit WIP и до первого wake; initial WIP к output уже вышел в `t=0`, поэтому его edge state нулевой. Готовая заблокированная единица в station slot не попадает на ребро до release.
4. Наблюдатель не вызывает `nextSequence()`, не меняет trace/scheduler/event count/ресурсы. `observationSequence` начинается с 0 и растёт только у записанного change. При одинаковом времени reader применяет все изменения в исходном порядке; срез после всех changes с `timeSec <= t`, без интерполяции.
5. Принять `MAX_BUFFER_HISTORY_CHANGES=200_000`. Ровно 200 000 changes допустимы; попытка записать 200 001-й переводит историю в `limit_exceeded`, освобождает initial/prefix changes, продолжает DES и отдаёт точный final + warning `BUFFER_HISTORY_LIMIT_EXCEEDED`. Ошибка history не маскируется под полную короткую историю и не обнуляет агрегаты.
6. Публичный чистый reader `edgeBuffersAt(history, timeSec, horizonSec)` возвращает новый отсортированный массив либо null при недоступном ряде. Неконечный/отрицательный horizon и время вне `[0,horizonSec]` — `RangeError`; сначала проверяются аргументы времени, затем status. Нулевой horizon допустим для чтения исторического граничного среза, хотя новый DES требует положительный горизонт. Источник history не мутируется.
7. `runToDto` сохраняет `not_recorded` с точным final вместо runtime history. Сначала строится компактная проекция summary, затем deep clone; не клонировать 200 000 changes, чтобы сразу удалить их. Исходные sheet/analysis не мутируются. History не попадает в project/outbox/export и локальный draft run через другие обходные пути. Принимаемый backend payload по-прежнему <=2 000 000 байт; увеличение лимита или SQL-миграция в Q0 не нужны.
8. UI читает очередь как **модельную**; `receivedQty` — «Перед операцией», `readyQty` — «Готово к отправке», `inTransitQty` — «В пути». Сумма состояний разных рёбер не объявляется числом изделий/денежным НЗП. Manual marks остаются ручным фактом, буферы — отдельным прогнозом.

Локальная проверка учёта: для обычного ребра `occupancy = initialOccupancy + releases - stationConsumes`; транспорт меняет категории, не occupancy. Для ребра к output вычитаются прибывшие единицы выпуска. `sum(final categories) === run.remainingByEdge[edgeId]`. Это локальный учёт условных единиц данного ребра, не глобальный закон сохранения готовых изделий через fork/AND.

## 3. Версии, hash и сохранённые прогоны

- Входной `CURRENT_SCHEMA_VERSION=2` и DTO `ProcessSheet` неизменны. Версия результата/ядра при реализации Q0: **`CURRENT_ENGINE_VERSION='2.1.0-provisional'`**.
- `computeInputHash` уже хеширует `{engineVersion: CURRENT_ENGINE_VERSION, sheet: projection}`. Проекцию входа Q0 не меняет; bump намеренно даёт другой hash тому же листу. Это новый расчёт под новой версией, не изменение документа или признак порчи данных.
- Исторические `engine_version/engineVersion`, `input_hash/inputHash`, input_snapshot, summary и timestamps остаются неизменными. Нет migration/rewrite старых run. Старый snapshot без history читается как «История очередей не сохранена», без создания нулевого final. Новый `not_recorded` знает только final и не позволяет проигрывание.
- Reader исторического run **не** пропускает его через `runToDto` и **не** сравнивает старый hash с hash текущего ядра как проверку целостности. `runToDto` сохраняет только analysis актуальной версии: несовпадение engineVersion или schemaVersion с текущими константами/листом возвращает `RUN_ANALYSIS_STALE`, затем проверяется текущий inputHash. Даже искусственно подставленный текущий hash не делает старый analysis текущим.
- Повторный `analyzeSheet(input_snapshot)` создаёт новый отдельно подписанный прогноз 2.1; не реконструирует сохранённый прогон 2.0. При сравнении разных engine/schema versions — явное предупреждение; не молчаливая эквивалентность hash.
- `backend/app/schemas/runs.py` принимает `engine_version` как строку длиной 1…32, `summary` — JSON dict; `frontend/src/api/responseDecoders.ts` не требует конкретной версии ядра. Поэтому API/SQL input migration не нужны. Отсутствующий history и `not_recorded` обязаны проходить чтение старого/нового ответа. Общие payload/privacy/RBAC/OCC проверки остаются.

Числа/outputs/существующий trace детерминированной DES должны быть идентичны baseline 2.0 на одинаковом input. Исключения сравнения — новая history, engine/hash metadata и новый warning только при превышении лимита истории. Фикстуры новых расчётов получают версию 2.1; исторические API/backend fixtures 2.0 сохраняются как проверки чтения/сохранения прежней версии, не заменяются массово.

## 4. Implementer handoff и порядок

Файлы ниже — назначаемые root зоны; в этой ADR-задаче они **не менялись**. Один writer на файл. Q0-core и Q0-save зависимы по типам; Q0-ui начинается после UX/UI спецификации и независимого UX review. H/M/v3 запускать по этому ADR запрещено.

| Пакет / владелец | Exact files | Выход и gate |
|---|---|---|
| Q0-core / senior engine writer | Modify `frontend/src/types/domain.ts`, `frontend/src/engine/simulationTypes.ts`, `simulationRuntime.ts`, `simulationResults.ts`, `index.ts`; `analysis.ts` только если требуется передача нового поля. Create `frontend/src/engine/bufferHistory.ts`, `__tests__/bufferHistory.test.ts`, `__tests__/bufferHistory.integration.test.ts`. Modify `frontend/src/engine/__tests__/defaultConfigs.test.ts`, `__tests__/hash.test.ts`, `__tests__/fixtures/serial_and_branching.fixture.json`, `__tests__/fixtures/bottleneck_and_batch.fixture.json`. | Типы/reader/export, наблюдатель и bump. `hash.ts` не меняется: проекция прежняя. Новый golden hash независимо сверяется стандартным SHA-256, не просто копируется из функции. Старые expected numeric значения fixtures сохраняются. |
| Q0-save / API writer после core | Modify `frontend/src/api/runDto.ts`; `dto.ts`/`responseDecoders.ts` только если нужна явная типизация/проверка нового output. Create `frontend/src/api/__tests__/runBufferHistory.test.ts`. Modify `frontend/src/api/__tests__/runValidation.test.ts` для version-stale. Existing regression target `frontend/src/api/__tests__/applicationEndpoints.test.ts`. | Компактный `not_recorded`+final без мутации; old missing history читается; version guard typed/stale до транспорта; крупная live history не отправляется и не клонируется в persisted summary. Backend изменения не нужны. |
| Q0-ui / frontend после core + UX/UI | Modify `frontend/src/features/editor/Canvas.tsx`, `Canvas.test.tsx`, `EditorView.tsx`, `EditorView.test.tsx`; `kpscSymbols.tsx`/`kpsc-symbols.css` только после освобождения текущим writer. Create `frontend/src/features/editor/BufferPlayback.tsx`, `BufferPlayback.test.tsx`. | Read-only модельный playback; unavailable/legacy корректны; hash/смена листа сбрасывают срез. Ввод/undo/manual marks/project не меняются от времени. Desktop/mobile visual audit, QA, независимый review. |

Root делает тематические коммиты **после** проверки diff и реальных проверок; документатор этого решения не коммитит. Новые backend-файлы/БД/зависимости для Q0 не вводятся.

## 5. Проверки принятого контракта

Из `frontend`, после реализации:

```text
npm test -- src/engine/__tests__/bufferHistory.test.ts src/engine/__tests__/bufferHistory.integration.test.ts --maxWorkers=1
npm test -- src/engine --maxWorkers=1
npm test -- src/api/__tests__/runBufferHistory.test.ts src/api/__tests__/runValidation.test.ts src/api/__tests__/applicationEndpoints.test.ts --maxWorkers=1
npm run typecheck
```

Обязательные сценарии: zero supply; partial/full batch; finite capacity/blocked station; AND/fork; несколько warehouse; shared logist; initial WIP обычного/output ребра; transport=0; совпадающие события; t=0/horizon; horizon пересекает транспорт; перестановка serialized arrays; final/remaining equality; 200 000/200 001 changes; освобождение prefix; reader без мутации; missing/not_recorded/limit history; старый engine/hash snapshot читается неизменным; новый run version mismatch отсекается до сети; encoded payload compact <2 МБ для полной тестовой входной фикстуры с большой live history. Наблюдатель не меняет trace scheduling и прежние numeric результаты. Backend guard по-прежнему может отказать документу, который сам по себе больше лимита; Q0 не обещает вместить любой допустимый локально граф в server payload.

Это утверждённый контракт; актуальные результаты core/save и незакрытые UI gates перечислены в [PROGRESS](../PROGRESS.md). Одобрение core/save не является приёмкой всего приложения. Техническая наблюдаемость действующей модели не подтверждает производственные ориентиры ФП, расписание подачи или полную BOM.
