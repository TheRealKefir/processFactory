# Engine Metrics Implementation Plan

> **For agentic workers:** Codex execution: основной `workforce-orchestrator` назначает одного исполнителя `senior-developer` либо `frontend-developer`, затем передаёт результат QA и независимому reviewer. Начинать реализацию только после приёмки конечного DES. Основной агент код не пишет; повторная авторизация пользователя на уже порученную разработку не требуется.

**Goal:** Реализовать `metrics.ts`: ресурсный Ямазуми, гейт такта, предполагаемое узкое место и БКИЗП с явным разделением ручного факта и симуляционного прогноза.

**Architecture:** Две чистые функции поверх существующих доменных типов: разрешение источника выпуска и вычисление метрик. `metrics.ts` не запускает DES и не пересчитывает финансы; он принимает результаты того же листа и сохраняет их происхождение в правилах выбора данных и диагностике.

**Tech Stack:** Существующие TypeScript strict / ES2023 и Vitest, без новых зависимостей.

**Spec:** [Доменный контракт](../contracts/domain-and-engine.md), §3 и §4.5; `MASTER_SPEC_FOR_AGENTS.md`, §4.6 и §4.8; [исходный Task 3](2026-11-27-process-factory-implementation.md); [границы конечного DES](2026-11-28-des-simulator.md).

## Global Constraints

- Существующие `SimulationResult`, `StationMetrics`, `PersonnelMetrics`, `BottleneckResult`, `BzpSummary` и `FinanceResult` сохраняются без изменений; `domain.ts` в этом этапе не редактируется.
- Чистое ядро без React, DOM, Node, сети, storage, случайности и текущего времени; `lib: ["ES2023"]`, `types: []`.
- Длительность отдельного изделия не делится на `staff`. Исходные `durationSec` и `elapsedCycleSec` не меняются при расчёте загрузки.
- Никаких специальных ветвлений по ID/названиям листов/шаблонов. Порядок сравнения ID — существующий `compareIds`.
- Финансы, прогноз и ручной факт нельзя смешивать: результат DES не подставляется вместо отсутствующей конечной ручной отметки.
- Не входят: optimizer, `analyzeSheet`, backend, UI, сравнение листов и переопределение supply/доработки DES.

## Review Focus

1. Недокормленный конечный поток: низкая фактическая utilization не доказывает соответствие станции требуемому такту.
2. `serial` с несколькими назначенными людьми и `parallel_split`: дополнительные люди не создают независимые производственные слоты.
3. Неизвестный ручной выпуск и цель0: нельзя показывать служебное числовое значение frozen-контракта как подтверждённые 0%/100%.
4. Одинаковая нормализованная загрузка: выбор узкого места не зависит от массива или фактического недокорма одного из участков.
5. Неизвестное качество первичного предъявления: финальный ручной good count и simulated raw не образуют согласованный знаменатель.

## Файлы и точные интерфейсы

| Файл | Владелец и назначение |
|---|---|
| `frontend/src/engine/metrics.ts` | Один назначенный senior/frontend-исполнитель: обе функции и private helpers |
| `frontend/src/engine/__tests__/metrics.test.ts` | Тот же исполнитель: числовые acceptance-сценарии и контракты |
| `frontend/src/engine/__tests__/metrics.regression.test.ts` | QA после реализации, только при необходимости независимых регрессий |

Другие файлы не меняются. Frontend-профиль здесь выполняет работу над чистым TypeScript-модулем; никаких компонентов, stores, CSS или дополнительного frontend-каркаса.

```ts
interface MetricsOutputBasis {
  source: 'simulation' | 'manual' | 'test_zero' | 'unavailable';
  effectiveGoodOutput: number | null;
  qualitySource: 'simulation' | 'unavailable';
  qualityYieldPct: number | null;
  diagnostics: ValidationDiagnostic[];
}

resolveMetricsOutput(
  sheet: ProcessSheet,
  simulation: SimulationResult | null,
): MetricsOutputBasis;

interface MetricsSimulationInput {
  simulation: SimulationResult | null;
  stationMetrics: readonly StationMetrics[];
  personnel: PersonnelMetrics;
  diagnostics: readonly ValidationDiagnostic[];
}

computeMetricsAndBzp(
  sheet: ProcessSheet,
  graph: NormalizedGraph,
  simOut: MetricsSimulationInput,
  finance: FinanceResult,
): {
  taktStatus: TaktStatus;
  bottleneck: BottleneckResult;
  bzp: BzpSummary;
  stationMetrics: StationMetrics[];
  diagnostics: ValidationDiagnostic[];
};
```

