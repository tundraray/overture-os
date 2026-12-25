# Задачи трекера словами в чате Design Document — core

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** нет

## Snapshot

**Overview.** Сотрудник ведёт свои задачи только на экране «Задачи», а главный чат о них не знает. Эта часть даёт главному чату два инструмента: `list_tasks` читает задачи сотрудника, `manage_task` сразу создаёт задачу, меняет её или оставляет на ней комментарий. Оба — тонкие переходники к тем же методам сервиса трекера, которые зовут маршруты экрана, поэтому правила задач и права остаются в одном месте. После успешного `manage_task` лента беседы показывает короткую карточку задачи, а её кнопка «Открыть» открывает в боковой панели вкладку с тем же видом задачи, что на экране. Всё устроено так же, как расписания в чате: инструменты регистрирует модуль области, карточку строит лента из первой строки итога вызова.

- **Не меняется**: правила задач, маршруты трекера, инструмент `tracker_report` и экран «Задачи» для сотрудника.
- **Главный риск**: модель относит просьбу не к той задаче или считает срок неверно, а создание и изменение делаются сразу ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Два внешних инструмента регистрирует `TrackerModule`, как `SchedulesModule` регистрирует инструменты расписаний

`list_tasks` и `manage_task` — встроенные инструменты `apps/api`, которые `TrackerModule` кладёт в реестр инструментов агентов (`ToolRegistry`) в `onModuleInit`, рядом с `tracker_report`. `list_tasks` несёт флажок `rootOnly`: реестр отдаёт такой инструмент только корню беседы, то есть главному чату любой беседы, в том числе беседы задачи (AC-06.3). `manage_task` этого флажка не несёт: его называет в своём списке инструментов `ChatAgent`, и только когда у входа нет отметки беседы задачи (`trackerTask`) — той же проверкой, по которой он называет `tracker_report` только с ней. Поэтому `manage_task` есть у главного чата любой беседы, кроме беседы задачи (AC-06.3). Сабагент и глубокий агент не получают ни один из двух инструментов (AC-06.1). Оба исполняются в режиме `in_commit`: строки задачи пишутся в той же транзакции, что итог вызова и коммит шага, поэтому шаг, повторённый после рестарта, пишет задачу или комментарий один раз (NFR-02). `manage_task` несёт флажок `attendedOnly`: в ходе расписания он остаётся в списке инструментов, а шаг отказывает вызову с причиной `unattended` (AC-06.2). `list_tasks` несёт `readOnly` и остаётся у модели и в режиме плана. Своей схемы прав и своего обхода дерева задач нет: всё это уже делают флажки, которые расписания проверили в работе. Писать в таблицы мимо `TrackerService` нельзя: правило «подзадача только одного уровня» и проверка владельца разошлись бы между экраном и чатом (PRD, Constraints).

#### KD-2: `manage_task` — один объект аргументов с полем `action` и плоскими необязательными полями; метки меняются добавлением и снятием

Форма повторяет аргументы `manage_schedule`: `action` выбирает действие, а схема аргументов проверяет, какие поля нужны и какие запрещены у каждого действия, и называет поле в сообщении об ошибке. Каждое поле берёт ту же схему, что тело маршрута трекера, поэтому пределы длины, шесть статусов, пять приоритетов и нормализация меток совпадают с экраном. Создание принимает только название, описание и родительскую задачу, как маршрут создания; приоритет, срок и метки новой задаче ставит следующий вызов `change` с id из итога (PRD, Undetermined Items; AC-02.4). Метки приходят полями `addLabels` и `removeLabels`, а не полным списком: модель класса Haiku, которой сказали «добавь метку срочно», передала бы одну новую метку и стёрла бы остальные (AC-03.3). Инструмент читает сохранённые метки задачи, снимает и добавляет названные и отдаёт сервису полный список, как его принимает маршрут.

#### KD-3: Отказ сервиса становится отказом `invalid_arguments` с текстом, который называет поле

