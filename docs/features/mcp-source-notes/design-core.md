# Заметки администратора о MCP-серверах Design Document — core

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** нет

## Snapshot

**Overview.** Модель выбирает MCP-сервер только по именам и однострочным описаниям его инструментов, а администратор, который знает, что лежит в каждом сервере, сказать это агенту не может. Эта часть добавляет записи сервера в реестре заметку: администратор вводит её в форме регистрации и правит отдельным блоком на странице сервера, а изменение попадает в аудит, как любое изменение сервера. На каждом шаге агента каталог инструмента `load_tools` ставит перед инструментами сервера одну строку с его именем и заметкой. Заметка приходит в каталог из той же строки реестра, что и инструменты сервера, после той же проверки прав, поэтому модель видит заметку только у сервера, чьи инструменты ей разрешены на этом шаге.

- **Не меняется**: какие инструменты разрешены сотруднику, строки инструментов в каталоге и загрузка схем через `load_tools`.
- **Главный риск**: модель класса Haiku может не учитывать заметку ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Заметка — колонка `note` записи сервера; пустая строка значит «заметки нет»

Заметка описывает сервер, а у сервера одна запись в таблице `mcp_servers`, поэтому заметка — её колонка (PRD, Constraints). Колонка не допускает null и по умолчанию пуста. Так «нет заметки» записано одним способом: регистрация без заметки, стёртая заметка и строка, которую вставил код, ничего не знающий о заметке (скрипт наполнения реестра, тесты), выглядят одинаково, и каталогу хватает одной проверки на пустой текст. Null рядом с пустой строкой дал бы два значения для одного смысла. Предел длины проверяет схема тела запроса в `contracts`, а не ограничение базы: в колонку пишет только реестр, и пишет он только то, что прошло эту схему.

#### KD-2: Заметка идёт к модели вместе с MCP-инструментами шага

На каждом шаге реестр (`ToolRegistry.toolsFor`) читает строки серверов из определения агента и оставляет инструменты, разрешённые сотруднику: сервер включён, инструмент не выключен, у сотрудника есть право и, для сервера с личным OAuth, аккаунт. Из этих инструментов строится каталог `load_tools`. Каждый MCP-инструмент шага (`McpSessionTool`) несёт заметку своего сервера, взятую из той же строки. Поэтому заметка попадает в каталог только вместе с хотя бы одним инструментом своего сервера (AC-02.2), меняется со следующего шага, ведь строка читается заново на каждом шаге (AC-01.2), и есть у агента любого вида, ведь каталог строит общий путь шага `BaseAgent` (AC-02.4). Отдельное чтение заметок при построении каталога не подошло: это второй список серверов со своей проверкой прав, который PRD исключает (Constraints). Поле заметки в общем чтении инструментов сервера (`McpTool`) не подошло: свойство сервера разошлось бы по всем, кто читает инструменты (страница сервера, аккаунты, проверка вызова), а нужно оно только каталогу.

#### KD-3: Строка сервера стоит перед его первым инструментом; у сервера без заметки строки нет

Строка сервера имеет вид `Server <имя> — <заметка>`, где имя — имя сервера в реестре, то же, что стоит внутри имён его инструментов. Реестр отдаёт серверы по имени, а инструменты одного сервера подряд, поэтому строка над группой однозначно относится к инструментам под ней. Текст заметки чистит та же функция `descriptionLine`, что строки инструментов: переносы и повторные пробелы становятся одним пробелом (AC-02.1), и заметка не может создать строку, похожую на строку инструмента. У сервера без заметки каталог не меняется ни в одном знаке (AC-02.3), правило над каталогом тоже остаётся прежним, поэтому кэш начала запроса сбрасывает только смена заметки (NFR-01). Так расширяется формат каталога из [deferred-tools design-agents.md](../deferred-tools/design-agents.md) KD-5: строки инструментов и их порядок те же. Пояснение строк сервера в правиле `load_tools` не добавлено: оно изменило бы каталог у всех агентов, а строка «Server tracker — …» понятна без пояснения.

#### KD-4: Заметку пишут существующие маршруты реестра, и аудит берёт её из того же «было/стало»

