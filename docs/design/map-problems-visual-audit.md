# Визуальная приёмка проблем на карте

Дата: 28.11.2026. Проверен работающий Vite `http://127.0.0.1:5173` в headless Chromium 1255, включая повторную проверку исправлений. Основания: [UI-контракт](map-problems-ui.md), [дизайн-система](design-system.md), [UX-поток](map-problems-flow.md). Вердикт: **первоначальные существенные визуальные замечания исправлены; Blocker/Major не осталось в проверенном сценарии. Один Minor по сенсорной цели Inspector остаётся.** Это приёмка пакета карты, без интерфейса конфликтов OCC.

## Метод и доказательства

Аудитор независимо запускал приложение, импортировал отдельный гостевой документ с несколькими проблемами, сохранял новые записи и измерял `getBoundingClientRect()`. Production, E2E и Git не изменялись. Первичные снимки сохранены в `/tmp/pf-ui-audit-design/`; свежая проверка после исправлений — в `/tmp/pf-ui-audit-design/recheck/`. [Измерения повторной проверки](/tmp/pf-ui-audit-design/recheck/metrics.json) содержат размеры, фокус, эксклюзивность панелей и текст открытой записи журнала. Артефакты `/tmp` локальные и не входят в репозиторий.

| Режим | Проверено непосредственно | Результат |
|---|---|---|
| Desktop 1440×900 | Маркер → проблемы; форма; ошибки; dirty → продолжение; локальное сохранение; preview | PASS, [раздел проблем](/tmp/pf-ui-audit-design/recheck/desktop-marker-open.png), [форма](/tmp/pf-ui-audit-design/recheck/desktop-form.png) |
| Tablet 768×1024, `hasTouch`, `pointer:coarse=true` | Раздел видим; каталог/инспектор поочерёдно; Dialog; ошибки/dirty/сохранение | PASS для сценария; Minor цели Inspector ниже. [Форма](/tmp/pf-ui-audit-design/recheck/tablet-form.png) |
| Mobile 390×844, touch | «Вписать» → звезда → проблемы → новая запись → ошибки → dirty/продолжить → сохранить → выбрать прежнюю → журнал | PASS: журнал содержит именно «Комплект ожидает передачи между рабочими местами.». [Проблемы](/tmp/pf-ui-audit-design/recheck/mobile-marker-open.png), [ошибки](/tmp/pf-ui-audit-design/recheck/mobile-errors.png), [dirty](/tmp/pf-ui-audit-design/recheck/mobile-dirty.png), [журнал](/tmp/pf-ui-audit-design/recheck/mobile-journal.png) |
| Эффективная область 720×450 | Reflow для области, соответствующей 1440×900 при 200%; прокрутка формы до действий, сохранение и preview | PASS. [Preview](/tmp/pf-ui-audit-design/recheck/effective200-preview.png); отдельная проверка wheel изменила `scrollTop` диалога 0→159, [видимые действия](/tmp/pf-ui-audit-design/effective200-wheel.png) |

На desktop/mobile/tablet/effective200 ширина документа равна viewport: 1440/390/768/720 px. Этот факт дополняет выполненный мобильный сценарий, не заменяет его.

## Закрытые замечания

**Major V1 — звезда открывала свойства без видимых проблем.** Раньше раздел начинался на desktop `y=1196`, кнопка создания — `y=1480`, на mobile — `y=1504`; [до исправления](/tmp/pf-ui-audit-design/desktop-marker-keyboard.png). Теперь раздел сразу под заголовком (`y=193` desktop, `y=130` mobile), кнопка видима (`y=205` mobile). Нажатие маркера переводит `document.activeElement` на именованную `SECTION «Проблемы объекта»`. Дефект закрыт.

**Major V2 — мобильные панели перекрывали друг друга.** При повторной проверке открытие каталога скрывает Inspector и наоборот; оба условия измерены `true` на mobile/tablet/effective200. [Свежий каталог](/tmp/pf-ui-audit-design/recheck/mobile-catalog.png). Дефект закрыт в проверенном сценарии.

**Major V3 — Dialog на coarse tablet имел цели 36px.** В первичном замере select и «Закрыть» были 36px. После исправления оба 44px, textarea 97/57px, действия 44px; [свежий снимок](/tmp/pf-ui-audit-design/recheck/tablet-form.png). Дефект диалога закрыт.

## Оставшееся замечание

**Minor V4 — команды раздела проблем Inspector на coarse tablet.** При 768×1024, `pointer:coarse=true`, «Зафиксировать проблему» по-прежнему `200.83×36px`, хотя требуется минимум44px по высоте. Цель достаточно широка, сценарий выполняется, но сенсорная спецификация соблюдена частично. Подтверждение: `tablet.capture` в [измерениях](/tmp/pf-ui-audit-design/recheck/metrics.json), кнопка видна за диалогом на [снимке](/tmp/pf-ui-audit-design/recheck/tablet-form.png). Исправление: в существующем scoped `@media(pointer:coarse)` добавить `.map-problem-list button { min-height:44px }`, включая «Ещё проблема» и «Открыть в журнале»; повторить bbox на tablet. Общая переработка baseline-контролов для этого не нужна.

## Визуальные свойства и ограничения

Star7 сохраняет видимые28px и область44×44 экранных CSS px при масштабе карты20%,100%,300%; номер «3» и счётчик «×3» различаются, цвет не является единственным признаком. Подтверждены Схема и КПСЦ: [20%](/tmp/pf-ui-audit-design/recheck/desktop-vsm20.png), [300%](/tmp/pf-ui-audit-design/recheck/desktop-vsm300.png). При свёрнутых шагах один «×2» на столе; после раскрытия номера4/5 возвращаются шагам без дублирования: [снимок](/tmp/pf-ui-audit-design/group-expanded.png), [измерения](/tmp/pf-ui-audit-design/scroll-and-group.json). Красные контуры в этом стрессовом документе относятся к намеренно неполному графу.

Длинная непрерывная запись переносится в preview, список ограничен двумя строками, страница не расширяется: [снимок](/tmp/pf-ui-audit-design/desktop-long-preview.png). Фокус наблюдения и возврат к кнопке создания подтверждены. Просмотрены реальные снимки QA с ошибкой IndexedDB и удержанной транзакцией: [error](/tmp/pf-ui-audit/problem-error-desktop.png), [busy](/tmp/pf-ui-audit/problem-busy-desktop.png); ввод сохранён, «Повторить»/«Сохраняем…» понятны. [Checker](/tmp/pf-ui-audit/problem-checker-desktop.png) имеет явный режим просмотра; это визуальное подтверждение, не самостоятельный аудит RBAC.

Полноценный browser-menu zoom200% и физическая экранная клавиатура телефона не проверены: выполнены эффективный reflow720×450 и просмотр QA-снимка двукратного увеличения текста. Проверка Back/идемпотентности относится к отдельной QA-приёмке; здесь её успешность по одному скриншоту не утверждается. Screen-reader и полный аудит контраста всех состояний не проводились.