Инструмент ловит только ответы `TrackerService` с кодом трекера и переводит их в отказ по таблице из [Contract Definitions](#отказы-manage_task); любая другая ошибка летит дальше и закрывает вызов ошибкой, как у инструментов расписаний. Новой причины отказа нет: модель исправляет аргумент по тексту, а лента показывает строку вызова с отказом (AC-07.5). На несуществующий, чужой и не похожий на UUID id сервис отвечает одним кодом `TRACKER_TASK_NOT_FOUND`, и инструмент даёт на него один текст, поэтому модель не узнаёт о задачах другого сотрудника (AC-05.1). Передачу комментария агенту и код `TRACKER_NO_CONVERSATION` разбирает [design-extras.md](./design-extras.md) (KD-3): инструмент передаёт комментарий, только когда живая беседа есть, поэтому код приходит, лишь если беседу удалили между чтением задачи и отправкой, и тогда вызов закрывается ошибкой.

#### KD-4: Карточка задачи — запись реестра `manage_task` по первой строке итога; первую строку пишет и читает одна пара функций в `contracts`

Итог успешного `manage_task` начинается строкой `Task <id>: <title>`. Её пишет и разбирает пара чистых функций в `packages/contracts`, как строку документа блокнота (`documentLine`, `parseDocumentLine`), поэтому формат живёт в одном месте для `apps/api` и `apps/web`. Вид вызову даёт запись реестра видов `FEED_WIDGETS` с ключом `manage_task` и классом `card`, как запись `manage_schedule` ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-1): она берёт из строки id и название, из аргументов вызова — действие, и рисует карточку задачи вместо строки вызова. Статус в карточке не берётся из итога: карточка читает задачу по id при показе, поэтому показывает нынешние название и статус (AC-07.3), а на 404 говорит, что задачи больше нет (AC-07.4). Отдельное поле в записи итога для веба не понадобилось: модель всё равно читает итог текстом, и лента уже строит две карточки по первой строке.

#### KD-5: Вкладка `task` показывает тело экрана задачи; экран делится на рамку страницы и общее тело

Вид задачи на экране — это `TaskScreen` внутри рамки страницы: заголовок `PageHeader` уходит в шапку оболочки и меняет заголовок окна, фокус после открытия встаёт на заголовок, удаление уводит на родителя или в список, а 404 рисует `ThreadNotice`. Положить `TaskScreen` во вкладку как есть нельзя: вкладка заняла бы шапку беседы, увела бы фокус из чата, а удаление увело бы сотрудника из беседы. Поэтому экран делится на рамку страницы и общее тело задачи: свойства, описание, подзадачи, беседы задачи, лента, диалоги поручения и удаления, перечитывание по беседам задачи и озвучка комментария агента. Рамка страницы оставляет экран таким, какой он есть. Рамка вкладки ставит строку названия внутрь вкладки, со статусом, «Поручить», меню действий и ссылкой на страницу задачи, как вкладка расписания, ничего не фокусирует, после удаления закрывает вкладку, а 404 показывает общим `TabState`. Раскладка задачи выбирает колонки по ширине ближайшего контейнера запросов ширины (`@container`), а не окна, и ниже 768 px складывает их в одну колонку. На странице такой контейнер даёт `PageContainer`; рамка вкладки делает контейнером своё тело, поэтому в узкой панели задача встаёт в одну колонку без новой вёрстки.

## Terms

