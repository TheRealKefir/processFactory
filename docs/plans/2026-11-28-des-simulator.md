# DES Simulator Implementation Plan

> **For agentic workers:** Codex execution: основной `workforce-orchestrator` делегирует реализацию через доступные collaboration-инструменты, затем последовательно проводит QA и независимый code review. Основной агент код не пишет. Шаги ниже отслеживаются checkbox-отметками.

**Goal:** Реализовать детерминированный DES конечного материального потока на DAG: ресурсы, партии, логистика, начальный НЗП, слияния, ограниченные буферы, классификация качества и контрольные отметки.

**Architecture:** Чистое TypeScript-ядро с очередью событий Min-Heap и локальным изменяемым runtime, не изменяющим входные документы. Публичный адаптер переводит события в существующие `SimulationResult`, `StationMetrics`, `PersonnelMetrics`, `ComputedShiftMark`. Подача материалов задаётся явно конечными количествами; неопределённые или неподдерживаемые условия дают типизированный отказ без правдоподобного частичного результата.

**Tech Stack:** Существующие TypeScript strict / ES2023 и Vitest; новые runtime-зависимости не нужны.

**Spec:** [Доменный контракт](../contracts/domain-and-engine.md), §4.3; [ADR-0004](../decisions/ADR-0004-simulation-and-finance-provisional-model.md), §2.2–2.3; [исходный план](2026-11-27-process-factory-implementation.md), Task 3; `MASTER_SPEC_FOR_AGENTS.md`, §4.5–4.6. Неподтверждённые уточнения этого плана перечислены отдельно и не объявляются требованиями исходной спецификации.

## Global Constraints

- `schemaVersion = 2`; существующие типы результатов сохраняются.
- `lib: ["ES2023"]`, `types: []`; внутри engine запрещены DOM, Node, React, сеть, хранилища, случайность и текущее время.
- Время — секунды `number`; отсутствие времени не заменяется нулём; длительность не делится на `staff`.
- Очередь упорядочена по `(timeSec ASC, eventSequence ASC, entityId ASC)`; строковое сравнение — `compareIds`, без зависимости от locale.
- Не допускаются ветвления по имени/ID листа, проекта или встроенного шаблона.
- Все симуляционные результаты до подтверждения методики остаются `PROVISIONAL`; финансовые формулы и существующие исходные спецификации не переписываются.
- Пользовательский ввод не округляется и не меняется ради прохождения DES.
- Проверки должны подтверждать поведение, а не только внутреннее устройство очереди.

## Review Focus

1. Нулевая длительность и большой конечный supply: завершение очереди и ограничение ресурсов вычислений без бесконечного цикла и частичного «успеха».
2. Последняя неполная партия и буфер меньше партии: отсутствие неявного flush, потери материалов или зависания самого приложения.
3. Совпадающие по времени release/arrival/output/mark на границе смены: включение событий `timeSec <= horizonSec` и воспроизводимость tie-break.
4. Стартовый НЗП с неизвестным возрастом, дробными количествами или переполнением буфера: явная диагностика, без округления/синтеза.
5. Пересечение/исчерпание последовательностей качества и неописанный маршрут доработки: сохранение раздельных raw/good/defect/rework и отсутствие выдуманного времени исправления.

## Граница этапа и архитектурные решения

Этот этап завершает **конечный DES**, а не весь Task 3 исходного плана. Ямазуми, `computeMetricsAndBzp`, optimizer, `analyzeSheet`, backend, UI и производственные шаблоны в него не входят. Встроенные фикстуры без `stockQty` пригодны для DES только после явного задания supply в тесте; исходные фикстуры изменять не требуется.

### 1. Явная конечная подача материалов

Существующие документы не определяют скорость поступления на склад при отсутствующем `stockQty`. Нельзя молча ограничивать выпуск значением `targetOutput`, брать количество из такта либо задавать произвольный период подачи.

