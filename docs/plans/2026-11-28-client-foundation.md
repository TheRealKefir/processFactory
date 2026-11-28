# Клиентская основа Task 8 — 2026-11-28

Владение: `frontend/src/{api,storage,store}/**`; без UI, движка и изменения API.

1. Transport tests → API DTO mapper, типизированные русские ошибки, memory-only
   session, single-flight refresh с одной повторной отправкой запроса.
2. Storage tests → idb v1 `process_factory_db`: owner-scoped projects/outbox/
   draftRuns/templates; атомарный snapshot+outbox и восстановление.
3. Store tests → auth isolation, serialized local edits, undo/redo отдельно по
   листам, coalescing с исходной expected version, stale response protection.
4. OCC tests → 409 сохраняет изменения, явные server/overwrite/fork; отдельные
   /losses mutations, project PUT не перезаписывает карточки.
5. `npm test`, `npm run typecheck`; freeze файлов для независимых QA/review.

Расчёт: только внедрённый типизированный `analyzeSheet` callback; при отсутствии
движка результаты не выдумываются. Transport использует fake fetch, persistence —
настоящие idb transactions поверх fake-indexeddb (dev dependency нужна от владельца
package.json). Живая backend синхронизация и UI аудит — следующие этапы.

Уточнение между backend/client (2026-11-28): в `ProjectDetailResponse.losses`
передаётся canonical `LossCase8D[]` (camelCase, часть документа); отдельные
`/losses*` endpoints возвращают snake_case `LossDto` с вложенным camelCase
`analysis`. Непустая карточка проверена transport contract test.

Интеграция UI: `await createClientStores({ analyzeSheet, api?, databaseName? })`
возвращает bound Zustand hooks `useAuthStore`, `useProjectStore`, repository и
`close()`. Сначала `restoreSession()` или `enterGuest()`; затем owner-scoped
workspace загружается через auth callback. UI использует loading/error состояния.
При отсутствии analyzeSheet кэш пуст; фиктивного анализа нет.

Freeze 2026-11-28: `npm test` — 17 файлов, 354/354 tests; `npm run typecheck`
— exit 0 (основной и изолированный engine tsconfig); `git diff --check` — exit 0.
Из них клиентская основа — 36 tests в 6 файлах. Transport, idb,
auth/project store и composition покрывают recovery, atomicity, coalescing,
409/три стратегии, loss in-flight, stale ownership, независимый undo/redo.
Добавлена единственная devDependency `fake-indexeddb@6.2.8` без lifecycle scripts.
Audit baseline/current одинаковы: 4 moderate (glob, minimatch, workbox-build,
vite-plugin-pwa), 0 high/critical. Новых advisories от fake-indexeddb нет.

Ограничения этапа: UI/скриншоты, PWA и live backend sync не проверялись.
`/runs`, acceptance-check, templates loading и UI API других функций будут
интегрированы отдельным этапом; draftRuns/templates persistence уже доступна.
Полный Task 8 не объявляется завершённым до проверки этих потребителей.
