# Улучшения — Design Document — web

**Status:** На утверждении · **Date:** 2026-11-27 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Эта часть встраивает в уже знакомые экраны всё, что сотрудник видит от фичи: третью кнопку карточки подтверждения, «Спросить в стороне», правку своего сообщения, метки состояния в списке бесед, разделитель «Новые сообщения», полосу агентов и выбор агента через `@`. Новых экранов, адресов, сторов и настроек нет: каждое изменение расширяет компонент, который уже стоит на этом месте, а данные идут через контракт части `server`. Ветка «Спросить в стороне» открывается вкладкой беседы рядом ([feed-widgets design-beside.md](../feed-widgets/design-beside.md)). Правка — поле на месте пузыря, которое создаёт ветку и переводит сотрудника в неё. Отметку «прочитано» ставит сама лента, пока она на экране, а список бесед перечитывает первую страницу по событиям потока.

- **Не меняется**: правила ветвления, лоток очереди, меню «+» и карточки других видов.
- **Главный риск**: кнопка ветки показана, а сервер отказывает в ответвлении; держит одно правило `canFork` (KD-3).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Ветка «Спросить в стороне» открывается вкладкой беседы рядом

Ветка должна открыться справа, а основная беседа — остаться на экране (AC-09.1). Ветка открывается вкладкой `beside` правой панели: та же лента и то же поле, что в центре, а ответ ветки идёт по ходу через второй поток событий ([feed-widgets design-beside.md](../feed-widgets/design-beside.md), KD-1 – KD-3).

#### KD-2: Ветку для бокового чата и правки создаёт одна функция клиента, а правка — своё поле на месте пузыря

`threadsApiClient.forkThread` получает необязательное тело `ForkRequest` сервера: без тела — ответвление целиком, с `throughSeq` — боковой чат, с `edit` — правка. Правка — многострочное поле вместо пузыря с «Отмена» и «Отправить»; после 201 веб переходит в ветку тем же путём, что пункт «Ответвить чат»: адрес ветки, фокус в поле, объявление create-and-test UXRD MC-18. Правка assistant-ui (`onEdit` у `useExternalStoreRuntime` и `ActionBarPrimitive.Edit`) отвергнута: библиотека считает правку заменой сообщения в той же беседе и ведёт ветки внутри неё, а здесь исходная беседа не меняется и сотрудник уходит в другую. Отдельная функция правки повторила бы ответвление, которое сервер сделал одним маршрутом (server KD-6).

#### KD-3: Кнопки ветки показывает одно чистое правило «беседу можно ответвить»