Поле `note` добавлено в тело регистрации, в тело `PATCH` сервера и в ответ `McpServerView`. Новых маршрутов нет: отдельный маршрут заметки стал бы вторым путём записи сервера со своим аудитом. `PATCH` с одной заметкой не обращается к MCP-серверу и проходит у сервера любого режима и статуса, потому что заметка не меняет доступ к серверу. Запись реестра уже возвращает «было» и «стало» сервера, а контроллер пишет их в аудит как `admin_change`. В это состояние теперь входит заметка, поэтому её изменение попадает в аудит без нового кода в контроллере (AC-01.4). Существующие вызывающие не меняются: поле в телах необязательно, а ответ только получает новое поле.

#### KD-5: В вебе заметка — поле формы регистрации и отдельный блок на странице сервера

Блок заметки на странице сервера — своя форма с кнопкой «Сохранить», устроенная как форма общего токена, но показанная у сервера любого режима (PRD, Won't Have). В отличие от токена, заметку можно прочитать, поэтому поле открывается с сохранённым текстом, а «Сохранить» доступна, только когда текст отличается от сохранённого. После сохранения страница читает сервер заново, как после любого другого изменения на ней. Поле многострочное: администратор может писать абзацами, а каталог соберёт их в одну строку. Предел длины проверяет правило формы в браузере по той же константе `contracts`, что схема тела, и сообщение называет предел; API повторяет ту же проверку для запроса в обход формы (AC-01.3).

## Terms

Термины «MCP-сервер», «реестр», «шаг агента», «каталог» и «заметка сервера» — как в [PRD](./prd.md#terms).

- **Строка сервера** — строка каталога с именем сервера и его заметкой, стоящая перед строками его инструментов (KD-3).
- **MCP-инструменты шага** — MCP-инструменты, которые реестр разрешил сотруднику на текущем шаге; из них строится каталог.
- **Аудит** — журнал изменений, которые администратор делает в панели. Изменение сервера пишется в нём записью `admin_change` с состоянием сервера до и после.

## Part

- **Prerequisite ADRs**: [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md) (реестр MCP в пакете `agents`), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) (права через `AccessGate`), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база и модули NestJS).

**Out of scope**