- Основной интерфейс принимает `sourceUnitsById` — целое безопасное неотрицательное количество комплектов на каждый `graph.sourceIds`.
- Один исходный комплект порождает по одному компоненту на каждом исходящем ребре склада: AND-fork. Другие верхнеуровневые станции также передают результат на **все** исходящие рёбра. Маршрутизации «выбрать одну ветвь» в текущем контракте нет.
- Весь supply считается доступным на складе в `t = 0`. `enteredAtSec = 0`, включая ожидание выдачи со склада. Время прохождения — возраст именно этой допущенной конечной когорты.
- `runDiscreteSimulation(graph, sheet)` получает supply из явно заданных `stockQty` узлов-складов в `sheet.nodes`. При отсутствии хотя бы одного количества возвращается типизированный отказ, а не нулевой выпуск. Вызов с дополнительным `options.sourceUnitsById` может явно переопределить этот источник, сохраняя совместимость двухаргументного интерфейса.
- `stockQty: 0` допустим: downstream может работать только за счёт явного начального НЗП.
- `capacityQty`, `targetRatePerShift`, `targetOutput` и `simulationSeed` не создают изделия и не задают ритм подачи.
- Модель бесконечного склада с pull/replenishment-политикой — отдельное решение следующего этапа. До него двухаргументный вызов без `stockQty` не объявляется поддержанным.

### 2. Единицы и начальный НЗП

- DES оперирует неделимыми комплектами: `sourceUnitsById`, `stockQty`, значения `initialWipByEdge` и заданная `bufferCapacity` должны быть безопасными целыми. Дробные количества остаются допустимыми в финансовых/складских документах; отказывает только симуляционный preflight, не общий validator.
- В текущем этапе поддержаны `bufferCapacity: null` и целые `>= 1`; `0` требует отдельной rendezvous-модели и отклоняется явно, без преобразования в безграничный буфер.
- `initialWipByEdge[e]` создаёт ровно указанное количество компонентов в **приёмной очереди** ребра, уже после транспорта, доступных с `t = 0`. Возраст до начала смены неизвестен: их `enteredAtSec = 0` даёт только время с начала моделируемой смены, с предупреждением.
- Начальный НЗП не ждёт повторного набора транспортной партии. Количество сверх ёмкости ребра — ошибка preflight.
- Legacy-флаг без количеств даёт `INITIAL_WIP_QUANTITIES_REQUIRED`; один флаг не меняет физический поток. Непустая карта применяется независимо от значения legacy-флага.
- Карта с отсутствующим/исключённым из DAG ребром — отказ, даже если структурный validator ранее видел исходное `ref`-ребро.

### 3. Станции, партии, буферы и слияния

- Для старта операции требуется по одному компоненту из каждого входящего ребра; выбор FIFO, входящие рёбра обходятся по `compareIds`.
- На слиянии компоненты не обязаны иметь одинаковый исходный индекс: это FIFO-комплектация. `enteredAtSec` нового комплекта — минимум времени входа компонентов. Идентификатор runtime-комплекта генерируется счётчиком, без UUID/часов.
- AND-слияние относится к активным производственным станциям. Пассивный `output` принимает каждое входящее прибытие как отдельную raw-единицу; несколько его входов не создают неописанную сборочную операцию.
- `serial`: одна операция одновременно, один оператор занят обработкой; дополнительные назначенные операторы остаются доступными, но простаивают.
- `parallel_independent`: `staff` независимых слотов; каждый выполняет полную длительность `elapsedCycleSec ?? durationSec`. Без явного override нормализованное elapsed равно исходной длительности; деления на `staff` нет.
- `parallel_split`: одна командная операция одновременно; нужен явно заданный положительный `elapsedCycleSec` в исходной сущности. На весь интервал заняты все её `staff` операторов.
- `warehouse` и `output` — пассивные вершины без производственных операторов; внешний edge-поток не может заходить в warehouse или выходить из output в этом этапе. Это проверяет DES preflight, поскольку текущий общий validator таких дуг отдельно не запрещает.
- На каждом ребре есть очередь готовых к перевозке компонентов, не более одной текущей перевозки и приёмная FIFO-очередь. Объединённая occupancy этих трёх состояний не превышает заданную `bufferCapacity`; ёмкость освобождается при потреблении downstream-станцией. Это явное предварительное определение физической границы буфера.
- После завершения обработки результат атомарно размещается на всех исходящих рёбрах только если на каждом есть свободное место. Иначе готовое изделие удерживает слот станции (blocking after service). Обработка завершена, но следующий комплект на этом слоте не стартует до освобождения выходов.
- Заблокированный интервал не считается полезной занятостью оператора. Его видит trace и ожидание изделия; станция физически удерживает слот.
- Перевозка стартует при накоплении **полного** `batchSize` в очереди готовых компонентов. После старта партия целиком доезжает через `transportTimeSec`; неполный остаток автоматически не отправляется ни при исчерпании склада, ни при конце смены.
- Ёмкость меньше партии может привести к отсутствию дальнейших событий. Это конечный останов с остатком НЗП (`SIMULATION_STALLED`), а не зависший цикл, скрытый flush или правка `batchSize`.
- Порядок пробуждения при освобождении места: готовые заблокированные результаты по времени окончания обработки, затем sequence, затем station ID; транспортные запросы по времени готовности партии, затем sequence, затем edge ID; старты новых операций — по station ID и индексу слота. Новые события всегда получают монотонный `eventSequence`.

