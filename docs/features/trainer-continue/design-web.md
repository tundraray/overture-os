# Беседы тренера не закрываются — дизайн части `web`

**Status:** На утверждении · **Date:** 2027-01-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Сотрудник пишет тренеру в любое время, и внизу беседы обучения стоит обычное поле сообщения — и пока тренер отвечает, и пока идёт проверка, и после остановки или сбоя. Закрыта только беседа, агента которой удалили: там вместо поля строка с причиной. У прогона своей беседы нет: сотрудник пишет в обычное поле чата, а страница тренера прогона только для чтения. У упавшего ответа тренера стоит кнопка «Повторить» из чата, а отказы отправки и повтора называют причину одной общей функцией текста ошибок. Выбор модели стоит в каждом поле, куда пишет сотрудник, включая беседу рядом, а там, где он не пишет, его нет.

- **Только чтение**: вкладки повторов прошлых задач, запусков тестов и тренера прогона.
- **Главный риск**: агента удалили на другой вкладке, а поле стоит до следующего чтения вида беседы ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Низ беседы обучения — один компонент `TrainerFooter`; его вид выбирает `training.closedReason`

UXRD задаёт правило низа беседы тренера (`uxrd.md` KD-1, TN-01), а сервер даёт для него одно поле: причину закрытия `training.closedReason` в виде беседы. Пустая причина — поле сообщения, `agent_deleted` — строка закрытия. Работает ли тренер, на низ не влияет: лоток сообщений и «Прервать» поле показывает само, как в чате. «Прервать» обрывает ответ тренера, а фоновые проверки идут дальше.

`TrainingLine` стоит во вкладках повторов, запусков тестов и тренера прогона, без поля. Фокус при смене вида — по `uxrd.md`, Accessibility. Конец обучения объявляется текстом MC-4, когда `training.status` вида перестаёт быть `running`.

#### KD-2: Поле беседы тренера — `TrainerComposer` с выбором модели

В поле беседы обучения нужны «+» с файлами и выбор модели, а чипов, «Сначала согласовать» и списка `@` там нет (TN-01). `TrainerComposer` даёт поле с «+», файлами и выбором модели. Взять `SeededComposer` отвергнуто: пришлось бы выключать в нём три механизма ради одного места. Подсказка поля — MC-1.

#### KD-3: Причину отказа сообщения и повтора называет одна функция `describeLibraryError`; блок ошибки ответа зовёт её для повтора

Отказы отправки и повтора в беседе обучения несут одни и те же коды, и их тексты MC-3 различаются только началом «Не удалось отправить» или «Не удалось повторить» (`uxrd.md` MC-3). Функция `describeLibraryError` переводит коды `TRAINER_NOT_ACCEPTING`, `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` и `TEST_RUN_RUNNING` для двух мест — `message` и `retry`. `ReplyErrorBlock` при отказе повтора показывает её текст, а без него — прежнюю строку turn-context MC-7. Своя таблица причин в блоке ошибки отвергнута: это была бы вторая копия того же перевода.

Отказ `TRAINER_NOT_ACCEPTING` значит, что экран отстал от сервера, например агента удалили на другой вкладке. Стор ленты `FeedStore` после такого отказа перечитывает вид беседы, и низ встаёт по новой причине. Текст сообщения остаётся в поле, как при любом отказе.

#### KD-4: Выбор модели — тот же `ModelPicker` в каждом поле, куда пишет сотрудник; вариант «Беседа тренера» он узнаёт по виду беседы