Локальные интерфейсы объявляются в `metrics.ts`; они не меняют сериализуемый доменный контракт. Структурно `MetricsSimulationInput` принимает результат DES без импорта `simulationRuntime` или его private-типов. Тесты могут конструировать эти существующие доменные результаты напрямую; один интеграционный сценарий вызывает реальный принятый DES.

Предусловие: `graph`, `simOut` и `finance` относятся к тому же `sheet`; финансы рассчитаны существующим `calculateFinance` от того же `effectiveGoodOutput`. Метрики не способны доказать происхождение произвольно переданного `FinanceResult`, поскольку в нём нет inputHash/output basis, и не дублируют для проверки денежные формулы.

## Ямазуми: ресурсный смысл и гейт

Для активной станции (все kinds кроме warehouse/output/ref) пусть `D = elapsedCycleSec ?? durationSec`. Используется существующее нормализованное elapsed: при отсутствии override оно уже равно длительности; значение0 допустимо. Отрицательное, отсутствующее, неконечное значение и нецелый/неположительный staff не считаются корректным cycle.

`loadPct` — требуемая доля производственной мощности для обработки **одной единицы на каждый такт**, а не фактическая доля занятых секунд за конечную смену. Это явная предварительная модель одинакового требования «один комплект на станцию на единицу выпуска»; граф с несколькими независимыми продуктами/выходами текущий контракт спецификацией спроса не оснащён.

| Режим | Требуемый рабочий интервал на единицу | Производственная доступность на один такт `T` | `loadPct` |
|---|---|---|---|
| `serial` | `D` секунд одного рабочего слота | `T` секунд единственного рабочего слота, независимо от extra staff | `100 * D / T` |
| `parallel_independent` | `D` человеко-секунд одного полного изделия | `staff * T` человеко-секунд независимых слотов | `100 * D / (staff * T)` |
| `parallel_split` | `staff * D` человеко-секунд совместной команды | `staff * T` человеко-секунд той же команды | `100 * (staff * D) / (staff * T)`, вычисляется как `100 * D / T` |

Знаменатель independent отражает сумму доступных интервалов независимых ресурсов; это не новый cycle time `D / staff`. Например, D180/staff2/T120 даёт demand load75%, но каждое изделие по-прежнему обрабатывается180с; `elapsedCycleSec` в результате180, а не90.

Для split требуется положительный явный elapsed в соответствующей исходной группе/узле. `staff` не ускоряет команду ещё раз. Для serial staff2 второй человек остаётся в personnel-модели, но не даёт вторую машину/очередь.

`StationMetrics` строятся копированием по `stationId`; порядок результата — `graph.topologicalOrder` с сохранением только активных станций. Пасcивные вершины не попадают в Ямазуми. Существующие интервалы, `processedUnits`, `simulatedUtilizationPct` и суммы busy/available сохраняются, а не вычисляются заново по такту. Дублированные/чужие station IDs во входных метриках не допускаются.

Если для валидной станции нет строки DES, формируется её описательная строка с временными/ресурсными параметрами из graph и нулевыми numeric-полями симуляции, которые означают **отсутствие симуляционных измерений**, а не установленный простой100%. Обязательная диагностика `BOTTLENECK_ESTIMATE_ONLY` указывает отсутствие измерений; ни raw/good, ни personnel idle из этих заполнителей не выводятся.

Правила `taktStatus`, в указанном порядке:

1. Если normalized graph не имеет полной корректной ацикличной topologicalOrder, либо `taktSec` не положителен/не конечен — `NOT_APPLICABLE`; все load/isOverTakt=`null`, bottleneck=`UNAVAILABLE`.
2. Если `timeUnitConfirmed === false` — `UNCONFIRMED_UNITS`; все load/isOverTakt=`null`, диагностика `UNCONFIRMED_TIME_UNIT`.
3. Если активных станций нет или есть станция с некорректным cycle/resource — `NOT_APPLICABLE`. Корректные известные строки могут иметь числовую load, но общий граф не получает положительного статуса соответствия такту; некорректные строки — `null`.
4. Иначе любая load `> 100` даёт `OVER_TAKT`; все `<= 100` — `WITHIN_TAKT`. Ровно100 не перегрузка; произвольного допуска/округления перед сравнением нет.