### 4. Транспортные ресурсы

- У каждого ребра один локальный транспортный слот; даже «Вручную» имеет заданную длительность и сериализует перевозки этого ребра. Перевозки разных рёбер могут идти одновременно.
- `requiresSharedLogist === true` дополнительно требует общий пул логистов. Его ёмкость `sheet.finance.logistCount > 0 ? logistCount : 1`, как в ADR-0004. Неактивный общий пул при отсутствии таких рёбер не создаёт вымышленных перевозок.
- Время занятия логиста — длительность одной перевозки партии, а не длительность, умноженная на число её компонентов. Пул освобождается при arrival; интеграл busy обрезается горизонтом.
- Рёбра без `requiresSharedLogist` не занимают операторов производственных станций: текущие данные не задают такого назначения. Это ограничение ресурсной модели сопровождается `PROVISIONAL_SIMULATION_POLICY`.
- `assignedStaffIds` читаются из исходных nodes/groups, так как нормализованная станция их не хранит. При указании список должен содержать ровно `staff` уникальных непустых ID. Один ID на нескольких станциях в этом этапе отклоняется как неподдерживаемое совмещение. Запрещено молча создавать независимые копии общего работника.

### 5. Качество и доработка

- Глобальный индекс классификации присваивается при фактическом arrival в любой output, по порядку событий. До горизонта включительно каждая единица имеет ровно один статус `good`, `defect` или `rework`.
- Если есть `defectSequence`, её значение по индексу определяет брак; отсутствующий за концом массива элемент — `false`. Процент качества в этом режиме не применяется. Значения массива должны быть boolean.
- Без `defectSequence` используется накопитель годных: после `n` raw-изделий ожидаемое число годных равно `floor(n * qualityYieldPct / 100)`; новая единица годна, если этот счётчик вырос. Для промежуточного процента выдаётся `PROVISIONAL_QUALITY_APPROXIMATION`.
- `reworkSequence[i] === true` переводит соответствующую небракованную единицу в `rework`; за концом массива — `false`. Пересечение явных `defectSequence[i]` и `reworkSequence[i]` — ошибка preflight, не двойной счёт. Если процентный fallback классифицировал единицу браком, брак имеет приоритет.
- Доработка в текущих данных не имеет ни маршрута, ни длительности. DES фиксирует направление на доработку; такая единица **не** становится автоматически годной в той же смене. Обратная дуга и произвольное дополнительное время не создаются. `rawOutput = goodOutput + defectUnits + reworkUnits`.
- Скалярные `shiftConfig.defectUnits` / `reworkUnits` — ручной факт, не временная последовательность симуляции: они не вычитаются повторно из simulated output. При ненулевых скалярах DES сообщает, что они не определяют хронологию прогнозного сценария.

