# Формы в чате — Design Document

**Status:** Approved · **Date:** 2026-12-12 · **PRD:** нет, требования и критерии — в этом документе · **UXRD:** нет; вид карточки задаст спецификация дизайн-системы · **Depends on:** [feed-widget.md](../../code-system/patterns/feed-widget.md) (записи инструментов по имени, класс `answer`, строитель `Toolkit`), [feed-widgets design-web.md](../feed-widgets/design-web.md#contract-definitions) (KD-1, KD-5)

## Snapshot

**Overview.** Сегодня агент спрашивает сотрудника только вариантами ответа: `ask_user` показывает до четырёх вопросов с двумя–четырьмя вариантами и полем «Другое». Эта часть превращает вопрос в форму: шаг формы — вопрос с вариантами или группа полей (текст, многострочный текст, число, дата, список, флажок), с значениями по умолчанию и обязательными полями. Форму собирает модель тем же инструментом `ask_user`, а сотрудник отвечает той же карточкой в стопке ожидания над полем ввода и тем же маршрутом решения. Ту же форму получает MCP-сервер: его запрос данных посреди вызова (elicitation) становится карточкой, и ответ уходит серверу. Наконец, инструмент MCP с собственным интерфейсом (MCP App) показывает в ленте виджет сервера в изолированной рамке, и виджет зовёт инструменты сервера через наш API по правам сотрудника.

- **Не меняется**: механизм ожидания человека (вопрос — задача `runtime.question`, ответ — `POST /api/decisions/:decisionId`), стопка ожидания над полем ввода, поведение `ask_user` без сотрудника (расписание, обучение), права ролей на инструменты MCP.
- **Самый большой риск**: ответ на elicitation ждёт в открытом вызове MCP внутри шага; рестарт процесса этот вызов теряет ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Одна схема формы для `ask_user`, формы модели и запроса MCP-сервера

Форма — до четырёх шагов; шаг — вопрос с вариантами (`choice`) или группа полей (`fields`) с секциями. Сегодняшний вопрос с вариантами — это шаг `choice`, форма из полей — шаг `fields`, форма «всё сразу» — один шаг `fields`, вопросы «по одному» — несколько шагов. Аргументы `ask_user`, содержимое карточки вопроса и содержимое карточки запроса сервера — одна закрытая zod-схема в `@overture-os/contracts`, и её же читает web. Отдельный инструмент формы отвергнут: у модели было бы два способа спросить, а у web — два вида карточки с одной работой. Флаг раскладки «по одному / всё сразу» отвергнут: раскладку и так задаёт число шагов. Старая форма вопроса заменяется без совместимости.

#### KD-2: Ответ — тот же маршрут решения; значения по `id` шага и поля, одна проверка для web и сервера

`POST /api/decisions/:decisionId` остаётся единственным путём ответа. Поле `answers` меняет форму: вместо массива ответов по порядку вопросов — значения по `id` шага или поля и текст «Другое» по `id` шага. У поля значение своего вида: строка, число, логическое или список подписей. Проверку ответа (обязательность, пределы, формат, подпись из списка) делает одна чистая функция в `@overture-os/contracts`: web по ней не даёт отправить шаг с ошибкой, сервер по ней отвечает 400. Ответ по порядку отвергнут: с секциями и шагами порядок путается, а ошибку некуда привязать. Ответ на сервере в обход общей функции отвергнут правилом одного источника.

#### KD-3: Форму рисуют наши компоненты полей; элементы библиотеки — только оболочка карточки

Все виды полей рисует один набор наших компонентов поверх уже вендоренных shadcn-полей (`apps/web/src/components/ui`): его берут карточка вопроса и карточка запроса сервера. Оболочку карточки — строки вариантов с квитанцией и ход по шагам — дают элементы реестра assistant-ui `option-list` и `question-flow`, вендоренные через shadcn CLI в `apps/web` как наш код со стилями нашей дизайн-системы (лицензия MIT, уведомление сохраняется в файлах). Пакет `@assistant-ui/generative-ui` не добавляется: его словарь (`Form`, `Input`, `Select`, `DatePicker`, `Checkbox`, `CheckboxGroup`, `RadioGroup`) — второй формат той же формы со своим сбором значений из DOM и реестром действий, а [generative-ui design.md](../generative-ui/design.md) (KD-5) его уже отверг. `GenerativeUIRender` для формы не нужен: раскладка формы постоянная (шаг → секция → поле), и спецификация только пересылала бы данные компонентам. От generative UI взят подход: закрытая схема в contracts — это и есть allowlist, модель не может прислать компонент вне неё. Элемент `elicitation-form` и `McpElicitationPrimitive` из `@assistant-ui/react-mcp` не подходят: они работают только с MCP-клиентом в браузере, а наш клиент MCP — на сервере.

#### KD-4: Запрос сервера — новый вид карточки `agents.elicitation` с той же формой; вызов MCP ждёт ответа в процессе

Клиент MCP на сервере объявляет возможность `elicitation` (только режим формы) и принимает `elicitation/create` во время `tools/call`. Запрос он переводит в форму KD-1 из одного шага `fields`, ставит вопрос с этой формой и держит вызов открытым, пока сотрудник не ответит. Ответ уходит серверу как `accept` с значениями, «Не отправлять» — как `decline`, остановка агента, конец вызова или предел ожидания — как `cancel`. Свой вид карточки нужен, потому что спрашивает не модель, ответ получает не модель, и у карточки есть отказ, которого у вопроса агента нет; тело карточки и проверка — общие. Отказ от вызова с повтором после ответа отвергнут: MCP принимает ответ только в той же сессии, пока открыт запрос. Возможность объявляется только в ходе, где ответить есть кому (`attendance` — `user`); в расписании и обучении сервер не может спросить, и поведение «ответить некому» сохраняется. Ожидание кончается раньше лимита шага `RUNTIME_STEP_MS`: его предел — остаток времени шага с запасом на ответ серверу, иначе runtime уронил бы задачу с `step_timeout` вместо `cancel`. Такой вопрос — не ждущий ребёнок из коммита шага, и паттерн обработчика шага получает этот второй вид вопроса.

#### KD-5: MCP App — вид вызова класса `answer` в ленте; ресурс и вызовы виджета идут через один маршрут API

Инструмент MCP с `_meta.ui.resourceUri` (`ui://…`) после вызова показывает в ленте рамку с виджетом сервера, целиком на месте вызова — класс `answer` [паттерна виджета ленты](../../code-system/patterns/feed-widget.md). Рамку рисует `McpAppRenderer` из `@assistant-ui/react` 0.15.40: строитель `Toolkit` из реестра `FEED_WIDGETS` передаёт его библиотеке слотом приложения MCP, а не записью по имени инструмента, потому что имена инструментов MCP произвольны. Рамка живёт в ленте высотой 120–480 px, а кнопка «Открыть в панели» (значок ⤢ по спецификации рамки MCP App в дизайн-системе) переносит тот же виджет во вкладку `mcp_app` панели; параметры вкладки — источник ленты, `callId` вызова и `name` — подпись вкладки, как у каждой вкладки предмета. Так правило ленты «виджет целиком — только вкладкой» получает второе исключение после `present`: виджет MCP App задуман для ленты, и в компактной карточке он теряет смысл. Ресурс виджета и вызовы из него `McpAppsRemoteHost` шлёт в один маршрут `POST /api/agents/:agentId/mcp-apps`, и сервер проверяет права сотрудника на каждый запрос. Паттерн виджета ленты получает правило: вызов MCP с `mcp.app` и без записи по имени рисует слот приложения, а не `ToolFallback`. Оболочку рамки `SafeContentFrame` грузит с домена `*.scf.auiusercontent.com`, который держит assistant-ui, а `McpAppRenderer` свой домен оболочки не настраивает; для PoC без реальных данных это принято, и решение пересматривается до подключения реальных данных. Класс `card` с виджетом только во вкладке отвергнут по той же причине. Чтение ресурса при вызове инструмента и хранение HTML в истории отвергнуто: HTML может быть большим и устареть, а права проверяются на момент показа.

#### KD-6: Виджет вызывает только читающие инструменты своего сервера

Вызов из виджета идёт мимо модели и карточки подтверждения, поэтому маршрут пропускает только инструмент того же сервера, который сотруднику доступен и чей действующий класс — чтение (`readOnly` по access-levels). Изменяющий вызов маршрут отклоняет 409 `MCP_APP_REFUSED` с причиной `not_read_only`, и сервер MCP его не получает; сотрудник просит агента в беседе. Сообщение виджета (`ui/message`) web кладёт в поле ввода и не отправляет: отправляет его сам сотрудник. Каждый вызов виджета, разрешённый или отклонённый, пишет одну запись аудита ([Security Considerations](#security-considerations)). Изменяющий вызов с карточкой подтверждения отвергнут: HTTP-запрос виджета пришлось бы держать открытым до решения сотрудника.

## Terms

- **Форма** — содержимое вопроса: заголовок и от одного до четырёх шагов.
- **Шаг** — одна страница формы: вопрос с вариантами или группа полей. Несколько шагов карточка показывает по одному.
- **Поле** — один ввод шага своего вида: текст, многострочный текст, число, дата, список, флажок.
- **Квитанция** — строка вызова `ask_user` в ленте, которая после ответа показывает ответы.
- **Elicitation** — запрос MCP-сервера к клиенту «спроси у пользователя эти данные» во время вызова инструмента; ответ — `accept` с значениями, `decline` или `cancel`.
- **MCP App** — расширение MCP: инструмент называет ресурс `ui://` с HTML виджета (`text/html;profile=mcp-app`), хост показывает его в изолированной рамке и связывает с сервером мостом JSON-RPC через `postMessage`.
- **`SafeContentFrame`** — iframe библиотеки assistant-ui с отдельным origin на каждый показ; в нём живёт виджет.

## Part

Документ один на три части поставки; каждая строится и проверяется отдельно, в порядке зависимостей.

| Часть | Что даёт | Требования | Зависит от |
|---|---|---|---|
| `forms-core` | схема формы, ответы, проверка, карточка с полями и шагами, квитанция | FR-01, FR-02, FR-03 | записи инструментов реестра `FEED_WIDGETS` ([feed-widget.md](../../code-system/patterns/feed-widget.md)) |
| `mcp-elicitation` | запрос сервера карточкой и ответ серверу | FR-04 | `forms-core` |
| `mcp/calls/mcp-apps` | виджет сервера в ленте и мост вызовов | FR-05 | записи инструментов реестра `FEED_WIDGETS` и строитель `Toolkit` ([feed-widget.md](../../code-system/patterns/feed-widget.md)) |

- **Prerequisite ADRs**: [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) — один процесс шагов; ожидание elicitation живёт внутри одного шага и между шагами ничего не держит.

**Out of scope**

- Вид карточки, движение, клавиатура и ёмкость раскладки: их задаст спецификация карточки вопроса в дизайн-системе.
- Проявление полей формы, пока модель пишет аргументы: карточка появляется, когда вызов `ask_user` дописан и стал вопросом.
- Режим elicitation по адресу (`mode: "url"`): клиент объявляет только режим формы, и сервер такой запрос не шлёт.
- Квитанция запроса сервера в ленте: от него в ленте остаётся строка вызова MCP.
- Изменяющие вызовы из виджета, передача модели контекста виджета (`ui/update-model-context`), старый ключ ресурса `ui/resourceUri`.
- Поля пароля, файла, ползунка и шаблона (`pattern`): секрет вводят только в карточке подключения.

**Constraints**

- Без сотрудника всё работает как сейчас: `ask_user` возвращает «ответить некому», а возможность elicitation в таком ходе не объявляется (KD-4).
- Каждый вызов инструмента MCP, включая вызов из виджета, пишет одну запись аудита (KD-6).
- Сторонний код входит только как объявленная зависимость или вендоренный под MIT с сохранённым уведомлением (KD-3).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `ask_user` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | аргументы — форма KD-1; текст ответа для модели читает значения полей |
| запись `FEED_WIDGETS` `ask_user` класса `row` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | квитанция ответа; общая строка вызова ответов не знает |
| запись `FEED_WIDGETS` вида `agents.elicitation` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | карточка ожидания с телом карточки вопроса |
| слот приложения MCP в строителе `Toolkit` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | класс `answer` без имени инструмента; паттерн получает правило слота (KD-5) |
| вкладка `PANEL_TABS` `mcp_app` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | виджет вызова во весь размер панели; параметры — источник, `callId` и `name` |
| компоненты полей формы | — | new | искали в `apps/web`: поля по данным не рисует никто, `LeafView` вида `present` только показывает, форма настроек держит свои поля под одну страницу |
| `McpClient` | — | extended | соединение на вызов, как сейчас; объявляет `elicitation` и расширение `io.modelcontextprotocol/ui`, читает ресурс `ui://` |
| вопрос вне коммита шага в `TaskControl` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | сегодня вопрос ставит только коммит шага (`effects.ask`); elicitation нужен вопрос посреди шага, и паттерн получает этот второй вид вопроса (KD-4) |
| маршрут `mcp-apps` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | new | искали маршрут вызова инструмента от имени сотрудника вне задачи — его нет; права даёт `AccessGate`, вызов — путь `callMcp` |

## Acceptance Criteria

### FR-01: Форма из шагов и полей в `ask_user` (`forms-core`)

- AC-01.1: Когда модель вызывает `ask_user` с формой, где есть поле каждого вида, карточка в стопке ожидания показывает для каждого поля ввод его вида с подписью, подсказкой и значением по умолчанию.
- AC-01.2: Когда в форме несколько шагов, карточка показывает их по одному, затем шаг «Проверка» со всеми ответами, и ответ всех шагов уходит одним решением из «Проверки».
- AC-01.3: Когда сотрудник отправил ответ, результат вызова для модели называет каждый шаг и поле с его значением текстом, а пустые — «no answer»; число, дата и флажок читаются как `42`, `2026-12-15`, `yes`.
- AC-01.4: Когда обязательное поле пусто или значение вне пределов поля, web не отправляет шаг; когда такой ответ всё же приходит на сервер, `POST /api/decisions/:decisionId` отвечает 400 `VALIDATION_FAILED`, и карточка остаётся открытой.
- AC-01.5: Когда аргументы `ask_user` нарушают схему формы, вызов отклоняется `invalid_arguments` с текстом поля, и карточки нет.
- AC-01.6: В ходе расписания и в прогоне обучения `ask_user` возвращает прежний текст «ответить некому» без карточки.

### FR-02: Форма, собранная моделью (`forms-core`)

- AC-02.1: Когда модель вызывает `ask_user` с одним шагом полей в нескольких секциях, карточка показывает все поля сразу под заголовками секций и одну кнопку отправки.
- AC-02.2: Схема формы и её описание для модели — та же схема, которой web разбирает содержимое карточки; компонент вне видов полей схемы модель прислать не может.

### FR-03: Квитанция ответа в ленте (`forms-core`)

- AC-03.1: После ответа строка вызова `ask_user` в ленте показывает ответы одной строкой, а раскрытая — пары «вопрос или подпись поля — ответ».
- AC-03.2: После пропуска строка говорит, что вопрос пропущен; после остановки агента — что ответ не понадобился.

### FR-04: Запрос данных от MCP-сервера (`mcp-elicitation`)

- AC-04.1: Когда сервер MCP во время вызова в ходе сотрудника присылает `elicitation/create` с плоской схемой, в стопке появляется карточка `agents.elicitation` с именем сервера, его сообщением и полями по схеме: строка — текст (формат `date` — дата, `date-time` — дата со временем), число — число, логическое — флажок, перечисление — список, массив перечисления — список с несколькими ответами.
- AC-04.2: Когда сотрудник отправил ответ, сервер получает `accept` с значениями по именам свойств и значениями перечислений из схемы; вызов продолжается и даёт модели свой результат.
- AC-04.3: «Не отправлять» даёт серверу `decline`; остановка агента, конец вызова или предел ожидания в работающем процессе дают `cancel`, и карточка уходит из стопки.
- AC-04.4: Схема, которую форма не выражает (вложенный объект, больше 12 свойств, перечисление больше 50 значений), получает `cancel` без карточки, и это пишется в лог как отказ.
- AC-04.5: В ходе расписания и в прогоне обучения клиент MCP возможность `elicitation` не объявляет.

### FR-05: Виджет MCP App в ленте (`mcp-apps`)

- AC-05.1: Когда модель вызвала инструмент MCP, чей листинг называет ресурс `ui://`, лента после успешного вызова показывает на месте вызова рамку с виджетом, которому переданы аргументы и результат вызова.
- AC-05.2: Когда сотрудник просит виджет в чужой беседе, маршрут `mcp-apps` отвечает 404 `AGENT_NOT_FOUND`; когда у него больше нет права на сервер — 409 `MCP_APP_REFUSED`. В обоих случаях сервер MCP ничего не получает.
- AC-05.3: Вызов из виджета читающего инструмента своего сервера, доступного сотруднику, возвращает виджету результат и пишет одну запись аудита.
- AC-05.4: Вызов из виджета изменяющего или недоступного сотруднику инструмента получает 409 `MCP_APP_REFUSED`, пишет запись аудита `access_denied`, и сервер MCP его не получает.
- AC-05.5: «Открыть в панели» на рамке открывает тот же виджет во вкладке `mcp_app` панели; повторное нажатие новую вкладку не открывает.
- AC-05.6: Инструмент, который листинг показывает только приложению (`_meta.ui.visibility` без `model`), модель в каталоге `load_tools` не видит.

## Design

### Architecture (C1–C4)

#### C1 · Context

```mermaid
---
title: "C1 · Context — формы в чате"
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
    @keyframes lit_cf1{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cf1{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник отвечает на форму"])
    user(["сотрудник"])
    os["Overture OS<br/>чат с агентами"]
    mcp(["MCP-сервер<br/>внешняя система"])
    llm(["провайдер модели"])
    entry --> user
    user e1@-->|"ответы формы"| os
    os e2@-->|"ответ на запрос"| mcp
    mcp e3@-->|"виджет ui://"| os
    os e4@-->|"виджет в ленте"| user
    os -->|"ответы текстом"| llm
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf1 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf1 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf1 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf1 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class os changed
    class user,mcp,llm unchanged
```

Модель по-прежнему читает ответы текстом результата `ask_user`. Сервер MCP получает ответ на свой запрос и отдаёт HTML виджета; провайдер модели о формах не знает.

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — формы в чате"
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
    @keyframes lit_cf2{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cf2{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник открывает беседу"])
    user(["сотрудник"])
    subgraph os["Overture OS"]
        web["web<br/>стопка ожидания и лента"]
        frame["рамка виджета<br/>SafeContentFrame"]
        api["api<br/>агенты, решения, мост"]
        db[("Postgres<br/>задачи и история")]
    end
    mcp(["MCP-сервер"])
    entry --> user
    user --> web
    web e1@-->|"ответы формы"| api
    api e2@-->|"ответ закрывает вопрос"| db
    api e3@-->|"ответ на запрос"| mcp
    web e4@-->|"ресурс виджета"| api
    api e5@-->|"resources/read"| mcp
    mcp e6@-->|"HTML виджета"| api
    api e7@-->|"HTML"| web
    web e8@-->|"HTML в рамке"| frame
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf2 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf2 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf2 9.6s linear 2.4s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf2 9.6s linear 3.6s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf2 9.6s linear 4.8s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf2 9.6s linear 6s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf2 9.6s linear 7.2s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf2 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r1
    class e5 r2
    class e6 r3
    class e7 r4
    class e8 r5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class web,api changed
    class frame new
    class user,db,mcp unchanged
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Рамка виджета живёт в браузере, но на отдельном origin, который выдаёт `SafeContentFrame` (KD-5); с web она говорит только сообщениями моста. База новых таблиц не получает: ответы лежат в результате задачи вопроса ([Data Model](#data-model)).

#### C3 · Components: api

**api — запрос данных от MCP-сервера**

```mermaid
---
title: "C3 · Components — api, запрос сервера"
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
    @keyframes lit_cf3{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cf3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ MCP-сервер просит данные"])
    web["web"]
    subgraph api["api"]
        cli["1 · McpClient<br/>запрос в форму"]
        ask["2 · TaskControl<br/>вопрос посреди шага"]
        ctl["3 · ControlOperations<br/>проверка ответа"]
        wait["4 · McpClient<br/>ждёт ответ"]
    end
    db[("Postgres<br/>runtime_tasks")]
    mcp(["MCP-сервер"])
    entry --> cli
    cli e1@-->|"форма"| ask
    ask e2@-->|"вопрос"| db
    web e3@-->|"ответы"| ctl
    ctl e4@-->|"ответ в result"| db
    db e5@-->|"ответ вопроса"| wait
    wait e6@-->|"accept"| mcp
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf3 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf3 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf3 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf3 7.2s linear 3.6s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf3 7.2s linear 4.8s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf3 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r1
    class e6 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px
    class entry entry
    class cli,ask,ctl,wait changed
    class web,db,mcp unchanged
    class api frame
```

- Клиент MCP создаётся на каждый вызов, как сейчас, и только для хода сотрудника объявляет `elicitation`; обработчик `elicitation/create` переводит схему в форму KD-1 по правилам AC-04.1 и хранит исходную схему рядом с формой во входе вопроса.
- `TaskControl` получает способ поставить вопрос посреди шага, своей транзакцией. Такой вопрос не будит спросившего агента, когда закрывается, и не оставляет в его истории ничего, кроме результата самого вызова MCP.
- `ControlOperations` проверяет ответ карточки `agents.elicitation` той же функцией, что ответ `ask_user`, а `approve: false` принимает как «Не отправлять».
- Ожидающий клиент узнаёт о закрытии вопроса по сигналу изменения дерева, который runtime уже даёт, и переводит подписи списков обратно в значения перечислений по сохранённой схеме. Время ожидания не считается в предел `MCP_CALL_TIMEOUT_MS`; у самого ожидания свой предел — остаток шага до `RUNTIME_STEP_MS` (KD-4).

**api — мост MCP App**

```mermaid
---
title: "C3 · Components — api, мост приложения"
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
    @keyframes litr_cf4{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ виджет просит ресурс или вызов"])
    web["web<br/>McpAppsRemoteHost"]
    subgraph api["api"]
        route["1 · маршрут mcp-apps<br/>беседа сотрудника"]
        gate["2 · AccessGate<br/>сервер, инструмент, класс"]
        cli["3 · McpClient<br/>resources/read, tools/call"]
    end
    db[("Postgres<br/>аудит")]
    mcp(["MCP-сервер"])
    entry --> web
    web e1@-->|"метод и параметры"| route
    route e2@-->|"сервер и инструмент"| gate
    gate e3@-->|"разрешено"| cli
    cli e4@-->|"запрос"| mcp
    mcp e5@-->|"ответ"| cli
    cli e6@-->|"ответ"| route
    route e7@-->|"ответ"| web
    cli -->|"запись аудита"| db
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf4 8.4s linear 7.2s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px
    class entry entry
    class route new
    class cli changed
    class web,gate,db,mcp unchanged
    class api frame
```

- Маршрут `mcp-apps` проверяет, что агент принадлежит беседе сотрудника, и пропускает четыре метода, которые шлёт `McpAppsRemoteHost`: чтение ресурса виджета, `resources/read` только адресов `ui://`, `tools/call` по KD-6 и `resources/list`, на который отвечает пустым списком.
- `AccessGate` отвечает теми же правилами, что для списка хода: сервер включён и доступен, инструмент не выключен, у сервера `oauth` есть аккаунт сотрудника; для вызова — ещё и действующий класс чтения.
- `McpClient` объявляет расширение `io.modelcontextprotocol/ui` на каждом соединении, листинг инструмента сохраняет адрес ресурса `ui://` и видимость из `_meta.ui`, а чтение ресурса проверяет тип `text/html;profile=mcp-app`. Вызов из виджета идёт тем же путём вызова MCP, что вызов модели: с учётными данными сотрудника и маской секретов; запись аудита — по [Security Considerations](#security-considerations).

#### C3 · Components: web

**web — карточка формы**

```mermaid
---
title: "C3 · Components — web, карточка формы"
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
    @keyframes lit_cf5{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ в стопке открыт вопрос или запрос сервера"])
    subgraph web["web"]
        stack["1 · WaitingStack<br/>карточка по виду решения"]
        card["2 · QuestionCard<br/>шаги формы"]
        fields["3 · поля формы<br/>ввод по виду поля"]
        check["4 · проверка ответа<br/>из contracts"]
        send["5 · useDecisionSend<br/>решение"]
    end
    api["api"]
    entry --> stack
    stack e1@-->|"форма"| card
    card e2@-->|"шаг"| fields
    fields e3@-->|"значения"| check
    check e4@-->|"ответы"| send
    send e5@-->|"POST решения"| api
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf5 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf5 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf5 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf5 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cf5 6s linear 4.8s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px
    class entry entry
    class card changed
    class fields,check new
    class stack,send,api unchanged
    class web frame
```

- `WaitingStack` берёт карточку по виду решения из `FEED_WIDGETS`: `agents.question` и `agents.elicitation` получают одну `QuestionCard`, у запроса сервера голова называет сервер, а вместо «Пропустить» стоит «Не отправлять».
- Шаги и строки вариантов `QuestionCard` строит на вендоренных `question-flow` и `option-list` (KD-3); поля — общие компоненты полей.
- Квитанцию даёт запись `FEED_WIDGETS` `ask_user` класса `row`: она читает форму из аргументов вызова и ответы из закрытого решения с тем же `callId` в `view.decisions`.

**web — виджет MCP App**

```mermaid
---
title: "C3 · Components — web, виджет MCP App"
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
    @keyframes litr_cf6{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ в ленте вызов инструмента с ресурсом ui://"])
    subgraph web["web"]
        feed["1 · settledFeed<br/>часть вызова с app"]
        kit["2 · строитель Toolkit<br/>слот приложения MCP"]
        rend["3 · McpAppRenderer<br/>мост JSON-RPC"]
        host["4 · McpAppsRemoteHost<br/>запросы к api"]
        frame["5 · SafeContentFrame<br/>виджет сервера"]
    end
    api["api"]
    entry --> feed
    feed e1@-->|"часть вызова"| kit
    kit e2@-->|"рендерер"| rend
    rend e3@-->|"ресурс"| host
    host e4@-->|"mcp-apps"| api
    api e5@-->|"HTML"| rend
    rend e6@-->|"HTML, вход, результат"| frame
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cf6 7.2s linear 6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px
    class entry entry
    class feed,kit changed
    class rend,host,frame new
    class api unchanged
    class web frame
```

- `settledFeed` ставит на часть вызова поле `mcp.app` с адресом ресурса и именем сервера, когда запись истории вызова несёт адрес `ui://` и вызов закончился успехом; без него вызов рисует общая строка `ToolFallback`.
- `McpAppRenderer` библиотека выбирает сама для любой части с `mcp.app`, у которой нет своего вида. Вкладка `mcp_app` реестра `PANEL_TABS` рисует ту же часть вызова тем же рендерером; часть она находит в ленте по источнику и `callId`. Обработчики моста задаёт наш код: ссылку виджета web открывает после подтверждения сотрудника с полным адресом, сообщение виджета (`ui/message`) кладёт в поле ввода, а не отправляет, запрос смены режима показа и контекст для модели не принимает.

### Runtime Flows

#### Flow 1: Ответ на форму `ask_user`

**Starts when:** модель вызвала `ask_user` с формой, for AC-01.2, AC-01.3, AC-01.4, AC-02.1

```mermaid
---
title: "Flow 1 · ответ на форму ask_user"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f1 9.6s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_f1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_f1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor User as сотрудник
    box Overture OS
        participant Web as web
        participant Ctl as решения api
        participant Step as шаг инструментов
        participant Ask as ask_user
        participant DB@{ "type": "database" } as Postgres
    end
    Step->>DB: вопрос agents.question с формой
    Note over Step,DB: вопрос — задача runtime.question, агент ждёт
    User->>Web: заполняет шаги и отправляет
    Web->>Ctl: POST решения с answers
    alt ответ не проходит проверку
        Ctl-->>Web: 400 VALIDATION_FAILED, карточка открыта
    else ответ проходит
        Ctl->>DB: ответ закрывает вопрос
        Note over Ctl,DB: answers — в result задачи вопроса
        Ctl-->>Web: resolved
    end
    Step->>Ask: форма и ответы
    Ask-->>Step: ответы текстом для модели
```

Ответ живёт только в результате задачи вопроса и в тексте результата вызова; история `tool_decision` и `tool_result` — аудит вызова, как у любого инструмента. Квитанция в ленте читает ответы из закрытого решения, а не из текста результата.

#### Flow 2: Запрос данных от MCP-сервера

**Starts when:** сервер MCP присылает `elicitation/create` во время вызова в ходе сотрудника, for AC-04.1, AC-04.2, AC-04.3

```mermaid
---
title: "Flow 2 · запрос данных от MCP-сервера"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f2 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f2 10.8s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor User as сотрудник
    box Overture OS
        participant Web as web
        participant Ctl as решения api
        participant Cli as McpClient
        participant DB@{ "type": "database" } as Postgres
    end
    participant Srv as MCP-сервер
    Cli->>Srv: tools/call с возможностью elicitation
    Srv->>Cli: elicitation/create со схемой
    Cli->>DB: вопрос agents.elicitation с формой и схемой
    Note over Cli,DB: вызов открыт, шаг не кончается
    User->>Web: заполняет поля и отправляет
    Web->>Ctl: POST решения с answers
    Ctl->>DB: ответ закрывает вопрос
    Ctl-->>Web: resolved
    Cli-->>Srv: accept со значениями
    Srv-->>Cli: результат вызова
```

«Не отправлять» закрывает вопрос с `approve: false`, и клиент отвечает `decline`. Остановка агента, конец вызова по любой причине и предел ожидания в работающем процессе закрывают вопрос как отменённый, клиент отвечает `cancel`, и карточка уходит из стопки. Результат вызова дальше идёт модели обычным путём; сам запрос и ответ в историю агента не попадают.

#### Flow 3: Виджет MCP App и вызов из него

**Starts when:** лента показывает успешный вызов инструмента с ресурсом `ui://`, for AC-05.1, AC-05.3, AC-05.4

```mermaid
---
title: "Flow 3 · виджет MCP App и вызов из него"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_f3{0%,6.43%{stroke:#1d4ed8;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f3 16.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f3 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f3 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f3 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f3 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f3 16.8s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f3 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f3 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f3 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f3 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_f3 16.8s linear 12s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_f3 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:litr_f3 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:litr_f3 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor User as сотрудник
    box Overture OS
        participant Frame as рамка виджета
        participant Web as web
        participant Api as маршрут mcp-apps
        participant DB@{ "type": "database" } as Postgres
    end
    participant Srv as MCP-сервер
    Web->>Api: ресурс виджета вызова
    Note over Api,DB: беседа сотрудника и право на сервер
    Api->>Srv: resources/read ui://
    Srv-->>Api: HTML виджета
    Api-->>Web: HTML и метаданные ресурса
    Web->>Frame: HTML, вход и результат вызова
    User->>Frame: действие в виджете
    Frame->>Web: tools/call через мост
    Web->>Api: tools/call
    alt нет права или инструмент изменяющий
        Note over Api,DB: запись access_denied через AccessAudit
        Api-->>Web: 409 MCP_APP_REFUSED
        Web-->>Frame: ошибка вызова
    else читающий инструмент своего сервера
        Api->>Srv: tools/call
        Srv-->>Api: результат
        Note over Api,DB: запись audit_events с исходом вызова
        Api-->>Web: результат
        Web-->>Frame: результат
    end
```

HTML виджета нигде не хранится: web просит его при каждом показе. Нет права на сервер при чтении ресурса — маршрут отвечает отказом до запроса к серверу, и рамка показывает ошибку.

### Contract Definitions

**Операции**

- **`ask_user`** (инструмент модели) — спросить сотрудника формой. Аргументы — форма ниже. Нарушение схемы — `invalid_arguments` с текстом поля, карточки нет. После ответа или пропуска — `success` с текстом: каждый шаг и поле с ответом или «no answer», для пустых — указание действовать по лучшему суждению. Без сотрудника — прежний текст «ответить некому».
- **`POST /api/decisions/:decisionId`** — поле `answers` тела теперь «Ответы формы» ниже, не массив. Карточку `agents.question` закрывает `approve: true` с `answers` или без них (пропуск). Карточку `agents.elicitation` закрывает `approve: true` с `answers` (сервер получит `accept`) или `approve: false` (сервер получит `decline`); `comment` на ней не принимается. Ответы, которые не проходят общую проверку формы карточки, — 400 `VALIDATION_FAILED`, тело которой перечисляет нарушения общей проверки по `id` поля или шага; карточка не меняется, и web показывает нарушение под своим полем. Остальные ответы маршрута прежние: `{outcome: 'resolved'}` и `'already_resolved'`.
- **`Confirmation`** в `view.decisions` — новое поле `callId`: id вызова инструмента, который поставил карточку; по нему строка вызова `ask_user` находит своё решение. `kind` принимает `agents.elicitation`; у такой карточки `content` — форма, `tool` — имя вызванного инструмента MCP, `server` — имя сервера, `args` — аргументы этого вызова. Рядом с `server` у карточки два новых поля: `serverMessage` — сообщение сервера из запроса целиком и `serverUrl` — адрес сервера из реестра; у карточек других видов оба `null`. `resolution.answers` у обоих видов — «Ответы формы».
- **`POST /api/agents/:agentId/mcp-apps`** — запрос `McpAppsRemoteHost` для виджета в беседе агента `agentId`. Тело — `{method, params}`, где `params.serverId` — имя сервера. Методы: `mcp-apps/read-resource` и `resources/read` с адресом `ui://` возвращают `{uri, mimeType, html, meta}`, где `meta` — CSP и разрешения из `_meta.ui` ресурса; `tools/call` возвращает результат инструмента — `content`, `structuredContent`, `isError` — после маски секретов; `resources/list` возвращает пустой список. Агент, которого нет или который не из беседы сотрудника, — 404 `AGENT_NOT_FOUND`, как у других маршрутов агента. Отказ правами — 409 `MCP_APP_REFUSED` с `reason`: `no_access`, когда сервер или инструмент сотруднику недоступен, и `not_read_only`, когда действующий класс инструмента — изменение (KD-6); 400 `VALIDATION_FAILED` — на другой метод, адрес не `ui://` или ресурс не `text/html;profile=mcp-app`; 502 — когда сервер MCP не ответил или ответил ошибкой.

**Форма** (`content` карточек `agents.question` и `agents.elicitation`, аргументы `ask_user`)

- `title` — заголовок формы, необязательный, до 80 знаков.
- `steps` — от одного до четырёх шагов; `id` шагов и полей уникальны во всей форме, 1–64 знака; `id`, совпадающий с именем, которое есть у любого объекта (например `constructor`), отклоняется; полей во всей форме не больше 12.
- шаг `choice` — `header` (подпись шага, до 16 знаков), `question` (до 500), `description` (до 300, необязательно), `options` — 2–6 вариантов с `label` (до 80, без повтора) и `description` (до 300, необязательно), `multiSelect`, `minSelected` и `maxSelected` (необязательно), `allowOther` — даёт ли шаг поле «Другое», по умолчанию да.
- шаг `fields` — `header`, `title` (до 120), `sections` — одна–три секции с `title` (до 40, необязательно) и полями.
- поле — `id`, `label` (до 60), `hint` (до 200, необязательно), `required` (по умолчанию да), `default` своего вида (необязательно) и вид: `text` с `format` `plain`, `email` или `url`, `minLength`, `maxLength` до 2000; `multiline` с `maxLength` до 4000; `number` с `integer`, `min`, `max` и `unit` (до 8); `date` с `withTime`, `min`, `max`; `select` с `options` — 2–50 подписей без повтора, `multi`, `minSelected`, `maxSelected`; `checkbox`.

**Ответы формы** (`answers` решения и `resolution.answers`)

- `values` — значение по `id` шага или поля: у `choice` и `select` — список выбранных подписей, у `text`, `multiline` и `date` — строка (дата `YYYY-MM-DD`, со временем `YYYY-MM-DDTHH:mm`), у `number` — число, у `checkbox` — логическое; `null` или отсутствие — нет ответа.
- `other` — текст «Другое» по `id` шага `choice`, до 2000 знаков.
- Общая функция проверки в `@overture-os/contracts` принимает форму и ответы и возвращает нарушения — `id` и вид нарушения из закрытого набора: незнакомый `id`, значение не того вида, пустое обязательное поле, выход за длину или пределы, нецелое число при `integer`, не тот формат, подпись вне списка, число выбранных вне `minSelected`/`maxSelected`, несколько ответов без `multiSelect` или `multi`.

**Часть вызова в ленте**

- `mcp.app` части вызова инструмента — `{resourceUri, serverId}`: адрес `ui://` из записи истории вызова и имя сервера; есть только у успешного вызова MCP с ресурсом. Это поле читает `McpAppRenderer` библиотеки.

### Data Model

Новых таблиц и колонок нет. Меняется форма данных, которые уже лежат в jsonb.

- Вопрос `agents.elicitation` — задача `runtime.question` в `runtime_tasks`, ребёнок задачи, которая делает вызов MCP. Её вход несёт форму, исходную схему запроса, сообщение сервера целиком, адрес сервера, `callId`, инструмент и сервер; ответ лежит в `result`, как у любого вопроса. Такой вопрос не ждёт шаг родителя: его закрытие родителя не будит.
- Листинг инструмента MCP, который хранит реестр, получает адрес ресурса `ui://` и признак, видит ли инструмент модель.
- Запись истории `tool_result` вызова MCP получает адрес ресурса `ui://`, когда листинг вызванного инструмента его называл.
- Старые записи истории и вопросы в прежней форме не переводятся: базу разработки пересоздают.

## Security Considerations

- **Authentication & Authorization**: маршрут `mcp-apps` закрыт обычной границей аутентификации и проверяет, что агент — из беседы сотрудника. Права на сервер и инструмент даёт `AccessGate` на каждый запрос, а не на момент вызова модели; виджет вызывает только читающие инструменты своего сервера (KD-6). Решение по карточке `agents.elicitation` принимает только владелец беседы, как любое решение.
- **Input Validation**: аргументы `ask_user` проходят закрытую схему формы: строгие объекты, пределы длин и числа элементов, ни HTML, ни стилей, ни адресов. Схему запроса сервера клиент переводит в ту же форму, а невыразимую отклоняет `cancel` (AC-04.4). Текст модели и сервера в карточке выводится как текст. Ответы проверяет одна функция на web и на сервере. Ресурс виджета принимается только по адресу `ui://` и с типом `text/html;profile=mcp-app`.
- **Изоляция виджета**: HTML сервера работает в `SafeContentFrame` с уникальным origin на показ, у него нет доступа к cookies и DOM приложения; CSP из `_meta.ui` ресурса библиотека встраивает в HTML. Рамка грузит свою оболочку с домена `*.scf.auiusercontent.com`, который держит assistant-ui; CSP приложения разрешает `https://*.scf.auiusercontent.com` в `frame-src` (KD-5).
- **Аудит вызовов виджета**: отказ по правам пишет существующую запись `access_denied` через `AccessAudit`. Разрешённый вызов пишет в `audit_events` запись нового вида с `objectType` `tool`, `objectId` `<server>/<tool>` и исходом вызова, без аргументов и результата.
- **Sensitive Data Handling**: ответы формы и значения запроса сервера в лог не пишутся — только их число и виды полей; HTML виджета — только размер. Результат вызова из виджета проходит маску секретов, как результат вызова модели. Учётные данные сервера в браузер не попадают: соединение с сервером держит api.

**Логирование** (через логгер `packages/common`, по записи на событие):

- `ask_user` — существующая запись «questions closed» получает число шагов и полей и число отвеченных.
- Запрос сервера — запись при получении (агент, вызов, сервер, инструмент, число полей), при ответе (исход `accept`, `decline` или `cancel`, длительность ожидания) и отказ без карточки с причиной — как отказ, не как ошибка.
- Мост — запись чтения ресурса (сервер, адрес, размер, длительность); вызов инструмента из виджета логирует существующий путь вызова MCP; отказ по правам — как отказ.

## Risks and Mitigation

- **Рестарт процесса во время ожидания elicitation теряет вызов** — вероятность низкая, ущерб — повтор работы. Сервер получает обрыв соединения, шаг после рестарта идёт обычным путём восстановления. Карточка прерванного запроса остаётся в стопке: ответ на неё закрывает вопрос и никуда не уходит. Иначе сделать нельзя: MCP принимает ответ только в открытой сессии.
- **Ожидание elicitation держит шаг и место исполнителя** — до предела ожидания, который не выходит за лимит шага `RUNTIME_STEP_MS`. Шаг с несколькими вызовами MCP делит этот лимит между их ожиданиями, поэтому второе ожидание в том же шаге короче. Предел обрывает ожидание с `cancel`, и задача не падает.
- **Закрытый вопрос без ожидающего шага может попасть в историю агента как сообщение о конце ребёнка** — ответ сотрудника увидела бы модель. Инвариант C3 api требует, чтобы закрытие такого вопроса не оставляло записей для агента; его проверяет тест runtime.
- **Модели класса Haiku путают виды шагов и полей** — вероятность средняя. Схема — плоский список с полем вида, как у `present`; описание инструмента даёт короткое правило выбора вида; ошибка схемы возвращается модели текстом поля.
- **Оболочка `SafeContentFrame` грузится со стороннего домена** — смена кода на этом домене могла бы читать содержимое виджета. Риск принят для PoC без реальных данных и пересматривается до их подключения (KD-5).
- **`McpAppRenderer` может не работать вне ленты** — он построен как рендерер части вызова в `Tools` библиотеки, а вкладка панели живёт вне ленты. Проверка части `mcp-apps` сначала подтверждает показ во вкладке; если он не работает, вкладка оборачивает часть в тот же `Tools`.
- **Пакеты 0.0.x и 0.1.x меняют API без предупреждения** — версии `@assistant-ui/react` и вендоренные элементы закреплены; `McpAppRenderer` проверен в исходнике 0.15.40, работу в браузере подтвердит проверка части `mcp-apps`.
- **Записей инструментов по имени и строителя `Toolkit` в коде ещё нет** — без них нет квитанции и слота приложения. Части `forms-core` и `mcp-apps` строятся после них.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-12 | Initial version |
| 1.1 | 2026-12-12 | Вкладка `mcp_app` несёт `name`; подпись и значок «Открыть в панели» (KD-5) |
| 1.2 | 2026-12-12 | Открытые вопросы закрыты: оболочка рамки с домена assistant-ui для PoC, отказ изменяющих вызовов виджета, без проявления полей по мере записи; аудит вызовов виджета; `ui/message` в поле ввода; `serverMessage` и `serverUrl` у карточки `agents.elicitation` |
| 1.3 | 2026-12-23 | По коду: поле `mcp.app` на часть вызова ставит `settledFeed` (C3, Дерево) |
| 1.4 | 2026-12-24 | `id` шага или поля с именем, которое есть у любого объекта, отклоняется |