Строки без confirmed gate всегда имеют `isOverTakt: null`, а не false. Нет округления внутренних процентов; промежуточное переполнение не должно выдавать Infinity: ratio считается безопасным порядком делений/проверкой конечности; непредставимый результат → null/`NOT_APPLICABLE` и существующая числовая диагностика.

## Узкое место и достоверность

- Кандидат — активная станция с известной положительной `D` и корректной моделью независимых слотов/команды. Рейтинг — убывание описанного demand/capacity отношения; `simulatedUtilizationPct`, elapsed без учёта ресурсов, количество готовых изделий и порядок массива tie-break не заменяют.
- При равенстве отношения выбирается минимальный station ID по `compareIds`. У independent ресурсы учитываются в рейтинге и при закрытом gate, но наружу loadPct остаётся null. Сравнение дробей не должно создавать переполнение или вводить epsilon, меняющий порядок близких нагрузок.
- При закрытом gate допустим только предполагаемый кандидат по введённым длительностям/модели; `loadPct: null`, `confidence: 'PROVISIONAL_ESTIMATE'`, `reasonRu` прямо сообщает, что сравнение с тактом заблокировано.
- При отсутствии положительных кандидатов — все идентифицирующие/числовые поля null, `confidence: 'UNAVAILABLE'`, русская причина. Все нулевые станции могут иметь `WITHIN_TAKT`, но не получают искусственно назначенное «узкое место».
- В этом этапе кандидат всегда `PROVISIONAL_ESTIMATE`: конечный explicit supply и предварительные политики транспорта/буферов/комплектования не подтверждают стационарное узкое место реального производства. Значение `CONFIRMED_MODEL` сохранено в типе, но не выдаётся этим этапом.
- `reasonRu` при открытом gate сообщает предполагаемую станцию по требуемой ресурсной нагрузке, а не максимальную фактическую занятость. Если DES отсутствует/есть неполная модель, причина включает это ограничение. Всегда добавляется `BOTTLENECK_ESTIMATE_ONLY`, если возвращён кандидат.
- Общий логист может ограничивать фактический поток, но frozen `BottleneckResult.stationId` описывает станции, а не edge/worker pool. Нельзя объявлять найденную станцию доказанным глобальным ограничением или записывать ID логиста вместо stationId.

## Источник выпуска и БКИЗП

`resolveMetricsOutput` применяет приоритеты без изменения sheet/симуляции:

1. В auto при наличии DES: effective good = `simulation.goodOutput`, source=`simulation`. Первый-проходный quality=`100 * goodOutput / rawOutput`, если raw>0; raw0 → quality=null. Defect и rework не вычитаются повторно: DES уже разделил эти статусы.
2. В auto при отсутствии DES: effective good=null, source=`unavailable`, quality=null. Отсутствующее finite supply не превращается в 0 изделий. Диагностика причины отсутствия симуляции передаётся из simOut без придуманного запуска DES.
3. В manual: только единственная корректная отметка с `minute === durationMin` задаёт effective good, source=`manual`. При отсутствии, дубле или нарушении валидности/монотонности ручных отметок effective good=null, source=`unavailable`, диагностика `INCOMPLETE_MANUAL_DATA` (а для конкретного дефекта — существующий соответствующий manual-код). Нет выбора «последней» произвольной отметки и нет fallback на DES.
4. В manual качество первого предъявления=`null`, qualitySource=`unavailable`: финальный good count не содержит raw первичных предъявлений, scalar rework может пересекаться с good. `shiftConfig.qualityYieldPct` — параметр модели, а не автоматически подтверждённое наблюдение; simulated raw нельзя смешивать с manual good. Информационная `PROVISIONAL_QUALITY_APPROXIMATION` объясняет, что исходных данных для фактической доли первичного предъявления нет; это не делает известный конечный manual good неизвестным.
5. `testDivZeroMode` последним переопределяет только effective good в0, source=`test_zero`; физические simulation counts, quality и marks сохраняются. Финансы для этого вызова должны быть подготовлены тем же существующим finance-правилом.