### 6. Lead time, VA/NVA, занятость и отметки

- `horizonSec = sheet.shiftConfig.durationMin * 60`; при low-level вызове можно явно передать другой положительный конечный горизонт. События на границе `<= horizonSec` обрабатываются; следующие не исполняются.
- `completed` означает, что весь конечный supply/начальный НЗП исчерпан и в runtime нет ожидающих, перевозимых, обрабатываемых или заблокированных компонентов. Истечение горизонта или останов с остатками даёт `false`. Нулевой пустой поток даёт `true`.
- `firstRawOutputLeadTimeSec` и `firstGoodOutputLeadTimeSec` — lead time первых raw/good-единиц, а не сам timestamp; `meanGoodLeadTimeSec` и `medianGoodLeadTimeSec` считаются по вышедшим годным. При отсутствии соответствующего выпуска — `null`.
- Предварительная метрика `simulatedVppSec = firstGoodOutputLeadTimeSec`; это выбор конкретной первой годной единицы, не CP и не среднее. Lead time при стартовом НЗП не включает неизвестный возраст до `t = 0`.
- `vaTimeSec` — сумма реально выполненного service-time всех производственных слотов до горизонта, включая частично выполненные операции. В `parallel_split` elapsed учитывается один раз; в `parallel_independent` складывается по слотам.
- `nvaTimeSec` — сумма реально прошедшего ожидания и транспорта физических runtime-компонентов до горизонта, включая незавершённые компоненты. После merge ожидания поглощённых компонентов не теряются и не учитываются повторно. Эти агрегатные component-seconds при ветвлениях не объявляются разложением `simulatedVppSec`.
- Интегралы VA/NVA собираются один раз при переходе физического состояния, обрезая последний интервал горизонтом. Fork не копирует уже накопленные затраты времени в общий счётчик второй раз; наследуемый `enteredAtSec` используется для lead time, а не для повторного суммирования VA/NVA.
- `StationMetrics.busyTimeSec` — service-time слотов; `availableTimeSec = horizonSec * productiveSlots` (`staff` для independent, `1` для serial/split). `processedUnits` — число завершений обработки, включая завершённый, но ещё заблокированный результат.
- `simulatedUtilizationPct = 100 * busyTimeSec / availableTimeSec`; `loadPct`/`isOverTakt` на этом этапе `null`. Данные Ямазуми позже добавит `metrics.ts`, соблюдая гейт единиц.
- `personnel.totalAvailablePersonSec` — горизонт × число реально назначенных производственных операторов + активные логисты + отдельный ОТК. Busy person-time: serial — один оператор, independent — слоты, split — `staff * elapsed`, плюс интеграл занятости логистов. При `deriveCountsFromGraph: false` отдельный ОТК — `max(0, finance.otkCount - graphOtkStaff)`, без двойного счёта уже присутствующего ОТК. При derive=true число ОТК берётся из графа.
- `personnel.totalOperatorsCount` в рамках этого существующего поля — общее число учтённых людей. Дополнительные люди без заданных задач имеют нулевую занятость; это явно предварительная ресурсная модель.
- `personnelIdlePct = 100 * (1 - busyPersonSec / availablePersonSec)`; при нулевом знаменателе `null`. `stationIdlePct` использует объединение service-интервалов по каждой активной станции и знаменатель `activeStationCount * horizonSec`, а не сумму слотов. Блокировка после service учитывается как производственный простой.
- Auto-отметки: заданные `controlMarkMinutes` либо `[2,4,...,20]`, отфильтрованные по границе смены; факт — число `good` с timestamp `<= minute * 60`. Линейный план `round(targetOutput * minute / durationMin)` и предупреждение `PROVISIONAL_PLAN_PROFILE`; custom требует явного значения для каждой запрошенной минуты, без интерполяции.
- Manual-отметки: копии `sheet.manualMarks` с `deviation = fact - plan`; прогнозный `SimulationResult` сохраняется отдельно. Отсутствие конечной отметки диагностируется, но не заменяет simulation.goodOutput нулём. `testDivZeroMode` не меняет физическую симуляцию; его применит будущий `analyzeSheet` к effective output.

