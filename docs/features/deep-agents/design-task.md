# Глубокие агенты — Design Document — task

**Status:** На утверждении · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-task-list.md](./design-task-list.md#contract-definitions), [design-agent-types.md](./design-agent-types.md#contract-definitions)

## Snapshot

**Overview.** Глубокий агент поручает работу сабагентам одним инструментом `task`: называет сабагента и задание, а последнее сообщение сабагента возвращается результатом того же вызова. Вторая форма вызова даёт одну инструкцию и список, и код запускает по сабагенту на каждый пункт, так что ни один не пропущен. Сабагенты — ожидаемые дети шага агента: шаг создаёт их в своём коммите, рантайм исполняет их как обычные дочерние задачи и будит агента, когда закончились все или один упал ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2). Дети и пробуждение пишутся в тех же транзакциях, что и сами задачи, поэтому рестарт сервера не теряет и не удваивает ни одной. Рантайм ничего не знает об агентах.

- **Не меняется**: долгими задачами владеет только `packages/runtime`; права сотрудника проверяются на каждый вызов сабагента; список задач сессии с поручениями не связан ([design-task-list.md](./design-task-list.md)).
- **Главный риск**: поручение по списку разом ставит в очередь до ста сабагентов, а бюджета на запуск нет (Risks).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Поручения одного ответа — ожидаемые дети шага

Принятые вызовы `task` одного ответа шаг открывает в своём коммите: каждый сабагент — ожидаемый ребёнок (`StepEffects.spawn`, `awaited`), у вызова — `tool_sent` с id задач. Шаг кончается ожиданием, и рантайм будит агента по правилу ожидаемых детей. Вызов закрывает `child_finished` его сабагента ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2 и контракт инструмента `task`).

#### KD-4: Вызовы `task` одного ответа проверяются вместе и закрываются в шаге пробуждения

Шаг инструментов исполняет прочие вызовы ответа обычным путём, а вызовы `task` отдаёт `DeepAgent` вместе: отказы закрываются текстом, принятые открываются по KD-1. Отправленный вызов `task` не становится «исход неизвестен», как прочие потерянные вызовы: шаг пробуждения закрывает каждый вызов по `child_finished` его сабагентов, а сабагента без `child_finished` в этом шаге — словами, что он ещё работает и его отчёт придёт сообщением.

#### KD-5: Список обходит код; таблица ответов ограничена, полные ответы читаются по ссылке

Модель, которой дали сотни пунктов, обходит выборку, а не каждый пункт. Поэтому пункты, данные прямо в вызове, перебирает код, а не модель. Длину списка ограничивает `AWAITED_CHILDREN_MAX` (KD-6); задачи сверх `RUNTIME_CONCURRENCY` ждут очереди.

Результат — таблица в пределе `TASK_TABLE_MAX_CHARS`: не помещаются ответы — каждый обрезается до равной доли, а полная таблица сохраняется результатом вызова в `tool_results` и читается инструментами `read_tool_result` и `search_tool_result`.

#### KD-6: У глубокого агента поручают только через `task`

PRD требует одного способа поручить (FR-18). У глубокого агента нет `start_agent` и `message_agent` — сабагент одноразовый, — а есть `task` и, как у каждого агента, инструменты списка задач. У главного чата и агентов вида `agent` четыре инструмента агентов работают на любых потомках.

Определение сабагента строит `subagentDefinition`. Два правила записи PRD берут данные из вызовов `task`:

