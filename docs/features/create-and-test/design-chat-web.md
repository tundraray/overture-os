# Создать и проверить агента — Design Document — chat-web

**Status:** На утверждении · **Date:** 2026-11-25 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-fork.md, Contract Definitions](./design-fork.md#contract-definitions), [design-trainer-dialog.md, Contract Definitions](./design-trainer-dialog.md#contract-definitions)

## Snapshot

**Overview.** Проверка агента живёт в чате. Строка «+» ставит в поле сообщения чип действия на место чипов записей, и сообщение с этим чипом уходит обычной отправкой с выбором `trainer`: тренера прогона запускает сам чат сабагентом этой беседы. Беседа проверки — обычная беседа чата: поле сообщения в ней открыто, а тренер сообщений не принимает. Карточки «Похожий агент» и «План» — открытые решения в стопке ожидания над полем, и принять их можно только их кнопками. Карточка проверки читается из сводки `training.run` в виде беседы: в чате она одна на весь прогон и стоит у вызова, запустившего тренера. Всё обновляется тем же перечитыванием, что лента. Ход и итог проверки и обучения показывает одна вкладка правой панели вместо «Задач»; её открывают только сотрудник кнопками «Ход и итог» или из меню панели. Окна старта и своих страниц у проверки и обучения нет. Отдельно сотрудник ответвляет любую свою беседу из меню «⋯» списка бесед, а ветку узнаёт по иконке в списке, разделителю в ленте и кнопке «Ветки» в шапке исходной беседы.

- **Не меняется**: путь обычного сообщения, лента и её живое обновление, окно удаления записи, окно включения (`ConfirmDialog`), карточка агента с «Обучить».
- **Главный риск**: сотрудник не заметит, что агент уже в его библиотеке ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: вопрос к UXRD о ссылках унаследованных карточек ([Open Questions](#open-questions)); сборку он не блокирует.

### Key Decisions

#### KD-1: Чип действия живёт в том же месте `composerSeed`, что чипы записей

Стор `composerSeed` ([shell-store.md](../../code-system/patterns/shell-store.md)) держит у каждой цели поля список чипов: либо любое число записей (`ChipRecord`), либо один чип действия «Создать и проверить агента». Ставит чип только `put`: действие вытесняет записи и наоборот, а «Создать агента в чате» убирает любой чип. `removeChip` и `move` работают для обоих видов одинаково. Второй стор или флажок в поле не нужен: одно место само держит правило «действие стоит одно».

#### KD-2: Сообщение с чипом действия уходит обычной отправкой с выбором `trainer`

Поле с чипом действия отправляет так же, как любое поле: `seatTools` отдаёт `[{ kind: 'trainer' }]`, и с ним текст и файлы идут в `POST /api/threads/:threadId/messages`; в пустом чате беседу перед этим создаёт `initialize()` списка бесед. Тренера запускает чат на сервере ([design-trainer-dialog.md, KD-6](./design-trainer-dialog.md#kd-6-прогон-начинает-чат-инструментом-start_trainer-тренер--его-сабагент-и-получает-только-описание-и-файлы)); отдельного запроса старта веб не делает. Режим плана к такому сообщению не применяется, и переключателя плана, пока стоит чип, нет. Без текста и файлов сообщение не уходит, как любое пустое (AC-12.2). Отказ приходит сбоем отправки: строка ошибки под полем, а текст, плитки и чип возвращаются в поле; текст берёт `describeLibraryError` в месте `test_run`. Отказанное первое сообщение нового чата удаляет пустую беседу и возвращает всё в поле нового чата.

#### KD-3: Поле беседы проверки — обычное поле чата; тренер сообщений не принимает

Сводка `run` приходит в виде беседы ([design-trainer-dialog.md, KD-9](./design-trainer-dialog.md#kd-9-карточки-прогона-читают-сводку-прогона-в-виде-беседы-а-предложение-и-план--решения)). Чат, запустивший прогон, остаётся обычным чатом: его поле не зависит от фазы прогона, а сообщения идут чату. Ответить тренеру можно только карточками стопки. На странице самого тренера, его запусков тестов и повторов вместо поля стоит строка `TrainingLine`; `TrainerFooter` — подвал только беседы обучения.

#### KD-4: «Похожий агент» и «План» — карточки стопки ожидания по виду решения

Это открытые решения беседы вида `trainer.offer` и `trainer.plan`, поэтому они стоят в стопке ожидания над полем ввода, а в ленте на месте вызова тренера остаётся строка вызова ([feed-widgets design-web.md, KD-5](../feed-widgets/design-web.md)). Компоненты `OfferCard` и `TrainerPlanCard` записаны в `FEED_WIDGETS` под этими видами; содержимое несёт само решение ([design-trainer-dialog.md, Contract Definitions](./design-trainer-dialog.md#contract-definitions)). Ответ идёт только кнопками карточки через стор ленты — `POST /api/decisions/:decisionId`; обычное сообщение уходит чату, и карточка ждёт дальше.

- «Взять этого агента» одобряет предложение, «Создать нового» отклоняет его.
- «Создать и проверить» одобряет план; «Изменить план» открывает поле комментария и отклоняет план с ним или без него.
- Отказ отправки — строка ошибки на карточке.

#### KD-5: Карточка проверки — компактная карточка `TestRunCompact`; в чате она одна на весь прогон

В ленте чата, запустившего прогон, карточка одна и стоит сразу после вызова, который запустил тренера. `to-feed.ts` узнаёт такой вид по `training.testRun` без `training.isRoot`, а вызов — по тому, что среди запущенных им агентов (`launchedIdsOf`) есть `training.trainingId`. Карточка держит все раунды прогона, а под названием у неё одна строка: пока тренер работает — «Сейчас: {задача}» (`run.step`), после оценённого раунда — итог последнего оценённого. Все раунды видны во вкладке хода, которую открывает «Открыть». Раунд по просьбе обновляет эту же карточку. Название, строка и статус без оценок — UXRD CT-06 и MC-14.

На странице самого тренера первая карточка стоит после вызова `create_agent` и держит раунды, у которых `requested` — `false`. Каждая следующая стоит после вызова `startCallId` своего раунда по просьбе и держит только его. Там «Сейчас: {задача}» показывает последняя карточка, а прежние — свой итог.

Обе расстановки делает `testRunCardsOf`, и сервер ради них не меняется. Карточка обновляется на месте, потому что лента перечитывает вид по событию живого канала; хранить состояние карточки в вебе не нужно. «Открыть» открывает вкладку хода (KD-6). Карточка — вариант [компактной карточки](../../../apps/storybook/src/cards/compact-card.stories.tsx).

Карточки в ленте чата нет в четырёх случаях:

- у прогона ещё нет раунда: агент не создан;
- вызов старта не попал в загруженную часть истории: пока его не подгрузили, ход открывает «Ход и итог» в шапке;
- прогон в этом чате не последний: сервер отдаёт сводку только последнего;
- это ветка: тренер остался в исходной беседе.

#### KD-6: Одна вкладка хода и итога для проверки и обучения

Стор панели `PanelStore` держит вкладку вида `run` («Проверка» или «Обучение»). Она есть у беседы обучения, у страницы тренера прогона и у чата, запустившего прогон (`selectRun`); вкладки «Задачи» у такой беседы нет: задачи пула стоят в итоге вкладки (self-learning UXRD, TR-01). Компонент вкладки один ([self-learning UXRD, TR-02](../self-learning/uxrd.md)): строка «когда и с чего», итог, состояния загрузки и ошибки общие, средний блок свой.

- Данные — по правилу [read-on-open.md](../../code-system/patterns/read-on-open.md): `useResource` с `GET /api/test-runs/:testRunId` у проверки или `GET /api/library/:id/training/:trainingId` у обучения. Пока прогон идёт, `useReloadOnThreadChange` перечитывает вид по событиям этой беседы — тем же способом, что список задач; таймера опроса нет.
- Блоки вкладки — `PoolProgress`, `VersionChanges`, баллы ответа, блок попытки обучения, подпись записи и `DefinitionView`, `ConfirmDialog`, `DeleteRecordDialog`; тесты по раундам — свой блок вкладки хода.
- Панель сама не открывается (UXRD KD-4). Открывают вкладку «Ход и итог» в шапке, «Открыть» на карточке и меню панели; фокус остаётся на кнопке.
- В шапке кнопка «Ход и итог» стоит на месте кнопки панели: у чата с прогоном — после первого раунда, у беседы обучения — когда у неё есть агент. У проверки слева от неё «Открыть агента», пока агент создан.

#### KD-7: Своих страниц у прогона и обучения нет; ссылки на итог ведут в беседу с открытой вкладкой

Своих адресов и страниц у прогона и обучения нет: адрес под `library/[[...path]]` без известного вида открывает список библиотеки ([shell-route.md](../../code-system/patterns/shell-route.md)). Ссылка «Открыть результат» карточки агента (`TrainingBlock`) открывает беседу обучения и вкладку хода: сначала `panel.open` с вкладкой `run`, затем переход на `threadPath`. Ссылка на идущее обучение есть только у начавшего (`startedByMe`): вид обучения другому отвечает 404 ([design-trainer-dialog.md, FR-15](./design-trainer-dialog.md#fr-15-итог-обучения-только-у-начавшего)).

#### KD-8: «Ответвить чат» — пункт меню строки списка; признаки ветки едут в метаданных assistant-ui

Список бесед строит assistant-ui из `RemoteThreadMetadata`, которые отдаёт `toRemoteMetadata` в `thread-list-adapter.ts`. Его поле `custom` несёт `forkable` и признак ветки (`forkedFrom` задан), поэтому строке не нужен отдельный запрос. Пункт «Ответвить чат» есть, когда `forkable` — `true`. Нажатие зовёт `POST /api/threads/:threadId/fork` и при успехе открывает ветку переходом на `threadPath`: строка ветки встаёт в список при открытии. Отказ — уведомление `toast.error` с причиной (UXRD MC-18), как отказы в `agent-header.tsx`.

#### KD-9: Разделитель ветки — запись события `forked`; унаследованная часть показывается без ссылок

`EventLine` рисует событие `forked` разделителем ленты ([feed-divider.stories.tsx](../../../apps/storybook/src/conversation/feed-divider.stories.tsx)): название и ссылка — из `ConversationView.thread.forkedFrom`, время — `createdAt` сводки ветки. Запись с номером не больше `forkedFrom.throughSeq` лента помечает унаследованной. У унаследованных записей нет перехода во вложенные беседы и ссылок на документы: вызов запуска стоит обычной строкой вызова без блока сабагентов, а карточка документа — в состоянии «В ветке» без «Открыть» ([artifact-card.stories.tsx](../../../apps/storybook/src/documents/artifact-card.stories.tsx)). Так требует контракт части `fork`: беседы вложенных агентов и документы остаются у исходной беседы ([design-fork.md, Contract Definitions](./design-fork.md#contract-definitions)).

#### KD-10: Кнопка «Ветки · N» берёт число из сводки беседы, а список — при открытии меню

Кнопка в шапке исходной беседы видна, пока `thread.forkCount` больше нуля: число нужно до открытия меню, а читать весь список при каждом открытии беседы ради редкой кнопки незачем. Список `GET /api/threads/:threadId/forks` читается, когда сотрудник открывает меню, и перечитывается при каждом открытии ([read-on-open.md](../../code-system/patterns/read-on-open.md)).

#### KD-11: Задачи проверки и обучения переводит веб

Пулы прогона и обучения хранят названия задач по-английски, и по этому тексту сервер узнаёт раунд по просьбе и задачи попытки, поэтому хранимый текст не переводится. Тексты задач лежат в `@overture-os/contracts`, откуда их берут и `pool.ts`, и веб, — так же, как имена встроенных записей (`seededBuiltinKey`, `builtin-name.ts`). Веб везде показывает вместо такого текста строку каталога на языке страницы: в карточке проверки и обучения, на вкладке хода, в карточке плана, на вкладке «Обзор» и на странице тренера (названия задач проверки — UXRD MC-5). Как сохранены, показываются только названия задач, которые агент написал сам.

## Terms

Термины прогона — в [design-trainer-dialog.md, Terms](./design-trainer-dialog.md#terms), ответвления — в [design-fork.md, Terms](./design-fork.md#terms).

- **чип действия** — чип «Создать и проверить агента» в поле сообщения; стоит на месте чипов записей.
- **подвал ленты** — место под лентой, где стоит поле сообщения или строка вместо него.
- **вкладка хода** — первая вкладка правой панели беседы проверки или обучения: «Проверка» или «Обучение».

## Part

Часть покрывает FR-09 и FR-10. Её экраны показывают и критерии частей `trainer-dialog` и `fork`, которые сотрудник видит; поведение этих критериев держит сервер.

- **Prerequisite ADRs**: нет решений, которым веб следует сверх [code system](../../code-system/README.md).

**Out of scope**

- Карточки обучения в ленте беседы обучения (self-learning UXRD, TR-01): их строит [trainer-continue design-web.md, KD-5](../trainer-continue/design-web.md#kd-5-каждое-обучение-беседы--своя-карточка-trainingcard-в-feed_widgets-места-и-итоги-карточек-лента-берёт-из-истории-а-статус-последней--из-trainingview).
- Ответвление от выбранного сообщения, сводки вместо истории, синхронизация веток — PRD, Won't Have.
- Текст для модели и всё, что делает сервер: фаза, отказы, копия истории.

**Constraints**

- Веб зависит только от `contracts` и `common`; запросы — только через `apiRequest` и функции модулей областей ([web-api-client.md](../../code-system/patterns/web-api-client.md)). Новые функции — в `libraryApi` и `threadsApiClient`.
- Весь текст — в каталогах `en` и `ru` с одинаковыми ключами ([interface-text.md](../../code-system/patterns/interface-text.md)); стор и лента отдают ключи, текст собирает компонент.
- Без таймеров опроса: всё живое приходит перечитыванием по `GET /api/events`.
- Работа от 360 px и WCAG 2.1 AA — как в UXRD (Accessibility, Responsive Behavior); здесь только то, что отличается от построенного.

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Искали в `features/chat`, `features/agents`, `features/library`, `features/shell`, `features/training`, `lib/shell`: чипа действия, разделителя ленты и действия ответвления в построенном чате не было; остальное расширяет построенное.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `composerSeed` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | чипы записей или один чип действия (KD-1) |
| `ComposerActions` | — | extended | строка ставит чип действия |
| `SeededComposer` и поле | — | extended | чип действия, подсказка, строка под полем с потолком |
| Отправка сообщения (`seatTools`) | — | extended | при чипе действия — выбор `trainer` (KD-2) |
| `TrainingLine` | — | reused | строка вместо поля на странице тренера прогона (KD-3) |
| `to-feed.ts` | — | extended | карточки проверки, разделитель, унаследованная часть |
| Сообщение пользователя | — | extended | чип действия без «✕» над сообщением с выбором `trainer` |
| `OfferCard`, `TrainerPlanCard` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | карточки стопки ожидания (KD-4) |
| `TestRunCompact` | — | new | карточка проверки на `CompactCard` (KD-5) |
| `EventLine` | — | extended | событие `forked` — разделитель (KD-9) |
| Разделитель ветки | — | new | по [feed-divider.stories.tsx](../../../apps/storybook/src/conversation/feed-divider.stories.tsx) |
| Карточка документа | — | extended | «В ветке» у унаследованной (KD-9) |
| `PanelStore` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | вкладка хода — вид `run` (KD-6) |
| Вкладка хода | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | блоки `PoolProgress`, `VersionChanges`, баллы ответа и блок попытки — [trainer-optimizer design-training-web.md](../trainer-optimizer/design-training-web.md) |
| Тесты по раундам | — | new | раунды списком по каждому тесту |
| Перевод задач проверки и обучения | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | приём `builtin-name.ts`: тексты задач в `contracts`, перевод в каталогах (KD-11) |
| `ChatHeader` | — | extended | «Ход и итог», «Открыть агента», «Ветки · N» |
| `ThreadHistoryItem`, `toRemoteMetadata` | — | extended | «Ответвить чат», иконка ветки (KD-8) |
| `threadsApiClient`, `libraryApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Contract Definitions |
| `sendRefusalText` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | новые отказы |
| `TrainingBlock` | — | extended | ссылки ведут в беседу с вкладкой (KD-7) |

## Acceptance Criteria

### FR-09: команда и ответвление в чате

- From the PRD: AC-09.1, AC-09.2, AC-09.3.
- На экране этой части видны и критерии других частей: команда в чате — AC-12.1, AC-12.2, AC-12.3, AC-01.4; ответвление — AC-11.3, AC-11.5, AC-11.8.
- Сообщение с чипом действия уходит с выбором `trainer`, а при отказе текст, плитки файлов и чип возвращаются в поле (DC-1).

### FR-10: панель прогона и обучения

- From the PRD: AC-10.1, AC-10.2, AC-10.3, AC-10.4.
- На экране видны и критерии частей `trainer-dialog` и `test-run`: разговор до создания — AC-13.1, AC-13.7; открытое поле беседы во время прогона — AC-01.3, AC-14.1, AC-14.2, AC-14.3; решение — AC-08.1, AC-08.2.
- Панель беседы проверки и обучения не открывается сама ни на какой ширине (DC-2).
- У каждой исправленной версии своя кнопка «Сделать активной», и запрос включения несёт номер этой версии (DC-3).

## Design

### Как часть встраивается в работу системы

Пример на весь документ — из [design-trainer-dialog.md](./design-trainer-dialog.md#как-часть-встраивается-в-работу-системы). Аня в беседе «Разбор Jira» выбирает в «+» «Создать и проверить агента», пишет «сделай такого агента» и отправляет. Чат запускает тренера, в ленте встаёт блок сабагентов, а над полем ввода — карточка «Похожий агент». Аня нажимает «Создать нового», а на карточке вопроса отвечает, что тикет не нужен. На карточке плана над полем она нажимает «Создать и проверить»; поле ввода всё это время открыто. Когда агент создан, под вызовом, запустившим тренера, встаёт карточка проверки. После первого раунда в шапке появляется «Ход и итог»: Аня открывает вкладку, видит два раунда и включает «Исправление 1».

C1 и C2 не рисуются: люди, приложения и API те же; часть описывает веб.

#### C3 · web — сообщение с чипом действия

```mermaid
---
title: "C3 · web — сообщение с чипом действия"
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
    @keyframes lit_cws{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник выбирает команду<br/>и отправляет поле"])
    subgraph web["web"]
        menu["1 · ComposerActions<br/>строка «+»"]
        seed["2 · composerSeed<br/>чип действия"]
        field["3 · SeededComposer<br/>поле с чипом"]
        send["4 · seatTools<br/>выбор trainer"]
        store["5 · FeedStore<br/>отправка сообщения"]
    end
    api(["apps/api"])
    entry --> menu
    menu e1@-->|"чип действия"| seed
    seed e2@-->|"чип в поле"| field
    field e3@-->|"текст и файлы"| send
    send e4@-->|"сообщение с выбором"| store
    store e5@-->|"POST messages"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cws 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cws 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cws 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cws 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cws 6s linear 4.8s infinite
    class entry entry
    class menu,seed,field,send changed
    class store,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
```

В пустом чате путь тот же, только беседу перед отправкой создаёт `initialize()`, и чип переезжает к ней. Строка под полем называет потолок прогона (`currentUser.trainingCapUsd`). Предел описания тренера веб не проверяет: его держит аргумент `start_trainer` на сервере.

#### C3 · web — беседа проверки

```mermaid
---
title: "C3 · web — беседа проверки"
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
    @keyframes litr_cwf{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ событие беседы<br/>или открытие беседы"])
    subgraph web["web"]
        store["1 · FeedStore<br/>вид беседы"]
        tofeed["2 · to-feed<br/>части ленты"]
        thread["3 · лента<br/>карточка проверки и стопка"]
    end
    api(["apps/api"])
    entry --> store
    store e1@-->|"GET history"| api
    api e2@-->|"ConversationView с run"| store
    store e3@-->|"записи и run"| tofeed
    tofeed e4@-->|"карточки, разделитель"| thread
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwf 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwf 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwf 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwf 4.8s linear 3.6s infinite
    class entry entry
    class tofeed,thread changed
    class store,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

`FeedStore` перечитывает вид по событиям канала и отправляет сообщения. Часть решает, как `to-feed.ts` превращает записи и `run` в части ленты и что рисует лента:

| Запись или поле | Часть ленты |
|---|---|
| открытое решение `trainer.offer` или `trainer.plan` | карточка в стопке ожидания над полем; в ленте — строка вызова |
| в чате: вызов, запустивший тренера | одна карточка проверки на весь прогон после него (KD-5) |
| на странице тренера: вызовы `startCallId` раундов | карточки проверки после них |
| событие `forked` | разделитель ветки |
| записи с номером не больше `forkedFrom.throughSeq` | те же части, помеченные унаследованными |
| сообщение с выбором `trainer` | чип действия без «✕» над сообщением; файлы — плитками этого сообщения |

#### C3 · web — вкладка хода

```mermaid
---
title: "C3 · web — вкладка хода"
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
    @keyframes lit_cwt{0%,15%{stroke:#991b1b;stroke-width:6px}16.66%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cwt{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.66%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Ход и итог»<br/>в шапке или на карточке"])
    subgraph web["web"]
        ws["1 · PanelStore<br/>вкладка хода"]
        panel["2 · WorkspacePanel<br/>панель или шторка"]
        tab["3 · вкладка хода<br/>итог и средний блок"]
        client["4 · libraryApi<br/>вид прогона"]
    end
    api(["apps/api"])
    entry --> ws
    ws e1@-->|"open, tab"| panel
    panel e2@-->|"первая вкладка"| tab
    tab e3@-->|"чтение вида"| client
    client e4@-->|"GET test-runs или training"| api
    api e5@-->|"TestRunView или TrainingView"| client
    client e6@-->|"вид"| tab
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwt 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwt 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwt 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwt 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwt 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwt 7.2s linear 6s infinite
    class entry entry
    class ws,panel,client changed
    class tab new
    class api unchanged
    class e1 w1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

Вкладка хода стоит в правой панели от 1024 px и в шторке уже 1024 px: `WorkspacePanel` рисуется в обоих местах. Состав вкладки — UXRD CT-04 и self-learning UXRD TR-02:

| Блок | Проверка | Обучение |
|---|---|---|
| Строка «когда и с чего» | `startedAt`, «по подтверждённому плану» | `startedAt`, «с версии {b}», «Открыть глубокого агента» |
| Итог | статус и расход, «прошло N из M» по `rounds`, строка о библиотеке, `fixSkipped`, кнопки, `PoolProgress` | статус и расход, строки итога раунда и «Сделать активной попытку {k}» по сводке раунда, строка о продолжении, `PoolProgress` ([trainer-optimizer design-training-web.md](../trainer-optimizer/design-training-web.md), KD-1) |
| Средний блок | тесты по раундам — у слота теста баллы ответа «Один ответ»: метка из `verdict`, качество и баллы из `assessment`; «Что меняет исправление {n}» — `VersionChanges` на раунд с текстами прошлого раунда как «было», без строки «Почему»; агент — подпись записи и `DefinitionView` | «Попытки» — блок попытки на каждую попытку (trainer-optimizer training-web, KD-2) |

Кнопки итога проверки. У каждого раунда с `canActivate` своя строка «Исправление {n}» с кнопкой «Сделать активной»; у раунда, чья `version` равна `activeVersion` после включения, на месте кнопки — «Активна с {activatedAt}». Кнопка открывает `ConfirmDialog` с текстами MC-11 и зовёт включение с номером этой версии. «Удалить агента» есть при `canDelete` и строке агента в `libraryIndex`; она открывает построенный `DeleteRecordDialog`, а после удаления вкладка перечитывает вид, и фокус встаёт на вкладку «Проверка».

### Runtime Flows

#### Flow 1: сообщение с чипом действия

**Starts when:** сотрудник отправляет поле с чипом действия, for AC-09.2, AC-12.1, AC-12.2, AC-01.4, DC-1

```mermaid
---
title: "Flow 1 · сообщение с чипом действия"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cwf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cwf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cwf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cwf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cwf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cwf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cwf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cwf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cwf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_cwf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_cwf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box web
    participant Ui as поле с чипом
    participant Feed as стор ленты
    end
    participant Api as apps/api
    Emp->>Ui: Enter или кнопка отправки
    Ui->>Feed: текст, файлы, выбор trainer
    Feed->>Api: POST messages
    alt отказ
    Api-->>Feed: 403 или 409 с кодом
    Feed-->>Ui: сбой отправки
    Ui-->>Emp: строка ошибки, чип, текст и плитки в поле
    else принято
    Api-->>Feed: сообщение принято
    Feed->>Api: GET history по событиям
    Feed-->>Ui: сообщение с чипом и блок тренера
    end
```

Чип и плитки уходят из поля при нажатии и возвращаются, если отправка отказана. Без текста и файлов поле не отправляется ни в пустом чате, ни в чате с сообщениями (AC-12.2). В пустом чате беседу перед отправкой создаёт `initialize()`; отказанное первое сообщение удаляет пустую беседу, а отказ, текст, файлы и чип встают в поле нового чата. `TEST_RUN_RUNNING` называет идущую проверку ссылкой на её беседу по `threadId` и `threadTitle`, `TRAINING_FORBIDDEN` говорит, что нет права.

#### Flow 2: «Взять этого агента»

**Starts when:** сотрудник нажимает «Взять этого агента» на карточке в стопке, for AC-13.1

```mermaid
---
title: "Flow 2 · «Взять этого агента»"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cwf2{0%,11.2%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cwf2{0%,11.2%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cwf2 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cwf2 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cwf2 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cwf2 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cwf2 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_cwf2 9.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cwf2 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cwf2 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box web
    participant Ui as карточка «Похожий агент»
    participant Feed as стор ленты
    end
    participant Api as apps/api
    Emp->>Ui: «Взять этого агента»
    Ui->>Feed: decide, approve
    Feed->>Api: POST decisions
    alt отказ
    Api-->>Feed: ошибка
    Feed-->>Ui: строка ошибки, кнопки доступны
    else принят
    Api-->>Feed: 200
    Feed->>Api: GET history
    Feed-->>Ui: карточка уходит из стопки
    end
```

Дальше всё делает сервер: прогон кончается, и чат в той же беседе запускает взятого агента по исходной просьбе ([design-trainer-dialog.md, KD-5](./design-trainer-dialog.md#kd-5-взятого-агента-запускает-чат-в-той-же-беседе)).

#### Flow 3: «Ответвить чат»

**Starts when:** сотрудник выбирает «Ответвить чат» в меню строки списка, for AC-09.3, AC-11.3, AC-11.8

```mermaid
---
title: "Flow 3 · «Ответвить чат»"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cwf3{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cwf3{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cwf3 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cwf3 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cwf3 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cwf3 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cwf3 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cwf3 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cwf3 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cwf3 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_cwf3 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box web
    participant Ui as строка списка
    participant Client as threadsApiClient
    end
    participant Api as apps/api
    Emp->>Ui: «Ответвить чат»
    Ui->>Client: ответвить беседу
    Client->>Api: POST threads fork
    alt отказ
    Api-->>Client: 409 FORK_REFUSED с причиной
    Client-->>Ui: ApiRequestError
    Ui-->>Emp: уведомление MC-18 с причиной
    else создана
    Api-->>Client: 201 ThreadSummary ветки
    Client-->>Ui: сводка ветки
    Note over Ui,Client: переход на ветку
    Ui-->>Emp: ветка открыта, объявление MC-18
    end
```

Ветка открывается так же, как любая беседа по адресу: фокус — как при открытии беседы. В ветке над полем стоит разделитель, пока нет новых сообщений: событие `forked` — последняя запись копии.

### Contract Definitions

**Вызовы бэкенда.** Веб берёт маршруты и формы как есть из частей `fork` и `trainer-dialog`; ниже — что каждая функция веба зовёт и как показывает отказ. Отказ, который веб не узнаёт по коду, показывает текст «Не удалось …: {причина}» своего места.

- **Отправка с чипом действия** → `POST /api/threads/:threadId/messages` с выбором `{ kind: 'trainer' }` и файлами поля. Отказы — строка ошибки под полем (UXRD MC-3): `TEST_RUN_RUNNING` — со ссылкой на идущую проверку, `TRAINING_FORBIDDEN` — «нет права», остальное — «Не удалось запустить: {причина}».
- **`libraryApi` — вид прогона** → `GET /api/test-runs/:testRunId`; `TestRunView`: у слота теста — `verdict` и `assessment`, у раунда — `hypothesis` и тексты версии `texts`. 404 — состояние «Не найдено» вкладки, как у построенных страниц (`isHiddenFromViewer`); остальное — ошибка MC-13 с «Повторить». На 404 `TRAINING_NOT_FOUND` веб, кроме того, перечитывает историю открытой беседы: если она отвечает 404 `THREAD_NOT_FOUND`, всю ленту сменяет «Беседа не найдена» (chat-shell TH-06).
- **`libraryApi` — включить версию прогона** → `POST /api/test-runs/:testRunId/activate` с `{ version }`. Отказы `TRAINING_NOT_ACTIVATABLE`, `TRAINING_BASE_CHANGED`, `TRAINING_FORBIDDEN` и `TRAINING_SKILL_UNAVAILABLE` с именем скилла и причиной — ошибка в окне включения (MC-11).
- **`libraryApi` — вид обучения и включение** — `training` и `activateTraining`; 404 — «Не найдено».
- **`threadsApiClient` — ответвить** → `POST /api/threads/:threadId/fork`; ответ `ThreadSummary`. `FORK_REFUSED` — уведомление MC-18 с причиной; `THREAD_NOT_FOUND` и `START_REFUSED` — «Не удалось ответвить чат. Попробуйте ещё раз.».
- **`threadsApiClient` — ветки беседы** → `GET /api/threads/:threadId/forks`; `{ threads }`. Ошибка — строка в меню и пункт «Повторить» по образцу MC-13.
- **Отправка в беседу проверки** — обычная отправка в чат (`feed.send`): сообщение получает чат, а не тренер.
- **Ответ на карточку предложения или плана** — `decide` стора ленты → `POST /api/decisions/:decisionId`.

**Что веб читает из сводок.** `ThreadSummary.forkable` и `forkedFrom` — у строк списка через `custom` метаданных (KD-8) и у открытой беседы через `ConversationView.thread`. `ConversationView.training.run` — у карточки проверки и кнопок шапки, `training.trainingId`, `testRun` и `isRoot` вместе с агентами вызова — у места карточки в ленте, `thread.forkCount` — у кнопки «Ветки», `TestRunView.fixExplanation` — у строки «Тренер не нашёл, что исправить» во вкладке.

**Стор `composerSeed`** (общий для поля и «+»): цель — id беседы или `NEW_THREAD_TARGET`; значение у цели — чипы записей или один чип действия. `put` с действием вытесняет записи, `put` без чипа убирает все; Backspace в пустом поле и «✕» зовут `removeChip`.

**Вкладка хода** — компонент панели; вход — беседа (`trainingId`, `agentId`, признак проверки из `ConversationView.training`). Наружу событий нет: включение и удаление перечитывают свой вид сами.

**Тексты.** Ключи по местам, в обоих каталогах: `chat.composer` — чип действия, подсказки, строка под полем (MC-1, MC-2); `errors.library.testRun` — отказы (MC-3); `chat.testRun` — карточки «Похожий агент», «План» и проверки (MC-4, MC-14 – MC-16); названия задач проверки (MC-5); `chat.training.tasks` — названия задач обучения; `library.testRun` — вкладка «Проверка» (MC-6 – MC-11, MC-13); `shell` — «Ответвить чат», отказы, ветки, «, ветка» (MC-18, MC-20), «Ход и итог»; `agents` — разделитель и «Документ остался в исходной беседе» (MC-19).

### Data Model

Хранимых данных веб не заводит. Стор `composerSeed` и вкладка панели живут в памяти вкладки браузера; вкладки панели стор сохраняет у беседы в `localStorage` ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-3).

### State Transitions and Invariants

Поле беседы проверки не имеет своих состояний: это обычное поле чата в любой фазе прогона.

**Invariants**

1. Чип действия стоит в поле один: чипов записей рядом с ним нет.
2. Сообщение с чипом действия несёт один выбор `trainer`: ни записей, ни режима плана в нём нет.
3. Предложение и план принимаются только кнопками карточки решения. В ленте чата стоит не больше одной карточки проверки — после вызова, запустившего тренера; на странице тренера карточка стоит только после `startCallId` раунда.
4. Панель с вкладкой хода открывает только сотрудник.
5. У унаследованной записи нет перехода во вложенную беседу и ссылки на документ.

## Test Strategy

Тесты расширяют существующие файлы: чип — `lib/shell/composer-seed.test.ts`, лента — `features/chat/feed/to-feed.test.ts`, отказы — `features/library/library-errors.test.ts`, ветки и сценарии чата — MSW-тесты `test/int` с фикстурами `test/fixtures.ts`.

- **UC-1: команда в пустом чате** — covers AC-09.1, AC-12.2, AC-12.3, AC-01.4, DC-1
  - Given: сотрудник с правом и без права обучать своих агентов, пустой чат.
  - When: открывает «+»; выбирает команду; отправляет пустое поле, затем описание; затем получает 409 `TEST_RUN_RUNNING`.
  - Then: без права строки нет; с правом чип в поле, пустое поле не отправляется; сообщение ушло с выбором `trainer`; при отказе пустой беседы не остаётся, а описание и чип стоят в поле нового чата со ссылкой на идущую проверку.
- **UC-2: команда в чате с сообщениями** — covers AC-09.2, AC-12.1, AC-12.2
  - Given: беседа с сообщениями.
  - When: сотрудник ставит чип, отправляет пустое поле, затем текст.
  - Then: пустое поле не отправляется; сообщение с выбором `trainer` ушло в эту же беседу, новой беседы нет, а над сообщением стоит чип действия.
- **UC-3: карточки до создания** — covers AC-13.1, AC-13.7
  - Given: вид беседы проверки с открытым решением `trainer.offer`; затем — с открытым решением `trainer.plan`.
  - When: «Взять этого агента»; в другом виде — «Создать и проверить».
  - Then: карточки стоят над полем ввода; каждая кнопка отправила решение в `POST /api/decisions/:decisionId`, а не сообщение.
- **UC-4: открытое поле и раунд по просьбе** — covers AC-01.3, AC-10.4, AC-14.1
  - Given: вид чата с прогоном и вид страницы тренера, фазы `working` и `result`; затем оба вида с третьим раундом `requested`.
  - When: каждая фаза приходит перечитыванием; в чате сотрудник отправляет сообщение.
  - Then: поле чата открыто в обеих фазах и сообщение уходит чату; в чате одна карточка у вызова старта с одной строкой — пока идёт работа «Сейчас: {задача}», после оценки итог последнего оценённого раунда, — и третий раунд новой карточки не даёт; на странице тренера первая карточка стоит после `create_agent`, а третий раунд — новая карточка после своего `startCallId`, прежняя хранит свой итог.
- **UC-5: вкладка с раундами и включение по версии** — covers AC-10.1, AC-10.2, AC-10.4, AC-08.1, AC-08.2, DC-2, DC-3
  - Given: прогон с одним раундом; прогон с тремя раундами; прогон с удалённым агентом.
  - When: беседа открыта; сотрудник нажимает «Ход и итог» в шапке; включает «Исправление 2».
  - Then: до нажатия панели нет; у одного раунда «Сделать активной» нет, а «Удалить агента» есть; у трёх — строки трёх раундов у каждого теста, блоки «Что меняет исправление 1» и «Что меняет исправление 2» и две кнопки включения; запрос включения несёт `version` 3, на месте кнопки «Активна с …»; у удалённого агента — «Агент удалён.» без ссылок «Запуск».
- **UC-6: ответвление из списка** — covers AC-09.3, AC-11.3, AC-11.5, AC-11.8
  - Given: беседа «Разбор Jira»; затем та же беседа, на которую сервер отвечает `FORK_REFUSED` с `answering`.
  - When: «Ответвить чат» в меню строки.
  - Then: открыта ветка с тем же названием «Разбор Jira», в списке у неё иконка ветки, в ленте разделитель со ссылкой; при `forkedFrom.title` `null` разделитель говорит, что исходная удалена, и ссылки нет; исходная беседа показывает «Ветки · 1», а её меню — ветку со временем ответвления; при отказе — уведомление с причиной, адрес прежний.
- **UC-7: вкладка «Обучение»** — covers AC-10.3
  - Given: законченное обучение с предложенной версией; беседа обучения открыта.
  - When: сотрудник нажимает «Ход и итог» в шапке и включает версию.
  - Then: панель открыта на вкладке «Обучение» без «Схемы» и «Задач»; видны итог раунда, расход и попытки с изменениями и баллами задач; включение вызвано.
- **UC-8: пункта нет у беседы обучения** — covers AC-11.3
  - Given: строка беседы обучения с `forkable` `false`.
  - When: сотрудник открывает их меню.
  - Then: «Ответвить чат» нет.

**Проверка в настоящем браузере** — после сборки, `next build && next start` против настоящего API; оркестратор проходит сценарии через Claude-in-Chrome:

| Сценарий | Что проверить |
|---|---|
| Enter и кнопка при чипе действия в пустом чате и в беседе | В Network один `POST …/messages` с выбором `trainer`; в пустом чате перед ним один `POST /api/threads`; в беседе с сообщениями новой беседы нет |
| Отказ сообщения с чипом | Строка ошибки под полем, чип, текст и плитки на месте, фокус в поле |
| Ветка из списка | Строка ветки встаёт наверх «Сегодня» с иконкой; разделитель над полем; ссылка разделителя открывает исходную беседу |
| Карточки вживую | Без перезагрузки: карточка плана уходит из стопки после ответа, под вызовом старта встаёт одна карточка проверки с задачей по-русски и после раунда по просьбе остаётся одна, «Ход и итог» появляется после первого раунда, поле открыто всё время |
| Вкладка «Проверка» | Не открывается сама на 1280 и 360 px; «Ход и итог» открывает панель или шторку, фокус остаётся на кнопке; вкладка обновляется во время раундов |
| «Открыть результат» на карточке агента | Беседа обучения открыта с вкладкой «Обучение»; адрес `/library/…/training/…` открывает список библиотеки |
| 360 px | Чип в одну строку, строка под полем не больше двух строк, кнопки карточек столбцом, разделитель в две строки без линий |

## Security Considerations

- **Authentication & Authorization**: права решает API. Веб прячет строку «+» без `trainOwn` и пункт «Ответвить чат» при `forkable` `false`, но это не защита: сообщение с выбором `trainer` без права отвечает 403, ответвление — 409.
- **Чужие данные**: вкладку видит только начавший; 404 вида показывается «Не найдено», без подробностей.
- **Ввод**: текст плана, причин и объяснений тренера рисуется как текст, без разметки.
- **Логи**: отказы пишутся через `logger` и `describeApiError` — метод, путь, код и причина, без описания и текстов.

## Risks and Mitigation

- **Поле `custom` метаданных не доходит до строки списка** — низкий. Тип `RemoteThreadMetadata` в установленной `@assistant-ui/core` его объявляет; если состояние строки его не отдаёт, строка берёт признаки из сводки, прочитанной при открытии беседы, — это проверка первой фазы веток.
- **Частые перечитывания вида беседы во время раундов** — низкий. Путь построен и уже работает для ленты; новых запросов на событие нет, кроме вида прогона при открытой вкладке.
- **Сотрудник не заметит, что агент уже в библиотеке** — UXRD, главный UX-риск: строка о библиотеке во вкладке хода.

## Open Questions

1. **Ссылки унаследованных строк запуска** — к ux-designer. UXRD FK-03 говорит, что ссылки строк запуска и карточек решения в унаследованной части ведут туда же, куда в исходной беседе; контракт части `fork` велит показывать вложенные беседы без перехода, и дизайн следует контракту (KD-9). Просьба: привести FK-03 к контракту — без перехода остаются вложенные беседы и документы, итог вызовов виден.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-25 | Первая версия; заменяет часть `test-web` |
| 1.1 | 2026-12-04 | Подвал корня проверки — общий подвал беседы тренера по `training.closedReason`; карточку обучения строит trainer-continue |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-06 | Старт проверки несёт файлы поля (KD-2, DC-1, Flow 1, `libraryApi`) |
| 1.4 | 2026-12-14 | Вкладка хода по trainer-optimizer training-web: баллы ответа у тестов, исправление без «Почему», итог раунда и попытки у обучения, отказ `TRAINING_SKILL_UNAVAILABLE` (KD-6, состав вкладки, Contract Definitions, UC-7) |
| 1.5 | 2026-12-23 | По коду: предложение и план — карточки стопки ожидания, их принимают только кнопкой; поле беседы проверки открыто всегда, сообщения идут чату, тренер их не принимает (KD-3, KD-4, C3, Flow 2, Contract Definitions, Invariants, Test Strategy) |
| 1.6 | 2026-12-24 | По коду: сообщение с чипом действия уходит обычной отправкой с выбором `trainer`, отдельного старта и ветки при нём нет; карточка проверки — `TestRunCompact`, и требование AC-10.4 в ленте чата код пока не выполняет; `forkCount` и `fixExplanation` есть в контрактах (Snapshot, KD-1 – KD-3, KD-5 – KD-10, инвентарь, AC, C3, Flow 1, Contract Definitions, Invariants, Test Strategy, Security, Risks, Open Questions) |
| 1.7 | 2026-12-24 | Карточка проверки в чате одна на весь прогон и стоит у вызова, запустившего тренера, на странице тренера — у вызовов раундов; названия задач проверки переводит веб; ветка называется как исходная беседа; пункта «Ответвить чат» нет у беседы обучения (Snapshot, KD-5, KD-11, инвентарь, C3, Contract Definitions, Invariants, Test Strategy) |
| 1.8 | 2026-12-24 | Названия задач обучения веб тоже переводит, в том числе в карточке плана, на вкладке «Обзор» и на странице тренера (KD-11, инвентарь, Contract Definitions) |
| 1.9 | 2026-12-29 | По коду: на 404 `TRAINING_NOT_FOUND` веб перечитывает открытую беседу |
| 1.10 | 2026-12-30 | По коду: отказ отправки называет `sendRefusalText`, вид прогона перечитывает `useReloadOnThreadChange` |
