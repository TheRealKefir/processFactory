# Прогресс реализации

Обновлено: 2026-12-05. Цель владельца: довести приложение до полного рабочего состояния. Текущий план: [завершение приложения](plans/2026-11-28-app-completion.md). Исходный план: [2026-11-27-process-factory-implementation.md](plans/2026-11-27-process-factory-implementation.md).

## Актуальное указание 05.12.2026 — сохранить исходную концепцию

Пользователь отклонил новую стилизацию и потребовал вернуться к изначальной концепции. Все три writers остановлены; новая task-навигация и steel/petrol тема **не приняты**, прежний концептуальный APPROVED отменён. Действует [точечный план возврата](plans/2026-12-05-original-concept-correction.md): семь русских меню, Excel-вкладки листов, светлый инженерный редактор и отдельные «Метрики и Инфоцентр» с тремя исходными вкладками. Полезные локальные улучшения, H3B/H4 и защиты данных сохраняются. Раздел «Новое указание…» ниже описывает предшествовавшее решение и не является текущим разрешением.

- Root сверил actual frozen source, MASTER_SPEC §5 и исходную дизайн-систему. Независимые read-only UI/UX сверки: `/tmp/pf-original-concept-audit.md` и `/tmp/pf-original-ia-reconciliation.md`; production ими не менялся.
- Frozen withdrawn-state backup: `/tmp/pf-before-original-concept-correction.tgz` и `.diff`; это состояние **после** отклонённого редизайна, не исходный baseline. H3B/H4 ещё в незакоммиченных изменениях, поэтому `git restore/reset` целых модулей недопустим.
- Исходные HTML в Downloads существуют, но macOS запретил чтение. Automatic approval review отклонил альтернативное чтение как обход отказа. Обходы не выполняются; возврат идёт по доступной спецификации и исходным UX/UI документам. Точное совпадение с HTML пока не доказано.
- Frozen A/B/C не прошли общий final gate: у B 9 падающих metrics tests и 2 TS errors, у A оставались несовпадения новых/старых UI selectors. Авторские локальные PASS и исторические backend167/H3B1267 не заменяют повторной проверки итогового frontend.
- После read-only сверки C получил отдельный bounded release: вернуть исходные auth tabs/guest CTA, original DS геометрию входа/реестра и mobile dialog padding. Полезные guards/формы сохраняются; A/B/C владеют непересекающимися файлами.
- C bounded correction source frozen: root прочитал actual AuthScreen/dialog CSS и logs: original auth RED4 → **59/59,7 files PASS**, `/tmp/process-factory-c-original-{auth-red,green}.log`. Три исходных auth tabs, exact guest CTA, исходная геометрия восстановлены; functional guards сохранены. Actual visual/integration gate ещё впереди. Settings optional sidebar seam передан A.
- A initial correction milestone: original-navigation **RED→GREEN1/1**; import malformed/duplicate/cycle/depth/size **RED5/valid1→GREEN8/2files** вместе с version recovery, `/tmp/pf-A-original-nav-{red,green}.log`, `/tmp/pf-A-import-{red,green}.log`; root прочитал результаты и actual import code. Это не final gate: root выявил поздний import file/read/open lifetime риск при owner/project/ABA, дополнительный RED/guard assigned A.
- Независимая карта исходной H3B/H4 приёмки готова: `/tmp/pf-h4-completion-matrix.md`; QA original-IA handoff `/tmp/pf-original-concept-qa/handoff.md`. Vite5173 фактически жив/HTTP200, существующий Playwright discovery69/11 exit0; это discovery, browser tests NOT RUN. DevOps готовит read-only disposable API/DB/built-app lane, существующие процессы/volumes не меняет.
- Отдельный незакрытый дефект: App import не проверяет всю H до открытия/создания и canonical JSON size. Исправить по действующим контрактам (2_000_000 bytes, не 2MiB), с RED→GREEN и сохранением текущего проекта при ошибке. Invalid stored recovery не переписывать.

## Новое указание владельца — переработка UI и UX

