# Виджеты ленты Design Document — web

**Status:** Draft · **Date:** 2026-12-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Сейчас каждый вид виджета ленты сам решает, как стоять в ленте, а правая панель показывает один из пяти видов. Эта часть заводит один реестр видов. Каждая часть ленты объявляет в нём свой класс — лёгкую строку или карточку содержимого — и даёт то, что класс требует: строку или компактный вид с вкладкой. Каждый вид решения даёт карточку ожидания для стопки. Лента, панель и область над полем ввода показывают вид по правилу его класса. Панель становится рядом вкладок. Вкладка хранит вид, ключ предмета и имя, которое показала карточка, а тело вкладки само читает предмет с сервера, поэтому список вкладок каждой беседы помещается в хранилище браузера и возвращается после перезагрузки. Карточки ожидания уходят из ленты в стопку над полем ввода, которая берёт открытые решения из уже прочитанной беседы; ход сабагента раскрывается тем же списком сообщений, что на странице агента.

- **Не меняется**: сервер и API; вид строк вызовов и рассуждений; ширина и ручка панели на широком экране; окно расписания на странице «Расписания».
- **Главный риск**: вложенная лента ставит второй runtime assistant-ui внутрь части сообщения первого; это не проверено и проверяется спайком S-1 до работы над строкой хода.
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Один реестр видов `FEED_WIDGETS` над списком частей ленты

Виду нужно одно место, где он называет свой класс и даёт всё, что класс требует, иначе правило из `apps/web/CLAUDE.md` держится только на памяти разработчика (FR-10). Реестр — объект в React-модуле ленты. Ключ имени части из списка `FEED_PART` получает запись класса `row` или `card` со всем, что требует класс. Ключ вида решения `ConfirmationKind` из contracts получает только компонент карточки в стопке: поле класса ему не нужно, ключ уже говорит, что это карточка ожидания. AC-10.2 держит один `satisfies` на объекте реестра: тип в нём требует запись на каждое имя части и каждый вид решения, а у части — класс и все виды класса, поэтому пропуск не проходит `pnpm --filter web typecheck`. Обобщённых вспомогательных типов нет. Имя инструмента получает запись того же вида, что часть: класс `row` или `card` и всё, что требует класс, поэтому вызов инструмента со своим видом стоит в ленте по правилу своего класса. Третий класс есть только у инструментов — `answer`, часть ответа: вид стоит на месте вызова целиком, как визуализация в тексте ответа. Библиотека ищет вид по точному имени инструмента, поэтому ключ записи — имя, которое несёт часть вызова. Такая запись необязательна, и `satisfies` её не требует. Вызов без записи и без виджета MCP App рисует общая строка вызова `ToolFallback`; она же рисует вызов, который ждёт решения (KD-8), и вызов, для которого у записи нет своих данных — отказ или неразобранный результат: запись отдаёт его общей строке сама. В цепочке рассуждений стоят строки вызовов — общие и класса `row`; вызов с видом `card` или `answer` стоит на своём месте в ответе и прерывает цепочку. Каждый свой вид вызова инструмента — запись реестра по имени инструмента; `toFeed` вызов в часть `data-*` не превращает. Записи вызовов: `manage_schedule` — `card` ([chat-scheduling design-web.md](../chat-scheduling/design-web.md), KD-1), `manage_task` — `card` ([tracker-chat design-core.md](../tracker-chat/design-core.md), KD-4), `notepad_create` — `card` ([document-coediting design-web.md](../document-coediting/design-web.md), KD-7), `present` — `answer` ([generative-ui design.md](../generative-ui/design.md), KD-5), `procedure` — `row` ([agent-procedures design-web.md](../agent-procedures/design-web.md), KD-2). Вызов MCP с виджетом MCP App — тоже класс `answer`, но без записи по имени: имена инструментов MCP произвольны, поэтому строитель `Toolkit` передаёт библиотеке слот приложения MCP, и тот рисует `McpAppRenderer` для любой части вызова с `mcp.app`, у которой нет своей записи ([chat-forms design.md](../chat-forms/design.md), KD-5). Рамка виджета стоит в ленте на месте вызова высотой 120–480 px, а «Открыть в панели» переносит тот же виджет во вкладку `mcp_app`. Так у правила «полный вид — только вкладкой» два исключения: отчёт `present` и виджет MCP App; оба задуманы для ленты, и в компактной карточке их смысл теряется. То, что получает библиотека, руками не пишется: карта частей `data-*` и набор инструментов `Toolkit` (`defineToolkit`) строятся каждый одним проходом по записям реестра, поэтому второго места, где регистрируется вид, нет.

Список `FEED_PART` остаётся в `to-feed.ts`: там чистые функции без React, и импорт компонентов сломал бы их тесты. Из списка уходит `decision` (KD-5) и приходит `document`: когда отчёт сабагента называет документ, `toFeed` ставит сразу за частью отчёта отдельную часть `document` со ссылкой на документ и признаком «унаследован» отчёта. Компактный вид документа сам читает документ `useThreadDocument` по беседе своей ленты и `documentId` части: оттуда описание, «Пишется», пока документ пишется, и состояние «Предмета нет» на 404; у унаследованного отчёта карточка документ не читает. Запись части `document` класса `card` рисует [карточку документа](../../design-system/components/compact-card.md) и открывает вкладку `document`; у унаследованного отчёта карточка стоит в состоянии «В ветке» без «Открыть».