Сотрудник выбирает модель в главной беседе, ветке, беседе рядом и беседе обучения (FR-09, TN-05, TN-06); прогон идёт в одной из этих бесед. Сервер принимает выбор у любого такого корня тем же маршрутом, поэтому компонент не меняет пути сохранения ([design-server.md, KD-6](./design-server.md#kd-6-выбор-модели-не-меняет-схему)). Беседа рядом берёт выбор из поля центра `SeededComposer`, а беседа тренера — из `TrainerComposer`.

Вариант «Беседа тренера» ([model-picker.stories.tsx](../../../apps/storybook/src/conversation/model-picker.stories.tsx)) отличается только подсказкой MC-5, и `ModelPicker` ставит её сам, когда вид беседы говорит, что это корень дерева обучения. Новое свойство компонента отвергнуто: вызывающему пришлось бы передавать то, что компонент уже читает из вида беседы. Компактный вид кнопки берётся по ширине поля, а не экрана (`uxrd.md` KD-6): поле ввода — CSS-контейнер, и кнопка сжимается по контейнерному запросу ниже 480 px.

Скелетон на месте кнопки стоит, только пока стор ленты ещё не прочитал вид беседы. Когда вид прочитан, но это не беседа, куда пишет сотрудник, — нет стора ленты или вид без `chat`, как у вкладки сабагента, — кнопки нет совсем (AC-09.2, TN-07).

## Terms

- **Беседа тренера (здесь и беседа обучения), обучение, прогон, оживление** — как в [PRD, Terms](./prd.md#terms).
- **Низ беседы** — место под лентой, где стоит поле сообщения или строка вместо него (`uxrd.md`, Terms).
- **Вид беседы** — ответ `GET /api/threads/:threadId/history`, который держит стор ленты `FeedStore`; в нём `chat` и `training`.
- **Причина закрытия** — поле `training.closedReason` вида: `agent_deleted` или пусто, когда писать можно; `test_run` стоит только на странице тренера прогона.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер и контракты: часть читает и зовёт то, что определено в [design-server.md](./design-server.md#contract-definitions).
- Вкладка «Обучение» и «Проверка» и карточки проверок в ленте: [trainer-optimizer design-web.md](../trainer-optimizer/design-web.md).
- Карточки «Похожий агент» и «План»: [create-and-test design-chat-web.md](../create-and-test/design-chat-web.md).
- Вкладки повторов прошлых задач, запусков тестов и тренера прогона: строка `TrainingLine` с текстами `chat.training.readOnly` и `chat.training.testRunReadOnly`, без поля и выбора модели.
- Действия над выделением и ответвление в беседе тренера остаются как есть.

**Constraints**

- Контракт части `server` не переопределяется.
- Тексты MC-1…MC-5 лежат в каталогах `en` и `ru` с одинаковыми ключами; код вне React отдаёт ключ со значениями ([interface-text.md](../../code-system/patterns/interface-text.md)). Причины отказа сообщения — MC-3.
- Вид, состояния и доступность — по историям каталога интерфейса, которые цитирует UXRD; дизайн их не повторяет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Всё расширяет построенное в `features/chat`, `features/library` и `features/training`.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `TrainerFooter` | — | extended | Поле или строка закрытия по `training.closedReason`, объявление конца (KD-1) |
| `TrainerComposer` | — | extended | Выбор модели, подсказка обучения (KD-2) |
| `TrainingLine` | — | extended | Только текст для вкладок повторов, тестов и тренера прогона (KD-1) |
| `describeLibraryError` | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Коды оживления и место `retry` (KD-3) |
| `ReplyErrorBlock` | — | extended | Причина отказа повтора (KD-3) |
| `FeedStore` | — | extended | Перечитывание после `TRAINER_NOT_ACCEPTING`; имя агента в отказе из `training.agentName` (KD-3) |
| `ModelPicker` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | Подсказка тренера, компактный вид по контейнеру, правило скелетона (KD-4) |

## Acceptance Criteria

Критерии DC-n принадлежат этому дизайну.

### FR-08: Беседа тренера на экране

- From the PRD: AC-08.1, AC-08.2, AC-08.3
- Пока сотрудник смотрит беседу тренера, низ беседы следует за `training.closedReason` после каждого перечитывания вида: поле или строка закрытия. Работа тренера и его проверок поле не убирает (DC-1).
- Строка закрытия в беседе удалённого агента говорит MC-2 и не имеет кнопок; чат, где в прогоне взяли найденного агента, сохраняет обычное поле сообщения (DC-2).
- Упавший или остановленный прогон сотрудник продолжает из поля чата; кнопки «Повторить» у тренера прогона нет, его страница только для чтения.

### FR-09: Выбор модели на экране

- From the PRD: AC-09.1, AC-09.2
- Компактная кнопка модели в поле беседы рядом появляется, когда поле уже 480 px, на любой ширине экрана (DC-4).

### Видимые части FR-01 – FR-07

- Отказ сообщения кодами `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` или `TEST_RUN_RUNNING` оставляет текст в поле и показывает под полем строку MC-3 с причиной; у `TEST_RUN_RUNNING` название проверки — ссылка на её беседу (AC-06.1, AC-06.2, AC-06.4; DC-5).
- Отказ повтора этими же кодами оставляет «Повторить» доступной и показывает под ней строку MC-3 «Не удалось повторить: {причина}» (AC-06.1, AC-06.2, AC-06.4; DC-6).
- Отказ `TRAINER_NOT_ACCEPTING` с причиной `agent_deleted` показывает под полем MC-3 «агент удалён», и низ беседы сменяется строкой закрытия (AC-01.5; DC-7).
- Выбор модели, пока тренер работает, сохраняется сразу, а меню говорит, что выбор действует со следующего ответа (AC-07.2; DC-8).
- В беседе рядом выбор меняет модель этой беседы, а кнопка основной беседы показывает прежнюю модель (AC-07.1; DC-9).

## Design

### Architecture (C1–C4)

Контейнеры те же: `web` и `api`. Меняются компоненты внутри `web`.

#### C3 · Components: web

**web — низ беседы тренера: сообщение, повтор, выбор модели**

```mermaid
---
title: "C3 · Components — web, низ беседы тренера отправляет"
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
    @keyframes lit_tnwc3a{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_tnwc3a{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник пишет или повторяет"])
    subgraph web["web"]
        foot["1 · TrainerFooter<br/>вид по closedReason"]
        comp["2 · TrainerComposer<br/>«+» и ModelPicker"]
        feed["3 · FeedStore<br/>send, retry, перечитывание"]
        client["4 · threadsApiClient"]
        text["5 · describeLibraryError<br/>причина отказа"]
        reply["ReplyErrorBlock<br/>«Повторить»"]
    end
    api["api"]
    entry --> foot
    foot e1@-->|"поле"| comp
    comp e2@-->|"сообщение"| feed
    feed e3@-->|"запрос"| client
    client e4@-->|"POST"| api
    api e5@-->|"202 или отказ"| client
    client e6@-->|"ответ"| feed
    feed e7@-->|"отказ"| text
    text e8@-->|"строка MC-3"| foot
    reply -->|"повтор"| feed
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tnwc3a 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tnwc3a 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tnwc3a 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tnwc3a 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tnwc3a 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tnwc3a 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_tnwc3a 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_tnwc3a 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class foot,comp,feed,text,reply changed
    class client,api unchanged
    class web boundary
```

- `ThreadRoot` ставит `TrainerFooter`, когда вид беседы — корень обучения (`training.isRoot` и не `testRun`), и `TrainingLine`, когда это повтор, тест или тренер прогона. Зона приёма файлов работает в беседе обучения, пока причина закрытия пуста.
- `TrainerFooter` держит поле `TrainerComposer` с областью над полем или строку закрытия (KD-1). Строка ошибки MC-3 стоит под полем, там же, где ошибка отправки чата.
- `FeedStore` кладёт в контекст отказа имя агента `training.agentName`, а после `TRAINER_NOT_ACCEPTING` перечитывает вид (KD-3). `ReplyErrorBlock` зовёт команду повтора и переводит её отказ той же функцией.
- Выбор модели сохраняет команда `FeedStore` ([turn-context design-web.md, KD-1](../turn-context/design-web.md#kd-1-выбор-модели-читает-вид-беседы-и-список-разрешённых-моделей-в-начатой-беседе-сохраняется-сразу-командой-стора-ленты-в-новой--едет-с-первым-сообщением)); в беседе рядом кнопка стоит в её поле и пишет через стор ленты этой беседы.

### Runtime Flows

#### Flow 1: Сообщение в беседу тренера

**Starts when:** сотрудник отправляет сообщение из поля беседы обучения, for AC-01.1, AC-01.5, AC-06.1, AC-06.2, AC-06.4, AC-08.2

```mermaid
---
title: "Сообщение в беседу тренера"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tnwf1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_tnwf1{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tnwf1 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tnwf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tnwf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_tnwf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_tnwf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_tnwf1 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tnwf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_tnwf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_tnwf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_tnwf1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: текст в поле, «Отправить»
    W->>A: POST сообщения
    alt причина закрытия или проверка оживления отказала
        A-->>W: 409 или 403 с кодом
        W->>A: GET вида, если код TRAINER_NOT_ACCEPTING
        A-->>W: вид с новой причиной закрытия
        W-->>E: текст в поле, строка MC-3, низ по причине
    else сообщение принято
        A-->>W: 202
        W->>A: GET вида беседы
        A-->>W: вид, тренер работает
        W-->>E: сообщение в ленте, поле открыто
    end
```

При отказе с другими кодами вид беседы не перечитывается: низ остаётся полем, а строка MC-3 называет причину. Текст сообщения возвращается в поле, как при любом отказе отправки, и сотрудник может отправить его снова.

#### Flow 2: Повтор упавшего ответа тренера

**Starts when:** сотрудник жмёт «Повторить» в блоке ошибки последнего ответа тренера, for AC-01.4, AC-01.5, AC-02.1, AC-06.1, AC-06.2, AC-06.4, AC-08.1, AC-08.3

```mermaid
---
title: "Повтор упавшего ответа тренера"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tnwf2{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_tnwf2{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tnwf2 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tnwf2 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tnwf2 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_tnwf2 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_tnwf2 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_tnwf2 14.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tnwf2 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_tnwf2 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tnwf2 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_tnwf2 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_tnwf2 14.4s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_tnwf2 14.4s linear 13.2s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: «Повторить»
    W->>A: POST повтора
    alt беседа закрыта
        A-->>W: 409 TRAINER_NOT_ACCEPTING
        W->>A: GET вида беседы
        A-->>W: вид с причиной закрытия
        W-->>E: «Повторить» ушла, строка закрытия
    else проверка оживления или повтора отказала
        A-->>W: 409 или 403 с кодом
        W-->>E: «Повторить» доступна, строка MC-3 или MC-7
    else повтор принят
        A-->>W: 202
        W->>A: GET вида беседы
        A-->>W: вид, retryable false
        W-->>E: кнопка ушла, тренер отвечает
    end
```

Отказ `RETRY_NOT_AVAILABLE` даёт состояние «Беседу уже продолжили» (turn-context MC-7). Проверка, которую остановил сбой, после повтора остаётся остановленной (TN-02).

### Contract Definitions

Часть не предлагает контрактов другим частям. Она потребляет [design-server.md, Contract Definitions](./design-server.md#contract-definitions): поля `training.closedReason` и `training.agentName`, правило `chat.retryable` и ошибку `TRAINER_NOT_ACCEPTING`; поле `training.status` — из [trainer-optimizer design-server.md, Contract Definitions](../trainer-optimizer/design-server.md#contract-definitions).

**Как ошибки доходят до сотрудника**

- Отказ `POST /api/threads/:threadId/messages` — строка MC-3 «Не удалось отправить: {причина}» под полем. `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING`, `TEST_RUN_RUNNING` и `TRAINER_NOT_ACCEPTING` с `agent_deleted` дают свои причины MC-3. Другой код и сбой сети дают общий текст неудачной отправки. После `TRAINER_NOT_ACCEPTING` экран перечитывает вид беседы.
- Отказ `POST /api/threads/:threadId/retry` — `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` и `TEST_RUN_RUNNING` дают строку MC-3 «Не удалось повторить: {причина}» под «Повторить». `TRAINER_NOT_ACCEPTING` перечитывает вид беседы: «Повторить» уходит, внизу встаёт строка закрытия. `RETRY_NOT_AVAILABLE` и сбой сети — состояния turn-context MC-7.
- Отказ `PUT /api/threads/:threadId/model` — строка ошибки в меню, как в turn-context TC-01.

### State Transitions and Invariants

Что стоит внизу беседы тренера:

```mermaid
---
title: "Низ беседы тренера"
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
    direction LR
    state "Поле сообщения" as field
    state "Строка закрытия" as closed
    [*] --> field : старт обучения
    field --> closed : агента удалили
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    class field,closed changed
```

Вид меняется только после чтения вида беседы: по живому событию, после команды стора ленты или после отказа `TRAINER_NOT_ACCEPTING`. Сам экран причину не выводит.

**Invariants**

1. Низ беседы тренера определяется только `training.closedReason`; поле стоит, когда причина пуста.
2. Кнопка «Повторить» стоит у последнего ответа, только пока `chat.retryable` истинно.
3. Кнопка выбора модели стоит в каждом поле, куда пишет сотрудник, и нигде больше; скелетон — только пока вид такой беседы не прочитан.

## Security Considerations

Новых маршрутов и входов нет. Причины отказа экран берёт из кода ошибки и своего каталога, а не из текста сервера; название проверки в ссылке MC-3 выводится как текст.

## Risks and Mitigation

- **Агента удалили на другой вкладке, а экран этого не знает** — поле стоит до следующего чтения вида. Вероятность средняя. Сообщение тогда получает MC-3 «агент удалён», и перечитанный вид ставит строку закрытия (UXRD, Error Flows).
## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-04 | Первая версия |
| 1.1 | 2026-12-04 | Имя агента, номер и начало обучения — из `training.agentName`, `training.round`, `TrainingView.round` и `TrainingView.startedAt`; открытый вопрос к части `server` закрыт |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-14 | Итог карточек обучения — сводка раунда trainer-optimizer, `trainingRound` по trainer-optimizer design-training; строка о продолжении во всех законченных статусах (KD-5, KD-6, C3, Contract Definitions, Risks) |
| 1.4 | 2026-12-22 | `trainingRound` равен `null` только у раунда с концом `nothing_to_improve` без оценённой попытки; что тогда показывают прежняя карточка и строка тренера (Risks) |
| 1.5 | 2026-12-23 | По коду: карточки и итоги обучений в ленту ставит `settledFeed` (C3) |
| 1.6 | 2026-12-24 | У прогона своей беседы нет: `TrainerFooter` и `TrainerComposer` — только для обучения, прогон продолжают из поля чата без «Повторить», страница тренера прогона только для чтения (Snapshot, KD-1 – KD-4, Terms, AC, C3, Flows 1–2, Contract Definitions, State Transitions) |
| 1.7 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели |
| 1.8 | 2026-12-26 | По коду: повторы и запуски открываются вкладками сабагентов |
| 2.0 | 2027-01-01 | По PRD и UXRD 2.0: поле сообщения стоит и пока тренер работает; карточки и вкладку строит trainer-optimizer design-web (Snapshot, KD-1, KD-4, Terms, Out of scope, AC, C3, Flow 1, Flow 2, Contract Definitions, State Transitions, Risks; удалены KD-5, KD-6, DC-3, DC-10) |
| 2.1 | 2027-01-01 | По коду: «Прервать» работает как в чате (KD-1, Out of scope) |