Пользователь отклонил текущие UI и UX и запросил существенную переработку. Активная цель расширена: [новый план](plans/2026-12-05-interface-redesign.md) охватывает вход/проекты, редактор/иерархию/свойства, метрики/8D, формы и mobile. Старый visual/layout handoff больше не считается принятым направлением; функциональные требования ADR и H3B сохраняются. Сначала UX→UI→независимая UX-проверка, затем реализация и actual visual/functional QA. H4 writer завершает начатые функциональные регрессии и замораживает код до нового handoff. Пользователь отдельно разрешил guest login и синтетические проекты; вход через CUA выполнен.

### Фактический baseline перед новым дизайном

- Первый H4 freeze до последующих review fixes: авторские targeted32/6files и все TypeScript targets PASS. Root полный frontend того freeze: **1288/1288,83 файла,50,78с,exit0**, `/tmp/pf-redesign-baseline-test.log`. Прежние1s lazy-route timeouts широкого загруженного прогона на этом полном serial-run не воспроизвелись; тесты не ослаблялись. Это historical baseline, не проверка последних исправлений или нового UI.
- Новый UX handoff: [workspace-ux-revision.md](design/workspace-ux-revision.md); UI-концепция «Технологическая карта» в [workspace-ui-revision.md](design/workspace-ui-revision.md). Независимый [UX review](design/workspace-ui-ux-review.md) сначала выявил2P1/1P2; входы copy/paste/delete, плоские Столы/Шаги и фокус при выборе уточнены. Повторный concept gate **APPROVED**, root прочитал отчёт §4. Разрешена реализация по новым контрактам, фактическая final visual/UX QA впереди.
- Браузером подтверждены гостевой вход, создание синтетического проекта, editor/selected object и analysis desktop/mobile. Исходная mobile-компоновка оставляет Canvas начиная примерно с648px, основные данные анализа ниже первогоэкрана; это baseline-дефекты для переработки, не screenshots готового решения.
- Повторный functional freeze: авторские194/28files PASS и3TS targets exit0, логи прочитаны root. Independent original4probes и23/5files PASS; новый реальный Back выявил потерю актуальной selection (H4-F05,1/1RED). Исправление продолжается; H4 ещё не принят. Три frontend writers распределены без пересечения файлов, B/C пока готовятся read-only.
- QA baseline capture завершён:6 состояний/12 PNG/18 assertions PASS/0 uncaught page errors/exit0, `/tmp/pf-redesign-baseline/{capture.log,capture.exit,result.json}`. Реальный guest UI, синтетический проект, editor/Inspector/analysis/8D, отдельные desktop/touch contexts; без mocks и IDB injection. Root прочитал evidence и лично открыл mobile editor PNG; UI author получил все пути для личного V-аудита. Это исходный layout, не приёмка редизайна.
- F05 исправлен: author204/29files PASS; независимый функциональный gate **APPROVED**,5+53+3 PASS (actualBack/samehash/exactselection/scale/guard/spotlight/lateeffects), логи и основной checkpoint-код прочитаны root. Неблокирующий F06: при правильном fallback удалённого H-focus нет пояснения,1/1RED; assigned A перед финалом. Shared types/CSS готовит A, B/C начали scoped RED tests; production редизайн ещё не принят. [План финальной QA](plans/2026-12-05-interface-qa.md) принят как DESIGN ONLY.
- Общий frontend release выдан: shared6types/80tokens/12roles опубликованы, root прочитал source/prep/types/build logs; B RED16/11, C RED16/13 готовы. A predecessor достиг runtime105-turn limit после freeze/publication; soleAownership передан новому `redesign_shell`, B=`redesign_metrics`, C=`redesign_support`. Код и evidence сохранены, конфликтующих writers нет. Все три реализуют свои области; финальные tests/types/build/browser/visual/independent review ещё впереди.
- Root независимо сравнил все80approvedCSStokens сUIспецификацией:0mismatch,102rootdeclarationsвключаютlegacyaliases, forbiddenCselectorsотсутствуют. A закрыл F06 и UX13 targeted29/2PASS; root сам повторил originalindependentfallbackprobe **1/1PASS,exit0** (`/tmp/pf-root-f06-probe.log`) и прочитал actualrestorecode. F01–F06 закрыты на функциональномbaseline; это не приёмка нового frontend.

