# Трекер: приоритет, срок, метки, подзадачи, доска — Design Document — web

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть строит в вебе всё, что сотрудник видит из этой фичи: приоритет, срок, метки и счёт подзадач в строке «Задач», блок свойств и секцию подзадач на экране задачи и доску из шести колонок по статусам. Все экраны читают и пишут через существующий клиент трекера по контракту части `server`. Доска — второй вид того же списка: она читает задачи всех статусов, а перенос карточки шлёт ту же правку статуса, что шапка задачи. Метка с экрана задачи приходит на «Задачи» адресом, а выбор «Список» или «Доска» запоминается в этом браузере под ключом сотрудника. Перетаскивание делает общий модуль на событиях указателя, который раньше строит history-organisation; без мыши карточку переносит её кнопка статуса.

- **Не меняется**: API и его контракт (часть `server`), шапка экрана задачи, лента, беседы, диалог поручения и группы списка.
- **Главный риск**: в карточке ссылка и кнопка статуса стоят внутри одного перетаскиваемого элемента; клик после переноса не должен открыть задачу, а нажатие на кнопку не должно начать перенос ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

Ниже KD-n — решения этого дизайна; решения UXRD и части `server` названы с приставкой.

#### KD-1: «Задачи» — один экран с двумя видами над одним чтением списка, а вид, статус, метка и порядок входят в ключ чтения

Список и доска показывают одни и те же задачи, поэтому `TasksScreen` держит четыре выбора — вид, фильтр статуса, метку и порядок — и читает список одним `useResource`, ключ которого собран из всех параметров запроса ([read-on-open.md](../../code-system/patterns/read-on-open.md)). Список шлёт свой фильтр статуса, доска — `status=all`; метка и порядок общие для обоих видов (UXRD KD-3, KD-4). Смена любого выбора меняет ключ и показывает загрузку, как сегодня смена фильтра статуса. Группы списка и колонки доски веб строит из плоского ответа без своей сортировки, потому что сервер уже упорядочил строки (server KD-3). Своё изменение — создание задачи, перенос карточки — перечитывает список тем же `reload`, а чужое, отчёт агента, приходит прежним `useReloadOnAnyChange` по событию `state` беседы (server KD-6; AC-08.4).

Ключ без новых параметров с `reload` при каждой смене показывал бы строки прежнего выбора, пока не придёт ответ. Отдельный стор для доски стал бы вторым хранилищем одного списка, а сортировка в вебе — второй копией правила сервера.

#### KD-2: Метка приходит на «Задачи» параметром адреса `label`, который экран читает один раз и убирает; вид хранится в `localStorage` под ключом сотрудника

Метка в свойствах задачи — ссылка (tracker-labels.md, «Правка»), поэтому фильтр открывается ссылкой, в том числе в новой вкладке. Построитель адреса списка в `shell-route` получает необязательную метку и ставит её параметром `label`, а `parseShellRoute` параметр не читает: путь остаётся видом `tracker` ([shell-route.md](../../code-system/patterns/shell-route.md)). `TasksScreen` при монтировании читает метку из адреса до первого чтения списка и убирает параметр из адреса, как оболочка убирает `m` у ссылки на сообщение (history-organisation design-web.md, KD-3). Так фильтр по метке живёт один заход, как фильтр статуса (UXRD KD-3). Перенос `createdHandoff` и стор оболочки отвергнуты: оба живут в памяти вкладки, и ссылка в новой вкладке открыла бы «Задачи» без фильтра.

Вид — единственный выбор, который переживает перезагрузку (UXRD KD-3). Экран пишет его в ключ `localStorage`, в котором есть `CurrentUser.id`, и читает, когда сотрудник известен; значение разбирает схема, а неразобранное читается как «Список». Это исключение стора оболочки, только без стора: выбор нужен одному экрану ([shell-store.md](../../code-system/patterns/shell-store.md), «Исключение»). Cookie не нужна: первым кадром «Задач» всё равно стоит загрузка ([pre-paint-preference.md](../../code-system/patterns/pre-paint-preference.md)).

