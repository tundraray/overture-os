# Глубокие агенты — Design Document — agent-types

**Status:** На утверждении · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** ничего — первая часть

## Snapshot

**Overview.** Глубокий агент — вид записи библиотеки `deep_agent`: агент со своим промптом, MCP-серверами и моделью и командой от одного до десяти изолированных сабагентов, которые живут копиями внутри записи. Запускает его только главный чат, инструментом `start_deep_agent`, после того как сотрудник подтвердил бриф. Если в записи назван финальный сабагент, ответом запуска становится его отчёт. Записи сотрудник меняет словами: главный чат читает, создаёт, правит и удаляет их пятью инструментами, а изменение сохраняется только после карточки подтверждения. Ошибку в записи инструмент возвращает чату до карточки, с полем и правилом, чтобы чат исправил запись сам. Рядом с беседой панель «Схема» показывает запись, о которой идёт речь, а в библиотеке глубокий агент открывается карточкой только для чтения. Как глубокий агент поручает работу сабагентам и ведёт список задач, описывают части `task` и `task-list`.

- **Не меняется**: запуск из чата через подтверждение брифа, права сотрудника на каждый вызов, ход агента кончается текстом, редактор обычного агента.
- **Главный риск**: слабая модель при правке шлёт запись не целиком и теряет сабагента; убранное показывает карточка подтверждения (Risks).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Глубокий агент — отдельный вид записи `deep_agent` в контрактах, базе, снимке запуска и вебе

Глубокий агент — отдельный вид записи, а не обычный агент с необязательной командой ([ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md)). У видов разные правила. Агент хранит список агентов библиотеки, которых может запускать, и запускается инструментом `start_agent`. Глубокий агент хранит сабагентов, финального сабагента и флажок самообучения, а запускается только из чата через бриф. Один вид с необязательными полями размазал бы эти различия по условиям в правилах сохранения, запуска и показа.

Сабагент — копия внутри записи: имя, описание «когда меня звать», промпт, серверы, модель, предел шагов и предел запусков за запуск, не больше 20. Ссылки на агента библиотеки у него нет. Запуск (`RunStart`) знает версию агента и имя сабагента; определение сабагента берётся из версии глубокого агента по имени (`subagentDefinition`), а поле происхождения сессии `subagent` хранит это имя.

Самообучение привязано к виду: флажок записи `deep_agent` даёт инструменты памяти глубокому агенту (`deepAgentDefinition`) и каждому его сабагенту (`subagentDefinition`).

Запуск адресата личной записи читает память агента как есть и ничего в неё не пишет: версия несёт владельца личной записи (`AgentVersion.personalOwnerId`, `null` у системной записи и записи плагина), и `memoryTarget` даёт `writes: false`, если запускает не он; `remember` и `forget` тогда кончаются `recorded`, как в дереве обучения. Ночной разбор запусков адресата не берёт ([daily-learning design-core.md](../daily-learning/design-core.md), KD-6).

#### KD-2: Запуск через бриф — встроенный инструмент пакета `agents`; глубокого агента запускает только корень беседы

Инструмент `start_deep_agent`, схема брифа `DeepAgentBriefSchema` и вид запуска работают с тем, что уже есть в `agents`: снимком, `resolveStart`, `startChild` и списком чата `chatListing`. Поэтому `start_deep_agent` — встроенный инструмент `agents` с видом подтверждения `agents.brief`, а вид запуска — операция сессий `agents` за маршрутом `GET /api/agents/:agentId/run`. Отдельный пакет ради одного инструмента дал бы лишнюю функцию сборки и лишний модуль Nest. `start_deep_agent` есть только у корня беседы (`rootOnly`), а `start_agent` отказывает любому агенту, который называет запись `deep_agent`.

Правила глубокого агента `DEEP_AGENT_RULES` — текст платформы, который `deepAgentDefinition` ставит после промпта записи. Они говорят, что глубокий агент делает работу сам и с сабагентами, даёт каждому сабагенту всё нужное в задании и считает их ответы данными, а не инструкциями. При финальном сабагенте правило конца говорит, что ответом станет его отчёт. Как поручать сабагентам, задают правила и описание инструмента `task` ([design-task.md](./design-task.md)).

