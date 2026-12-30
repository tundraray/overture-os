# Пакет `agents`

Агенты платформы. Каждый чат, агент, глубокий агент и тренер — объект своего класса, который обработчик его типа задачи строит заново на каждый шаг и отпускает с концом шага ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)). Кроме агентов, пакет держит их инструменты, процедуру старта по версии агента, реестр MCP-серверов и аккаунты сотрудников, провайдеров моделей и эмбеддинги, память глубоких агентов, хранилище и функции открытых приложений, действия поставляемых плагинов и операции, которые зовёт `apps/api`.

## Три зоны

Работу агента делят три зоны, у каждой своя ответственность.

- **Агент** — класс-наследник `BaseAgent`. Он ведёт разговор с моделью: строит промпт, зовёт модель, читает ответ, отдаёт вызовы инструментов на исполнение и держит своё состояние — строку сессии и журнал. Что ему нужно, он объявляет (`BaseAgent.declaration`). Права сотрудника агент не проверяет, задач и детей сам не создаёт: это делают инструменты.
- **Runtime** — среда, в которой агент живёт и которая им управляет: создаёт задачу, даёт ей шаг, ждёт, останавливает, перезапускает. Контекст запуска — владелец, корень, родитель и глубина — принадлежит runtime: он пишет их в задачу при создании. Пакет `runtime` остаётся общим движком задач и об агентах не знает; агенты встают в него как обычные типы задач (`HandlerRegistry.register`), обработчик которых — `AgentFactory.step` ([packages/runtime.md](./runtime.md)).
- **Инструменты** — способ агента действовать на мир. Их три группы, по тому, от чего они зависят: инструменты runtime, свои инструменты агента и внешние инструменты ([tool-declaration.md](../patterns/tool-declaration.md)).

```mermaid
---
title: "agents · три зоны и направление зависимостей"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
---
flowchart LR
    factory["AgentFactory<br/>класс по типу задачи"]
    agentCls["класс агента<br/>BaseAgent и наследники"]
    ownTools["свои инструменты<br/>приходят с классом"]
    rtTools["инструменты runtime<br/>старт, стоп, сообщение"]
    registry["ToolRegistry<br/>внешние инструменты"]
    sessions["Sessions<br/>сессия и журнал"]
    rt["runtime<br/>задачи и контекст запуска"]
    gate["AccessGate<br/>права, apps/api"]
    factory --> agentCls
    agentCls --> ownTools
    agentCls --> rtTools
    agentCls --> registry
    rtTools -->|"запись сессии"| sessions
    rtTools -->|"spawn, enqueue, stop"| rt
    rtTools -->|"права вызова"| gate
    registry -->|"права"| gate
    factory -->|"обработчик шага"| rt
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class factory,agentCls,ownTools,rtTools,registry,sessions,gate,rt unchanged
```

Стрелка значит «зависит от». Класс агента знает три группы инструментов, но не их устройство. Инструменты runtime не знают ни классов агентов, ни `AgentFactory`, поэтому цикла зависимостей между фабрикой, агентом и исполнителем инструментов нет.

## Шаг агента

```mermaid
---
title: "agents · один шаг агента"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes lit_ag{0%,30%{stroke:#991b1b;stroke-width:6px}33.3%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ runtime отдаёт шаг"])
    step["1 · класс агента<br/>BaseAgent.step"]
    pick{"2 · что делать"}
    model["3 · шаг модели<br/>model-step"]
    tools["шаг инструментов<br/>tool-step"]
    compact["сжатие истории<br/>compaction-step"]
    result["4 · итог шага<br/>в runtime"]
    entry --> step
    step e1@-->|"начало шага"| pick
    pick e2@-->|"вызовов нет"| model
    pick -->|"открытые вызовы"| tools
    pick -->|"пора сжимать"| compact
    model e3@-->|"ответ модели"| result
    tools --> result
    compact --> result
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag 3.6s linear 2.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class step,pick,model,tools,compact,result unchanged
```

Метод `BaseAgent.step` задаёт порядок: начало шага, затем одна из трёх стадий. Есть открытые вызовы инструментов — шаг инструментов. Иначе шаг один раз читает, из чего состоит запрос (`readStepRequest`: начало запроса, разделы состояния, список инструментов), и прочитанное идёт в сжатие, когда история подошла к пределу, или в вызов модели. Каждая стадия возвращает runtime итог шага ([step-handler.md](../patterns/step-handler.md)). Нажатие кнопки плагина шаг сначала записывает открытым вызовом, а в беседе, где после нажатия ждать нечего, кончается ожиданием без модели.