#### KD-3: Доска стоит в новом варианте контейнера `full`, перетаскивание берёт общий модуль указателя, а перенос мышью и кнопкой зовёт одну функцию

Шесть колонок по 200 px не помещаются в колонку 1024 px, поэтому `PageContainer` получает третий вариант `full` без предела ширины (page-container.md, «Во всю ширину»). Доска прокручивается вбок внутри своей области, и страница вбок не едет (NFR-04). Перетаскивание делает модуль на событиях указателя из history-organisation (её design-web.md, KD-6): только мышь и тачпад, порог сдвига, захват указателя, приёмник по элементу под указателем, Esc и гашение клика после переноса. History-organisation строит этот код внутри списка бесед. Доска — второй пользователь, поэтому эта часть выносит его в общий хук веба и добавляет вызывающему положение указателя ([pointer-drag.md](../../code-system/patterns/pointer-drag.md)).

Остальное доска рисует сама: копию карточки с тенью за указателем, приёмник — колонку целиком, прокрутку вбок, пока указатель стоит у края области. На кнопке статуса перенос не начинается, её нажатие только открывает меню. Отпускание над другой колонкой и выбор в меню кнопки зовут одну функцию переноса: она ставит карточке ожидающий статус, объявляет MC-10, шлёт `PATCH` статуса и перечитывает список. Ожидающий статус держит карточку в новой колонке до следующего ответа списка, поэтому отказ сам возвращает карточку или убирает её (tracker-board.md, «Ошибка», «Карточка ушла»). `@dnd-kit` и HTML5 drag-and-drop отвергнуты в history-organisation KD-6 по причинам, которые верны и здесь. Без прокрутки у края перенос в дальнюю колонку при ширине карточки содержимого меньше шести колонок требовал бы колеса с Shift.

#### KD-4: Кнопка статуса карточки и выбор приоритета — триггеры одного меню значения, вынесенного из `TrackerStatusSelect`

Карточке нужен статус иконочной кнопкой с тем же меню, состояниями и клавишами, что у выбора в шапке (tracker-status.md, «Кнопка»). Свойствам нужен выбор приоритета той же формы: кнопка `ghost` `sm`, меню из пунктов с иконкой и галочкой у текущего, индикатор вместо шеврона при сохранении (tracker-fields.md, «Выбор»). Поэтому меню и состояния `TrackerStatusSelect` становятся одним меню значения трекера: ему передают пункты по порядку, текущее значение, доступное имя и вид триггера — с меткой и шевроном или одной иконкой. Единственный нынешний вызывающий, шапка экрана задачи, получает тот же триггер с меткой и работает как сейчас. Копия меню для приоритета дала бы два места для клавиш, галочки и индикатора, а новый вид триггера только у выбора статуса не покрыл бы приоритет.

#### KD-5: Поля сохраняются выбором через общий `patch` экрана задачи; метки приводит схема contracts, срок читается как календарный день

Сегодня шапка ставит новый статус на экран до ответа и держит его, пока перечитанная задача не заменит прежнюю. Этот механизм становится ожидающей правкой для всех полей: экран показывает задачу с наложенной правкой, а прежний `patch` шлёт её, пишет журнал, показывает отказ task-tracker MC-7 и перечитывает задачу. Так отказ возвращает прежнее значение без своего кода (tracker-fields.md, «Ошибка»). Отдельное состояние на каждое поле дало бы четыре копии одного механизма.

Метки до отправки приводит функция схемы `packages/contracts`, которой их приводит и сервер (server KD-7), поэтому веб сразу показывает метку в нижнем регистре и не шлёт повтор. Срок — день `YYYY-MM-DD` контракта: поле даты отдаёт его как есть, а `formatDay` читает и печатает строку дня без времени в UTC, поэтому календарный день не сдвигается ни в каком поясе; моменты времени печатаются прежними форматами. Сегодня `formatDay` читает такую строку как полночь UTC, а печатает в поясе браузера, и в поясе с отрицательным сдвигом показал бы предыдущий день. `localDate` переезжает к `formatDay` из правила расписания, и просрочку решает одна чистая функция: срок раньше сегодняшнего `localDate`, статус не `done` и не `cancelled` ([pure-decision.md](../../code-system/patterns/pure-decision.md); AC-06.2).

