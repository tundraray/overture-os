# Глубокие агенты — Design Document — task

**Status:** На утверждении · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-task-list.md](./design-task-list.md#contract-definitions), [design-agent-types.md](./design-agent-types.md#contract-definitions)

## Snapshot

**Overview.** Глубокий агент поручает работу сабагентам одним инструментом `task`: называет сабагента и задание. Вызов сразу закрывается словами «запущен», а последнее сообщение сабагента приходит агенту позже — сообщением из очереди, как отчёт любого агента в чате. Вторая форма вызова даёт одну инструкцию и список: код запускает по сабагенту на каждый пункт, так что ни один не пропущен, а отчёты приходят одной таблицей. Пока сабагенты работают, агент свободен: сообщение сотрудника или агента выше по дереву будит его сразу. Одни отчёты будят его один раз — когда закончились все сабагенты ответа или один упал либо остановлен ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2). Дети и пробуждение пишутся в тех же транзакциях, что и сами задачи, поэтому рестарт сервера не теряет и не удваивает ни одной. Рантайм ничего не знает об агентах.

- **Не меняется**: долгими задачами владеет только `packages/runtime`; права сотрудника проверяются на каждый вызов сабагента; список задач сессии с поручениями не связан ([design-task-list.md](./design-task-list.md)).
- **Главный риск**: поручение по списку разом ставит в очередь до ста сабагентов, а бюджета на запуск нет (Risks).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Сабагенты одного ответа — группа, а отчёт — сообщение

Все сабагенты принятых вызовов `task` одного ответа стартуют в одном коммите шага и получают общую отметку группы (`StepEffects.spawn`, `awaited`). Отметка решает одно: когда отчёты будят агента. Рантайм держит правило сам ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2): успешные концы копятся в очереди до последнего сабагента группы, а сбой, остановка и любое другое сообщение будят сразу.

Отчёт приходит записью `child_report`, той же, что у агентов, которых запустил чат. Открытых вызовов, которые надо закрывать потом, нет, поэтому сообщение ничего не обрывает: агент отвечает, сабагенты работают дальше. Запуск глубокого агента не заканчивается, пока есть незаконченный ребёнок или непрочитанный отчёт. Агента, который ждёт ответа сотрудника на свой вопрос, сообщение не будит.

Обучение группой не пользуется: проверку версий ведёт фоновый ребёнок тренера, и тренер получает один его отчёт ([trainer-optimizer design-server.md](../trainer-optimizer/design-server.md), KD-2).

#### KD-4: Вызовы `task` одного ответа проверяются вместе и закрываются при запуске

Шаг инструментов исполняет прочие вызовы ответа обычным путём, а вызовы `task` отдаёт `DeepAgent` вместе: отказы закрываются текстом, принятые запускаются по KD-1. Коммит запуска пишет у каждого принятого вызова и `tool_sent` с id сабагентов, и `tool_result` со словами «запущены», поэтому вызов `task` никогда не бывает отправленным без результата.

После запуска шаг ждёт: звать модель только ради слов «запущены» незачем, это лишний вызов и лишний ход из `maxTurns`. Исключение одно. Если после последнего ответа модели пришло сообщение, отчёт или уведомление, которых она ещё не видела, шаг продолжает, и следующим идёт шаг модели. Так отвечено и сообщение, которое доставил сам шаг запуска, и то, что легло в очередь, пока он шёл: второе ловит коммит рантайма.

#### KD-5: Список обходит код; таблица ответов ограничена, полные ответы читаются по ссылке

Модель, которой дали сотни пунктов, обходит выборку, а не каждый пункт. Поэтому пункты, данные прямо в вызове, перебирает код, а не модель. Длину списка ограничивает `AWAITED_CHILDREN_MAX` (KD-6); задачи сверх `RUNTIME_CONCURRENCY` ждут очереди.

Отчёты списка модель читает одной таблицей. В истории они лежат по одному `child_report` на сабагента, как все отчёты, а таблицу собирает показ истории модели (`buildProviderMessages`): соседние отчёты одного вызова `task` — одно сообщение. Чтобы узнать вызов, `child_report` несёт `callId` — id вызова, который запустил сабагента. Это единственное новое поле. Найти вызов по `tool_sent` того же разговора нельзя: после сжатия этой записи в видимой истории нет.

