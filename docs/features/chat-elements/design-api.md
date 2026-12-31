# Элементы чата — дизайн части `api`

**Status:** На утверждении · **Date:** 2026-12-12 · **PRD:** [prd.md](./prd.md) · **UXRD:** none · **Depends on:** nothing

## Snapshot

**Overview.** Когда MCP-сервер возвращает в ответе ссылки на страницы и картинки, шаг инструментов агента разбирает их отдельно от текста. Ссылки становятся источниками вызова под номерами, которые идут подряд через весь ход агента; модель читает их строками «номер, название, адрес», а экран получает их списком у результата вызова. Каждую картинку не больше предела файла коммит шага сохраняет файлом беседы, и модель вместо байтов читает строку о файле или о том, что картинка не сохранена. Ответ модели запоминает время своего первого токена. Вид беседы сообщает заполнение истории главного агента, его порог сжатия и стоимость всего дерева беседы, а поиск по беседам принимает одну беседу.

- **Не меняется**: путь отправки сообщения, очередь, прерывание и повтор; события живого потока; MCP-вызовы из скриптов `run_code` получают ответ сервера, как сейчас.
- **Главный риск**: модель класса Haiku ставит номер источника не к тому утверждению или не ставит вовсе; сервер это не проверяет ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Источник — запись списка `sources` у результата вызова; строки для модели собирает показ истории модели

Источник берётся из блока `resource_link` ответа MCP-сервера: у такого блока есть адрес `uri`, имя `name` и необязательный заголовок `title` (типы `@modelcontextprotocol/core` 2.4.0). Шаг инструментов кладёт источники вызова в новое поле `sources` записи `tool_result`: номер, название (`title`, без него `name`) и адрес, всё после маски секретов. Текст результата ссылок не содержит. Строки «`[n] название — адрес`» модель читает в конце результата: их дописывает сборщик сообщений провайдера (`buildProviderMessages`) при каждом показе истории модели. Так ссылка хранится в одном месте, экран получает её структурой, а обрезка старых результатов после сжатия (context-compaction KD-5) не срезает список, потому что строки дописываются после обрезки. Если бы строки лежали в тексте результата, экрану пришлось бы разбирать текст, а обрезка могла бы срезать конец списка.

Ссылку на источник модель ставит по общему правилу работы агентов (`CORE_AGENT_POLICY`). Его фраза «ссылаться на источники важных утверждений» заменяется одной фразой: после утверждения ставить номер источника в квадратных скобках и брать номера только из результатов своих вызовов этого хода (AC-01.4). Вторую фразу о том же правило не получает.

#### KD-2: Номера раздаёт цикл шага инструментов до коммита; ход начинается после конца прошлого хода в истории

