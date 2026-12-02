# Q0 frontend: независимый code review

Дата: 2026-12-02. Владелец проверки и read-only scope назначены root-оркестратором.

**Вердикт: APPROVED для проверенного кода Q0 frontend.** Подтверждённых Blocker, Major или Minor в указанном scope не обнаружено. Это решение code review; браузерная, визуальная и полная функциональная приёмка после Q0 им не заменяются.

## Проверенный scope

- `frontend/src/features/editor/BufferPlayback.tsx`, `BufferPlayback.test.tsx`.
- `frontend/src/features/editor/bufferPlaybackGeometry.ts`, `bufferPlaybackGeometry.test.ts`, `buffer-playback.css`.
- Изменения `Canvas.tsx`, `Canvas.test.tsx`, `EditorView.tsx`, `EditorView.test.tsx`.
- `frontend/src/App.tsx` прочитан только как контекст передачи `ownerKey`, `projectId`, `draftStale` в редактор.

Основания: актуальные `docs/design/buffer-playback-flow.md`, `buffer-playback-ui.md`, итоговый gate `buffer-playback-ux-review.md`, ADR-0005 и `docs/contracts/domain-and-engine.md` §4.6. H/M, schema v3 и новые бизнес-правила не входили в проверку. Прежнее замечание Q0-core о runtime overflow не повторялось.

## Результаты чтения кода и тестов

- Источник проверяется относительно текущего листа и его hash/schema. Неактуальный расчёт, незавершённый доменный ввод, отсутствующая simulation, legacy missing history и ошибка reader не получают выдуманных числовых срезов. `not_recorded`/`limit_exceeded` читают только точный final без timeline.
- Scope включает owner, project, sheet, inputHash и engineVersion. Смена scope сбрасывает локальные время/черновик/раскрытие во время render, до передачи среза обоим потребителям. App передаёт эти идентификаторы явно.
- Available-срез получается одним вызовом reader без округления времени. Начальный t=0 включает все нулевые события; event-навигация использует уникальные строгие соседние timestamps. Дробные времена отображаются round-trip, H=0 не получает фиктивной навигации.
- Таблица и Canvas получают один derived slice. Join выполняется по edge ID, порядок берётся из отфильтрованных исходных рёбер. Параллельные связи сохраняют отдельные строки и доступные ID; навигация ref не входит в N. Числа не присваиваются зависимостям дочерних шагов и не суммируются в выпуск/денежный НЗП.
- Черновик времени отделён от committed slice и доменного ввода. Enter/blur/Escape, явный выбор range/event и возврат фокуса при закрытии таблицы покрыты компонентными проверками. Просмотровые controls изолированы от редакторных горячих клавиш и не вызывают onEdit/undo/viewport/selection.
- Canvas измеряет фактический SVG-текст и экранные bbox объектов, transport/WIP, sticky, problem-marker и zoom-controls. Подписи находятся вне масштабируемого слоя графа; размер текста не уменьшается при canvas zoom. Размещение ограничивает полный bbox viewport и препятствиями с зазором, сохраняет собственный anchor и передаёт фактический K. Непоместившиеся подписи обслуживаются полной таблицей; fixed-size fallback и перестановки модели отсутствуют.
- CSS содержит перенос controls, min-height поверхности, локальную прокрутку таблицы и масштабируемую типографику подписей. Фактические браузерные размеры, text200%, native zoom200%, clipping/focus-ring и итоговый K/N требуют предусмотренного отдельного визуального gate.

## Независимо выполненные проверки

Из `frontend`:

```text
npm test -- src/features/editor/BufferPlayback.test.tsx src/features/editor/bufferPlaybackGeometry.test.ts src/features/editor/Canvas.test.tsx src/features/editor/EditorView.test.tsx --maxWorkers=1
```

Фактический результат: **4 test files passed, 55 tests passed**, exit 0; длительность 4,11 с.

```text
git diff --check -- frontend/src/features/editor/Canvas.tsx frontend/src/features/editor/Canvas.test.tsx frontend/src/features/editor/EditorView.tsx frontend/src/features/editor/EditorView.test.tsx
```

Фактический результат: exit 0, замечаний whitespace нет.

Production/test files в ходе review не изменялись. Full suite, typecheck, build, browser, restart и commit в этой проверке не запускались; чужие результаты не выдаются за независимый запуск reviewer.