## Продолжение H4 — рабочая поверхность редактора

- Продолжена реализация запроса пользователя: отдельные проекции «Схема»/«КПСЦ», рабочие инструменты и способы переноса, создание шага с явным рабочим местом из rail/catalog/Inspector; выбор вида сохраняет исходный документ и координаты схемы.
- После review исправлены концы связей (только существующие группы и расчётные узлы, без step/ref/sticky/edge/container), проверяется уникальность ID; в connect-mode неподходящее текущее выделение заменяется первым валидным выбранным узлом. Для КПСЦ SCC-узлы/рёбра разделены с downstream-зависимостями; мобильный выбор транспорта закрывает каталог и возвращает карту.
- Текущий root gate после этих изменений: frontend **1456/1456, 99 файлов**; `npm run typecheck`, `npm run build`, `git diff --check` — exit0. Релевантный E2E discovery запускается, но browser cases не стартуют: установленный Playwright Chromium отсутствует. Live screenshot QA не подтверждён: старый localhost недоступен, browser navigation через CUA остановлена после ограничения URL policy. Независимый финальный code review ещё выполняется.
- Открытый следующий этап: дождаться результата review, закрыть реальные замечания и повторить gates; затем выполнить актуальный скриншотный desktop/mobile аудит с доступным браузером и запустить E2E после доступности Chromium.

## Возобновление 05.12.2026 — H3B

- Пользователь разрешил продолжение. Работа ведётся по [плану завершения persistence](plans/2026-12-05-hierarchy-persistence-completion.md); исходные незакоммиченные изменения сохранены.
- Ветка `codex/app-completion`, исходный HEAD `874d769`. Уже зафиксированы `d53d89f` (атомарная editable migration) и `874d769` (новые server projects v3). Фактический код — **schema3 / engine2.2.0-provisional**. Упоминания текущего schema2/engine2.1 ниже отражают состояние до этих коммитов, а не действующую версию.
- Свежий baseline до новых исправлений: `NODE_OPTIONS='--no-experimental-webstorage' npm test -- --maxWorkers=1` — **1242/1242, 75 файлов, exit0, 58,23с**; `npm run typecheck` — **exit0**, app/engine/E2E. Логи: `/tmp/pf-h3b-baseline-test.log`, `/tmp/pf-h3b-baseline-types.log`. Это не приёмка последующих правок.
- **H3B принят.** Исправлены invalid-H recovery/loss conflict, stale optimizer/linked8D apply, lifetime/revision guards снимков и cross-tab undo/redo. Финальный полный root frontend: **1267/1267,78 файлов,50,51с,exit0** (`/tmp/pf-h3b-final2-test.log`); независимый QA: три TypeScript targets и production build exit0 (85 modules/PWA12entries587,05KiB, `/tmp/pf-h3b-final2-{types,build}.log`). Reviewer после исправления Major: **APPROVED**,166/166,7 файлов,exit0, открытых замечаний нет. Это приёмка H3B, не H4/релиза.
- Пользователь поручил самостоятельно идти к цели. Активная цель включает H4 по [плану UI и интеграции](plans/2026-12-05-hierarchy-ui-completion.md), затем независимые QA/review и все доступные gates. Принятые UX→UI→UX документы не перепроектируются.
- Browser: после предоставления пользователем @Browser CUA подключён, Vite5173 запущен через штатную escalation после sandbox EPERM, стартовый экран приложения виден. Auto-review отклонил guest login как создание локальной сессии/данных без конкретного согласия; пользователь явно разрешил guest login и синтетические проекты, вход и создание проекта через CUA выполнены. Равнозначные обходы до согласия не выполнялись. Прежние MachPort/stream-decode сбои исторические; H4 screenshots/E2E пока не получены.
- Свежие backend checks: Ruff PASS, mypy40files PASS. Затем QA поднял отдельный tmpfs PostgreSQL17 (`process-factory-h4-qa`,127.0.0.1:55442,без .env/pull/основных volumes): полный suite **167PASS/0SKIP,23,39с,exit0**, включая hierarchy/schema3/OCC/auth/migrations. Root прочитал `/tmp/pf-h4-backend-gate.23T3wI/{pytest.log,pytest.exit,compose-down.log}`. Cleanupexit0, только свой стенд остановлен. Это API/DB через ASGITransport, не Uvicorn/Nginx/browser.
- Прежние production/DB результаты ниже исторические; повторные прогоны текущего дерева ещё не выполнены. Неизвестные M/B2/Q1 правила не подменяются предположениями.