Отдельный реестр вкладок `PANEL_TABS` нужен потому, что панель держит не только карточки ленты: визуализацию из ответа и виды беседы, и одну вкладку «Проверка» открывают несколько карточек прогона.

#### KD-2: Вкладка — вид и параметры; стор панели держит вкладки беседы на экране

Вкладки панели держит стор панели в `ShellServices` (паттерн [стор оболочки](../../code-system/patterns/shell-store.md)). Стор держит беседу на экране, её вкладки по порядку открытия, выбранную вкладку и признак «панель открыта». Вкладка — вид из `PANEL_TABS` и параметры вида. Две вкладки совпадают, когда совпадают вид и ключ предмета; имя в совпадении не участвует. Новое открытие той же вкладки заменяет её параметры на месте. У вида беседы вкладка одна на беседу, поэтому новая беседа рядом заменяет прежнюю на той же вкладке (AC-13.1, AC-13.2; [design-beside.md](./design-beside.md), KD-1).

Каждый, кто открывает вкладку, называет беседу. Почти всегда это беседа на экране, а тренировка открывает «Обучение» в беседе, куда сотрудник сейчас перейдёт; отдельного пути для чужой беседы нет. Кнопка «Ход и итог» в шапке беседы проверки открывает её вкладку «Проверка» или скрывает панель. Самооткрытие панели `SchemaAutoOpen` с набором `OPENING_ACTIONS` удаляется целиком (AC-06.4); `useChatTasks.tabShown` остаётся и решает, есть ли «План» в меню «+».

#### KD-3: Вкладки беседы хранятся в её ключе `localStorage`

Вкладки должны пережить перезагрузку в этом браузере, а сервер не меняется (FR-08). Cookie не подходит: она уходит с каждым запросом `/api` и вмещает около 4 КБ, а вкладки не нужны до первого кадра, ради которого cookie выбрана в [настройке до первой отрисовки](../../code-system/patterns/pre-paint-preference.md). У каждой беседы свой ключ `aos_panel_tabs:<threadId>`. Стор панели пишет его целиком после каждого изменения панели этой беседы и читает при смене беседы. Значение, которое не проходит `safeParse` схемы, читается как пустая панель. Беседа без идентификатора на `/` начинает пустой и ничего не сохраняет; когда она получает идентификатор, стор оставляет её вкладки на экране и пишет их под новым идентификатором. Переход на `/` или в другую беседу читает сохранённое состояние той беседы.

Это меняет правило стора оболочки «только память вкладки», поэтому паттерн получает исключение для стора, который должен пережить перезагрузку и не нужен до первого кадра ([shell-store.md](../../code-system/patterns/shell-store.md), «Shape», «Жизнь»).

#### KD-4: Тело вкладки предмета читает предмет по ключу и показывает одни состояния

В параметрах вкладки предмета лежат ключ предмета и имя, которое показала его карточка или список, а не содержимое предмета. Документ, отчёт или визуализация занимают десятки килобайт, и копия в `localStorage` упёрлась бы в предел хранилища. Кроме того, отметка «принят» у плана тренера меняется после открытия вкладки. Таблетка показывает имя из параметров и ничего не читает, поэтому после перезагрузки она сразу стоит с именем и сохраняет его, когда предмета уже нет. Тело читает предмет хуком `useResource` ([чтение при открытии](../../code-system/patterns/read-on-open.md)), и у всех тел предметов одни состояния FW-03: загрузка, «Больше нет», ошибка с «Повторить».

Отчёт, план, предложение и визуализация живут в истории беседы или агента, поэтому их ключ — источник ленты и `seq` записи. Тело читает одну страницу истории после `seq − 1` нынешним клиентом API. Стор ленты для этого не годится: `openAt` заменяет окно открытой ленты. Визуализацию тело находит в тексте ответа по смещениям начала и конца её блока. Номер блока в ответе их не заменяет: блок знает только свою позицию в тексте (`node.position`), а номер пришлось бы считать разбором текста ответа и при открытии, и в теле. Тело рисует этот кусок текста тем же `MarkdownText`, поэтому заголовок блока, изоляция страницы и «Показать код» остаются прежними. Тело плана или предложения читает вызов тренера один раз, а состояние плана или предложения берёт из `view.training.run` стора ленты открытой беседы: оно меняется вместе с лентой без нового чтения. Снова тело читает предмет только там, где он меняется на глазах (столбец «Читается снова» в Contract Definitions).

#### KD-5: Стопка ожидания — открытые решения беседы; в ленте остаётся строка вызова

Решения всего дерева запуска уже лежат в `view.decisions` прочитанной беседы, поэтому стопка — фильтр по статусу `open` в порядке создания, а не новый источник (AC-05.5). Частей `decision` в ленте нет. Строка вызова показана всегда, кроме трёх случаев: успешный запуск агента, где стоит строка хода; успешный вызов расписания, где стоит карточка расписания; вызов, за которым стоит план или предложение тренера. Строка ждущего вызова показывает «ждёт подтверждения» (KD-8).