- `maxRuns` (FR-01) считается по дочерним сессиям глубокого агента с этим сабагентом от одиночных поручений. Пункты поручения по списку в него не входят (FR-01, FR-19). Длину перечня держит константа рантайма `AWAITED_CHILDREN_MAX` = 100, а не настройка в базе: это предел ожидаемых детей одного коммита, общий для любого владельца, а не правило записи.
- Ответ финального сабагента (FR-04) — последний законченный результат одиночного поручения ему; решает `endOfTurn` ([design-agent-types.md](./design-agent-types.md#contract-definitions)). `child_report` получают дети главного чата и агентов вида `agent`.

#### KD-7: Поля ответа — исключение из правила «ход кончается текстом»

[design-agents.md](../agent-platform/design-agents.md), KD-2, оставил ходу агента только свободный текст. Для одного случая это отменяется: поручение может назвать поля ответа, и `endOfTurn` сабагента принимает только JSON-объект с непустой строкой в каждом поле. Иначе он даёт уведомление с именами пропущенных и лишних полей, и сабагент отвечает снова. Повторы ограничивает его `maxTurns`: `turn_limit` — сбой задачи с причиной (AC-21.2). Без полей ответ — свободный текст.

## Terms

Поручение, поручение по списку, задача и последнее сообщение — как в [PRD, Terms](./prd.md#terms); сабагент общего назначения — FR-20.

- **Задача поручения** — ожидаемый ребёнок шага глубокого агента, созданный вызовом `task`; её id равен id сессии сабагента.
- **Коммит шага** — транзакция, которой рантайм фиксирует итог шага вместе с записями обработчика.
- **Ожидание детей** — `waiting` с причиной `children` ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2).

## Part

- **Part**: `task`
- **Covers**: FR-18 – FR-24, NFR-01
- **Depends on**: [`task-list`](./design-task-list.md#contract-definitions) — маршрут `GET /api/agents/:agentId/tasks` и вкладка «Задачи», к которым поручения добавляют свой раздел; через него [`agent-types`](./design-agent-types.md#contract-definitions) — снимки `deep_agent` и `subagent`, бриф `start_deep_agent`, `endOfTurn`
- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md)

**Out of scope**

- Блокнот — часть `notepad`; память — часть `memory`.
- Запуск по расписанию с доставкой результата; вызов сабагентов из `run_code`; зависимости между поручениями и стартовые задачи в записи (PRD, Won't Have).
- Главный чат и агенты вида `agent` запускают агентов через `start_agent`; `task` у них нет.

**Constraints**

- **Один владелец долгих задач** (ADR-0001, ADR-0004): задачи поручений создаёт, восстанавливает и останавливает рантайм; своей очереди и потребителя событий у `task` нет (KD-1).
- **Рантайм не знает об агентах**: тексты заданий, имена сабагентов и промпты хранит беседа, а не задача рантайма.
- **Новых настроек нет**: `TASK_TABLE_MAX_CHARS` — константа кода, выключатель — поле записи.
- **Журнал** — через логгер `common` ([logging.md](../../code-system/patterns/logging.md)): одна запись на событие поручения, без текстов заданий, пунктов и ответов (NFR-01).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Инструмент `task` | [step-handler.md](../../code-system/patterns/step-handler.md) | new | ожидаемые дети шага (KD-1) |
| Проверка вызова, таблица ответов | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | чистая функция над аргументами вызова и версией |
| Определение `general-purpose` | [agent-launch.md](../../code-system/patterns/agent-launch.md) | extended | рядом с `subagentDefinition` |
| `endOfTurn` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | поля ответа, финальный сабагент из `task` |
| Сохранённый результат | — | reused | правило `tool_results` для MCP |
| Маршрут и вкладка «Задачи» | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | поручения рядом со списком задач |

Ожидание детей — правило ожидаемых детей рантайма ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2).

## Acceptance Criteria

- **FR-18**: его критерии приёмки. Инструмент `task` принимает только имя сабагента записи или `general-purpose` и пишет в историю сабагента одно задание; сабагентов и их снимок даёт часть `agent-types`. Когда в ответе есть вызовы `task` и другие, другие исполняются первыми, а все `task` открываются в одном коммите (DC-1).
- **FR-19**: AC-19.1 – AC-19.4. Пункты списка не входят в `maxRuns` (KD-6), поэтому после списка из 30 пунктов сабагенту с пределом 20 можно поручить отдельно (AC-19.3). Список длиннее `AWAITED_CHILDREN_MAX` получает отказ с пределом, никто не запущен (AC-19.4); текст отказа называет и число пунктов (DC-2). Обрезанную таблицу `read_tool_result` по id вызова читает целиком (DC-3).
- **FR-20**: AC-20.1, AC-20.2.
- **FR-21**: AC-21.1, AC-21.2.
- **FR-22**: AC-22.1 – AC-22.5. Сообщение агенту, ждущему детей, приходит ему в шаг пробуждения вместе с итогами (DC-4). Оживлённый сообщением остановленный агент первым шагом закрывает вызовы `task` итогами (DC-5).
- **FR-23**: AC-23.1, AC-23.2, AC-23.3.
- **FR-24**: AC-24.1. При выключенном поручении по списку у `task` нет полей списка и правил о списках (DC-6).
- **NFR-01**: как в PRD.

## Design

### Architecture (C1–C4)

#### C3 · Components: api

Глубокий агент, рантайм и сабагенты работают в одном процессе API.

```mermaid
---
title: "C3 · Components — api: поручение ожидаемыми детьми"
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
    @keyframes lit_c3t{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ответ модели с вызовами task"])
    subgraph api["api"]
        tool["1 · шаг инструментов<br/>проверяет вызовы task"]
        commit["2 · коммит шага<br/>ожидаемые дети"]
        disp["3 · диспетчер<br/>шаги задач"]
        sub["4 · шаг сабагента<br/>последнее сообщение"]
        endt["5 · конец задачи<br/>child_finished"]
        inbox["6 · очередь<br/>правило пробуждения"]
        owner["7 · шаг агента<br/>закрывает вызовы"]
    end
    db[("Postgres<br/>задачи и очередь")]
    entry --> tool
    tool e1@-->|"задачи вызовов"| commit
    commit e2@-->|"задачи в очереди"| disp
    disp e3@-->|"шаг"| sub
    sub e4@-->|"итог"| endt
    endt e5@-->|"child_finished"| inbox
    inbox e6@-->|"шаг с итогами"| owner
    owner e7@-->|"tool_result вызовов"| db
    commit -->|"дети и tool_sent"| db
    endt -->|"статус задачи"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 3
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3t 8.4s linear 7.2s infinite
    class entry entry
    class tool,owner,sub,commit,endt,inbox changed
    class disp,db unchanged
    class api frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

Шаг инструментов отдаёт вызовы `task` объекту `DeepAgent` ([`deep-agent.ts`](../../../packages/agents/src/agents/deep/deep-agent.ts)). Тот собирает каждой задаче запуск сабагента (`subagentStart`) и задание и в коммите шага пишет `tool_sent` и сессии сабагентов через [`startChild`](../../../packages/agents/src/tools/agents/start-child.ts). Задание — одна запись `task` истории сабагента: бриф запуска строками «Вопрос», «Границы», «Результат», если агента запустил `start_deep_agent`, затем описание или инструкция с пунктом, затем правило ответа, если названы поля. Бриф платформа берёт из первой записи истории глубокого агента, поэтому модель его не пересказывает.

### Runtime Flows

#### Flow 1: Два поручения в одном ответе

**Starts when:** модель глубокого агента ответила двумя вызовами `task`, for FR-18, AC-22.4

```mermaid
---
title: "Flow 1 · два поручения, одно пробуждение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1t{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1t 7.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f1t 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f1t 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f1t 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f1t 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f1t 7.2s linear 6s infinite}
---
sequenceDiagram
    box api
        participant A as Шаг глубокого агента
        participant R as Runtime
        participant S as Шаги сабагентов
    end
    participant DB@{ "type": "database" } as Postgres
    A->>R: коммит: два вызова task, два ожидаемых ребёнка
    Note over R,DB: tool_sent двух вызовов, задачи А и Б queued с awaited_step, агент waiting(children)
    R->>S: шаги задач А и Б одновременно
    S->>R: А complete с последним сообщением
    Note over R,DB: А completed, child_finished А ждёт в очереди, Б не закончен
    S->>R: Б complete с последним сообщением
    Note over R,DB: Б completed, child_finished Б, ждущих детей нет, агент queued
    R->>A: шаг агента с child_finished А и Б
    A->>R: коммит: tool_result двух вызовов
    Note over A,DB: следующий шаг модели видит оба результата
```

Если Б кончилась сбоем, агент просыпается сразу: вызов Б закрывается исходом `error` с причиной, вызов А — ответом или словами, что сабагент ещё работает, и агент работает дальше (AC-22.4). Сабагент, ждущий подтверждения изменяющего вызова, не закончен, и агент ждёт его дальше.

#### Flow 2: Поручение по списку с рестартом посередине

**Starts when:** модель глубокого агента вызвала `task` со списком из трёх пунктов, for AC-19.1, AC-22.1, AC-22.2

```mermaid
---
title: "Flow 2 · список из трёх пунктов и рестарт"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2t{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f2t 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f2t 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f2t 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f2t 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f2t 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f2t 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f2t 8.4s linear 7.2s infinite}
---
sequenceDiagram
    box api
        participant A as Шаг глубокого агента
        participant R as Runtime
        participant S as Шаги сабагентов
    end
    participant DB@{ "type": "database" } as Postgres
    A->>R: коммит: task по списку, три ожидаемых ребёнка
    Note over R,DB: tool_sent с тремя id задач, три задачи queued с awaited_step, агент waiting(children)
    R->>S: шаги задач 1, 2 и 3
    S->>R: 1 и 3 complete
    Note over R,DB: рестарт сервера, шаг задачи 2 потерян, задача 2 снова queued с attempt + 1
    R->>S: шаг задачи 2 на любом экземпляре
    S->>R: 2 complete
    Note over R,DB: ждущих детей нет, агент queued
    R->>A: шаг агента с child_finished трёх задач
    A->>R: коммит: tool_result с таблицей из трёх строк
    Note over A,DB: модель видит таблицу пунктов
```

Рестарт до коммита не оставляет ничего, после — три задачи в очереди, которые диспетчер запустит по разу (AC-22.1). Потерянный шаг возвращает `RecoverySweeper`, поздний итог старой попытки отвергается по `attempt`, и второго сабагента нет (AC-22.2). Пробуждение пишется в транзакции конца последней задачи, поэтому рестарт между ними невозможен.

### Contract Definitions

#### Рантайм

- **Ожидаемые дети** — `StepEffects.spawn` с `awaited: true`; рантайм будит владельца, когда закончены все ожидаемые дети шага или один из них кончился не `completed` (`packages/runtime/src/steps/step-contract.ts`; [data-model design-runtime.md](../data-model/design-runtime.md), KD-2).

#### Инструмент `task`

- **Аргументы** названы в camelCase, как у инструментов списка задач и других встроенных инструментов (`agentId`, `callId`): `subagentType` — имя сабагента записи или `general-purpose`; затем либо `description` до 8 000 символов, либо `instruction` до 8 000 символов с `items` (строки до 2 000 символов); необязательно `answerFields` — до десяти полей с именем и описанием. Поля списка есть в схеме, только если поручение по списку включено. Описание инструмента перечисляет сабагентов записи и `general-purpose` с их описаниями «когда меня звать» и пределом `maxRuns`. Лишний ключ — отказ: модели прячут инструкции под выдуманными ключами.
- **Отказы** — `refused` с текстом, который называет поле и правило: нет такого сабагента, формы смешаны или нет ни одной, лишний ключ, `maxRuns` исчерпан, список пуст или длиннее предела, пункт длиннее предела. Сабагенты не стартуют.
- **Результат одного поручения** — последнее сообщение сабагента, с `answerFields` — его JSON-объект; сбой — исход `error` с причиной, остановка — `error` «The subagent was stopped.», сабагент без `child_finished` в шаге пробуждения — слова, что он ещё работает и его отчёт придёт сообщением ([data-model design-runtime.md](../data-model/design-runtime.md), контракт инструмента `task`). Длиннее порога `tool_results` — сохранённый результат с началом и концом текста, как у MCP.
- **Результат по списку** — таблица «номер, пункт, статус, ответ или причина», поля ответа — столбцы, предел `TASK_TABLE_MAX_CHARS` 20 000 символов. Обрезанная таблица кончается строкой, что полная читается `read_tool_result` по id вызова.
- **`general-purpose`** есть у каждого глубокого агента: модель, серверы и `maxTurns` глубокого агента, промпт из двух предложений — сделай задание сам, глубокий агент увидит только твоё последнее сообщение. Сабагент записи с этим именем запрещён правилом записи; `task` нет ни у одного сабагента.

#### Запись и маршрут

- **`listDelegation`** — логическое поле содержимого записи глубокого агента (FR-24). Выключенный флажок убирает поля списка `task` вместе с их правилами в промпте. Встроенный глубокий ресерч его включает; инструменты записей и экран определения его показывают, как `selfLearning`.
- **`GET /api/agents/:agentId/tasks`** отвечает полем `tasks` — список задач сессии в форме [design-task-list.md](./design-task-list.md#contract-definitions) — и рядом полем `delegations` — дети из `taskIds` всех `tool_sent` вызовов `task` агента в порядке вызовов. У строки `delegations`: `agentId` сабагента, `subagent`, `item` — описание или пункт до 200 символов, `status`, `answer` до 300 символов или `null`, `reason` или `null`. Статус поручения — один из четырёх и не статус задачи списка: `running` — задача рантайма в очереди, идёт или ждёт; `completed`; `failed`; `cancelled` — остановлена. Чужой агент отвечает как отсутствующий (AC-23.2). Вкладка «План» чата глубокого агента показывает эти строки вторым разделом «Поручения» (AC-23.3; [UXRD](./uxrd.md), KD-8, DA-09).

### Data Model

- Итог задачи поручения — её `status`, `result` и `failure` в `runtime_tasks`, второй копии нет; ожидаемого ребёнка помечает `awaited_step` ([data-model design-runtime.md](../data-model/design-runtime.md)).
- **`agents`**: `tool_sent` вызова `task` хранит id его задач; вход задачи сабагента — только поля ответа `answerFields`, задание — первая запись его истории.

Инвариант: задачи поручений и `tool_sent` их вызовов коммитятся вместе.

## Test Strategy

- **UC-1: Два поручения — одно пробуждение** — covers FR-18, AC-22.4, DC-1
  - Given: агент с тестовой моделью ответил двумя `task`; вторая задача падает
  - When: обе кончаются
  - Then: один шаг агента, упавший вызов закрыт сбоем с причиной, другой — ответом; у сабагента в истории одно задание
- **UC-2: Список из пяти пунктов** — covers AC-19.1, AC-19.2, DC-3
  - Given: список из пяти пунктов, один сабагент падает, ответы длиннее доли таблицы
  - When: все кончаются
  - Then: пять задач, пять строк, сбойная с причиной; `read_tool_result` отдаёт полные ответы
- **UC-3: Рестарт** — covers AC-22.1, AC-22.2, DC-4
  - Given: три ожидаемых ребёнка; тестовый обработчик держит шаг поручений до коммита или шаг задачи после него
  - When: процесс runtime убивают, пока обработчик держит шаг, и запускают заново
  - Then: задач три или ноль, у каждой один сабагент, пробуждение одно, а ждущее сообщение сотрудника приходит в тот же шаг
- **UC-4: Остановка владельца** — covers AC-22.3, DC-5
  - Given: две задачи поручений в работе
  - When: сотрудник останавливает агента, затем пишет ему
  - Then: обе `stopped`, новых нет, первый шаг закрывает вызовы итогами
- **UC-5: Изоляция** — covers AC-22.5, AC-23.2
  - Given: поручения двух сессий одного сотрудника и сессия другого
  - When: маршрут зовут с чужим агентом или чужим сотрудником
  - Then: «не найдено»
- **UC-6: Поля ответа** — covers AC-21.1, AC-21.2
  - Given: поручение с полями «вывод» и «источники»
  - When: сабагент отвечает без «источников»; в другом прогоне так и не исправляется
  - Then: уведомление с полем и результат с обоими полями; во втором прогоне сбой `turn_limit`
- **UC-7: Проверка вызова** — covers FR-18, AC-19.4, DC-2
  - Given: имя вне записи; список из 101 пункта
  - When: чистая функция проверяет вызовы ответа
  - Then: каждый — отказ с полем и правилом, у списка — с пределом 100 и числом пунктов; задач для старта нет
- **UC-8: Список не тратит `maxRuns`** — covers AC-19.3
  - Given: сабагент с `maxRuns` 20; список из 30 пунктов ему, затем история с этими 30 задачами
  - When: чистая функция проверяет вызов списка, затем одиночный вызов тому же сабагенту
  - Then: 30 задач к старту; одиночное поручение принято без отказа `maxRuns`

Отдельных тестов нет у состава инструментов (AC-20.1, AC-20.2, AC-24.1, DC-6) — это данные снимка; у AC-23.1 — его держит тест шлюза доступа; вкладку (AC-23.3) и журнал (NFR-01) владелец смотрит на первых запусках (PRD, Success Criteria).

## Security Considerations

- **Authentication & Authorization**: сабагент работает под сотрудником владельца, шлюз доступа проверяет каждый вызов модели и инструмента, изменяющий ждёт подтверждения. Маршрут сверяет владельца агента.
- **Input Validation**: строгая схема аргументов `task` с пределами длины; лишние ключи отклоняются.
- **Sensitive Data Handling**: тексты заданий, пункты и ответы не попадают в журнал.

## Risks and Mitigation

- **Разлёт поручений** — до ста сабагентов на вызов без бюджета запуска. Держат `AWAITED_CHILDREN_MAX`, очередь `RUNTIME_CONCURRENCY`, `maxTurns` сабагентов и месячная квота.
- **Агент не слышит сотрудника, пока ждёт детей.** Сотрудник может остановить агента и написать ему: итоги законченных задач не потеряются (DC-5).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-22 | Initial version |
| 1.1 | 2026-11-22 | По PRD 1.7 и UXRD 1.3: зависит от design-task-list.md; флажок `taskList` вместо `plan`, строки `tasks` маршрута — из design-task-list.md, четыре статуса поручения; KD-8 и `task_id` — поручение задачи списка (AC-18.3); упоминания `files`, остановленных частей и прежнего плана убраны; требования перенумерованы. По PRD 1.8: FR-18 — AC-18.1 – AC-18.4 (отказ имени вне записи и одно задание в истории сабагента), FR-19 — AC-19.3 и AC-19.4, UC-7 и новый UC-8 их проверяют; аргументы `task` в camelCase (`subagentType`, `answerFields`, `taskId`) |
| 1.2 | 2026-11-30 | Решение владельца: поручение `task` со списком задач сессии не связано — убраны KD-8, аргумент `taskId`, его отказы и строка результата, `taskId` в строке `delegations`, DC-7; инструменты списка есть у глубокого агента всегда, без флажка `taskList`; ссылки на критерии FR-18 — по смыслу |
| 1.3 | 2026-11-30 | Чистый репозиторий: из Overview и KD-5 убраны ссылки на сторонний продукт и его документацию; KD-5 обосновано своими словами |
| 1.4 | 2026-12-06 | Чистка от устаревших описаний |
| 1.5 | 2026-12-23 | Сохранённый результат поручения несёт начало и конец текста |
| 1.6 | 2026-12-24 | Сверка с кодом: вид запуска не отдаёт `limitRefusals` (KD-6) |
| 1.7 | 2026-12-26 | По коду: поручения глубокого агента показывает вкладка «План» его чата |
| 1.8 | 2026-12-30 | Проверка поручения описана без ссылки на `gateStart` |
| 1.9 | 2026-12-31 | Рестарт проверяют убийством процесса, пока тестовый обработчик держит шаг (UC-3) |
