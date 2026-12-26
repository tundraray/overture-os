# Библиотека агентов — Design Document — runtime

**Status:** Approved · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-library.md](./design-library.md#contract-definitions)

## Snapshot

**Overview.** Запуск агента берёт определение только из версии записи библиотеки. Перед каждым стартом процедура `resolveStart` (по имени — `resolveNamedStart`) спрашивает библиотеку, видна ли запись тому, кто запускает, и выбирает версию, имя и модель запуска. Беседа запуска ссылается на эту версию (`conversations.agent_version_id`), а версия неизменна, поэтому правка и удаление записи работающих агентов не трогают. Корень пишет `createAgent`, ребёнка — `startChild`, оба в одной транзакции с задачей. Главный чат перед каждым вызовом модели получает список видимых сотруднику записей и запускает их по имени. Агентов по умолчанию создаёт миграция встроенных строк.

- **Не меняется**: права на инструменты и модели и их проверка перед каждым вызовом (`AccessGate`); движок шагов, очередь и подтверждение изменяющих действий; хранение записей и правило видимости — часть `library`; глубокий агент, его сабагенты и инструменты записей — [deep-agents design-agent-types.md](../deep-agents/design-agent-types.md).
- **Главный риск**: список чата читается из библиотеки на каждом шаге модели корня и может съесть бюджет времени до первого токена (NFR-04); замер — UC-N1.
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Запуск ссылается на неизменную версию записи

Беседа запуска хранит `agent_version_id` — ссылку на версию в `agent_versions` ([data-model design-agents.md](../data-model/design-agents.md), KD-6). Версия не меняется, поэтому правка записи не трогает работающих агентов (AC-13.1), а ссылка переживает рестарт сервера. Определение во вход задачи не копируется.

#### KD-2: Каждый старт проходит одну процедуру в пакете `agents`: источник → видимость для запускающего → версия, имя и модель → права на модель → провайдер

`resolveStart` принимает источник по id или ключу, `resolveNamedStart` — вызов по имени; правило имени, чип сообщения и временный агент описывает [data-model design-agents.md](../data-model/design-agents.md), KD-5, а источник каждого пути старта — там же, «Старт: версия, имя и модель беседы». Библиотеку процедура спрашивает только через порт `RecordLibrary` и только от имени запускающего, поэтому автор записи на запуск не влияет. Процедура работает в `prepare` инструмента или в начале операции, до транзакции, и ничего не пишет ([ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md)). Отказ по модели несёт готовую запись `access_denied`, и вызывающий пишет её через `auditStartRefusal`, только когда этот отказ стал итогом вызова. Отказы провайдера и `model_not_configured` описывает [model-providers design-core.md](../model-providers/design-core.md), KD-2 и KD-5. Исчерпанная квота старт не останавливает — запуск упадёт на первом вызове модели; выключенный владелец даёт `OwnerDisabledError`. У `start_agent` нет аргумента модели: модель выбирает цепочка ([data-model](../data-model/design-agents.md), KD-3), и модель без права останавливает старт (AC-14.4).

#### KD-3: Запуск пишут две функции: `createAgent` — корень вне шага, `startChild` — ребёнка в коммите шага родителя

Обе в одной транзакции создают задачу и строку беседы с версией, именем, моделью и первой записью журнала `task` ([agent-launch.md](../../code-system/patterns/agent-launch.md)). `createAgent` зовут старт и перезапуск корня, расписание и обучение; `startChild` — инструменты старта, `task` глубокого агента, повтор тренера и пробный запуск. Строка беседы держит то, что читают виды и счёт запусков: имя, версию и метку первого запуска (`first_run`).

#### KD-4: Главный чат получает список видимых записей на каждом шаге модели корня и запускает запись по имени; чип приходит полем сообщения

На каждом шаге модели корень читает `listVisible` запускающего и оставляет записи, которые чат может предложить (`inRootLaunchSet`): свои всегда, чужие — с включённым «предлагать в главном чате», записи `chat` и `trainer` — никогда. Из одноимённых в список идёт только победитель имени, чтобы модель не увидела имя, которое запустит другого агента ([data-model](../data-model/design-agents.md), KD-5). Агенты стоят разделом `start:agents` начала запроса, глубокие агенты — разделом `start:deep`, а описания `start_agent` и `start_deep_agent` постоянны ([design-append-only-tools.md](../context-compaction/design-append-only-tools.md#contract-definitions)). Строка — имя, чья запись (`yours`, автор или `system`) и описание; свои стоят первыми. Сверх бюджета `CHAT_LISTING_BUDGET` имена остаются у всех, а описания пропадают сначала у записей, с которых сотрудник реже начинал беседы. Счётчика нет: счёт берётся из бесед сотрудника по версиям записи. Каждую строку строит `descriptionLine`: пробелы и переводы строки сжимаются в один пробел, поэтому описание не добавит строку от себя.

Список ограничивает только то, кого чат предлагает: вызов по имени запускает любого видимого агента с этим именем. Чип — поле `recordId` тела сообщения: API проверяет его через `inRootLaunchSet`, и сообщение несёт id, вид и имя записи в модель и в историю.

Инструменты главного чата помечены в реестре `rootOnly`, и их без перечисления в объявлении получает только агент главного чата (`ChatAgent`) — корень беседы: `start_deep_agent`, пять инструментов записей ([design-agent-types.md](../deep-agents/design-agent-types.md), KD-2, KD-3), инструменты расписаний, трекера и `set_personal_instructions`.

#### KD-5: Агенты по умолчанию — строки миграции встроенных строк

Миграция `packages/db/src/migrations/0001_builtin_rows.sql` создаёт агентов с ключами `chat`, `agent`, `deep_agent`, `trainer` и `deep-research` без ключа, у каждого версия 1 с постоянным id ([data-model](../data-model/design-agents.md), KD-4; [builtin-record.md](../../code-system/patterns/builtin-record.md)). Код находит агента по умолчанию по ключу (`RecordLibrary.resolveBuiltin`), поэтому переименование его не ломает.

## Terms

- **Версия запуска** — неизменная версия записи, на которой стартовала беседа; у глубокого агента в ней вся команда сабагентов.
- **Происхождение** (`RunOrigin`) — id, вид, версия, имя и автор записи, с которой стартовал запуск, ключ агента по умолчанию и у сабагента — его имя в команде.
- **Корень беседы** — сессия главного чата, которую создаёт первое сообщение беседы.
- **Чип** — запись, которую сообщение несёт отдельным полем (UXRD CH-01).

## Part

- **Part**: `runtime`
- **Covers**: FR-12, FR-13, FR-14, FR-15, FR-17
- **Depends on**: [design-library.md, Contract Definitions](./design-library.md#contract-definitions) — порт для `runtime`, содержимое записей, правило видимости
- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md), [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md), [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md)
- **Sibling parts**: `library` хранит записи; `web` строит экраны над [контрактом](#contract-definitions) этой части и маршрутами `library`

**Out of scope**

- Хранение записей, видимость, версия, копия, имена и аудит записей — часть `library`.
- Каталог, вызов по имени, цепочка модели и пути старта — [data-model design-agents.md](../data-model/design-agents.md).
- Экраны, подписи и пометки — часть `web`; эта часть даёт им данные.
- Глубокий агент: команда, `start_deep_agent` с брифом, инструменты записей главного чата — [deep-agents design-agent-types.md](../deep-agents/design-agent-types.md); список задач сессии — [design-task-list.md](../deep-agents/design-task-list.md).
- Права и их проверка перед вызовом: инструменты без права у запускающего выпадают (`enterprise-access` FR-18).
- Движок шагов, очередь, прерывание, остановка, сжатие, вызов MCP и подтверждение — как в [design-agents.md](../agent-platform/design-agents.md).

**Constraints**

- Никаких запросов к библиотеке при открытой транзакции шага: библиотеку и модель старт спрашивает в `prepare` (KD-2).
- Бюджет списка — константа кода.
- Логирование — через обёртку `common` ([Логирование](#логирование)); тестов мало ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Порт `RecordLibrary`, двойник `createLibraryDouble` | [port-module-split.md](../../code-system/patterns/port-module-split.md) | new | по образцу `AccessGate`; реализует `LibraryService` |
| `resolveStart`, `resolveNamedStart` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | KD-2 |
| `gateStart` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | кого вызывающий может запустить |
| `chatListing`, `inRootLaunchSet` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | список чата с бюджетом (KD-4) |
| `createAgent`, `startChild` | [agent-launch.md](../../code-system/patterns/agent-launch.md) | new | KD-3 |
| `ToolRegistry` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | список чата, инструменты корня |
| Агенты по умолчанию | [builtin-record.md](../../code-system/patterns/builtin-record.md) | new | KD-5 |
| `ConversationsService` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | чип, корень из записи `chat`, происхождение |
| `LibraryService`, `AccessGate`, логгер | [logging.md](../../code-system/patterns/logging.md) | reused | — |

## Acceptance Criteria

### FR-12: Встроенные записи

- From the PRD: AC-12.1, AC-12.2, AC-12.3, AC-12.4, AC-12.5
- **DC-1**: на новой базе агенты по умолчанию и `deep-research` есть с постоянными id; правка администратора — новая версия, ключ и вид не меняются.
- **DC-2**: корень беседы стартует с записи с ключом `chat`, как бы она ни называлась.

### FR-13: Запуск работает на своей версии

- From the PRD: AC-13.1, AC-13.3, AC-13.4
- **DC-3**: «Запустить с нуля» стартует с активной версии записи; сабагент и ответвление перезапускаются на версии перезапущенной беседы, а новое ответвление получает версию вызывающего.
- **DC-4**: если при перезапуске записи нет, она удалена или модель не разрешена, перезапуск отклоняется с причиной, и нового агента нет.

### FR-14: Видимость проверяется при каждом старте

- From the PRD: AC-14.1, AC-14.2, AC-14.4
- **DC-5**: отказ из-за записи — `record_unavailable`, из-за модели — `model_not_connected` или `model_not_allowed` с id модели.

### FR-15: Записи в главном чате

- From the PRD: AC-15.1, AC-15.3, AC-15.5, AC-15.6, AC-15.7
- **DC-6**: сообщение с чипом записи, которую чат сотрудника не может запустить, отклоняется 404 `RECORD_NOT_FOUND` и в очередь не попадает.

### FR-17: Запуск помнит запись, а не имя

- From the PRD: AC-17.1

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — запуск записи"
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
    @keyframes lit_c2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет в чат"])
    llm(["провайдер модели<br/>вызов модели"])
    subgraph os["Overture OS"]
        web["web<br/>беседа"]
        api["api<br/>чат, агенты, библиотека"]
        db[("Postgres<br/>каталог, задачи, беседы")]
    end
    entry --> web
    web e1@-->|"сообщение с чипом"| api
    api e2@-->|"беседа на версии"| db
    db e3@-->|"видимые записи"| api
    api e4@-->|"список чата"| llm
    llm e5@-->|"запусти по имени"| api
    api e6@-->|"запуски с происхождением"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2 7.2s linear 6s infinite
    class entry entry
    class api,db changed
    class web,llm unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`api` строит список чата и разрешает старты через библиотеку. `Postgres` хранит у беседы ссылку на версию, имя и метку первого запуска.

#### C3 · Components: api

Сообщение сотрудника превращается в агента на версии записи; шаги 3–5 — одна процедура старта (KD-2).

```mermaid
---
title: "C3 · Components — api, старт записи"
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
    @keyframes lit_c3s{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3s{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сообщение сотрудника"])
    subgraph apiBox["api"]
        conv["1 · ConversationsService<br/>проверяет чип"]
        root["2 · ChatAgent<br/>строит список чата"]
        sa["3 · start_agent<br/>prepare зовёт старт"]
        rs["4 · resolveNamedStart<br/>видимость, версия, модель"]
        gate["5 · gateStart<br/>можно ли запустить"]
        child["6 · startChild<br/>задача и беседа"]
        lib["LibraryService<br/>порт RecordLibrary"]
        acc["AccessService<br/>порт AccessGate"]
    end
    db[("Postgres")]
    entry --> conv
    conv e1@-->|"сообщение и чип"| root
    root e2@-->|"имя агента"| sa
    sa e3@-->|"имя и чип"| rs
    rs e4@-->|"версия запуска"| gate
    gate e5@-->|"разрешено"| child
    child e6@-->|"задача и беседа"| db
    root e7@-->|"видимые записи"| lib
    rs e8@-->|"записи для запускающего"| lib
    rs e9@-->|"модель"| acc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 10.8s linear 9.6s infinite
    class entry entry
    class conv,root,sa,gate,child changed
    class rs new
    class lib,acc,db unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 r7
    class e8 r8
    class e9 r9
```

`ConversationsService` проверяет чип через `LibraryService.resolve` и `inRootLaunchSet` и кладёт в очередь корня сообщение с id, видом и именем записи. Шаг модели корня строит список чата чистой функцией `chatListing` из `listVisible` и счёта бесед сотрудника по записям. `start_agent` зовёт `resolveNamedStart` в `prepare`, до транзакции шага; `gateStart` и `startChild` работают в `execute`, в транзакции. Повтор шага повторяет `prepare`. Тем же путём идёт `start_deep_agent` ([deep-agents](../deep-agents/design-agent-types.md), KD-2).

#### Откуда берётся версия запуска

Версию, имя и модель каждого пути старта — корня, вызова по имени, сабагента, ответвления и перезапуска — показывает таблица [data-model design-agents.md, «Старт: версия, имя и модель беседы»](../data-model/design-agents.md#старт-версия-имя-и-модель-беседы). Библиотеку спрашивают только корень (`resolveBuiltin` по ключу `chat`), вызов по имени (`listVisible`) и перезапуск агента или корня (`resolve` по id); сабагент и ответвление берут версию вызывающего или перезапущенной беседы. Перезапуск записи, которую библиотека не отдаёт запускающему, даёт `record_unavailable`: удалена она, плагин выключен или вид записи не тот, что ждёт инструмент, — ответ один.

### Runtime Flows

#### Flow 1: Старт записи из чата

**Starts when:** Борис отправляет сообщение с чипом агента Ани из плагина, который он включил, для AC-15.6, AC-17.1, AC-13.1, AC-14.4

```mermaid
---
title: "Старт записи из чата"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f1 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f1 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f1 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f1 8.4s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f1 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant W as web
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant M as провайдер модели
    W->>A: сообщение с чипом агента Ани
    A->>DB: сообщение в очередь корня
    Note over A,DB: чип виден Борису и запускается из чата
    A->>M: шаг корня со списком чата
    M-->>A: start_agent с именем агента Ани
    Note over A: prepare — чип выигрывает имя, модель по цепочке
    alt агент виден, модель разрешена
        A->>DB: задача ребёнка и беседа на версии 2
        Note over A,DB: беседа с именем и меткой первого запуска
        A-->>W: узел агента с origin записи и версией
    else модель не разрешена
        A-->>W: отказ model_not_allowed с id модели
    end
```

**Outcome:** беседа ребёнка ссылается на версию, активную в момент старта; версия 3, сохранённая позже, достанется следующему старту (AC-13.1).

**Failure handling:**

- Агент чипа стал невидим до вызова → правило имени без чипа: видимый тёзка или временный агент ([data-model](../data-model/design-agents.md), KD-5).
- Модель записи Борису не разрешена или не подключена → отказ по модели с её id; веб называет модель и даёт «Открыть» (AC-14.4).
- Чип ведёт на запись, которую чат Бориса запустить не может → 404 на отправке (DC-6).
- Сбой между `prepare` и коммитом → шаг повторяется целиком, версия выбирается заново.

### Contract Definitions

**Порт `RecordLibrary`** (`packages/agents`, по образцу `AccessGate`)

- Операции — [data-model design-agents.md, «Порт `RecordLibrary`»](../data-model/design-agents.md#contract-definitions); реализация — [design-library.md](./design-library.md#contract-definitions). Невидимая, удалённая и неизвестная запись отвечают одинаково — `null`.
- `createLibraryDouble` в `packages/agents/src/testing.ts` — записи в памяти для пакетных тестов.

**Операции `agents`**

- **`resolveStart({ ownerId, source, callerModel })`** — процедура KD-2. `source` — агент по умолчанию по ключу (`builtin`), запись по id с ожидаемым видом (`record`), ответвление (`fork`) или перезапуск сабагента и ответвления (`restart`). **`resolveNamedStart`** — старт по имени из вызова с чипом сообщения. Returns `RunStart` — версия, имя запуска, член команды и модель — или отказ с причиной и id модели: `record_unavailable`, `model_not_configured`, `model_not_connected`, `model_not_allowed`, `provider_missing`, `provider_disabled`, `provider_key_missing`. Ничего не пишет; выключенный владелец — `OwnerDisabledError`.
- **`StartOperations.start(request)`** — корень беседы с записи `chat`; `record` — чип первого сообщения. **`StartOperations.restart({ agentId, ownerId })`** — новый агент под тем же родителем по KD-2 и с прежним заданием. Отказ обеих — `START_REFUSED`.
- **`createAgent`**, **`startChild`** — запись запуска (KD-3).

**Инструмент модели `start_agent`** — аргументы и отказы: [data-model design-agents.md, «Инструменты модели»](../data-model/design-agents.md#contract-definitions).

**Маршруты** (сотрудник из сеанса; остальные — как в [design-chat.md](../agent-platform/design-chat.md#contract-definitions))

- **`POST /api/threads/:threadId/messages`** — тело `text` и необязательный `recordId` чипа; запись, которую чат сотрудника запустить не может, — 404 `RECORD_NOT_FOUND`. Если первое сообщение не может стартовать корень беседы, ответ — 409 `START_REFUSED` с `reason` и `model`.
- **`POST /api/agents/:agentId/restart`** — 409 `START_REFUSED` с `reason` и `model`.

**Данные для `web`** (`packages/contracts`)

- **`RunOrigin`** — форму описывает [data-model design-agents.md](../data-model/design-agents.md#contract-definitions). Живые данные записи — активную версию, держателей, доступность — веб берёт из `GET /api/library` по `recordId`; записи там нет — она смотрящему недоступна.
- **`AgentView`** (и `AgentNode`): `name` — имя запуска; `origin` (`null` у корня беседы); `firstRun` — у владельца не было более ранней беседы с этой записью.
- **`Confirmation`**: `origin` агента, который просит (`null` у корня).
- **`HistoryEntry`**: у `user_message` и `task` — `record` чипа (`{ id, kind, name }` или `null`); у `task` он бывает только у корня беседы. У `tool_result` — `refusalDetail` (`{ model }` или `null`): id модели при отказе по модели.

**Error handling**

- `START_REFUSED` — 409: `reason` — одна из причин `resolveStart`; `model` — id модели при отказе по модели или провайдеру, иначе `null`.
- `RECORD_NOT_FOUND` — 404 чипа, который чат сотрудника запустить не может.

**Runtime settings**

- `CHAT_LISTING_BUDGET` — константа `agents`, 12 000 знаков на строки списка чата; имена входят всегда.

### Data Model

- **`conversations`**: `agent_version_id`, `name`, `subagent`, `model`, `first_run` ([data-model design-agents.md](../data-model/design-agents.md#contract-definitions), «Беседа»). Корень беседы ссылается на версию агента `chat`, а вид API отдаёт ему `origin: null`.
- **Запись `tool_result`** в истории (`messages`): `refusalDetail` — id модели отказа по модели или пусто.

### Invariants

1. После старта определение запуска берётся только из его версии. Идущий запуск читает библиотеку в двух случаях: корень — список чата на каждом шаге модели (KD-4), и любой запуск — когда стартует ребёнка. Ни одно из этих чтений версию идущего запуска не меняет.
2. Каждый старт записи — корень, ребёнок, глубокий агент, перезапуск — проходит `resolveStart` или `resolveNamedStart` от имени запускающего; сабагент и ответвление берут версию вызывающего.
3. У задач одного дерева один владелец, и права проверяются для него, кто бы ни написал запись.
4. Инструменты `rootOnly` есть только у агента главного чата — корня беседы.

### Логирование

Через логгер `common` ([logging.md](../../code-system/patterns/logging.md)); промпт и содержимое записи в лог не идут.

- Старт и его отказ: владелец, родитель, агент, источник, id записи, версия, член команды, итог, модель отказа, длительность.
- Вызов `start_agent` в логе вызовов инструментов несёт только `agent` и `description` (`loggedArgs`); задание в лог не идёт.
- Список чата: владелец, агент, число видимых записей и записей с описанием, длина, длительность.

## Test Strategy

### Main Use Cases

- **UC-1: Новая база** — covers AC-12.3, DC-1, DC-2
  - Given: база после миграций
  - When: сотрудник пишет в чат и запускает глубокий ресерч
  - Then: агенты по умолчанию и `deep-research` есть с постоянными id; корень стартует с `chat`, глубокий агент — с `deep-research`
- **UC-2: Правка `general-purpose`** — covers AC-12.1
  - Given: администратор сохранил новый промпт `general-purpose`
  - When: сотрудник запускает его в новой беседе
  - Then: вызов модели ребёнка несёт новый промпт
- **UC-3: Агент по умолчанию не удаляется** — covers AC-12.2
  - Given: агенты по умолчанию
  - When: администратор удаляет любого из них
  - Then: удаление отклонено с причиной `builtin`
- **UC-4: Сотрудник без ролей** — covers AC-12.4
  - Given: у сотрудника только личное право на модель
  - When: он пишет в чат
  - Then: чат отвечает
- **UC-5: Беседа держит версию** — covers AC-13.1, AC-13.3, DC-3
  - Given: агент Ани работает у Бориса на версии 1; беседа Бориса открыта до правки главного чата
  - When: Аня сохраняет версию 2, администратор правит главный чат, Борис пишет в старую и новую беседы и жмёт «Запустить с нуля»
  - Then: работающий агент шагает с промптом версии 1; новый старт и перезапуск — на версии 2; старая беседа — на прежнем промпте чата, новая — на новом
- **UC-6: Глубокий агент на своей версии** — covers AC-13.4
  - Given: глубокий агент Ани с тремя сабагентами
  - When: Борис запускает его, а Аня посреди запуска правит промпт и сабагента
  - Then: запуск доходит до конца на прежней версии со всеми сабагентами; следующий запуск — на новой
- **UC-7: Список чата** — covers AC-15.3, AC-15.5, AC-15.7
  - Given: строки таблицы — свои и чужие записи, одноимённые, переключатель включён и выключен, список сверх бюджета с разным счётом бесед
  - When: строится список чата
  - Then: своя — первой и с пометкой, чужая — с автором; из одноимённых — только победитель; чужой без переключателя нет; сверх бюджета все имена на месте, описаний нет у реже запускаемых
- **UC-8: Запись коллеги в чате** — covers AC-15.1
  - Given: агент Ани в плагине, который Борис держит и включил
  - When: Борис пишет следующее сообщение; потом Аня выключает переключатель, и чат Бориса вызывает агента по имени
  - Then: на первом шаге агент в списке Бориса; после выключения его в списке нет, а вызов по имени его запускает
- **UC-9: Чип** — covers AC-15.6
  - Given: у Бориса свой «разбор оплат», и он видит одноимённого агента Ани
  - When: Борис отправляет сообщение с чипом агента Ани, и чат вызывает это имя
  - Then: вход модели корня несёт id записи Ани, история — чип, стартует агент Ани
- **UC-10: Подпись запуска** — covers AC-17.1
  - Given: у Ани и Бориса есть «разбор оплат»
  - When: Борис запускает агента Ани чипом
  - Then: история запущенного агента (`AgentPageView`) и дерево агентов беседы несут `origin` записи Ани с автором «Аня»

### Error and Edge Use Cases

- **UC-E1: Недоступная запись не перезапускается** — covers DC-4, NFR-03
  - Given: строки таблицы — агент удалён; Борис выключил плагин с агентом
  - When: Борис перезапускает прежний запуск этого агента
  - Then: 409 `START_REFUSED` с `record_unavailable`, нового агента нет
- **UC-E2: Модель без права** — covers AC-14.4, DC-4, DC-5
  - Given: модель агента Ани Ане больше не разрешена
  - When: Аня запускает агента из чата, затем перезапускает прежний запуск
  - Then: отказ `model_not_allowed` с id модели; перезапуск — 409 `START_REFUSED`; агентов нет
- **UC-E3: Запись не расширяет права** — covers AC-14.2, NFR-02
  - Given: в агенте Ани есть Jira, у Бориса права на Jira нет
  - When: Борис запускает агента
  - Then: Jira нет в наборе инструментов, вызовов Jira нет ни с одним аккаунтом

### Non-Functional Use Cases

- **UC-N1: Список из ста записей** — covers NFR-04
  - Given: сотруднику видны сто записей
  - When: он пишет в чат
  - Then: время до первого токена — в бюджете «Performance Requirements» `project-context`; замер — отдельный скрипт по запросу

## Security Considerations

- **Authentication & Authorization**: каждый старт спрашивает библиотеку от имени владельца дерева, и невидимая запись отвечает как несуществующая; автор записи на запуск не влияет. Подтверждение изменяющих действий решает инструмент, и ни одно поле записи его не выключает.
- **Input Validation**: аргументы инструментов проверяют их схемы, тела маршрутов — `ZodValidationPipe`. Описания чужих записей становятся текстом для модели: их длину ограничивает `library` (300 знаков), объём — `CHAT_LISTING_BUDGET`, а `descriptionLine` не даёт описанию добавить в список свою строку.
- **Sensitive Data Handling**: в версии нет учётных данных — аккаунты MCP и права берутся у запускающего на каждом вызове. Промпт, содержимое записи и токены не попадают ни в лог, ни в ответы ошибок.

## Risks and Mitigation

- **Чтение списка на каждом шаге корня замедлит чат** — заметно при сотнях записей, вероятность низкая (PRD: десятки). Один `listVisible` и один счёт по индексу на шаг; замер UC-N1.
- **Модель выбирает не ту запись** — влияние среднее. В список идёт только победитель имени с пометкой, чья запись; чип запускает ровно ту запись.
- **Описание записи плагина перехватывает выбор чата** — строка списка показывает автора, а объём списка ограничен.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0–1.6 | 2026-11-17 – 2026-11-21 | Первая версия и сверки с кодом |
| 1.7 | 2026-11-22 | Сверка с кодом: только агенты и глубокие агенты; глубокий агент и инструменты записей — по ссылке на `deep-agents` |
| 1.8 | 2026-11-30 | Решение владельца о списке задач |
| 1.9 | 2026-11-30 | По коду: `rootOnly` получает только агент главного чата |
| 1.10 | 2026-12-06 | Чистка от устаревших описаний |
| 1.11 | 2026-12-06 | По коду: беседа на версии вместо снимка, старт по имени, `createAgent` и `startChild`, агенты по умолчанию из миграции; пути старта и порт — ссылками на data-model |
| 1.12 | 2026-12-13 | По chat-aui-model: автора записи показывают страница агента и дерево агентов (Flow 1, UC-10) |
| 1.13 | 2026-12-24 | Списки агентов и глубоких агентов — разделы начала запроса `start:agents` и `start:deep` (KD-4) |
| 1.14 | 2026-12-26 | По коду: своей страницы у запущенного агента нет — его историю читает вкладка правой панели |
