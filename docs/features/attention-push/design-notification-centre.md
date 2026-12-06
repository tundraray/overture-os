# Агент ждёт вас: центр уведомлений — дизайн части `notification-centre`

**Status:** Draft · **Date:** 2026-12-06 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Сегодня беседы, где агент ждёт сотрудника, пришёл новый ответ или ход упал, видны только меткой в списке бесед — вперемешку с прочитанными, по разделам и в архиве. Часть добавляет колокольчик с числом таких бесед и экран `/notifications`, где они собраны тремя группами. Своих записей у центра нет: сервер читает тот же список бесед с параметром `filter=attention`, выводит состояние каждой беседы сотрудника тем же правилом, что и сегодня, и отдаёт только три нужных состояния, страницами, с числом бесед в каждой группе. Колокольчик и экран берут строки и числа из одного стора оболочки, который перечитывает список по живому событию. «Отметить все прочитанными» — один новый запрос, который ставит ту же отметку «прочитано до», что пункт меню беседы, каждой беседе с новым ответом или сбоем.

- **Не меняется**: список бесед в сайдбаре, экран архива, меню беседы и панель выбора; число у пункта «Агенты» и точка на вкладке; новой таблицы, колонки, состояния беседы и вида живого события нет.
- **Главный риск**: каждое чтение центра выводит состояние всех бесед сотрудника, а не одной страницы; при тысячах бесед чтение замедлится ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Центр — существующий `GET /api/threads` с параметром `filter=attention`; сервер выводит состояние всех бесед сотрудника прежним правилом, отбирает три состояния и режет на страницы сам

Центр должен показать ровно те беседы, которые список бесед помечает «ждёт вас», «новый ответ» или «сбой», где бы они ни лежали (AC-10.1, AC-10.2). Состояние нигде не хранится: сервис списка читает факты состояний одним запросом по id бесед и переводит их в состояние чистой функцией `conversationState` ([improvements design-server.md](../improvements/design-server.md), KD-7). В режиме `filter=attention` сервис берёт все живые корни сотрудника, которые показывает список, — закреплённые, в разделах, по датам и архивные, — читает их факты тем же запросом, применяет ту же функцию, оставляет три состояния, сортирует и отдаёт страницу. Вместе со страницей он отдаёт `counts` — число бесед в каждой группе по всем страницам; из них экран берёт числа в заголовках групп, а колокольчик — сумму (AC-10.1, AC-11.1).

Условие состояния в SQL отвергнуто: оно повторило бы правило `conversationState` вторым экземпляром, и два правила разошлись бы при первой правке. Отдельный маршрут отвергнут: он повторил бы тот же отбор корней, строку списка и курсор, которые список уже строит, а параметр переиспользует их одним обработчиком. У параметра одно значение, потому что центру нужен один отбор, а общий фильтр по списку состояний никто не просит. Существующие вызывающие списка параметра не передают и получают прежний ответ с `counts: null`.

#### KD-2: Время строки и порядок внутри группы — новое поле `stateAt` строки списка: время события, которое дало беседе её состояние

Строка показывает время последнего события, а внутри группы новые события выше (AC-10.4). `updatedAt` для этого не годится: его двигают сообщение сотрудника и переименование, а ответ агента и сбой — нет, поэтому ночная сводка расписания показала бы время вчерашнего сообщения. Запрос фактов уже находит последний ответ, последний сбой и открытый вопрос; он отдаёт ещё и их время, а `stateAt` выбирается рядом с `conversationState` по тому же правилу: время открытия последнего открытого вопроса в дереве для «ждёт вас», последнего ответа для «новый ответ», последнего сбоя для «сбой». У «работает» и у прочитанной беседы `stateAt` — `null`. Поле есть у каждой строки списка, чтобы одна функция строила строку в обоих режимах.

#### KD-3: «Отметить все прочитанными» — новый маршрут `PUT /api/threads/seen` без тела; сервер ставит ту же отметку «прочитано до» на последнюю запись каждой беседы с новым ответом или сбоем