## Текущий этап: приложение по материалам

Исследование `91153d3` используется для разработки. Цель активна: общая приёмка и все подтверждённые сценарии ещё не завершены. Исторические разделы ниже не заменяют актуальные результаты.

- Ветка `codex/app-completion`; проверенные блоки фиксируются отдельно. Последние этапы: `c2f3fa2` — инфостенд/приёмка; `9e2154b` — ручные отметки; `fc8a71d` — stale guard оптимизатора; `fcf3a6b`/`0f9d247`/`d924609` — VERSION; `f2ed4d1` — VERSION browser; `72185f2` — PWA-update tests; `f1c24ab` — настоящий offline reload; `ea57c82`/`8175483` — Q0 geometry/playback; `f5e9633` — принятый H-контракт. Материалы/настройки и несвязанные правки не добавляются массово.
- Последний полный root frontend после H1A3: **1175/1175 PASS,71 файл**, `npm test -- --maxWorkers=1` (44,08с), session61156 exit0; все три targets `npm run typecheck` и `npm run build` — PASS,82modules/PWA12entries567,41KiB. Включает199 чистых hierarchy tests. Runtime пока schema2/engine2.1, H-core не подключён; этот результат не доказывает будущие H3/H4/M.
- **Q0 реализован и проверен в текущем scope.** Core/compact save: независимый APPROVED96/96; engine2.1.0-provisional/schema2, overflow cap200000 без остановки DES, точный final, immutable old runs. Playback:0/H/дробные события, scope/hash/draft guards, один срез карты/таблицы, ref-exclusion и честный K/N fallback. Original browser10PASS/1FAIL выявил clientRect/SVG-unit bug; root RED→GREEN с inverse screenCTM. После исправления: независимый review60/60 APPROVED, root976/typecheck/build и новый production **11/11 PASS,28,1с**, output `/tmp/pf-q0-buffer-results-ctm`. Root просмотрел actual fractional K2/N2 и CSS200K0/fallback PNG. Коммиты `ea57c82`/`8175483`. CSS zoom не является native browser zoom; native200/screen-reader gate не доказан, caption/local-scroll и прежние P3 остаются в visual backlog.
- Numeric/8D lifecycle и App freshness закрыты: exact revision/ABA, поздние SAVE/DELETE, разные owner/cache/project/sheet, скрытый dirty InspectorA не загрязняет cleanB и снова блокирует snapshot при возвратеA. Escape очищает cache до clean callback. Root24 связанных теста и независимые18 — PASS; metrics scope/remount/reload включены в общий910. Дополнительный независимый review optimizer/raw-draft stepper **APPROVED,65/65**; смена dirty-состояния снимает feasibility confirmation.
- На именованном `pf-acceptance`/5300 обновлены **только api/web**, db/volumes не пересоздавались. Build session55927 exit0; `scripts/smoke_stack.py --url http://127.0.0.1:5300` — PASS SPA/assets/API/DB/auth/Swagger/PWA. Test-only overlay сохранил rate-limit=false/demo-seed disabled. Реальные production regression **58/58 PASS без skips**,5,7мин, root session85919/output `/tmp/pf-dec03-regression-results`: VERSION, guest, live/OCC/checker, map problems, offline, PWA, spotlight и responsive. Q011 — отдельный прогон на той же сборке, не один общий69-case запуск.
- Прежняя матрица47 (44PASS/1FAIL/2SKIP, затем целевые повторы) — историческая. Актуальный чистый production-прогон58/58 выше расширяет её; будущие H-изменения требуют новых сценариев и полного повторения после последней правки.
- Restart/persistence ранее **PASS** на5300: именованный restart db/api/web без down/-v, fresh UI login/reopen45→46; API project/run/runlist/acceptancelist и SHA256 до/после совпали (`/tmp/pf-restart-check/{before,after}.json`). Это историческая проверка; после будущей активации H её повторить. Seed был выключен, активная seed-idempotency не доказана. На acceptance пока прежний backend; новый H2 проверен отдельно и ещё не пересобран в контейнер.
- Независимый Designer повторно проверил реальные desktop/tablet/mobile PNG:VA01–05 P2 закрыты; **VA06–08 P3 остаются** (branching callout collision, видимость исключения метизов при горизонтальном скролле, перенос текста/сумм при text200). Девять визуальных тестов прошли повторно в текущих17. CSS zoom200 не выдаётся за native browser zoom или screen-reader проверку.
- B1 завершён (`241ae7d`):58 source-linked норм, суммы83/66/13/61/35/39/102/171/82/22, всего674. Нормы не названы замерами,587с не объявлены ВПП. **B2 не завершён**: неизвестные supply/finance/quality и другие обязательные данные не заменяются0/100%.
- **VERSION закрыт в текущем v2 scope:** `fcf3a6b` — legacy/current allowlist до миграции; `0f9d247` — API/IDB/template/store/sync/conflict/recovery. Unsupported records/outbox/history не переписываются. Reviewer нашёл template await race; root2RED→35PASS, независимый35PASS/APPROVED. Root976/typecheck/build после последней правки. `f2ed4d1` добавил два реальных production browser cases, оба PASS в58/58: unsupported import сохраняет проект/URL, raw future IDB после reload сохраняет record/outbox без relabelling.
- **Серверный VERSION** `d924609`: create-run отвергает несогласованную/неподдержанную внешнюю версию без изменения historical response metadata. Настоящий RED4FAIL/28PASS на isolated PostgreSQL17.12; root полный **110/110 pytest PASS**,19,25с, Ruff PASS/mypy39 PASS. Независимый32/32 PASS/APPROVED. Использован только существующий test PostgreSQL localhost55440 и random conftest schemas, не acceptance/preview DB. API-контейнер пересобран; smoke и58production cases PASS на новой сборке.
- **M-RAW containment** `a4103fc`: убран unsafe handler назначения существующего шага, текущее РМ read-only с объяснением. Root2RED→10PASS и общий976; независимый APPROVED. Это ограничение небезопасной операции, **не готовая M**. Workspace-regressions `72c131a` и guest/responsive E2E `1f52353` также зафиксированы.
- Независимый [remaining-scope audit](reviews/2026-12-02-materials-next-scope.md) подтверждает незавершённые **H/M/B2/Q1**. [ADR-0006](decisions/ADR-0006-process-hierarchy.md) принят в `f5e9633`; [UX flows](design/process-hierarchy-flows.md), [UI-концепция](design/process-hierarchy-ui.md) и [независимый UX review](design/process-hierarchy-ux-review.md) приняты, H-UX-01 исправлено (доступ к исходному потоку из group-view). Концепция/review — `f8c5a43`, не rendered UI.
- **H1A завершён как чистый sidecar:** `9ce7e16` — types/validation79; `8eb1209` — projection33; `5556c90` — commands87. Root прочитал код, воспроизвёл112 projection/validation и полный1175 после финальных commands. Найденные whitespace-only/dependency-shape/oversized-confirmation дефекты закрыты RED→GREEN. Exact cut/parallel/nonconvex, no mutation, целый cascade и согласие проверены. [Commands review](reviews/2026-12-03-hierarchy-commands-review.md) отличает root-вердикт от предварительного внешнего review: агент нашёл Minor и прошёл194/allTS, но достиг лимита до финального отчёта. Это не выполненные persistence/UI/undo/OCC.
- **H2 завершён, `386d0f3`; независимый code review APPROVED.** Versioned backend DTO2/3, hierarchy JSONB allowlist/absence roundtrip, saved-v3 downgrade422, stale OCC409 и immutable old runs. Review выявил H2-R1: stale запрос с удаляемым листом/потерей мог получить422 раньше409. Root добавил матрицу v2/v3 × stale/current (RED2FAIL/2PASS), раннюю проверку expectedVersion с общей canonical conflict factory; атомарный SQL guard сохранён. После последней правки root полный **165/165 pytest PASS,19,44с**, session95530 exit0; независимый полный **165/165 PASS,19,00с**; Ruff PASS/mypy40 PASS. [Review](reviews/2026-12-03-hierarchy-backend-review.md) сохраняет первоначальное замечание и его подтверждённое закрытие. Только test PostgreSQL55440/random schemas; SQL layout/миграции/production не менялись. Empty seed/current frontend пока2; запись3 клиентом ждёт согласованного H1B/H3. Old runs сравниваются persisted GET→GET без выдуманной нормализации snapshot.
- Визуальная история и Q0 evidence зафиксированы в `e954250`: actual root PNG, отдельные58+11 production gates и оставшиеся P3. Native browser200 остаётся непроверенным: подключение предоставило viewport/visibility, без native zoom capability; CSS200 не подменяет этот gate.