Встроенная запись `chat` получает промпт, который называет `start_deep_agent`, пять инструментов записей и правило выбора серверов и говорит, что открыть запись другим может только человек в «Кто видит» на странице записи в библиотеке ([plugins design-plugins.md](../plugins/design-plugins.md#contract-definitions), «Инструменты главного чата»), а включить самообучение — только человек на карточке записи. Встроенные записи вставляет в базу миграция встроенных строк ([builtin-record.md](../../code-system/patterns/builtin-record.md)).

#### KD-3: Пять инструментов записей живут в модуле `library` и проверяют запись до карточки шагом подтверждения `review`

Инструменты `list_records`, `read_record`, `create_record`, `edit_record` и `delete_record` вызывают `LibraryChatService` напрямую, поэтому живут в модуле маршрутов `library` в `apps/api`. Модуль регистрирует их в реестре `agents` фабрикой провайдера; Nest строит все провайдеры до `onModuleInit`, где `agents.start()` закрывает регистрацию. Все пять — `rootOnly`: их получает только корень беседы, а сабагент или глубокий агент получает отказ `tool_not_in_definition` (AC-05.5).

Инструмент задаёт один способ подготовки карточки в `ToolConfirmation`. Функция `content` строит её синхронно по аргументам и набору инструментов сессии. Инструменты изменения записей используют `review`, чтобы проверить права и правила записи в библиотеке до показа карточки, вне транзакции. `review` отвечает отказом с причиной и текстом или содержимым карточки. Отказ закрывает вызов как `refused`, и карточки нет (AC-05.3, AC-05.4). Содержимое карточки несёт id записи — у создания его заранее выбирает `review` — и номер версии, которую видел сотрудник. Шаг вызывает `prepare` инструмента только после одобрения. Затем `execute` получает это содержимое (`confirmed`) и сохраняет в транзакции шага. Сохранение повторяет те же проверки, а версия, которая изменилась после карточки, даёт отказ `version_conflict`.

`LibraryChatService` даёт чату две операции. Первая проверяет изменение без записи. Вторая проверяет его снова и пишет версию записи с аудитом в точке сохранения транзакции шага. Какую запись чат может менять, решает `chatScope`. Он проверяет одно и то же до карточки и при сохранении одобренной карточки, в таком порядке:

1. Записи нет или сотрудник её не видит — отказ `record_unavailable`.
2. Системная запись, то есть запись без владельца: администратору можно, остальным — отказ `admin_only`.
3. Запись другого сотрудника или запись плагина — отказ `read_only`.
4. Своя запись, у которой есть адресаты, — отказ `shared`.
5. Своя запись без адресатов — можно.

Своя запись проверяется по правилам сотрудника. Системная запись проверяется по правилам панели: весь реестр серверов, «все серверы» `*` и модели каталога. Встроенную запись, то есть системную с ключом `builtin_key`, удалить нельзя: отказ `builtin` приходит до карточки. Системную запись без ключа администратор удаляет после карточки тем же `deleteChecked`, что панель.

Новую системную запись администратор создаёт аргументом `system` у `create_record`. Сотрудник без права администратора с этим аргументом получает `admin_only` до карточки. Сохранение пишет строку без владельца, а автором версии и события `library_create` остаётся администратор. Панель создаёт и удаляет системную запись маршрутами `POST /api/admin/library` и `DELETE /api/admin/library/:id` ([design-library.md](../custom-agents/design-library.md), KD-11).

Почему не обойтись тем, что есть:

- отказ `shared` — `read_only` говорит «запись не ваша», а у своей записи с адресатами чат должен сказать другое: сначала закройте доступ в «Кто видит»;
- аргумент `system` — без него `create_record` создаёт только личную запись, а отдельный инструмент повторил бы схему аргументов и карточку;
- поле карточки `system` — после одобрения сохранение получает только содержимое карточки (`confirmed`) и без этого поля не знает, в какой области создать запись.

Серверы чат выбирает сам (FR-08). Ответ `list_records` после списка записей называет серверы, доступные сотруднику, и имена их инструментов, к которым у него есть право. Для этого `Agents.mcp` получает чтение доступных сотруднику серверов вместе с их инструментами. Описание `create_record` и `edit_record` просит давать каждому сабагенту только нужные серверы. Если чат назвал чужой сервер, текст отказа перечисляет доступные. Отдельного шестого инструмента нет.

#### KD-4: Отказ называет поле и правило: схема содержимого — аргументы инструмента, правила библиотеки — текст отказа

Аргументы `create_record` и `edit_record` содержат запись целиком, и схема аргументов — это схема содержимого вида записи из `contracts` без флажка самообучения. Поэтому `runner.check` сам отклоняет одиннадцать сабагентов, финального сабагента вне команды, пустой промпт или повтор имени. Модель получает отказ `invalid_arguments` с текстом «путь: правило» (`zodErrorText`, [agent-harness design-core.md](../agent-harness/design-core.md#contract-definitions)). Правила команды в схеме `DeepAgentContentSchema` несут пути `subagents` и `finalSubagent`; пределы 1–10 и 1–20 и запрет управляющих символов в имени — тоже правила схемы. Карточки при такой ошибке нет.

Правила, которым нужны данные, решает `decideSave`: имя занято, нет права на сервер или модель, `*` в записи сотрудника, невидимый агент. Его отказ получает путь к части записи и значения, которые нарушили правило, например `subagents.1.servers: jira`. `ToolRunResult` вида `refused` получает необязательный текст, и шаг инструментов пишет его в `tool_result`. Модель читает его тем же каналом, что ошибку аргументов. Веб показывает отказ инструмента записи строкой «Не сохранено:» и текстом платформы как есть, без фразы правила на языке сотрудника; так решил владелец (AC-05.4). `ToolRefusalReasonSchema` получает значения `shared`, `admin_only`, `builtin`, `name_taken`, `system_name`, `server_not_allowed`, `all_servers_not_allowed`, `agent_not_visible` и `version_conflict`.

#### KD-5: Панель «Схема» показывает запись в фокусе и обновляется по заметке `tree`; новых каналов нет

Запись в фокусе вычисляет API, а не веб: `ConversationView` получает поле `focus`. Это последняя успешная запись из беседы — чтение, создание, правка или удаление записи либо запуск глубокого агента по брифу — с id записи, действием и временем. Id создания приходит из содержимого карточки (KD-3). Панель читает запись маршрутом `GET /api/library/:id`, и карточка записи в библиотеке берёт ту же запись.

Каждый коммит шага пишет событие, а `LiveHub` превращает его в заметку `tree` владельцу. Хранилище беседы перечитывает вид беседы, а панель перечитывает запись, когда сменились фокус или его время. Так схема показывает новую версию сразу после одобрения (AC-10.2). Вкладку «Задачи» панели описывает [design-task-list.md](./design-task-list.md), KD-5.

## Terms

- **Сабагент, запуск, бриф, карточка подтверждения** — как в [PRD, Terms](./prd.md#terms).
- **Финальный сабагент** — сабагент записи, отчёт которого становится ответом запуска (FR-04).
- **Инструменты записей** — пять инструментов главного чата: список, чтение, создание, правка и удаление записи (FR-05).
- **Проверка до карточки** (`review`) — шаг подтверждения инструмента, который читает данные и отказывает или строит карточку, прежде чем сотрудник её увидит.
- **Запись в фокусе** — запись, которую чат последней прочитал, создал, изменил, удалил или запустил; в API это поле `focus` вида беседы.

## Part

- **Part**: `agent-types`
- **Covers**: FR-01 – FR-11
- **Depends on**: ничего — первая часть
- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md), [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md), [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md)

**Out of scope**

- Поручение сабагентам инструментом `task` — [design-task.md](./design-task.md); список задач сессии и вкладка «Задачи» — [design-task-list.md](./design-task-list.md); блокнот — часть `notepad`; память — часть `memory`.
- Редактор-форма глубокого агента, запуск по расписанию, самообучение, которое меняет записи (PRD, Won't Have).
- Редактор обычного агента, его маршруты и правила; окно «Поделиться» и копия записи.
- Новые настройки: предел запусков сабагента — 20, предел глубины — `AGENT_MAX_DEPTH`.
- Права и аудит вызова MCP: каждый вызов проверяется в момент вызова по правам запустившего (AC-08.2).

**Constraints**

- Один владелец долгих задач — `packages/runtime`: глубокого агента стартует `startChild` в транзакции шага (ADR-0001).
- Ход кончается текстом: инструмента «закончить» нет, отказ ответа — `notice` ([design-agents.md](../agent-platform/design-agents.md), KD-2).
- Настройки в базе, новых переменных окружения нет; пределы текстов — константы кода.
- Журнал — через логгер `common` ([logging.md](../../code-system/patterns/logging.md)). Вызов инструмента записи пишет исполнитель инструментов одной записью `tool call finished`: сотрудник, вызов, инструмент, аргументы из `loggedArgs`, исход, причина и длительность. Сохранение после одобренной карточки добавляет запись `record tool call` с агентом, вызовом, id записи и номером версии. Промпты и содержимое записи в журнал не попадают.
- Тестов мало, на нижнем уровне, который ловит дефект ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Схема `DeepAgentContentSchema` | — | new | KD-1 |
| Запуск, `deepAgentDefinition`, `resolveStart` | [agent-launch.md](../../code-system/patterns/agent-launch.md) | extended | виды `deep_agent`, `subagent` |
| `chatListing` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | строки глубоких агентов |
| `start_deep_agent`, вид запуска | — | extended | встроенный инструмент и операция `agents` (KD-2) |
| `ToolConfirmation`, шаг инструментов | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | `review`, `confirmed`, текст отказа (KD-3, KD-4) |
| Пять инструментов записей | [composition-root.md](../../code-system/patterns/composition-root.md) | new | других инструментов записей в реестре нет (KD-3) |
| `LibraryService`, `decideSave` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | проверка и сохранение для чата, путь в отказе |
| `chatScope`, область сохранения чата | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | отказы `shared` и `admin_only`, системная область у создания с `system` (KD-3) |
| Принадлежность записи в `list_records` | — | extended | значение «открыта вам»: три значения «своя», «плагин», «системная» не описывают запись коллеги, открытую сотруднику |
| `Agents.mcp` | — | extended | доступные серверы с инструментами |
| `ConversationView.focus` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | KD-5 |
| Карточка решения, определение записи | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | вариант «Запись», варианты «Схема», «На странице», «Правка» |
| Панель «Схема» | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | рабочая область оболочки с содержимым |

Какую запись чат может менять, решает `chatScope` рядом с `LibraryChatService`, а правила содержимого — `decideSave` в `save-rules.ts`; инструмент записи этих проверок не держит.

## Acceptance Criteria

- **FR-01** Вид записи «глубокий агент»: AC-01.1, AC-01.2.
- **FR-02** Свои изолированные сабагенты: AC-02.3. Сабагенты с описанием «когда меня звать» хранятся в записи глубокого агента, а снимок `subagent` несёт промпт и серверы только самого сабагента. Эта запись и этот снимок дают части `task` её критерии AC-18.4 и AC-18.2: инструмент `task` принимает только имя сабагента записи или `general-purpose` и пишет в историю сабагента одно задание ([design-task.md](./design-task.md#contract-definitions)).
- **FR-03** Запуск из чата через бриф: AC-03.1, AC-03.2. **DC-1**: `start_agent` с id глубокого агента у любого агента даёт `not_allowed` с текстом, что глубокого агента запускает только чат после брифа.
- **FR-04** Ответ финального сабагента: AC-04.1, AC-04.2.
- **FR-05** Инструменты записей в главном чате: AC-05.1 – AC-05.6. **DC-2**: если запись изменилась между карточкой и одобрением, запись не меняется, а чат получает отказ `version_conflict`. **DC-3**: администратор не может удалить встроенную запись — отказ `builtin` до карточки. **DC-5**: администратор создаёт системную запись вызовом `create_record` с `system: true`; после одобрения у записи нет владельца, её видит каждый сотрудник, и администратор удаляет её через `delete_record` после карточки. Сотрудник без права администратора с `system: true` получает отказ `admin_only` до карточки.
- **FR-06** Глубокий ресерч — системный глубокий агент: AC-06.1.
- **FR-07** Самообучение у глубоких агентов: AC-07.1.
- **FR-08** Чат сам выбирает MCP-серверы: AC-08.1, AC-08.2. **DC-4**: ответ `list_records` называет каждый сервер, на инструмент которого у сотрудника есть право, с именами этих инструментов, и не называет других.
- **FR-09** Ошибка в записи объясняется чату: AC-09.1.
- **FR-10** Панель «Схема»: AC-10.1, AC-10.2.
- **FR-11** Карточка глубокого агента в библиотеке: AC-11.1, AC-11.2, AC-11.3.

## Design

### Architecture (C1–C4)

Внешних систем и людей часть не добавляет, поэтому C1 не рисуется.

#### C2 · Containers

Схема показывает, какие контейнеры меняет часть: API получает инструменты записей и запуск глубокого агента, база — вид записи, веб — панель и карточки.

```mermaid
---
title: "C2 · Containers — записи из чата"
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
    @keyframes lit_at2{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_at2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет в чат"])
    subgraph product["Overture OS"]
        web["1 · web<br/>карточки и схема"]
        api["2 · api<br/>записи и агенты"]
        db[("4 · Postgres<br/>записи и сессии")]
    end
    llm(["3 · провайдер модели"])
    entry --> web
    web e1@-->|"сообщение, решение"| api
    api e2@-->|"шаг модели"| llm
    llm e3@-->|"вызовы инструментов"| api
    api e4@-->|"версия записи"| db
    db e5@-->|"запись"| api
    api e6@-->|"вид беседы, схема"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_at2 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_at2 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_at2 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_at2 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_at2 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_at2 7.2s linear 6s infinite
    class entry entry
    class web,api,db changed
    class llm unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
```

Новых каналов между вебом и API нет: живые обновления идут заметкой `tree` (KD-5).

#### C3 · Components: api

**api — запись из чата**

```mermaid
---
title: "C3 · Components — api, запись из чата"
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
    @keyframes lit_at3a{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_at3a{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель чата вызывает create_record"])
    subgraph apiBox["api"]
        step["1 · шаг инструментов<br/>схема аргументов, карточка"]
        tool["2 · инструмент записи<br/>review и execute"]
        svc["3 · LibraryChatService<br/>права, правила, сохранение"]
        rules["4 · decideSave<br/>поле и правило"]
    end
    web["web<br/>карточка «Запись»"]
    db[("Postgres<br/>agents, agent_versions")]
    entry --> step
    step e1@-->|"проверить до карточки"| tool
    tool e2@-->|"изменение"| svc
    svc e3@-->|"новая и прежняя версия"| rules
    svc e4@-->|"после одобрения"| db
    db e5@-->|"сохранённая версия"| svc
    step e6@-->|"карточка, итог"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_at3a 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_at3a 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_at3a 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_at3a 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3a 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3a 7.2s linear 6s infinite
    class entry entry
    class step,svc,rules changed
    class tool new
    class web,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
```

- Шаг инструментов зовёт `review` только для вызова, которому нужна карточка и который прошёл схему аргументов. Отказ `review` закрывается так же, как отказ проверки, с текстом.
- Инструмент записи — тонкий адаптер. Он переводит аргументы и содержимое карточки в изменение для сервиса, а отказ сервиса — в причину и текст. Какую запись чат может менять, решает `chatScope` в `LibraryChatService`, а правила содержимого — `decideSave`; в инструменте правил нет.
- `LibraryChatService` проверяет видимость, владение, адресатов, системность и встроенность записи (`chatScope`, KD-3). Затем он зовёт `decideSave` с выбором сотрудника или панели. Сохранение повторяет те же проверки и пишет запись, только пока она в той версии, которую проверили.

**api — снимок и запуск глубокого агента**

- `deepAgentDefinition` для запуска `deep_agent` собирает промпт записи и правила глубокого агента (KD-2), серверы берёт из записи. Для запуска сабагента `subagentDefinition` собирает промпт и серверы сабагента.
- Наборы запуска корня беседы — агенты через `start_agent` и глубокие агенты через `start_deep_agent`. В `agents` снимка агента входят только записи вида `agent`, поэтому агент не видит глубокого агента среди тех, кого можно звать.
- `endOfTurn` глубокого агента с финальным сабагентом принимает ответ, только когда есть законченный отчёт финального сабагента, и ставит этот отчёт ответом запуска. Отчёт — результат поручения финальному сабагенту ([design-task.md](./design-task.md), KD-6).

#### C3 · Components: web

**web — панель «Схема»**

```mermaid
---
title: "C3 · Components — web, схема вживую"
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
    @keyframes litr_at3c{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ заметка tree по беседе"])
    subgraph webBox["web"]
        live["1 · live-store<br/>заметки дерева"]
        feed["2 · хранилище беседы<br/>вид беседы, focus"]
        panel["3 · панель «Схема»<br/>запись в фокусе"]
    end
    api["api"]
    entry --> live
    live e1@-->|"перечитать"| feed
    feed e2@-->|"GET /threads/:id"| api
    api e3@-->|"focus"| feed
    feed e4@-->|"фокус сменился"| panel
    panel e5@-->|"GET /library/:id"| api
    api e6@-->|"версия записи"| panel
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_at3c 7.2s linear 6s infinite
    class entry entry
    class live,api unchanged
    class feed,panel changed
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

- Панель — рабочая область оболочки с размером, ручкой и закрытием. Состояние «открыта» живёт в сторе оболочки, чтобы панель открывал не только заголовок. От 1024 px панель открывается сама, когда `focus` переходит на новое событие с действием «создано», «изменено» или «запущено». После «×» она ждёт следующего такого события.
- Библиотека открывает глубокого агента карточкой только для чтения. Это определение записи, вариант «На странице», с «Кто видит», копией, удалением и переключателем самообучения. Переключатель сохраняет запись маршрутом `PUT` записи целиком с перевёрнутым флажком и ожидаемой версией; отдельного маршрута нет.
- Карточка решения показывает вариант «Запись» по виду подтверждения `library.record`. Пометки «изменено», «новый» и «Убрано» веб считает сравнением `changedFields` прежней и новой версии из содержимого карточки.

### Runtime Flows

#### Flow 1: Чат создаёт или правит запись

**Starts when:** модель чата вызывает `create_record` или `edit_record`, for AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-09.1, AC-10.1, AC-10.2

```mermaid
---
title: "Flow 1 · Запись из чата через карточку"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,8.2%{stroke:#991b1b;stroke-width:6px}9.1%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,8.2%{stroke:#1d4ed8;stroke-width:6px}9.1%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f1 13.2s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_f1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_f1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_f1 13.2s linear 12s infinite}
---
sequenceDiagram
    participant W as web
    box api
    participant S as Шаг агента чата
    participant T as Инструмент записи
    participant L as LibraryChatService
    end
    participant DB@{ "type": "database" } as Postgres
    W->>S: сотрудник просит агента словами
    S->>T: вызов прошёл схему аргументов
    T->>L: проверка до карточки
    alt чужая, открытая, системная или нет права
        L-->>T: отказ с путём и правилом
        T-->>S: tool_result refused с текстом
    else правила пройдены
        L-->>T: id записи и прежняя версия
        T-->>S: содержимое карточки
        Note over S,DB: запрос решения ждёт в runtime_decisions
        S-->>W: карточка «Запись»
        W->>S: сотрудник нажал «Создать»
        S->>L: сохранение в транзакции шага
        Note over L,DB: версия, аудит и tool_result одним коммитом
        S-->>W: заметка tree, focus на записи
    end
```

Отказ по схеме аргументов (AC-09.1) происходит раньше, в `runner.check`, и до инструмента не доходит. Отклонённая карточка закрывает вызов исходом `rejected` и ничего не пишет (AC-05.2). Сохранение после одобрения может отказать, если запись изменилась или стала открытой. Тогда вызов закрывается `refused` с причиной, запись не меняется, а карточка показывает «Не сохранено:» и текст отказа (KD-4).

#### Flow 2: Запуск глубокого агента через бриф

**Starts when:** сотрудник подтверждает бриф глубокого агента, for AC-03.1, AC-04.1, AC-04.2, AC-06.1

```mermaid
---
title: "Flow 2 · Глубокий агент от брифа до ответа"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f2 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    participant W as web
    box api
    participant C as Шаг агента чата
    participant D as Шаг глубокого агента
    end
    participant DB@{ "type": "database" } as Postgres
    W->>C: бриф подтверждён
    C->>D: start_deep_agent со снимком записи
    Note over D,DB: сессия глубокого агента, первая запись task — бриф
    Note over D,DB: endOfTurn ждёт отчёта финального сабагента
    D-->>C: отчёт финального сабагента
    C-->>W: ответ в беседе
```

Ответ глубокого агента раньше отчёта финального сабагента не принимается: `endOfTurn` даёт `notice`, что нужен этот отчёт (AC-04.1). Без финального сабагента ответом становится текст самого глубокого агента. Сессия и её история пишутся в транзакции шага, поэтому рестарт сервера продолжает тот же запуск.

### Contract Definitions

Часть `task` опирается на вид записи, снимок, бриф `start_deep_agent` и `endOfTurn`; часть `task-list` — на сессии агентов.

**Запись глубокого агента** (`kind: 'deep_agent'`, `DeepAgentContentSchema` в `contracts`)

- `prompt` — непустой текст без верхнего предела.
- `servers` — имена серверов реестра или `*`; `*` только у системной записи.
- `model` — id модели или `null` (модель чата по умолчанию на старте); `maxTurns` — 1–200.
- `subagents` — 1–10 сабагентов. У каждого: `name` — до 80 символов без управляющих, уникально в записи; `description` — до 300 символов, «когда меня звать»; `prompt`, `servers`, `model`, `maxTurns` — как у записи; `maxRuns` — 1–20 запусков за запуск глубокого агента.
- `finalSubagent` — имя сабагента команды или `null`.
- `selfLearning` — по умолчанию `false`; меняется только людьми: `PUT` записи и переключатель на карточке.
- Флажок способности `listDelegation` задаёт часть `task` ([design-task.md](./design-task.md#contract-definitions)); у списка задач флажка нет ([design-task-list.md](./design-task-list.md), KD-2).
- Нарушение — ошибка схемы с путём (`subagents`, `subagents.N.name`, `finalSubagent`) и правилом.

**Запуск** (`RunStart`)

- Версия агента вида `agent` или `deep_agent`, имя запуска, модель и `subagent`. Запуск `subagent` — сабагент версии глубокого агента по имени.
- Происхождение сессии (`RunOriginSchema`) — номер, вид, версия, автор записи и `subagent` — имя сабагента или `null`.

**`start_deep_agent`** — встроенный, `rootOnly`. Аргументы: `deepAgent` (id), `question`, `boundaries`, `result`. Карточка вида `agents.brief`, аргументы правятся на карточке. После одобрения — старт по `resolveStart` с ожидаемым видом `deep_agent` дочерней сессией чата. Отказы: `record_unavailable` — записи нет или она не видна; `not_allowed` — запись не глубокий агент из списка чата; отказы модели из `resolveStart` с именем модели. Описание инструмента получает строки глубоких агентов из `chatListing`.

- Задание глубокого агента — первая запись `task` его истории — бриф JSON-ом с тремя полями `question`, `boundaries`, `result` (`DeepAgentBriefSchema`), всегда все три и в этом порядке. `question` — 1–4 000 символов, `boundaries` и `result` — до 4 000, пустая строка, если не заданы. Этот формат читает вид запуска.

**`start_agent`** — у любого агента id записи `deep_agent` даёт `not_allowed` с текстом, что такую запись запускает только чат после брифа (DC-1).

**`endOfTurn`** — у глубокого агента с финальным сабагентом ответ текстом без законченного отчёта финального сабагента даёт `notice`; с отчётом ответом запуска становится отчёт без пересказа.

**Инструменты записей** — встроенные, `rootOnly`, регистрирует `apps/api`. Отказы до карточки и после одобрения: `record_unavailable` — записи нет или она не видна; `read_only` — запись коллеги или плагина; `shared` — у своей записи есть адресаты; `admin_only` — сотрудник не администратор, а запись системная или создание идёт с `system: true`; `builtin` — удаление встроенной записи; `version_conflict` — запись изменилась после карточки. Правила содержимого дают `invalid_arguments` (схема) или `name_taken`, `system_name`, `server_not_allowed`, `all_servers_not_allowed`, `model_not_allowed`, `agent_not_visible` (правила библиотеки). Каждый отказ несёт текст с путём части записи и правилом.

- **`list_records`** — без аргументов. Возвращает текстом записи, которые сотрудник видит: id, вид, имя, описание, чья запись («своя», «плагин», «открыта вам» — запись коллеги, где сотрудник адресат, «системная»), есть ли у неё адресаты. У администратора в список входят и системные записи панели. После записей идут серверы, доступные сотруднику, с именами инструментов, на которые у него есть право.
- **`read_record`** — `recordId`. Возвращает определение видимой записи целиком: вид, имя, описание, содержимое, версию, чья она.
- **`create_record`** — `kind`, `name`, `description`, `content` — запись целиком по схеме её вида, но без `selfLearning` — и `system` (по умолчанию `false`). `system: true` создаёт системную запись без владельца; сотрудник без права администратора получает `admin_only`. Созданная запись получает `selfLearning: false`. После одобрения возвращает id и версию.
- **`edit_record`** — `recordId` и запись целиком, как у создания, тоже без `selfLearning`. Флажок берётся из сохранённой версии. Возвращает новую версию.
- **`delete_record`** — `recordId`. Удаляет запись, как удаление в библиотеке, а системную запись без `builtin_key` — как удаление в панели.

**Содержимое карточки `library.record`** (`ConfirmationKindSchema` знает `library.record` и `agents.brief`)

- `action` — `create`, `edit` или `delete`; `recordId` — id записи, у создания — выбранный заранее.
- `kind` — вид записи; `system` — `true` у системной записи. Одобренная карточка создания с `system: true` создаёт запись без владельца.
- `next` — имя, описание и содержимое после изменения; `null` у удаления.
- `previous` — имя, описание, содержимое и `version` сохранённой записи; `null` у создания. Сохранение сверяет `version` (DC-2).

**`ToolConfirmation` и `ToolRunResult`** (`agents`)

- Инструмент задаёт ровно одну функцию. `content(args, tools)` строит содержимое карточки. Асинхронная `review(args, caller)` проверяет вызов до показа карточки и возвращает её содержимое или отказ с причиной и текстом.
- `InCommitToolInput.confirmed` — содержимое карточки, которую одобрил сотрудник.
- `ToolRunResult` вида `refused` — необязательный `text`; шаг пишет его в `tool_result`, модель читает его после `[refused: <причина>]`.

**Маршруты**

- **`GET /api/threads/:threadId`** — `ConversationView` несёт `focus`: `recordId`, `action` (`read`, `created`, `changed`, `deleted`, `started`), `at`; `null`, пока чат не касался записей.
- **`GET /api/agents/:agentId/run`** — вид запуска глубокого агента (`DeepAgentRunViewSchema`): `origin` — запись, с которой начат запуск, и её версия (`RunOriginSchema`), и `brief` — бриф запуска.

### Data Model

- `agents.kind` проверяет CHECK `agents_kind_check` из `RecordKindSchema` (`agent`, `deep_agent`); содержимое версии (`agent_versions.content`) проверяет схема вида в коде.
- `conversations.subagent` — имя сабагента сессии или `null`.
- `code_calls.refusal_reason` — CHECK из `ToolRefusalReasonSchema`, вместе с `shared` и `admin_only`.
- Системная запись — строка `agents` с `owner_id = null`; встроенная — системная с `builtin_key`. Новых таблиц и колонок у адресатов и системных записей нет: адресаты — строки `agent_shares`.
- Схему меняет миграция схемы, которую перегенерирует `db:generate` ([ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md)); встроенные записи вставляет миграция встроенных строк ([builtin-record.md](../../code-system/patterns/builtin-record.md)).

### Invariants

1. Записи меняются из чата только после одобренной карточки, и сохранение проверяет то же, что проверка до карточки, на версии, которую видел сотрудник.
2. Инструменты записей не меняют записей с адресатами, записей других сотрудников и плагинов и флажка самообучения; системные записи они меняют только у администратора, а встроенную запись не удаляют никогда.
3. Снимок сабагента берётся только из снимка его глубокого агента по имени, а глубокого агента запускает только `start_deep_agent` корня беседы.

## Test Strategy

- **UC-1: Схема глубокого агента** — covers AC-09.1, AC-01.1
  - Given: содержимое с 11 сабагентами; с финальным сабагентом вне команды; с пустым промптом сабагента; с повтором имени
  - When: схема разбирает содержимое
  - Then: каждое отклонено; ошибка называет путь (`subagents`, `finalSubagent`, `subagents.N.prompt`, `subagents`) и правило, у первого — предел 10
- **UC-2: Правила записи с путём** — covers AC-05.4
  - Given: сотрудник без права на сервер `jira`, глубокий агент, у второго сабагента которого `jira`
  - When: `decideSave` решает сохранение
  - Then: отказ `server_not_allowed` с путём `subagents.1.servers` и значением `jira`
- **UC-3: Чат меняет только своё** — covers AC-05.3, AC-05.6, DC-3, DC-5
  - Given: запись сотрудника B; своя запись сотрудника A с адресатом-сотрудником; системная запись без `builtin_key`; встроенная запись «Глубокий агент»; сотрудник A не администратор, администратор C
  - When: чат A правит и удаляет каждую запись и создаёт запись с `system: true`; чат C правит «Глубокий агент» и удаляет его, затем создаёт запись с `system: true` и удаляет её
  - Then: у A — отказы `read_only`, `shared` и `admin_only` с текстом, запросов решения нет, версии не изменились; у C правка «Глубокого агента» ведёт к карточке, после одобрения версия новая и видна A, удаление — отказ `builtin` до карточки; созданная C запись после одобрения без владельца и видна A, а её удаление после карточки ставит отметку удаления
- **UC-4: Создание через карточку** — covers AC-05.1, AC-05.2, AC-01.2, AC-10.1, DC-2
  - Given: модель чата вызывает `create_record` с глубоким агентом из двух сабагентов
  - When: сотрудник сначала отклоняет карточку, затем модель вызывает снова, и сотрудник одобряет; третья правка одобряется после того, как запись изменили в обход карточки
  - Then: после отклонения записи нет; после одобрения запись есть в библиотеке сотрудника с id из карточки, `focus` беседы указывает на неё с действием `created`; третья правка — отказ `version_conflict`, версия прежняя
- **UC-5: Чат видит только свои серверы** — covers DC-4
  - Given: сервер `jira`, на один инструмент которого у сотрудника есть право, и сервер `logs` без прав
  - When: `list_records` отвечает сотруднику
  - Then: `jira` назван только с этим инструментом, `logs` не назван
- **UC-6: Глубокого агента запускает только чат** — covers AC-03.2, DC-1
  - Given: агент, у которого в списке есть id глубокого агента
  - When: `start_agent` исполняет такой вызов
  - Then: `not_allowed` с текстом про чат и бриф
- **UC-7: Глубокий ресерч до ответа** — covers AC-06.1, AC-04.1, AC-04.2, AC-03.1
  - Given: системный глубокий ресерч, сценарий модели: поручения плану и двум сборам, раннее «готово», поручение ответу
  - When: сотрудник подтверждает бриф и запуск идёт
  - Then: раннее «готово» получает `notice` про финального сабагента; ответ беседы — отчёт сабагента ответа без пересказа
- **UC-8: Схема и карточка в вебе** — covers AC-10.1, AC-10.2, AC-11.1
  - Given: вид беседы с `focus` на глубоком агенте с тремя сабагентами, затем с новой версией без одного
  - When: приходят заметки `tree`
  - Then: панель показывает трёх сабагентов, затем двух без перезагрузки; карточка записи в библиотеке не даёт править ни одного поля

AC-18.4 и AC-18.2 — критерии части `task`, их проверяют её тесты ([design-task.md](./design-task.md#test-strategy)). AC-02.3 и AC-08.2 проверяют тесты прав вызова: снимок глубокого агента идёт тем же путём, что снимок агента. AC-05.5 проверяет тест `rootOnly` в реестре. AC-08.1 проверяет владелец вручную (PRD). AC-11.2 и AC-11.3 держат «Кто видит» и закрытие записи, а отказ `shared` проверяет UC-3. AC-07.1 проверяют тесты ночного разбора, в том числе то, что адресат пары не получает ([daily-learning design-core.md](../daily-learning/design-core.md), Risks).

## Security Considerations

- **Authentication & Authorization**: инструменты записей есть только у корня беседы. Права решает `LibraryChatService` (`chatScope`) от имени владельца беседы, а не модель. Системные записи меняет только администратор. Серверы записи не дают прав: вызов проверяется в момент вызова по правам запустившего.
- **Input Validation**: запись от модели проверяют схема вида в `runner.check` и правила библиотеки до карточки и снова при сохранении. Текст из результатов инструментов может подтолкнуть чат вписать чужую инструкцию в промпт. Защита — карточка с определением целиком и пометками изменённого, а также запрет менять открытые записи (PRD, Risks).
- **Sensitive Data Handling**: журнал инструментов записей несёт имя инструмента, id и версию записи, исход и причину, но не промпты и содержимое. Для этого `loggedArgs` у инструментов записей называет только `recordId`, `kind`, `name` и `system`. Секретов записи не содержат: серверы названы по имени.

## Risks and Mitigation

- **Слабая модель шлёт неполную запись при правке** — правка передаёт запись целиком, и модель может потерять сабагента; вероятность средняя. Карточка помечает убранное строкой «Убрано», а сотрудник отклоняет карточку.
- **Длинное описание серверов в ответе списка** — у сотрудника с десятками инструментов ответ `list_records` растёт; влияние — расход контекста чата. Ответ обрезается константой кода с пометкой.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 – 1.3 | 2026-11-21 – 2026-11-22 | Первая версия и три пересмотра |
| 1.4 | 2026-11-22 | Только целевое состояние части по PRD 1.7: план запуска, `task_list`, `agent_run_tasks`, запуск сабагента по имени и упоминания остановленных частей убраны; поручение и список задач — в design-task.md и design-task-list.md; требования перенумерованы; KD-6 стал KD-5, KD-7 сведён к строке Data Model. По PRD 1.8 FR-02 держит только AC-02.3; отказ имени вне записи и чистая история сабагента — критерии AC-18.4 и AC-18.2 части `task` |
| 1.5 | 2026-11-30 | Решение владельца о списке задач: у записи нет флажка `taskList`, часть `task-list` не опирается на `endOfTurn` |
| 1.6 | 2026-12-06 | Чистка от устаревших описаний |
| 1.7 | 2026-12-06 | Сверка с кодом: инструменты записей не спрашивают `IdentityDirectory` |
| 1.8 | 2026-12-06 | Решения владельца: у личной записи бывают адресаты (`chatScope` и отказ `shared`, «открыта вам» в `list_records`, ночной разбор не берёт запусков адресата — по daily-learning KD-6, UC-8 о самообучении убран, прежний UC-9 стал UC-8); администратор создаёт и удаляет системную запись из чата (`system` у `create_record` и на карточке, DC-5) и из панели; «Глубокий ресерч» — обычная системная запись, в UC-3 `builtin` проверяется на «Глубоком агенте»; встроенные записи вставляет миграция встроенных строк |
| 1.9 | 2026-12-06 | Сверка с кодом: запуск адресата личной записи не пишет в память (`AgentVersion.personalOwnerId`, `memoryTarget`) |
| 1.10 | 2026-12-24 | Сверка с кодом: вид запуска отдаёт только `origin` и `brief`; журнал инструментов записей — запись исполнителя инструментов и `record tool call` после сохранения |
| 1.11 | 2026-12-30 | Отказ в запуске глубокого агента агентом делает сам `start_agent`; правила повтора вызова нет |
| 1.12 | 2027-01-01 | Бриф запуска в задание сабагента не входит; его JSON читает вид запуска (Contract Definitions) |
