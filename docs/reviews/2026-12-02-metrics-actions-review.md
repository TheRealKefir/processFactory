# Независимый review: optimizer stale guard и степперы ручного факта

Дата: 2026-12-02. Scope назначен root; проверка read-only, кроме этого нового отчёта.

**Вердикт: APPROVED.** Два переданных Major закрыты в текущей реализации. Подтверждённых новых Blocker/Major/Minor в проверенном scope не найдено.

## Scope и сравнение

Прочитаны текущие `OptimizerPanel.tsx`, `OptimizerPanel.test.tsx`, `ShiftTab.tsx`, `ShiftTab.test.tsx`, `primitives.tsx`, `primitives.test.tsx`. В `MetricsView.tsx` проверены передача `stale={stale}` в optimizer и контекст scoped-кэша. Для lifecycle-прослеживания прочитаны существующий helper exact-revision acknowledgement из `components/NumericField.tsx`, scoped owner/cache reset и сериализация `editSheet` в store. Эти зависимости не менялись в review.

`primitives.tsx` сопоставлен с baseline `42ed453`/`874cfce` и текущим diff. Optimizer/Shift находятся в рабочем дереве как untracked; в указанных commits этих файлов нет, поэтому не заявляется несуществующий Git-diff для них. Проверены их фактические обработчики, call sites и интеграционные регрессии.

## Выводы по исправлениям

1. **Незавершённый ввод и optimizer.** При `stale` предложения не вычисляются, preview/application controls не показываются, выводится явная причина. Обработчик `apply` дополнительно проверяет stale, applicability, confirmation, readOnly и busy. Смена листа/dirty-состояния сбрасывает подтверждение; после исправления числового ввода требуется новое подтверждение. Production call site передаёт текущий metrics stale.
2. **Степпер использует сырой черновик.** `ShiftTab` передаёт `step={1}` самому `NumberField`; отдельного увеличения сохранённого `manual.fact` больше нет. Значение шага выводится из актуального raw draft и проходит тот же parser и save pipeline. Последовательность saved=2 → typed5 → blur/pending → plus даёт6.
3. **Pending/save ordering.** Каждое изменение получает отдельный symbol revision. Step публикует новый text/revision в scoped cache до вызова persistence. Поздние success/failure старой ревизии не очищают более новый ввод или его ошибку; failure текущего сохранения сохраняет значение для retry. Production store сериализует editSheet-записи и не публикует завершение старого owner в новый workspace.
4. **Escape/remount/cache owner.** Escape меняет ревизию и синхронно удаляет кэш до clean-report/safety notification. Поздний acknowledgement не возвращает отменённый draft. Общий helper подтверждает совпадение cache identity, key, text и revision, включая ABA с прежним текстом; remounted owner той же отправленной ревизии получает acknowledgement. Metrics remount использует scope/cache generation и отсеивает reports другого scope/cache.
5. **Invalid/missing/readOnly.** Пустой, незавершённый и непарсируемый raw fact не преобразуется в0 и не увеличивается от старого сохранённого значения: шаг недоступен. Границы шага проходят parser. Disabled/readOnly отключает input/кнопки; `adjust` и `saveDraft` имеют дополнительный disabled guard. Остальная таблица и модельные callbacks не переписаны.

## Независимые проверки

Выполнено из `frontend`:

```text
npm test -- src/features/metrics/OptimizerPanel.test.tsx src/features/metrics/ShiftTab.test.tsx src/features/metrics/primitives.test.tsx src/features/metrics/MetricsView.test.tsx --maxWorkers=1
```

Результат: **4 test files passed, 65 tests passed**, exit0, 11,25с. Включены существующие связанные MetricsView-регрессии, не только новые unit-тесты writer.

```text
git diff --check -- frontend/src/features/metrics/primitives.tsx frontend/src/features/metrics/primitives.test.tsx frontend/src/features/metrics/MetricsView.tsx
```

Результат: exit0, замечаний whitespace нет.

Review не редактировал production/test files и не запускал full suite, typecheck, build, browser, restart, commit или новых агентов. Заявленные writer RED/GREEN и typecheck не подменяют перечисленные независимые проверки. Root выполняет последующие общие gates отдельно.