Термины «задача», «главный чат», «инструмент», «беседа задачи», «ход расписания», «карточка задачи» и «вкладка задачи» — как в [PRD](./prd.md#terms).

- **Внешний инструмент** — инструмент, который регистрирует `apps/api`, а реестр инструментов агентов выдаёт агенту по его объявлению и правам ([tool-declaration.md](../../code-system/patterns/tool-declaration.md)).
- **`rootOnly`** — флажок инструмента: его получает только корень беседы, то есть главный чат.
- **`attendedOnly`** — флажок инструмента: его вызывает только ход, который начал сотрудник; в ходе расписания он остаётся в списке инструментов, а вызов отклоняется с причиной `unattended`.
- **`in_commit`** — режим инструмента: его записи в базу ложатся в ту же транзакцию, что итог вызова и конец шага агента.
- **Итог вызова** — текст, который инструмент возвращает модели; лента показывает его в строке вызова.
- **Первая строка итога** — строка `Task <id>: <title>`, с которой начинается итог успешного `manage_task` (KD-4).
- **Тело задачи** — общий для экрана и вкладки вид задачи без рамки страницы (KD-5).

## Part

- **Prerequisite ADRs**: [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база и модули NestJS), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов, объект агента живёт один шаг), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (текст интерфейса через `next-intl`).

**Out of scope**

- `TrackerService`, его коды ошибок и маршруты трекера остаются как есть: инструменты зовут существующие методы `list`, `get`, `create`, `update` и `comment`.
- `tracker_report`, его описание и его объявление только в беседе задачи остаются как есть ([task-tracker](../task-tracker/prd.md) FR-07).
- Удаление и поручение словами, их карточку подтверждения и передачу комментария агенту описывает часть `extras` ([design-extras.md](./design-extras.md)).
- Экран «Задачи» и страница задачи для сотрудника не меняются: деление на рамку и тело не меняет их вид и поведение.
- Ссылки внутри тела задачи — на подзадачу, родителя и беседу задачи — ведут на свои страницы и во вкладке тоже, как на экране; сотрудник уходит из беседы только по такой ссылке.
- Карточка читает задачу при показе и не следит за ней, пока стоит в ленте, как карточка расписания; новые данные она показывает при следующем показе ленты.
- Новой таблицы, статуса, автора записи и причины отказа нет.

**Constraints**