Проверка manual на этом ограниченном шаге переиспользует уже имеющуюся валидацию листа; не создавать вторую версию правил отметок. `resolveMetricsOutput` может получить диагностику через существующий validator и выбирать относящиеся к `manualMarks` ошибки. Несвязанные с отметками ошибки других частей листа не превращают известный ручной итог в0/неизвестный. Общий `computeMetricsAndBzp` для невалидного normalized graph блокирует Ямазуми/такт отдельно.

БКИЗП:

| Поле | Источник и правило |
|---|---|
| `safetyOk` | `accidentsCount===0 && nearMissCount===0 && violations.every(count===0)`; не зависит от прогноза |
| `qualityYieldPct` | Только разрешённый выше согласованный источник; raw0/неизвестное первичное предъявление → null |
| `orderCompletionPct` | При known effective good и target>0: `100 * effectiveGoodOutput / targetOutput`; допускает >100%, без cap |
| `profitRub` | Точно `finance.profitRub`, без денежной арифметики и пересчёта от simulated output |
| `personnelIdlePct` | Из `simOut.personnel.personnelIdlePct` только при наличии согласованного DES; иначе null. В manual это всё ещё сценарная оценка персонала, не ручной факт |

**Ограничение frozen-контракта:** `BzpSummary.orderCompletionPct` и `profitRub` имеют тип number, в них нет nullable/status. Для неизвестного выпуска либо target0 поле `orderCompletionPct` заполняется служебным0 с обязательной диагностикой; **это не значение фактического процента выполнения**. Неизвестный output сохраняется `null` в `MetricsOutputBasis`, а уже существующие `SheetAnalysisResult.effectiveValidOutput/outputStatus` должны впоследствии сопровождать BzpSummary. Пользовательский слой не вправе интерпретировать отдельно этот числовой заполнитель как факт0%; изменение nullable-контракта в данный этап не входит.

Для target0 используется `DIVISION_BY_ZERO` с `fieldPath: 'shiftConfig.targetOutput'`, без изменения `finance.divisionByZero`. Для неизвестного manual — `INCOMPLETE_MANUAL_DATA`; для отсутствующего DES сохраняются его причины отказа, переданные в `simOut.diagnostics`. Если simulation=null без объясняющих diagnostics, добавляется принятый в DES `SIMULATION_INPUT_UNSUPPORTED` с русским сообщением об отсутствии данных прогноза. Новые диагностические коды этот этап не вводит.

При unknown good финансы могут содержать уже существующий предварительный неполный `profitRub`; он копируется как есть и не становится подтверждённой прибылью фактической смены. `finance.accountingStatus/costScopeLabelRu` и диагностический контекст должны сохраняться у вызывающего слоя; метрики не могут повысить их достоверность.

Диагностики объединяются в стабильном порядке: входные DES → output basis → station/takt/bottleneck. Точные дубликаты по всем полям удаляются без удаления разных причин с одинаковым code. Финансовые diagnostics передаёт вызывающий слой отдельно: в `FinanceResult` самого списка диагностик нет.

## Числовые acceptance-сценарии

Общие настройки: T120с, confirmed=true, валидный graph; времена указаны в секундах. Во всех тестах исходные длительности/ресурсные интервалы сохраняются.