Ход в истории агента — записи после конца его прошлого хода. Конец хода — ответ модели без вызовов инструментов или событие `interrupted`, `stopped` или `failed`, смотря что позже: прерывание до первого текста и сбой ответа не пишут. Обрезанный ответ, за которым идёт запись `notice` с полем `goesOn: true` — просьба беседы продолжить ([agent-harness](../agent-harness/design-core.md#key-decisions), KD-3), — хода не кончает, и номера источников идут дальше через продолжение. Эти записи лежат в самой истории, поэтому отдельного счётчика ходов не нужно.

Правило конца хода — одна чистая функция `endsTurn` в `@overture-os/contracts` рядом с `HistoryEntrySchema` ([pure-decision.md](../../code-system/patterns/pure-decision.md); вход и выход — в [Contract Definitions](#contract-definitions)). Её зовут шаг инструментов и лента экрана (`settledFeed`, [design-web.md](./design-web.md), KD-1), и своей копии правила нет ни у одной стороны. Копия в шаге разошлась бы с экраном при первой правке, и метки повели бы не к тем источникам. Шаг находит в видимой истории, которую он уже прочитал, последнюю запись, для которой `endsTurn` истинна; вызовы ответов после неё — вызовы текущего хода.

Первый номер вызова в шаге равен числу источников у закрытых вызовов текущего хода (`state.calls` — свёрнутые вызовы видимой истории) плюс один. Дальше цикл шага прибавляет источники каждого вызова в порядке вызовов, сразу после того как вызов исполнен. Этот способ записан паттерном [folded-call-count.md](../../code-system/patterns/folded-call-count.md).

Номер нельзя раздавать в закрытии вызова внутри коммита: коммит может повториться целиком, когда запись инструмента внутри него сломала транзакцию ([data-model design-runtime.md](../data-model/design-runtime.md), KD-6), и счётчик сдвинулся бы дважды. Вызовы одного шага не сталкиваются: все MCP-вызовы шаг исполняет по очереди в одном цикле, а подтверждённый вызов закрывает шаг сразу после себя, и следующий шаг видит его источники в истории. Своя история и свой счёт есть у каждого агента, поэтому источники сабагента не входят в нумерацию родителя (AC-01.5). Отдельный счётчик в таблице не нужен: число источников хода выводится из истории, которую шаг уже прочитал. Новый ход, в том числе разбуженный отчётом сабагента, начинает счёт заново (AC-01.2).

Сжатие истории посреди хода прячет от шага ранние вызовы этого хода, и счёт начинается заново с видимой части. Тогда в одном ходе могут оказаться два источника с одним номером. Экран читает метку как ближайший предыдущий источник с этим номером в том же ходе: этот источник модель и видела последним.

#### KD-3: Байты картинок едут от внешнего вызова до коммита шага, а файлы пишет закрытие вызова

MCP-вызов идёт вне транзакции, а его результат шаг записывает в коммите (`closeExecuted`). Картинка из ответа сервера едет в исполнении вызова (`ToolExecution`) байтами вместе с типом, который назвал сервер. Закрытие вызова в коммите сохраняет каждую картинку файлом беседы через `ConversationFiles`: вид и тип файла определяются по байтам, как у загрузки сотрудника, а файл добавлен агентом вызова. Первая сохранённая картинка становится файлом вызова (`tool_result.file`). Строку о каждой картинке закрытие дописывает в текст результата, потому что id файла появляется только при записи.

Картинки ответа ограничены только размером. Каждая пишется под тем же пределом `file_settings.maxFileMb`, что и файл инструмента `save_file`, и предел читается при каждой записи. Картинку больше предела закрытие не пишет, и на её месте модель и сотрудник читают строку «`Image N: <type>, <bytes> bytes, not saved: larger than the file limit of X MB.`» (AC-02.3). Число картинок в ответе не ограничено.

Файл нельзя писать в момент вызова: шаг, прерванный или отвергнутый runtime после вызова, ничего не пишет, и файлы остались бы без ссылки на них. Так же уже едет полный результат вызова для чтения по частям (`stored`, [design-code-execution.md](../code-execution/design-code-execution.md), KD-5); второе применение записано паттерном [outside-result-in-commit.md](../../code-system/patterns/outside-result-in-commit.md).

Ссылки и картинки разбираются только у прямого вызова модели. Скрипт `run_code` получает ответ сервера целиком, как сейчас ([design-code-execution.md](../code-execution/design-code-execution.md), script API). Полный результат прямого вызова (`stored`) строится из того же текста без картинок и ссылок, поэтому чтение результата по частям не возвращает модели байты картинки.

#### KD-4: Время первого токена ставит `ModelClient` в удержанном состоянии вызова, и его берут и ответ, и частичный ответ

Первый токен — первый кусок ответа модели любого вида: текст, рассуждение или аргументы вызова инструмента (PRD, Terms). `ModelClient` уже держит для каждого вызова шага модели его текст по задаче (`textOf`), чтобы прерывание сохранило частичный ответ ([runtime-fixes design-steps.md](../runtime-fixes/design-steps.md), KD-1). Рядом с текстом он запоминает системное время первого куска (`new Date()`). Ответ модели (`ModelAnswer`) несёт это время, шаг модели пишет его в запись `model_answer`, а крючок частичного ответа берёт его вместе с текстом. Отдельной колонки и таблицы нет: время — поле содержимого ответа, и после перезагрузки страницы оно то же (AC-12.1). Вызов, упавший до первого куска, ответа не пишет (AC-12.2). Вызов сжатия не удерживается и ответа `model_answer` не пишет.

#### KD-5: Заполнение, порог и стоимость — поля `chat` вида беседы, прочитанные вместе с остальными чтениями вида

Отдельного маршрута нет: экран уже перечитывает вид беседы после конца хода и после смены модели. Заполнение — входные токены последнего вызова главного агента после последнего сжатия (`conversations.last_input_tokens`, которое сжатие очищает до следующего вызова, context-compaction KD-7); строка беседы уже прочитана видом. Порог считает одно правило `compactionThreshold` пакета `agents`: оно выносится во вход пакета, и `apps/api` зовёт его с окном контекста модели следующего хода (`AccessService.findModel`: окно есть только у чат-модели, иначе `null`). Копия правила в `apps/api` разошлась бы с порогом шага при первой правке. Модель — модель следующего хода (`nextTurnOf`), то есть выбранная сейчас (AC-03.4). Шаг агента берёт порог по модели сессии, и до первого шага нового хода обе модели совпадают.

Стоимость — существующая сумма журнала токенов по корню дерева (`RuntimeModelCallsRepository.sumTree`): в неё входят вызовы главного агента и всех задач с тем же корнем любой глубины (AC-03.3). Сумма идёт в первую группу параллельных чтений вида, окно контекста — во вторую, потому что ему нужна модель из строки беседы. Новых обращений к базе подряд вид не получает (NFR-03).

#### KD-6: Поиск по одной беседе — необязательный `threadId` у `GET /api/search`

Поиск по всем беседам уже находит заголовок, сообщения и результаты вызовов и знает беседу каждого места. Параметр `threadId` оставляет только места самой этой беседы: её заголовок и записи истории её главного агента. Места бесед сабагентов не входят, даже если корень тот же (AC-13.2). Чужая или удалённая беседа даёт пустой ответ тем же условием владельца, что и сейчас (AC-13.3). Ответ остаётся страницами по курсору, а поле с общим числом совпадений не добавляется: в одной беседе экран получает все совпадения, читая страницы до конца, и число считает сам. Так сделан и `threadId` у `GET /api/prompts` (composer-context).

## Terms

- **Шаг инструментов** — шаг агента, который исполняет вызовы инструментов из последнего ответа модели и пишет их результаты одним коммитом.
- **Закрытие вызова** — запись результата вызова (`tool_result`) в коммите шага.
- **Видимая история** — записи истории агента, которые модель видит: после последнего сжатия.
- **Ход в истории** — записи истории агента после конца его прошлого хода: ответа без вызовов инструментов или события `interrupted`, `stopped` или `failed`. Конец хода определяет функция `endsTurn`; обрезанный ответ, за которым идёт `notice` с `goesOn: true`, ход не кончает (KD-2).
- **Источник** — ссылка из блока `resource_link` ответа MCP-сервера с номером в ходе (KD-1).
- **Вид беседы** — ответ `GET /api/threads/:threadId/history`: состояние беседы, окно истории и связанные данные; в PRD это «сведения беседы».
- **Журнал токенов** — таблица `runtime_model_calls`: строка на каждый вызов модели с его стоимостью.

## Part

- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md) (runtime — владелец задач и коммита шага), [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md) (MCP живёт в `agents`), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) (каталог моделей и окно контекста), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов)

**Out of scope**

- Экран: метки ссылок, карточка картинки, индикатор заполнения, стоимость, предупреждение о квоте, время хода, поиск в беседе и остальные FR части `web`.
- MCP-вызов из скрипта `run_code`: скрипт получает ответ сервера целиком, с картинками и ссылками в тексте, как сейчас.
- Блоки ответа MCP, кроме текста, ссылок и картинок (`resource`, `audio`): модель читает их, как сейчас.
- Отдельная колонка или таблица для источников, первого токена или стоимости.
- Остаток квоты: экран берёт его из `GET /api/access/models` (enterprise-access FR-23).
- Модель не получает саму картинку (PRD, Won't Have).

**Constraints**

- **Нет новых событий живого потока.** Заполнение, порог и стоимость обновляются, когда экран перечитывает вид беседы (KD-5).
- **Бюджет чтения вида (NFR-03).** Стоимость и окно контекста идут в существующие группы параллельных чтений вида; сумма журнала идёт по индексам корня задач и задачи вызова (KD-5).
- **Бюджет поиска (NFR-04).** Параметр `threadId` только сужает существующий запрос, индексы те же.
- **Схема без переноса данных.** Новые поля лежат в содержимом записей истории; базы разработки и тестов пересоздаются, старые строки и старые файлы выгрузки не читаются.
- **Тесты.** Интеграционные и E2E-тесты фичи пишутся после проверки в браузере. В той же фазе, что меняет контракт, исполнитель находит поиском по папкам тестов и чинит существующие тесты, которые строят записи `tool_result` и `model_answer` или блок `chat` вида беседы: фикстуры и интеграционные тесты веба (`apps/web/src/test`), интеграционные тесты `apps/api/test` и `packages/agents/test`. Юнит-тесты, которые меняются вместе с кодом: правило конца хода `endsTurn`, разбор ответа MCP, `ModelClient`, общее правило агентов, сборщик сообщений провайдера, вид беседы.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Нумерация источников в шаге инструментов | [folded-call-count.md](../../code-system/patterns/folded-call-count.md) — новый паттерн, KD-2 | new | счёт по свёрнутым вызовам; поле в таблице не нужно, число выводится из прочитанной истории |
| Правило конца хода `endsTurn` в `contracts` | [pure-decision.md](../../code-system/patterns/pure-decision.md), KD-2 | new | правило нужно шагу инструментов и `settledFeed` части `web` |
| Имена инструментов списка задач | — | extended | константы переезжают из `packages/agents` в `contracts`, как `MANAGE_TASK_TOOL`; по ним карточка плана части `web` находит вызовы (design-web.md, KD-2) |
| Картинки в файлы в закрытии вызова | [outside-result-in-commit.md](../../code-system/patterns/outside-result-in-commit.md) — новый паттерн, KD-3 | new | второй итог внешнего вызова после `stored`; пробовали запись при вызове — она оставляет файлы без ссылок |
| Запись картинки агентом в `ConversationFiles` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | операция записи байтов от агента с пределом; `save` пишет только текст, а `upload` не проверяет предел и не знает агента |
| Разбор ответа MCP прямого вызова `toOutcome` | — | extended | `toOutcome` отдаёт прямому вызову текст без ссылок и картинок и сами ссылки и картинки; путь скрипта прежний |
| Строки источников для модели | — | extended | `buildProviderMessages` дописывает строки после обрезки текста результата |
| Время первого токена | — | extended | удержанное состояние вызова в `ModelClient` рядом с текстом для `textOf` |
| Правило порога сжатия `compactionThreshold` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | reused | выносится во вход пакета `agents`; `apps/api` зовёт его, а не повторяет |
| Поля `chat` вида беседы | [port-module-split.md](../../code-system/patterns/port-module-split.md) | extended | `ConversationsService.view` читает сумму журнала и окно контекста вместе с остальными чтениями |
| Отбор поиска по беседе | [full-text-read.md](../../code-system/patterns/full-text-read.md) | extended | условие на беседу места в существующем запросе поиска |

Форма записей истории объявлена дважды: в `agents` для хранения и в `contracts` для экрана. Каждое новое поле объявляется в обеих, а ручное отображение `model_answer` для экрана (`toHistoryEntry`, `AgentHistoryEntry`) получает `firstTokenAt` явно. Это расхождение с правилом одного источника формы существовало до фичи, и часть его не исправляет.

## Acceptance Criteria

### FR-01: Источники под номерами хода

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6
- Если сервер вернул только ссылки, без текста, модель читает строки источников, а исход вызова — `success`.
- Если в одном ходе после сжатия видны два источника с одним номером, метка ответа относится к ближайшему предыдущему из них (KD-2).

### FR-02: Картинки из MCP — файлы беседы

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4, AC-02.5
- Полный результат прямого вызова, который модель читает по частям, не содержит байтов картинок.
- Если шаг отвергнут или прерван после вызова, ни один файл его картинок не записан.

### FR-03: Заполнение истории и стоимость в сведениях беседы

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4

### FR-12: Время первого токена шага

- From the PRD: AC-12.1, AC-12.2
- Частичный ответ, сохранённый при прерывании, несёт время первого токена своего вызова.

### FR-13: Поиск внутри одной беседы

- From the PRD: AC-13.1, AC-13.2, AC-13.3

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — источники, картинки и сведения беседы"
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
    @keyframes lit_cea2{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cea2{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник в беседе"])
    subgraph os["Overture OS"]
        web["web<br/>лента и поле сообщения"]
        api["api<br/>шаги агентов, вид, поиск"]
        pg[("Postgres<br/>история, файлы, журнал")]
    end
    llm(["провайдер модели"])
    mcp(["MCP-сервер"])
    entry --> web
    api e1@-->|"вызов модели"| llm
    llm e2@-->|"ответ, первый токен"| api
    api e3@-->|"вызов инструмента"| mcp
    mcp e4@-->|"ссылки, картинки"| api
    api e5@-->|"результат, файлы"| pg
    web e6@-->|"вид беседы, поиск"| api
    api e7@-->|"чтение"| pg
    pg e8@-->|"строки"| api
    api e9@-->|"сведения, совпадения"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cea2 10.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cea2 10.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cea2 10.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cea2 10.8s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cea2 10.8s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cea2 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cea2 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_cea2 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_cea2 10.8s linear 9.6s infinite
    class entry entry
    class api changed
    class web,pg,llm,mcp unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Меняется только `api`. Postgres получает новые поля в содержимом записей истории и новые файлы беседы, но не новые таблицы и колонки. Веб в этой части не меняется: новые поля он читает в части `web`.

#### C3 · Components: api

**api — MCP-вызов с источниками и картинками**

```mermaid
---
title: "C3 · Components — api, MCP-вызов с источниками и картинками"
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
    @keyframes lit_cec3a{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cec3a{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ответ модели с MCP-вызовом"])
    subgraph apiBox["api"]
        step["1 · runToolStep<br/>номера источников"]
        calls["2 · McpCalls.direct<br/>текст, ссылки, картинки"]
        close["3 · closeExecuted<br/>в коммите шага"]
        files["4 · ConversationFiles<br/>картинки с пределом"]
        records["5 · CallRecords<br/>tool_result с sources"]
        prov["6 · buildProviderMessages<br/>строки источников"]
    end
    mcp(["MCP-сервер"])
    pg[("Postgres")]
    llm(["провайдер модели"])
    entry --> step
    step e1@-->|"вызов"| calls
    calls e2@-->|"запрос"| mcp
    mcp e3@-->|"ответ"| calls
    calls e4@-->|"исполнение с байтами"| step
    step e5@-->|"закрытие"| close
    close e6@-->|"байты картинок"| files
    files e7@-->|"файлы"| pg
    close e8@-->|"результат"| records
    records e9@-->|"запись"| pg
    pg e10@-->|"история"| prov
    prov e11@-->|"результат с номерами"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 7.2s infinite
    classDef w8 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 8.4s infinite
    classDef w9 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3a 13.2s linear 9.6s infinite
    classDef r10 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3a 13.2s linear 10.8s infinite
    classDef r11 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3a 13.2s linear 12s infinite
    class entry entry
    class step,calls,close,files,records,prov changed
    class mcp,pg,llm unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    class e8 w8
    class e9 w9
    class e10 r10
    class e11 r11
```

- `McpCalls.direct` разбирает ответ сервера: текстовые блоки и прочие блоки, кроме ссылок и картинок, идут в текст, как сейчас; ссылки идут списком с названием и адресом после маски секретов, а картинки — байтами с типом, который назвал сервер. Полный результат для чтения по частям строится из того же текста.
- `runToolStep` раздаёт ссылкам номера по счёту хода, а начало хода находит функцией `endsTurn` из `contracts` (KD-2). В коммите он вызывает `closeExecuted` для каждого исполненного вызова — прямого, подтверждённого и отправленного по разрешению без карточки.
- `closeExecuted` сохраняет картинки через `ConversationFiles`, дописывает строки о них в текст результата и закрывает вызов через `CallRecords` с полями `sources` и `file`.
- `buildProviderMessages` дописывает строки источников после текста результата, уже обрезанного по правилу сжатия.

**api — первый токен ответа модели**

```mermaid
---
title: "C3 · Components — api, первый токен ответа модели"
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
    @keyframes lit_cec3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг модели агента"])
    subgraph apiBox["api"]
        step["1 · шаг модели<br/>запись ответа"]
        client["2 · ModelClient<br/>время первого куска"]
        hook["крючок частичного ответа<br/>при прерывании"]
    end
    llm(["провайдер модели"])
    pg[("Postgres")]
    entry --> step
    step e1@-->|"вызов"| client
    client e2@-->|"запрос"| llm
    llm e3@-->|"первый кусок"| client
    client e4@-->|"ответ и время"| step
    step e5@-->|"model_answer"| pg
    client e6@-->|"текст и время"| hook
    hook e7@-->|"частичный ответ"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_cec3b 8.4s linear 7.2s infinite
    class entry entry
    class step,client,hook changed
    class llm,pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

`ModelClient` замечает первый кусок любого вида — текст, рассуждение или аргументы вызова — и держит его время вместе с текстом вызова до конца вызова. Крючок частичного ответа при прерывании или остановке читает оба значения одним обращением, как сейчас читает текст.

**api — вид беседы со сведениями**

```mermaid
---
title: "C3 · Components — api, вид беседы со сведениями"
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
    @keyframes litr_cec3c{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET вида беседы"])
    subgraph apiBox["api"]
        svc["1 · ConversationsService.view<br/>две группы чтений"]
        sum["2 · RuntimeModelCallsRepository<br/>сумма по корню"]
        limits["3 · AccessService<br/>окно контекста"]
        rule["4 · compactionThreshold<br/>правило agents"]
    end
    pg[("Postgres")]
    entry --> svc
    svc e1@-->|"стоимость"| sum
    sum e2@-->|"журнал токенов"| pg
    svc e3@-->|"модель следующего хода"| limits
    limits e4@-->|"каталог моделей"| pg
    svc e5@-->|"окно"| rule
    rule e6@-->|"порог"| svc
    svc e7@-->|"chat с полями"| entry
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3c 8.4s linear 7.2s infinite
    class entry entry
    class svc,rule changed
    class sum,limits,pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

`ConversationsService.view` берёт сумму журнала в первой группе параллельных чтений, а окно контекста — во второй, после строки беседы с моделью следующего хода. Заполнение он берёт из той же строки беседы. `compactionThreshold` не меняется: правило только выходит во вход пакета `agents`. Сумму по корню уже читают обучение и ночной разбор, а окно контекста — шаг агента.

**api — поиск в одной беседе**

```mermaid
---
title: "C3 · Components — api, поиск в одной беседе"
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
    @keyframes litr_cec3d{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/search с threadId"])
    subgraph apiBox["api"]
        svc["1 · ConversationSearchService<br/>передаёт беседу"]
        repo["2 · ConversationSearchRepository<br/>места этой беседы"]
    end
    pg[("Postgres")]
    entry --> svc
    svc e1@-->|"запрос с беседой"| repo
    repo e2@-->|"полнотекстовый запрос"| pg
    pg e3@-->|"места"| repo
    repo e4@-->|"страница"| svc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3d 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3d 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3d 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cec3d 4.8s linear 3.6s infinite
    class entry entry
    class svc,repo changed
    class pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

Отбор стоит в общем условии страницы найденных мест, рядом с отбором архива, и держится и при повторе нестрогим запросом, когда строгий не нашёл ничего. Курсор не несёт беседу: экран передаёт `threadId` с каждой страницей.

### Runtime Flows

#### Flow 1: MCP-вызов вернул ссылки и картинки

**Starts when:** модель в ходе вызывает MCP-инструмент, for AC-01.1, AC-01.3, AC-01.6, AC-02.1, AC-02.2, AC-02.3, AC-02.4

```mermaid
---
title: "MCP-вызов со ссылками и картинками"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cef1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cef1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cef1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cef1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cef1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cef1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cef1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_cef1 10.8s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_cef1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_cef1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_cef1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant MCP as MCP-сервер
    participant LLM as провайдер модели
    LLM->>API: ответ с вызовом MCP-инструмента
    API->>MCP: вызов с данными сотрудника
    MCP-->>API: текст, две ссылки, картинка
    Note over API: ссылки получают номера хода, байты картинки едут в исполнении вызова
    API->>DB: коммит шага
    alt картинка не больше предела
        API->>DB: файл беседы, добавлен агентом
        Note over API,DB: tool_result с sources, file и строкой о файле
    else картинка больше предела
        API->>DB: tool_result со строкой о пределе
    end
    API->>LLM: текст, строка о картинке, строки источников
    E->>API: GET вида беседы
    API-->>E: запись tool_result с sources и file
```

Коммит шага пишет файлы и результат вызова одной транзакцией; шаг, который runtime отверг, не пишет ни того, ни другого. Ответ может нести любое число картинок, и каждая проходит проверку предела отдельно (KD-3). Модель читает результат так: текст сервера, строки о картинках, затем строки источников с номерами. После перезагрузки страницы вид беседы отдаёт те же `sources`, потому что номера лежат в записи результата (AC-01.6). Ответ без ссылок и картинок даёт пустой `sources`, `file` — `null`, и модель читает текст, как сейчас (AC-01.3).

#### Flow 2: Вид беседы со сведениями

**Starts when:** экран открывает беседу или перечитывает её вид после конца хода или смены модели, for AC-03.1, AC-03.2, AC-03.3, AC-03.4

```mermaid
---
title: "Вид беседы с заполнением, порогом и стоимостью"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cef2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cef2 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cef2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_cef2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cef2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET вида беседы
    API->>DB: беседа, окно истории, сумма журнала по корню
    Note over API,DB: первая группа параллельных чтений
    API->>DB: окно контекста модели следующего хода
    Note over API,DB: вторая группа, порог по правилу compactionThreshold
    API-->>E: chat с contextTokens, compactionThreshold, costUsd
```

До первого вызова модели у беседы нет входных токенов: `contextTokens` — `null`, а `costUsd` — `0` (AC-03.2). После сжатия `contextTokens` тоже `null` до следующего вызова, но `costUsd` уже больше нуля, поэтому экран отличает сжатую историю от пустой; как это показать, решает часть `web`. Модель без окна контекста в каталоге даёт порог правила для такой модели, как в шаге агента (context-window KD-3).

#### Flow 3: Поиск в одной беседе

**Starts when:** экран ищет текст в открытой беседе, for AC-13.1, AC-13.2, AC-13.3

```mermaid
---
title: "Поиск в одной беседе"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cef3{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cef3 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cef3 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cef3 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cef3 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/search с q и threadId
    API->>DB: поиск мест сотрудника только в этой беседе
    alt беседа сотрудника и живая
        Note over API,DB: заголовок и записи главного агента, без бесед сабагентов
        API-->>E: страница совпадений и nextCursor
    else чужая или удалённая беседа
        API-->>E: пустой список совпадений
    end
```

Ответ на чужую беседу не отличается от беседы без совпадений: условие владельца и живой беседы то же, что у поиска по всем беседам (schedules-search-memory FR-14). Следующую страницу экран просит с тем же `threadId` и курсором.

#### Flow 4: Время первого токена

**Starts when:** шаг модели агента вызывает модель, for AC-12.1, AC-12.2

```mermaid
---
title: "Время первого токена шага модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cef4{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cef4{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cef4 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cef4 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cef4 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cef4 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cef4 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cef4 7.2s linear 6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    API->>LLM: вызов модели шага
    LLM-->>API: первый кусок ответа
    Note over API: ModelClient запоминает время первого куска
    alt ответ дошёл до конца
        API->>DB: model_answer с firstTokenAt
    else сотрудник прервал ход
        API->>DB: частичный ответ с firstTokenAt
    end
    E->>API: GET вида беседы
    API-->>E: model_answer с firstTokenAt
```

Если вызов упал до первого куска, ответа нет, и времени нет (AC-12.2). Частичный ответ без текста не пишется, как сейчас, поэтому у каждой записи `model_answer` шага модели время есть.

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Формы объявлены в `@overture-os/contracts`.

- **`GET /api/threads/:threadId/history`** — вид беседы. В `chat` есть `contextTokens`, `compactionThreshold` и `costUsd`; в записях истории — поля ниже. Отказы прежние.
- **`GET /api/agents/:agentId/history`** — история агента для вкладки сабагента; записи несут те же поля, что в виде беседы (AC-04.4 части `web` читает здесь источники сабагента).
- **`GET /api/search`** — поиск по беседам сотрудника. Необязательный параметр `threadId` — id корневой беседы: ответ содержит только совпадения в заголовке этой беседы и в записях истории её главного агента. Ответ, страницы и курсор прежние; следующая страница просится с тем же `threadId`. Чужая, удалённая или несуществующая беседа даёт пустой `matches` и `nextCursor: null`, а не ошибку. Отказ `400 INVALID_CURSOR` прежний.

**Вид беседы `chat`: поля части**

- `contextTokens` — входные токены последнего вызова модели главного агента беседы после последнего сжатия; `null`, пока после начала беседы или после последнего сжатия не было вызова модели.
- `compactionThreshold` — порог сжатия в токенах для модели следующего хода (той же, что в `chat.model`), по правилу context-window FR-02.
- `costUsd` — стоимость беседы в долларах: сумма стоимостей всех вызовов моделей задач с этим корнем по журналу токенов, число не меньше нуля; `0`, пока вызовов не было.

**Запись `tool_result`: поле `sources`**

- `sources` — источники вызова по возрастанию номера; пустой список, когда их нет. Есть у каждой записи `tool_result`.
- `sources[].number` — целое от 1: номер источника в ходе агента. Номера идут подряд через все вызовы хода; ход — записи после последней записи, для которой `endsTurn` истинна, не считая обрезанного ответа, за которым идёт `notice` с `goesOn: true`. Если в одном ходе два источника с одним номером, метка ответа относится к ближайшему предыдущему (KD-2).
- `sources[].title` — название источника: заголовок ссылки, а без него её имя. Сервер передаёт его как текст, без разметки.
- `sources[].url` — адрес ссылки, как его дал MCP-сервер; сервер схему не проверяет, это делает экран (NFR-01).

**Запись `tool_result`: поле `file` у MCP-вызова**

- `file` — файл первой сохранённой картинки ответа MCP-сервера, сводка файла беседы (`FileSummary`); у вызова без сохранённой картинки — `null`. Остальные картинки — файлы беседы того же агента; их имена стоят в тексте результата.

**Запись `model_answer`: поле `firstTokenAt`**

- `firstTokenAt` — время первого куска ответа модели этого шага, ISO 8601 в UTC; `null` у ответа, для которого время не записано. Есть у ответа и у частичного ответа.

**Правило конца хода `endsTurn`** (`@overture-os/contracts`, рядом с `HistoryEntrySchema`)

- Вход — одна запись истории агента: и форма хранения из `agents`, и форма экрана `HistoryEntry` из `contracts`. Функция читает только `kind`, `content.toolCalls` у `model_answer` и `content.event` у `event`; тип входа — узкая форма из этих полей, поэтому обе формы проходят без отображения.
- Выход — `true` для `model_answer` с пустым `toolCalls` и для `event` с событием `interrupted`, `stopped` или `failed`; `false` для любой другой записи. Функция чистая и отказов не даёт.
- Зовут: шаг инструментов (`runToolStep`, KD-2) и лента экрана (`settledFeed`, design-web.md, KD-1).

**Имена инструментов списка задач**

- `TASK_CREATE_TOOL`, `TASK_UPDATE_TOOL`, `TASK_GET_TOOL`, `TASK_LIST_TOOL` и их список `TASK_LIST_TOOLS` лежат в `@overture-os/contracts`, как `MANAGE_TASK_TOOL`. Значения прежние: `task_create`, `task_update`, `task_get`, `task_list`.
- `packages/agents` берёт их оттуда: меняется только импорт, инструменты и поведение агентов прежние. Карточка плана части `web` находит вызовы по этим именам (design-web.md, KD-2).

**Модель видит** (тексты для модели на английском; формулировки — у реализации)

- Строки источников в конце результата вызова: номер в квадратных скобках, название и адрес каждого источника.
- Строку о каждой картинке: имя, вид и размер сохранённого файла, а для картинки больше предела — строку «`Image N: <type>, <bytes> bytes, not saved: larger than the file limit of X MB.`» (KD-3).
- Общее правило агентов: ставить номер источника в квадратных скобках после утверждения и брать номера только из результатов своих вызовов этого хода.

**Лог** (через логгер `common`)

- Запись о конце вызова инструмента получает число источников и число картинок.
- Закрытие вызова с картинками пишет одну запись: id вызова и агента, id сохранённых файлов, размеры и число картинок больше предела. Байты, адреса и названия источников в лог не идут.
- Запись об ответе модели получает время до первого куска.

### Data Model

- **`messages.content`** — у `tool_result` есть `sources`, у `model_answer` — `firstTokenAt`. Обе формы объявлены в `agents` и в `contracts`; каждое место, которое пишет такую запись, задаёт поле явно, поэтому пропуск ловит проверка типов.
- **`files`** — картинки из MCP-ответов пишутся как файлы беседы: владелец — владелец задачи, добавил — агент вызова. Новых колонок нет.
- Таблиц и колонок фича не добавляет. Базы разработки и тестов пересоздаются; файлы выгрузки бесед, сделанные до фичи, не импортируются.

### State Transitions and Invariants

**Invariants**

1. Номера источников в одном ходе агента идут подряд от 1 в порядке вызовов; номер вызова раздаётся до коммита и не меняется при его повторе.
2. Файл картинки из ответа MCP существует, только если записан результат вызова, который на него ссылается или называет его в тексте.
3. Ни текст результата, ни полный результат для чтения по частям не содержат байтов картинки из ответа MCP прямого вызова.
4. Порог в виде беседы и порог шага агента считает одно правило `compactionThreshold`.
5. Шаг инструментов и лента экрана узнают конец хода одной функцией `endsTurn`. Исключение шага инструментов для обрезанного ответа, за которым идёт `notice` с `goesOn: true`, ленте не нужно: уведомление не открывает новое сообщение.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. `threadId` поиска действует только внутри мест сотрудника сессии, поэтому чужая беседа даёт пустой ответ. Картинка — файл беседы владельца задачи: её видит только он (conversation-files AC-06.3).
- **Input Validation**: ответ MCP-сервера — чужие данные. Название и адрес источника проходят маску секретов и хранятся как текст; схему адреса проверяет экран (NFR-01). Каждая картинка проверяется по пределу размера файла `file_settings.maxFileMb`, а число картинок в ответе не ограничено (KD-3). Вид файла определяется по сигнатуре байтов, а не по типу, который назвал сервер; картинка без известной сигнатуры становится текстом или прочим файлом и отдаётся на скачивание как текст или поток байтов, а не выполняется (NFR-02). Имя файла строит сервер по правилу имён файлов.
- **Sensitive Data Handling**: лог пишет только id, размеры и счётчики; байты картинок, адреса и названия источников в лог не идут. Стоимость — данные владельца беседы.

## Risks and Mitigation

- **Модель ставит номер не к тому утверждению или не ставит его** — средняя вероятность для моделей класса Haiku. Сервер это не проверяет; правило агентов просит номер явно, а Success Criteria проверяют, что метки появляются.
- **Сжатие посреди хода даёт два источника с одним номером** — низкая вероятность: сжатие посреди хода редко. Метка относится к ближайшему предыдущему источнику с этим номером (KD-2).
- **Картинки ответа держат память процесса до коммита** — байты всех картинок одного ответа живут от вызова до коммита шага, а их число не ограничено. Вероятность низкая: шаги идут по одному в процессе ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)).
- **Сумма журнала на каждом чтении вида** — длинная беседа с глубокими агентами даёт много строк журнала. Сумма идёт по индексам корня задач и задачи вызова параллельно с другими чтениями (NFR-03). Если вид выйдет за бюджет, это видно по логу длительности маршрута.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-12 | Первая версия |
| 1.1 | 2026-12-12 | Правило конца хода — функция `endsTurn` в `contracts`, её зовут шаг инструментов и `toFeed`; имена инструментов списка задач — константы в `contracts` |
| 1.2 | 2026-12-12 | Картинки ответа MCP ограничены только пределом `file_settings.maxFileMb`, как у `save_file`; строка о несохранённой картинке задана; число картинок не ограничено (решение владельца) |
| 1.3 | 2026-12-13 | По chat-aui-model: история сабагента читает его страница (Contract Definitions) |
| 1.4 | 2026-12-13 | Окно модели следующего хода экран берёт из `AccessService.findModel` |
| 1.5 | 2026-12-23 | По коду: `endsTurn` на экране зовёт `settledFeed` (KD-2, Building-block Inventory, Contract Definitions) |
| 1.6 | 2026-12-24 | Обрезанный ответ, который беседа продолжает, не кончает ход: номера источников идут дальше; такое уведомление узнаётся по полю `goesOn` (KD-2, Terms, Contract Definitions, Invariants) |
| 1.7 | 2026-12-26 | По коду: историю сабагента читает его вкладка правой панели |
| 1.8 | 2026-12-30 | Нумерация источников описана без сравнения с правилом повтора вызовов |
| 1.9 | 2026-12-31 | По коду: время первого токена — системное (KD-4) |
| 1.10 | 2026-12-31 | По коду: проверки поиска среди тестов нет |