Действие отмечает и беседы, которые экран ещё не подгрузил (AC-12.2), а беседы «ждут вас» не трогает (AC-12.1). Сервер отбирает беседы тем же путём, что `filter=attention`, оставляет состояния «новый ответ» и «сбой» и для каждой ставит отметку так же, как `PUT /api/threads/:threadId/seen` без номера ([design-read-marks.md](../history-organisation/design-read-marks.md), KD-1). Все отметки пишутся в одной транзакции, и каждая беседа получает живое событие `summary`, как от пункта меню (там же, KD-3). Поэтому в списке бесед отмеченная беседа выглядит так же, как после «Отметить прочитанным» (AC-12.3), и другие устройства видят отметку тем же путём (AC-11.4).

Цикл запросов на каждую беседу из веба, как у панели выбора ([design-read-marks.md](../history-organisation/design-read-marks.md), KD-7), отвергнут: веб знает только загруженные строки, и для AC-12.2 ему пришлось бы сначала дочитать все страницы. Новой отметки нет: маршрут пишет ту же колонку тем же правилом, только для набора бесед.

#### KD-4: Колокольчик и экран читают один стор оболочки; он перечитывает список по живым событиям `state`, `summary`, `deleted` и по готовности потока

Число на колокольчике должно совпадать с суммой групп на экране (AC-11.1), а экран должен меняться без перезагрузки (AC-10.8, AC-11.4). Стор центра создаётся в `ShellServices` при первом обращении и начинает читать по `follow()`, как `awaitingCount` ([shell-store.md](../../code-system/patterns/shell-store.md)); `follow()` зовёт один компонент оболочки, поэтому чтения не удваиваются. Стор держит загруженные строки, `counts`, курсор и статус чтения; перечитывает через `createCoalescedRunner` не чаще раза в секунду, как список бесед и счётчик ждущих решений. При перечитывании он читает с начала столько страниц, сколько было загружено, поэтому число загруженных строк не меняется; строка, которую новая беседа выше сдвинула за последнюю загруженную, уходит под «Показать ещё». Ошибку перечитывания стор пишет в лог и оставляет прежние строки.

Стор `awaitingCount` не подходит: он считает открытые подтверждения агентов, а колокольчик — беседы трёх состояний (PRD, «Центр уведомлений»). Экран на `usePagedResource`, как архив ([read-on-open.md](../../code-system/patterns/read-on-open.md)), не подходит: экран читал бы сам, колокольчик — отдельно, и два чтения расходились бы между событиями. Событие `summary` в подписке нужно, потому что отметку «прочитано» сервер объявляет только им: без него строка открытой и прочитанной беседы не ушла бы (AC-10.5).

#### KD-5: Экран — новый вид маршрута `notifications` по адресу `/notifications` и новая область веба `features/notification-centre/`; колокольчик рисуют полоса и шапка оболочки

Экран встаёт в оболочку так же, как экран архива: пустая страница занимает адрес, `parseShellRoute` даёт вид `notifications`, `MainView` рисует экран, а шапка, вкладка и сайдбар берут заголовок и выбор из вида ([shell-route.md](../../code-system/patterns/shell-route.md)). Экран, его строка и стор живут в новой области `features/notification-centre/`, которая импортирует только области ниже себя — `chat`, `library`, `account`, `auth`, как `agents`; оболочка собирает её, как все области. Колокольчик — ссылка полосы `NavRail` и, уже 768 px, кнопка шапки `ChatHeader`; обе — в области `shell`, которая видит стор через `useShellServices`. Обе кнопки несут якорь тура `data-tour="notifications"` ([design-news-and-tour.md](../chat-shell/design-news-and-tour.md), KD-5); тип имени шага лежит в `src/lib/shell/`.

Экран внутри `features/shell/` отвергнут: это область сборки, а не экранов, и архив по той же причине — своя область. Колокольчик в слоте `ShellServices.slots` не нужен: его рисует сама оболочка.

#### KD-6: Строка центра — свой маленький компонент из частей строки списка бесед, а не `ThreadHistoryItem` с выключенными возможностями

Строка центра выглядит как строка списка бесед с меткой состояния, но без меню «⋯», переименования, перетаскивания и выбора (`uxrd.md` KD-10, AP-10). `ThreadHistoryItem` держит все четыре, и строка центра потребовала бы параметров, которые их выключают, — по одному флагу на возможность. Строка центра берёт тот же вид строки сайдбара, ту же метку состояния `ConversationStateGlyph` из `@/components/agent-status` и тексты состояний, которые уже читает строка списка, и добавляет время `stateAt`. Строка архива `ArchiveRow` не подходит: у неё кнопка «Вернуть» и нет метки состояния.