## Завершённое исследование

В [реестре](research/materials/material-registry.md) учтены118 файлов:94 содержательных/24 технических;29PDF433страницы,4RAR подтверждены дублями. Созвон задаёт требования, методпакет — предметный ориентир, чужие презентации — идеи. Ограничения видео/Excel перечислены в реестре; исходники не переписывались.

## Исторический baseline до текущего этапа

- Реализованы конечный DES, метрики, `analyzeSheet` и консервативный оптимизатор. QA нашёл четыре регрессии; независимый review добавил ограничение качества. Все пять исправлены. Последний engine-прогон исполнителя: **355/355 PASS**, включая API-gate неподдерживаемого расчёта; независимый review основного исправления — APPROVED (354/354 до дополнительного status-теста).
- Основа ядра отдельно перепроверена root: **187/187 PASS**. При параллельной нагрузке некоторые тяжёлые DES-тесты превысили 5 секунд; повторные прогоны выполняются последовательно с одним worker, тайм-ауты не увеличены.
- Backend: root и независимый reviewer получили **65/65 PASS на PostgreSQL 17**, без skips. Ruff PASS, mypy PASS (39 модулей). Четыре не денежных поля прогонов сохраняются как Decimal38,18; миграция 0002 охраняет downgrade, удаления листов защищены общей блокировкой проекта.
- Клиентские malformed DTO, offline create/delete, DELETE404 и недопустимый upload исправлены. Последний целевой прогон исполнителя **69/69 PASS**; повторный независимый review ещё требуется. Удаление листа заблокировано до подтверждения DELETE_LOSS сервером.
- React-редактор, инспектор, настройки, проекты/auth, метрики/8D и Vite/PWA созданы. Root: `npm run typecheck` и `npm run build` — PASS. Идёт живая браузерная QA; найдены и исправляются отложенное чтение DOM-событий и границы черновиков/оптимизации.
- Полный изолированный preview-стек PostgreSQL/API/Nginx работает на `http://127.0.0.1:3000`. Root устранил ошибку PID-пути непривилегированного Nginx; `python3 scripts/smoke_stack.py` — PASS для SPA/assets/API/DB/Swagger/PWA. После последних frontend-правок нужна пересборка и повторная проверка.
- UX-концепция и дизайн-система приняты независимой текстовой UX-проверкой. Аудит актуальных desktop/mobile-снимков ещё не завершён.
- Принятый scope сохраняется: универсальный конструктор/импорт, без встроенных производственных шаблонов. Открытые расчётные допущения остаются `PROVISIONAL`.