## Контракты реализации и владение файлами

Один `senior-developer` владеет всем изменяемым engine-кодом этого этапа: runtime и агрегация зависимы; их не следует одновременно править разным исполнителям. QA после реализации может создавать только отдельный регрессионный тест. Reviewer работает read-only.

| Файл | Ответственность / изменение |
|---|---|
| `frontend/src/engine/eventQueue.ts` | Generic Min-Heap и публичный `createEventQueue`; без знания о производстве |
| `frontend/src/engine/simulationTypes.ts` | Локальные типы options/outputRecords/trace/runtime; не сериализуемая новая версия листа |
| `frontend/src/engine/simulationPreflight.ts` | Проверка graph, supply, поддержанных дискретных количеств и ограничений ресурсов; `SimulationInputError` |
| `frontend/src/engine/simulationRuntime.ts` | Локальное состояние ресурсов/буферов и обработка событий; не более одной ответственности на вспомогательный private helper |
| `frontend/src/engine/simulationResults.ts` | Чистая агрегация интервалов, lead time, quality, marks, personnel |
| `frontend/src/engine/simulator.ts` | `runFiniteSimulation`, `runDiscreteSimulation`, ограниченный `simulateLinearFlow`; re-export очереди для существующего теста |
| `frontend/src/types/domain.ts` | Только добавить перечисленные ниже диагностические коды; существующие поля, миграция и версии не меняются |
| `frontend/src/engine/__tests__/simulator.test.ts` | Существующая незавершённая линейная заготовка; сохранить проверяемые сценарии, исправить ошибочную семантику NVA явно |
| `frontend/src/engine/__tests__/simulator_dag.test.ts` | Full finite-DAG поведение и независимые числовые примеры ниже |
| `frontend/src/engine/__tests__/eventQueue.test.ts` | При необходимости отдельные comparator/heap boundary-тесты |
| `frontend/src/engine/__tests__/simulator.regression.test.ts` | Владелец QA после реализации, только найденные независимые регрессии |

Другие исходники, общая конфигурация, dependencies, фикстуры и существующие финансовые/валидационные тесты не меняются без отдельного решения оркестратора.

Публичные сигнатуры:

```ts
interface EventKey {
  timeSec: number;
  eventSequence: number;
  entityId: string;
}
createEventQueue<T extends EventKey>(): {
  push(event: T): void;
  pop(): T | undefined;
};

interface FiniteSimulationOptions {
  sourceUnitsById: Readonly<Record<string, number>>;
  horizonSec?: number;
}

interface OutputRecord {
  unitId: string;
  outputId: string;
  timeSec: number;
  enteredAtSec: number;
  leadTimeSec: number;
  status: 'good' | 'defect' | 'rework';
}

interface SimulationRun {
  simulation: SimulationResult;
  stationMetrics: StationMetrics[];
  marks: ComputedShiftMark[];
  personnel: PersonnelMetrics;
  diagnostics: ValidationDiagnostic[];
  outputs: OutputRecord[];
  trace: SimulationTraceRecord[];
  remainingByEdge: Record<string, number>;
}

runFiniteSimulation(
  graph: NormalizedGraph,
  sheet: ProcessSheet,
  options: FiniteSimulationOptions,
): SimulationRun;

runDiscreteSimulation(
  graph: NormalizedGraph,
  sheet: ProcessSheet,
  options?: Partial<FiniteSimulationOptions>,
): SimulationRun;
```

`SimulationTraceRecord` фиксирует `timeSec`, `eventSequence`, `entityId`, `type`, опциональные `unitId`, `quantity`, `resourceId`. Типы trace: `process_start`, `process_end`, `blocked`, `released`, `transport_start`, `transport_arrive`, `output`. Каждая запись имеет стабильный sequence; trace и outputs сортируются по фактическому порядку, не по времени постфактум без tie-break.