## Terms

- **Состояние беседы** — «работает», «ждёт вас», «новый ответ» или «сбой» у строки списка бесед; поле `state` со значениями `working`, `waiting_for_you`, `new_answer`, `failed` или `null` у прочитанной беседы, которая ничего не делает.
- **Отметка «прочитано до»** — номер последней прочитанной записи истории корня беседы; «новый ответ» и «сбой» есть, пока ответ или сбой после неё.
- **Факты состояния** — то, что сервер читает о беседе одним запросом: открыт ли вопрос в дереве, работают ли агенты, номера последнего ответа и сбоя, отметка «прочитано до».
- **Живое событие** — событие `change` потока `GET /api/events` с id беседы и видом изменения (`state`, `summary`, `deleted` и другие).
- **Стор оболочки** — хранилище в `ShellServices`, которое видят все экраны оболочки и которое живёт, пока смонтирована оболочка.

## Part

- **Prerequisite ADRs**: [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md) (браузер ходит к API только через `/api`, сотрудника узнаёт сервер), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база, запросы в `packages/db`).

**Out of scope**

- Список бесед в сайдбаре, его первая страница, места и метки остаются как есть; режим без `filter` отвечает прежним ответом.
- Экран архива и `GET /api/archive` строк без состояния остаются как есть.
- Меню беседы, «Отметить прочитанным» и «Отметить непрочитанным», панель выбора — как в части `read-marks` history-organisation.
- Стор `awaitingCount`, число у пункта «Агенты», точка и число на вкладке — как в части `web` этой фичи.
- Push и уведомления во вкладке — части `server` и `web`.
- Кнопки «Что нового» в коде нет; колокольчик встаёт над аватаром, а «Что нового» потом встанет между ними.

**Constraints**