## Выполняемые задачи

1. H1A и H2 приняты и зафиксированы (`9ce7e16`/`8eb1209`/`5556c90`, `386d0f3`); рабочий UI пока v2. Выполняется H1B/H3, root — единственный writer, архитектор проверяет migration/persistence границы read-only.
2. H1B/H3: согласованно активировать schema3/engine2.2, editable migration без автоматического PUT, atomic IDB/outbox и earliest expectedVersion, durable owner/revision/permission guards, whole undo/redo и snapshots. После этого H4 по уже принятой UI-концепции: persisted root→process→РМ→steps, исходные edge IDs на схеме/КПСЦ и independent actual browser/visual QA.
3. Поддерживать доказательства E2E: два Minor по силе assertions закрыты — actual computed text2x и подтверждённый controlled lazy-chunk. Исполнитель RED3/3→GREEN3/3(7,8с), root независимый **3/3 PASS,8,5с** + typecheck:e2e; `/tmp/pf-root-ux-e2e-quality-20261203`. UI не менялся. Коммиты `c0598c2` (map-form), `9ce0ee1` (spotlight); `cfbb5e7` (live/OCC/checker), `6799b3e` (Ishikawa offline) прошли исходный58-suite.
4. Завершить M по подтверждённому смыслу и явным предметным решениям; решить B2 unknown inputs без выдуманных фактов, Q1 periodic supply после точного контракта. Закрыть оставшиеся visual P3 и обновить матрицу требований.
5. После финальных правок повторить полные frontend/backend/production E2E gates, persistence и инструкции запуска. Цель полного приложения остаётся активной.