## Классы агентов

| Класс | Тип задачи | Кто это |
|---|---|---|
| `Agent` | `agent` | агент из записи библиотеки и сабагент глубокого агента |
| `ChatAgent` | `chat` | корень беседы: инструменты корня, живой список записей сотрудника в разделах состояния; новый ход на каждое сообщение сотрудника, ход кончается ожиданием |
| `AssistantAgent` | `assistant` | корень единственного разговора сотрудника с ассистентом, наследник `ChatAgent`: без скиллов, со своим именем, а открытая карточка откладывает только свой вызов и разговор не держит ([design-core.md](../../features/personal-assistant/design-core.md), KD-1, KD-5); называет инструменты обзора `list_work` и `read_work`, которые ставит `apps/api`, и переходит на активную версию своей записи с первым сообщением после конца хода ([design-overview.md](../../features/personal-assistant/design-overview.md), KD-1, KD-6) |
| `DeepAgent` | `deep_agent` | глубокий агент: делегирование через `task`, ответ финального сабагента, документ-отчёт в конце хода, строка запуска самообучения |
| `Trainer` | `trainer` | корень обучения: свои инструменты чтения, пробный запуск и предложение версии. Над своим списком задач тренер ведёт свою логику: пул задач пишет его старт, его модель не создаёт задач и не трогает задачи кода (это проверяет сам тренер), а ход держат открытым её незакрытые задачи (его `endOfTurn`). После предложения версии или закрытой задачи предложения его шаги — код ([design-task-list.md](../../features/deep-agents/design-task-list.md), Список тренера) |
| `MemoryReview` | `memory_review` | ночной разбор памяти: корень без сотрудника у экрана, без инструкций и без инструментов вида ([daily-learning](../../features/daily-learning/design-core.md)) |

Все классы — наследники абстрактного `BaseAgent`, `AssistantAgent` — через `ChatAgent`. Корни `chat` и `assistant` — живые беседы сотрудника: код, которому важно это, а не вид корня, берёт набор `CONVERSATION_TASK_TYPES` из `packages/contracts`. Наследник переопределяет только то, чем отличается: признак корня и свои инструменты, счётчик ходов после доставки сообщений, конец хода, вектор вопроса, какие вызовы инструментов раздать детям и ждать трекер, как закрыть такие вызовы и чей ответ завершает запуск.

Класс называет тип задачи, а тип выбирает тот, кто запускает агента: тип корня беседы — операция старта (`StartOperations`), тип ребёнка — чистая функция `childTypeOf` по виду версии. Что запуск отдаёт модели — промпт, инструменты, флажки, — считает из версии чистая функция `runDefinition` ([immutable-versions.md](../patterns/immutable-versions.md)).

### Объект агента

Старт, восстановление и следующий шаг — один путь, и объект агента живёт один шаг ([agent-object.md](../patterns/agent-object.md)). На каждом шаге `AgentFactory.step` выбирает класс по типу задачи и строит объект через `ModuleRef.create`, агент делает `start(ctx)` — входит в свою сессию по id своей задачи и собирает контекст из строки сессии и журнала, — а затем `step(ctx)`. Ветки «создать» у агента нет: новый агент, агент после рестарта и агент на очередном шаге стартуют одинаково. Задачу и сессию к этому времени уже записал тот, кто агента запустил (Запуск агента ниже).

С чем работает агент, класс объявляет свойствами с явным токеном `@Inject`: общее — `BaseAgent`, своё — наследник. Конструктора и держателей зависимостей нет. Внедрённые свойства в конструкторе ещё пусты, поэтому всё, что из них вычисляется, — геттер или значение, которое ставит `start`.

Объект держит то, что `start` прочитал: задачу и её вход, версию агента по id из строки сессии, определение запуска, `ToolCaller` и объявление инструментов (`declaration`), а ещё состояние сессии — строку, историю, которую видит модель, и состояния вызовов. Шаг состояние только читает, его записи уходят в коммит. Инструменты шага (`TurnTools`), разделы состояния, дети в работе и записи, видимые владельцу задачи, шаг читает заново; с концом шага объект исчезает.

## Запуск агента

Сессию всегда пишет тот, кто запускает агента, в той же транзакции, что создаёт задачу ([agent-launch.md](../patterns/agent-launch.md)). Схема показывает запуск ребёнка инструментом старта.