Решение не знает своего вызова. Пара нужна только одобренному решению `library.record` агента ленты: `savedRecordsOf` в `to-feed.ts` берёт первый вызов того же инструмента, результат которого записан после решения. Раскрытая строка этого вызова показывает «Использовать в чате» и «Открыть» (AC-05.4). После ответа фокус уходит на голову следующей карточки стопки, а когда стопка пуста — в поле ввода (`uxrd.md`, «Фокус в стопке»). «К запросу» в лотке и кнопка ждущего агента в полосе раскрывают карточку в стопке. Объявление о новой карточке остаётся одно — то, что уже делает стор ленты.

#### KD-6: Вложенная лента — стор ленты агента и общий список сообщений

Ход сабагента показывает ту же ленту, что страница агента (PRD, Constraints), и в ней каждый вид стоит по правилу своего класса (AC-03.3). Раскрытая строка хода монтирует `AgentFeedProvider` этого агента и второй runtime assistant-ui на его сторе (`useFeedRuntime`). Внутри стоит список сообщений, вынесенный из `ThreadRoot`: та же функция рисует ленту беседы и вложенную ленту, но без поля ввода, лотка и стопки. `RunCard` не импортирует список сообщений: список рисует виды реестра, а реестр держит `RunCard`, и прямой импорт замкнул бы модули по кругу. Поэтому `Thread` — лента беседы, страницы агента и вкладки беседы рядом — передаёт вложенную ленту в `RunCard` функцией рисования через `NestedFeedContext`. Живые шаги приходят через подписки, которые провайдер уже держит для страницы агента (AC-03.2). Свёрнутая строка размонтирует провайдер и ничего не читает.

Строки поручений глубокого агента в карточке хода уходят: его сабагенты стоят строками хода в его собственной вложенной ленте. Над шагами остаются строка задания, пояснение получателю и «Изменён после запуска», под шагами — «не вызывался». Второй runtime уже работает на уровне экрана: страница агента и вкладка беседы рядом стоят внутри runtime оболочки. Внутри части сообщения он не проверен, отсюда спайк S-1 (Risks).

«Открыть» компактной карточки идёт через `useOpenTab`, и путь зависит от маршрута. На маршруте беседы вкладка встаёт в панель беседы на экране, в том числе из вложенной ленты хода. На странице агента, в том числе во вложенных лентах на ней, `useOpenTab` пишет вкладку в сохранённые вкладки беседы агента (`agent.threadId` из `AgentPageView`) и переводит сотрудника в эту беседу через `leaveTo` оболочки; там панель показывает вкладку. Панель есть только на маршруте беседы (`uxrd.md` FW-09). Перехода нет без действий оболочки (`ShellActionsContext`), и тогда карточка на странице агента «Открыть» не показывает.

#### KD-7: Одна форма расписания в двух оболочках

Форма из ленты открывается вкладкой, а страница «Расписания» оставляет окно (FR-09). `ScheduleForm` сейчас частная функция окна и сама рисует его подвал. Форма становится экспортом со своим рядом «Сохранить» и «Отмена»: окно передаёт ей закрытие окна, а вкладка — закрытие вкладки. Проверки, согласие и сохранение остаются в форме одни (AC-09.2).

#### KD-8: Живой вызов с открытым решением показан как ждущий

Строка вызова, который ждёт ответа сотрудника, показывает «ждёт подтверждения», а не «выполняется» (AC-05.1). Запись ответа хранит состояние вызова на момент чтения, а повторное чтение приносит только новые записи. Вызов, прочитанный до того, как открылось решение, так и остался бы «выполняется». Поэтому `awaitedToolsOf` в `to-feed.ts` берёт из `view.decisions` открытые решения агента ленты и называет их инструменты, а незавершённый вызов такого инструмента получает состояние `awaiting_confirmation`. Агент делает один вызов за раз, поэтому незавершённый вызов этого инструмента и есть тот, что ждёт; полное чтение беседы дало бы ему то же состояние.

## Terms

- **Реестр видов** — объект `FEED_WIDGETS`: класс каждого вида виджета и то, что этот класс требует от вида; вид вызова инструмента записан в нём по имени инструмента.
- **Вкладка** — открытый в панели предмет или вид беседы: вид вкладки из `PANEL_TABS` и его параметры; у предмета это ключ предмета и имя, которое показала карточка или список.
- **Ключ предмета** — то, по чему тело вкладки читает предмет: идентификатор документа или расписания, либо источник ленты и `seq` записи истории; у визуализации к ним добавляются начало и конец блока, у плана и предложения — `callId`; у виджета MCP App ключ — источник ленты и `callId` вызова.
- **Источник ленты** — беседа или агент, чью историю читает стор ленты `FeedStore`.
- **Стопка ожидания** — карточки открытых решений беседы над полем ввода.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер, контракты `@overture-os/contracts` и данные не меняются; все чтения идут нынешними маршрутами.
- Строки вызовов инструментов, групп вызовов и рассуждений рисуются как сейчас; меняются только набор вызовов, у которых строка есть, и состояние ждущего вызова (KD-8).
- Ширина панели, её ручка и правило складывания сайдбара на широком экране (chat-shell WS-02) остаются как есть.
- Окно расписания на странице «Расписания» и страница расписания остаются как есть (AC-09.3).
- Тела видов беседы — «Схема», «План», «Проверка», «Обучение» — остаются нынешними компонентами со своими состояниями (uxrd.md FW-03).
- Строки событий и строка отказа ответа остаются строками; в реестре они записаны лёгкими строками без раскрытия.