Готовые блоки фиксируются отдельно на `codex/app-completion`: `22290f1` — план/критерии; `038d77f` — UX/UI; `be4f39a` — основа ядра; `b6aa289` — backend persistence/миграции; `e09f06c` — API/сервисы/интеграционные тесты. Незавершённые UI и клиентские правки в эти коммиты не включены.

`MASTER_SPEC_FOR_AGENTS_REVISED.md` отсутствует; используется имеющийся `MASTER_SPEC_FOR_AGENTS.md` с зафиксированными поздними уточнениями scope. Неизвестные производственные правила не изобретаются.

---

## История предыдущего этапа

## Фактическое состояние

- Task 1: присутствуют канонические типы v2, фабрики пустых проектов/листов и две полные синтетические фикстуры. Миграция документов переведена со `structuredClone` на локальную глубокую копию без host API; сохраняет невалидный числовой ввод и изолирует вложенное состояние.
- Task 2: реализованы `frontend/src/engine/hash.ts`, `validator.ts`, `criticalPath.ts`, `graphValidation.ts`, `validationValues.ts` и отдельные тесты хеша/валидации/CP. SHA-256 синхронный, чистое ядро проверяется без DOM и ambient Node-типов. Синтетические нижние оценки CP — `148 с` / `560 с`.
- Task 4, часть НЗП/финансов: реализованы `frontend/src/engine/nzpAndFinance.ts`, `money.ts` и тесты расчётов; финансовая часть этапа основы завершена.
- **Приёмка предыдущего этапа основы: QA — PASS; независимый code review — APPROVED.** Замечания Major/Minor закрыты, проверки повторены после последней правки этого этапа. Это исторический результат, не приёмка текущего DES.
- Task 3, конечный DES: архитектурный план принят, реализация поручена `senior-developer`; QA и независимый review этого этапа ещё не выполнены. Поддерживаемая область требует явно заданного конечного supply либо `stockQty`; политика бесконечной подачи, Ямазуми/БКИЗП и полноценный маршрут доработки этим этапом не закрываются.

Task 2 завершён. На старте DES `simulator.ts` отсутствовал; его реализация в работе и завершённой не считается. Метрики, оптимизатор и единая точка входа ядра пока отсутствуют; Task 3 и Task 4 целиком не завершены. В backend есть часть `app/core`, но нет `app.main`, миграций, ORM/API и полного серверного сценария. Vite-приложение, UI и полные интеграционные/E2E-сценарии приложения отсутствуют. README описывает целевое полное развёртывание; продукт пока нельзя считать готовым к запуску.

## Решения для продолжения

