# Прямой выбор корня Исикавы для 8D

**Дата:** 2026-11-28. **Статус:** root принял контракт и защиту от потери поля
старым клиентом; реализация и приёмка ещё не завершены. Этот документ не
объявляет проверки выполненными.

## Основание и решение

[MASTER_SPEC](../../MASTER_SPEC_FOR_AGENTS.md) задаёт `rootWhyIndex`, но раздел
интерфейса требует оба инструмента анализа и наследование D4. Прямой выбор 6M
уточнён в [UX-потоке](../design/ux-flows-and-ia.md). Кодирование его в `whys`
ограничивает выбор при пяти причинах, а распознавание по текстовому префиксу
может менять чужие записи. Исходный MASTER_SPEC не переписывается.

Принято расширение `LossCase8D.rootIshikawaBranch?: IshikawaBranch | null`,
где категория — один из ключей `Люди`, `Оборудование`, `Материалы`, `Методы`,
`Среда`, `Измерения`. Точная модель закреплена в
[доменном контракте, §2.2](../contracts/domain-and-engine.md#22-источник-коренной-причины-8d-дополнение-2026-11-28),
wire/совместимость — в
[API-контракте, §6](../contracts/api-and-db.md#6-источник-коренной-причины-6m-дополнение-2026-11-28).

| Состояние | `rootWhyIndex` | `rootIshikawaBranch` |
|---|---|---|
| Выбора нет | -1 | отсутствует/`null` |
| Выбран why | 0..4 и в пределах массива | отсутствует/`null` |
| Выбран 6M | -1 | допустимая непустая ветка |

Нельзя одновременно выбрать оба источника. Общая pure-функция
`getLossRoot(loss)` возвращает `null` либо `{source:'why', index, text}` /
`{source:'ishikawa', branch, text}`. D4 и возможность применения/эксперимента
используют этот результат; применение также требует D5–D6. Выбор 6M доступен
при всех пяти why и не меняет их. Снимок корня не дублируется в `whys`.

Переключение инструмента сохраняет выбор и оба набора текста. Изменение
выбранной формулировки снимает только её выбор; другой текст его не снимает.
Выбор why очищает ветку до `null`, выбор 6M ставит индекс -1. Старые tagged
строки `Исикава (...)` остаются обычными why без автоматического распознавания,
перезаписи или удаления.

## Передача, валидация и внедрение

- Проверка root-части общая для loss DTO, GET проекта и JSON-импорта; неверная
  ветка, пустой выбранный фактор и двойной источник отклоняются. Импорт не
  исправляет и не выкидывает поле молча. `engine/validator.ts` остаётся
  валидатором листа, а не карточек проекта.
- Новые POST/PUT явно посылают категорию или `null`. Старые документы и
  запросы без поля допустимы, пока сохранённая карточка не содержит 6M-корня.
  PUT без поля для такой карточки получает `422 VALIDATION_ERROR` с путём
  `analysis.rootIshikawaBranch`, без изменения карточки/версии. Присутствие
  определяется через Pydantic `model_fields_set`; явный `null` снимает выбор.
- Поле хранится в текущем `analysis_jsonb`; добавить его в whitelist импорта
  `project_service.analysis_keys`. Отдельные DTO должны сохранять его явно;
  generic clone в IndexedDB/outbox уже сохраняет весь ресурс.
- SQL/Alembic и IndexedDB schema не меняются; `schemaVersion = 2` сохраняется.
  Backend внедряется раньше frontend/PWA. Не использовать старый tagged
  формат как fallback для backend, отклонившего новое поле.

## Владение и порядок

| Исполнитель | Файлы |
|---|---|
| Domain/API owner | `frontend/src/types/domain.ts`, `frontend/src/api/dto.ts`; новый `frontend/src/api/__tests__/lossRootSource.test.ts`, migration cases в `frontend/src/engine/__tests__/defaultConfigs.test.ts` |
| Backend owner | `backend/app/schemas/losses.py`, `backend/app/services/project_service.py`, `backend/app/services/loss_service.py`; новый `backend/tests/test_loss_root_sources.py` |
| UI owner после data-контракта | `frontend/src/features/metrics/LossesPanel.tsx`, `frontend/src/features/metrics/LossesPanel.ishikawa.test.tsx` |
| QA после реализации | новый `frontend/e2e/ishikawa-root.spec.ts`; целевые offline-регрессии по согласованию владельца store |

Root назначает конкретных исполнителей. Общие types/DTO имеют одного writer;
runtime OCC не входит в этот пакет. Routes/ORM используют текущие JSONB и
схемы LossAnalysis/LossDocument без нового endpoint. Матрица приёмки обновляется
после фактических проверок.

## RED → GREEN и критерии приёмки

1. Пять независимых why → выбор каждой из шести веток → save/reopen → D4 и
   применение при D5. Все why равны исходным; повторить с `whys=[]`.
2. Выбранный/несвязанный why и фактор: edit/clear, смена метода, отсутствие
   автокорня от ввода и readOnly. Tagged why перед другим выбранным why не
   переписывается и не сдвигает индекс при очистке 6M.
3. Pure/DTO/import: old absent/null, valid 6M+пять why, invalid enum/пустая
   ветка/двойной источник/индекс вне массива. POST/PUT/list, GET проекта и
   export→import сохраняют точные строки и источник, не мутируя вход.
4. PostgreSQL HTTP: POST/PUT/list/project GET/import, project PUT не меняет
   losses; невалидное поле и старый PUT без поля для 6M-карточки дают 422 без
   изменения версии. Новый explicit `null` и старые legacy-запросы проходят;
   RBAC/OCC сохраняются.
5. Guest/team offline save→reload→D4→export/import→reconnect→GET сохраняет
   источник и все пять why. Реальный desktop/mobile сценарий проверяется
   после unit/API проверок.

До тематического коммита: целевые тесты, typecheck/build, соответствующий
regression, backend на disposable PostgreSQL без skips и независимый review.
Статус этого документа не заменяет результаты выполнения этих проверок.