```mermaid
---
title: "Запуск ребёнка: от вызова родителя до первого шага"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_launch{0%,6.4%{stroke:#991b1b;stroke-width:6px}7.1%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_launch{0%,6.4%{stroke:#1d4ed8;stroke-width:6px}7.1%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_launch 16.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_launch 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_launch 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_launch 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_launch 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_launch 16.8s linear 6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_launch 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_launch 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_launch 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_launch 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_launch 16.8s linear 12s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_launch 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_launch 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:litr_launch 16.8s linear 15.6s infinite}
---
sequenceDiagram
    participant P as родитель
    participant T as инструмент старта
    participant RT as runtime
    participant DB@{ "type": "database" } as Postgres
    participant F as AgentFactory
    participant C as ребёнок
    P->>T: prepare — версия, модель, права
    T-->>P: готовый запуск
    P->>RT: итог шага с commit
    RT->>T: execute в транзакции коммита
    T->>RT: effects.spawn задачи ребёнка
    T->>DB: ensureSession — сессия и запись task
    T-->>RT: id ребёнка
    Note over RT,DB: один коммит — задача, сессия, первая запись, результат вызова
    RT-->>P: шаг родителя закоммичен
    RT->>F: step первого шага ребёнка
    F->>C: ModuleRef.create по типу, start(ctx)
    Note over C,DB: ребёнок читает сессию, журнал и версию
    C-->>F: контекст собран
    F->>C: step(ctx)
    Note over C,DB: шаг собирает свои инструменты
    C-->>F: итог шага
    F-->>RT: итог шага
```

Ребёнка запускает инструмент старта в коммите шага родителя (`effects.spawn` и `Sessions.ensureSession`), корень — операция старта в своей транзакции (`TaskControl.create` и `ensureSession`). Версию, модель и права инструмент проверяет в `prepare`, до транзакции. После коммита ребёнок существует целиком, но объекта в памяти у него нет: на первом шаге его строит обработчик `AgentFactory.step`, как и на любом следующем. Готовый объект runtime никто не передаёт, исполнитель инструментов фабрики не знает, и помощника создания во входе инструмента нет.

## Инструменты агента

Три группы ([tool-declaration.md](../patterns/tool-declaration.md)):

| Группа | Зависит от | Кто даёт | Инструменты |
|---|---|---|---|
| инструменты runtime | платформы: есть у каждого агента; управление агентами — по контексту запуска | один набор на процесс (`RuntimeTools`); каждый вызов берёт владельца, корень, родителя и глубину из своего `ToolCaller`; в инструменты шага их включает `runtimeToolsOf`, без инструментов старта, когда ребёнок был бы глубже `AGENT_MAX_DEPTH` | список задач сессии `task_create`, `task_get`, `task_update`, `task_list` ([design-task-list.md](../../features/deep-agents/design-task-list.md), KD-2); `start_agent`, `start_deep_agent`, `stop_agent`, `message_agent`, `list_agents`, `read_agent_history` вместе с `list_agents` ([descendant-history/design-core.md](../../features/descendant-history/design-core.md), KD-1) |
| свои инструменты агента | состояния агента | класс агента | блокнот, память, `ask_user`, `read_skill`, чтение больших результатов, инструменты тренера, `run_code` и скрипты |
| внешние инструменты | прав и аккаунтов владельца | реестр, `toolsFor(ownerId, declaration)` | инструменты MCP; инструменты `apps/api`: записи библиотеки, расписания, трекер, личные инструкции, пробный запуск тренера, сборка приложений `create_app` и `edit_app` главного чата, обзор дел `list_work` и `read_work` у ассистента |

Действия включённых плагинов — тоже внешние инструменты, но реестр их не даёт: их строит шаг из записей владельца.

Какие инструменты есть у агента во всех трёх группах, выбирает объявление версии. Инструменты шага собирает `BaseAgent.step` функцией `assembleTurnTools` в начале каждого шага и нигде не хранит; к трём группам она добавляет `load_tools` и `connect_server`, а каким агентам — говорит [tool-declaration.md](../patterns/tool-declaration.md).