#### KD-6: Экран задачи сохраняет нынешний перелом, свойства стоят в разметке первыми, а порядок Tab равен порядку разметки на любой ширине

Экран складывается в одну колонку, когда колонка страницы уже 768 px (`TASK_GRID`), а UXRD называет для этого 1024 px окна. Вторая граница дала бы экрану две раскладки на одном промежутке ширин, поэтому перелом остаётся прежним. Свойства — отдельный элемент разметки перед описанием: в одной колонке они первый блок под шапкой, в двух — блок справа над беседами, и в обоих случаях первая остановка Tab после шапки (UXRD KD-1). Порядок разметки — свойства, описание, подзадачи, беседы, лента; беседы и сегодня стоят в разметке перед лентой. Ленту раньше бесед только на широком экране дал бы лишь CSS `order`, а Tab идёт по разметке, а не по картинке (WCAG 2.4.3).

#### KD-7: Подзадачи собраны из частей списка: поле «Новая задача» с родителем, строка из частей строки списка и неизменный диалог поручения, которому строка сначала читает вид подзадачи

Поле «Новая задача» уже создаёт задачу по Enter, держит фокус, показывает ошибку под собой и объявляет создание (task-tracker TT-04). С id родительской задачи и своими текстами оно же служит полем «Новая подзадача» (TX-08). Строка подзадачи собрана из тех же частей, что строка списка: иконка статуса, приоритет, срок, состояние беседы и скрытое имя ссылки (MC-9); в `li` рядом со ссылкой стоит «Поручить агенту». `DelegateDialog` берёт `TrackerTaskView`: он начинает с агента прошлого поручения и предупреждает о работающей беседе. У строки есть только `TrackerTaskSummary` без бесед, поэтому кнопка сначала читает вид подзадачи `trackerApi.get` и открывает диалог с ним; диалог не меняется. Диалог от данных строки потерял бы агента прошлого поручения и предупреждение.

Подтверждение удаления — тот же `ConfirmDialog` с текстом строкой: строка MC-11 входит в ту же строку каталога сообщением ICU `plural` по числу подзадач, а без подзадач её нет (TX-10). Новый абзац у `ConfirmDialog` ради одной строки менял бы компонент, которым пользуются десять экранов.

## Terms

- **Вид** — «Список» или «Доска» на странице «Задачи»; оба показывают одни задачи.
- **Ожидающее значение** — значение, которое экран показывает сразу после выбора сотрудника и держит, пока следующее чтение не принесёт сохранённое: статус карточки на доске, поле в свойствах задачи. На экране задачи такие значения собраны в одну **ожидающую правку**.
- **Модуль перетаскивания** — общий код веба на событиях указателя, который начинает, ведёт и заканчивает перенос мышью; что значит отпускание, решает вызывающий.
- **Полоса метки** — строка «Метка: {метка} ×» над списком и доской (UXRD, Terms).

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — текст интерфейса через next-intl на клиенте.