- **Без новой таблицы и нового состояния** (PRD, Constraints). Центр — отбор существующего списка (KD-1), отметка — существующая колонка (KD-3).
- **Права те же, что у списка.** Владелец берётся из сеанса, каждое чтение и каждая запись ограничены его корнями; у администратора обхода нет (NFR-05, [Security Considerations](#security-considerations)).
- **Направление областей веба.** Новая область получает запись в таблице областей lint и не импортирует `shell`; колокольчик и экран связаны только через стор в `ShellServices` (KD-5).
- **Дизайн-система.** Кнопка колокольчика — вариант «Уведомления» [кнопки полосы](../../design-system/components/rail-button.md) с нейтральным счётчиком; экран — в широкой колонке [контейнера страницы](../../design-system/components/page-container.md).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| маршруты `ThreadsController` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | параметр `filter` у списка, новый `PUT /api/threads/seen` под входом сотрудника |
| `ConversationsRepository`, факты состояний | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | время последнего ответа, сбоя и открытого вопроса рядом с их номерами (KD-2) |
| `conversationState` и выбор `stateAt` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | `stateAt` выбирается по тому же правилу, что состояние |
| `ConversationsService`: отбор центра и отметка всех | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | отметки всех бесед и их события `summary` — одна транзакция (KD-3) |
| вид маршрута `notifications` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | новый вид в `parseShellRoute` и его потребителях |
| стор центра в `ShellServices` | [shell-store.md](../../code-system/patterns/shell-store.md) | new | `awaitingCount` считает другое, `placesStore` держит только первую страницу по датам (KD-4) |
| `threadsApiClient`: `listThreads` с `filter`, отметка всех | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | параметр и одна новая функция |
| экран центра | [page-container.md](../../code-system/patterns/page-container.md) | reused | широкая колонка, как у архива |
| строка центра | — | new | искали `ThreadHistoryItem` и `ArchiveRow`; первая несёт меню, правку, перетаскивание и выбор, вторая — «Вернуть» без состояния (KD-6) |
| счётчик кнопки полосы | — | extended | счётчик «Агентов» получает нейтральный вид для колокольчика |
| тексты MC-11–MC-14 | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | ключи en и ru в каталоге новой области |

## Acceptance Criteria

### FR-09: Колокольчик и экран центра

- From the PRD: AC-09.1, AC-09.2, AC-09.3
- Адрес `/notifications` даёт вид маршрута `notifications`: шапка показывает заголовок MC-12, вкладка — заголовок вкладки MC-12, сайдбар — список бесед без выбранной беседы, а колокольчик — текущий раздел (DC-1).

### FR-10: Что показывает центр

- From the PRD: AC-10.1, AC-10.2, AC-10.3, AC-10.4, AC-10.5, AC-10.6, AC-10.7, AC-10.8
- Время строки и порядок внутри группы берутся из `stateAt`: ответ агента в беседе, где сотрудник давно ничего не писал, поднимает её вверх группы «Новые ответы» со временем ответа (DC-2).
- Число в заголовке группы — значение `counts` этой группы и не зависит от того, сколько строк загружено (DC-3).
- Живое изменение, пришедшее, когда загружено больше одной страницы, перечитывает столько же строк: уже показанные строки с прежним состоянием остаются на экране, кроме тех, что новые беседы выше сдвинули за последнюю загруженную строку (DC-4).

### FR-11: Число на колокольчике

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-11.4
- Число на колокольчике — сумма `counts` того же чтения, что строки экрана. Пока первое чтение не вернулось или не вышло, числа нет (DC-5).

### FR-12: Отметить все прочитанными

- From the PRD: AC-12.1, AC-12.2, AC-12.3
- Действие — один запрос `PUT /api/threads/seen`. Беседа, которая лежит в архиве или в разделе, отмечается так же, как беседа по датам (DC-6).
- Ошибка запроса оставляет группы как были и показывает всплывающее сообщение MC-13; повторное нажатие шлёт запрос снова (DC-7).

### NFR-05: Только беседы самого сотрудника

- Когда у Ани есть беседы во всех трёх состояниях, Борис — супер-администратор — получает от `GET /api/threads?filter=attention` пустую страницу и нулевые `counts`, а его `PUT /api/threads/seen` оставляет состояния бесед Ани как были (DC-8).

## Design

### Architecture (C1–C4)

#### C2 · Containers

Схема показывает оба пути части: запись отметки всех бесед и чтение центра, которое она вызывает через живое событие. Новой системы, хранилища или потока нет: меняются веб и API.

```mermaid
---
title: "C2 · Containers — центр уведомлений"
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
    @keyframes lit_ncc2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ncc2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник открывает центр<br/>или отмечает всё"])
    subgraph os["Overture OS"]
        web["1 · web<br/>колокольчик и экран"]
        api["2 · api<br/>список бесед и отметки"]
        db[("Postgres<br/>беседы и отметки")]
    end
    entry --> web
    web e1@-->|"отметить все"| api
    api e2@-->|"отметки «прочитано»"| db
    api e3@-->|"событие summary"| web
    web e4@-->|"беседы с filter"| api
    api e5@-->|"корни и факты"| db
    db e6@-->|"строки"| api
    api e7@-->|"страница и counts"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 4
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ncc2 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ncc2 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ncc2 8.4s linear 2.4s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncc2 8.4s linear 3.6s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncc2 8.4s linear 4.8s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncc2 8.4s linear 6s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncc2 8.4s linear 7.2s infinite
    class entry entry
    class web,api changed
    class db unchanged
    class os boundary
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r1
    class e5 r2
    class e6 r3
    class e7 r4
```

Событие `summary` идёт по уже открытому потоку `GET /api/events`; колокольчик и экран той же вкладки и вкладки других устройств сотрудника перечитывают центр одинаково.

#### C3 · Components: api

**api — чтение центра**

```mermaid
---
title: "C3 · Components — api, чтение центра"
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
    defaultRenderer: elk
  themeCSS: |
    @keyframes litr_nca1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/threads?filter=attention"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController<br/>владелец из сеанса"]
        svc["2 · ConversationsService<br/>отбор, порядок, страница"]
        ops["3 · ConversationOperations<br/>все корни сотрудника"]
        repo["4 · ConversationsRepository<br/>факты состояний"]
        rule["conversationState<br/>состояние и stateAt"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"владелец, курсор"| svc
    svc e2@-->|"корни"| ops
    ops e3@-->|"чтение корней"| pg
    svc e4@-->|"факты по id"| repo
    repo e5@-->|"чтение фактов"| pg
    pg e6@-->|"строки фактов"| repo
    repo e7@-->|"факты"| svc
    svc e8@-->|"страница и counts"| ctl
    svc -->|"каждая беседа"| rule
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 4
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_nca1 9.6s linear 8.4s infinite
    class entry entry
    class ctl,svc,repo,rule changed
    class ops,pg unchanged
    class apiBox boundary
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

`ConversationsService` в режиме `filter=attention` берёт все корни, которые показывает список, в любом месте и в архиве, без удалённых и без корней ночного разбора памяти. Факты он читает тем же запросом, что строит страницу списка, и тем же правилом получает состояние и `stateAt`. Отбор, порядок групп, сортировка по `stateAt` и срез страницы по курсору идут в памяти сервиса. `counts` считаются по всему отбору до среза.

**api — отметить все прочитанными**

```mermaid
---
title: "C3 · Components — api, отметка всех"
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
    @keyframes lit_nca2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ PUT /api/threads/seen"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController<br/>владелец из сеанса"]
        svc["2 · ConversationsService<br/>новые ответы и сбои"]
        repo["3 · ConversationsRepository<br/>отметка на последней записи"]
    end
    pg[("Postgres")]
    live(["поток событий<br/>устройств сотрудника"])
    entry --> ctl
    ctl e1@-->|"владелец"| svc
    svc e2@-->|"отметка каждой"| repo
    repo e3@-->|"seen_through_seq"| pg
    svc e4@-->|"summary каждой"| live
    svc e5@-->|"204"| ctl
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 4
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_nca2 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_nca2 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_nca2 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_nca2 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_nca2 6s linear 4.8s infinite
    class entry entry
    class ctl,svc changed
    class repo,pg,live unchanged
    class apiBox boundary
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
```

`ConversationsService` отбирает беседы тем же путём, что чтение центра, оставляет «новый ответ» и «сбой» и для каждой зовёт существующую отметку без номера. Отметки и события `summary` уходят одной транзакцией, как у одной беседы. Беседа «ждёт вас» не отмечается, даже если у неё есть непрочитанный ответ: её состояние решает открытый вопрос.

#### C3 · Components: web

**web — адрес центра**

```mermaid
---
title: "C3 · Components — web, адрес центра"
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
    @keyframes litr_ncw1{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ клик по колокольчику<br/>или адрес /notifications"])
    subgraph webBox["web"]
        route["1 · parseShellRoute<br/>вид notifications"]
        main["2 · MainView<br/>выбор экрана"]
        screen["3 · экран центра<br/>группы и строки"]
        store["4 · стор центра<br/>в ShellServices"]
        header["ChatHeader, DocumentTitle,<br/>AppSidebar, NavRail"]
    end
    entry --> route
    route e1@-->|"вид"| main
    main e2@-->|"экран"| screen
    screen e3@-->|"строки, counts"| store
    store e4@-->|"состояние"| screen
    route -->|"заголовок и выбор"| header
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 4
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw1 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw1 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw1 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw1 4.8s linear 3.6s infinite
    class entry entry
    class route,main,header changed
    class screen,store new
    class webBox boundary
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

Пустая страница `app/(chat)/notifications` только занимает адрес, как страница архива. Каждый потребитель `ShellRoute` получает ветку вида `notifications`: заголовок шапки и вкладки — MC-12, в сайдбаре список бесед без выбранной беседы, в полосе текущий раздел — колокольчик, открытой беседы нет. Экран не читает API сам: он подписан на стор и зовёт его действия — подгрузку, «Повторить» и отметку всех.

**web — число и живые изменения**

```mermaid
---
title: "C3 · Components — web, число и живые изменения"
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
    @keyframes litr_ncw2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ событие state, summary, deleted<br/>или поток готов"])
    subgraph webBox["web"]
        live["LiveStore<br/>поток событий"]
        store["1 · стор центра<br/>перечитать не чаще раза в секунду"]
        client["2 · threadsApiClient<br/>listThreads с filter"]
        core["3 · apiRequest"]
        bell["колокольчик<br/>NavRail и ChatHeader"]
        screen["экран центра"]
    end
    api["api"]
    entry --> live
    live e1@-->|"изменение"| store
    store e2@-->|"страницы"| client
    client e3@-->|"путь и схема"| core
    core e4@-->|"GET /api/threads"| api
    api e5@-->|"страница и counts"| core
    core e6@-->|"разобрано схемой"| store
    store e7@-->|"сумма counts"| bell
    store -->|"строки по группам"| screen
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 4
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_ncw2 8.4s linear 7.2s infinite
    class entry entry
    class client,bell changed
    class store,screen new
    class live,core,api unchanged
    class webBox boundary
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

Читать стор начинает один компонент оболочки, смонтированный один раз, как `AttentionIcon` начинает `awaitingCount`. Колокольчик в полосе и в шапке узкого экрана читает из стора одно число, а счётчик кнопки полосы получает нейтральный вид по [кнопке полосы](../../design-system/components/rail-button.md). «Отметить все прочитанными» стор отправляет сам и после ответа 204 перечитывает центр как после своего изменения, не дожидаясь событий `summary`.

### Runtime Flows

#### Flow 1: открыть центр, и он меняется сам

**Starts when:** сотрудник нажимает колокольчик или открывает `/notifications`, затем у беседы меняется состояние; for AC-09.1, AC-09.2, AC-10.1, AC-10.5, AC-10.8, AC-11.1, AC-11.4

```mermaid
---
title: "Flow 1 · Центр открыт и меняется"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_ncf1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_ncf1 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ncf1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_ncf1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ncf1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ncf1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ncf1 9.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ncf1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ncf1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: колокольчик
    W->>A: GET /api/threads?filter=attention
    Note over A,DB: все корни сотрудника, их факты, три состояния
    A-->>W: страница по группам и counts
    W-->>U: экран «Уведомления», число на колокольчике
    A->>W: событие change state или summary
    W->>A: GET /api/threads?filter=attention
    Note over A,DB: те же корни, новые факты
    A-->>W: столько же строк, новые counts
    W->>U: строка в другой группе или ушла
```

Открытие беседы из строки ставит отметку «прочитано» существующим путём ленты, и сервер шлёт `summary`; поэтому беседа с новым ответом или сбоем уходит из центра без своего кода в этой части (AC-10.5). Отметка с другого устройства приходит тем же событием.

#### Flow 2: отметить все прочитанными

**Starts when:** сотрудник нажимает «Отметить все прочитанными»; for AC-12.1, AC-12.2, AC-12.3

```mermaid
---
title: "Flow 2 · Отметить все прочитанными"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ncf2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ncf2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ncf2 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ncf2 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ncf2 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ncf2 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ncf2 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ncf2 7.2s linear 6s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: «Отметить все прочитанными»
    W->>A: PUT /api/threads/seen
    Note over A,DB: отметка на последней записи у каждой беседы с новым ответом или сбоем, события summary, одна транзакция
    A-->>W: 204
    W->>A: GET /api/threads?filter=attention
    Note over A,DB: остались беседы «ждут вас»
    A-->>W: одна группа, новые counts
    W-->>U: группы «Новые ответы» и «Сбои» ушли
```

Ошибка запроса отметки ничего не пишет: транзакция откатывается целиком, группы остаются, веб показывает MC-13 и пишет ошибку в лог. Ответ агента, пришедший между отбором и записью отметки, отмечается вместе с беседой: отметка встаёт на последнюю запись, как у пункта меню.

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Ответ 401 без сеанса — как у остальных маршрутов.

- **`GET /api/threads`** — изменён. Query получает необязательный `filter` с единственным значением `attention`. Без него ответ прежний, а `counts` — `null`. С ним `threads` — беседы сотрудника в состоянии `waiting_for_you`, `new_answer` или `failed` из любого места и из архива, без удалённых, по группам в этом порядке, внутри группы по `stateAt` от новых, не больше `ATTENTION_PAGE_SIZE`; `pinned` и `sections` — `null`; `nextCursor` ведёт к следующей странице того же отбора; `counts` — число бесед каждой группы по всему отбору. Ошибки: 400 `VALIDATION_FAILED` — другое значение `filter`; 400 `INVALID_CURSOR` — испорченный курсор, как сегодня. Параметр `filter` есть только у списка бесед: запрос списка агентов `GET /api/agents`, который сегодня разбирается той же схемой query, остаётся с одним `cursor`.
- **`PUT /api/threads/seen`** — новый, без тела. Ставит отметку «прочитано до» на последнюю запись истории корня каждой беседы сотрудника в состоянии `new_answer` или `failed`, из любого места и из архива, одной транзакцией, и шлёт каждой живое событие `summary`. Беседы в других состояниях не меняются. Возвращает 204, в том числе когда отмечать нечего.

**Строка списка** (`ThreadListItem`) — добавлено поле:

- `stateAt` — время события, которое дало беседе её состояние: открытия последнего открытого вопроса в дереве у `waiting_for_you`, последнего ответа главного агента у `new_answer`, последнего сбоя у `failed`; `null` у `working` и у `state: null`. Есть у каждой строки, где есть `state`, в обоих режимах списка.

**Ответ списка** (`ThreadListResponse`) — добавлено поле и изменён предел:

- `counts` — `{ waitingForYou, newAnswer, failed }`, целые не меньше 0; только с `filter=attention`, иначе `null`.
- `threads` — не больше `ATTENTION_PAGE_SIZE` с `filter=attention` и не больше `THREAD_PAGE_SIZE` без него.
- `ATTENTION_PAGE_SIZE` — новая константа `contracts`, 50 (AC-10.6).

**Адрес** `/notifications` — экран центра в оболочке; его открывают ссылка, закладка и перезагрузка (AC-09.2).

**Как сотрудник видит ошибки** — тексты `uxrd.md` MC-13 и MC-14:

- Первое чтение не вышло — экран показывает MC-14 и «Повторить», у колокольчика числа нет.
- Следующая страница не загрузилась — загруженные строки остаются, на месте «Показать ещё» MC-14 и «Повторить».
- Перечитывание по событию не вышло — строки и число прежние, ошибка в логе.
- Отметка всех не прошла — группы как были, всплывающее сообщение MC-13, кнопка снова доступна.

## Security Considerations

- **Authentication & Authorization**: оба маршрута — под входом сотрудника, владелец берётся из сеанса, а не из запроса. Чтение центра берёт только корни этого владельца, и факты читаются только по их id; отметка всех пишет только корни, которые проходят то же условие владельца, что и отметка одной беседы. Обхода для администратора нет (NFR-05).
- **Input Validation**: `filter` проверяет схема query в `contracts`; курсор разбирается, как у списка. У отметки всех нет тела.
- **Sensitive Data Handling**: ответ несёт только сводки бесед, которые сотрудник и так видит в списке. Лог отметки всех пишет id сотрудника и число отмеченных бесед, без названий.

## Test Strategy

E2E API — в существующем наборе списка бесед, где уже есть второй сотрудник Борис; вход — `POST /api/auth/password`. В вебе — строка таблицы разбора адреса для `/notifications`; экран и колокольчик проверяются в браузере.

### Main Use Cases

- **UC-1: Центр и отметка всех** — covers AC-10.1, AC-10.2, AC-10.4, AC-12.1, AC-12.2, DC-2, DC-6.
  - Given: у Ани беседа ждёт подтверждения, беседа с новым ответом лежит в архиве, закреплённая беседа упала, одна беседа работает и одна прочитана
  - When: Аня читает `GET /api/threads?filter=attention`, затем шлёт `PUT /api/threads/seen` и читает снова
  - Then: сначала три строки в порядке групп и `counts` по одной; после отметки одна строка «ждёт вас» и `counts` — `{1, 0, 0}`, а закреплённая беседа в обычном списке — с `state: null`

### Error and Edge Use Cases

- **UC-E1: Чужие беседы не видны и не отмечаются** — covers NFR-05, DC-8. **Для ревью тестов: изоляция.**
  - Given: у Ани беседы во всех трёх состояниях; Борис — супер-администратор без своих бесед
  - When: Борис читает `GET /api/threads?filter=attention` и шлёт `PUT /api/threads/seen`
  - Then: Борис получает пустую страницу и нулевые `counts`; его отметка отвечает 204, а чтение центра Аней после неё даёт прежние строки и `counts`

## Risks and Mitigation

- **Чтение центра выводит состояние всех бесед сотрудника** — при тысячах бесед запрос фактов идёт по тысячам id на каждое открытие и на каждое живое событие, не чаще раза в секунду на вкладку. Сегодняшний список читает факты одной страницы. Проверка части в браузере смотрит время ответа на базе разработки; если оно заметно, ускоряется запрос фактов, а не вводится хранимое состояние.
- **Строка может пропасть или повториться между страницами**, если беседа меняет группу, пока сотрудник листает. Любое изменение состояния шлёт событие, и стор перечитывает загруженные страницы заново, поэтому расхождение живёт до следующего перечитывания.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-06 | Initial version |
