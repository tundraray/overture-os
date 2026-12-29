# Виджеты ленты Design Document — beside

**Status:** Draft · **Date:** 2026-12-06 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-web.md#contract-definitions](./design-web.md#contract-definitions)

## Snapshot

**Overview.** Панель беседы показывает вторую беседу вкладкой беседы рядом: любая своя беседа открывается вкладкой панели с той же лентой и тем же полем ввода, что в центре. Вкладка рисует ленту центра над стором ленты второй беседы, а ответ её агента идёт по ходу через второй поток событий, который сервер уже умеет отдавать по одной беседе на поток. «Открыть рядом» стоит в меню беседы в списке, «В основной чат» переносит текст из вкладки в беседу в центре, «Открыть» переносит беседу рядом в центр. Удалённая или чужая беседа показывает во вкладке «Беседы больше нет».

- **Не меняется**: сервер, API и контракты; беседа в центре, её лента и её поток событий; остальные вкладки панели.
- **Главный риск**: второй поток событий занимает второе соединение браузера; при нескольких видимых окнах с беседой рядом или вкладкой сабагента соединения HTTP/1.1 к одному адресу могут кончиться (Risks).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Беседа рядом — вид вкладки `beside` с одним параметром — беседой

Вид вкладки `beside` имеет один параметр: `threadId` беседы рядом. Ключ вкладки — сам вид, как у видов беседы «Схема» и «План» ([design-web.md](./design-web.md), KD-2). Поэтому на панели одна беседа рядом, а новое открытие заменяет беседу в той же вкладке на её месте в ряду: так ведут себя и «Открыть рядом» (AC-13.1), и ветка от «Спросить в стороне» (AC-13.2). Вкладка сохраняется в ключе `localStorage` беседы в центре вместе с остальными и возвращается после перезагрузки (FR-07, FR-08).

Имя в параметрах вкладка не хранит, хотя у вкладок предметов оно есть: название беседы меняется где угодно, и таблетка должна показать новое сразу (UXRD FW-11). Таблетка и строка беседы берут название из прочитанной беседы, до чтения — из строки списка бесед, а без названия пишут MC-13. Беседа рядом — любая беседа, а не только ветка.

#### KD-2: Вкладка — та же `Thread` центра над стором ленты беседы рядом

Сотрудник не должен учить второй вид беседы (UXRD KD-8), поэтому вкладка рисует ту же `Thread`, что центр, с тем же набором компонентов. Отличий два: в action bar ответа вместо «Спросить в стороне» стоит «В основной чат», а в действиях с выделением рядом с «В поле сообщения» стоит тоже «В основной чат» (FW-13). Лента читает `feeds.forThread(<беседа рядом>)`, тот же стор, что откроется в центре, и второй runtime над ним, как во вкладке сабагента.

Поле ввода — заполняемое поле беседы `SeededComposer` с беседой рядом как целью: меню «+», список `@`, чип, выбор модели, режим плана и черновик работают как в центре. Runtime вкладки отправляет сообщение с местом поля этой беседы (`ComposerSeat`), так что чип, пилюли, файлы и режим плана уходят вместе с текстом. Простое поле без «+», чипа, `@` и черновика не подходит: UXRD FW-11 требует всё это.

Нижний ряд поля берёт узкий вид по ширине самого поля, а не экрана (UXRD KD-11). Выбор модели уже так устроен; переключатель режима плана переходит на то же правило.

#### KD-3: Ответ беседы рядом идёт по второму потоку событий