| ID | Вход | Ожидается |
|---|---|---|
| M1 | serial D180 staff2 | load150%, elapsed180, isOver=true, `OVER_TAKT`; второй человек не создаёт независимый слот |
| M2 | independent D180 staff2 | load75%, elapsed180, `WITHIN_TAKT`; исходный cycle не меняется на90 |
| M3 | split raw180, explicit elapsed90, staff2 | load75%, elapsed90; повторного ускорения до45с нет |
| M4 | independent D240 staff2 | ровно100%, isOver=false, `WITHIN_TAKT`; D240.0001 → >100 и `OVER_TAKT` без округления |
| M5 | M1–M3, confirmed=false | `UNCONFIRMED_UNITS`; все load/isOver=null; предполагаемый кандидат допустим, наружная bottleneck.load=null |
| M6 | станции `z` serial D120/staff1 и `a` independent D240/staff2 | одинаковая load100%; bottleneck=`a` независимо от порядка входа и различий фактической utilization; confidence=`PROVISIONAL_ESTIMATE` |
| M7 | A serial D240, DES busy24/available240, utilization10% из-за малого supply | demand load200%, utilization остаётся10%; takt=`OVER_TAKT`; ни completed=true, ни low utilization не дают CONFIRMED_MODEL |
| M8 | только пассивные вершины / невалидный graph / все активные D0 | соответственно `NOT_APPLICABLE` / `NOT_APPLICABLE` / `WITHIN_TAKT`; bottleneck во всех трёх `UNAVAILABLE` |
| M9 | auto DES raw10/good6/defect3/rework1, target10, finance.profit=-123.45, personnel idle25 | quality60%, order60%, profit-123.45, personnel25%; повторного вычета defect/rework нет |
| M10 | auto DES raw0/good0, target10 | quality=null, order0% как известный результат; это отличается от simulation=null / effective good=null и обязательной диагностики |
| M11 | manual final fact6, simulation raw10/good8, target10, finance от manual good6 | effective source manual/good6, order60%, quality=null; simulated80% качества и good8 в manual BZP не подставляются |
| M12 | manual только отметка раньше конца; либо дубли/снижение fact | good=null, source unavailable, diagnostic manual; служебный order0 не считается фактом, quality=null, никакого fallback на simulated8 |
| M13 | known good3, target2 / target0 | order150% / служебный0 с `DIVISION_BY_ZERO` по target; finance-флаги не меняются |
| M14 | M9 + testDivZero=true, finance от effective0 | effective good0/source test_zero, order0; физический DES raw10/good6 и quality60% сохранены |
| M15 | происшествия0, nearMiss0, все violations0; затем по отдельности каждое из трёх нарушено | safety true; затем false для каждого варианта; прибыль на safetyOk не влияет |

Дополнительные проверки: clone/deep-freeze входа; двойной вызов identical; неизвестный cycle/null time; отсутствующий/чужой stationMetrics ID; непредставимый ratio; manual fact0 на **конце** смены остаётся известным0; отсутствие DES не создаёт fabricated personnel idle100%; входные diagnostics с одинаковым code и разными fieldPath не теряются.

## Выполнение и приёмка

### Task 1: Output basis и ресурсные метрики

- [ ] После принятого DES назначить одного владельца трёх разрешённых файлов; не запускать параллельные правки `metrics.ts`.
- [ ] Написать красные `metrics.test.ts` для M1–M8, M10–M14 и неоднозначных manual-отметок; подтвердить отсутствие функции/поведения целевым Vitest.
- [ ] Реализовать `resolveMetricsOutput`, ресурсную load и gate/bottleneck по таблицам; не импортировать private DES runtime и не менять доменные типы.
- [ ] `cd frontend && npm test -- src/engine/__tests__/metrics.test.ts`; числовые assertions проходят. `cd frontend && npm run typecheck` — код0, включая чистый engine config.

### Task 2: БКИЗП и интеграционная связь

- [ ] Добавить красные проверки M9/M15 и сохранения FinanceResult/PersonnelMetrics, diagnostics provenance и no-mutation.
- [ ] Реализовать БКИЗП без дублирования денежных формул и без смешения manual good с simulated raw. Нулевой target и unknown output остаются явными ограничениями данных.
- [ ] Добавить один реальный finite-DES вызов с explicit supply: сравнить unchanged simulated utilization и вычисленную demand load; finance для того же output получить существующим `calculateFinance`. Не мокать собственные соседние модули в этом сценарии.
- [ ] `cd frontend && npm test` и `cd frontend && npm run typecheck` — все проверки проходят после последней правки.

### Task 3: Независимая приёмка

- [ ] QA независимо проверяет M1–M15, граничные0/100/>100, manual provenance и конечный supply; при найденном дефекте добавляет только содержательный `metrics.regression.test.ts`.
- [ ] Reviewer read-only проверяет ресурсный смысл знаменателя, gate, отсутствие time/staff-мутации, truthful confidence, finite-supply ограничения и zero/unknown различие.
- [ ] Замечания возвращаются единственному исполнителю; после последней правки повторяются целевые и общие проверки. Основной агент принимает фактический результат команд, а не только заявление исполнителя.
- [ ] Отдельно фиксируется, что метрики завершены только в принятой предварительной области. Отсутствующий optimizer/`analyzeSheet`, ограничения DES и неизвестные ручные данные этим не считаются закрытыми.

План готов к исполнению после DES-приёмки. Не требует новых domain-полей, изменения существующих формул DES/финансов или ожидания пользовательского решения; перечисленные ограничения достоверности сохраняются в результатах и диагностике.
