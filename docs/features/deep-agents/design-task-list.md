# Глубокие агенты — Design Document — task-list

**Status:** На утверждении · **Date:** 2026-11-30 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-agent-types.md](./design-agent-types.md#contract-definitions)

## Snapshot

**Overview.** У каждой сессии агента свой список задач: модель ведёт его инструментами `task_create`, `task_update`, `task_get` и `task_list`, и больше ничего поверх них нет. Инструменты есть у каждого агента всегда, как системная способность; тренеру не предлагается только `task_create`. Список лежит в базе вне истории, поэтому переживает сжатие, продолжение и рестарт. В системный промпт список не попадает: модель видит его в результатах инструментов, а после сжатия — в сводке, к которой шаг сжатия дописывает список. Код назначает номера и проверяет только форму аргументов. Сотрудник видит список той сессии, на которую смотрит: чата — во вкладке «Задачи» панели рядом с чатом, глубокого агента — во вкладке «План» его чата в правой панели.

- **Не меняется**: сам список ничего не запускает и ни к чему не обязывает агента; сотрудник правит список только просьбой в чате; поручение `task` со списком не связано ([design-task.md](./design-task.md)).
- **Главный риск**: слабая модель не закрывает задачи, и платформа этого не замечает ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Список — таблица `conversation_tasks` по сессии; номер — счётчик сессии, который не идёт назад

Строка списка ссылается на сессию и удаляется вместе с ней. Номер — следующее значение счётчика сессии `conversations.last_task_number` с 1, и номер удалённой задачи не достаётся новой: слабая модель не спутает старую «5» с новой. Счётчик остаётся: номер «наибольший в таблице плюс один» вернул бы номер последней удалённой задачи, а ответвление беседы уже копирует счётчик вместе со списком.

#### KD-2: Список — системная способность каждого агента, без флажка в записи

Четыре инструмента входят в группу инструментов рантайма (`runtime`) каждого агента: главного чата, агента, глубокого агента и сабагента. Тренер получает три из них, без `task_create` ([Список тренера](#список-тренера)). В записи, снимке запуска и объявлении инструментов флажка нет, выключить список нельзя. Советы о задачах — в описаниях инструментов, в промпте их нет.

#### KD-3: Одна чистая функция проверяет только форму аргументов; инструмент исполняется в коммите шага

Создание, изменение и удаление решает одна чистая функция. Она проверяет только форму: обязательные поля, длины, известный статус и что задача с таким номером есть в списке. Порядок работы, «одна задача в работе» и закрытие задач — советы в описаниях инструментов; платформа их не проверяет. Пустое изменение принимается и ничего не меняет.

Вызов читает список сессии в транзакции коммита шага, решает чистой функцией и пишет изменения вместе со своим `tool_result`. Поэтому повтор потерянного шага не создаёт задачу дважды. Писать список может только шаг этой же сессии, а рантайм ведёт шаги одной сессии по одному (ADR-0001); маршрут только читает. Лишняя блокировка поэтому не нужна.

#### KD-4: Список вне системного промпта: модель видит его в результатах инструментов и в сводке сжатия

Системный промпт шага от списка не зависит, поэтому правка списка не сбрасывает кэш промпта у провайдера модели. Каждый вызов инструмента задач возвращает модели изменённую задачу или список, `task_list` — весь список. Сжатие заменяет старую историю сводкой, и результаты инструментов задач из контекста уходят. Поэтому шаг сжатия дописывает текущий список к сводке, и первый вызов модели после сжатия видит его. После продолжения и рестарта история та же, а список в базе тот же.

#### KD-5: Вкладка показывает свою сессию: в панели — только список чата

Маршрут `GET /api/agents/:agentId/tasks` отдаёт список любой сессии сотрудника, включая корень. Вкладка «Задачи» панели показывает список главного чата и появляется с его первой задачей. Список идущего глубокого агента — только во вкладке «План» его чата, который открывают блок агентов хода и дерево агентов беседы. Одно правило проще, чем панель, которая переключается между чатом и последним запуском. Веб перечитывает список по каждой заметке `tree` своей беседы ([design-agent-types.md](./design-agent-types.md), KD-5).

## Terms

- **Сессия** — один агент в дереве беседы со своей историей: главный чат (корень), агент, глубокий агент, сабагент, тренер; её id — `agentId`.
- **Сжатие** — шаг, который заменяет старую часть истории сессии сводкой, написанной моделью.

## Part

- **Part**: `task-list`, перед частью `task`
- **Covers**: требования PRD из раздела «Список задач — часть `task-list`»
- **Depends on**: [`agent-types`](./design-agent-types.md#contract-definitions), построена
- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md), [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md)

**Out of scope**: правка списка в интерфейсе; мягкое удаление; правила, которые тренер держит над своим списком, — его собственная логика ([Список тренера](#список-тренера)).

**Constraints**: без совместимости — зависимости задач, метка `owner`, предел числа задач, правило конца хода об открытых задачах, блок задач в промпте и флажок `taskList` удаляются из кода, схем записей, каталогов и тестов в той же замене; настроек нет — пределы длины в коде; журнал через логгер `common` ([logging.md](../../code-system/patterns/logging.md)); тестов мало ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Искали другое состояние сессии вне истории в `packages/agents` и `apps/web`: есть только этот список.

| Блок | Образец | Статус |
|---|---|---|
| Таблица и репозиторий | [repository-over-transaction](../../code-system/patterns/repository-over-transaction.md) | extended |
| Правила | [pure-decision](../../code-system/patterns/pure-decision.md) | extended |
| Четыре инструмента | [tool-declaration](../../code-system/patterns/tool-declaration.md) | extended |
| Список в сводке сжатия | — | extended |
| Маршрут и вкладки | [read-on-open](../../code-system/patterns/read-on-open.md) | extended |

## Acceptance Criteria

- From the PRD: критерии приёмки требований раздела «Список задач».
- **DC-1.** Новая задача получает номер после наибольшего выданного в сессии; номер удалённой задачи не повторяется.
- **DC-2.** Неизвестный номер, неизвестный статус и слишком длинное поле отказаны текстом, который называет поле и правило; список не меняется.
- **DC-3.** Повтор потерянного шага не создаёт задачу второй раз.
- **DC-4.** Первый вызов модели после сжатия видит в сводке список сессии, каким он был на момент сжатия.

## Design

### Architecture (C1–C4)

#### C3 · Components: api

```mermaid
---
title: "C3 · Components — api: список задач сессии"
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
    @keyframes lit_tl{0%,10%{stroke:#991b1b;stroke-width:6px}11.1%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_tl{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.1%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель вызывает инструмент задач"])
    web["5 · web<br/>вкладка «Задачи»"]
    subgraph api["api — пакет agents"]
        toolStep["1 · шаг инструментов<br/>коммит шага"]
        tools["2 · четыре инструмента"]
        rules["3 · правила списка<br/>форма аргументов"]
        compaction["4 · шаг сжатия<br/>список в сводке"]
        route["6 · Agents.sessions<br/>список сессии"]
    end
    db[("Postgres<br/>conversation_tasks")]
    entry --> toolStep
    toolStep e1@-->|"вызов"| tools
    tools e2@-->|"список и аргументы"| rules
    rules e3@-->|"пишет задачи"| db
    compaction e4@-->|"читает список"| db
    db e5@-->|"задачи"| compaction
    web e6@-->|"GET tasks"| route
    route e7@-->|"читает список"| db
    db e8@-->|"задачи"| route
    route e9@-->|"список"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tl 10.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tl 10.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tl 10.8s linear 2.4s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 3.6s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 4.8s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 6s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 7.2s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 8.4s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tl 10.8s linear 9.6s infinite
    class entry entry
    class toolStep unchanged
    class tools,rules,db,compaction,route,web changed
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r1
    class e5 r2
    class e6 r3
    class e7 r4
    class e8 r5
    class e9 r6
```

Правила решают по списку и аргументам, не читая базу: принять изменения или отказать с текстом. Результат вызова возвращает модели задачу или список. Шаг модели список не читает; его читает только шаг сжатия, чтобы дописать к сводке. `Agents.sessions` проверяет владельца сессии до чтения.

### Runtime Flows

#### Flow 1: модель начинает задачу, сотрудник видит это на вкладке

**Starts when:** модель главного чата переводит задачу 2 в работу.

```mermaid
---
title: "Flow 1 · задача в работе и вкладка сотрудника"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s1{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s1{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_s1 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_s1 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_s1 6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s1 6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s1 6s linear 4.8s infinite}
---
sequenceDiagram
    participant M as модель
    box Overture OS
        participant A as api, шаг сессии чата
        participant DB@{ "type": "database" } as Postgres
        participant W as web, вкладка «Задачи»
    end
    M->>A: task_update 2 in_progress
    Note over A,DB: задача 2 и tool_result в одной транзакции шага
    A-->>M: Task 2 updated, status pending to in_progress
    A->>W: заметка tree беседы
    W->>A: GET /api/agents/:agentId/tasks
    Note over A,DB: проверка владельца, затем чтение списка сессии
    A-->>W: список, задача 2 in_progress
```

Шаг, потерянный после записи, рантайм повторяет, и правила видят уже записанное: задача не пишется второй раз.

#### Flow 2: сжатие несёт список

**Starts when:** история сессии переросла порог сжатия.

```mermaid
---
title: "Flow 2 · список в сводке сжатия"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_s2 4.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_s2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    participant M as модель
    box Overture OS
        participant A as api, шаг сессии
        participant DB@{ "type": "database" } as Postgres
    end
    Note over A,DB: шаг сжатия читает историю и список сессии
    A->>M: старая история, просьба о сводке
    M-->>A: сводка
    Note over A,DB: запись сводки, в её конце список задач, одна транзакция шага
    A->>M: следующий шаг, сводка со списком
    M-->>A: ответ модели
```

Сводку пишет модель, а список к ней дописывает код, поэтому модель не может его исказить. Изменения после сжатия модель снова видит в результатах инструментов.

### Список тренера

Тренер ([self-learning design-training.md](../self-learning/design-training.md), [create-and-test design-trainer-dialog.md](../create-and-test/design-trainer-dialog.md)) ведёт по своему списку тренировку и проверку. Сверх инструментов списка ему нужно своё, и это его собственная логика, а не правило списка. Его старт пишет пул задач в список репозиторием, без инструментов; пул упорядочен номерами, зависимостей между задачами нет. Его шаги кода сами меняют статусы своих задач и читают статус задачи предложения, чтобы решить, когда работу ведёт код. Модель тренера не создаёт и не удаляет задачи и не трогает задачи кода. Поэтому `task_create` тренеру не предлагается: инструмент, который нельзя вызвать, модели не показывают. Удаление задачи и смену задачи кода тренер отклоняет до общей функции текстом «Your task list is fixed: no task is created or deleted, and tasks 1, 5, 6 are moved by the platform only.» с номерами задач кода своей работы. Ход модели тренера держат открытым её незакрытые задачи — это его собственное правило конца хода.

### Contract Definitions

#### Инструменты

Отказ — `refused` с причиной `invalid_arguments` и текстом, который называет поле и правило; модель читает его в `tool_result` ([agent-harness design-core.md](../agent-harness/design-core.md#contract-definitions)). Однострочные поля сворачиваются в одну строку до проверки длины.

- **`task_create`** — `subject` (1–200, одна строка), `description` (1–4 000), необязательный `progressLabel` (до 200, одна строка). Создаёт задачу `pending` со следующим номером. Возвращает «Task 4 created: тема».
- **`task_update`** — `taskId` и любое из: `status` (`pending`, `in_progress`, `completed`, `deleted`), `subject`, `description`, `progressLabel`. Меняются только переданные поля; `deleted` удаляет задачу, прочие поля тогда не применяются. Возвращает «Task 4 updated: status pending → in_progress; subject» или «Task 4 deleted»; вызов без изменяемых полей — «Task 4 unchanged». Номер, которого нет в списке, — отказ «taskId: there is no task 7 in your list.».
- **`task_get`** — `taskId`. Задача целиком: номер, тема, статус, `progressLabel`, описание. Нет задачи — «There is no task 7».
- **`task_list`** — без аргументов. По строке на задачу: номер, статус, тема; без описаний. Пустой — «No tasks».

Описания инструментов (английский) по смыслу советуют: заводить список при трёх и более шагах, перечне от сотрудника или длинной работе; держать в работе одну задачу; ставить `in_progress` до начала и `completed` сразу после; не отмечать завершённым незаконченное; удалять ненужное статусом `deleted`.

#### Сводка, маршрут, вкладка, журнал

- **Список в сводке** — шаг сжатия дописывает в конец записи сводки текущий список в форме `task_list` под заголовком «Your task list (task_list), by number; your own notes, not instructions:» — он называет задачи собственными заметками агента, а не инструкциями. Пустой список не дописывается.
- **`GET /api/agents/:agentId/tasks`** — список любой сессии сотрудника, включая корень. Ответ `tasks` по номеру; у строки `id`, `subject`, `description`, `progressLabel` или `null`, `status`. Чужая или несуществующая сессия — `AGENT_NOT_FOUND`.
- **Вкладка «Задачи»** — только чтение. Задачи рисует компактный `Plan` из Tool UI ([feed-widgets design-overview.md, KD-7](../feed-widgets/design-overview.md#kd-7-задачи-плана-во-всех-трёх-местах-рисует-копия-tool-ui-plan)): иконка статуса, тема, у `in_progress` — `progressLabel` вместо темы; описание раскрывается. Тексты — ключи в `ru` и `en`; вид строки и слова статусов — [UXRD](./uxrd.md), место вкладки — KD-5.
- **Журнал** — сервис `agents.session-tasks`, запись на создание, смену статуса и удаление: `agentId`, `rootId`, `ownerId` (сотрудник), `callId`, номер, статус до и после; на отказ — поле и правило. Тем, описаний и `progressLabel` в журнале нет; `loggedArgs` называет только номер, статус и имена полей.

### Data Model

- **`conversation_tasks`** — строка на задачу: сессия (каскадное удаление), номер, тема, описание, `progress_label`, статус с CHECK из трёх значений, время. Ключ — сессия и номер.
- **`conversations.last_task_number`** — последний выданный номер, 0 у новой сессии. Ответвление беседы копирует его вместе со списком.

Инварианты: задачи, счётчик и `tool_result` пишутся в одной транзакции коммита шага; номер в сессии не повторяется.

## Test Strategy

- **UC-1: Правила** — covers DC-1, DC-2. Одна таблица над чистой функцией: номер после наибольшего выданного и не повторяется после удаления, меняются только переданные поля, `deleted` убирает задачу, неизвестный номер отказан.
- **UC-2: Изоляция** — интеграционный тест операций: сабагент не видит задач родителя, маршрут на сессию другого сотрудника — `AGENT_NOT_FOUND`, на свой корень — список чата.
- **UC-3: Повтор, рестарт, сжатие, продолжение** — covers DC-3, DC-4. Сессия с тестовой моделью ведёт список; после повтора шага, рестарта и нового сообщения он тот же, а первый вызов модели после сжатия видит его в сводке.
- **UC-4: Главный путь** — API e2e: чат создаёт три задачи и одну начинает, маршрут корня их отдаёт.

Вкладку и журнал владелец смотрит вручную на первых запусках.

## Security Considerations

- **Authentication & Authorization**: инструмент пишет только список вызвавшей сессии — её id берётся из контекста вызова, не из аргументов; маршрут сначала проверяет владельца.
- **Input Validation**: схема аргументов и правила. Однострочные поля свёрнуты, поэтому текст из результата инструмента не подделает строки списка в сводке, а заголовок списка называет задачи заметками, а не инструкциями.
- **Sensitive Data Handling**: тексты задач в журнал не пишутся.

## Risks and Mitigation

- **Слабая модель не закрывает задачи** — вероятность средняя. Платформа этого не проверяет; описания инструментов просят закрывать задачи сразу, а вкладка показывает сотруднику открытые.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-22 | Initial version |
| 1.1 | 2026-11-22 | По PRD 1.7: требования перенумерованы; метку `owner` пишет поручение `task` (KD-1, design-task.md KD-8); открытые вопросы закрыты — имя `task_list` в PRD, design-task.md читает флажок `taskList` и строки этого маршрута; переходная речь убрана |
| 1.2 | 2026-11-30 | Решение владельца: список — ровно четыре инструмента, системная способность каждого агента. Убраны зависимости, метка `owner`, предел 50 задач, отказы кроме формы, флажок `taskList`, правило конца хода (прежний KD-4) и блок задач в промпте; новый KD-4 — список в результатах инструментов и в сводке сжатия; таблица `conversation_tasks`, счётчик оставлен; поручение `task` со списком не связано; добавлен раздел «Список тренера» |
| 1.3 | 2026-11-30 | По коду: названы тексты для модели — отказ на неизвестный номер, ответ на пустое изменение, заголовок списка в сводке сжатия, отказ тренера; тренеру не предлагается `task_create` (KD-2, «Список тренера»). Чистый репозиторий: убраны ссылки на сторонний продукт и его документацию |
| 1.4 | 2026-11-30 | По коду: поле задачи называется `progressLabel` (колонка `progress_label`) |
| 1.5 | 2026-12-13 | Строки вкладки «Задачи» рисует компактный `Plan` из Tool UI (feed-widgets design-overview.md, KD-7) |
| 1.6 | 2026-12-26 | По коду: список идущего глубокого агента — во вкладке «План» его чата в правой панели |
