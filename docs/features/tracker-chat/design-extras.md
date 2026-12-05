# Задачи трекера словами в чате Design Document — extras

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** [design-core.md](./design-core.md)

## Snapshot

**Overview.** Часть `core` дала главному чату инструмент `manage_task`, который сразу создаёт задачу, меняет её или оставляет на ней комментарий. Эта часть добавляет ему два действия — удалить задачу и поручить её агенту — и передачу комментария агенту. Удаление и поручение не выполняются сразу: инструмент сначала показывает сотруднику ту же карточку подтверждения, что у `run_code`, а на карточке уже стоят название задачи, число подзадач, имя агента и уточнение. Только после ответа «подтвердить» инструмент зовёт те же методы сервиса трекера, что кнопки «Удалить» и «Поручить» на экране. Комментарий инструмент передаёт в живую беседу задачи сам, если такая беседа есть, если это не та беседа, где сотрудник попросил о комментарии, и если сотрудник не сказал «агенту не передавай». Карточка задачи в ленте после этого говорит, что задача удалена, поручена агенту или что комментарий передан агенту.

- **Не меняется**: правила задач, маршруты трекера, карточка подтверждения и её два ответа, `tracker_report`, экран «Задачи».
- **Главный риск**: живую беседу задачи удалили в доли секунды между чтением задачи и отправкой комментария — тогда вызов закрывается ошибкой, и комментария нет ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: одно, не блокирует — оставлять ли `manage_task` в беседе задачи; дизайн оставляет, переключение — одно место ([Open Questions](#open-questions)).

### Key Decisions

#### KD-1: Удаление и поручение — действия `manage_task` с карточкой `agents.tool_confirmation`; до карточки `review` читает задачу и агента

`manage_task` получает поле `confirmation` — тот же механизм, которым спрашивает `run_code`: вид запроса `agents.tool_confirmation`, `required` по аргументам и аргументы, которые сотрудник не правит. `required` верен только для действий `delete` и `delegate`, поэтому создание, изменение и комментарий выполняются сразу, как в `core`. Карточку получает каждый такой вызов: у встроенного инструмента нет MCP-сервера, поэтому правило вызова (`callRule`) не находит разрешения беседы и всегда отдаёт вызов на карточку, а третий ответ «разрешить в этой беседе» карточка показывает только MCP-инструменту (AC-10.2, AC-10.3).

Аргументы называют задачу и агента только по id, а карточка должна назвать задачу, число её подзадач и имя агента (AC-08.1, AC-09.1). Поэтому у `confirmation` есть `review`: до карточки, вне транзакции, он читает задачу сотрудника тем же `TrackerService.get`, что маршрут экрана, а агента ищет по id в списке записей, которые сотрудник видит (`caller.listed`). Найдено всё — `review` отдаёт содержимое карточки; не найдено — вызов сразу отклоняется, и сотрудника ни о чём не спрашивают (таблица [Отказы](#отказы-manage_task)). После ответа «подтвердить» инструмент выполняет вызов по своим аргументам: `delete` зовёт `TrackerService.delete`, `delegate` — `TrackerService.delegate` (KD-4). В ходе расписания `manage_task` по-прежнему не предлагается (`attendedOnly`, [design-core.md](./design-core.md) KD-1), поэтому правило карточки для хода расписания его не касается.

#### KD-2: «Карточка по аргументам» считается только у инструмента, который объявил `withoutCard`

Сегодня шаг считает инструмент с `required` таким, чьи вызовы без карточки только читают: в режиме плана они выполняются без утверждённого порядка шагов, а в ходе расписания инструмент предлагается в урезанном виде `withoutCard` (`toolFactsOf`, `planRefusal`, `toolOffer` в `packages/agents`). Для `run_code` это верно: без карточки идёт только класс `read`. Для `manage_task` неверно: создание, изменение и комментарий без карточки меняют задачу, и в режиме плана они выполнились бы без утверждения ([turn-context](../turn-context/prd.md) FR-03). Поэтому признак «карточка по аргументам» (`cardByArgs`) шаг выводит не из `required`, а из `withoutCard` — описания того, как инструмент читает без карточки. `run_code` объявляет `withoutCard` и ведёт себя как раньше. `manage_task` его не объявляет, поэтому в режиме плана скрыт и все его вызовы отклоняются `plan_not_approved`, как в `core`. `try_script` тренера тоже не объявляет `withoutCard`: если беседа тренера окажется в режиме плана, его чтение будет ждать утверждения, как любой меняющий вызов.

#### KD-3: О передаче комментария решает инструмент по `forwardTo` задачи; в беседу вызова комментарий не уходит

`TrackerService.comment` с `forward: true` бросает `TRACKER_NO_CONVERSATION`, когда у задачи нет живой беседы, а AC-11.4 требует, чтобы вызов прошёл и комментарий остался на задаче. Кроме того, сервис отправил бы комментарий и в ту беседу, откуда пришла просьба (AC-11.5). Поэтому инструмент сначала читает задачу (`TrackerService.get`) и берёт из вида задачи `forwardTo` — живую беседу, поручённую последней; это та же беседа, куда отправляет сервис. Комментарий уходит агенту, только если выполнено всё сразу:

- сотрудник не попросил оставить комментарий только на задаче — аргумент `forward` не равен `false` (AC-11.3);
- `forwardTo` есть (AC-11.4);
- `forwardTo` — не беседа вызова, то есть не `caller.rootId` (AC-11.5).

Иначе инструмент зовёт `comment` с `forward: false`, как в `core`. Чтение и запись идут в коммите шага (`in_commit`), поэтому комментарий и сообщение в беседе задачи записываются вместе с итогом вызова и при рестарте не повторяются (NFR-02). Очередь сообщения в беседе, где агент ещё отвечает, даёт сама отправка, как для комментария с экрана (AC-11.2, [platform-send.md](../../code-system/patterns/platform-send.md)).

#### KD-4: Поручение из инструмента идёт в точке сохранения; язык стартового сообщения — язык профиля

Шаг выполняет каждый вызов `in_commit` в своей точке сохранения вместе с его закрытием, поэтому отказ, который вернул инструмент, оставил бы в коммите записи поручения, сделанные до отказа. Поэтому инструмент зовёт `TrackerService.delegate` во вложенной точке сохранения (`inSavepoint`, [platform-send.md](../../code-system/patterns/platform-send.md)): отказ отправки — агент стал недоступен или его модель отказала — откатывает только записи поручения, а строка вызова показывает отказ (AC-09.4). `TrackerService` и маршрут экрана не меняются.

Маршрут берёт язык стартового сообщения из интерфейса, а у инструмента интерфейса нет. Инструмент берёт язык профиля сотрудника, а если сотрудник язык не выбирал — `en`. Аргумент `agentId` без значения или `null` поручает задачу агенту чата, как выбор агента чата на экране (AC-09.3).

#### KD-5: Карточка задачи узнаёт о передаче и об агенте из второй строки итога; вторую строку пишет и разбирает пара функций в `contracts`

Карточка из `core` строится по первой строке итога и действию из аргументов ([design-core.md](./design-core.md) KD-4). Две новые подписи карточки зависят от того, что сделал инструмент, а не от аргументов: передан ли комментарий агенту и какому агенту поручена задача. Поэтому лента разбирает и вторую строку итога. Вторую строку, как и первую, пишет и разбирает пара чистых функций в `packages/contracts`, рядом с `taskLine` и `parseTaskLine`, так что формат живёт в одном месте. Данные части `task-card` получают два поля: `forwarded` и `agent`. Карточка удалённой задачи нового кода не требует: она, как и в `core`, читает задачу при показе, получает 404 и показывает «Задача удалена» (AC-08.2, AC-07.4).

## Terms

Термины «задача», «главный чат», «беседа задачи», «живая беседа задачи», «карточка подтверждения», «карточка задачи» и «вкладка задачи» — как в [PRD](./prd.md#terms); «первая строка итога», `rootOnly`, `attendedOnly` и `in_commit` — как в [design-core.md](./design-core.md#terms).

- **`confirmation`** — поле инструмента в `packages/agents`: с ним вызов ждёт ответа сотрудника на карточке подтверждения, прежде чем выполниться.
- **`required`** — часть `confirmation`: по аргументам вызова решает, нужна ли этому вызову карточка.
- **`review`** — часть `confirmation`: проверка перед карточкой. Она читает нужное вне транзакции и либо отклоняет вызов, либо отдаёт содержимое карточки.
- **`withoutCard`** — часть `confirmation`: описание и схема инструмента для тех мест, где карточку спросить нельзя; объявляет его только инструмент, чьи вызовы без карточки только читают.
- **`forwardTo`** — поле вида задачи (`TrackerTaskView`): живая беседа задачи, поручённая последней, или `null`.
- **Вторая строка итога** — строка после первой строки итога успешного `manage_task`: что сделано и нынешний статус (KD-5).
- **Точка сохранения** — вложенная часть транзакции, которую можно откатить отдельно (`inSavepoint`).

## Part

- **Prerequisite ADRs**: [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база и модули NestJS), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов, объект агента живёт один шаг), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (текст интерфейса через `next-intl`).

**Out of scope**

- `TrackerService` и маршруты трекера остаются как есть: инструмент зовёт существующие `get`, `delete`, `delegate` и `comment`.
- Карточка подтверждения, её ответы и правило вызова не меняются; меняется только то, как шаг выводит «карточку по аргументам» (KD-2).
- Где `manage_task` предлагается — у главного чата любой беседы, в том числе беседы задачи, и не в ходе расписания — решает `core` ([design-core.md](./design-core.md) KD-1).
- Карточка подтверждения показывает задачу и агента такими, какими `review` прочитал их перед карточкой. Если до ответа сотрудника задачу переименовали или у неё появились подзадачи, удаление удалит задачу с подзадачами на момент подтверждения.
- Новой таблицы, статуса, автора записи и причины отказа нет.

**Constraints**

- Удаление и поручение спрашивают существующей карточкой подтверждения встроенного инструмента с двумя ответами, как `run_code` (PRD, Constraints): KD-1.
- Удаление и поручение — действия одного `manage_task` (PRD, Constraints): KD-1, [Contract Definitions](#аргументы-manage_task).
- Чат удаляет и поручает тем же сервисом трекера, что экран (PRD, Constraints): KD-1, KD-4.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `manage_task` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | действия `delete` и `delegate`, `confirmation` с `review`, решение о передаче комментария (KD-1, KD-3) |
| `TrackerService` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | reused | `get`, `delete`, `delegate`, `comment` без изменений |
| Поручение в точке сохранения | [platform-send.md](../../code-system/patterns/platform-send.md) | reused | как срабатывание расписания (KD-4) |
| `toolFactsOf` | — | extended | «карточка по аргументам» — из `withoutCard` (KD-2) |
| Содержимое карточки подтверждения `manage_task` | — | new | схема в `contracts`, как содержимое `run_code`; содержимое `run_code` не подошло: оно перечисляет инструменты скрипта, а здесь задача и агент |
| Вторая строка итога `manage_task` | — | new | пара чистых функций в `contracts` рядом с парой первой строки (KD-5) |
| `DecisionCard` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | строки задачи и агента из содержимого вместо сырых аргументов, как вид `run_code` |
| Карточка задачи `task-card`, `toFeed` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | подписи «поручена», «комментарий передан агенту»; поля `forwarded` и `agent` (KD-5) |
| Тексты интерфейса | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | подписи карточек и новых аргументов в `tracker.json`, `agents.json` и `tools.json` обоих языков |

## Acceptance Criteria

### FR-08: Удалить задачу словами

- From the PRD: AC-08.1, AC-08.2
- Когда сотрудник подтвердил удаление, а задачу уже удалили на экране, вызов отклоняется `invalid_arguments` с текстом про `taskId`, и карточки задачи нет.

### FR-09: Поручить задачу агенту словами

- From the PRD: AC-09.1, AC-09.2, AC-09.3, AC-09.4
- Когда `agentId` не найден среди записей, которые видит сотрудник, вызов отклоняется `agent_not_visible` до карточки, и сотрудника ни о чём не спрашивают.

### FR-10: Подтверждение удаления и поручения

- From the PRD: AC-10.1, AC-10.2, AC-10.3
- Когда беседа в режиме плана и порядок шагов не утверждён, `manage_task` модели не предлагается, а вызов любого действия отклоняется `plan_not_approved` (KD-2).

### FR-11: Комментарий словами уходит агенту

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-11.4, AC-11.5
- Когда сотрудник просит о комментарии в беседе задачи, которая для этой задачи уже не живая, комментарий уходит в живую беседу, поручённую последней.

## Design

### Architecture (C1–C4)

Изменение не трогает ни людей, ни внешние системы, ни связи между контейнерами, поэтому схемы начинаются с уровня C3, как в [design-core.md](./design-core.md#architecture-c1c4).

#### C3 · Components: api

```mermaid
---
title: "C3 · Components — api: подтверждённое поручение"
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
    @keyframes lit_txapi{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник подтвердил<br/>карточку"])
    subgraph api["api"]
        step["1 · шаг инструментов<br/>правило карточки"]
        tool["2 · manage_task<br/>review, передача"]
        svc["3 · TrackerService<br/>правила задач"]
        conv["4 · ConversationsService<br/>sendWithoutKey"]
        ctl["TrackerController<br/>маршруты экрана"]
    end
    db[("Postgres<br/>задачи и беседы")]
    entry --> step
    step e1@-->|"выполнить вызов"| tool
    tool e2@-->|"delete, delegate, comment"| svc
    svc e3@-->|"стартовое сообщение"| conv
    conv e4@-->|"новая беседа"| db
    svc e5@-->|"задача и связь"| db
    ctl -->|"те же методы"| svc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_txapi 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_txapi 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_txapi 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_txapi 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_txapi 6s linear 4.8s infinite
    class entry entry
    class step,tool changed
    class svc,conv,ctl,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
```

Шаг инструментов (пакет `agents`) до карточки зовёт `review` инструмента, а после ответа сотрудника — сам инструмент, в коммите шага. Поручение `TrackerService.delegate` отправляет стартовое сообщение в новую беседу через `ConversationsService.sendWithoutKey`, затем ставит задаче «в работе», пишет уточнение комментарием сотрудника и связь задачи с беседой. Удаление идёт тем же путём без отправки, а комментарий с передачей отправляет сообщение в живую беседу задачи. В шаге меняется только вывод «карточки по аргументам» (KD-2). Где `manage_task` выдан главному чату, решает реестр по флажку `rootOnly`; это место переключения из [Open Questions](#open-questions).

#### C3 · Components: web

```mermaid
---
title: "C3 · Components — web: карточки manage_task"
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
    @keyframes litr_txweb{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ в истории беседы<br/>вызов manage_task"])
    subgraph web["web"]
        tofeed["1 · toFeed<br/>часть task-card"]
        widgets["2 · FEED_WIDGETS"]
        card["3 · карточка задачи<br/>действие · статус"]
        client["4 · trackerApi"]
        decision["DecisionCard<br/>задача и агент"]
    end
    api["api"]
    entry --> tofeed
    tofeed e1@-->|"первая и вторая строки"| widgets
    widgets e2@-->|"компактный вид"| card
    card e3@-->|"читает задачу"| client
    client e4@-->|"GET задачи"| api
    api e5@-->|"задача или 404"| card
    widgets -->|"запрос подтверждения"| decision
    decision -->|"ответ сотрудника"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_txweb 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_txweb 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_txweb 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_txweb 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_txweb 6s linear 4.8s infinite
    class entry entry
    class tofeed,card,decision changed
    class widgets,client,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
```

Пока вызов ждёт ответа, лента показывает запрос подтверждения карточкой `DecisionCard`. Для `manage_task` она вместо сырых аргументов показывает строки из содержимого, которое отдал `review`: задачу, число подзадач, агента и уточнение — так же, как для `run_code` она показывает свой вид. После успешного вызова `toFeed` строит часть `task-card` по первой и второй строкам итога. Отклонённый сотрудником или инструментом вызов остаётся строкой вызова, как в `core` (AC-10.1, AC-09.4).

### Runtime Flows

#### Flow 1: Поручение с подтверждением

**Starts when:** сотрудник просит поручить задачу агенту, для AC-09.1, AC-09.2, AC-10.1; удаление идёт тем же путём, для AC-08.1, AC-08.2

```mermaid
---
title: "Flow 1 · manage_task delegate"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf1{0%,4.5%{stroke:#991b1b;stroke-width:6px}5.0%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf1 24s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_txf1 24s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_txf1 24s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_txf1 24s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_txf1 24s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_txf1 24s linear 6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_txf1 24s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_txf1 24s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_txf1 24s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_txf1 24s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_txf1 24s linear 12s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_txf1 24s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_txf1 24s linear 14.4s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:lit_txf1 24s linear 15.6s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:lit_txf1 24s linear 16.8s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:lit_txf1 24s linear 18s infinite}
    .messageLine0[data-id='i19'],.messageLine1[data-id='i19']{animation:lit_txf1 24s linear 19.2s infinite}
    .messageLine0[data-id='i21'],.messageLine1[data-id='i21']{animation:lit_txf1 24s linear 20.4s infinite}
    .messageLine0[data-id='i22'],.messageLine1[data-id='i22']{animation:lit_txf1 24s linear 21.6s infinite}
    .messageLine0[data-id='i23'],.messageLine1[data-id='i23']{animation:lit_txf1 24s linear 22.8s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
        participant Web as web
        participant Chat as главный чат
        participant Tools as manage_task
        participant Svc as TrackerService
    end
    participant DB@{ "type": "database" } as Postgres
    Emp->>Web: «поручи задачу про алерты аналитику логов, начни с субботы»
    Web->>Chat: сообщение сотрудника
    Chat->>Tools: delegate, taskId, agentId, note
    Tools->>Svc: review читает задачу владельца
    Svc-->>Tools: название задачи
    Tools-->>Chat: содержимое карточки
    Chat->>DB: запрос подтверждения
    Note over Chat,DB: ход ждёт ответа, задача не тронута
    Chat->>Web: карточка подтверждения: задача, агент, уточнение
    Emp->>Web: ответ на карточке
    alt подтвердил
        Web->>Chat: подтверждение
        Chat->>Tools: выполнить вызов
        Tools->>Svc: delegate в точке сохранения
        Svc->>DB: беседа задачи, «в работе», уточнение, связь
        Note over Svc,DB: в коммите шага вместе с итогом вызова
        Svc-->>Tools: задача и id беседы
        Tools-->>Chat: итог: Task id и название, Delegated
        Chat-->>Web: итог вызова и ответ
        Web-->>Emp: карточка задачи «Поручена агенту»
    else отклонил
        Web->>Chat: отказ сотрудника
        Chat-->>Web: вызов отклонён и ответ
        Web-->>Emp: строка вызова «отклонено», без карточки задачи
    end
```

На схеме «главный чат» — это и его шаг инструментов: он пишет запрос подтверждения, а после ответа сотрудника выполняет вызов, и модель читает итог или отказ. Если поручение отклонила отправка — агент стал недоступен или его модель отказала, — точка сохранения откатывает беседу, статус, уточнение и связь, а строка вызова показывает отказ с причиной (KD-4, AC-09.4). Удаление отличается только тем, что `review` отдаёт число подзадач, а после подтверждения `TrackerService.delete` удаляет задачу с подзадачами и никуда не отправляет сообщений.

#### Flow 2: Комментарий с передачей агенту

**Starts when:** сотрудник просит оставить на задаче комментарий, для AC-11.1, AC-11.3, AC-11.4, AC-11.5

```mermaid
---
title: "Flow 2 · manage_task comment"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf2{0%,5.29%{stroke:#991b1b;stroke-width:6px}5.88%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf2 20.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_txf2 20.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_txf2 20.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_txf2 20.4s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_txf2 20.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_txf2 20.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_txf2 20.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_txf2 20.4s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_txf2 20.4s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_txf2 20.4s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_txf2 20.4s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_txf2 20.4s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_txf2 20.4s linear 14.4s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:lit_txf2 20.4s linear 15.6s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:lit_txf2 20.4s linear 16.8s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:lit_txf2 20.4s linear 18s infinite}
    .messageLine0[data-id='i19'],.messageLine1[data-id='i19']{animation:lit_txf2 20.4s linear 19.2s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
        participant Web as web
        participant Chat as главный чат
        participant Tools as manage_task
        participant Svc as TrackerService
    end
    participant DB@{ "type": "database" } as Postgres
    Emp->>Web: «напиши на задаче про алерты: логи собраны»
    Web->>Chat: сообщение сотрудника
    Chat->>Tools: comment, taskId, comment
    Tools->>Svc: get задачи владельца
    Svc-->>Tools: задача с forwardTo
    alt forwardTo есть, это не беседа вызова, передавать можно
        Tools->>Svc: comment с передачей
        Svc->>DB: сообщение в беседу задачи и комментарий
        Note over Svc,DB: в коммите шага вместе с итогом вызова
        Svc-->>Tools: задача
        Tools-->>Chat: Task id и название, comment forwarded
        Chat-->>Web: итог вызова и ответ
        Web-->>Emp: карточка «Комментарий передан агенту»
    else живой беседы нет, это она или «не передавай»
        Tools->>Svc: comment без передачи
        Svc->>DB: комментарий
        Svc-->>Tools: задача
        Tools-->>Chat: Task id и название, Comment added
        Chat-->>Web: итог вызова и ответ
        Web-->>Emp: карточка «Добавлен комментарий»
    end
```

Сообщение в беседе задачи стоит от имени сотрудника и без чипа, как комментарий с экрана; если агент там ещё отвечает, сообщение ждёт в очереди беседы (AC-11.2). Если между чтением задачи и отправкой живую беседу удалили, сервис бросает `TRACKER_NO_CONVERSATION`, и вызов закрывается ошибкой без комментария ([Risks](#risks-and-mitigation)).

### Contract Definitions

Маршруты трекера, `TrackerTaskView`, первая строка итога, отказы и описания `core` — в [design-core.md](./design-core.md#contract-definitions); здесь только то, что добавляет эта часть.

#### Аргументы manage_task

- **`manage_task`** — к действиям `create`, `change` и `comment` добавляются `delete` и `delegate`. Они выполняются только после ответа «подтвердить» на карточке подтверждения вида `agents.tool_confirmation`; аргументы на карточке не правятся.

Новые поля. Таблица отвечает для каждого поля на одни и те же вопросы: что оно принимает и при каком действии.

| Поле | Значения | Действие |
|---|---|---|
| `action` | ещё `delete` и `delegate` | любое, обязательно |
| `taskId` | как в `core` | `delete` и `delegate` — обязательно |
| `agentId` | id агента или глубокого агента, как его называет `list_records`; `null` или без поля — агент чата | только `delegate` |
| `note` | схема текста комментария трекера: уточнение к поручению | только `delegate`, можно |
| `forward` | `true` или `false`; без поля — `true` | только `comment`, можно |

- `delete` и `delegate` не принимают других полей `core`; запрещённое поле отклоняет схема аргументов отказом `invalid_arguments`, как в `core`.
- Фраза описания из `core` «действие выполняется сразу и без подтверждения» относится только к `create`, `change` и `comment`. Описание добавляет: удаление и поручение спрашивают сотрудника на карточке, но вызывать их можно тоже только по его просьбе; `agentId` берётся из `list_records`, а без названного агента поле не передаётся; `forward: false` — только когда сотрудник сказал не передавать комментарий агенту.

#### Содержимое карточки подтверждения

Содержимое отдаёт `review`, схема — в `packages/contracts`, рядом с содержимым карточки `run_code`.

- `delete`: `action`, `title` — название задачи, `subtasks` — сколько у неё подзадач всех статусов. Карточка называет задачу и говорит, сколько подзадач удалится вместе с ней; при нуле строки о подзадачах нет.
- `delegate`: `action`, `title`, `agent` — имя агента или `null` для агента чата, `note` — уточнение или `null`. Карточка называет задачу, агента («агент чата» при `null`) и уточнение, если оно есть.
- Кнопки и их подписи — те же два ответа встроенного инструмента. Содержимое вне схемы карточка не показывает строками, а показывает сырые аргументы, как сегодня у любого встроенного инструмента.

#### Вторая строка итога

Вторая строка итога успешного `manage_task` — одна из шести; `<status>` — статус задачи после вызова. Первые три строки — из `core`.

| Сделано | Вторая строка |
|---|---|
| создана, изменена, комментарий без передачи | `Created. Status: <status>.`, `Changed. Status: <status>.`, `Comment added. Status: <status>.` |
| комментарий передан агенту | `Comment added and forwarded to the agent. Status: <status>.` |
| удалена | `Deleted with <n> subtasks.` |
| поручена | `Delegated to agent "<name>". Status: <status>.` или `Delegated to the chat agent. Status: <status>.` |

Разбор второй строки отдаёт `forwarded` — передан ли комментарий агенту — и `agent`: для поручения имя агента или `null` для агента чата, иначе отсутствует. Строку, которая не разбирается, лента считает строкой без передачи и без агента.

#### Отказы manage_task

Таблица дополняет [таблицу `core`](./design-core.md#отказы-manage_task): когда отказ возникает, его причина и что называет текст для модели.

| Когда | Причина | Текст отказа называет |
|---|---|---|
| `review`: задачи нет, она чужая или id не похож на UUID | `invalid_arguments` | `taskId`, как в `core`; карточки нет |
| `review`: `agentId` нет среди записей, которые видит сотрудник | `agent_not_visible` | `agentId`: нет такого агента среди агентов, которых сотрудник выбирает в «+»; карточки нет |
| после подтверждения: `TRACKER_TASK_NOT_FOUND` | `invalid_arguments` | `taskId`, как в `core` |
| после подтверждения: отправка поручения ответила `RECORD_NOT_FOUND` | `agent_not_visible` | `agentId`, как выше |
| после подтверждения: отправка поручения ответила `START_REFUSED` | причина из тела ответа (`reason`) | агент не может начать работу, и почему |
| `TRACKER_NO_CONVERSATION` | — | не отказ: вызов закрывается ошибкой (KD-3) |

#### Карточка задачи

- Данные части `task-card` — данные `core` (`taskId`, `title`, `action`) и два поля из второй строки: `forwarded` и `agent`.
- Строка под названием — «действие · статус», как в `core`. Новые действия: «Поручена агенту «имя»» или «Поручена агенту чата» для `delegate`, «Комментарий передан агенту» для `comment` с `forwarded`. В английском каталоге — «Delegated to “name”», «Delegated to the chat agent», «Comment sent to the agent».
- Карточка `delete` читает задачу, как любая карточка задачи, и на 404 показывает состояние `gone` со строкой «Задача удалена» из `core`.

#### Журнал

- Запись вызова из `core` (NFR-01) у новых действий несёт ещё `agentId`, id беседы поручения или беседы, куда ушёл комментарий, и число удалённых подзадач. `loggedArgs` добавляет `agentId`, `forward` и то, есть ли `note`; текст уточнения в журнал не попадает.

## Security Considerations

- **Authentication & Authorization**: удаление и поручение выполняются только после ответа сотрудника на карточке, и разрешения на всю беседу у них нет (KD-1). Владелец задачи — всегда `caller.ownerId`. Агента поручения проверяют дважды: `review` по списку записей сотрудника и правило чипа отправки при выполнении, поэтому агент, к которому у сотрудника пропал доступ после карточки, не начинает работу.
- **Input Validation**: новые поля проходят схему аргументов до вызова, `note` — ту же схему, что уточнение поручения на экране.
- **Sensitive Data Handling**: текст уточнения и комментария не попадает в журнал. Комментарий уходит только в беседу задачи этого же сотрудника.

## Risks and Mitigation

- **Живую беседу удалили между чтением задачи и отправкой комментария** — сервис бросает `TRACKER_NO_CONVERSATION`, вызов закрывается ошибкой, комментария нет. Окно — доли секунды внутри одного коммита шага; сотрудник видит ошибку в строке вызова и повторяет просьбу. Защиты от этого нет.
- **Модель удаляет или поручает не ту задачу** — карточка называет задачу, число подзадач и агента, и сотрудник отклоняет вызов (AC-10.1).
- **Каждый переданный комментарий начинает ход агента и тратит квоту** — как комментарий с экрана; сотрудник оставляет комментарий только на задаче словами (PRD, Assumptions and Risks).

## Open Questions

- **Оставлять ли `manage_task` в беседе задачи.** Владелец ещё не решил. Дизайн следует PRD: инструмент есть у главного чата любой беседы, в том числе беседы задачи (AC-06.3, AC-10.3). Переключение — одно место, без новых механизмов. Сейчас `manage_task` несёт флажок `rootOnly`, и реестр отдаёт его каждому корню беседы. Чтобы убрать его из бесед задачи, флажок снимается, а `ChatAgent` называет `manage_task` в своём списке инструментов только без отметки беседы задачи (`input.trackerTask`) — той же проверкой, по которой он называет `tracker_report` только с ней. Тогда AC-06.3 и AC-10.3 меняются в PRD.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Initial version |