Если агента разбудили раньше, чем закончились все, таблица содержит строки тех, кто закончился, а остальные придут второй таблицей. Каждая строка показана один раз. Кто ещё работает, модель видит в списке своих агентов, который платформа показывает на каждом шаге. Одиночная строка приходит обычным отчётом.

Ответы одной доставки вместе укладываются в `TASK_TABLE_MAX_CHARS`: длинный ответ обрезается до равной доли при записи отчёта, и обрезанный текст кончается знаком «…». Полный ответ хранить второй раз не нужно — это итог задачи сабагента, и `read_tool_result` с `search_tool_result` читают его по `agentId` без `callId`. Отчёт одиночного поручения не обрезается, как и отчёт агента в чате.

#### KD-6: У глубокого агента поручают только через `task`

PRD требует одного способа поручить (FR-18). У глубокого агента нет `start_agent` и `message_agent` — сабагент одноразовый, — а есть `task` и, как у каждого агента, инструменты списка задач. У главного чата и агентов вида `agent` четыре инструмента агентов работают на любых потомках.

Определение сабагента строит `subagentDefinition`. Два правила записи PRD берут данные из вызовов `task`:

- `maxRuns` (FR-01) считается по дочерним сессиям глубокого агента с этим сабагентом от одиночных поручений. Пункты поручения по списку в него не входят (FR-01, FR-19). Длину перечня держит константа рантайма `AWAITED_CHILDREN_MAX` = 100, а не настройка в базе: это предел группы одного коммита, общий для любого владельца, а не правило записи.
- Ответ финального сабагента (FR-04) — итог задачи последнего одиночного поручения ему; решает `endOfTurn` ([design-agent-types.md](./design-agent-types.md#contract-definitions)). Пока эта задача не закончена, ответа нет, и запуск продолжается.

#### KD-7: Поля ответа — исключение из правила «ход кончается текстом»

[design-agents.md](../agent-platform/design-agents.md), KD-2, оставил ходу агента только свободный текст. Для одного случая это отменяется: поручение может назвать поля ответа, и `endOfTurn` сабагента принимает только JSON-объект с непустой строкой в каждом поле. Иначе он даёт уведомление с именами пропущенных и лишних полей, и сабагент отвечает снова. Повторы ограничивает его `maxTurns`: `turn_limit` — сбой задачи с причиной (AC-21.2). Без полей ответ — свободный текст.

## Terms

Поручение, поручение по списку, задача и последнее сообщение — как в [PRD, Terms](./prd.md#terms); сабагент общего назначения — FR-20.

- **Задача поручения** — ребёнок глубокого агента, созданный вызовом `task`; её id равен id сессии сабагента.
- **Коммит шага** — транзакция, которой рантайм фиксирует итог шага вместе с записями обработчика.
- **Группа** — все задачи поручений одного ответа модели; их успешные отчёты будят агента вместе ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2).
- **Отчёт** — запись `child_report` в истории агента: чем кончился сабагент и его последнее сообщение.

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
| Инструмент `task` | [step-handler.md](../../code-system/patterns/step-handler.md) | new | группа сабагентов одного коммита (KD-1) |
| Проверка вызова | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | чистая функция над аргументами вызова и версией |
| Отчёт `child_report` | — | extended | `callId` вызова-запуска (KD-5); сама запись — та же, что у агентов чата |
| Таблица отчётов списка | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | показ соседних отчётов одного вызова; готовый текст отчёта описывает одного агента |
| Определение `general-purpose` | [agent-launch.md](../../code-system/patterns/agent-launch.md) | extended | рядом с `subagentDefinition` |
| `endOfTurn` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | поля ответа, финальный сабагент из `task` |
| `read_tool_result`, `search_tool_result` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | `agentId` без `callId` — полный отчёт этого агента |
| Маршрут и вкладка «Задачи» | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | поручения рядом со списком задач |

Пробуждение — правило рантайма ([data-model design-runtime.md](../data-model/design-runtime.md), KD-2).

## Acceptance Criteria

- **FR-18**: его критерии приёмки. Инструмент `task` принимает только имя сабагента записи или `general-purpose` и пишет в историю сабагента одно задание; сабагентов и их снимок даёт часть `agent-types`. Когда в ответе есть вызовы `task` и другие, другие исполняются первыми, а все `task` открываются в одном коммите (DC-1).
- **FR-19**: AC-19.1 – AC-19.4. Пункты списка не входят в `maxRuns` (KD-6), поэтому после списка из 30 пунктов сабагенту с пределом 20 можно поручить отдельно (AC-19.3). Список длиннее `AWAITED_CHILDREN_MAX` получает отказ с пределом, никто не запущен (AC-19.4); текст отказа называет и число пунктов (DC-2). Отчёты списка, доставленные одним шагом, модель видит одной таблицей; обрезанный в ней ответ `read_tool_result` читает целиком по id сабагента (DC-3).
- **FR-20**: AC-20.1, AC-20.2.
- **FR-21**: AC-21.1, AC-21.2.
- **FR-22**: AC-22.1 – AC-22.6. Сообщение сотрудника или агента выше по дереву будит агента, у которого работают сабагенты (AC-22.6). Сообщение, пришедшее, пока шёл шаг с вызовом `task`, получает ответ сразу после этого шага, не дожидаясь сабагентов (DC-4). Оживлённый сообщением остановленный агент первым шагом получает отчёты остановленных сабагентов (DC-5).
- **FR-23**: AC-23.1, AC-23.2, AC-23.3.
- **FR-24**: AC-24.1. При выключенном поручении по списку у `task` нет полей списка и правил о списках (DC-6).
- **NFR-01**: как в PRD.

## Design

### Architecture (C1–C4)

#### C3 · Components: api

Глубокий агент, рантайм и сабагенты работают в одном процессе API.

```mermaid
---
title: "C3 · Components — api: поручение и отчёт сообщением"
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
        commit["2 · коммит шага<br/>группа сабагентов, вызовы закрыты"]
        disp["3 · диспетчер<br/>шаги задач"]
        sub["4 · шаг сабагента<br/>последнее сообщение"]
        endt["5 · конец задачи<br/>child_finished"]
        inbox["6 · очередь<br/>правило пробуждения"]
        owner["7 · шаг агента<br/>пишет отчёты"]
    end
    db[("Postgres<br/>задачи и очередь")]
    entry --> tool
    tool e1@-->|"задачи вызовов"| commit
    commit e2@-->|"задачи в очереди"| disp
    disp e3@-->|"шаг"| sub
    sub e4@-->|"итог"| endt
    endt e5@-->|"child_finished"| inbox
    inbox e6@-->|"шаг с отчётами"| owner
    owner e7@-->|"child_report"| db
    commit -->|"дети, tool_sent, tool_result"| db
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

Шаг инструментов отдаёт вызовы `task` объекту `DeepAgent` ([`deep-agent.ts`](../../../packages/agents/src/agents/deep/deep-agent.ts)). Тот собирает каждой задаче запуск сабагента (`subagentStart`) и задание и в коммите шага пишет `tool_sent`, `tool_result` и сессии сабагентов через [`startChild`](../../../packages/agents/src/tools/agents/start-child.ts). Задание — одна запись `task` истории сабагента: то, что написала модель, — описание или инструкция с пунктом, — затем правило ответа, если названы поля. У поручения из процедуры это текст операции ([agent-procedures/design-server.md](../agent-procedures/design-server.md), KD-4). Бриф запуска платформа в задание не добавляет: ограничения, которые всё ещё действуют, модель передаёт сама, а промпт системного `Deep research` велит ей кончать каждое задание брифом — вопросом, границами и результатом с теми изменениями, о которых агенту сказали после запуска.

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
    A->>R: коммит: два вызова task, группа из двух сабагентов
    Note over R,DB: оба вызова закрыты словами «запущен», задачи А и Б queued с одной отметкой, агент waiting(messages)
    R->>S: шаги задач А и Б одновременно
    S->>R: А complete с последним сообщением
    Note over R,DB: А completed, child_finished А ждёт в очереди, Б не закончен
    S->>R: Б complete с последним сообщением
    Note over R,DB: Б completed и последний в группе, агент queued
    R->>A: шаг агента с child_finished А и Б
    A->>R: коммит: два child_report и ответ модели
    Note over A,DB: модель видела оба отчёта в одном запросе
```

Если Б кончилась сбоем, агент просыпается сразу: отчёт Б несёт причину и текст сбоя, отчёт А приходит в тот же шаг, если А уже закончилась, или позже (AC-22.4). Сабагент, ждущий подтверждения изменяющего вызова, не закончен; уведомление о том, что он ждёт сотрудника, — обычное сообщение и будит агента ([turn-context design-server.md](../turn-context/design-server.md)).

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
    A->>R: коммит: task по списку, группа из трёх сабагентов
    Note over R,DB: вызов закрыт словами «запущены трое», три задачи queued с одной отметкой, агент waiting(messages)
    R->>S: шаги задач 1, 2 и 3
    S->>R: 1 и 3 complete
    Note over R,DB: рестарт сервера, шаг задачи 2 потерян, задача 2 снова queued с attempt + 1
    R->>S: шаг задачи 2 на любом экземпляре
    S->>R: 2 complete
    Note over R,DB: 2 последняя в группе, агент queued
    R->>A: шаг агента с child_finished трёх задач
    A->>R: коммит: три child_report и ответ модели
    Note over A,DB: модель видела одну таблицу из трёх строк
```

Рестарт до коммита не оставляет ничего, после — три задачи в очереди, которые диспетчер запустит по разу (AC-22.1). Потерянный шаг возвращает `RecoverySweeper`, поздний итог старой попытки отвергается по `attempt`, и второго сабагента нет (AC-22.2). Пробуждение пишется в транзакции конца последней задачи, поэтому рестарт между ними невозможен.

#### Flow 3: Сообщение сотрудника, пока сабагенты работают

**Starts when:** Аня пишет глубокому агенту, у которого работают три сабагента списка, for AC-22.6, DC-3, DC-4

```mermaid
---
title: "Flow 3 · сообщение посреди работы сабагентов"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
sequenceDiagram
    actor U as Аня
    box api
        participant A as Шаг глубокого агента
        participant R as Runtime
        participant S as Шаги сабагентов
    end
    A->>R: коммит: task по списку, сабагенты 1, 2 и 3
    Note over A,R: вызов закрыт, агент waiting(messages)
    S->>R: 1 complete
    Note over A,R: отчёт 1 ждёт в очереди, группа не закончена
    U->>R: «добавь цены»
    R->>A: шаг с отчётом 1 и сообщением
    A->>R: коммит: отчёт 1, сообщение, ответ модели
    Note over A,R: ответ виден Ане, 2 и 3 работают, агент снова ждёт
    S->>R: 2 complete, затем 3 complete
    Note over A,R: 3 последняя в группе, агент queued один раз
    R->>A: шаг с отчётами 2 и 3
    A->>R: коммит: таблица из двух строк и ответ модели
```

Если сообщение пришло раньше, пока шёл сам шаг с вызовом `task`, коммит этого шага видит его в очереди и ставит агента в `queued` вместо ожидания: следующий шаг отвечает Ане, сабагенты уже запущены (DC-4).

### Contract Definitions

#### Рантайм

- **Группа** — дети, которых один коммит создал через `StepEffects.spawn` с `awaited: true`, при итоге `wait` или `continue`; правило пробуждения — [data-model design-runtime.md](../data-model/design-runtime.md), KD-2 и «Правило пробуждения» (`packages/runtime/src/steps/step-contract.ts`).

#### Инструмент `task`

- **Аргументы** названы в camelCase, как у инструментов списка задач и других встроенных инструментов (`agentId`, `callId`): `subagentType` — имя сабагента записи или `general-purpose`; затем либо `description` до 8 000 символов, либо `instruction` до 8 000 символов с `items` (строки до 2 000 символов); необязательно `answerFields` — до десяти полей с именем и описанием. Описания `description` и `instruction` велят модели вписать ограничения своего задания, которые действуют для сабагента. Поля списка есть в схеме, только если поручение по списку включено. Описание инструмента перечисляет сабагентов записи и `general-purpose` с их описаниями «когда меня звать» и пределом `maxRuns`. Лишний ключ — отказ: модели прячут инструкции под выдуманными ключами.
- **Отказы** — `refused` с текстом, который называет поле и правило: нет такого сабагента, формы смешаны или нет ни одной, лишний ключ, `maxRuns` исчерпан, список пуст или длиннее предела, пункт длиннее предела. Сабагенты не стартуют.
- **Результат вызова** — исход `success` в коммите запуска: имя сабагента и id запущенных агентов. У одиночного поручения `tool_result` несёт и `childTaskId`, как у `start_agent`: по нему считаются `maxRuns` и ответ финального сабагента.
- **Отчёт одного поручения** — `child_report`: статус, последнее сообщение сабагента, с `answerFields` — его JSON-объект; у сбоя — причина и текст, у остановки — слово «stopped».
- **Отчёты списка** — таблица «пункт, id агента, статус, ответ или причина»; с `answerFields` в ячейке ответа — JSON-объект. Ответы одной доставки вместе — не больше `TASK_TABLE_MAX_CHARS`, 20 000 символов; пункт в таблице — до 100 символов.
- **`read_tool_result`, `search_tool_result`** — `callId` необязателен, когда назван `agentId`: тогда читается последнее сообщение этого агента из итога его задачи. Агент должен быть потомком вызвавшего; чужой, незаконченный и упавший отвечают «result not found», без `agentId` и `callId` вызов получает отказ схемы.

Что читает модель, по смыслу (тексты пишутся по-английски):

| Где | Смысл |
|---|---|
| Описание `task` | Поручи работу сабагенту. Он работает в фоне и видит только то, что ты дал. Вызов сразу возвращает id запущенных; отчёты приходят сообщением, когда закончились все сабагенты ответа, или раньше, если один упал или пришло сообщение. Ждать и опрашивать не нужно |
| Описание `task` при включённом списке | `instruction` с `items` запускает по сабагенту на пункт; их отчёты приходят таблицей |
| Результат вызова | Запущены сабагенты `<имя>`: id. Отчёты придут сообщением; не выдумывай их и не поручай ту же работу снова |
| Одиночный отчёт | Текст `child_report`, тот же, что у агента чата |
| Таблица отчётов | Отчёты сабагентов вызова `<callId>`; кого в таблице нет, тот ещё работает или уже отчитался раньше. Ответ с «…» в конце обрезан: целиком его читает `read_tool_result` с `agentId` из строки |
| Правила глубокого агента (промпт) | Пока сабагенты работают, отвечай на сообщения; закончить запуск раньше них нельзя |
- **`general-purpose`** есть у каждого глубокого агента: модель, серверы и `maxTurns` глубокого агента, промпт из двух предложений — сделай задание сам, глубокий агент увидит только твоё последнее сообщение. Сабагент записи с этим именем запрещён правилом записи; `task` нет ни у одного сабагента.

#### Запись и маршрут

- **`listDelegation`** — логическое поле содержимого записи глубокого агента (FR-24). Выключенный флажок убирает поля списка `task` вместе с их правилами в промпте. Встроенный глубокий ресерч его включает; инструменты записей и экран определения его показывают, как `selfLearning`.
- **`GET /api/agents/:agentId/tasks`** отвечает полем `tasks` — список задач сессии в форме [design-task-list.md](./design-task-list.md#contract-definitions) — и рядом полем `delegations` — дети из `taskIds` всех `tool_sent` вызовов `task` агента в порядке вызовов. У строки `delegations`: `agentId` сабагента, `subagent`, `item` — описание или пункт до 200 символов, `status`, `answer` до 300 символов или `null`, `reason` или `null`. Статус поручения — один из четырёх и не статус задачи списка: `running` — задача рантайма в очереди, идёт или ждёт; `completed`; `failed`; `cancelled` — остановлена. Чужой агент отвечает как отсутствующий (AC-23.2). Вкладка «План» чата глубокого агента показывает эти строки вторым разделом «Поручения» (AC-23.3; [UXRD](./uxrd.md), KD-8, DA-09).

### Data Model

- Итог задачи поручения — её `status`, `result` и `failure` в `runtime_tasks`, второй копии нет; группу помечает `awaited_step` ([data-model design-runtime.md](../data-model/design-runtime.md)).
- **`agents`**: `tool_sent` вызова `task` хранит id его задач; `child_report` — `callId` вызова, который запустил сабагента (`start_call_id` его сессии); таблиц и колонок не добавляется; вход задачи сабагента — только поля ответа `answerFields`, задание — первая запись его истории.

Инвариант: задачи поручений, `tool_sent` и `tool_result` их вызовов коммитятся вместе.

## Change Impact

Таблица идёт по всем местам кода, которые читают вызов `task`, его сабагентов или отчёт. «Уходит» значит удалить вместе с тестами. Число строк — оценка кода без тестов, точность около четверти.

| Место | Что с ним | Убрать / добавить |
|---|---|---|
| `packages/runtime`: `inbox.ts`, `step-commit.ts`, `step-contract.ts`, `task-ender.ts` | меняется: одно правило пробуждения для вставки и коммита, `awaited` и при `continue`; `wakesAwaiting` уходит | 65 / 40 |
| `packages/db`: `runtime-tasks.repository.ts`, комментарий колонки `awaited_step` | меняется: запрос незаконченных детей группы; `hasUnfinishedAwaitedOfType` уходит | 25 / 10 |
| `control-operations.ts` (`send`), `agent-control-tools.ts` (`message_agent`), `wait-notice.ts` | признак `wakesAwaiting` уходит | 5 / 0 |
| `agents/base/step/delegation.ts`, `model-agent.ts` (`closeDelegated`, `callsToRun`) | закрытие потом уходит; `callsToRun` становится переопределяемым методом | 40 / 15 |
| `agents/base/step/tool-step.ts` | `closedChildren` и закрытие отправленных `task` уходят; запуск пишет `tool_result` сразу и выбирает `wait` или `continue` | 30 / 15 |
| `session/call-state.ts`: `isDelegated`, `hasOpenDelegation`; фильтры в `prelude.ts`, `sent-calls.ts`, `call-records.ts` | уходят: незакрытым бывает только вызов операции процедуры, и его закрывают общим путём | 30 / 0 |
| `session/call-state.ts`: `launchedAgentIds`, `CallDelegation`; `parked-calls.ts` | остаются: `childTaskId` и `taskIds` пишутся, как раньше | 0 / 0 |
| `deep-agent.ts`, `task-delegation.ts` | `finishedChildren`, `delegationClosings`, `listEnding` уходят; запуск закрывает вызов | 150 / 45 |
| `delegation-rules.ts`: `subagentEnd`, `resultTable` | строка «ещё работает», столбцы полей и хранение полной таблицы уходят; сама таблица переезжает в `packages/agents/src/model` | 125 / 0 |
| `deep/procedures/` | меняется: [design-server.md](../agent-procedures/design-server.md), KD-4 | 25 / 60 |
| `deliver.ts`, `history-entries.ts`, `turn-rules.ts` | меняются: `callId` отчёта, доля ответа в списке, «есть непрочитанное сообщение» | 10 / 40 |
| `model/provider-messages.ts` | меняется: таблица соседних отчётов, заглушка открытой процедуры | 5 / 75 |
| `tools/results/tool-result-tools.ts` | меняется: `agentId` без `callId` | 5 / 20 |
| `messages.repository.ts`: `lastSingleTask`, `singleTaskRuns` | остаются: закрытый при запуске вызов несёт `childTaskId`. Запуск учитывается сразу, а не после конца | 0 / 0 |
| `finalSubagentReport` | остаётся: незаконченная задача — ответа ещё нет | 0 / 0 |
| `view-operations.ts`: `delegationsOf`, `callsOf`; `procedure-view.ts` | остаются: строки из `tool_sent.taskIds`, статусы из дерева | 0 / 0 |
| `control-operations.ts` (`compact`), `conversation-operations.ts` (`openDelegation`), `apps/api`: `conversations.service.ts`, `chat-status.ts` (`delegating`) | проверка открытого поручения уходит: у корня такого вызова не бывает | 25 / 0 |
| `control-rules.ts` (`interruptActionOf`) | упрощается: `waiting(children)` — всегда вопрос, ответ «остановить» | 5 / 2 |
| `fork-history.ts`, `import-file.ts` | остаются: ответвление и так ждёт конца всех детей, экспорт убирает `taskIds` | 0 / 0 |
| Сжатие: `tail-boundary.ts`, `compaction-rules.ts` | остаются: вызов `task` закрыт, отчёты — обычные записи | 0 / 0 |
| `training/assessment/past-run.ts` | меняется: чтение прогона отдаёт и записи `child_report` — в результате `task` ответа сабагента нет, а судье он нужен | 0 / 20 |
| Веб: `packages/client` (`to-feed.ts`, `agent-launch.ts`), `packages/ui` (`subagent-block.tsx`, `session-task-list.tsx`, `procedure-progress.tsx`) | код остаётся: блок запуска берёт агентов вызова, статусы — из дерева, отчёт — из `child_report`. Одиночное поручение показывает отчёт так же, как агент чата; проверить в браузере | 0 / 0 |
| `packages/runtime/CLAUDE.md`, `packages/agents/CLAUDE.md`, `docs/database.md` | меняются слова об ожидаемых детях; `database.md` генерируется | 10 / 10 |

Итого: около 555 строк убрать, около 350 добавить.

**Тесты, которые сломаются** и правятся в той же фазе, что и код:

- модульные: `delegation-rules.spec.ts` (`subagentEnd`, `resultTable`), `deep-agent-end.spec.ts`, `tool-step.spec.ts`, `deliver.spec.ts`, `sent-calls.spec.ts`, `call-state.spec.ts`, `provider-messages.spec.ts`, `procedure.spec.ts`, `procedure-view.spec.ts`, `import-file.spec.ts`, `control-rules.spec.ts`, `view-operations.spec.ts`, `agent-view.spec.ts`, `chat-status.spec.ts`;
- интеграционные `packages/runtime/test`: `deep-agents-task.int`, `data-model-runtime.int` и общие `testHandlers.ts`, `runtimeDb.ts`;
- интеграционные `packages/agents/test`: `deep-agents-task.int`, `deep-agents-run.int`, `data-model-runtime.int`, `agentsHarness.ts`;
- `apps/api/test`: `deep-agents-agent-types.e2e`, `agent-platform-chat.int`, `self-learning-notepad.int`;
- данные с `child_report` без `callId`: `packages/contracts/src/testing.ts`, `packages/client/src/to-feed.test.ts` и истории `agent-run-card` — только если веб получает это поле.

## Порядок работ

Каждая фаза кончается проверкой типов, линтером и форматированием. Тесты запускаются один раз, после последней фазы.

1. **Правило пробуждения.** `packages/runtime` и `packages/db`: группа, одно правило для вставки и коммита, `wakesAwaiting` убран вместе с тремя отправителями. Комментарий колонки и `docs/database.md`.
2. **`task` закрывается при запуске.** `packages/agents`: `tool_result` «запущены», закрытие потом и проверки открытого поручения удалены, в том числе в `apps/api`; выбор `wait` или `continue`. Отчёты идут как `child_report`. Тексты `task` и промпта. Вызов операции процедуры на время этой фазы закрывает `procedures.ts` из `child_finished`.
3. **Таблица списка.** `callId` отчёта, доля ответа, показ таблицы, чтение полного ответа по `agentId`, отчёты в чтении прошлого прогона.
4. **Процедуры.** Сообщение посреди процедуры ([design-server.md](../agent-procedures/design-server.md), KD-4).
5. **Проверка.** Локальные CLAUDE.md, просмотр блока сабагентов и процедуры в браузере, затем тесты этого документа, [design-runtime.md](../data-model/design-runtime.md) (UC-1) и [design-server.md](../agent-procedures/design-server.md).

После каждой фазы глубокий агент работает. До четвёртой сообщение посреди процедуры ещё обрывает её.

## Test Strategy

- **UC-1: Два поручения — одно пробуждение** — covers FR-18, AC-22.4, DC-1
  - Given: агент с тестовой моделью ответил двумя `task`; первая задача кончается ответом, вторая — сбоем
  - When: обе кончаются
  - Then: один запрос модели после запуска, в нём отчёт с ответом и отчёт со сбоем и причиной; у сабагента в истории одно задание
- **UC-2: Список из пяти пунктов** — covers AC-19.1, AC-19.2, DC-3
  - Given: список из пяти пунктов, ответы длиннее доли таблицы
  - When: двое кончаются, третий падает, потом кончаются остальные
  - Then: пять задач; две таблицы — из трёх строк, сбойная с причиной, и из двух, ни одна строка не повторена; `read_tool_result` по `agentId` отдаёт полный ответ, а по id агента другой сессии — «result not found»
- **UC-3: Рестарт** — covers AC-22.1, AC-22.2
  - Given: группа из трёх детей; тестовый обработчик держит шаг поручений до коммита или шаг задачи после него
  - When: процесс runtime убивают, пока обработчик держит шаг, и запускают заново
  - Then: задач три или ноль, у каждой один сабагент, пробуждение одно
- **UC-4: Остановка владельца** — covers AC-22.3, DC-5
  - Given: две задачи поручений в работе
  - When: сотрудник останавливает агента, затем пишет ему
  - Then: обе `stopped`, новых нет, первый шаг пишет два отчёта об остановке и отвечает на сообщение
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
- **UC-9: Сообщение посреди работы** — covers AC-22.6, DC-4
  - Given: агент поручил работу двум сабагентам; в первом прогоне сообщение сотрудника приходит после запуска, во втором — пока идёт шаг с вызовом `task`
  - When: сабагенты ещё работают
  - Then: в обоих прогонах модель отвечает на сообщение до первого отчёта, сабагенты не остановлены, их отчёты приходят одним следующим запросом, запуск не кончается раньше них

Отдельных тестов нет у состава инструментов (AC-20.1, AC-20.2, AC-24.1, DC-6) — это данные снимка; у AC-23.1 — его держит тест шлюза доступа; вкладку (AC-23.3) и журнал (NFR-01) владелец смотрит на первых запусках (PRD, Success Criteria).

## Security Considerations

- **Authentication & Authorization**: сабагент работает под сотрудником владельца, шлюз доступа проверяет каждый вызов модели и инструмента, изменяющий ждёт подтверждения. Маршрут сверяет владельца агента.
- **Input Validation**: строгая схема аргументов `task` с пределами длины; лишние ключи отклоняются.
- **Sensitive Data Handling**: тексты заданий, пункты и ответы не попадают в журнал.

## Risks and Mitigation

- **Разлёт поручений** — до ста сабагентов на вызов без бюджета запуска. Держат `AWAITED_CHILDREN_MAX`, очередь `RUNTIME_CONCURRENCY`, `maxTurns` сабагентов и месячная квота.
- **Модель выдумывает отчёт или поручает работу второй раз** — после сообщения посреди работы слабая модель видит «запущены», но не результат. Об этом говорят текст вызова и список её агентов со статусами; запуск всё равно не кончится раньше сабагентов. Смотреть на первых прогонах.
- **Истории с `child_report` без `callId` не читаются** — поле обязательное, старые записи не переносятся. База разработки создаётся заново после третьей фазы.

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
| 1.10 | 2027-01-01 | Сообщение сотрудника или агента выше по дереву будит агента, ждущего сабагентов (KD-1, AC-22.6); уведомление о сабагенте, ждущем сотрудника, тоже будит (Flow 1); убран риск «агент не слышит сотрудника» |
| 1.11 | 2027-01-01 | Решение владельца: отчёт сабагента приходит только сообщением. Вызов `task` закрывается при запуске (KD-1, KD-4), отчёты списка — одна таблица, полный ответ читается по `agentId` (KD-5, DC-3), сообщение во время запуска получает ответ сразу (DC-4, Flow 3, UC-9); добавлены Change Impact и порядок работ |
| 1.12 | 2027-01-01 | Обучение группой не пользуется: тренер получает один отчёт проверки версий (KD-1) |
| 1.13 | 2027-01-01 | Задание сабагента — только то, что написала модель, и правило ответа; бриф запуска платформа в него не добавляет (Поручения, Contract Definitions) |
