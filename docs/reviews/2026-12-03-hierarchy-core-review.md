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