Сервер шлёт части текста ответа только в поток, который следит за этой беседой, а следить один поток может за одной беседой. Изменения и события внимания он шлёт во все потоки сотрудника. Поэтому вкладка, пока её тело на экране, а вкладка браузера видима, открывает второй поток `GET /api/events?watch=thread:<беседа рядом>`. Через пять секунд после того, как вкладку браузера скрыли, этот поток закрывается, чтобы не занимать соединение, — пока беседа рядом не отвечает: части ответа повторно не присылаются ([agent-platform design-web.md](../agent-platform/design-web.md#key-decisions), KD-2). Это второй экземпляр нынешнего стора живых данных в `ShellServices`, созданный в `createShellServices` ([стор оболочки](../../code-system/patterns/shell-store.md)).

Тем же вторым потоком вкладка сабагента получает части ответа своего агента: она следит за `agent:<id>` и по тому же правилу держит поток в скрытой вкладке браузера, пока агент отвечает. На экране одна вкладка панели, поэтому потоку хватает одной цели. Стор ленты сабагента подписывает на второй поток `AgentFeedProvider` ([design-web.md](./design-web.md), KD-6).

От второго потока берутся только части текста и `ready`. Изменения и события внимания по-прежнему читаются из основного потока, иначе каждое перечитывание и каждое оповещение случилось бы дважды. `createThreadFeeds` подписывает каждый стор ленты на части и `ready` обоих потоков и отдаёт их стору, только если этот поток следит за его беседой; так текст беседы B не попадёт в ленту беседы A (AC-12.2). У второго потока своё объявляющее хранилище, которое не читает ни одна живая область, поэтому «Связь потеряна» звучит один раз.

Пробовали другие пути. Переключать один поток между беседами нельзя: ответ беседы в центре перестал бы идти по ходу (AC-12.2). Перечитывать беседу рядом на каждое изменение `entries` мало: текст ответа тогда встаёт целиком только в конце (AC-12.1). Менять сервер PRD не разрешает.

#### KD-4: «Открыть рядом» — пункт меню строки списка, который открывает вкладку стором панели

Пункт стоит первым в меню строки `ThreadHistoryItem` (UXRD FW-12, KD-10) и вызывает `open` стора панели для беседы в центре с вкладкой `beside` и кнопкой «⋯» как открывателем. У строки беседы в центре пункта нет (AC-11.5). Стор мест `placesStore` этот пункт не трогает: стор мест держит операции списка на сервере, а открытие рядом меняет только панель. Ниже 768 px пункт закрывает лист меню и шторку списка, а панель открывается полкой.

Запрос фокуса, который стор панели ставит при `open`, называет цель: выбранную таблетку или поле беседы рядом `beside-composer`. Обычно это таблетка (UXRD KD-7); поле запрашивает только «Спросить в стороне» (UXRD, Accessibility). Ряд вкладок и первый фокус полки ниже 1024 px исполняют этот запрос, поэтому после «Спросить в стороне» фокус стоит в поле беседы рядом на любой ширине.

#### KD-5: Что во вкладке работает иначе, решает один контекст оболочки

Внутри вкладки четыре вещи работают иначе, чем в центре. Фокус, который в центре уходит в поле `composer`, во вкладке уходит в её поле `beside-composer`. Переход в другую беседу открывает её в этой же вкладке, а не в центре (UXRD KD-9). Это ветка от «Изменить», «Ветка отсюда», пилюля упоминания беседы и ссылка разделителя ветки. Ссылка на беседу в центре вкладку не меняет.

Третье отличие — карточки прогона и обучения: их вкладка `run` («Проверка» и «Обучение») показывает прогон беседы самой панели, то есть беседы в центре. В ленте чужой беседы они поэтому не показывают «Открыть». Чтобы увидеть их, сотрудник переносит беседу рядом в центр кнопкой «Открыть» в строке беседы. Четвёртое — пилюля упоминания документа: во вкладке она открывает вкладку документа на этой же панели, панели беседы в центре.

Все четыре отличия держит один контекст React в `src/lib/shell/`, который ставят чаты панели — вкладка беседы рядом и вкладка сабагента: он несёт действие «открыть беседу во вкладке». Без контекста всё работает как сейчас. Читают его пять мест. `useOpenBranch` открывает ветку во вкладке вместо адреса. `ShellLink` на адрес беседы открывает её во вкладке вместо перехода. Места чата, которые переводят фокус в поле, выбирают по нему `beside-composer`: поле, ряд файлов, зона перетаскивания, «В поле сообщения», лоток «Отложено», кнопка «Прервать». `useOpenTab` по нему не открывает вкладку `run` из ленты чужой беседы, и такая карточка остаётся без «Открыть». Пилюля упоминания документа по нему открывает вкладку документа на панели беседы в центре. Параметр `focusTarget` у `Thread` уходит: цель поля теперь даёт контекст.

Пробовали `ThreadComponents`: замена компонентов не доходит до `useOpenBranch` внутри `EditableUserMessage`, до ссылок разделителя и пилюли и до мест, где фокус уходит в поле по имени. Пробовали `ShellActions.leaveTo`: через него `ShellLink` уходит только при несохранённых правках, а `useOpenBranch` его не зовёт.

«Открыть» в строке беседы — единственный путь беседы рядом в центр (AC-11.4): он закрывает вкладку `beside` и переходит на адрес беседы через `leaveTo` оболочки, так что вопрос о несохранённых правках задаётся как при любом переходе.

#### KD-6: Удалённая и чужая беседа — одно состояние «Больше нет»

Сервер отвечает на чтение чужой беседы так же, как на чтение несуществующей, 404, а чужой поток не несёт ни одной части (FR-14). Поэтому вкладка не отличает одну от другой и не может отличить. Тело показывает общее `TabClosed` с текстом MC-5 «Беседы больше нет» и «Закрыть вкладку», без ленты и поля, когда стор ленты прочитал 404 или оболочка отметила беседу удалённой по событию `deleted`. Другой сбой чтения показывает `TabError` с «Повторить», как у любой вкладки (FW-03). Варианты `aside-not-found` и `aside-load-error` уведомления `ThreadNotice` удаляются.

## Terms

- **Беседа в центре** — беседа, открытая в центральной колонке; панель показывает её вкладки.
- **Беседа рядом** — другая своя беседа, открытая вкладкой `beside` панели беседы в центре.
- **Второй поток** — второй поток событий `GET /api/events`, который следит за беседой рядом или за сабагентом, пока тело его вкладки на экране, а вкладка браузера видима, скрыта не дольше пяти секунд или эта беседа или агент ещё отвечает.
- **Место поля** — то, что сообщение берёт из поля, кроме текста: чип, пилюли, файлы, режим плана (`ComposerSeat`).

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер, контракты `@overture-os/contracts` и данные не меняются; вкладка зовёт те же маршруты истории, отправки и потока, что центр.
- Беседа в центре, её лента, её поле и её поток событий работают как сейчас.
- «Спросить в стороне» у ответа в центре остаётся тем же действием; меняется только вкладка, в которой открывается ветка (AC-13.2).
- Перенос «В основной чат» — `ToMainChatButton` и `ToMainSelectionAction`: отправка тихим сообщением через стор ленты беседы в центре.
- Ширина и ручка панели, ряд вкладок, меню «+» и остальные вкладки остаются как в [design-web.md](./design-web.md).

**Constraints**

- Сервер не меняется (PRD, Constraints): живой ответ даёт второй поток, а не новое событие (KD-3).
- Беседа рядом — одна вкладка правой панели, второй панели нет (PRD, Constraints): вид `beside` в реестре вкладок (KD-1).
- На панели одна беседа рядом (FR-13): ключ вкладки — вид (KD-1).
- WCAG 2.1 AA и ширина от 360 px (NFR-02) выполняются по спецификациям дизайн-системы, которые цитирует UXRD; поле во вкладке узкое по своей ширине (KD-2).

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `features/shell/workspace`, `features/chat/thread`, `features/chat/feed`, `lib/shell`, `lib/live`, `components`: второй беседы в панели, кроме вкладки «В стороне», второго потока событий и способа поменять переход внутри ленты в вебе нет.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| вид вкладки `beside` в `PANEL_TABS` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Ключ — вид, параметр — беседа (KD-1) |
| стор панели | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Схема вкладки `beside`; запрос фокуса называет цель — таблетку или поле беседы рядом (KD-4) |
| второй стор живых данных в `ShellServices` | [shell-store.md](../../code-system/patterns/shell-store.md) | reused | Второй экземпляр `createLiveStore` со своим объявляющим хранилищем (KD-3) |
| `createThreadFeeds` | — | extended | Части и `ready` обоих потоков идут в стор беседы, за которой следит поток (KD-3) |
| `Thread`, `SeededComposer`, `useFeedRuntime` | — | extended | Та же лента и то же поле во вкладке; отправка с местом поля беседы рядом (KD-2) |
| `ToMainChatButton`, `ToMainSelectionAction` | — | extended | Перенос в беседу в центре как сейчас; отказ — строкой под кнопкой и в action bar (FW-13) |
| меню строки `ThreadHistoryItem` | — | extended | Первый пункт «Открыть рядом» (KD-4) |
| контекст вкладки беседы рядом | — | new | Пробовали `ThreadComponents` и `ShellActions.leaveTo`: ни тот ни другой не доходит до ветки, ссылок и фокуса поля (KD-5) |
| `TabClosed`, `TabError`, `TabLoading` | — | reused | Состояния тела вкладки; у «Больше нет» появляется вид `conversation` (KD-6) |

## Acceptance Criteria

### FR-07: Виды беседы — такие же вкладки

- From the PRD: AC-07.1.
- Вкладка беседы рядом стоит в том же ряду, закрывается своим «×» и возвращается после перезагрузки вместе с остальными вкладками беседы в центре (KD-1).

### FR-11: Беседа рядом

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-11.4, AC-11.5, AC-11.6.
- После «Открыть рядом» фокус стоит на выбранной таблетке; после «Спросить в стороне» — в поле беседы рядом (KD-4).
- Ветка от «Изменить», «Ветка отсюда» и пилюля другой беседы внутри вкладки открывают беседу в этой же вкладке, а беседа в центре не меняется (KD-5).

### FR-12: Беседа рядом живая

- From the PRD: AC-12.1, AC-12.2, AC-12.3.
- Части ответа беседы рядом не появляются в ленте беседы в центре, а части ответа беседы в центре не появляются во вкладке (KD-3).

### FR-13: Одна беседа рядом

- From the PRD: AC-13.1, AC-13.2, AC-13.3.

### FR-14: Рядом — только свои беседы

- From the PRD: AC-14.1.

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — беседа рядом"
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
    @keyframes lit_c2bes{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2bes{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет в беседе рядом"])
    subgraph product["Overture OS"]
        web["web<br/>беседа A и вкладка B"]
        ls[("localStorage<br/>вкладки беседы A")]
        api["api<br/>беседы и потоки событий"]
    end
    entry --> web
    web e1@-->|"вкладка беседы B"| ls
    web e2@-->|"сообщение в B"| api
    web e3@-->|"второй поток B"| api
    api e4@-->|"части ответа B"| web
    api -->|"поток беседы A"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2bes 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2bes 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2bes 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2bes 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class web changed
    class ls,api unchanged
    class product boundary
```

Меняется только веб. Сервер уже держит по потоку на каждое открытие `GET /api/events` и шлёт части текста ответа в тот поток, который следит за беседой; видимая вкладка браузера открывает второй такой поток рядом с потоком беседы в центре (KD-3). В `localStorage` под ключом беседы в центре лежит вкладка беседы рядом с её `threadId`.

#### C3 · Components: web

**web — «Открыть рядом»**

```mermaid
---
title: "C3 · Components — web, открыть беседу рядом"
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
    @keyframes lit_c3bes{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3bes{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Открыть рядом» в меню беседы B"])
    subgraph web["web"]
        item["1 · ThreadHistoryItem<br/>пункт меню"]
        panel["2 · стор панели<br/>вкладка beside"]
        tabs["3 · ряд вкладок<br/>PANEL_TABS"]
        body["4 · вкладка беседы рядом<br/>строка беседы и Thread"]
        feed["5 · FeedStore беседы B<br/>feeds.forThread"]
    end
    ls[("localStorage")]
    api["api"]
    entry --> item
    item e1@-->|"открыть вкладку"| panel
    panel e2@-->|"сохранить"| ls
    panel e3@-->|"вкладки"| tabs
    tabs e4@-->|"выбранная вкладка"| body
    body e5@-->|"беседа B"| feed
    feed e6@-->|"GET history"| api
    api e7@-->|"страница истории"| feed
    feed e8@-->|"лента B"| body
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3bes 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3bes 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3bes 9.6s linear 8.4s infinite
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
    class item,panel,tabs changed
    class body new
    class feed,ls,api unchanged
    class web boundary
```

`ThreadHistoryItem` зовёт `open` стора панели для беседы в центре; стор находит вкладку вида `beside` и заменяет её беседу на месте, а без неё ставит вкладку в конец ряда, выбирает её и открывает панель (KD-1, KD-4). Ряд вкладок рисует таблетку со значком сообщения и названием беседы. Тело вкладки монтируется заново на каждую беседу (`key` — `threadId`), поэтому новая беседа рядом получает свой runtime и своё поле. Сверху тело рисует строку беседы с названием и «Открыть», под ней — `Thread` в контексте вкладки (KD-5), а пока стор не прочитал беседу или прочитал 404 — `TabLoading` или `TabClosed` (KD-6).

**web — живой ответ беседы рядом**

```mermaid
---
title: "C3 · Components — web, живой ответ беседы рядом"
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
    @keyframes litr_c3live{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ вкладка беседы B на экране,<br/>вкладка браузера видима"])
    subgraph web["web"]
        body["1 · вкладка беседы рядом<br/>держит второй поток"]
        live2["2 · второй стор живых данных<br/>watch thread:B"]
        feeds["3 · createThreadFeeds<br/>части в стор своей беседы"]
        feed["4 · FeedStore беседы B"]
        thread["5 · Thread<br/>лента и поле B"]
    end
    api["api"]
    entry --> body
    body e1@-->|"следить за B"| live2
    live2 e2@-->|"GET events"| api
    api e3@-->|"части ответа"| live2
    live2 e4@-->|"части и ready"| feeds
    feeds e5@-->|"черновик ответа"| feed
    feed e6@-->|"лента"| thread
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3live 7.2s linear 6s infinite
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
    class body,live2 new
    class feeds,thread changed
    class feed,api unchanged
    class web boundary
```

Тело вкладки при монтировании просит второй стор следить за беседой рядом, а при размонтировании закрывает его поток; тело стоит на экране, пока вкладка выбрана и панель видна. Через пять секунд после того, как вкладку браузера скрыли, второй поток закрывается, если беседа рядом не отвечает; когда сотрудник возвращается позже, он открывается снова, и `ready` перечитывает беседу рядом. `createThreadFeeds` отдаёт части стору беседы, только если поток, из которого они пришли, следит за этой беседой, и перечитывает стор по `ready` того же потока, чтобы догнать пропущенное за обрыв (KD-3). Изменения `entries`, `state`, `summary` и `deleted` беседы рядом приходят основным потоком, а в скрытой вкладке без него — по каналу вкладок, и перечитывают тот же стор. Пока вкладка выбрана и панель видна, `Thread` вкладки ставит беседе рядом отметку «прочитано», как в центре, а список бесед считает её беседой на экране и не показывает у её строки «новый ответ».

### Что меняется в коде

Пути — от `apps/web/src/`.

- **Оболочка, общий слой**: `lib/shell/panel-store.ts` — вид `beside`, селектор вкладки беседы рядом, запрос фокуса с целью; `lib/shell/shell-services.ts` — поле второго стора живых данных; новый модуль контекста вкладки беседы рядом в `lib/shell/` (KD-5); `lib/focus.ts` — цель `beside-composer`.
- **Оболочка, область `shell`**: `features/shell/create-shell-services.ts` — второй стор живых данных и подписки стора ленты на оба потока (KD-3); `features/shell/workspace/panel-tabs.tsx` — запись `beside` в `PANEL_TABS`; новый `features/shell/workspace/beside-tab.tsx` — тело вкладки; новый `features/shell/workspace/ask-aside.tsx` — «Спросить в стороне» у ответа и у выделения, открывающие вкладку `beside`; `features/shell/workspace/branch-from-here.tsx` — импорт границы ответа из нового места; `features/shell/workspace/workspace-panel.tsx` — первый фокус полки по запросу стора панели: поле беседы рядом после «Спросить в стороне», иначе выбранная таблетка; `features/shell/main-view.tsx` — набор компонентов `Thread` центра доступен вкладке; `features/shell/history/thread-history-item.tsx` — пункт «Открыть рядом»; `features/shell/history/thread-history-list.tsx` — действие пункта и беседа рядом как беседа на экране.
- **Область `chat`**: `features/chat/thread/thread.aui.tsx` — цель поля из контекста; `features/chat/thread/seeded-composer.aui.tsx` — поле во вкладке всегда своей беседы, фокус по контексту; `features/chat/thread/composer.aui.tsx` — тип цели фокуса; `features/chat/thread/plan-toggle.tsx` — узкий вид по ширине поля; `features/chat/feed/use-feed-runtime.ts` — отправка runtime вкладки с местом поля; `features/chat/thread/use-open-branch.ts` — ветка во вкладке внутри контекста; `features/chat/thread/to-main-chat.tsx` — отказ строкой под кнопкой и в action bar; `features/chat/feed/feed-context.tsx` — `useOpenTab` внутри контекста не открывает вкладки `plan`, `offer`, `run`; `features/chat/thread/mention-pill.tsx` — пилюля документа внутри контекста открывает вкладку на панели беседы в центре; места фокуса поля: `features/chat/thread/composer-actions.tsx`, `features/chat/thread/composer-file-row.tsx`, `features/chat/thread/file-drop-zone.tsx`, `features/chat/thread/selection-actions.tsx`, `features/chat/cards/delayed-tray.tsx`, `features/chat/cards/interrupt-button.tsx`.
- **Общие компоненты**: `components/shell-link.tsx` — ссылка на беседу внутри контекста открывает её во вкладке; `components/tab-state.tsx` — вид `conversation` у «Больше нет».
- **Тексты**: `i18n/translations/en/shell.json` и `i18n/translations/ru/shell.json` — MC-5 для беседы, MC-12, MC-13.
- **Тестовая обвязка**: `test/shell-services.tsx` — второй стор живых данных; `test/live-source.ts` — поток находится по адресу, а не только последний открытый.

### Runtime Flows

#### Flow 1: беседа рядом открывается и отвечает по ходу

**Starts when:** сотрудник выбирает «Открыть рядом» в меню беседы B, пока в центре беседа A, for AC-11.1, AC-11.2, AC-11.6, AC-12.1, AC-12.2, AC-14.1

```mermaid
---
title: "Flow 1 · Беседа рядом открывается и отвечает по ходу"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s1bes{0%,6.43%{stroke:#991b1b;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s1bes{0%,6.43%{stroke:#1d4ed8;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_s1bes 16.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_s1bes 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_s1bes 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_s1bes 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s1bes 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s1bes 16.8s linear 6.0s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_s1bes 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_s1bes 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_s1bes 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_s1bes 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_s1bes 16.8s linear 12.0s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_s1bes 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_s1bes 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_s1bes 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box web
        participant M as Меню беседы
        participant P as Стор панели
        participant T as Вкладка рядом
    end
    participant API as api
    U->>M: «Открыть рядом» у беседы B
    M->>P: open вкладки beside с беседой B
    P->>T: выбранная вкладка
    T->>API: GET /api/threads/B/history
    alt беседа B есть и принадлежит сотруднику
        API-->>T: страница истории
        T->>API: GET /api/events?watch=thread:B
        API-->>T: ready
        U->>T: сообщение в поле беседы B
        T->>API: POST /api/threads/B/messages
        API-->>T: принято
        API-->>T: части ответа по второму потоку
        T-->>U: ответ B встаёт по ходу
    else 404, беседы нет или она чужая
        API-->>T: 404
        T-->>U: «Беседы больше нет»
    end
```

Панель пишет вкладку в `localStorage` беседы A при `open`. Ответ беседы A всё это время идёт основным потоком в центр (AC-12.2). Сообщение уходит с местом поля беседы B, поэтому чип, пилюли и файлы поля B уходят в B, а не в A (AC-11.2). Если агент B ждёт решения, карточка стоит в стопке над полем вкладки: стопка читает решения стора ленты B (AC-12.3).

#### Flow 2: текст переходит «В основной чат»

**Starts when:** сотрудник нажимает «В основной чат» у выделения или у ответа во вкладке беседы рядом, for AC-11.3

```mermaid
---
title: "Flow 2 · Текст из беседы рядом уходит в беседу в центре"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_s2bes{0%,10.0%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_s2bes{0%,10.0%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_s2bes 10.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_s2bes 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_s2bes 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_s2bes 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_s2bes 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_s2bes 10.8s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_s2bes 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_s2bes 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_s2bes 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor U as Сотрудник
    box web
        participant T as Вкладка рядом
        participant A as FeedStore беседы A
    end
    participant API as api
    U->>T: «В основной чат» у выделения или ответа
    T->>A: тихая отправка текста
    A->>API: POST /api/threads/A/messages
    alt сервер принял
        API-->>A: принято
        A-->>T: отправлено
        T-->>U: «Отправлено» на 2 с
    else отказ
        API-->>A: ошибка
        A-->>T: отказ
        T-->>U: строка MC-14 под кнопкой
    end
```

Беседу в центре вкладка берёт из стора панели: вкладка стоит в панели той беседы, которая в центре. Если агент A работает, сообщение ждёт в лотке очереди беседы A, как любое сообщение. Отказ остаётся на кнопке и не возвращает текст в поле беседы A; стор ленты пишет его в лог один раз.

### Contract Definitions

Часть ничего не отдаёт другим частям: сервер не меняется. Она опирается на вкладки, стор панели и сохранённые вкладки части `web` ([design-web.md](./design-web.md#contract-definitions)) и меняет в них только вид `beside`. Ниже — то, на что опирается разработчик следующей вкладки или действия в ленте.

**Вид вкладки `beside`**

- Параметры: `threadId` — беседа рядом. Ключ вкладки — вид, поэтому на панели одна такая вкладка, и `open` с другой беседой заменяет её на месте.
- Таблетка: значок сообщения и название беседы из прочитанной беседы, до чтения — из строки списка бесед, без названия — MC-13.
- Тело: строка беседы с «Открыть» и лента с полем беседы рядом; состояния — FW-11 (State Transitions).
- Сохранённое значение — `{ kind: 'beside', threadId }` в ключе `aos_panel_tabs:<userId>:<беседа в центре>`.

**Контекст вкладки беседы рядом**

- Ставят тела вкладок `beside` и `agent` (`useBesideOpener`); в центре его нет.
- Несёт действие «открыть беседу во вкладке»: беседа в центре ничего не меняет, другая беседа встаёт во вкладку `beside` той же панели.
- Код, который переводит сотрудника в другую беседу или переводит фокус в поле ввода, читает этот контекст и без него ведёт себя как сейчас.
- Внутри контекста карточка прогона из ленты чужой беседы не показывает «Открыть», а пилюля упоминания документа открывает вкладку документа на панели беседы в центре (KD-5).

**Маршруты сервера, которые зовёт вкладка**

- `GET /api/threads/:threadId/history` — история беседы рядом; 404 — беседы нет или она чужая (KD-6).
- `POST /api/threads/:threadId/messages` — сообщение в беседу рядом и, из «В основной чат», в беседу в центре; отказ — `ApiRequestError`, который стор ленты пишет в лог.
- `GET /api/events?watch=thread:<threadId>` — второй поток; для чужой беседы поток открывается и не несёт ни одной части.

**Error handling**

- Ошибка чтения беседы рядом, кроме 404, показывает `TabError` с «Повторить» (MC-5); «Повторить» перечитывает стор ленты.
- Обрыв второго потока стор живых данных восстанавливает сам, как основной; после `ready` стор ленты перечитывает беседу рядом.

### State Transitions and Invariants

Тело вкладки беседы рядом проходит такие состояния.

```mermaid
---
title: "Тело вкладки беседы рядом"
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
    state "Загрузка" as loading
    state "Готово" as ready
    state "Больше нет" as gone
    state "Ошибка" as failed
    [*] --> loading
    loading --> ready: история прочитана
    loading --> gone: 404
    loading --> failed: другой сбой чтения
    failed --> loading: «Повторить»
    ready --> gone: событие deleted
    ready --> [*]: «Открыть» или закрытие вкладки
    gone --> [*]: «Закрыть вкладку»
```

**Invariants**

1. На панели одной беседы не больше одной вкладки `beside`.
2. Вкладка `beside` никогда не держит беседу, которая в центре: пункта «Открыть рядом» у беседы в центре нет, а ссылка на беседу в центре вкладку не меняет.
3. Часть текста ответа попадает только в стор той беседы, за которой следит поток, принёсший её.
4. Изменения и события внимания берутся не из второго потока: их даёт основной поток или, в скрытой вкладке без него, канал вкладок. От второго потока берутся только части текста и `ready`.
5. Второй поток открыт, только пока тело вкладки `beside` на экране, а вкладка браузера видима или скрыта не дольше пяти секунд.
6. Панель меняют только действия сотрудника: ответ беседы рядом не открывает панель и не выбирает её вкладку ([design-web.md](./design-web.md), Invariant 1).

## Тесты

Тестов мало, по правилам корневого `CLAUDE.md`. Интеграционные тесты пишутся после того, как фича собрана и проверена в браузере; тесты, которые ломает переименование, правятся в той же фазе сборки.

- **`lib/shell/panel-store.test.ts`.** Случаи вкладки `beside`: открытие другой беседы заменяет её на месте, остальные вкладки и порядок остаются, значение сохраняется и читается с `threadId` (AC-13.1, AC-07.1).
- **`features/shell/history/thread-history-item.test.tsx`.** Ожидаемый список пунктов меню начинается с «Open beside», а у строки беседы в центре его нет (AC-11.5, KD-10 UXRD).
- **`test/int/shell.workspace.int.test.tsx`, один новый сценарий после проверки в браузере.** В центре беседа A, «Open beside» у беседы B: во вкладке лента B; сообщение из поля вкладки уходит в `POST /api/threads/B/messages`; часть текста из потока B видна во вкладке и не видна в A, часть из потока A видна только в A (AC-11.1, AC-11.2, AC-12.1, AC-12.2). Тест ловит текст или сообщение не в той беседе. Случаи «Спросить в стороне» и «В основной чат» идут на вкладке беседы рядом (AC-13.2, AC-11.3).
- **`test/int/shell.list.int.test.tsx`.** Случай ветки от «Спросить в стороне» находит вкладку по названию ветки.
- **Сервер — без новых тестов.** INT-4 в `apps/api/test/agent-platform-chat.int.e2e-spec.ts` уже проверяет, что чужая беседа отвечает на чтение и отправку так же, как несуществующая, и что чужой поток не получает частей (NFR-03, AC-14.1).
- **Без тестов**: название на таблетке, строка беседы, фокус, узкое поле и полка на телефоне проверяются в браузере.

## Security Considerations

- **Authentication & Authorization**: новых входов нет. Вкладка читает историю, отправляет сообщения и открывает поток теми же маршрутами с правами вошедшего сотрудника. Чужая беседа отвечает 404, как несуществующая, и чужой поток не несёт частей, поэтому подставленный в `localStorage` идентификатор показывает только «Беседы больше нет» (AC-14.1).
- **Input Validation**: сохранённая вкладка разбирается схемой стора панели; значение, которое не проходит схему, читается скрытой панелью без обычных вкладок, с выбранной «Обзор» ([design-overview.md](./design-overview.md#contract-definitions)).
- **Sensitive Data Handling**: в `localStorage` лежит только идентификатор беседы рядом, без названия и текста. Второй поток пишет в лог те же поля, что основной, без текста частей.

## Risks and Mitigation

- **Второе соединение потока на видимую вкладку браузера** — по HTTP/1.1 браузер открывает не больше шести соединений к одному адресу. Три видимых окна, в каждом беседа рядом или вкладка сабагента, занимают все шесть, и запросы API встают в очередь; вероятность низкая. Вкладки, скрытые дольше пяти секунд, держат второй поток только пока отвечает его беседа или агент. Проверка в браузере: три вкладки в одном окне, в каждой открыта беседа рядом, — через пять секунд после переключения список бесед и отправка в видимой вкладке отвечают без задержки.
- **Фокус ниже 768 px** — «Открыть рядом» закрывает лист меню и шторку списка и сразу открывает полку панели, и две анимации фокуса могут спорить; вероятность средняя. Проверка в браузере на 360 px: после выбора пункта фокус на выбранной таблетке, а после «Спросить в стороне» — в поле беседы рядом.
- **Тестовая обвязка с одним потоком** — нынешние интеграционные тесты берут последний открытый поток и сломаются, когда откроется второй. Обвязка находит поток по адресу; правка в той же фазе сборки.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-06 | Initial version |
| 1.1 | 2026-12-06 | Чистка от устаревших описаний |
| 1.2 | 2026-12-13 | По chat-aui-model: беседы сабагента в ленте нет (Contract Definitions) |
| 1.3 | 2026-12-13 | По части `overview`: неразобранное значение панели читается панелью на «Обзоре» (Security Considerations) |
| 1.4 | 2026-12-24 | Второй поток закрыт в скрытой вкладке браузера (Snapshot, KD-3, Terms, C2, C3, инварианты 4 и 5, Risks) |
| 1.5 | 2026-12-26 | По коду: вторым потоком и контекстом чата панели пользуется и вкладка сабагента; скрытая вкладка браузера держит поток, пока ответ идёт (KD-3, KD-5, Terms, Flow, Contract Definitions, Risks) |
| 1.6 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели |
| 1.7 | 2026-12-29 | По коду: в ключе вкладок панели есть сотрудник |