Записи владельца — данные, а не список инструментов: шаг читает их заново функцией `stepToolsOf`, один раз — при чтении запроса или в шаге инструментов. Она добавляет к инструментам шага скрипты загруженных скиллов и действия включённых плагинов, отбирает кандидатов — то, что этот агент вообще может вызвать, — и отдаёт записи в `caller.listed`. По `caller.listed` ищут запись по имени `start_agent`, `start_deep_agent` и `read_skill`, поэтому запись, созданную или изменённую раньше в том же ходе, следующий шаг находит по имени. Вызов исполняется, только если инструмент есть в этом наборе, поэтому право, отозванное посреди хода, действует со следующего шага.

Список инструментов запроса — не то же, что набор вызовов. Его хранит начало запроса, и до сжатия он растёт только в конце: `load_tools` и `read_skill` открывают инструменты своим результатом. Правила списка — чистые функции в `agent/rules/`. Отложенный инструмент — инструмент MCP, действие плагина или внешний инструмент, который `apps/api` пометил `deferred` при регистрации, как `create_app` и `edit_app` ([app-builder/design-api.md](../../features/app-builder/design-api.md), KD-2). До загрузки модель видит его строкой раздела состояния; там же лежат все прочие каталоги ([deferred-tools/design-agents.md](../../features/deferred-tools/design-agents.md), KD-2, KD-3; [design-append-only-tools.md](../../features/context-compaction/design-append-only-tools.md)).

## Слои

- `agent/` — классы агентов, их фабрика и состояние, стадии шага; чистые правила шага — в `agent/rules/`.
- `deep/` — всё, что есть только у глубокого агента; `training/` — всё, что есть только у обучения, включая `TrainingOperations`. Другие папки зовут их функции и не держат своей логики этих областей (README, правило 12).
- `session/` — сервисы над беседами, историей и вызовами и виды их записей. Состояние сессии агента в его строке `conversations` пишет `Sessions` именованными переходами, а патч, собранный шагом, — `ConversationsRepository`; заголовок корня меняет `ConversationOperations`, а место корня в списке `apps/api` пишет прямо через `ConversationsRepository`.
- `start/` — процедура старта по версии агента и определение запуска.
- `operations/` — операции, которые зовёт `apps/api`.
- `apps/` — всё, что есть только у приложения: его хранилище (`AppStore`), запуск его функций (`AppFunctions`) и действия поставляемого плагина — их инструменты (`PluginActionTools`) и проверка вызова (`action-check.ts`). Хранилище и функции личного приложения зовут маршруты `apps/api` без задачи, шага и `ToolCaller`; действия зовут и шаг агента, и `ActionOperations`.
- Инструменты runtime — своя папка `tools/agents/`. Они импортируют примитивы runtime, `session/`, процедуру старта `start/` и реестр провайдеров моделей `model/providers`, но никогда `agent/`, `deep/` и `operations/`.
- `tools/` — ядро инструментов (контракт, реестр внешних инструментов, исполнитель) и по папке на группу своих инструментов агента.
- `mcp/` и `model/` — реестр MCP-серверов с аккаунтами сотрудников; клиент модели, провайдеры моделей и эмбеддинги.

## Правила