Публичная очередь отклоняет ключи с неконечным `timeSec`, нецелым/небезопасным `eventSequence` и неположенными отрицательными значениями времени/sequence. Trace записывает только переходы состояния: повторный осмотр уже заблокированного слота не генерирует бесконечные `blocked`-события.

`SimulationInputError` содержит `diagnostics: ValidationDiagnostic[]` и русское сообщение. Новые коды в `DiagnosticCode`: `SIMULATION_INPUT_UNSUPPORTED`, `SIMULATION_LIMIT_EXCEEDED`, `SIMULATION_STALLED`, `PROVISIONAL_SIMULATION_POLICY`. Это аддитивное расширение диагностик без изменения формы документа; причина — у существующих кодов нет честной семантики для неподдержанного совмещения/отсутствующего supply/лимита событий. Общий `validateAndNormalizeSheet` не начинает запрещать ранее допустимый финансовый ввод.

Проверка graph fail-closed: корректные endpoints, полная ацикличная `topologicalOrder`, уникальные ID и допустимые числовые времена. Invalid normalized input не выполняется даже при ручном вызове в обход validator. `runDiscreteSimulation` проверяет структурное соответствие graph и исходных источников/ресурсов; вызывающий слой обязан использовать graph из нормализации того же sheet.

Runtime ограничивается `1_000_000` обработанных событий/trace-записей и `100_000` одновременно созданных компонентов. Перед материализацией supply/НЗП проверяются безопасные целые и эти границы; разрастание fork также проверяется. Превышение — `SimulationInputError` с `SIMULATION_LIMIT_EXCEEDED`, без возврата агрегатов; лимит не объявляется производственной моделью. Нулевые длительности допустимы для конечного потока, если не превышен вычислительный бюджет.

`simulateLinearFlow(graph, { inputUnits, horizonSec })` остаётся совместимым ограниченным адаптером: ровно один склад и выход, линейный граф, batch1, unlimited buffers, без shared logist и split; неподдержанные графы отклоняются. Это вспомогательный конечный интерфейс для существующей заготовки, а не альтернативный движок. Адаптер переиспользует тот же runtime и возвращает существующие поля, включая `modelStatus: 'PROVISIONAL'` и output lead times. Не поддерживать отдельный упрощённый алгоритм.

## Проверяемые числовые сценарии

Во всех примерах supply конечный, весь доступен в `t = 0`, transport=0, batch1, качество100%, НЗП пустой, если явно не сказано иное. Связи и station IDs теста выбираются явно для независимого tie-break.