- Все неподтверждённые расчёты сохраняют `PROVISIONAL`. CP не подменяет симуляционное ВПП, длительность не делится на `staff`.
- Последовательные зависимости шагов по умолчанию сохраняются при частичном заполнении `dependsOnStepIds`; явный `[]` задаёт корневой шаг. Группа хранит отдельно исходную длительность пути шагов и эффективный elapsed-цикл; для последовательных шагов длительности суммируются. Ручные/контрольные отметки проверяются по границам и сетке смены.
- Ставки округляются half-up до целых `bigint`-копеек до агрегации: две ставки `1.005 ₽` дают `2.02 ₽` независимо от группировки. Переполнение накладных группы диагностируется без исключения и изменения исходного ввода.
- Финансовая база — одна смена: ФОТ/аренда/накладные узлов делятся на число смен периода; фактор ОХР применяется напрямую; оборудование амортизируется по числу смен амортизации. Рабочие дни не дают дополнительного делителя.
- Дробные количества НЗП, выпуска и брака разрешены; дробный срок амортизации допустим при значении не меньше 1.
- Конечный НЗП отделён от расходов в `normalized_period`. Неизвестный выпуск даёт неполные суммы, `unitCostRub: null` и `divisionByZero: false`; нулевой выпуск — отдельный div/0.
- Операторы/столы всегда выводятся из графа, поскольку ручных полей количества в контракте нет. При `deriveCountsFromGraph: false` используются заданные количества ОТК, логистов и инвентарь шуруповёртов. Положительная стоимость оборудования графа имеет приоритет над глобальным инвентарём только при `deriveCountsFromGraph: true`.
- Положительный `totalAreaSqm` переопределяет сумму площадей графа; иначе берётся эта сумма. Затраты перевозок на произведённую единицу остаются явным допущением `PROVISIONAL` до интеграции DES.
- В исходном плане ожидаемые для ФП `1257 с` расходятся с полным маршрутом: `587 + 587 + 8 × 15 = 1294 с`. До согласования границ маршрута это открытое расхождение; исходные спецификации не изменены.

## История приёмки основы ядра

После последней правки предыдущего этапа основы основным агентом и QA независимо выполнены:

- `cd frontend && npm test` — **187 тестов пройдено, 5 файлов пройдено, 0 ошибок**.
- `cd frontend && npm run typecheck` — код выхода 0; включает основной TS-проект и `tsconfig.engine.json`.

В составе набора — `frontend/src/engine/__tests__/engine.integration.test.ts`: 22 сценария с реальными вызовами модулей без моков, включая 150 воспроизводимых DAG (seed `20261128`). Независимый reviewer выдал **APPROVED** после закрытия всех замечаний и отдельных проверок округления денег, группировки и переполнений.

Production build, backend, UI и Docker Compose в рамках этого этапа не подтверждены.

## Baseline текущего DES-этапа

До начала реализации симулятора зафиксировано состояние текущего дерева:

- `cd frontend && npm test` — **187 passed / 10 failed**: существующая основа проходит, 10 сценариев незавершённой заготовки `simulator.test.ts` падают из-за отсутствующего `frontend/src/engine/simulator.ts`.
- `cd frontend && npm run typecheck` — ошибка **TS2307**: тест ссылается на отсутствующий модуль `../simulator`.

Это стартовый baseline, а не результат после реализации. Приёмка DES потребует свежих проверок после последней правки, независимых QA и code review. Исторические 187 зелёных тестов и APPROVED выше не заменяют эти проверки.

## Следующие шаги

1. Завершить реализацию и приёмку [конечного DES](plans/2026-11-28-des-simulator.md): явная подача материалов и начальный НЗП, общий логист, параллельные ресурсы, слияния ветвей, ограничения буферов, классификация брака/доработки и отметки времени.
2. Метрики Ямазуми/БКИЗП → оптимизатор → `analyzeSheet`; затем свойства детерминизма всего конвейера на случайных DAG.
3. Backend/API и UI по исходному плану с отдельной интеграционной, визуальной и E2E-приёмкой. Встроенные производственные шаблоны по-прежнему отложены.
