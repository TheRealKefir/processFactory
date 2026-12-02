# H1A3: проверка атомарных планов команд

Дата: 2026-12-03. Автор кода — architecture_audit; root прочитал целиком `commands.ts`, исходные82 и дополнительные5 тестов, сверил ADR-0006 §3/7/7.1/7.2 и самостоятельно запустил итоговые проверки. Реализация ограничена двумя новыми файлами `frontend/src/hierarchy/commands{,.test}.ts`.

**Вердикт root: APPROVED в scope чистого H1A3.** Открытых замечаний по проверенному коду не осталось. Это не приёмка durable apply, UI, schema3 activation или всей H.

## Независимый вклад и исправление

Второй специалист ux03_review прочитал frozen core в роли code/QA reviewer, самостоятельно получил hierarchy194/194 PASS и allTS PASS. Его readonly probe выявил Minor: `confirmedDissolveIds` длиной100000 создавал100000 diagnostics при максимуме1000 контейнеров. Он сообщил находку root, но достиг лимита ходов до записи итогового отчёта. **Финального APPROVED от этого агента нет**, повторная проверка и решение ниже принадлежат root.

Единственный writer исправил `confirmationDiagnostics`: ранний `length>1000` возвращает ровно один `HIERARCHY_LIMIT_EXCEEDED`, не читая элементы. Дополнительные тесты: sparse/dense1001, poison getter без доступа к элементам, приоритет исходной input-validation и принятие точного набора1000 в произвольном порядке. Авторский RED3FAIL/1PASS/82skipped → GREEN199 hierarchy; root прочитал финальные строки и включил их в полный прогон.

## Что проверено по коду и тестам

- Input проверяется первым; invalid H не ремонтируется dissolve-командой. Строгая форма intent, presence/Unicode/ID/refs, запрет лишних полей и неподходящих members не обходятся no-op.
- Create/rename/replace-membership/reparent/dissolve строят отдельный полный candidate. Ни production arrays, ни исходное дерево, ни caller intent/confirmation не мутируются; готовые планы не разделяют изменяемые объекты с input.
- Transfer снимает прежнее direct ownership; исключение отправляет entity на virtual root, explicit dissolve поднимает direct members/child containers к parent. Эти операции не перепутаны.
- Empty wrappers вычисляются транзитивно по полному candidate, весь точный deepest-first/ID набор требуется одновременно. Partial/extra/duplicate/malformed consent отклоняется без применимого plan; stale preview пересчитывается из нового input. Новый target не создаётся пустым.
- Последний явно подтверждённый wrapper даёт `patch.kind:'remove'`, а не `containers:[]`. Непустой уцелевший ancestor/subtree сохраняется. Итоговая hierarchy повторно валидируется, including count1000/depth32/member6000.
- Semantic noop учитывает membership как множество без скрытой сортировки документа; нет изменения production order, случайных IDs, времени, crypto, сети, store или UI. Nonconvex membership не превращается в новый запрет исполнения.

## Фактическая итоговая проверка root

```text
npm test -- --maxWorkers=1 && npm run typecheck && npm run build
71 files passed; 1175/1175 tests passed; 44.08s; exit0
TypeScript app/engine/e2e: PASS
Vite:82 modules; PWA12 entries567.41KiB
```

Процесс root61156 выполнен после последней code-правки. Чистые hierarchy suites содержат199 тестов (79validation+33projection+87commands); они входят в полный1175. Текущий frontend по-прежнему schema2/engine2.1, core не подключён к runtime. Для H3 остаются durable owner generation/revision/permission guards, единый undo/outbox, physical-delete compound intent, copy adapters, actual offline/conflict/history и браузерная приёмка H4.