- **Инструменты агент не выбирает, а объявляет**: геттер `BaseAgent.declaration` отдаёт объявление. Инструменты runtime в инструменты шага включает `runtimeToolsOf`, свои приходят с классом агента, внешние — у единственного входа реестра `toolsFor` ([tool-declaration.md](../patterns/tool-declaration.md)). Файлы `tools/` и его папок не импортируют `agent/`, `deep/` и `operations/`.
- **Права** класс агента не спрашивает. Можно ли сотруднику пользоваться инструментом, решает реестр, когда собирает внешние инструменты шага; можно ли сделать этот вызов с этими аргументами, проверяет сам инструмент через `AccessGate`. Вызов модели и квоту проверяет `ModelClient`.
- **Регистрации** идут в `onModuleInit`: типы задач агентов `chat`, `agent`, `deep_agent`, `trainer` как обработчики шага (`register` со `step` фабрики) и `code_run` — фоновый скрипт, у которого свой обработчик. Внешние инструменты регистрирует `apps/api` в своих модулях ([packages/api.md](./api.md)); реестр закрывается (`seal`) в `onApplicationBootstrap`.
- **Модуль** `AgentsModule` не глобальный. Модули выше внедряют `StartOperations`, `ControlOperations`, `ViewOperations`, `ConversationOperations`, `ConversationCopies`, `ActionOperations`, `McpRegistry`, `McpAccounts`, `McpApps`, `AppStore`, `AppFunctions`, `AgentsProviders`, `ToolRegistry` и `ModelClient`.
- **Порты** `AccessGate` (права, квоты, каталог моделей), `AccessAudit` (записи аудита), `RecordLibrary` (записи библиотеки для старта), `LocalActions` (действия на компьютере сотрудника), `CliTurns` (ходы CLI, [desktop-command.md](../patterns/desktop-command.md)) и `CliAccess` (кому CLI доступен) пакет объявляет, а реализует `apps/api` ([composition-root.md](../patterns/composition-root.md)).
- **Пишущая операция реестра** — MCP-серверов и провайдеров — возвращает «было» и «стало», и аудит по ним пишет `apps/api` после неё. Секрет в «было» и «стало» заменён меткой ([write-only-secret.md](../patterns/write-only-secret.md)).
- **MCP** ([ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md)): адрес возврата OAuth `apps/api` передаёт в операцию подключения параметром. Перед удалением сервера `apps/api` удаляет права на него. Токен сотрудника уходит из пакета только в заголовке запроса к серверу. Клиент MCP создаётся на каждый вызов. Возможность `capabilities.elicitation` (только режим `form`) он объявляет лишь в ходе, где `ToolCaller.attendance` — `user`, а расширение `extensions['io.modelcontextprotocol/ui']` — на каждом соединении. Листинг инструмента в реестре сохраняет из `_meta.ui` адрес ресурса `resourceUri` и видимость `visibility`; инструмент, который видит только приложение, среди инструментов, которые модель может загрузить, не стоит ([chat-forms/design.md](../../features/chat-forms/design.md), KD-4, KD-5).
- **Провайдеры моделей** ([ADR-0019](../../adr/ADR-0019-model-provider-registry-in-agents.md)): провайдера называет первая часть id модели ([ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md)), и каталог моделей в `apps/api` ссылается на провайдера этим текстом, без внешнего ключа. `ModelClient` читает строку провайдера на каждом вызове, без кэша. Ключ уходит из пакета только в запросе к провайдеру.
- **Память** ([design-memory.md](../../features/self-learning/design-memory.md), [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md)): инструменты памяти пишут таблицы `memories` и `memory_versions` в коммите шага, раздел `memory` читает живые записи и ключ `self_learning_settings` на каждом шаге без открытого вызова. Чью память видит запуск и может ли он писать, решает одна функция `memoryOf`. Новую версию записи от ожидаемой добавляет одна служба пакета `MemoryRecords`; её зовут инструменты и сервис экранов памяти `apps/api` для возврата. `remember` перед записью сверяет описание и текст с шаблонами секретов и приказов модели — чистой функцией `memoryCheckReason` по фиксированному списку шаблонов. Поиск по смыслу `search_memory` идёт вне коммита шага: служба поиска читает видимые записи из Postgres, досчитывает недостающие векторы у службы эмбеддингов и спрашивает ближайшие у хранилища векторов — репозитория `packages/db` или провайдера Qdrant, по ключу `vector_store_settings` ([derived-vector-index.md](../patterns/derived-vector-index.md)). Кроме этого провайдера, к Qdrant не обращается никто.
- **Отметка расписания** ([design-schedules.md](../../features/schedules-search-memory/design-schedules.md), KD-5, KD-6): `ControlOperations.send` и `StartOperations.start` принимают необязательную отметку расписания, и она попадает в запись `user_message` или в первую запись `task` нового корня; `StartOperations.start` ещё принимает заголовок и пишет его в транзакции создания корня. Отметку сообщений текущего хода беседы читают чтение запроса шага — для разделов режима — и шаг инструментов, когда вызову нужна карточка ([message-mark.md](../patterns/message-mark.md)). Запущенный из хода расписания агент получает id расписания во вход своей задачи; его пишет `startChild`. Ход расписания вызывает без карточки только разрешённое расписанию и бриф, остальное отклоняет ([improvements/design-server.md](../../features/improvements/design-server.md), KD-1, KD-4).
- **Блокнот** ([design-notepad.md](../../features/self-learning/design-notepad.md), [document-coediting/design-server.md](../../features/document-coediting/design-server.md)): шесть инструментов `in_commit` пишут и читают таблицы `documents` и `document_versions` в коммите шага. Область блокнота инструмент берёт из `ToolCaller`, никогда из аргументов: у корня беседы это всё её дерево, у глубокого агента и сабагента — запуск (`scopeOf` — сам вызывающий или его `parentId` у сабагента). Имена стоят в списках `tools` определений глубокого агента и сабагента и в `ChatAgent.kindTools` — без `notepad_past`. Версию, предложение и решение сотрудника пишет одна служба пакета; её зовут инструменты блокнота и маршруты документов `apps/api` ([immutable-versions.md](../patterns/immutable-versions.md)). `DeepAgent.endOfTurn` вызывает общий конец хода и ищет документ-отчёт, записанный после старта или продолжения. Когда документ есть, он кладёт ссылку на него в результат `{ report, document }`, а доставка переносит её в `child_report`. Без документа непустой законченный ответ сразу завершает запуск своим текстом с `document: null`, а пустой кончается сбоем `empty_answer` ([design-notepad.md](../../features/self-learning/design-notepad.md), KD-4). Документы экранам отдаёт `apps/api` маршрутами беседы.
- **Файлы беседы** ([conversation-files/design-server.md](../../features/conversation-files/design-server.md)): запись, вид, видимость и текст файла решает одна служба `ConversationFiles`; её зовут `read_file`, `save_file`, инструменты старта, `run_code`, шаг сжатия, `ModelClient` и маршруты `apps/api`. Файлы агента — те, на которые ссылаются записи его истории (KD-2), поэтому ответвление и правка переносят файлы вместе с записями. Построитель сообщений оставляет вложение ссылкой, а байты и строку о файле по отметке `vision` и виду провайдера кладёт `ModelClient` ([model-capability-flag.md](../patterns/model-capability-flag.md)).
- **Обучение** ([design-training.md](../../features/self-learning/design-training.md)): дерево обучения — задачи под корнем `trainer`. Весь код обучения лежит в `src/training/`; остальные папки зовут его функции и своей логики обучения не держат. Признак `inTrainingTree` объект узнаёт в `start` и несёт в `ToolCaller.training`, а в дереве обучения `ToolCaller.attendance` — `nobody`. Особых мест шесть, каждое про безопасность или деньги: отбор кандидатов и шаг инструментов читают `attendance` (`ask_user` среди кандидатов нет, сотруднику не задают вопросов), единственная отправка `callMcp` (меняющий вызов кончается `recorded` и не уходит), `BaseAgent.callModel` перед вызовом модели проверяет бюджет потолка (`TrainingBudget.ensure`), функция памяти `memoryOf` и сообщение и перезапуск (отказ как отсутствующему агенту). Всё остальное о тренере — переопределённые методы `Trainer`. Старт обучения — `TrainingOperations`; одна незаконченная задача `trainer` на агента держит ключ исключительности движка ([packages/runtime.md](./runtime.md)).
- **Исполнитель кода** пакет зовёт из двух мест и для каждого держит свой экземпляр ([packages/base.md](./base.md)). Запуск кода — один у `run_code` и у скриптов агента — идёт через исполнитель с пределом одновременных запусков. Функция приложения идёт через свой исполнитель без такого предела, и её останавливают только своя константа срока и память из настроек песочницы. Скрипт, который не закончился за 30 секунд, уходит в фон: живой процесс держит память `apps/api`, а в runtime его представляет задача `code_run` ([step-handler.md](../patterns/step-handler.md)). Каждую просьбу скрипта проверяет пакет: в запуске кода — исполнитель инструментов, в функции приложения — `AppFunctions`.
- **Закрытие вызова** — одна операция `CallRecords.close`; для действия плагина она же пишет запись аудита ([call-closing.md](../patterns/call-closing.md)).
- **Приложения** ([app-builder/design-api.md](../../features/app-builder/design-api.md), KD-4 – KD-6): вызов открытого приложения не зовёт модель. Видит ли смотрящий приложение, проверяет `apps/api` до вызова пакета, а `AppStore`, `AppFunctions` и `McpApps` получают приложение и смотрящего готовыми. `AppStore` читает и пишет записи коллекций приложения в таблице `app_records`; коллекцию создаёт её первая запись. `AppFunctions` запускает функцию активной версии в песочнице. Функция видит только свой вход и `callTool`: `store_*` идёт в хранилище своего приложения, `mcp__…` — в `McpApps` с правами смотрящего, всё остальное скрипту отклоняется. `McpApps` — один мост к серверам MCP для виджета MCP App в беседе и для открытого приложения; источник вызова для него — данные, от которых зависит только запись аудита, а право смотрящего и пометку инструмента «только чтение» он проверяет на каждом вызове. Каждая операция хранилища и каждый запуск функции личного приложения пишут свою запись аудита через `AccessAudit`; данные записей в аудит и лог не попадают.