- Права, фильтр реестра и набор MCP-инструментов шага остаются как есть: заметка только едет вместе с ними.
- Строки инструментов каталога, их порядок, правило над каталогом и показ загруженных схем остаются как есть.
- Заметка не появляется в списке серверов панели (`McpServerSummary`), в подключениях сотрудника, в выборе серверов редактора агента и в карточке версии у тренера (PRD, Won't Have).
- Описание `run_code` и проверка его вызовов MCP остаются как есть, хотя его набор MCP-инструментов строится той же функцией и тоже несёт заметку.
- Два администратора, которые правят заметку одновременно, не мешают друг другу: сохраняется последняя запись, а аудит показывает обе.

**Constraints**

- Заметка — поле существующей записи сервера (PRD, Constraints): колонка `mcp_servers` (KD-1).
- Модель видит заметку только в каталоге `load_tools`, без отдельного блока промпта (PRD, Constraints): строка сервера в каталоге (KD-2, KD-3).
- Новой страницы нет, изменение пишет тот же аудит сервера (PRD, Constraints): поле в форме регистрации, блок на странице сервера (KD-5) и «было/стало» реестра (KD-4).
- Схема базы меняется новой колонкой: миграция схемы генерируется заново, а база разработки пересоздаётся без переноса строк, по правилу `packages/db`.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Таблица `mcp_servers` и `McpServersRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | колонка `note`; изменяемые поля сервера включают заметку (KD-1) |
| `McpRegistry` — запись и вид сервера | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | пишет заметку при регистрации и в `PATCH`, кладёт её в `McpServerView` и в «было/стало» (KD-4) |
| `AdminMcpServersController` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | reused | маршруты и аудит без изменений; тела проверяют схемы `contracts` |
| `ToolRegistry` — MCP-инструменты шага | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | `McpSessionTool` несёт заметку своего сервера (KD-2) |
| `load_tools` — каталог | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | строка сервера перед его инструментами (KD-3) |
| Блок заметки на странице сервера | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | своя форма страницы, как форма общего токена; та форма пишет только секрет и не показывает значение, поэтому её нельзя переиспользовать (KD-5) |
| Форма регистрации и правило формы | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | поле заметки и проверка предела по константе `contracts` |
| Тексты блока и поля (`admin.json`, `en` и `ru`) | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | подпись поля, подсказка, сообщение о пределе |

## Acceptance Criteria

DC-n ниже — критерии этого документа; они уточняют критерии PRD.

### FR-01: Заметка на сервере

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4
- Когда администратор сохраняет заметку из одних пробелов и переносов, сервер остаётся без заметки, и блок показывает пустое поле (DC-1).
- Предел длины считается по тексту без начальных и конечных пробелов (DC-2).
- Когда администратор сохраняет заметку у сервера с личным OAuth, который ждёт аккаунта администратора, или у выключенного сервера, сохранение проходит без обращения к MCP-серверу, а статус сервера не меняется (DC-3).

### FR-02: Заметка в каталоге

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4
- Строка сервера имеет вид `Server <имя> — <заметка>` и стоит сразу перед первой строкой инструментов своего сервера (DC-4).

## Design

### Architecture (C1–C4)

#### C2 · Containers

Схема показывает путь заметки: администратор сохраняет её через веб в базу, а шаг агента в `api` читает её из базы вместе с инструментами и отправляет модели в каталоге.

```mermaid
---
title: "C2 · Containers — путь заметки"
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
    @keyframes lit_msn_c2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_msn_c2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ администратор<br/>пишет заметку"])
    subgraph aos["Overture OS"]
        web["1 · web<br/>страница сервера"]
        api["2 · api<br/>реестр и шаг агента"]
        db[("3 · Postgres<br/>mcp_servers")]
    end
    llm(["провайдер модели"])
    entry --> web
    web e1@-->|"сохранить заметку"| api
    api e2@-->|"записать заметку"| db
    db e3@-->|"серверы и заметки"| api
    api e4@-->|"каталог в запросе"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c2 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c2 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c2 4.8s linear 3.6s infinite
    class entry entry
    class web,api,db changed
    class llm unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
    style aos fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Запись и чтение заметки не связаны ничем, кроме строки сервера в базе: шаг агента не получает сигнала об изменении, он просто читает строку на каждом шаге.

#### C3 · Components: api

**api — администратор сохраняет заметку**

```mermaid
---
title: "C3 · Components — api, запись заметки"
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
    @keyframes lit_msn_c3w{0%,15%{stroke:#991b1b;stroke-width:6px}16.667%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST или PATCH сервера<br/>с заметкой"])
    subgraph apibox["api"]
        ctl["1 · AdminMcpServersController<br/>проверяет тело"]
        reg["2 · McpRegistry<br/>пишет сервер, отдаёт было и стало"]
        repo["3 · McpServersRepository<br/>строка сервера"]
        audit["4 · AuditLog<br/>admin_change"]
    end
    db[("Postgres<br/>mcp_servers, аудит")]
    entry --> ctl
    ctl e1@-->|"заметка"| reg
    reg e2@-->|"поля сервера"| repo
    repo e3@-->|"запись строки"| db
    reg e4@-->|"было и стало"| ctl
    ctl e5@-->|"было и стало"| audit
    audit e6@-->|"запись аудита"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_c3w 7.2s linear 6s infinite
    class entry entry
    class reg,repo,db changed
    class ctl,audit unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    style apibox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Контроллер не меняется: заметку проверяют схемы тел из `contracts`, а аудит получает её в «было/стало» от `McpRegistry` (KD-4). `McpRegistry` при регистрации кладёт заметку в новую строку, а в `PATCH` передаёт её репозиторию вместе с остальными полями; проверка сервера и проверка списка инструментов срабатывают только на поля, которые их требуют, — токен и включение.

**api — шаг агента собирает каталог**

```mermaid
---
title: "C3 · Components — api, каталог шага"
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
    @keyframes litr_msn_c3r{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.667%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента"])
    subgraph apibox["api"]
        turn["1 · assembleTurnTools<br/>инструменты хода"]
        reg["2 · ToolRegistry<br/>разрешённые MCP-инструменты"]
        step["3 · stepToolsOf<br/>инструменты шага"]
        load["4 · load_tools<br/>каталог со строками серверов"]
    end
    db[("Postgres<br/>mcp_servers")]
    llm(["провайдер модели"])
    entry --> turn
    turn e1@-->|"владелец и определение"| reg
    reg e2@-->|"строки серверов"| db
    db e3@-->|"инструменты и заметки"| reg
    reg e4@-->|"инструменты с заметкой"| step
    step e5@-->|"MCP-инструменты шага"| load
    load e6@-->|"каталог в запросе"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_msn_c3r 7.2s linear 6s infinite
    class entry entry
    class reg,load,db changed
    class turn,step,llm unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    style apibox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`ToolRegistry` строит MCP-инструменты шага из строк серверов, оставляя разрешённые, и кладёт в каждый инструмент заметку его сервера (KD-2). `load_tools` идёт по инструментам по порядку и перед первым инструментом каждого сервера с непустой заметкой ставит строку сервера (KD-3). Шаг модели отправляет описание `load_tools` с каталогом провайдеру, как и любое другое описание инструмента.

#### C3 · Components: web

**web — администратор правит заметку на странице сервера**

```mermaid
---
title: "C3 · Components — web, блок заметки"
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
    @keyframes lit_msn_webp{0%,30%{stroke:#991b1b;stroke-width:6px}33.333%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ администратор правит заметку"])
    subgraph webbox["web"]
        page["ServerPage<br/>страница сервера"]
        note["1 · блок заметки<br/>текст и «Сохранить»"]
        client["2 · adminApi<br/>клиент API"]
    end
    api["3 · api"]
    entry --> page
    page -->|"сохранённая заметка"| note
    note e1@-->|"новая заметка"| client
    client e2@-->|"PATCH сервера"| api
    api e3@-->|"McpServerView"| client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webp 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webp 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webp 3.6s linear 2.4s infinite
    class entry entry
    class page changed
    class note new
    class client,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

**web — администратор регистрирует сервер с заметкой**

```mermaid
---
title: "C3 · Components — web, регистрация с заметкой"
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
    @keyframes lit_msn_webr{0%,30%{stroke:#991b1b;stroke-width:6px}33.333%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ администратор регистрирует сервер"])
    subgraph webbox["web"]
        regf["1 · RegisterServerForm<br/>поле заметки"]
        client["2 · adminApi<br/>клиент API"]
    end
    api["3 · api"]
    entry --> regf
    regf e1@-->|"заметка в регистрации"| client
    client e2@-->|"POST сервера"| api
    api e3@-->|"McpServerView"| client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webr 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webr 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_msn_webr 3.6s linear 2.4s infinite
    class entry entry
    class regf changed
    class client,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`ServerPage` ставит блок заметки под формой общего токена и передаёт ему сохранённый текст из `McpServerView`; после сохранения страница читает сервер заново. Блок и форма регистрации проверяют предел правилом формы до отправки. Клиент `adminApi` не меняется: тела и ответ он берёт из схем `contracts`.

### Runtime Flows

#### Flow 1: Администратор сохраняет заметку на странице сервера

**Starts when:** администратор меняет или стирает текст в блоке заметки и нажимает «Сохранить», for AC-01.2, AC-01.3, AC-01.4. Регистрация с заметкой (AC-01.1) идёт тем же путём через `POST`.

```mermaid
---
title: "Flow 1 — сохранение заметки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_msn_f1{0%,15%{stroke:#991b1b;stroke-width:6px}16.667%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_msn_f1 7.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_msn_f1 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_msn_f1 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_msn_f1 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_msn_f1 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_msn_f1 7.2s linear 6s infinite}
---
sequenceDiagram
    actor Admin as Администратор
    box web
        participant Web as Страница сервера
    end
    box api
        participant API as Реестр
    end
    participant DB@{ "type": "database" } as Postgres
    Admin->>Web: текст заметки и «Сохранить»
    alt текст длиннее предела
        Web-->>Admin: сообщение с пределом, прежняя заметка на месте
    else текст в пределе
        Web->>API: PATCH сервера с note
        API->>DB: записать заметку
        Note over API,DB: новая заметка и admin_change
        API-->>Web: McpServerView с новой заметкой
        Web-->>Admin: блок показывает новый текст
    end
```

Запрос в обход формы с текстом длиннее предела API отклоняет ответом 400 `VALIDATION_FAILED` до записи, и прежняя заметка остаётся. Запись строки и запись аудита идут друг за другом, как у любого изменения сервера.

#### Flow 2: Шаг агента отправляет модели каталог с заметками

**Starts when:** шаг агента любого вида готовит запрос к модели, for AC-02.1, AC-02.2, AC-02.3, AC-02.4.

```mermaid
---
title: "Flow 2 — каталог с заметками"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_msn_f2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_msn_f2 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_msn_f2 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_msn_f2 6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_msn_f2 6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_msn_f2 6s linear 4.8s infinite}
---
sequenceDiagram
    box api
        participant Step as Шаг агента
        participant Reg as ToolRegistry
    end
    participant DB@{ "type": "database" } as Postgres
    participant LLM as Провайдер модели
    Step->>Reg: инструменты владельца по определению
    Reg->>DB: прочитать серверы определения
    Note over Reg,DB: строки серверов с инструментами и заметками
    Reg-->>Step: разрешённые MCP-инструменты с заметкой сервера
    Note over Step: каталог load_tools со строкой сервера перед его инструментами
    Step->>LLM: запрос с описанием load_tools
    LLM-->>Step: ответ модели
```

Если на шаге не разрешён ни один инструмент сервера, реестр не отдаёт ни одного его инструмента, и строке сервера не к чему встать (AC-02.2). Ничего из этого не сохраняется: каталог строится заново на каждом шаге.

### Contract Definitions

Маршруты реестра описаны в [design-mcp-connect.md](../enterprise-access/design-mcp-connect.md#contract-definitions); эта часть добавляет к ним заметку.

- **`POST /api/admin/mcp-servers`** — принимает при любом `mode` необязательное поле `note`. Начальные и конечные пробелы схема снимает; после этого текст длиннее 500 знаков (AC-01.3) даёт 400 `VALIDATION_FAILED`, и сервер не регистрируется. Без поля или с пустым текстом сервер регистрируется без заметки. Остальное — как в design-mcp-connect.
- **`PATCH /api/admin/mcp-servers/:name`** — принимает необязательное поле `note` с тем же правилом; тело должно нести хотя бы одно из полей `enabled`, `sharedToken`, `note`. Пустой текст стирает заметку. Тело только с `note` не обращается к MCP-серверу и проходит у сервера любого режима и статуса (DC-3). Текст длиннее предела даёт 400 `VALIDATION_FAILED`, и сохранённая заметка не меняется. Returns `McpServerView`; 404 `MCP_SERVER_NOT_FOUND`, остальные отказы — как в design-mcp-connect.
- **Запись аудита изменения сервера** — `admin_change` с `objectType` `mcp_server`: «было» и «стало» несут поле `note` с текстом заметки, пустым, когда заметки нет.
- **Описание `load_tools`** — правило и строки инструментов те же, что в [deferred-tools design-agents.md](../deferred-tools/design-agents.md#contract-definitions). Перед первой строкой инструментов сервера с непустой заметкой стоит строка `Server <имя> — <заметка>`, где переносы и повторные пробелы заметки заменены одним пробелом (DC-4).

**McpServerView** — к полям из design-mcp-connect добавляется:

- `note` — заметка сервера, как её сохранил администратор (с переносами строк); пустая строка, когда заметки нет.

Предел длины — одна константа `contracts`: её читают схемы тел и правило формы веба.

### Data Model

Таблица `mcp_servers` получает колонку `note`: текст без null, по умолчанию пустой (KD-1). Других таблиц и связей часть не добавляет. Миграция схемы генерируется заново; база разработки пересоздаётся, строки не переносятся.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Заметку пишут только маршруты `/api/admin/mcp-servers`, закрытые `AdminOnly`. Модель видит заметку только вместе с разрешёнными на шаге инструментами её сервера, поэтому заметка не раскрывает сотруднику без права, какие ещё системы подключены (UC-3, AC-02.2).
- **Input Validation**: схема тела в `contracts` снимает пробелы по краям и ограничивает длину. Текст заметки попадает в каталог через `descriptionLine` одной строкой, поэтому заметка не может подделать строку инструмента или правило каталога. Сам текст — указание доверенного администратора модели; его смысл платформа не проверяет.
- **Sensitive Data Handling**: заметка не секрет. Полный текст хранит аудит; журнал записи сервера пишет, менялась ли заметка и её длину, без текста.

## Risks and Mitigation

- **Модель не учитывает заметку и выбирает инструмент по имени** — главный риск PRD (Assumptions and Risks). Заметка стоит прямо над инструментами своего сервера, где модель читает их имена (KD-3); живой прогон покажет, меняет ли она выбор.
- **Устаревшая заметка уводит агента не в тот источник** — риск PRD. Исправленная заметка действует со следующего шага (KD-2), а аудит показывает, кто и когда её менял.
- **Заметки удлиняют каждый запрос** — до предела AC-01.3 на каждый сервер с разрешёнными инструментами. Кэш начала запроса сбрасывается только сменой заметки (KD-3).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-06 | Чистка от устаревших описаний |
