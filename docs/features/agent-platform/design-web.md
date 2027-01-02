# Платформа агентов — Design Document — web

**Status:** Approved · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-chat.md](./design-chat.md#contract-definitions), [deep-agents/design-agent-types.md](../deep-agents/design-agent-types.md#contract-definitions)

## Snapshot

**Overview.** Эта часть — веб беседы и чатов её сабагентов поверх API части `chat`. Отправка сообщения — обычная команда HTTP, а ответ приходит не из этого запроса: видимая вкладка держит свой поток событий, а скрытые по большей части обходятся одним общим (KD-2). По заметке «в беседе что-то изменилось» вкладка перечитывает вид экрана и показывает текст ответа по частям. Из этих данных приложение собирает ленту и отдаёт её assistant-ui как внешнее хранилище, поэтому лента, композер и блоки сообщений — компоненты assistant-ui. В ленте у хода есть цепочка его работы и блоки запущенных агентов с их отчётами; открытые решения стоят над композером, рядом с ними — лоток недоставленных сообщений и кнопка «Прервать»; над композером беседы — дерево её агентов, в правой панели — вкладка чата сабагента, в оболочке — строка связи и расход за месяц.

- **Вне части**: список бесед, переименование, удаление и заголовки бесед; раскладка оболочки (chat-shell UXRD).
- **Biggest risk**: assistant-ui ведёт себя с внешним хранилищем не так, как ждёт KD-1, после обновления библиотеки; это ловят тесты UC-1–UC-4 ([Risks and Mitigation](#risks-and-mitigation)).
- **Open questions**: нет.

### Key Decisions

#### KD-1: assistant-ui получает ленту, признак работы и отправку из нашего хранилища

Список бесед стоит на `useRemoteThreadListRuntime`, а хук беседы строится на `useExternalStoreRuntime`: сообщения, признак загрузки и признак работы даёт хранилище `FeedStore` ([assistant-ui, External Store](https://www.assistant-ui.com/docs/runtimes/custom/external-store)). Для новой беседы отправка сначала ждёт `initialize()` элемента списка ([assistant-ui, Threads](https://www.assistant-ui.com/docs/runtimes/concepts/threads)). Вкладка сабагента ставит вокруг той же `Thread` свой `FeedRuntimeProvider`.

Признак `isRunning` (`isBusy`) истинен, пока собственный агент ленты работает или ждёт решения, то есть ровно тогда, когда композер показывает «Прервать» ([State Transitions and Invariants](#state-transitions-and-invariants)); фоновые агенты, запущенные чатом, его не включают. По этому признаку библиотека показывает работу у последнего ответа (пока ответа ещё нет, она сама ставит после сообщения сотрудника пустой ответ со статусом `running`), прячет панели действий сообщений и ставит в композер `ComposerPrimitive.Cancel` — кнопку «Прервать»; её `onCancel` зовёт `FeedStore.interrupt()`.

Отправка открыта и во время работы (FR-16). С адаптером очереди `queue` (`ExternalThreadQueueAdapter`) библиотека 0.15.40 не блокирует «Отправить» по `isRunning` и отдаёт адаптеру каждое новое сообщение — и пока агент работает, и когда он свободен. Наш адаптер сразу шлёт сообщение `feed.send`, а записи очереди строит из `pending` беседы и оптимистичных записей (KD-4): сообщения держит сервер, а готовая очередь библиотеки `createMessageQueue`, которая держит сообщения до конца работы, не подключается. Лоток рисует `QueueTray` по этим записям. С очередью поле библиотеки отправляет по Ctrl/⌘+Shift+Enter мимо формы (`composer.send` с `steer`), поэтому композер перехватывает и это сочетание: каждая отправка идёт через форму, которая забирает чип, пилюли, файлы и цитату. `onEdit` и `onReload` библиотеке не передаются: правка уходит в ответвление, а перегенерации ответа нет.

Вьюпорт ленты ставит новый ход к верху (`turnAnchor` `top`): отправленное сообщение встаёт у верха видимой части, ответ растёт под ним, и лента сама за ответом не прокручивается.

#### KD-2: Поток событий держат видимые вкладки и вкладка с блокировкой; заметка вызывает перечитывание, а смена экрана — переподключение

Браузер открывает не больше шести соединений HTTP/1.1 к одному адресу, а поток событий занимает соединение, пока открыт. Поэтому вкладки браузера делят потоки:

- Видимая вкладка держит свой поток.
- Одна вкладка сотрудника берёт блокировку браузера (Web Locks API). Она держит поток, даже когда скрыта, и по каналу `BroadcastChannel` передаёт вкладкам без потока события `change`, `attention` и `notice` и каждый `ready`, поэтому они перечитывают данные и после её перехода на другой экран, и после передачи блокировки. Когда она закрывается, блокировка переходит к другой вкладке, и та, если скрыта, открывает поток.
- Остальные вкладки закрывают поток через пять секунд после того, как их скрыли, а вкладка, открытая в фоне, его не открывает. Когда вкладка без потока становится видимой, она открывает свой поток, и его `ready` перечитывает данные.
- Скрытая вкладка, у которой отвечает открытая беседа, держит свой поток до конца ответа.
- Второй поток вкладки — беседы рядом или сабагента вкладки панели ([feed-widgets design-beside.md](../feed-widgets/design-beside.md), KD-3) — по другим вкладкам не передаётся: скрытая вкладка держит его, только пока эта беседа или этот агент отвечает.

Так пока открыта хоть одна вкладка, открыт хоть один поток, и серверное правило «push или вкладка» ([attention-push design-server.md](../attention-push/design-server.md#key-decisions), KD-1) остаётся в силе. Без Web Locks — на странице по обычному HTTP, открытой по имени хоста, — блокировки нет ни у одной вкладки, и поток закрывает каждая вкладка, скрытая дольше пяти секунд, у которой открытая беседа не отвечает. Число в её заголовке обновляется, только когда её открывают. Когда не остаётся ни одного потока, сервер считает, что вкладок нет, и отдаёт события внимания в push.

Вкладки браузера делят одну cookie сеанса. Когда в браузере входит другой пользователь, вкладки прежнего узнают об этом по отдельному каналу между вкладками (`features/auth/other-user-watch.ts`) и уходят на `/login`: каждая вкладка сообщает остальным id своего пользователя, как только прочла его.

`LiveStore` открывает `GET /api/events` с `withCredentials`. `watch` основного потока следует за экраном: `thread:<id>` на беседе, без него на остальных. Второй поток следит за беседой рядом (`thread:<id>`) или за сабагентом открытой вкладки панели (`agent:<id>`). URL потока зависит от `watch`, поэтому смена экрана закрывает поток и открывает новый, а первое `ready` перечитывает экран. Событие `change` перечитывает те части экрана, чьих видов изменения оно касается ([live-feed design-web.md](../live-feed/design-web.md#key-decisions), KD-1); счётчик ждущих решений читается не чаще раза в секунду ([design-chat.md, Risks](./design-chat.md#risks-and-mitigation)). Пока идёт одно перечитывание, новые заметки ставят одно повторное. Первое сообщение новой беседы ждёт `ready` потока с новым `watch` не дольше 1 с, чтобы не потерять первые части ответа.

#### KD-3: Лента строится по номерам записей; решение и агентов вызова она берёт по самому вызову

`settledFeed` ставит записи истории по `seq`: каждое сообщение, открывающее ход, стоит своим сообщением, а всё до следующего — одним сообщением ассистента, где результаты идут сразу за своими вызовами. `liveTail` добавляет к открытому ходу черновик ответа, а после него — отправленные сообщения, которых ещё нет в истории. Решение из `decisions` называет свой вызов (`callId`), поэтому часть вызова получает состояние решения, а открытая карточка стоит в стопке ожидания над полем ввода ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-5). Агентов вызова запуска называет поле `agentIds`, по нему они встают в блок сабагентов своего шага ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-1 – KD-4).

#### KD-4: Принятое сообщение видно сразу — в ленте или в лотке

После ответа 202 композер очищается, а `FeedStore` ставит оптимистичную запись: занятому агенту — в лоток, свободному — в конец ленты, потому что агент получит её первой и лоток только мигнул бы (Screen 1, «Чат свободен»). Запись лотка убирает первое перечитывание, начатое после ответа 202: сервер уже показывает сообщение в `pending` или в истории. Запись в ленте остаётся там, пока её `messageId` не уйдёт из `pending`, а запись `pending` с этим `messageId` рисуется в ленте, не в лотке; первое сообщение новой беседы (без `messageId`) уходит, когда появляется запись `task`. Если сервер не принял сообщение или ответ на него потерян, оптимистичной записи нет, текст возвращается в поле, под полем строка MC-27.

#### KD-5: Одно окно решения — карточка в стопке ожидания

Блок инструмента `ToolFallback` (`tool-fallback.aui.tsx`) рисуется по [tool-call.stories.tsx](../../../apps/storybook/src/feed/tool-call.stories.tsx): исход, сервер, время, строка причины отказа. Вызов инструмента со своим видом рисует запись реестра видов ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-1), а вызов, который ждёт решения, — снова `ToolFallback`. Своего подтверждения нет ни у одного вида вызова: изменяющие действия и брифы решают только карточки решения в стопке ожидания, иначе для одного вызова было бы две кнопки «Подтвердить».

#### KD-6: Тексты, которых нет в UXRD

Тексты лежат в каталогах сообщений `packages/ui/src/translations` ([interface-text.md](../../code-system/patterns/interface-text.md)).

- Причина отказа, у которой в группе `refusal` каталога `errors.json` нет своего текста, — одна строка «Платформа отказала в вызове». Остальные причины — тексты MC-22.
- Причины сбоя вне MC-14 и MC-18 (`handler_error`, `step_timeout`, `recovery_exhausted`, `invalid_step_result`) — «Сбой: ошибка платформы» в строке события и «Причина: ошибка платформы» в отчёте; код — в подсказке.
- Сбой «Остановить» или «Запустить с нуля» — тост sonner, как сбой переименования беседы: «Не удалось остановить агента. Попробуйте ещё раз.» и «Не удалось запустить агента с нуля.»; экран перечитывается и показывает настоящий статус.

## Terms

- **Вид** — ответ `GET` экрана: `ConversationView` беседы или `AgentPageView` агента ([design-chat.md, Contract Definitions](./design-chat.md#contract-definitions)).
- **Заметка, часть текста, наблюдаемый агент** — как в [design-chat.md, Terms](./design-chat.md#terms).
- **Черновик ответа** — текст ответа наблюдаемого агента, собранный из частей; живёт только в браузере до записи истории.
- **Элемент ленты** — сообщение, ход агента с цепочкой его работы, блок агентов шага с их отчётами, карточка результата, строка события.

## Part

- **Part**: `web` из Delivery Parts в PRD.
- **Covers**: FR-21, FR-22, FR-23, FR-24, FR-29, NFR-08; веб-доля AC-14.x, AC-16.x, AC-17.x, которые UXRD относит к экранам.
- **Depends on**: [design-chat.md, Contract Definitions](./design-chat.md#contract-definitions) — маршруты бесед, агентов, решений, `GET /spend`, поток `GET /events`, `ConversationView`, `AgentPageView`, `AgentNode`, `Confirmation`, коды ошибок; [design-agents.md, Contract Definitions](./design-agents.md#contract-definitions) — `AgentView`, `HistoryEntry`, исходы и причины отказа; [deep-agents/design-agent-types.md, Contract Definitions](../deep-agents/design-agent-types.md#contract-definitions) — `start_deep_agent`, карточка `agents.brief`, `DeepAgentRunView` маршрута `GET /agents/:agentId/run`; логгер — `useLogger` в общем коде, в Web это `apps/web/src/lib/logger.ts`.
- **Prerequisite ADRs**: [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md) — слои пакетов монорепо; [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через next-intl.
- **Sibling parts**: `runtime`, `agents`, `chat` — их требования здесь только контракты.

**Два поля контракта**, на которые опираются экраны:

- **A-1.** `origin` у `AgentView` и `AgentNode` (`RunOrigin`): запись, её вид и сабагент, с которых стартовал запуск; `null` у корня беседы. Запуск глубокого агента — `origin.kind` `deep_agent` и `origin.subagent` `null`; по нему веб выбирает вариант в дереве и во вкладке сабагента, а блок агентов шага берёт из него имя сабагента для делегирования списком.
- **A-2.** Описание родителя-агента `AgentPageView.agent.parentDescription`: из него строка мета (MC-8) и подпись «От агента «…»» (MC-10).

**Out of scope**

- Экраны настроек MCP, бюджета и цен, стоимость по агентам (PRD, Won't Have).
- Отдельный запуск агентов: агентов запускает только беседа (FR-15).
- Сервер, поток, контракты `packages/contracts` и их значения — часть `chat`.
- Вкладка «План» чата глубокого агента — [deep-agents/design-task-list.md](../deep-agents/design-task-list.md), KD-5.

**Constraints**

- Всё внутри оболочки chat-shell; спецификации дизайн-системы и UXRD реализуются как написаны, `apps/storybook/src/pages/motion.mdx` задаёт движение: смена статуса не мигает и не меняет высоту.
- Логи — только через логгер платформы: общий код берёт его из `useLogger`, а в Web это `logger` из `apps/web/src/lib/logger.ts`, который пишет в консоль и `@sentry/nextjs`. Тела ответов и тексты сообщений не логируются.
- Тесты — немного, только главный путь каждой поверхности с MSW ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Новых паттернов часть не вводит. Клиент API и сторы лежат в `packages/client`, компоненты — в `packages/ui`.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `threadsApiClient` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | функция на каждый маршрут беседы и агента поверх `apiRequest` и схем `contracts` |
| `ShellStatusStore` | — | reused | статусы истории беседы, `titleWaiting`, `activityAt`; `FeedStore` пишет в него `ready`, `not_found`, `load_failed`, `deleted` |
| `LiveStore` | — | new — KD-2 | `EventSource` вкладки или канал от вкладки с блокировкой |
| `FeedStore`, `settledFeed`, `liveTail`, `useFeedRuntime` | — | new — KD-1, KD-3 | одно хранилище для беседы и агента |
| `ChatRuntimeProvider`, `MainView`, `ChatHeader`, `ChatShell` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | строка связи |
| `Thread`, `Composer`, `AssistantMessage`, `UserMessage` | — | extended | «Прервать», лоток, части `data-*`, подписи источника |
| `ToolFallback` | — | extended — KD-5 | по tool-call.stories.tsx, без подтверждения |
| `UserMenu`, `DeleteThreadDialog` | — | extended | SP-01, MC-26 |
| `AgentStatus`, `ActionCard`, `BriefCard`, `QueueTray`, `ConversationAgents` с `AgentRow`, `ConnectionBar`, `Announcer`, `AgentTab` с `AgentTabHeader` и `AgentChat`, `InheritedHistory` | — | new | спецификации дизайн-системы и UXRD; `AgentTab` — вид `agent` вкладок панели ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-6) |
| `TurnChain`, `SubagentBlock` с копиями `SubagentList` и `AgentHandoff` | — | reused | цепочка хода, агенты шага и их отчёты ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md)) |

## Acceptance Criteria

### FR-21: Список агентов

- From the PRD: AC-21.1 — список агентов беседы: дерево над композером и виджет «Агенты» в «Обзоре» ([feed-widgets design-overview.md](../feed-widgets/design-overview.md)). AC-21.2 обеспечивает API ([design-chat.md, Acceptance Criteria](./design-chat.md#acceptance-criteria)): веб показывает только то, что вернул вид беседы.

### FR-22, FR-23: Агент как беседа и управление

- From the PRD: AC-22.1, AC-22.2, AC-23.1, AC-23.2.

### FR-24: Беседа показывает работу агентов

- From the PRD: AC-24.1, AC-24.2.
- Лента после перечитывания с `afterSeq` совпадает с лентой, собранной вживую: записи не повторяются и не пропадают (DC-1).
- Сообщение, которое сервер принял, видно сразу — в конце ленты или в лотке (KD-4); непринятое возвращается в поле со строкой MC-27 (DC-2).

### FR-29: Расход за месяц

- From the PRD: AC-29.1, AC-29.2. Веб читает `GET /spend` один раз при загрузке страницы и не обновляет его по заметкам.

### NFR-08 и связь

- From the PRD: NFR-08.
- Пока поток событий оборван, под шапкой стоит строка связи; после `ready` она уходит, а экран дочитывается без повторов и без прокрутки (DC-3).

## Design

### Architecture (C1–C4)

Контейнеры те же, что в [design-chat.md, C2](./design-chat.md#c2--containers): `web` шлёт команды обычными запросами, получает события по потоку SSE (какие вкладки его держат — KD-2) и перечитывает вид по заметке. Ниже — только компоненты `web`.

#### C3 · Components: web

Команды идут коротким путём: компонент вызывает `FeedStore`, тот ставит оптимистичную запись (KD-4), шлёт запрос через `threadsApiClient` и после ответа перечитывает вид (Flow 1–3). Живые обновления — длинный путь:

```mermaid
---
title: "C3 · Components — web, живые обновления"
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
    @keyframes litr_wc3b{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ api шлёт ready, change или delta"])
    subgraph web["web"]
        live["1 · LiveStore<br/>поток или канал вкладок"]
        feed["2 · FeedStore<br/>вид и черновик"]
        client["3 · threadsApiClient<br/>перечитывание"]
        conv["4 · settledFeed, liveTail<br/>сообщения ленты"]
        rt["5 · useFeedRuntime<br/>external store"]
        thread["6 · Thread<br/>лента и композер"]
    end
    api["api"]
    entry --> live
    live e1@-->|"заметка или часть"| feed
    feed e2@-->|"afterSeq"| client
    client e3@-->|"GET вид"| api
    api e4@-->|"вид"| client
    client e5@-->|"записи и состояние"| feed
    feed e6@-->|"вид и черновик"| conv
    conv e7@-->|"сообщения"| rt
    rt e8@-->|"ThreadMessage"| thread
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc3b 9.6s linear 8.4s infinite
    class entry entry
    class client,thread changed
    class live,feed,conv,rt new
    class api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

- `LiveStore` раздаёт заметки хранилищам открытой беседы и открытой вкладки сабагента и счётчику ждущих решений, а части текста — только `FeedStore` наблюдаемого агента; `settledFeed` и `liveTail` собирают сообщения ленты по KD-3.
- Скрытая вкладка без потока получает `change`, `attention`, `notice` и `ready` по каналу вкладок; частей текста канал не несёт (KD-2).

#### Компоненты и маршруты

Своих адресов у агентов нет: чат сабагента — вкладка правой панели вида `agent` рядом с беседой, по одной на агента ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-6). Ленты монтируются только в виде беседы и в панели.

- `ChatShell` — между `ChatHeader` и областью `MainView` стоит `ConnectionBar` (CN-01), рядом — `Announcer`.
  - `ChatRuntimeProvider` (KD-1) создаёт службы оболочки, среди них `LiveStore`.
  - `UserMenu` — строка расхода (SP-01).
  - `ChatHeader` — заголовок по маршруту; кнопка рабочей области есть только на беседе.
  - `MainView` — беседа — `Thread`, экран выбирает `resolveMainView`.
  - `AgentTab` (вкладка панели) — свой `FeedStore` с источником `agent`:
    - `AgentTabHeader` (AV-01) — имя, `AgentStatus` и одна кнопка управления; в панели уже 448 px — меню «⋯» (MC-11);
    - `AgentChat` — `Thread` на своём `FeedRuntimeProvider` со строкой мета (AV-02), `InheritedHistory` (AV-05) и композером; у глубокого агента — задание-бриф и вкладки «Ход работы» и «План»;
    - агента нет — «Агента больше нет» с «Закрыть»; ошибка чтения — строка с «Повторить».
  - `Thread` — в `ViewportFooter` над композером дерево агентов `ConversationAgents` (свёрнуто, строки `AgentRow`, имя открывает вкладку агента) и `QueueTray`; в ряду композера «Прервать» (`ComposerPrimitive.Cancel`, KD-1) рядом с «Отправить» (KD-2 UXRD); плейсхолдер агента — MC-12.
  - `DeleteThreadDialog` — абзац MC-26.

| Что сотрудник видит | Компонент | Данные |
|---|---|---|
| Задание, сообщение сотрудника, сообщение родителя (MC-9, MC-10) | `UserMessage` с подписью источника | `task`, `user_message`, `agent_message`; у глубокого агента задание — его бриф из `DeepAgentRunView.brief` |
| Ответ модели с вызовами | `AssistantMessage`, `ToolFallback` | `model_answer` и `tool_result` по `callId`; исход, сервер, время и причина — в `artifact` части `tool-call` |
| Ответ, который пишется | `AssistantMessage` со статусом `running` | черновик ответа из `delta` |
| Агенты беседы | `ConversationAgents` над композером | узлы дерева из `children`: сначала ждущие решения, затем работающие и в очереди, затем остальные, новые выше |
| Агенты шага (CV-01) | `SubagentBlock` под цепочкой хода: список `SubagentList` ([agent-run-card.stories.tsx](../../../apps/storybook/src/cards/agent-run-card.stories.tsx)) | вызовы запуска шага с их `agentIds` и узлы дерева из `children`; вызов с несколькими агентами — один пункт делегирования |
| Карточка решения (CV-03) | `ActionCard` или `BriefCard` в стопке ожидания над композером | открытый `Confirmation` из `decisions`; бриф — вид `agents.brief` |
| Отчёт (CV-02) | пункт `AgentHandoff` в блоке агентов на месте законченного агента; документы, названные отчётом, — карточками под списком | последний `child_report` агента, который лента кладёт в `artifact` вызова запуска |
| Отчёт агента в его вкладке (AV-04) | `AssistantMessage` с подписью «Отчёт» | ответ модели без вызовов, которым агент закончил ход |
| Строка события (MC-14) | `AgentStatus`, вариант «Строка события» | `event`; сбой модели корня беседы — блок TH-08 |
| Лоток (CV-04) | `QueueTray` | `pending` и оптимистичные записи |

Запись `compaction` — для модели, в ленте её нет; отметку сжатия показывает `event` `compacted`. Из записей `notice` в ленту попадают отказ закончить ответ — без отчёта финального сабагента или, у тренера, при незакрытых задачах его модели ([deep-agents/design-task-list.md](../deep-agents/design-task-list.md), Список тренера) — и итог раунда обучения. Строка события и документы доходят до assistant-ui частями `data-*`. Ход рисует `AssistantMessage` через `MessagePrimitive.GroupedParts`: рассуждения и общие строки вызовов собраны в одну свёрнутую цепочку вверху хода (`TurnChain`, [run-activity.stories.tsx](../../../apps/storybook/src/feed/run-activity.stories.tsx)), вызовы запуска одного шага и документы их агентов — в блок агентов этого шага (`SubagentBlock`), а тексты, вызовы с видом класса `card` или `answer` и ждущий решения вызов стоят под цепочкой в порядке хода ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-2, KD-3).

### Runtime Flows

Во всех потоках `web` — вкладка браузера, `api` — приложение части `chat` вместе с её пакетами, `Postgres` — их база.

#### Flow 1: Сообщение занятому агенту — лоток и доставка

**Starts when:** сотрудник отправляет сообщение, пока чат или агент работает; for AC-23.1, AC-16.1, DC-2.

```mermaid
---
title: "Сообщение в лоток и доставка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_s1 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_s1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_s1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s1 9.6s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_s1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_s1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: «Отправить», агент работает
    W->>A: POST messages
    Note over A,DB: сообщение в очереди агента
    A-->>W: 202 с messageId
    W-->>U: запись в лотке
    A-->>W: заметка tree после доставки
    W->>A: GET history с afterSeq
    A-->>W: новая запись, pending пуст
    W-->>U: сообщение в ленте, лотка нет
```

**Outcome:** сообщение стоит в ленте на месте доставки (KD-3 UXRD); лоток пуст и место под него не занято. После перезагрузки лента та же (DC-1).

**Failure handling:**

- 400, 404, 500 или сеть → оптимистичной записи нет, текст в поле, строка MC-27. 404 `THREAD_NOT_FOUND` вместо этого сменяет всю ленту экраном «Беседа не найдена» (chat-shell TH-06), где набранное можно скопировать.
- Ответ потерян (сетевая ошибка, 202 не пришёл) → как при отказе: текст в поле, строка MC-27; если сервер всё же принял сообщение, оно появится в `pending` или в истории при перечитывании после `ready`.
- Агент ждёт решения → запись стоит в лотке с подсказкой «К запросу», которая переводит фокус на открытую карточку решения этого агента.

#### Flow 2: Решение по карточке

**Starts when:** сотрудник нажимает «Подтвердить», «Отклонить», «Запустить» или «Запустить с правками»; for AC-24.2, AC-28.2, AC-28.3.

```mermaid
---
title: "Решение по карточке решения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_s2 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_s2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_s2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s2 8.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_s2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: «Запустить с правками»
    W->>A: POST decisions с approve и args
    Note over A,DB: запрос resolved, глубокий агент создан
    A-->>W: 200 resolved
    W-->>U: «Отправка» до перечитывания
    W->>A: GET history с afterSeq
    A-->>W: вызов с agentIds и новый потомок
    W-->>U: карточка ушла из стопки, агент в блоке агентов
```

**Outcome:** отвеченная карточка уходит из стопки ожидания после перечитывания, а запущенный агент стоит в блоке агентов своего шага. Копия той же карточки в беседе или во вкладке сабагента уходит при своём перечитывании.

**Failure handling:**

- Сеть или 500 → карточка возвращается в «Ждёт» со строкой ошибки MC-19 (`role="alert"`), повтор — та же кнопка.
- 400 `INVALID_ARGUMENTS` на исправленном брифе → карточка остаётся в правке с введёнными значениями и показывает строку ошибки MC-19.
- 200 `already_resolved` → решение уже принято в другой копии или вкладке; перечитывание убирает карточку без строки ошибки.
- 404 `DECISION_NOT_FOUND` → перечитывание экрана: беседу удалили, и экран показывает «не найдено».
- «Запустить с правками» с пустым вопросом → запрос не уходит, состояние «Пустой вопрос»; бриф отправляет `deepAgent` из аргументов карточки без изменений и три поля ([deep-agents/design-agent-types.md](../deep-agents/design-agent-types.md#contract-definitions)).

#### Flow 3: Открыть агента и остановить его

**Starts when:** сотрудник открывает агента из дерева или из блока агентов в беседе и нажимает «Остановить»; for AC-21.1, AC-22.1, AC-22.2, AC-23.2.

```mermaid
---
title: "Вкладка сабагента и остановка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s3{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s3{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_s3 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_s3 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_s3 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_s3 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s3 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s3 14.4s linear 6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_s3 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_s3 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_s3 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_s3 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_s3 14.4s linear 12s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_s3 14.4s linear 13.2s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: имя агента в дереве
    W->>A: второй GET events с watch агента
    A-->>W: ready
    W->>A: GET agents history
    A-->>W: AgentPageView
    W-->>U: вкладка сабагента в панели
    U->>W: «Остановить»
    W->>A: POST stop
    Note over A,DB: агент и потомки stopped
    A-->>W: 200 со stopped
    W->>A: GET history с afterSeq
    A-->>W: статус и строка события
    W-->>U: «Запустить с нуля» на месте кнопки
```

**Outcome:** шапка, строка события «Остановлен вами» и композер с плейсхолдером «продолжить с историей» показывают новый статус; дерево и блок агентов в беседе получают его по своей заметке `change` (AC-23.2). Кнопка управления — один элемент, который меняет подпись, поэтому фокус остаётся на месте.

**Failure handling:**

- 404 `AGENT_NOT_FOUND` при чтении → вкладка «Агента больше нет» с «Закрыть»; одинаково для чужого, удалённого и несуществующего агента и агента беседы закрытого проекта. Клиент, кроме того, перечитывает историю открытой беседы: если она отвечает 404 `THREAD_NOT_FOUND`, всю ленту сменяет «Беседа не найдена».
- Другая ошибка чтения → строка ошибки во вкладке с «Повторить».
- Сбой `stop` → тост KD-6 и перечитывание.
- «Запустить с нуля» → `POST restart`, ответ 201 с `agentId` открывает вкладку нового агента, прежняя вкладка остаётся; 409 `NOT_FINISHED` или `PARENT_FINISHED` и прочие сбои → тост KD-6 и перечитывание.
- У агента с `forkedFrom` вкладка один раз читает `GET /agents/:agentId/inherited` для блока AV-05; ошибка оставляет блок свёрнутым с подписью без числа.
- У глубокого агента вкладка читает `GET /agents/:agentId/run` для брифа в задании (AV-03); любая ошибка чтения, в том числе 404 `RUN_NOT_FOUND`, показывает задание текстом.

#### Flow 4: Связь пропала и вернулась

**Starts when:** поток событий оборвался — рестарт сервера или сети; for AC-01.1, AC-12.5, DC-3.

```mermaid
---
title: "Потеря и восстановление связи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s4{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s4{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_s4 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_s4 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_s4 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s4 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s4 12s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s4 12s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_s4 12s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_s4 12s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_s4 12s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_s4 12s linear 10.8s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    U->>W: открыта беседа
    W->>A: GET events с watch
    A-->>W: ready
    Note over A,DB: сервер перезапускается
    A-->>W: поток оборван
    W-->>U: строка связи и объявление
    W->>A: повтор подключения через 2 с
    A-->>W: ready
    W->>A: GET вид с afterSeq
    A-->>W: новые записи, pending, decisions
    W-->>U: строка связи ушла, лента дочитана
```

**Outcome:** записи не повторяются и не пропадают, потому что вид дочитывается с последнего номера; лоток и карточки решения берут состояние из полного `pending` и `decisions`; черновик ответа сбрасывается, шаг агента начнёт части с `offset` 0. Прокрутка не двигается, строка связи уходит без анимации. Вкладка с блокировкой передаёт этот `ready` вкладкам без потока, и они перечитывают свои данные (KD-2).

**Failure handling:**

- Сервер отвечает ошибкой, и `EventSource` закрывается сам (`readyState` CLOSED) → `LiveStore` проверяет сеанс через `GET /api/auth/me` и, если он жив, открывает поток заново через 2 с; строка связи стоит. Ответ 401 уводит на вход.
- Команда, отправленная без связи → своя ошибка: MC-27 у композера, MC-19 у карточки.

### Contract Definitions

Все запросы идут через `apiRequest` из `packages/client` ([shell-route.md](../../code-system/patterns/shell-route.md)) на путь `/api/...` адреса самой страницы с `credentials: 'include'`; в Web сервер Next пересылает его в API (`rewrites` в `next.config.ts`), в Desktop это делает главный процесс ([ADR-0029](../../adr/ADR-0029-desktop-window-server-origin.md)). Ответы разбираются схемами `@overture-os/contracts`; несовпадение схемы — ошибка вида `invalid_response`. Маршруты и формы — [design-chat.md, Contract Definitions](./design-chat.md#contract-definitions).

**`threadsApiClient`** — по функции на каждый маршрут из [design-chat.md](./design-chat.md#contract-definitions), который нужен вебу, и `getRun` для `GET /agents/:agentId/run`. Функция возвращает разобранную форму или бросает `ApiRequestError`; 404 с кодом `*_NOT_FOUND` — вид `not_found`.

**`LiveStore`** — один на вкладку, его создают службы оболочки в `ChatRuntimeProvider`.

- Состояние: связь `connecting`, `open` или `lost`; текущий `watch`.
- `watch(target)` — беседа, агент или ничего; при смене цели закрывает поток и открывает новый; обещание выполняется с первым `ready` или через 1 с, а в скрытой вкладке, которой поток не нужен, — сразу.
- Подписчик `change` называет виды изменения, которые его касаются; `ready` получают все подписчики, `delta` — только наблюдаемый агент.
- Когда вкладка держит свой поток, а когда получает события по каналу вкладок — KD-2.
- Поток открывает внедряемая функция: jsdom не умеет `EventSource`, и тест подставляет свой источник.
- Ошибка потока переводит связь в `lost` и объявляет MC-25 один раз; `ready` возвращает `open` и объявляет восстановление, если связь была `lost`.

**`FeedStore`** — по одному на открытую беседу или агента, zustand vanilla, как `ShellStatusStore`.

- Вход: источник (`thread` или `agent` с id) и `threadsApiClient`.
- Состояние: записи истории, последний `seq`, `pending`, `decisions`, потомки, статус (чат: `ConversationView.chat`; агент: `AgentView`), черновик ответа, оптимистичные записи, признак загрузки и ошибка загрузки.
- `load()` читает вид с `afterSeq` 0 и дочитывает, пока есть `nextAfterSeq`; `refresh()` дочитывает с последнего номера, остальные поля заменяет целиком; одновременно идёт одно чтение, заметки во время него ставят ещё одно.
- Черновик ответа: `offset` 0 начинает его заново, часть с `offset`, равным длине, дописывается, остальные отбрасываются; перечитывание, которое добавило записи, черновик очищает.
- `send(text)`, `interrupt()`, `decide(decisionId, approve, args?)`, `stop()`, `restart()` — команды; оптимистичную запись ставит только `send` (KD-4); каждая после успеха вызывает `refresh()`. Ошибка команды возвращается вызывающему компоненту: композер, карточка и шапка показывают её по UXRD.
- `interrupt()` шлёт `POST interrupt` без тела и только останавливает агента (ждущего решения — вместе с отменой открытого запроса на сервере): поле сообщения кнопка «Прервать» не читает и не очищает, набранный текст остаётся в нём, оптимистичной записи нет, событие прерывания приносит перечитывание. Сообщение работающему агенту уходит обычным «Отправить» и ждёт в лотке. Сбой прерывания хранилище пишет в лог, кнопка своего текста не показывает.
- Беседа пишет статус истории в `ShellStatusStore`, поэтому `resolveMainView` и экраны TH-05–TH-07 и E-8 работают по нему.
- Объявления MC-25: новая открытая карточка решения или бриф и пришедший `child_report` — только из перечитывания, не из первой загрузки.

**`settledFeed(view, reasoningTimes)`** и **`liveTail(settled, draft, optimistic)`** — сборка ленты по KD-3. Первая строит из прочитанного вида сообщения, которые черновик не меняет, и открытый ход; вторая — сообщения после них: открытый ход с частями черновика, оптимистичные записи ленты, черновик без открытого хода или строку «В очереди». На выходе сообщения `ThreadMessageLike` со стабильными id (`seq-*`, `turn-*`), чтобы assistant-ui не перерисовывал прежние строки.

**`useFeedRuntime(feed)`** — `useExternalStoreRuntime` с сообщениями из `settledFeed` и `liveTail`, `isLoading` до первой загрузки, `isRunning` по `isBusy` — собственный агент работает или ждёт решения, `onCancel` → `feed.interrupt()`, а `onNew` и адаптер очереди `queue` шлют новое сообщение `feed.send`; записи очереди — `pending` и оптимистичные записи лотка; без `onEdit` и `onReload` (KD-1).

**Компоненты дизайн-системы** — свойства соответствуют частям спецификаций, без своего состояния данных:

- `AgentStatus` — статус и вариант; все вращающиеся иконки получают отрицательную задержку анимации от общего времени страницы, поэтому вращаются в одной фазе ([agent-status.stories.tsx](../../../apps/storybook/src/layout/agent-status.stories.tsx)).
- `SubagentBlock` — вызовы запуска одного шага (`agentIds`, отчёты, аргументы); узлы `AgentNode` он берёт из `children` вида своей ленты. Вызов, агента которого в дереве ещё нет, стоит крутящимся пунктом с именем из аргументов ([agent-run-card.stories.tsx](../../../apps/storybook/src/cards/agent-run-card.stories.tsx)).
- `ActionCard`, `BriefCard` — `Confirmation` и обработчик решения; исход отправки — локальное состояние карточки, правка брифа и её проверка — локальное состояние `BriefCard` ([decision-card.stories.tsx](../../../apps/storybook/src/decisions/decision-card.stories.tsx)).
- `QueueTray` — записи лотка, признак «Заблокирован решением» и id карточки для «К запросу».
- `ConversationAgents` — узлы `AgentNode` из `children` вида своей ленты и идущие скрипты; свёрнутый заголовок «Агенты · N» с числом ждущих и работающих, раскрытый список вложенный и прокручивается. Строку `AgentRow`, правило статуса и порядок дерево делит с виджетом «Агенты» «Обзора».
- `ConnectionBar` — состояние связи `LiveStore`; высота 32 px, пока связь `lost`.

**Доступность.** `Announcer` — единственная вежливая область (`role="status"`, sr-only) в оболочке; `LiveStore` и `FeedStore` отдают в неё только тексты MC-25, а лоток — «Сообщение ждёт доставки» (MC-21). Ошибка отправки решения — `role="alert"` внутри карточки. Фокус после событий — таблица UXRD, Accessibility: целевые элементы помечаются `data-shell-focus`, как `composer` и `page-title` в `lib/focus.ts`; карточка решения и экран «не найден» получают фокус контейнером с `tabIndex` −1.

**Счётчик и расход.** Число ждущих решений для заголовка и значка вкладки браузера — `GET /agents/awaiting` при загрузке, по `ready` и по заметкам `change` не чаще раза в секунду. Расход SP-01 — `GET /spend` один раз при загрузке оболочки; формат MC-2, месяц из поля `month`; ошибка — «Расход недоступен».

**Error handling** — общий для экранов:

- `not_found` вида → у беседы экран TH-06, у сабагента вкладка «Агента больше нет»; `http`, `network`, `invalid_response` вида → у беседы TH-07, у сабагента строка ошибки с «Повторить».
- Ошибка перечитывания после успешной загрузки экран не ломает: остаётся прежний вид, сбой пишется в лог, следующая заметка или `ready` пробуют снова.
- Каждый сбой пишется `logger` с видом ошибки, кодом и id беседы или агента, без тел ответов.

### State Transitions and Invariants

Управление агентом в шапке вкладки и композере берётся из статуса по таблице UXRD, Screen 3, «Управление по статусу»; у беседы — из `chat.status`: `working` и `awaiting_confirmation` дают «Прервать» (`isBusy`), при `awaiting_confirmation` — ещё и подсказку в лотке; остальные статусы — только «Отправить». Признак `isRunning` библиотеки истинен при тех же статусах, при которых стоит «Прервать» (KD-1).

**Invariants**

1. `LiveStore` держит не больше одного потока событий; второй поток вкладки открывают только беседа рядом и вкладка сабагента ([feed-widgets design-beside.md](../feed-widgets/design-beside.md), KD-3).
2. Запись истории стоит в ленте один раз и на месте своего `seq`.
3. Сообщение из лотка уходит из него только тогда, когда его запись появилась в ленте.
4. Смена статуса незаконченного агента не меняет высоту строк дерева, пунктов блока агентов и шапки вкладки; законченный агент в блоке становится пунктом-отчётом.

## Test Strategy

Граница — сеть (MSW) и источник событий `LiveStore`; оболочка настоящая, как в тестах `shell.*`. Библиотеки и чистое отображение не тестируются; остальное — L1 в браузере.

### Main Use Cases

- **UC-1: Лента беседы вживую и после перечитывания** — covers AC-24.1, AC-22.2, DC-1; тест
  - Given: вид беседы с ответом чата, вызовом MCP-инструмента, подтверждённым брифом и запуском глубокого агента.
  - When: приходят части текста, затем заметка изменения, после которой вид содержит ответ и отчёт, а агент закончен.
  - Then: черновик ответа виден до записи и сменяется ею; блок агентов стоит под цепочкой хода на вызове запуска с его статусом, а после отчёта на месте агента — пункт с отчётом; ни одна запись не повторилась.
- **UC-2: Лоток и «Прервать»** — covers AC-23.1, AC-16.1, AC-16.2, DC-2; тест
  - Given: чат беседы в статусе `working`.
  - When: сотрудник отправляет сообщение, затем набирает текст и нажимает «Прервать»; следующая отправка получает 500.
  - Then: первое сообщение стоит в лотке до перечитывания, где оно уже в истории; запрос прерывания уходит без тела, набранный текст остаётся в поле с фокусом, а после перечитывания в ленте — событие «Прервано вами», и текста нет ни в ленте, ни в лотке; после 500 текст в поле и строка MC-27, в лотке записи нет.
- **UC-3: Карточка решения** — covers AC-24.2, AC-28.2, AC-28.3; тест
  - Given: в беседе открытый бриф и открытый запрос изменяющего действия фонового агента.
  - When: сотрудник правит вопрос брифа и запускает, затем отклоняет действие; первая отправка отклонения получает сетевую ошибку.
  - Then: запрос брифа несёт `deepAgent` и три поля, и карточка брифа уходит из стопки; отклонение показывает на своей карточке MC-19 с ошибкой, а повтор той же кнопкой отправляет отказ ещё раз.
- **UC-4: Дерево, вкладка сабагента и управление** — covers AC-21.1, AC-22.1, AC-23.2; тест
  - Given: в беседе агент с потомком в статусе «Работает».
  - When: заметка `change` добавляет нового агента, сотрудник открывает агента из дерева, нажимает «Остановить», затем «Запустить с нуля».
  - Then: новая строка в дереве без перезагрузки; во вкладке история и статус; после остановки — строка события и «Запустить с нуля» в фокусе; после запуска с нуля открыта вкладка нового агента.
- **UC-5: Расход за месяц** — covers AC-29.1, AC-29.2; L1
  - Given: у сотрудника вызовы модели в этом месяце.
  - When: он открывает веб, агент тратит ещё, он перезагружает страницу.
  - Then: строка SP-01 показывает сумму `GET /spend` и после перезагрузки — новую.

### Error and Edge Use Cases

- **UC-E1: Связь пропала и вернулась** — covers AC-01.1, AC-12.5, DC-3; тест
  - Given: открыта беседа с записью в лотке и открытой карточкой решения.
  - When: источник событий сообщает ошибку, затем `ready`, а вид содержит одну новую запись.
  - Then: строка связи появляется и уходит; объявлены потеря и восстановление; запрос вида — с последним `afterSeq`; новая запись одна, лоток и карточка на месте.
- **UC-E2: Агента больше нет** — covers AC-13.3, AC-21.2; L1
  - Given: у беседы сохранена вкладка сабагента, а API на этого агента отвечает 404.
  - When: сотрудник открывает беседу.
  - Then: вкладка показывает «Агента больше нет» с «Закрыть».

### Non-Functional Use Cases

- **UC-N1: Доступность и ширина** — covers NFR-08; L1
  - Given: беседа с карточками и лотком, дерево и вкладка сабагента; 360 px, грубый указатель, reduced motion, тёмная тема.
  - When: сотрудник проходит экраны клавиатурой и скринридером.
  - Then: порядок Tab и фокус — UXRD, Accessibility; объявления только MC-25; цели касания 44 px; нет горизонтальной прокрутки; вращение заменено `CircleDashed`.

**L1-сценарии** — `next build && next start` против настоящего API, Claude-in-Chrome:

| Сценарий | Проверяемый сигнал |
|---|---|
| Фоновый агент (UXRD Flow 1) | в Network один `GET /api/events`; `POST messages` — 202; блок агентов и отчёт без перезагрузки |
| Смена статусов | высота строк дерева и пунктов блока агентов до и после смены «в очереди» на «работает» одинакова (DOM-замер) |
| Рестарт API посреди работы | строка связи появляется и уходит; записей в ленте столько же, сколько в истории API |
| Глубокий агент через бриф | правка брифа, агент в блоке агентов, его шаги во вкладке сабагента, отчёт |
| UC-5, UC-E2, UC-N1 | как в use cases; в консоли нет ошибок |

## Security Considerations

- **Authentication & Authorization**: веб не проверяет права — каждую точку проверяет API ([design-chat.md, Security](./design-chat.md#security-considerations)); `EventSource` идёт с `withCredentials`, как остальные запросы с `credentials: 'include'`.
- **Input Validation**: вход проверяют схемы API, веб показывает 400 как ошибку отправки; ответы API проходят схемы `contracts` до хранилища.
- **Sensitive Data Handling**: аргументы и результаты инструментов, тексты и отчёты выводятся как текст или через Markdown-рендер с политикой `markdown-policy`; в лог идут только id, виды ошибок и коды.

## Risks and Mitigation

- **assistant-ui меняет поведение внешнего хранилища при обновлении** (отправка во время работы, вложенный провайдер, заголовок новой беседы) — высокое влияние, низкая вероятность. Версия закреплена в `package.json`; UC-1–UC-4 ловят расхождение.
- **Удаление беседы в другой вкладке не шлёт заметку** ([design-chat.md, Runtime Flows](./design-chat.md#runtime-flows)) — низкое влияние. В своей вкладке веб после удаления перечитывает дерево и открытый экран; другая вкладка увидит изменение при следующей заметке или перезагрузке.
- **Короткий обрыв сети показывает строку связи на мгновение** — низкое влияние. Строка без анимации и не сдвигает ленту.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-14 | Initial version |
| 1.1 | 2026-11-14 | Утверждён |
| 1.2 | 2026-11-22 | Приведён к коду: глубокий агент и бриф `agents.brief`, поле `origin`, запросы через `/api` веба |
| 1.3 | 2026-11-30 | Решение владельца о списке задач: общего отказа при открытых задачах нет, остался отказ тренера |
| 1.4 | 2026-12-12 | Фича chat-library: `isRunning` по собственному агенту, «Прервать» — `ComposerPrimitive.Cancel` с `onCancel`, адаптер очереди над `pending`, вьюпорт `turnAnchor` `top`, цепочка рассуждений, виды вызовов из реестра (KD-1, KD-5) |
| 1.5 | 2026-12-13 | Сверка с кодом: «Прервать» по `isBusy` — пока чат работает или ждёт решения |
| 1.6 | 2026-12-23 | По коду: ленту собирают `settledFeed` и `liveTail` по номерам записей, решение и агентов вызова берут по самому вызову (KD-3, Building-block Inventory, C3, Contract Definitions, Risks) |
| 1.7 | 2026-12-24 | По коду: ход рисуют цепочка `TurnChain` и блок агентов `SubagentBlock`, отчёт — пункт этого блока; отвеченная карточка решения уходит из стопки ожидания (Snapshot, Terms, компоненты, Flow 2, Flow 3, Contract Definitions, инвариант 4, Test Strategy) |
| 1.8 | 2026-12-24 | Вкладки браузера делят потоки событий: свой у видимой, общий для скрытых — от вкладки с блокировкой по каналу вкладок; событие `change` вместо `tree` (Snapshot, KD-2, C3, Flow 3, Flow 4, Contract Definitions, инвариант 1, UC-4) |
| 1.9 | 2026-12-24 | Скрытая вкладка держит поток и пока отвечает агент открытой страницы; вкладки прежнего пользователя уходят на `/login`, когда в браузере входит другой (KD-2) |
| 1.10 | 2026-12-26 | По коду: чат сабагента — вкладка `agent` правой панели со вторым потоком событий, список агентов — дерево беседы над композером; своих адресов и экранов у агентов нет (Snapshot, KD-1, KD-2, Building-block Inventory, FR-21, компоненты и маршруты, Flow 2, Flow 3, Contract Definitions, инварианты, Test Strategy) |
| 1.11 | 2026-12-29 | По коду: ответ на отправку и чтение агента в беседе закрытого проекта |
| 1.12 | 2026-12-30 | По коду: у каждого вида решения своя карточка |
| 1.13 | 2027-01-02 | По коду: клиент API и сторы — в `packages/client`, тексты — в `packages/ui`; причина отказа без своего текста читается как отказ платформы |
