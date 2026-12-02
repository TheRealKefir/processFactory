# H1A1: проверка чистых типов и дерева

Дата: 2026-12-03. Scope: только `frontend/src/hierarchy/types.ts`, `validation.ts`, `validation.test.ts`. Реализацию выполнил architecture_audit по senior/TDD handoff; root отдельно прочитал код/тесты и выполнил проверки. Это не приёмка всей H, миграции v3, UI или физических расчётов.

**Вердикт root: H1A1 принят; публичные типы заморожены для projection/commands.** Открытых Blocker/Major/Minor в проверенном scope не осталось.

- Sidecar не входит в текущий v2 ProcessSheet и не импортируется приложением. Текущие schema2/engine2.1, API/store/hash и production arrays не менялись.
- Проверены строгая форма без лишних полей, Unicode code-point bounds, ID collisions со всеми видами source objects, только допустимые production members, direct uniqueness, parent references/cycles, transitive nonempty tree, limits1000/32/6000. Физический DAG и производственные значения validator не вычисляет и не исправляет.
- Parent-first/deepest-first обход не зависит от исходного порядка ancestors; циклы дают собственную диагностику, без выдуманной пустоты дерева. Map/Set безопасны для prototype-like IDs. Диагностика возвращается новыми массивами, содержит стабильные fieldPath/code/ID и русское объяснение.
- Root нашёл пропущенное whitespace-only название/ID. Исполнитель добавил presence guard без изменения исходных строк: targeted RED6 failed/1 passed/72 skipped → полный GREEN79/79. Frozen Unicode test сохраняет значимые окружающие пробелы; нормализация исходного документа не выполняется.
- JSON UTF-8 bound2 000 000 байт проверен для самой hierarchy как необходимое ограничение. Проверка полного payload остаётся обязательной в H1B/H2/H3; core не объявляет полный документ допустимым по своему section-size.

## Фактические проверки

Root до whitespace-правки: targeted72/72 и все три TypeScript targets PASS. После финальной правки выполнено:

```text
npm test -- --maxWorkers=1 && npm run typecheck && npm run build
69 test files passed, 1055 tests passed; 36.87s; exit0
TypeScript app/engine/e2e: PASS
Vite:82 modules; PWA12 entries567.41KiB
```

Проверка отсутствия импортов core вне `src/hierarchy` и whitespace — PASS. Код review не менял; исправление оставалось у единственного writer. Браузерные58+11 результаты относятся к предыдущей production-сборке schema2/Q0, не выданы за проверку новой иерархии. H1A1 пока не оказывает runtime-эффекта.

## Оставшаяся приёмка

Следом H1A2 projection с cut/parallel/ref/group/nonconvex/no-mutation tests, затем H1A3 atomic command plans. Durable generation/revision/permissions, migration/OCC/undo, v3/historical snapshots и UX→UI→независимый UX→frontend→actual screenshots остаются отдельными обязательными этапами. M/B2/Q1 этим не закрыты.

## H1A2: проекция исходных потоков

Дата: 2026-12-03. Scope: новые `projection.ts` и `projection.test.ts`; types/validator и runtime v2 не менялись. Автор — architecture_audit; root отдельно прочитал исходник и тесты, сопоставил локальное правило зависимостей с `engine/validator.ts` и проверил результат.

**Вердикт root: H1A2 принят.** На каждом уровне сохраняются оригинальные edge IDs и полная классификация edges; per-edge ports не объединяют параллельные потоки. Child/current-boundary endpoints различаются, nonconvex quotient cycle не объявляется production cycle. Ref — navigation только после проверки endpoints. Group показывает собственные steps/dependencies и unbound material ports, без линии к выдуманному действию. Invalid H даёт диагностированный flat recovery, unknown/malformed focus — диагностированный root fallback; физический документ не исправляется.

Root выявил исключение при non-array `dependsOnStepIds` и нестроковые IDs в диагностике mixed array. `migrateSheet` сохраняет содержимое nodes без такого shape guard, поэтому это достижимый malformed-data случай для будущего readonly view. Единственный writer добавил сначала регрессии: **6 FAIL / 2 PASS / 25 skipped**, затем guard. Ошибка explicit dependencies не превращается в implicit predecessor; хорошие локальные зависимости mixed array сохраняются, null/undefined повторяют engine `??`, explicit[] остаётся отдельным случаем. Frozen input и original production arrays не меняются.

Root после финальной правки, session20947:

```text
npm test -- src/hierarchy/validation.test.ts src/hierarchy/projection.test.ts --maxWorkers=1
2 files passed; 112/112 tests passed; exit0 (79 validation +33 projection)
npm run typecheck
TypeScript app/engine/e2e: PASS; exit0
```

Это целевая проверка нового чистого слоя; последний полный frontend1055 относится к состоянию до добавления33 projection tests. Browser/Q0 результаты не выданы за H acceptance. Дальше — H1A3 commands с exact cascade confirmation, затем совместная версия/persistence/UI-приёмка по ADR.