**Constraints**

- Вкладки живут только в браузере (PRD, Constraints): стор панели пишет их в `localStorage` (KD-3).
- Вкладки заменяют переключатель видов нынешней панели: контейнер `WorkspacePanel` остаётся, а `WorkspaceDrawer` уже 768 px становится полкой во всю ширину экрана своей шириной, не трогая общую переменную ширины левой полки (`uxrd.md` KD-5); меняется содержимое обоих.
- Стопка стоит в нынешнем подвале ленты рядом с полосой агентов и лотком; новой области нет (KD-5).
- Вложенная лента — та же лента, что на странице агента (KD-6).
- Реестр — расширение списка частей ленты, второго списка нет (KD-1).
- WCAG 2.1 AA и ширина от 360 px (NFR-02) выполняются по спецификациям дизайн-системы, которые цитирует UXRD.

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `features/chat`, `features/shell`, `features/agents`, `features/schedules`, `components/ui`, `hooks`: реестра видов, компактной карточки, стопки решений, хранения состояния в `localStorage` и общего вида состояний тела вкладки в вебе нет.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| реестр `FEED_WIDGETS` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | Пробовали `FEED_PART_COMPONENTS`: карта знает компонент части, но не класс и не виды класса (KD-1) |
| реестр вкладок `PANEL_TABS` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | Пробовали `SchemaTab`: пять значений без параметров, вкладку предмета не выразить (KD-2) |
| стор панели в `ShellServices` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Вкладки беседы на экране; сохраняет их в `localStorage` (KD-3) |
| `CompactCard` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | Пробовали `ScheduleCard`: он и есть компактная карточка одного вида и становится её видом (compact-card.md) |
| стопка ожидания `WaitingStack` | — | new | Пробовали `QueueTray`: лоток держит записи без раскрытия и действий; общая у них только область над полем ввода |
| `DecisionCard`, `QuestionCard`, `InstructionsCard` | — | extended | Тело и ряд действий в стопке; голову рисует стопка; в ленте их нет |
| `OfferCard`, `PlanCard` | — | extended | Тела вкладок плана и предложения (AC-04.4) |
| `RunCard` | — | extended | Строка хода с вложенной лентой; ленту получает функцией рисования из `NestedFeedContext` (KD-6) |
| `useOpenTab` | — | new | Пробовали `open` стора панели напрямую: на странице агента панели нет, и вкладке нужен переход в беседу агента через `leaveTo` (KD-6) |
| `AgentFeedProvider`, `useFeedRuntime` | — | reused | Стор и runtime вложенной ленты |
| `useThreadDocument` | — | reused | Компактный вид документа читает документ части (KD-1) |
| тела вкладок предметов | [read-on-open.md](../../code-system/patterns/read-on-open.md) | reused | `useResource` по ключу предмета (KD-4) |
| состояния тела `TabState` | — | new | Пробовали `DocumentError`, состояния `FocusRecord`, `ScheduleCard`: четыре разных записи одних состояний; FW-03 задаёт одни |
| `threadsApiClient`, `schedulesApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | reused | Чтения истории, документов, расписания; ответ на решение |
| `ScheduleForm` | — | extended | Экспорт формы со своим рядом кнопок (KD-7) |

## Acceptance Criteria

### FR-01: Каждый виджет относится к классу

- From the PRD: AC-01.1
- Вид вызова инструмента берёт один из трёх классов: лёгкую строку, карточку содержимого или `answer`. Вид класса `answer` стоит в ленте целиком на месте вызова, как визуализация в тексте ответа. Таких видов два: отчёт `present` и виджет MCP App — рамка высотой 120–480 px, чья «Открыть в панели» открывает вкладку `mcp_app` ([chat-forms design.md](../chat-forms/design.md), KD-5). Кроме них, ни один вид не стоит в ленте полным видом (DC-1).

### FR-02: Лёгкая строка раскрывается в ленте

- From the PRD: AC-02.1

### FR-03: Ход сабагента — вложенная лента

- From the PRD: AC-03.1, AC-03.2, AC-03.3
- Когда ход не загрузился, под строкой стоят ошибка и «Повторить» (`uxrd.md` MC-10), а «Повторить» читает ход снова.

### FR-04: Карточка содержимого открывается вкладкой

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6
- Когда тело вкладки не загрузилось, оно показывает ошибку и «Повторить» (`uxrd.md` MC-5), а «Повторить» читает предмет снова.

### FR-05: Карточки ожидания стоят над полем ввода

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-05.5, AC-05.6, AC-05.7

### FR-06: Панель держит вкладки

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4

### FR-07: Виды беседы — такие же вкладки

- From the PRD: AC-07.1, AC-07.2

### FR-08: Вкладки возвращаются в каждой беседе

- From the PRD: AC-08.1, AC-08.2, AC-08.3

### FR-09: Форма расписания из ленты — во вкладке

- From the PRD: AC-09.1, AC-09.2, AC-09.3

### FR-10: Один механизм для всех видов виджетов

- From the PRD: AC-10.1, AC-10.2, AC-10.3

## Design

### Architecture (C1–C4)

#### C2 · Containers

Схема показывает, куда ходит веб, когда открывает беседу с вкладками: список вкладок лежит в браузере, а сами предметы читаются из API.

```mermaid
---
title: "C2 · Containers — вкладки панели"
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
    @keyframes lit_c2fw{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2fw{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник открывает беседу"])
    subgraph os["Overture OS"]
        web["web<br/>лента и панель"]
        ls[("localStorage<br/>вкладки бесед")]
        api["api<br/>история, документы, расписания"]
    end
    entry --> web
    web e1@-->|"сохранить вкладки"| ls
    ls e2@-->|"вкладки беседы"| web
    web e3@-->|"ключ предмета"| api
    api e4@-->|"предмет"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2fw 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2fw 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2fw 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2fw 4.8s linear 3.6s infinite
    class e1 w1
    class e2 r2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class web changed
    class ls new
    class api unchanged
    class os boundary
```

`localStorage` — новое хранилище веба: ключ `aos_panel_tabs:<threadId>` на беседу (Contract Definitions, «Сохранённые вкладки»). API не меняется: веб читает те же маршруты, что сейчас.

#### C3 · Components: web

**web — карточка открывает вкладку**

```mermaid
---
title: "C3 · Components — web, карточка открывает вкладку"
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
    @keyframes lit_c3tab{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3tab{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник нажимает «Открыть»"])
    subgraph web["web"]
        card["1 · CompactCard<br/>вкладка из записи реестра"]
        store["2 · стор панели<br/>вкладки беседы"]
        tabs["3 · ряд вкладок<br/>PANEL_TABS"]
        body["4 · тело вкладки<br/>useResource по ключу"]
        client["5 · модуль API области"]
    end
    ls[("localStorage")]
    api["api"]
    entry --> card
    card e1@-->|"открыть вкладку"| store
    store e2@-->|"сохранить"| ls
    store e3@-->|"вкладки и выбранная"| tabs
    tabs e4@-->|"выбранная вкладка"| body
    body e5@-->|"ключ предмета"| client
    client e6@-->|"GET"| api
    api e7@-->|"JSON"| client
    client e8@-->|"предмет"| body
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tab 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tab 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3tab 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class card,tabs,body new
    class store changed
    class ls new
    class client,api unchanged
    class web boundary
```

`CompactCard` рисует две строки и «Открыть» по [компактной карточке](../../design-system/components/compact-card.md); что в строках и какую вкладку открыть, даёт запись вида в реестре. Ряд вкладок рисует таблетки по [вкладке-таблетке](../../design-system/components/tab-pill.md) и меню «+» на `dropdown-menu`. «×» таблетки стоит рядом с кнопкой вкладки внутри общей обёртки, потому что кнопка в кнопке недопустима; Delete на таблетке закрывает её. Вид `pill` в `components/ui/tabs.tsx` использует только панель, поэтому его правка не задевает другие экраны.

Тот же путь проходят «Открыть в панели» у визуализации, пункт меню «+», документ из списка «Документы» и «Спросить в стороне». Кнопка панели в шапке только меняет признак «открыта». Стор помнит в памяти кнопку, которая открыла каждую вкладку: Esc на ряду возвращает на неё фокус, если она ещё на экране, иначе фокус уходит на кнопку панели (`uxrd.md`, Accessibility).

**web — стопка ожидания**

```mermaid
---
title: "C3 · Components — web, ответ в стопке ожидания"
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
    @keyframes lit_c3stack{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3stack{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник отвечает на карточку"])
    subgraph web["web"]
        card["1 · карточка в стопке<br/>тело и ряд действий"]
        store["2 · FeedStore<br/>беседа и решения"]
        stack["3 · WaitingStack<br/>открытые решения"]
        rule["4 · toFeed<br/>строки вызовов"]
        row["5 · строка вызова<br/>исход одним словом"]
    end
    api["api"]
    entry --> card
    card e1@-->|"решение"| store
    store e2@-->|"POST решение"| api
    api e3@-->|"история и решения"| store
    store e4@-->|"открытые решения"| stack
    store e5@-->|"вид беседы"| rule
    rule e6@-->|"часть вызова"| row
    row ~~~ api
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3stack 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3stack 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3stack 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3stack 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3stack 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3stack 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class card,rule,row changed
    class stack new
    class store,api unchanged
    class web boundary
```

`WaitingStack` стоит в подвале ленты между лотком и полем ввода, везде, где сейчас стоит `FeedTray`: в беседе, на странице агента, в беседе проверки и во вкладке беседы рядом. Стопка держит только то, что видно на экране: какая карточка раскрыта и сворачивал ли сотрудник раскрытую. После ответа раскрывается следующая по порядку (AC-05.2). Подвал целиком ограничен по высоте правилом области над полем ввода из [лотка очереди](../../design-system/components/message-queue.md), а уже 768 px лоток сворачивается в строку, пока есть стопка.

`toFeed` перестаёт строить части `decision`, а `trayEntries` перестаёт искать решение для «К запросу»: «К запросу» раскрывает самую раннюю карточку стопки. `focusFeedCard` оставляет только переход к строке хода работающего агента. Карточку ждущего агента полоса агентов раскрывает в стопке, передавая ей идентификатор решения, который `stripAgents` уже находит во всём поддереве (AC-05.6).

**web — вложенная лента хода**

```mermaid
---
title: "C3 · Components — web, вложенная лента хода"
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
    @keyframes litr_c3run{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник раскрывает строку хода"])
    subgraph web["web"]
        row["1 · RunCard<br/>строка хода"]
        provider["2 · AgentFeedProvider<br/>стор и подписки агента"]
        store["3 · FeedStore агента"]
        list["4 · список сообщений<br/>без поля ввода"]
        reg["5 · FEED_WIDGETS<br/>вид по классу"]
    end
    api["api"]
    entry --> row
    row e1@-->|"agentId"| provider
    provider e2@-->|"чтение"| store
    store e3@-->|"история агента"| api
    api e4@-->|"страница"| store
    store e5@-->|"сообщения"| list
    list e6@-->|"имя части"| reg
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3run 7.2s linear 6s infinite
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
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class row changed
    class list,reg new
    class provider,store,api unchanged
    class web boundary
```

Список сообщений — та часть `ThreadRoot`, что рисует `ThreadPrimitive.Messages` с `ThreadMessage`; лента беседы и страница агента зовут её же. `RunCard` получает этот список функцией рисования из `NestedFeedContext`, которую ставит `Thread` на каждом экране с лентой (KD-6). Внутри вложенной ленты `useFeed()` отдаёт стор агента, поэтому компактная карточка там открывает вкладку с источником «агент». Куда встаёт вкладка, решает `useOpenTab` по маршруту (KD-6, AC-03.3). Отступ уровня и направляющая линия — по [строке хода](../../design-system/components/agent-run-card.md).

### Runtime Flows

#### Flow 1: беседа возвращает вкладки

**Starts when:** сотрудник перезагружает страницу беседы или переходит в другую беседу, for AC-08.1, AC-08.2, AC-08.3, AC-04.6

```mermaid
---
title: "Flow 1 · Беседа возвращает вкладки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_f1{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f1 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f1 13.2s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_f1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_f1 13.2s linear 12s infinite}
---
sequenceDiagram
    actor E as Сотрудник
    box web
        participant Shell as Оболочка
        participant Panel as Стор панели
        participant Body as Тело вкладки
    end
    participant LS@{ "type": "database" } as localStorage
    participant API as api
    E->>Shell: открывает беседу
    Shell->>Panel: беседа на экране
    Panel->>LS: прочитать вкладки беседы
    Note over Panel,LS: вкладки, выбранная, признак открыта
    Panel->>Body: выбранная вкладка, панель открыта
    Body->>API: GET предмет по ключу
    alt предмет есть
        API-->>Body: 200 предмет
        Body->>E: полный вид
    else предмета больше нет
        API-->>Body: 404 или нет записи
        Body->>E: «Больше нет» и «Закрыть вкладку»
    else ошибка чтения
        API-->>Body: ошибка
        Body->>E: ошибка и «Повторить»
    end
```

Панель, сохранённая скрытой, не монтирует тело и ничего не читает, пока сотрудник её не откроет (AC-08.3). Сервер Next панель не рисует: стор читает `localStorage` в браузере, и сохранённая открытой панель встаёт сразу после первого кадра. Дальше тело читает предмет снова только по событию из столбца «Читается снова» таблицы видов вкладок.

#### Flow 2: ответ на карточку в стопке

**Starts when:** сотрудник нажимает кнопку ответа на раскрытой карточке стопки, for AC-05.2, AC-05.3, AC-05.4

```mermaid
---
title: "Flow 2 · Ответ на карточку в стопке"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2{0%,10.0%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f2{0%,10.0%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f2 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f2 10.8s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as Сотрудник
    box web
        participant Stack as Стопка ожидания
        participant Feed as FeedStore
    end
    participant API as api
    E->>Stack: ответ на раскрытой карточке
    Stack->>Feed: decide
    Feed->>API: POST /api/decisions/:decisionId
    alt ответ принят
        API-->>Feed: 200
        Feed->>API: GET история после lastSeq
        API-->>Feed: решение resolved, вызов с исходом
        Feed-->>Stack: карточка ушла, раскрыта следующая
    else отказ
        API-->>Feed: ошибка
        Feed-->>Stack: строка ошибки на карточке
    end
```

Состояние решения хранит сервер; веб узнаёт о нём только из следующего чтения беседы, поэтому ответ, данный в другой копии карточки или вкладке браузера, убирает карточку так же. Строка вызова в ленте получает исход из той же страницы истории (AC-05.4).

#### Flow 3: вложенная лента хода растёт

**Starts when:** сотрудник раскрывает строку хода работающего сабагента, for AC-03.1, AC-03.2

```mermaid
---
title: "Flow 3 · Вложенная лента хода"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_f3{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f3 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f3 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f3 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f3 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f3 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f3 13.2s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f3 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f3 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f3 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f3 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_f3 13.2s linear 12s infinite}
---
sequenceDiagram
    actor E as Сотрудник
    box web
        participant Row as Строка хода
        participant Agent as Стор ленты агента
    end
    participant API as api
    E->>Row: раскрывает строку
    Row->>Agent: монтирует AgentFeedProvider
    Agent->>API: GET /api/agents/:agentId/history
    alt прочитано
        API-->>Agent: страница истории агента
        Agent-->>Row: шаги и ответ
    else не прочитано
        API-->>Agent: ошибка
        Agent-->>Row: ошибка и «Повторить»
    end
    API->>Agent: событие entries этого агента
    Agent->>API: GET история после lastSeq
    API-->>Agent: новый шаг
    Agent-->>Row: шаг в конце вложенной ленты
```

Событие `entries` приходит по нынешнему потоку `GET /api/events`, на который `AgentFeedProvider` подписан. Свёрнутая строка размонтирует провайдер, и подписки снимаются.

### Contract Definitions

Часть ничего не отдаёт другим частям: сервер не меняется. Здесь описано то, на что опирается разработчик следующего вида виджета, и формат, который веб сохраняет в браузере.

**Запись реестра `FEED_WIDGETS`**

- Лёгкая строка — ключ из `FEED_PART`, класс `row` и компонент строки, который получает данные части и сам раскрывается на месте; панель он не трогает.
- Карточка содержимого — ключ из `FEED_PART`, класс `card`, компонент компактного вида, который рисует `CompactCard` с полями своего вида, и вкладка, которую открывает «Открыть»: вид из `PANEL_TABS` и параметры из данных части.
- Вид вызова инструмента — ключ имени инструмента, класс `row`, `card` или `answer` и то же, что требует класс у части (у `answer` — только компонент вида); компонент получает вызов инструмента и при отказе или неразобранном результате рисует общую строку вызова. Запись необязательна: без неё вызов рисует общая строка вызова, а успешный вызов MCP с `mcp.app` — слот приложения MCP класса `answer` (KD-1).
- Карточка ожидания — ключ из `ConfirmationKind` и только компонент карточки в стопке: тело и ряд действий по [лотку очереди](../../design-system/components/message-queue.md), части 5 и 6. Голову, раскрытие и порядок даёт стопка.

**Вид вкладки `PANEL_TABS`**

- У вида есть значок, имя таблетки и тело. Имя таблетки у вида беседы — название вида, у предмета — `name` из параметров вкладки. Тело получает параметры вкладки и беседу.
- Вид беседы держит одну вкладку на беседу, а вид предмета — по одной на каждый ключ предмета.
- Тело предмета показывает загрузку, «Больше нет» и ошибку через `TabState`; «Больше нет» — это ответ 404 или отсутствие записи на месте ключа.

| Вид вкладки | Параметры | Чем читается | Читается снова |
|---|---|---|---|
| `schema`, `tasks`, `documents`, `run` | нет | нынешние тела видов беседы | как сейчас |
| `beside` | `threadId` беседы рядом | тело вкладки беседы рядом ([design-beside.md](./design-beside.md), KD-1) | изменения беседы — основным потоком, части ответа — вторым ([design-beside.md](./design-beside.md), KD-3) |
| `document` | беседа, `documentId`, `name` | `GET /api/threads/:threadId/documents/:documentId` | на изменение `entries` или `state` беседы, пока документ пишется, — нынешний `useThreadDocument` с `useReloadOnChange` |
| `report` | источник ленты, `seq` записи `child_report`, `name` | страница истории источника после `seq − 1` | нет |
| `visualization` | источник, `seq` ответа, начало и конец блока в тексте, `name` | та же страница истории | нет |
| `plan`, `offer` | `seq` ответа тренера, `callId`, `name` | вызов — страница истории беседы на экране после `seq − 1`; состояние — `view.training.run` стора ленты открытой беседы | нет: вызов читается один раз, а состояние плана или предложения меняется вместе со стором ленты |
| `schedule` | `scheduleId`, `name` | `GET /api/schedules/:scheduleId` | после своего сохранения в форме |
| `mcp_app` | источник ленты, `callId` вызова, `name` | часть вызова — в ленте источника по `callId`; HTML виджета — `POST /api/agents/:agentId/mcp-apps` ([chat-forms design.md](../chat-forms/design.md#contract-definitions)) | HTML виджета — при каждом показе |

`name` — имя, которое показала карточка или список «Документы»; таблетка показывает его без чтения. План или предложение, которого нет в `view.training.run`, тело показывает как «Больше нет». Источник ленты — беседа (`GET /api/threads/:threadId/history`) или агент (`GET /api/agents/:agentId/history`). Карточка расписания есть только у успешного вызова `manage_schedule`, чей результат назвал расписание, поэтому у вкладки `schedule` всегда есть `scheduleId`.

**Операции стора панели**

- **open** — получает беседу, вкладку и кнопку, которая её открыла. Находит вкладку с тем же видом и ключом предмета и заменяет её параметры на месте, а без такой добавляет вкладку в конец ряда; затем выбирает её и открывает панель этой беседы. Для беседы не на экране open меняет её сохранённое значение; так «Обучение» и «Открыть» на странице агента кладут вкладку перед переходом в беседу (KD-2, KD-6).
- **select** — выбирает вкладку беседы на экране.
- **close** — закрывает вкладку. Если она была выбрана, выбирается соседняя справа, без неё — слева; закрытие последней скрывает панель.
- **toggle** — открывает или скрывает панель беседы на экране, не трогая вкладки.

**Сохранённые вкладки**

- Ключ `localStorage` — `aos_panel_tabs:<threadId>`, один на беседу; стор пишет значение целиком.
- Значение — JSON: вкладки беседы по порядку с видом и параметрами, у вкладки предмета это ключ и `name`; ключ выбранной вкладки и признак «панель открыта». Кнопки-открыватели не хранятся.
- Схема разбора лежит в вебе рядом со стором (KD-3).

**Error handling**

- Ошибка чтения тела вкладки показывает ошибку и «Повторить» (`uxrd.md` MC-5); `useResource` пишет её в лог один раз.
- Отказ ответа на решение остаётся на карточке в стопке по правилам её спецификации (Flow 2).

### State Transitions and Invariants

Панель одной беседы проходит три состояния.

```mermaid
---
title: "Панель одной беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
stateDiagram-v2
    [*] --> Скрыта
    Скрыта --> Пустая: кнопка панели, вкладок нет
    Скрыта --> СВкладкой: кнопка панели или open
    Пустая --> СВкладкой: пункт меню «+»
    СВкладкой --> СВкладкой: open, select, close не последней
    СВкладкой --> Скрыта: close последней, кнопка панели, «×» панели
    Пустая --> Скрыта: кнопка панели, «×» панели
```

**Invariants**

1. Панель меняют только действия сотрудника: никакое событие ленты, решение или чтение беседы не открывает панель и не меняет выбранную вкладку (AC-05.7, AC-06.4).
2. В одной беседе нет двух вкладок с одинаковым видом и ключом предмета и нет двух вкладок одного вида беседы.
3. Пока панель открыта и вкладки есть, одна из них выбрана.
4. Вкладки одной беседы не видны в другой: стор держит вкладки беседы на экране и при смене беседы читает её сохранённые.
5. Карточка ожидания есть только в стопке: ни одна лента — беседы, вложенная, страницы агента — не рисует решение.

## Security Considerations

- **Authentication & Authorization**: новых входов нет; тела вкладок читают нынешние маршруты с теми же правами, и чужой предмет отвечает 404 — вкладка показывает «Больше нет».
- **Sensitive Data Handling**: в `localStorage` лежат виды, ключи предметов и имена, которые показали карточки, без содержимого предметов. Другой человек в том же профиле браузера может прочитать сохранённое имя предмета, но не сам предмет: тело читает предмет с сервера с правами вошедшего сотрудника. Для PoC это принятый компромисс.

## Risks and Mitigation

- **Второй runtime assistant-ui внутри части сообщения может не заработать** — тогда вложенную ленту придётся строить иначе; вероятность средняя: на уровне экрана вложение уже работает. Спайк S-1 до работы над строкой хода: в беседе раскрыть строку хода сабагента с вызовами и визуализацией. Критерии в браузере: шаги и ответ сабагента видны под строкой, вызов раскрывается на месте, «Открыть» карточки открывает вкладку, лента беседы не теряет своих сообщений и прокрутки, в консоли нет ошибок. При провале KD-6 возвращается владельцу дизайна до работы над строкой.
- **Подвал выше предела высоты на телефоне** — открытая клавиатура меняет видимую высоту по-разному в браузерах. Проверка в браузере на 360 × 640 с клавиатурой: стопка, лоток и полоса не выше 40 % видимой высоты, ряд действий карточки виден.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-01 | Initial version |
| 1.1 | 2026-12-01 | Owner review: key per conversation, waiting entries without class, `document` feed part, agent-page «Открыть», re-read rules, only PRD criteria |
| 1.2 | 2026-12-01 | In step with the built code: item tabs carry `name`, plan/offer state from `view.training.run`, `savedRecordsOf`, KD-8 `awaitedToolsOf`, `NestedFeedContext`, `useOpenTab` |
| 1.3 | 2026-12-06 | Tab kind `aside` replaced by `beside` of part `beside` (design-beside.md); AC-07.3 moved to AC-13.2 |
| 1.4 | 2026-12-06 | Чистка от устаревших описаний |
| 1.5 | 2026-12-12 | Фича chat-library: запись реестра по имени инструмента — единственный путь своего вида вызова, класс `answer` только у инструментов (FR-01), записи `manage_schedule`, `manage_task`, `notepad_create`, `present`, `procedure`; карта частей и набор инструментов `Toolkit` строятся из реестра (KD-1) |
| 1.6 | 2026-12-12 | Фича chat-forms: виджет MCP App — второе исключение правила «полный вид — только вкладкой» после `present`: слот приложения MCP класса `answer` без записи по имени, рамка 120–480 px в ленте, вкладка `mcp_app` (KD-1, FR-01, Contract Definitions) |