Правило стоит рядом с `isBusy` в `to-feed.ts` ([pure-decision.md](../../code-system/patterns/pure-decision.md)): беседа `forkable`, корень не работает и не ждёт решения, и ни один агент её дерева не работает и не ждёт. Это те же факты, по которым сервер отказывает в ответвлении (`answering`, `awaiting_confirmation`, `tasks_running`), поэтому скрытая кнопка не обещает отказа (UXRD KD-7). «Спросить в стороне» стоит только у ответа без вызовов инструментов, и решается это по каждой записи истории: под записью ответа без вызовов кнопка есть, даже если раньше в том же видимом ответе были записи с вызовами. Только такой ответ сервер принимает границей `throughSeq` ([design-server.md, How the fork boundary works](./design-server.md#how-the-fork-boundary-works)). Проверка одного `chat.status` отвергнута — она показала бы кнопки, пока работает сабагент; показ всегда с расчётом на 409 противоречит UXRD KD-7.

#### KD-4: «Прочитано» отмечает показанная лента, а диапазон непрочитанного она фиксирует при открытии

`Thread` ленты беседы — основной и вкладки беседы рядом — шлёт `PUT /api/threads/:threadId/seen` с номером последней записи каждый раз, когда этот номер вырос; одна просьба в полёте и одна после неё, как перечитывание стора ([shell-store.md](../../code-system/patterns/shell-store.md)). При открытии лента запоминает диапазон непрочитанного: от `seenThroughSeq` первого чтения до последней записи этого чтения. Разделитель «Новое» встаёт перед первым сообщением диапазона, кроме тех, что сотрудник сам отправил из поля, и не двигается, пока беседа открыта; сообщение расписания в диапазон входит (UXRD IM-10). Без верхней границы разделитель встал бы в новой беседе перед ответом, пришедшим при открытой беседе: её отметка ещё 0.

Отметка в эффекте адреса `ConversationView` отвергнута: она не видит вкладку беседы рядом, а её ответы UXRD IM-06 считает прочитанными. Отметка в `FeedStore` после каждого чтения отвергнута: хранилища лент живут в памяти вкладки и перечитываются по заметкам и после ухода с беседы, поэтому отметили бы прочитанным то, чего сотрудник не видел.

#### KD-5: Состояние беседы идёт по цепочке метаданных списка, а первая страница перечитывается по событиям состояния любой беседы

Поле `state` строки `GET /api/threads` проходит те же места, что `forkable`: адаптер списка, `ThreadListEntry`, строка. Живые события `state`, `summary` и `deleted` любой беседы перечитывают первую страницу — не чаще раза в секунду и только пока загружена одна страница. Ещё первую страницу перечитывают смена открытой беседы и ветка во вкладке беседы рядом, которой нет в списке: у ответвления без сообщения нет живого события. Строка открытой беседы и строка ветки, спрошенной из неё (её id лежит во вкладке `beside` стора панели), не показывают «новый ответ» и «сбой», пока открыта эта беседа — и при закрытой панели, потому что ветка остаётся в сторе; уход в другую беседу возвращает метки ветки. Поэтому ответ, пришедший до отметки, метку на экране не зажигает. Счёт состояния в вебе отвергнут: он повторил бы правило сервера (server KD-7).

#### KD-6: Третий ответ — один параметр на существующем пути

Путь решения `onDecide` → `feed.decide` → `api.decide` получает третий признак `allowInConversation`. Кнопка стоит у карточки «Действие» с непустым `server` — по тому же признаку сервер принимает третий ответ; `run_code` и скрипт агента приходят без сервера.

#### KD-7: `@` и «В основной чат» — маленькие компоненты над примитивами, которые уже есть

Список по `@` строится из тех же строк агентов, что группа «Агенты» меню «+», и ставит чип тем же `composerSeed.put`. Поле остаётся `ComposerPrimitive.Input` assistant-ui: роль `combobox` оно берёт, только пока список открыт, а закрытым остаётся `textbox` «Сообщение»; список — `listbox` над полем, клавиши — в его `onKeyDown`. `Combobox` и `Autocomplete` из base-ui отвергнуты: они ставят свой ввод вместо поля assistant-ui, и Enter с отправкой пошли бы мимо формы композера; библиотека упоминаний — новая зависимость ради одного списка.

«В основной чат» у выделения — shadcn `popover` на base-ui `Popover`, который добавляется в `components/ui`; якорь — прямоугольник выделения, фокус поповер не берёт. В установленной base-ui 1.9.0 позиционер принимает якорь виртуальным элементом, а `initialFocus` — значение `false` (объявления типов пакета). Своя кнопка поверх сообщения отвергнута: корень сообщения держит paint containment и обрезает всё за своими краями, а поповер рисуется в портале.

## Terms

- **Ветка** — ответвление беседы (PRD, Terms): новая беседа сотрудника с копией истории исходной.
- **Боковой чат** — ветка, открытая вкладкой беседы рядом (`beside`) правой панели.
- **Лента** — хранилище `FeedStore` одной беседы и компонент `Thread`, который его рисует.
- **Отметка «прочитано до»** — `seenThroughSeq`: номер последней записи истории, которую сотрудник видел (server KD-7).
- **Диапазон непрочитанного** — записи после отметки, которые уже были в истории, когда сотрудник открыл беседу.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (тексты интерфейса через next-intl на клиенте).

**Out of scope**

- Контракт части `server` принят как есть.
- Лоток очереди, меню «+», карточки брифа, записи, похожего агента и плана, разделитель ветки и кнопка «Ветки» не входят в часть.
- Кнопка шапки «Схема» не меняется.
- Страница агента не получает кнопок ветки, отметки «прочитано», разделителя и полосы агентов: всё это — для ленты беседы.
- Черновиков и очереди отправки нет (PRD, Won't Have).

**Constraints**

- Простота: новых сторов, адресов и настроек нет. Новые — четыре компонента (поле правки, полоса агентов, список по `@`, поповер у выделения), базовый `popover` и два маленьких контекста React: `MessageEditProvider` (какое сообщение правится) и `NewDividerContext` (где стоит разделитель «Новое»).
- Комфорт долгих сессий: только токены дизайн-системы, без чистого белого и чёрного; метки списка статичны, растворение 150 ms, под reduced motion — мгновенно (UXRD KD-5, Accessibility).
- От 360 px: раскладка по UXRD Responsive Behavior; ширины и шторку проверяет браузер (Test Strategy).
- Тексты en и ru — под одинаковыми ключами в тех областях каталога, где уже лежат тексты этих мест ([interface-text.md](../../code-system/patterns/interface-text.md)); пропущенный русский ключ ловит `tsc`.
- Логи — через `src/lib/logger.ts`: отказ ответвления, сбой отметки, сбой чтения действий — с id беседы, записи и решения, без текстов сообщений.

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `features/chat`, `features/shell`, `features/agents`, `components/ui`, `lib/shell`: поля правки, списка упоминаний, обработки выделения, поповера и полосы агентов в вебе нет.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| строка причины блока вызова | — | extended | причина `unattended` и для инструментов записей (IM-03) |
| `DecisionCard`, `FeedStore.decide` | — | extended | третья кнопка и признак ответа (KD-6) |
| `threadsApiClient` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | тело ответвления; отметка «прочитано» |
| `Thread`, `ThreadComponents` | — | extended | кнопки ветки и «В основной чат» в action bar; отметка; разделитель через `NewDividerContext`; полоса |
| поле правки, `MessageEditProvider` (`message-edit.tsx`) | — | new | искали правку в `thread.aui.tsx` и `use-feed-runtime.ts`: правка assistant-ui не подключена (KD-2); контекст держит одно правящееся сообщение |
| `useForkThread`, `useOpenBranch` (`features/chat/thread/use-open-branch.ts`) | — | new | вынесено из `ThreadHistoryList`: один путь ответвления для меню списка, правки и бокового чата |
| `useSeenMark` (`features/chat/feed/use-seen-mark.ts`) | — | new | отметка «прочитано» показанной ленты (KD-4) |
| Правила ленты в `to-feed.ts` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | `canFork`, `newDividerSeq`, `stripAgents`, `isComposerMessage`, `selectThreadId`, признак ответа без вызовов |
| разделитель ленты в `event-line.tsx` | — | extended | вариант «Новое» |
| выравнивание цели поиска `search-target.tsx` | — | extended | вторая цель — разделитель; цель поиска важнее |
| полоса агентов | — | new | рядом с `QueueTray`, статус — `AgentStatus` вариант «Метка» |
| `focusFeedCard` (`queue-tray.tsx`) | — | extended | один переход к карточке для «К запросу» лотка и для полосы |
| `RunCard` | — | extended | якорь для перехода из полосы |
| стор панели `panel-store.ts` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | вкладка `beside` с id ветки |
| `WorkspacePanel`, `WorkspaceDrawer` | — | extended | заголовок, подписи и фокус шторки следуют за вкладкой беседы рядом |
| «Спросить в стороне» `AskAsideButton`, `AskAsideSelectionAction` (`features/shell/workspace/ask-aside.tsx`) | — | new | ветка открывается вкладкой `beside` (feed-widgets design-beside.md, KD-1) |
| цели фокуса `focus.ts` | — | extended | поле ветки — своя цель |
| `components/ui/popover.tsx` | — | new | shadcn popover на base-ui (KD-7) |
| `ToMainChatButton`, поповер «В основной чат», `messageTextOf` (`to-main-chat.tsx`) | — | new | `messageTextOf` даёт текст ответа и для цитаты бокового чата |
| список по `@` | — | new | строки агентов `useChatAgents` общие с меню «+» (KD-7) |
| `ComposerActions`, `ComposerAction` | — | extended | строки агентов `useChatAgents` общие со списком по `@` |
| адаптер списка, `ThreadListEntry`, строка списка | — | extended | `state` и метка |
| `agent-status.tsx` | — | extended | состояния беседы по спецификации |
| `ThreadHistoryList` | — | extended | правило перечитывания первой страницы (KD-5) |

## Acceptance Criteria

### FR-08: Третий ответ на карточке

- From the PRD: AC-08.1.
- После третьего ответа карточка — и после перечитывания, и в другой копии — показывает итог «Разрешено в этой беседе» (MC-4) по `resolution.allowInConversation`.

### FR-09: Боковой чат

- From the PRD: AC-09.1, AC-09.2, AC-09.3.
- Новое «Спросить в стороне» заменяет ветку на вкладке, а прежняя остаётся в списке бесед (IM-06).
- Отказ сервера в ответвлении показывает уведомление create-and-test UXRD MC-18, а вкладка не открывается.
- Ответ ветки идёт на вкладке по ходу, как в центре (feed-widgets design-beside.md, KD-3).

### FR-11: Состояния в списке бесед и разделитель

- From the PRD: AC-11.1, AC-11.2.
- В беседе, которую сотрудник сам начал и не покидал, разделителя нет: своё сообщение и ответ, пришедший при открытой беседе, в диапазон непрочитанного не входят.
- Ответ, пришедший, пока беседа открыта, не даёт метки «новый ответ» ни в открытой строке, ни после ухода с беседы.

### FR-12: Полоса агентов

- From the PRD: AC-12.1, AC-12.2.

### FR-13: `@` в поле сообщения

- From the PRD: AC-13.1.
- На странице агента, где у поля нет «+», `@` остаётся простым знаком (IM-12).

### FR-14: Правка отправленного сообщения

- From the PRD: AC-14.1, AC-14.2.
- Исправленный текст уходит с чипом исходного сообщения, поэтому отвечает тот же агент.
- При отказе ответвления поле правки сохраняет текст, а сотрудник видит уведомление create-and-test UXRD MC-18.

## Design

### Architecture (C1–C4)

Контейнеры не меняются: браузер с вебом, сервер Next, который только пересылает `/api`, и api. Ниже — что меняется на экранах и внутри веба.

#### C3 · Components: web

**web — что меняется в ленте и поле беседы**

```mermaid
---
title: "C3 · Components — web: лента и поле беседы"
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
---
flowchart TB
    thread["лента беседы<br/>Thread"]
    abar["ответ агента<br/>«Спросить в стороне»"]
    ubar["своё сообщение<br/>«Изменить»"]
    editf["поле правки"]
    card["карточка решения<br/>третья кнопка"]
    block["блок вызова<br/>причина отказа"]
    div["разделитель<br/>«Новые сообщения»"]
    strip["полоса агентов"]
    comp["поле сообщения"]
    at["список по @"]
    thread --> abar
    thread --> ubar
    ubar --> editf
    thread --> card
    thread --> block
    thread --> div
    thread --> strip
    thread --> comp
    comp --> at
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class thread,abar,ubar,card,block,div,comp changed
    class editf,strip,at new
```

Кнопки action bar лента получает через `ThreadComponents` — тот же контекст подстановок, которым страница агента и оболочка уже меняют части `Thread`: основная беседа подставляет «Спросить в стороне» и «Изменить», вкладка беседы рядом — «В основной чат», страница агента — ничего. Полоса агентов стоит над лотком очереди и берёт агентов из уже прочитанного вида беседы: прямые дети корня со статусами и открытые решения; агент идёт ждущим, когда ждёт он сам или любой агент под ним. Выбор агента прокручивает ленту к карточке и переводит на неё фокус тем же способом, что «К запросу» лотка: у ждущего — к карточке решения по `data-decision-id`, у работающего — к карточке хода, которая для этого получает такой же якорь. Блок вызова меняется только порядком выбора строки причины: у причины `unattended` строка — MC-2 и для инструментов записей библиотеки, у которых иначе стоит «Не сохранено:» с текстом сервера.

**web — что меняется в оболочке и панели**

```mermaid
---
title: "C3 · Components — web: оболочка и панель"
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
---
flowchart TB
    shell["оболочка чата"]
    row["строка списка бесед<br/>метка состояния"]
    panel["правая панель"]
    aside["вкладка беседы рядом"]
    side["лента ветки<br/>тот же Thread"]
    pop["поповер<br/>«В основной чат»"]
    shell --> row
    shell --> panel
    panel --> aside
    aside --> side
    side --> pop
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class row,panel changed
    class aside,pop new
    class shell,side unchanged
```

**web — боковой чат открывается**

```mermaid
---
title: "C3 · Components — web: боковой чат открывается"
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
    @keyframes lit_c3a{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3a{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Спросить в стороне» у ответа"])
    bar["1 · action bar ответа<br/>основная лента"]
    client["2 · threadsApiClient<br/>ответвление"]
    ws["3 · стор панели<br/>вкладка beside"]
    tab["4 · вкладка беседы рядом<br/>лента и поле центра"]
    feed["5 · FeedStore ветки<br/>feeds.forThread"]
    api(["api"])
    entry --> bar
    bar e1@-->|"граница ответа"| client
    client e2@-->|"POST fork"| api
    api e3@-->|"ветка"| client
    client e4@-->|"id ветки"| bar
    bar e5@-->|"показать вкладку"| ws
    ws e6@-->|"id ветки"| tab
    tab e7@-->|"лента ветки"| feed
    feed e8@-->|"история"| api
    api e9@-->|"вид ветки"| feed
    feed ~~~ api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3a 10.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3a 10.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3a 10.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3a 10.8s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3a 10.8s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3a 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3a 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3a 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3a 10.8s linear 9.6s infinite
    class entry entry
    class bar,client,ws changed
    class tab new
    class feed,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
```

Ветка открывается вкладкой `beside` стора панели с цитатой в `composerSeed` ветки и фокусом в её поле; дальше вкладка работает как любая беседа рядом ([feed-widgets design-beside.md](../feed-widgets/design-beside.md)). После созданной ветки основная беседа перечитывается, и шапка показывает новое число веток.

**web — состояние беседы в списке**

```mermaid
---
title: "C3 · Components — web: состояние беседы в списке"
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
    @keyframes litr_c3l{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ событие state или смена беседы"])
    subgraph web["web"]
        live["1 · LiveStore<br/>поток событий"]
        list["2 · ThreadHistoryList<br/>первая страница"]
        adapter["3 · адаптер списка<br/>метаданные строки"]
        row["4 · строка списка<br/>метка состояния"]
    end
    api(["api"])
    entry --> live
    live e1@-->|"событие state"| list
    list e2@-->|"перечитать"| adapter
    adapter e3@-->|"GET threads"| api
    api e4@-->|"state"| adapter
    adapter e5@-->|"строки"| list
    list e6@-->|"метка"| row
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 3
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3l 7.2s linear 6s infinite
    class entry entry
    class list,adapter,row changed
    class live,api unchanged
    class web frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

Перечитывание идёт редко: одна просьба в полёте, не чаще раза в секунду, и только пока загружена одна страница — перечитывание сбрасывает подгруженные страницы. Строка ставит метку в слот перед местом «⋯» (статусная иконка с растворением 150 ms из `agent-status.tsx`, вид по спецификации [agent-status.md → Состояния беседы](../../design-system/components/agent-status.md#состояния-беседы)) и добавляет скрытый текст состояния к ссылке, как пометку ветки. Подсказка с состоянием появляется только при наведении: с клавиатуры состояние уже слышно в имени строки.

### Runtime Flows

Все потоки идут одной дорогой: компонент веба → api → компонент веба. Список по `@` и полоса агентов к api не ходят. Поэтому для них потоков нет.

#### Flow 1: боковой чат

**Starts when:** сотрудник выбирает «Спросить в стороне» у ответа агента, for AC-09.1, AC-09.2, AC-09.3

```mermaid
---
title: "Flow 1 · боковой чат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf1{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf1{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf1 13.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_wf1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_wf1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_wf1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf1 13.2s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_wf1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_wf1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_wf1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_wf1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_wf1 13.2s linear 12s infinite}
---
sequenceDiagram
    box web
        participant Bar as action bar ответа
        participant Tab as вкладка беседы рядом
        participant Main as лента основной беседы
    end
    participant Api as api
    Bar->>Api: POST fork с throughSeq ответа
    alt беседа занята или сбой
        Api-->>Bar: 409 FORK_REFUSED или ошибка
    else ветка создана
        Api-->>Bar: 201 ThreadSummary ветки
        Bar->>Tab: открыть ветку с цитатой ответа
        Tab->>Api: GET history ветки
        Api-->>Tab: история по этот ответ
        Tab->>Api: POST messages ветки
        Api-->>Tab: 202
        Note over Tab,Api: ответ ветки идёт по второму потоку
        Tab->>Main: выделенный текст в основной чат
        Main->>Api: POST messages основной беседы
        Api-->>Main: 202
    end
```

Отказ показывает уведомление create-and-test UXRD MC-18 и пишет предупреждение в лог; вкладка не открывается. Перенос в основной чат зовёт отправку ленты основной беседы в тихом режиме, который уже есть у кнопок карточек: при занятом агенте текст ждёт в лотке очереди, а сбой остаётся строкой MC-7 в поповере или уведомлением, если перенос шёл из action bar, и не возвращает текст в основное поле. Поповер появляется только для выделения внутри сообщения ленты ветки и закрывается, когда выделение снято. При прокрутке ленты он идёт за выделением (`contextElement` — сообщение) и прячется, когда выделение уходит из вида.

#### Flow 2: правка сообщения

**Starts when:** сотрудник отправляет исправленный текст в поле правки, for AC-14.1, AC-14.2

```mermaid
---
title: "Flow 2 · правка сообщения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf2{0%,15.0%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf2{0%,15.0%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf2 7.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_wf2 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_wf2 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_wf2 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf2 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf2 7.2s linear 6s infinite}
---
sequenceDiagram
    box web
        participant Edit as поле правки
        participant Feed as лента ветки
    end
    participant Api as api
    Edit->>Api: POST fork с edit seq, text и recordId
    alt беседа занята или сбой
        Api-->>Edit: 409 FORK_REFUSED или ошибка
    else ветка создана
        Api-->>Edit: 201 ThreadSummary ветки
        Edit->>Feed: переход на адрес ветки
        Feed->>Api: GET history ветки
        Api-->>Feed: история и исправленное сообщение
    end
```

`edit.seq` — номер исправляемого сообщения, `recordId` — чип, с которым оно было отправлено. Пока запрос идёт, поле и кнопки недоступны; отказ оставляет поле с текстом и показывает уведомление MC-18. Править можно одно сообщение за раз: открытое поле правки закрывает любое другое. В ветке поток событий следит уже за ней, поэтому ответ на исправленный текст печатается, как в любой беседе.

#### Flow 3: открытие беседы с новым ответом

**Starts when:** сотрудник открывает беседу, у которой в списке стоит «новый ответ», for AC-11.1, AC-11.2

```mermaid
---
title: "Flow 3 · открытие беседы с новым ответом"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf3{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_wf3 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_wf3 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_wf3 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_wf3 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_wf3 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_wf3 9.6s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf3 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf3 9.6s linear 8.4s infinite}
---
sequenceDiagram
    box web
        participant List as список бесед
        participant Feed as лента беседы
    end
    participant Api as api
    List->>Api: GET threads
    Api-->>List: строки со state new_answer
    Feed->>Api: GET history беседы
    Api-->>Feed: история и seenThroughSeq
    Note over Feed: диапазон непрочитанного, разделитель, лента на нём
    Feed->>Api: PUT seen с последним номером
    Api-->>Feed: 204
    List->>Api: GET threads после смены беседы
    Api-->>List: state беседы null
```

Лента открывается на разделителе в верхней трети тем же выравниванием, что открывает цель поиска: ждёт, пока история нарисована, и выравнивает снова, пока сотрудник не тронул прокрутку. Цель поиска важнее разделителя. Пока беседа открыта, каждая новая показанная запись поднимает отметку тем же `PUT`. Сбой отметки пишется в лог и не показывается: следующий рост номера отправит отметку снова.

#### Flow 4: третий ответ на карточке

**Starts when:** сотрудник выбирает «Разрешить в этой беседе» на карточке изменяющего MCP-инструмента, for AC-08.1

```mermaid
---
title: "Flow 4 · третий ответ на карточке"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf5{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf5{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf5 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wf5 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_wf5 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_wf5 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_wf5 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf5 8.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf5 8.4s linear 7.2s infinite}
---
sequenceDiagram
    box web
        participant Card as карточка решения
        participant Feed as лента беседы
    end
    participant Api as api
    Card->>Feed: решение с allowInConversation
    Feed->>Api: POST decisions с approve и allowInConversation
    alt отказ или сеть
        Api-->>Feed: ошибка
        Feed-->>Card: строка ошибки отправки
    else resolved
        Api-->>Feed: resolved
        Feed->>Api: GET history беседы
        Api-->>Feed: карточка в итоге
    end
```

Нажатая кнопка показывает вращающийся индикатор, остальные недоступны, как у «Подтвердить» и «Отклонить». Ниже 480 px три кнопки стоят столбцом во всю ширину, как кнопки карточки записи. Итог карточка берёт из перечитанного решения: при `resolution.allowInConversation` — MC-4, иначе «Подтверждено».

### Contract Definitions

Веб потребляет контракт [design-server.md, Contract Definitions](./design-server.md#contract-definitions) и не меняет его. Каждый вызов — функция модуля области поверх `apiRequest`, ответ разбирается схемой из `@overture-os/contracts` ([web-api-client.md](../../code-system/patterns/web-api-client.md)).

- **`POST /api/decisions/:decisionId`** — третий ответ шлёт `approve: true` и `allowInConversation: true`; ответ и ошибки — как у «Подтвердить» и «Отклонить»: строка ошибки отправки, кнопки снова доступны.
- **`GET /api/threads/:threadId/history`, `Confirmation.resolution.allowInConversation`** — карточка в итоге с этим признаком показывает MC-4.
- **`POST /api/threads/:threadId/fork`** — `threadsApiClient.forkThread(threadId, body?)`; меню «Ответвить чат» шлёт без тела, боковой чат — `{throughSeq}`, правка — `{edit: {seq, text, recordId?}}`. 201 `ThreadSummary` — открыть ветку. 409 `FORK_REFUSED` — уведомление с причиной (`forkRefusalText`), любая другая ошибка — уведомление «Не удалось ответвить чат»; обе пишутся в лог.
- **`PUT /api/threads/:threadId/seen`** — новая функция `threadsApiClient`, тело `{throughSeq}`; 204 ничего не меняет на экране, ошибка только пишется в лог.
- **`GET /api/threads`** — `state` строки доходит до метки; `null` — без метки.
- **`GET /api/threads/:threadId/history`** — `seenThroughSeq` задаёт нижний край диапазона непрочитанного при открытии.
- **`POST /api/threads/:threadId/messages`** — «В основной чат» отправляет текст в основную беседу существующей отправкой ленты, без чипа.
- **Причина отказа `unattended`** — ключ `errors.refusal.unattended` с текстом MC-2 в обоих языках; без ключа строка читалась бы общим «Платформа отказала в вызове».

## Test Strategy

Проверки встают в существующие наборы тестов этих экранов и в чистые тесты ленты; новых наборов нет.

- **UC-2: три ответа только у MCP-инструмента** — covers AC-08.1
  - Given: карточка вызова MCP-инструмента и карточка брифа.
  - When: сотрудник выбирает «Разрешить в этой беседе».
  - Then: у первой три кнопки, у брифа — две: «Подтвердить» и «Отклонить»; запрос решения несёт `allowInConversation: true`; перечитанная карточка с `resolution.allowInConversation` показывает итог MC-4.
- **UC-3: отказ в ходе расписания** — covers отображение причины `unattended` (server AC-03.2)
  - Given: блок вызова с исходом «отказано» и причиной `unattended`, в том числе у инструмента записи библиотеки.
  - Then: под заголовком — строка MC-2.
- **UC-4: боковой чат** — covers AC-09.1, AC-09.2, AC-09.3
  - Given: свободная беседа с ответом агента без вызовов.
  - When: сотрудник выбирает «Спросить в стороне», затем у ответа на вкладке — «В основной чат».
  - Then: запрос ответвления несёт номер этого ответа; вкладка беседы рядом показывает ленту ветки с цитатой над полем, основная лента на месте; основная беседа получает текст ответа сообщением. Пока агент основной беседы работает, кнопки «Спросить в стороне» нет.
- **UC-6: состояния в списке** — covers AC-11.1
  - Given: беседы со всеми четырьмя состояниями и прочитанная.
  - When: приходит событие `state` по беседе из списка.
  - Then: строки различаются скрытым текстом состояния, у прочитанной его нет; первая страница перечитана; у открытой беседы и у ветки на вкладке беседы рядом «новый ответ» не показан.
- **UC-7: разделитель и отметка** — covers AC-11.2
  - Given: чистая функция ленты получает диапазон непрочитанного; беседа с непрочитанным ответом и новая беседа расписания.
  - When: лента строится; беседа открывается.
  - Then: разделитель стоит перед первым сообщением диапазона, которое сотрудник не отправлял из поля, — в беседе расписания перед сообщением расписания; его нет в новой беседе сотрудника и для ответа после открытия; при открытии ушёл `PUT seen` с последним номером.
- **UC-8: полоса агентов** — covers AC-12.1, AC-12.2
  - Given: один агент беседы работает, у глубокого агента ждёт сабагент.
  - When: строится полоса; сотрудник выбирает глубокого агента.
  - Then: в полосе оба, ждущий первым; фокус — на карточке решения сабагента; когда все закончили, полосы нет.
- **UC-9: `@`** — covers AC-13.1
  - Given: сотруднику доступен агент «Разбор логов».
  - When: он набирает `@раз`, выбирает агента Enter и отправляет.
  - Then: в поле тот же чип, что после меню «+», `@раз` из текста убран, сообщение ушло с id этой записи.
- **UC-10: правка** — covers AC-14.1, AC-14.2
  - Given: беседа с вопросом 2 сотрудника, затем такая же беседа, где агент работает.
  - When: сотрудник меняет вопрос 2 и отправляет; во второй беседе ищет «Изменить».
  - Then: запрос ответвления несёт `edit` с номером вопроса 2, новым текстом и чипом; веб перешёл на адрес ветки; при 409 поле осталось с текстом; во второй беседе кнопки нет, как и у сообщения от расписания.

### Проверка в браузере

jsdom не показывает раскладку, прокрутку и поток событий, поэтому эти сценарии идут на `next build && next start` против настоящего api по навыку проверки части `tooling` (PRD FR-17). Первые три — пробы поведения библиотек, в котором нет уверенности. Проверка прошла не до работы над UI, а дважды: после фазы 3 и после фазы 9.

| Сценарий | Шаги | Что должно быть видно |
|---|---|---|
| Проба: лента ветки во вкладке | Открыть боковой чат, задать вопрос, дождаться ответа; ниже 1024 px — то же в шторке | Ответ печатается в ленте ветки по ходу; в консоли нет ошибок runtime; повтор строки связи и переход по списку бесед работают |
| Проба: поповер у выделения | Выделить текст ответа на вкладке и в шторке, прокрутить ленту | Поповер над выделением, не обрезан, фокус остался в тексте; закрывается со снятием выделения |
| Проба: список по `@` | Набрать `@` в поле при узком окне и в шторке мобильного вида | Список над полем не обрезан, не выше пяти строк ниже 480 px |
| Боковой чат на 360 px | Открыть боковой чат | Шторка во всю ширину, без прокрутки страницы вбок; закрытие возвращает основную беседу |
| Разделитель | Получить ответ в закрытой беседе, открыть её | Лента стоит с разделителем в верхней трети; метка в строке ушла |
| Полоса агентов | Запустить ресерч с сабагентами, выбрать агента в полосе | Лента прокручена к его карточке, фокус на ней; карточка далеко вверху тоже находится |
| Метки списка | Держать список открытым, пока беседы работают и заканчивают | Метки сменяются без движения и рывков строки; в DevTools — запросы `GET /api/threads` не чаще раза в секунду |
| Карточка на 360 px | Открыть карточку MCP-инструмента | Три кнопки столбцом |

## Security Considerations

- **Authentication & Authorization**: веб показывает только то, что вернул api; права, владение беседой и расписанием и пары разрешения проверяет сервер (NFR-01, NFR-02). Скрытая кнопка — удобство, а не защита: отказ сервера показывается уведомлением.
- **Input Validation**: текст правки и цитата уходят как набраны; тела проверяют схемы контрактов на сервере. Перенесённый текст рисуется тем же Markdown ленты, что любое сообщение.
- **Sensitive Data Handling**: логи несут id беседы, записи, решения и расписания и код отказа; тексты сообщений, цитаты и аргументы вызовов в лог не пишутся.

## Risks and Mitigation

- **Компонент внутри вложенного runtime зовёт список бесед оболочки** — среднее влияние, низкая вероятность. Вложенный runtime не знает списка; первая проба в браузере проходит действия оболочки из вкладки.
- **Метки страниц 2 и дальше устаревают** — низкое влияние. Перечитывание сбросило бы подгруженные страницы, поэтому они обновляются при возврате во вкладку и по «Повторить», как сейчас.
- **Перечитывание списка во время долгих ходов** — низкое влияние. Не чаще раза в секунду, одна просьба в полёте.
- **Переход к карточке далеко вверху ленты не долетает** — низкое влияние. Сообщения ленты рисуются лениво; сценарий полосы в браузере это проверяет, а образец выравнивания цели поиска есть рядом.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-27 | Первая версия |
| 1.1 | 2026-11-27 | Ответ бокового чата — целиком; итог MC-4 по `resolution.allowInConversation`; состояния чтения поля «Без вас» |
| 1.2 | 2026-11-27 | По построенному коду: заголовок и фокус панели на вкладке «В стороне», поведение бокового чата, правило меток ветки, два контекста и опции `Thread`, недостающие блоки Inventory, `onReady` после переподключения, роль поля при `@`, как прошла проверка в браузере |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-12 | Фича chat-library: цитата ветки стоит над полем (composer-context KD-3) |
| 1.5 | 2026-12-23 | По коду: строка Building-block Inventory называет правила ленты в `to-feed.ts` |