Часть покрывает FR-06 – FR-08 и NFR-04. Маршруты, формы ответа, фильтр, порядок, счёт подзадач и коды отказов задаёт часть `server` ([Contract Definitions](./design-server.md#contract-definitions)); веб их не определяет заново.

**Out of scope**

- Подсказки меток (FR-09) отложены вместе со своим маршрутом.
- Строки подзадач на экране родительской задачи обновляются при своих действиях и при перечитывании экрана по его беседам и переподключению, а не по событиям бесед подзадач. Сервер не шлёт события с родительской задачей (server KD-6), а живой ход подзадач виден в списке и на доске.
- Шапка экрана задачи, лента, беседы, группы списка и диалог поручения, кроме текста его подсказки.
- Перенос карточки с клавиатуры перетаскиванием: клавиатура переносит кнопкой статуса (tracker-board.md, «Клавиатура»).
- Ручной порядок карточек в колонке и скрытие колонок (PRD, Won't Have).

**Constraints**

- **Контракт сервера раньше веба.** Сегодня в `packages/contracts` нет новых полей, параметров и кода `TRACKER_NESTED_SUBTASK`. Часть строится после того, как часть `server` положит их туда, и типов трекера своих не объявляет.
- **От 360 px (NFR-04).** Страница вбок не прокручивается: вбок едет только область доски. У переноса есть путь без перетаскивания — кнопка статуса, а под грубым указателем перетаскивание не начинается вовсе (вариант `pointer-coarse:`, как у строки беседы).
- **WCAG 2.1 AA.** Имена, роли и фокус — по спецификациям компонентов и UXRD Accessibility; объявления идут ключом и значениями через `announcer`, как сейчас.
- **Текст.** Английский — язык по умолчанию, русский живёт только в каталоге `ru`; счёт «ещё {N} меток» и MC-11 — сообщения ICU `plural` в обоих языках ([interface-text.md](../../code-system/patterns/interface-text.md)).
- **Журнал.** Обработчики пишут id задачи, id родительской задачи, имена изменённых полей и длительность, без названий, описаний и текста меток, как сейчас пишут `tracker: task saved` и `tracker: task created`.
- **Тесты.** Юнит-тесты — правило просрочки и чтение дня в `formatDay` в поясе с отрицательным сдвигом. Интеграционные — перенос кнопкой статуса с отказом 404, ссылка метки и создание подзадачи — пишутся после проверки владельца в браузере и идут в CI. Тесты экранов трекера подменяют свои чтения сами, как сейчас; общего ответа по умолчанию для `/api/tracker/*` нет, потому что трекер читают только его экраны.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `trackerApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | список принимает метку, порядок и `all`; создание — `parentId` |
| Чтение «Задач» и экрана задачи | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | ключ списка из вида, статуса, метки и порядка (KD-1) |
| Адрес списка с меткой | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | построитель адреса списка ставит `label` (KD-2) |
| Вид «Задач» в `localStorage` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | исключение для экрана без стора (KD-2) |
| `PageContainer` | [page-container.md](../../code-system/patterns/page-container.md) | extended | вариант `full` (KD-3) |
| Модуль перетаскивания | [pointer-drag.md](../../code-system/patterns/pointer-drag.md) | extended | выносит перетаскивание списка бесед (history-organisation KD-6) в общий хук веба и добавляет положение указателя (KD-3) |
| Правило просрочки | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | правила дня в вебе нет; у расписания только «в прошлом» для времени запуска |
| Доска, колонка, карточка | — | new | искали в списке трекера, группе истории и таблице данных; колонок и переноса нет ни у одного (tracker-board.md, Purpose) |
| Метки задачи | — | new | метка состояния не интерактивна, пилюля упоминания ведёт на беседу (tracker-labels.md, Purpose) |
| Приоритет, срок и счёт | — | new | метка состояния и статус не дают уровня, дня и счёта (tracker-fields.md, Purpose) |
| Текст интерфейса | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | ключи `tracker`, сообщения `plural`, действия отказа «create_subtask» и «move» |

## Acceptance Criteria

DC-n ниже — критерии этого дизайна.

### FR-06: поля в списке и на экране задачи

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4, AC-06.5.
- Когда сотрудник выбирает метку в свойствах задачи, открываются «Задачи» в запомненном виде с полосой метки, а в адресе после открытия параметра метки нет; перезагрузка страницы показывает «Задачи» в запомненном виде без фильтра по метке (DC-1).
- Когда сотрудник выбрал «Доску» и перезагрузил страницу, «Задачи» открываются доской; другой сотрудник в том же браузере видит «Список» (DC-2).
- Когда сервер отказал в сохранении приоритета, срока или меток, на экране снова сохранённое значение, а сотрудник видит уведомление task-tracker MC-7 (DC-3).
- Срок задачи показан тем днём, который в нём сохранён, в любом поясе браузера (DC-4).

### FR-07: подзадачи на экране задачи

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4, AC-07.5.
- Когда сервер отказал в создании подзадачи, текст остаётся в поле, а под полем стоит ошибка MC-8 (DC-5).
- Когда сотрудник удалил подзадачу, открывается экран родительской задачи с уведомлением task-tracker MC-13 и фокусом на её `h1` (DC-6).

### FR-08: доска

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4, AC-08.5, AC-08.6.
- Когда сервер отказал в переносе по другой причине, чем удалённая задача, карточка возвращается в прежнюю колонку, а сотрудник видит «Не удалось перенести: {причина}» (MC-10, DC-7).
- Под грубым указателем перетаскивание карточки не начинается, а кнопка статуса меняет статус так же, как перенос (NFR-04, DC-8).

## Design

### Architecture (C1–C4)

C1 и C2 не меняются: веб зовёт тот же api, а новый ключ `localStorage` лежит в хранилище браузера, куда веб уже пишет вкладки панели беседы. C3 показывает три пути внутри `web`.

#### C3 · Components: web

**web — чтение «Задач»**

```mermaid
---
title: "C3 · Components — web, чтение «Задач»"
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
    @keyframes litr_txw1{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник открывает «Задачи»<br/>или меняет вид, метку, порядок"])
    subgraph web["web"]
        live["useReloadOnAnyChange<br/>события бесед"]
        screen["2 · TasksScreen<br/>вид, статус, метка, порядок"]
        list["список<br/>строки по группам"]
        board["6 · доска<br/>карточки по колонкам"]
        client["3 · trackerApi<br/>клиент трекера"]
    end
    api["api"]
    store[("1 · localStorage<br/>вид сотрудника")]
    client ~~~ api
    entry --> screen
    live -->|"перечитать"| screen
    store e1@-->|"сохранённый вид"| screen
    screen e2@-->|"статус, метка, порядок"| client
    client e3@-->|"GET задач"| api
    api e4@-->|"плоский список"| client
    client e5@-->|"разобранный ответ"| screen
    screen e6@-->|"задачи вида доски"| board
    screen -.->|"или вид списка"| list
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw1 7.2s linear 6s infinite
    class entry entry
    class screen,client,list changed
    class board new
    class live,store,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

- **`TasksScreen`** при монтировании забирает метку из адреса и вид из `localStorage`, затем читает список (KD-1, KD-2). Над видом стоят полоса метки и поле «Новая задача»; создание задачи снимает фильтр по метке, а в виде списка ещё и возвращает фильтр «Открытые», как сейчас (TX-03). Сегменты «Список · Доска» — группа «Вид» правила расписания, вынесенная в общий компонент.
- **Список** раскладывает строки по группам статуса в порядке ответа; строка показывает родителя, метки, приоритет, срок с отметкой просрочки и счёт подзадач (tracker-list.md), а скрытое имя ссылки называет их в порядке MC-9.
- **Доска** раскладывает тот же ответ по шести колонкам в порядке `TRACKER_STATUSES`; при фильтре по метке без задач вместо колонок стоит пустое состояние MC-3 (TX-06).

**web — перенос карточки**

```mermaid
---
title: "C3 · Components — web, перенос карточки"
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
    @keyframes lit_txw2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_txw2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник отпускает карточку<br/>над другой колонкой"])
    subgraph web["web"]
        drag["1 · модуль перетаскивания<br/>мышь, порог, Esc"]
        menu["меню значения<br/>кнопка статуса"]
        board["2 · доска<br/>функция переноса"]
        client["3 · trackerApi<br/>клиент трекера"]
        screen["TasksScreen<br/>чтение списка"]
    end
    api["api"]
    entry --> drag
    drag e1@-->|"колонка под указателем"| board
    menu -->|"статус из меню"| board
    board e2@-->|"новый статус"| client
    client e3@-->|"PATCH задачи"| api
    api e4@-->|"вид или отказ"| client
    client e5@-->|"исход"| board
    board e6@-->|"перечитать список"| screen
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw2 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw2 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw2 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw2 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw2 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw2 7.2s linear 6s infinite
    class entry entry
    class drag,menu,client,screen changed
    class board new
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
```

- **Модуль перетаскивания** начинает перенос только с карточки вне её кнопки статуса и только мышью или тачпадом, после сдвига из спецификации; доска отмечает колонки как приёмники (KD-3).
- **Функция переноса доски** — одна для отпускания и для меню кнопки статуса. Своя колонка и место вне колонок её не зовут.

**web — экран задачи: свойства и подзадачи**

```mermaid
---
title: "C3 · Components — web, экран задачи"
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
    @keyframes lit_txw3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_txw3{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник меняет поле<br/>или создаёт подзадачу"])
    subgraph web["web"]
        props["1 · свойства<br/>приоритет, срок, метки"]
        subtasks["подзадачи<br/>поле и строки"]
        page["2 · TaskPage<br/>ожидающая правка, patch"]
        client["3 · trackerApi<br/>клиент трекера"]
    end
    api["api"]
    entry --> props
    props e1@-->|"новое значение"| page
    subtasks -->|"подзадача создана"| page
    page e2@-->|"правка полей"| client
    client e3@-->|"PATCH задачи"| api
    api e4@-->|"вид или отказ"| client
    client e5@-->|"исход, затем вид"| page
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw3 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw3 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_txw3 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw3 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_txw3 6s linear 4.8s infinite
    class entry entry
    class page,client changed
    class props,subtasks new
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
```

- **Свойства** — пары «подпись — значение»: у подзадачи первой стоит «Задача» со ссылкой на родительскую, затем приоритет и срок (меню значения и поповер срока) и метки (TX-07, TX-09). Поповер срока — поле даты правила расписания в `Popover`, который ниже 768 px уже рисует нижний лист. «Сохранить» недоступна, пока дата неполная или пустая; «Снять срок» шлёт `dueDate: null`.
- **Метки** в свойствах — ссылки на адрес списка с меткой, × у каждой и «+ Метка», которая открывает поле. Enter приводит текст схемой contracts и добавляет метку, если такой ещё нет; поле ограничено `TRACKER_LABEL_MAX_LENGTH`. Отказ сервера возвращает прежние метки, а текст неудачной метки снова стоит в поле.
- **Подзадачи** — секция только у задачи верхнего уровня: заголовок со счётом из `subtaskCounts`, строки `subtasks` в порядке ответа и поле «Новая подзадача» (KD-7). После создания и после поручения из строки экран перечитывает вид задачи.
- **`TaskPage`** держит ожидающую правку, объявляет MC-12 при выборе и зовёт прежний `patch` (KD-5). Удаление подзадачи ведёт на экран её родительской задачи, удаление задачи — на «Задачи», как сейчас.

### Runtime Flows

#### Flow 1: сотрудник переносит карточку на доске

**Starts when:** сотрудник отпускает карточку над другой колонкой или выбирает статус в меню её кнопки, для AC-08.2, AC-08.3, DC-7.

```mermaid
---
title: "Flow 1 · перенос карточки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf1w{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf1w{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_txf1w 7.2s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_txf1w 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_txf1w 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_txf1w 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_txf1w 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_txf1w 7.2s linear 6s infinite}
---
sequenceDiagram
    box web
        participant B as доска «Задач»
    end
    participant A as api
    Note over B: карточка уже в новой колонке, индикатор на кнопке, объявление MC-10
    B->>A: PATCH задачи, новый статус
    alt принято
        A->>B: 200 вид задачи
    else задача удалена
        A->>B: 404 TRACKER_TASK_NOT_FOUND
        Note over B: уведомление «задача удалена, статус не изменён»
    else другой отказ
        A->>B: отказ с причиной
        Note over B: уведомление «Не удалось перенести»
    end
    B->>A: GET задач, status=all, метка, порядок
    A->>B: задачи по колонкам
    Note over B: карточка в колонке сохранённого статуса или ушла с доски
```

Перенос ничего не пишет в вебе, кроме ожидающего статуса карточки, а его заменяет первый ответ списка. После переноса фокус стоит на кнопке статуса перенесённой карточки в её новой колонке, и колонка прокручивается к ней (tracker-board.md, «Фокус после переноса»). Карточка, которая переехала по отчёту агента, приходит тем же чтением по событию беседы, без объявления (AC-08.4).

#### Flow 2: сотрудник меняет поле в свойствах задачи

**Starts when:** сотрудник выбирает приоритет, сохраняет или снимает срок, добавляет или снимает метку, для AC-06.5, AC-01.1 – AC-01.3, AC-02.1, AC-02.2, DC-3.

```mermaid
---
title: "Flow 2 · поле задачи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf2w{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf2w{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_txf2w 6s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_txf2w 6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_txf2w 6s linear 2.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_txf2w 6s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_txf2w 6s linear 4.8s infinite}
---
sequenceDiagram
    box web
        participant P as экран задачи
    end
    participant A as api
    Note over P: новое значение уже на месте, объявление MC-12
    P->>A: PATCH задачи, priority, dueDate или labels
    alt принято
        A->>P: 200 вид задачи
    else отказ
        A->>P: отказ с причиной
        Note over P: уведомление task-tracker MC-7
    end
    P->>A: GET задачи
    A->>P: вид задачи
    Note over P: на экране сохранённые значения
```

Метки уходят всем списком: экран шлёт `labels` из уже показанных меток вместе с новой или без снятой. Строка списка получает новые значения, когда сотрудник вернётся на «Задачи»: экран списка читает задачи при каждом монтировании (AC-06.5).

#### Flow 3: сотрудник создаёт подзадачу

**Starts when:** сотрудник нажимает Enter в поле «Новая подзадача», для AC-07.1, DC-5.

```mermaid
---
title: "Flow 3 · создание подзадачи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf3w{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf3w{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf3w 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_txf3w 6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_txf3w 6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_txf3w 6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_txf3w 6s linear 4.8s infinite}
---
sequenceDiagram
    box web
        participant P as экран задачи
    end
    participant A as api
    P->>A: POST задачи с parentId
    alt создана
        A->>P: 201 вид подзадачи
        Note over P: поле пустое, фокус в нём, объявление MC-8
        P->>A: GET задачи
        A->>P: вид с подзадачами и счётом
    else отказ
        A->>P: отказ с причиной
        Note over P: текст в поле, ошибка MC-8 под полем
    end
```

Пока запрос идёт, поле только для чтения и показывает индикатор, поэтому фокус остаётся в нём, как у поля «Новая задача». Отказ `TRACKER_NESTED_SUBTASK` веб показывает тем же текстом MC-8 с причиной сервера: на экране подзадачи поля нет, и отказ возможен, только если вид устарел.

### Contract Definitions

Маршруты, формы и коды отказов, которые веб читает и шлёт, определены в [design-server.md](./design-server.md#contract-definitions): `GET /api/tracker/tasks?status=&label=&sort=`, `POST /api/tracker/tasks` с `parentId`, `PATCH /api/tracker/tasks/:id` с `priority`, `dueDate`, `labels`, `DELETE /api/tracker/tasks/:id`, `TrackerTaskSummary`, `TrackerTaskView`, функция приведения меток и `TRACKER_LABEL_MAX_LENGTH`. Ниже — только то, что эта часть отдаёт сама.

**Адрес списка с меткой**

- **`/tasks?label=<метка>`** — открывает «Задачи» с фильтром по метке. Адрес строит только построитель адреса списка в `shell-route`. `parseShellRoute` параметр не читает, а экран забирает его при монтировании и убирает из адреса (KD-2).

**Модуль перетаскивания** — общий для списка бесед history-organisation и доски ([pointer-drag.md](../../code-system/patterns/pointer-drag.md)):

- Вызывающий даёт исходный элемент, отметку приёмников и действие отпускания. Модуль начинает перенос только при `pointerType` мыши и после порога сдвига, который передаёт вызывающий.
- Во время переноса вызывающий получает положение указателя и приёмник под ним, а при отпускании — приёмник или ничего. Esc отменяет перенос без действия.
- Клик сразу после переноса гасится, чтобы ссылка в источнике не открылась; клик без переноса проходит как обычно.

**`PageContainer`**

- Вариант `full` — колонка во всю ширину карточки содержимого с теми же полями 16 px, отступами и прокруткой, что у `narrow` и `wide` (page-container.md). Его выбирает только «Задачи» в виде доски.

**Вид в браузере**

- Ключ `localStorage` с `CurrentUser.id` хранит `list` или `board`; другое значение и пустой ключ читаются как `list`.

**Как веб показывает отказы**

- Чтение списка или доски не удалось — ошибка списка task-tracker MC-5 и «Повторить» вместо строк или колонок; перечитывание после своего изменения оставляет прежние строки, как сейчас.
- Перенос карточки: 404 `TRACKER_TASK_NOT_FOUND` — уведомление MC-10 «задача удалена, статус не изменён», карточка уходит после перечитывания (AC-08.3); любой другой отказ — MC-10 «Не удалось перенести: {причина}», карточка возвращается (DC-7).
- Правка приоритета, срока и меток, включая 400 `VALIDATION_FAILED` на двадцать первую метку, — уведомление task-tracker MC-7, значение возвращается (DC-3).
- Создание подзадачи — ошибка MC-8 под полем, текст остаётся (DC-5).
- Чтение вида подзадачи перед диалогом поручения не удалось — уведомление отказа поручения task-tracker MC-11, и экран перечитывает вид родительской задачи.

## Security Considerations

- **Authentication & Authorization**: новых входов нет; все запросы идут через `apiRequest` с cookie сеанса, а права держит часть `server`.
- **Input Validation**: метки приводит та же схема contracts, что на сервере, а сервер проверяет их снова; поле даты отдаёт только полный день.
- **Sensitive Data Handling**: журнал веба не пишет названий, описаний и текста меток. Ключ вида содержит id сотрудника, поэтому другой сотрудник в том же браузере его не читает. Метка в адресе живёт до монтирования экрана и остаётся только в истории браузера этого сотрудника.

## Risks and Mitigation

- **Ссылка и кнопка внутри перетаскиваемой карточки** — высокое влияние, средняя вероятность. Перенос не начинается на кнопке статуса, клик гасится только после настоящего переноса, а родное перетаскивание ссылки модуль гасит, потому что строки бесед history-organisation — тоже ссылки. Проверка — в браузере на шаге доски: клик по названию открывает задачу, нажатие на кнопку открывает меню, перенос не открывает ничего.
- **Фокус теряется, когда карточка переезжает в другую колонку** — среднее влияние, высокая вероятность: карточка в другой колонке — новый элемент разметки. Доска помнит, на какой карточке и какой её части стоял фокус, и ставит его туда же после переезда, своего или по отчёту агента (tracker-board.md, «Карточка переехала»).
- **Вынос перетаскивания списка бесед в общий хук сломает список** — среднее влияние, низкая вероятность. Эта часть выносит код и добавляет положение указателя, ничего не меняя в поведении списка; проверка — перетаскивание беседы в раздел в браузере на том же шаге.
- **Страница открыта за полночь** — низкое влияние. Просрочка считается от дня браузера при отрисовке, и отметка у задачи со вчерашним сроком появится при следующем чтении или действии.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | KD-5: день срока читается и печатается в UTC |