| ID | Вход | Независимый ожидаемый результат |
|---|---|---|
| D1 | Склад → A(5с) → выход, 3 комплекта; входной транспорт2с, выходной3с; H16 | outputs `10,15`; raw/good2; unfinished processing `12..16`; A busy14, available16; first lead10, mean/median good12.5; VA14, NVA27; completedfalse |
| D2 | A5с independent staff2, 4 комплекта, H12 | outputs `5,5,10,10`; A busy20, available24; операция каждого изделия5с, completedtrue |
| D3 | A raw10с, split staff2, explicit elapsed4с, 3 комплекта, H12 | outputs `4,8,12`; service busy12, person busy24, person available24 |
| D4 | AND-fork склада в A4с и B7с, затем merge C3с, supply1 | C стартует7, output10; до7 C не получает неполный комплект; raw1 |
| D5 | Два исходящих cart-ребра `cart_a`, `cart_b`, по4с, к A2с/B2с; supply1; H10 | При одном логисте output6 и10, transport intervals `0..4` / `4..8`, logist busy8 / available10. При двух логистах outputs6 и6; busy8 / available20 |
| D6 | A3с, supply3, output batch2, transport1с, H20 | outputs `7,7`; третий результат остаётся на ребре, raw2, completedfalse, `SIMULATION_STALLED`; полного flush в20 нет |
| D7 | A2с → B5с, supply4, capacity(A→B)=1, H25 | A starts `0,2,4,7`, processing ends `2,4,6,9`; blocked `6..7` и `9..12`; B outputs `7,12,17,22`; A service8, blocking4; нет overflow |
| D8 | supply0; НЗП2 на A→B, B3с, H6 | A не работает; outputs3 и6. Legacy true без карты даёт raw0 и `INITIAL_WIP_QUANTITIES_REQUIRED` |
| D9 | A5с, supply4, H20, yield50 | raw4; good2, defect2; good timestamps10,20; firstRawLead5, firstGoodLead10, mean/median good15, VPP10 |
| D10 | D9, но explicit defects `[false,true,false,false]`, reworks `[false,false,true,false]`, yield0 | good2 / defect1 / rework1; годные5,20; firstGood5, mean/median12.5; yield0 не отменяет явную defect sequence |
| D11 | A10с supply6, H60, control minutes `[0.5,1]`, target6 | auto marks `{plan3,fact3,deviation0}`, `{plan6,fact6,deviation0}`; output ровно60 включён |
| D12 | A5с serial staff2, supply2, H10, других ресурсов0 | person available20, busy10, idle50%; station calendar busy10 /10, stationIdle0% |

Для D1 NVA27 выводится без знания реализации: полное наблюдаемое время трёх изделий `10 + 15 + 16 = 41`; service14; ожидание/транспорт `41 - 14 = 27`. Имеющаяся заготовка ожидает15 — это сумма **запланированного полного** транспорта для всех трёх изделий, включая ещё не начавшийся outbound; такое ожидание не соответствует ни реальному NVA, ни границе горизонта и должно быть исправлено с объяснением в отчёте.

Дополнительные обязательные инварианты: повторный вызов идентичен, перестановка входных массивов при сохранении логики/ID не меняет физический результат; deep-freeze входа не ломает запуск; все возвращаемые числа конечны; ни resource, ни edge occupancy не превышают capacity; `raw = good + defect + rework`; при batch1 на линейном графе конечный материальный баланс сохраняется. При fork/join нельзя проверять баланс простой суммой всех branch-компонентов как готовых изделий.

## Последовательность исполнения

### Task A: Очередь и DES preflight

**Files:** `eventQueue.ts`, `simulationTypes.ts`, `simulationPreflight.ts`, аддитивные диагностические коды `domain.ts`; тесты очереди и preflight из `simulator_dag.test.ts`.

**Interfaces:** consumes существующие `NormalizedGraph`, `ProcessSheet`, `compareIds`; produces Min-Heap, `SimulationInputError`, проверенные конечные source/WIP/resource-настройки.

- [ ] Добавить красные тесты comparator: одинаковое время, разный sequence; полностью одинаковые первые два ключа, IDs `a`/`z`; пустая очередь; конечный zero-time поток не блокируется.
- [ ] Добавить красные тесты отказа для отсутствующего supply, дробного supply/WIP, capacity0, initialWip>capacity, invalid topology, nonboolean quality flag, overlap явных defect/rework, shared assignedStaffId и бюджета компонентов.
- [ ] Выполнить `cd frontend && npm test -- src/engine/__tests__/eventQueue.test.ts src/engine/__tests__/simulator_dag.test.ts`; подтвердить падение по отсутствующему поведению.
- [ ] Реализовать очередь и preflight без изменения общего validator и миграции. Source-количества не брать из target/takt.
- [ ] Повторить целевые проверки и `npm run typecheck`; все добавленные preflight/comparator проверки зелёные.

### Task B: Конечный DAG runtime

**Files:** `simulationRuntime.ts`, runtime-типы в `simulationTypes.ts`, `simulator.ts`, `simulator_dag.test.ts`.

**Interfaces:** consumes Task A; produces trace, outputs до качества, интервалы и оставшиеся компоненты для Task C.