- Оба инструмента — тонкие переходники к методам сервиса трекера, которые вызывает экран (PRD, Constraints): KD-1, KD-3.
- Создание, изменение и комментарий — действия одного `manage_task`, чтение — отдельный `list_tasks` (PRD, Constraints): KD-1, KD-2.
- Описание `manage_task` отличает «Задачи» Overture OS от инструментов MCP-сервера с именем tracker (PRD, Constraints): требования к описаниям — в [Contract Definitions](#описания-для-модели).
- Карточка задачи — ещё один вид короткой карточки ленты, а вкладка задачи — ещё один вид вкладки панели (PRD, Constraints; [feed-widget.md](../../code-system/patterns/feed-widget.md)): KD-4, KD-5.
- Запись словами подписана сотрудником, как запись с экрана (PRD, Constraints): инструмент зовёт те же методы сервиса, которые пишут автора `user`.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Инструменты трекера чата `list_tasks`, `manage_task` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | Повторяют инструменты расписаний чата; `tracker_report` не подошёл: он пишет только на задачу своей беседы и подписывает запись агентом (PRD, Constraints) |
| `TrackerModule` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | регистрирует два инструмента в `onModuleInit` (KD-1) |
| `TrackerService` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | reused | его транзакция входит в транзакцию коммита шага |
| Первая строка итога `manage_task` | — | new | пара чистых функций в `contracts`, как строка документа блокнота; строку документа не взять: у неё другой предмет и числовой id (KD-4) |
| Карточка задачи, запись `manage_task` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | вид вызова класса `card` на общей `CompactCard`, по образцу записи `manage_schedule` |
| Вкладка `task` | [feed-widget.md](../../code-system/patterns/feed-widget.md), [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | запись `PANEL_TABS`, параметры — id задачи и имя с карточки |
| `TabState` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | текст «больше нет» получает вид `task` |
| `TaskScreen` | [page-container.md](../../code-system/patterns/page-container.md) | extended | делится на рамку страницы и тело задачи, общее с вкладкой (KD-5) |
| Названия инструментов в ленте | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | `list_tasks` и `manage_task` получают название и подписи аргументов в `tools.json` обоих языков |

## Acceptance Criteria

### FR-01: Посмотреть свои задачи словами

- From the PRD: AC-01.1, AC-01.2, AC-01.3
- Когда главный чат вызывает `list_tasks` без статуса, итог содержит те же задачи, что ответ `GET /api/tracker/tasks` без фильтра, в том же порядке; со статусом `all` — задачи всех статусов.

### FR-02: Создать задачу словами

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4
- Когда чат создаёт задачу со сроком и приоритетом, он делает два вызова `manage_task`, `create` и `change`, и лента показывает две карточки этой задачи (AC-02.4).

### FR-03: Изменить задачу словами

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4
- Когда `change` называет только `addLabels`, у задачи остаются все прежние метки и добавляются названные; метка, которая уже есть, не повторяется (AC-03.3).

### FR-04: Комментарий словами

- From the PRD: AC-04.1

### FR-05: Только свои задачи

- From the PRD: AC-05.1, AC-05.2
- Когда `parentId` при создании — id чужой задачи, чат получает тот же отказ, что на несуществующую родительскую задачу, и задача не создана.

### FR-06: Где у чата есть инструменты задач

- From the PRD: AC-06.1, AC-06.2, AC-06.3

### FR-07: Карточка задачи в ленте

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4, AC-07.5
- Когда «Открыть» открывает вкладку задачи, шапка беседы, заголовок окна и фокус остаются прежними, а удаление задачи во вкладке закрывает вкладку и оставляет сотрудника в беседе (KD-5).

## Design

### Architecture (C1–C4)

Изменение не трогает ни людей, ни внешние системы, ни связи между контейнерами: веб зовёт API трекера, а API пишет в Postgres. Поэтому схемы начинаются с уровня C3, по одной на каждый контейнер, внутри которого меняются компоненты.

#### C3 · Components: api

```mermaid
---
title: "C3 · Components — api: вызов manage_task"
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
    @keyframes lit_tcapi{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель главного чата<br/>вызывает manage_task"])
    subgraph api["api"]
        mod["TrackerModule<br/>регистрирует инструменты"]
        reg["ToolRegistry<br/>внешние инструменты"]
        step["1 · шаг инструментов<br/>проверяет вызов"]
        tools["2 · инструменты трекера чата<br/>list_tasks, manage_task"]
        ctl["TrackerController<br/>маршруты экрана"]
        svc["3 · TrackerService<br/>правила задач"]
        repo["4 · TrackerTasksRepository"]
    end
    db[("Postgres<br/>задачи и лента")]
    entry --> step
    mod -->|"регистрирует"| reg
    reg -->|"список хода"| step
    step e1@-->|"вызов"| tools
    tools e2@-->|"create, update, comment"| svc
    ctl -->|"те же методы"| svc
    svc e3@-->|"строки"| repo
    repo e4@-->|"запись в коммите шага"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcapi 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcapi 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcapi 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcapi 4.8s linear 3.6s infinite
    class entry entry
    class mod changed
    class tools new
    class reg,step,ctl,svc,repo,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
```

Шаг инструментов (пакет `agents`) исполняет вызов, только если инструмент есть в списке хода, и до вызова проверяет аргументы схемой инструмента. Поэтому сабагент получает отказ `tool_not_in_definition`, ход расписания — `unattended`, а аргументы не по схеме — `invalid_arguments`, и все три не доходят до инструментов трекера. Инструменты трекера чата берут владельца только из вызывающего (`caller.ownerId`) и передают его в каждый метод `TrackerService`, который сам проверяет, что задача его. `list_tasks` идёт тем же путём, но зовёт `list` и ничего не пишет.

#### C3 · Components: web

```mermaid
---
title: "C3 · Components — web: карточка и вкладка задачи"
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
    @keyframes litr_tcweb{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ в истории беседы<br/>успешный manage_task"])
    subgraph web["web"]
        tofeed["1 · settledFeed<br/>вызов manage_task"]
        widgets["2 · FEED_WIDGETS<br/>запись manage_task"]
        card["3 · карточка задачи<br/>CompactCard"]
        panel["4 · стор панели<br/>вкладка task"]
        tab["5 · вкладка задачи<br/>рамка и TabState"]
        client["6 · trackerApi"]
        body["тело задачи<br/>общее с экраном"]
        screen["TaskScreen<br/>рамка страницы"]
    end
    api["api<br/>маршруты трекера"]
    entry --> tofeed
    tofeed e1@-->|"часть вызова"| widgets
    widgets e2@-->|"компактный вид"| card
    card e3@-->|"Открыть"| panel
    panel e4@-->|"тело вкладки"| tab
    tab e5@-->|"читает задачу"| client
    client e6@-->|"GET задачи"| api
    card -->|"читает при показе"| client
    tab -->|"задача"| body
    body ~~~ screen
    screen -->|"задача"| body
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tcweb 7.2s linear 6s infinite
    class entry entry
    class widgets,panel,body,screen changed
    class tofeed unchanged
    class card,tab new
    class client,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

Запись `manage_task` рисует карточку для вызова с итогом `success`, чья первая строка разбирается (KD-4), и тогда строки этого вызова нет. Вызов с отказом запись отдаёт общей строке вызова, а у `list_tasks` записи нет, поэтому оба остаются строками вызова (AC-01.3, AC-07.5). Каждый успешный вызов даёт свою карточку, поэтому два вызова по одной задаче дают две карточки. Вкладка задачи, кроме бесед задачи, перечитывает задачу и по новым записям своей беседы. Так статус во вкладке меняется, когда чат изменил открытую задачу словами.

### Runtime Flows

#### Flow 1: Изменение задачи словами

**Starts when:** сотрудник просит в беседе изменить задачу, для AC-03.1, AC-05.1, AC-07.1, AC-07.5

```mermaid
---
title: "Flow 1 · manage_task change"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf1{0%,6.92%{stroke:#991b1b;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf1 15.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tcf1 15.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcf1 15.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tcf1 15.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcf1 15.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcf1 15.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcf1 15.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcf1 15.6s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcf1 15.6s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_tcf1 15.6s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_tcf1 15.6s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_tcf1 15.6s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_tcf1 15.6s linear 14.4s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
        participant Web as web
        participant Chat as главный чат
        participant Tools as manage_task
        participant Svc as TrackerService
    end
    participant DB@{ "type": "database" } as Postgres
    Emp->>Web: «поставь задаче про алерты готово»
    Web->>Chat: сообщение сотрудника
    Chat->>Tools: change, taskId, status done
    Tools->>Svc: update задачи владельца
    alt задача сотрудника
        Svc->>DB: статус и запись ленты от сотрудника
        Note over Svc,DB: в коммите шага вместе с итогом вызова
        Svc-->>Tools: задача
        Tools-->>Chat: Task id и название, Changed
        Chat-->>Web: итог вызова и ответ
        Web-->>Emp: ответ и карточка задачи
    else чужая или нет задачи
        Svc-->>Tools: TRACKER_TASK_NOT_FOUND
        Tools-->>Chat: отказ invalid_arguments
        Chat-->>Web: отказ и ответ
        Web-->>Emp: строка вызова с отказом, без карточки
    end
```

Смена статуса пишет запись ленты задачи с автором `user` только тогда, когда статус действительно меняется; так же сервис ведёт себя для экрана. Если сервер упал до коммита шага, в базе нет ни задачи, ни итога вызова, и шаг после рестарта повторяет вызов. Если коммит прошёл, итог вызова уже записан, и вызов не повторяется (NFR-02).

#### Flow 2: Открыть задачу из карточки

**Starts when:** сотрудник нажимает «Открыть» на карточке задачи, для AC-07.2, AC-07.4

```mermaid
---
title: "Flow 2 · вкладка задачи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_tcf2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_tcf2 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_tcf2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_tcf2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_tcf2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_tcf2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_tcf2 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_tcf2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
        participant Web as web
        participant Api as api
    end
    participant DB@{ "type": "database" } as Postgres
    Emp->>Web: «Открыть» на карточке
    Web->>Api: GET /api/tracker/tasks/:id
    Api->>DB: задача владельца
    alt задача сотрудника
        Note over Api,DB: задача, подзадачи, лента и беседы
        Api-->>Web: TrackerTaskView
        Web-->>Emp: вкладка с телом задачи, беседа на месте
    else задачи нет
        Api-->>Web: 404 TRACKER_TASK_NOT_FOUND
        Web-->>Emp: «Задачи больше нет» и «Закрыть вкладку»
    end
```

Вкладка открывается только по действию сотрудника, а вторая карточка той же задачи выбирает уже открытую вкладку, а не открывает новую: ключ вкладки — `task:<taskId>`. Правки во вкладке идут теми же маршрутами трекера, что на экране.

### Contract Definitions

Инструменты отдают модели итог текстом; веб читает из итога первую строку `manage_task`, а вторую — по [design-extras.md](./design-extras.md) KD-5. Маршруты трекера и `TrackerTaskView` — существующие ([task-tracker design-server.md](../task-tracker/design-server.md#contract-definitions)).

#### list_tasks

- **`list_tasks`** — читает задачи сотрудника, от чьего имени идёт беседа, тем же методом `TrackerService.list`, что `GET /api/tracker/tasks`, с сортировкой `updated`. Возвращает текст: строку с числом задач или «задач нет», затем по каждой задаче её id, название, статус, приоритет, срок или «нет», метки или «нет», родительскую задачу (id и название) или «нет» и счёт подзадач «готово из всех». Описание задачи в список не входит, как и в ответ маршрута. Отказов своих нет.
- Аргументы — оба необязательны, у каждого схема поля запроса списка трекера:
  - `status` — один из шести статусов задачи (`todo`, `in_progress`, `in_review`, `needs_decision`, `done`, `cancelled`) или `all`. Без него в списке все задачи, кроме `done` и `cancelled` (AC-01.2).
  - `label` — метка; в списке только задачи с ней.

#### manage_task

- **`manage_task`** — от имени сотрудника, от чьего имени идёт беседа, сразу создаёт задачу (`TrackerService.create`), меняет её (`TrackerService.update`) или оставляет на ней комментарий (`TrackerService.comment`; передаётся ли он агенту, решает [design-extras.md](./design-extras.md), KD-3). Возвращает итог: первая строка итога (ниже), вторая строка называет сделанное и нынешний статус задачи. Отказы — в таблице ниже.

Аргументы `manage_task`. Таблица сравнивает поля по одним и тем же вопросам: что принимает поле и при каком действии.

| Поле | Значения | Действие |
|---|---|---|
| `action` | `create`, `change` или `comment` | любое, обязательно |
| `taskId` | строка от 1 до 36 знаков, как id в итоге `list_tasks` | `change` и `comment` — обязательно; `create` — запрещено |
| `title` | схема названия задачи трекера: после обрезки пробелов от 1 до 200 знаков | `create` — обязательно; `change` — можно |
| `description` | до `TRACKER_DESCRIPTION_MAX_LENGTH` знаков; при `create` без него — пусто | `create` и `change` — можно |
| `parentId` | строка от 1 до 36 знаков: id задачи верхнего уровня | только `create` |
| `status` | один из шести статусов задачи | только `change` |
| `priority` | `none`, `low`, `medium`, `high` или `urgent` | только `change` |
| `dueDate` | дата `YYYY-MM-DD` или `null`, который снимает срок | только `change` |
| `addLabels` | список меток по схеме метки трекера | только `change` |
| `removeLabels` | список меток по схеме метки трекера | только `change` |
| `comment` | схема текста комментария трекера: после обрезки от 1 до `TRACKER_COMMENT_MAX_LENGTH` знаков | `comment` — обязательно; иначе запрещено |

- `change` требует хотя бы одно из полей `title`, `description`, `status`, `priority`, `dueDate`, `addLabels`, `removeLabels`. Поле, запрещённое действию, и пропущенное обязательное поле отклоняет схема аргументов: шаг инструментов закрывает вызов отказом `invalid_arguments` с сообщением, которое называет поле и действие, и инструмент не вызывается.
- Метки `change` собираются так: сохранённые метки задачи без названных в `removeLabels`, затем названные в `addLabels`, которых ещё нет; порядок сохранённых не меняется. Список проходит схему списка меток трекера; больше `TRACKER_LABELS_MAX` меток — отказ из таблицы ниже.
- Схемы полей берутся из `packages/contracts/src/conversations/tracker.ts`, а у каждого поля есть описание для модели, как у аргументов `manage_schedule`.

#### Первая строка итога

- Итог успешного `manage_task` начинается строкой `Task <id>: <title>`, где `<id>` — id задачи, а `<title>` — её название после вызова. Пару «написать строку» и «разобрать строку» держит `packages/contracts`; разбор возвращает id и название или «строки нет». Описание `manage_task` просит модель назвать задачу сотруднику по этой строке.

#### Отказы manage_task

Таблица ставит рядом код сервиса, причину отказа и текст, который читает модель.

| Когда | Причина | Текст отказа называет |
|---|---|---|
| `TRACKER_TASK_NOT_FOUND` на `taskId`: задачи нет, она чужая или id не похож на UUID | `invalid_arguments` | `taskId`: среди задач сотрудника нет задачи с таким id |
| `TRACKER_TASK_NOT_FOUND` на `parentId` при `create` | `invalid_arguments` | `parentId`: среди задач сотрудника нет задачи с таким id |
| `TRACKER_NESTED_SUBTASK` при `create` | `invalid_arguments` | `parentId`: эта задача сама подзадача, а подзадачи бывают одного уровня; нужна её задача верхнего уровня или задача без родителя (AC-02.3) |
| после сборки меток их больше `TRACKER_LABELS_MAX` | `invalid_arguments` | `addLabels`: у задачи бывает не больше `TRACKER_LABELS_MAX` меток |
| `TRACKER_NO_CONVERSATION`, `VALIDATION_FAILED` или любая другая ошибка | — | не отказ: ошибка летит дальше, вызов закрывается ошибкой |

Тексты отказов пишутся по-английски, как все тексты для модели; в таблице — их смысл.

#### Описания для модели

- Описание `list_tasks` говорит, что он читает задачи сотрудника в трекере «Tasks» Overture OS, что без `status` в списке только открытые задачи, а `done` и `cancelled` читаются, только когда сотрудник о них спросил, и что id для `manage_task` берётся из этого списка.
- Описания обоих инструментов отличают задачи сотрудника от списка шагов самого агента: `task_create`, `task_update`, `task_get` и `task_list` ведут список шагов текущей работы агента, а не задачи сотрудника.
- Описание `manage_task` говорит, что создание, изменение и комментарий выполняются сразу и без подтверждения, и только по просьбе сотрудника в его сообщении. Оно отличает «Tasks» Overture OS от инструментов внешнего трекера MCP-сервера. Ещё оно говорит, что приоритет, срок и метки новой задаче ставит следующий `change` с id из итога, что срок — дата `YYYY-MM-DD`, считанная от сегодняшней даты в контексте хода, и что задачу надо назвать сотруднику.

#### Карточка задачи

- Данные части: `taskId` — id из первой строки, `title` — название из первой строки, `action` — `action` вызова. Карточка показывает название задачи, а под ним строку «действие · статус»: действие — «Создана» (`create`), «Изменена» (`change`) или «Добавлен комментарий» (`comment`), статус — подпись нынешнего статуса задачи с экрана «Задачи». Пока задача читается, строки нет. На 404 карточка в состоянии `gone` показывает название из данных части и строку «Задача удалена».
- «Открыть» открывает вкладку `task` с параметрами `taskId` и `name` — названием, которое карточка показывает сейчас. Доступное имя кнопки — «Открыть задачу «название»».
- В английском каталоге те же строки — «Created», «Changed», «Comment added», «Task deleted», «Open the task “name”».

#### Вкладка task

- Параметры вкладки — `taskId` и `name`, ключ — `task:<taskId>`. Таблетка показывает `name` и ничего не читает. Тело читает задачу `GET /api/tracker/tasks/:id` и показывает её общим `TabState`; на 404 текст «Задачи больше нет» («This task no longer exists») и кнопка «Закрыть вкладку».
- Строка названия вкладки несёт название, выбор статуса, «Поручить», меню действий («Переименовать», «Удалить») и ссылку «Подробнее» на страницу задачи, как вкладка расписания. После удаления вкладка закрывается.

#### Журнал

- Каждый вызов обоих инструментов исполнитель инструментов пишет одной записью `tool call finished`: id сотрудника, беседы и вызова, инструмент, аргументы для журнала, итог, причина отказа и длительность (NFR-01). Успешный вызов `manage_task` добавляет запись `tracker tool call` с тем, чего в первой нет: id агента, вызова и задачи. Название, описание, метки и текст комментария в записи не попадают. В аргументах для журнала (`loggedArgs`) `manage_task` отдаёт действие, `taskId`, `parentId`, статус, приоритет, срок и число добавленных и снятых меток.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Владелец задачи — всегда владелец беседы (`caller.ownerId`), а не аргумент, и `TrackerService` отвечает на чужую задачу как на несуществующую (AC-05.1, AC-05.2). Сабагенту инструменты не даёт флажок `rootOnly` у `list_tasks` и список инструментов `ChatAgent` у `manage_task`, а вызов `manage_task` в ходе расписания отклоняет флажок `attendedOnly` (KD-1).
- **Input Validation**: аргументы проходят схему инструмента из тех же схем полей, что тела маршрутов трекера, до вызова инструмента; id не проверяется как UUID в схеме, его проверяет сервис.
- **Sensitive Data Handling**: журнал не пишет название, описание, метки и текст комментария (NFR-01). Итог вызова с названиями задач видит только владелец беседы, как и всю её историю.

## Risks and Mitigation

- **Модель относит просьбу не к той задаче или считает срок неверно** — изменение делается сразу. Итог называет задачу, карточка её показывает, и сотрудник исправляет ошибку словами или во вкладке.
- **Модель путает «Tasks» Overture OS с внешним трекером MCP-сервера tracker** — описания обоих инструментов называют систему (Contract Definitions).
- **Модель путает задачи трекера со своим списком шагов (`task_create`, `task_list`)** — на «запиши задачу» модель кладёт пункт в свой список шагов, задача в трекере не появляется, карточки нет. Описания обоих инструментов разводят задачи сотрудника и список шагов агента (Contract Definitions); проверка — формулировки владельца из PRD, Success Criteria.
- **Сотрудник правит метки на экране, пока чат меняет метки той же задачи** — инструмент читает метки и пишет полный список без блокировки, поэтому правка, которая легла между чтением и записью, теряется; окно — доли секунды. Блокировки нет, как и на экране.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Initial version |
| 1.1 | 2026-12-05 | Удаление, поручение, передача комментария и вторая строка итога — ссылками на часть `extras` |
| 1.2 | 2026-12-05 | По PRD 1.2 `manage_task` не предлагается в беседе задачи: без `rootOnly`, его называет `ChatAgent` без отметки `trackerTask`; `list_tasks` там остаётся |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-12 | Фича chat-library: карточка задачи — запись реестра `manage_task` класса `card` по имени инструмента (KD-4) |
| 1.5 | 2026-12-23 | По коду: вызов `manage_task` в ленту ставит `settledFeed` (C3) |
| 1.6 | 2026-12-24 | По `append-only-tools`: в ходе расписания `manage_task` остаётся в списке, вызов отклоняется (KD-1) |
| 1.7 | 2026-12-24 | Сверка с кодом: «Журнал» — запись исполнителя инструментов и `tracker tool call` после успешного `manage_task` |