- [ ] Добавить красные тесты D1–D8 на timestamps/resources/queues; сначала не утверждать значения будущих aggregate-метрик.
- [ ] Выполнить целевой Vitest-файл и подтвердить падения.
- [ ] Реализовать processing/arrival-события, deterministic wake-up, AND fork/join, full-batch transfers, shared logistics и blocking after service по разделам 1–4.
- [ ] Добавить проверки края H, пустого supply, initialWip при legacyfalse, частичной партии и ёмкости меньше партии; подтвердить конечный stall без зацикливания.
- [ ] Выполнить `cd frontend && npm test -- src/engine/__tests__/simulator_dag.test.ts` и `npm run typecheck`; подтвердить timestamps D1–D8 и отсутствие мутации входа.

### Task C: Результаты, качество, отметки и совместимый адаптер

**Files:** `simulationResults.ts`, `simulator.ts`, `simulationTypes.ts`, `simulator.test.ts`, `simulator_dag.test.ts`.

**Interfaces:** consumes trace/resources Task B; produces описанные `SimulationRun`, `runDiscreteSimulation` и `simulateLinearFlow`.

- [ ] Добавить красные assertions агрегатов D1/D2/D3/D5 и полные D9–D12; тесты manual incomplete/end-mark и custom plan без значения.
- [ ] Выполнить целевые тесты и подтвердить падения по недостающим агрегатам.
- [ ] Реализовать quality classification, clipped integration, lead-time summaries, manual/auto marks и diagnostics; read-only сохранять input/graph.
- [ ] Подключить линейный адаптер к единому runtime, сохранив его явные ограничения. Заменить необоснованное NVA15 в старой заготовке на проверяемое NVA27; не ослаблять остальные сценарии ради прохождения.
- [ ] Выполнить `cd frontend && npm test` и `npm run typecheck`. Все существующие проверки foundation/финансов должны пройти вместе с новыми.

### Task D: Независимая приёмка

**Files:** только `simulator.regression.test.ts` у QA, остальные файлы read-only; документацию прогресса обновляет оркестратор или назначенный им агент после фактической приёмки.

- [ ] QA независимо повторяет D1–D12 и негативные сценарии, проверяет no-mutation, deterministic output/trace и 100 воспроизводимых конечных DAG с числовыми/ресурсными инвариантами.
- [ ] Reviewer независимо проверяет capacity accounting, blocked resource release, quality conservation, горизонты, supply policy и отсутствие подмены unknown→0. Для каждого дефекта нужны условия, severity, файл/строки и конкретное исправление.
- [ ] Замечания возвращаются единственному владельцу engine-кода; после финальной правки повторяются подходящие проверки. После двух неудачных итераций — пересмотр решения с архитектором.
- [ ] Основной агент сверяет фактические команды `cd frontend && npm test`, `npm run typecheck` после последней правки. Только затем фиксируется статус finite DES; весь Task 3 и продукт завершёнными не объявляются.

## Открытые решения следующего этапа

1. Подача со склада без `stockQty`: бесконечный pull-поток, скорость поступления и смысл момента входа изделия должны быть заданы отдельно; до этого конечный supply — обязательное условие полноценного результата.
2. Нулевой буфер/rendezvous, дробные материальные количества и совместители между станциями требуют дополнительных моделей; текущий этап отклоняет их явно.
3. Реальная доработка требует отдельного маршрута/ресурса/времени и правил возвращения в goodOutput. Текущая классификация показывает только направление на доработку.
4. Возраст стартового НЗП и методика ВПП по площадке не установлены; известна только длительность после `t = 0` и предварительный выбор первой годной единицы.
5. После DES: ресурсный Ямазуми/БКИЗП, оптимизатор, `analyzeSheet` и property-тесты всего конвейера; затем backend/UI по исходному плану.

Архитектурный план готов к исполнению в описанной конечной области. Изменять исходные замороженные документы или получать новую пользовательскую авторизацию на уже порученную работу этот план не требует; неопределённые области остаются явно неподдержанными до отдельного решения.
