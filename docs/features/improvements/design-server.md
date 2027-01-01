# Улучшения — Design Document — server

**Status:** На утверждении · **Date:** 2026-12-23 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** нет

## Snapshot

**Overview.** Ход, начатый расписанием, не ждёт карточки, которую никто не откроет. Шаг инструментов, прежде чем показать карточку, проверяет, действует ли разрешение расписания ([personal-assistant design-core.md](../personal-assistant/design-core.md), KD-13). Если действует, бриф глубокого агента уходит без карточки, а изменяющий вызов решает уровень доступа задачи ([task-tracker design-server.md](../task-tracker/design-server.md), KD-10). В обычной беседе без карточки уходит пара «сервер + инструмент», которую сотрудник разрешил этой беседе третьим ответом карточки. Список таких пар владелец видит в беседе и убирает из него любую; следующий вызов этой пары снова спрашивает карточкой. Вызов провайдера модели не повторяется, ответвление останавливается на выбранном сообщении, а список бесед отдаёт состояние каждой беседы с отметкой «прочитано до».

- **Не меняется**: расписание только отправляет сообщение; права по ролям проверяются до любого разрешения; схема runtime, карточки обычной беседы.
- **Главный риск**: разрешённая запись идёт без человека и может завести лишнее в каждом срабатывании ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Ход расписания узнаёт шаг инструментов по сообщениям хода, в момент вызова

Шаг инструментов решает только тогда, когда вызову нужна карточка, а решения по нему нет. Тогда он проверяет, действует ли разрешение расписания: в каком ходе корня и у каких сабагентов — [personal-assistant design-core.md](../personal-assistant/design-core.md), KD-13. Сообщения читаются прямо из таблицы истории, а не из видимой истории после сжатия. Сотрудник, написавший в беседу посреди хода, меняет ответ со следующего вызова (AC-03.5), а сам планировщик ничего не узнаёт и ничего не проверяет. Признак читается на каждом шаге: правило пакета `agents` требует читать то, от чего зависят права, на каждом шаге.

#### KD-2: Разрешение беседы лежит на её корне парами «сервер + инструмент»

Разрешение беседы — поле `granted_tools` корневой строки `conversations`: список пар `{server, tool}` — та же пара, по которой права и аудит узнают MCP-инструмент. Уровень доступа задачи — колонка `tracker_tasks.access` ([task-tracker design-server.md](../task-tracker/design-server.md), KD-10). Ответвление копирует историю, но не поля корня ([fork-history.ts](../../../packages/agents/src/operations/fork-history.ts)), поэтому разрешение беседы ему не достаётся, как требует FR-04. Правило читает список из базы на каждом вызове, которому нужна карточка: копии списка нет ни в объекте агента, ни в шаге, и отзыв действует со следующего вызова. Новая таблица отвергнута: у списка нет своей жизни отдельно от строки, к которой они относятся. Разрешение, выведенное из записей истории, отвергнуто: ответвление унаследовало бы его вместе с историей.

#### KD-3: Вызов отмечен в своих записях истории, а выдача и отзыв разрешения беседы — в `audit_events`

Аудит вызова — его записи в истории агента (бизнес-ограничение 3 в `.claude/skills/project-context/SKILL.md`): у каждого вызова не больше одной записи `tool_decision` и ровно одна `tool_result`, это держит уникальный индекс `messages_call_once_idx`. Вызов по разрешению получает запись `tool_decision` «подтверждено» с новым полем `grant`: чьё разрешение сработало — расписания (с его id) или беседы. Отказ в ходе расписания — `tool_result` с исходом `refused` и новой причиной `unattended`. В таблицу `audit_events` такой вызов не попадает: вторая запись на тот же вызов нарушила бы «ровно одну запись» (NFR-01) и могла бы удвоиться при повторе шага.

Выдача и отзыв — действия сотрудника, а не вызовы, и у отзыва записи истории нет вовсе. Поэтому каждое изменение списка пишет одну запись `audit_events` нового вида `conversation_grant` ([Contract Definitions](#contract-definitions)), как смена уровня расписания пишет `schedule_access`; тот вид не подходит, потому что его объект — расписание, а значения — уровни. Запись идёт в транзакции самого изменения, и ответ или отзыв, который список не изменил, её не пишет (AC-04.6).

#### KD-4: В ходе расписания бриф уходит без карточки, а запись решает уровень доступа

Без карточки уходят бриф глубокого агента (карточка вида `AGENTS_BRIEF_CONFIRMATION`) и, при уровне `full`, изменяющие вызовы ([task-tracker design-server.md](../task-tracker/design-server.md), KD-10). Отправка без вопроса есть у дерева обучения (`ToolRunner.sendUnasked`): она умеет и внешний вызов, и вызов в коммите шага, поэтому бриф и MCP-вызов идут ею, а не новым путём. При уровне `read` изменяющий вызов закрывается отказом без вопроса. Бриф узнаётся по виду своей карточки, который уже пересекает границу с вебом; отдельный признак в объявлении инструмента отвергнут как опция ради одного инструмента.

#### KD-5: Вызов провайдера не повторяется, ошибка разбирается в причину

Решение владельца (PRD, Constraints): любой сбой провайдера заканчивает вызов после первого запроса — у `ModelClient.generate` и пачки `AgentsEmbeddings` нет циклов повторов. Ошибку в причину, которую видит сотрудник, разбирают `classifyRejection`, причины `provider_*`, `chatReason` и тело ответа в логе ([model-providers/design-core.md](../model-providers/design-core.md), «Как разбирается ошибка провайдера»). Повтор одного «перегруженного» ответа отвергнут: владелец выбрал простоту, а сотрудник продолжает работу следующим сообщением (`agent-platform` FR-09).

#### KD-6: Ответвление до сообщения — тот же маршрут с границей или с правкой сообщения

`POST /api/threads/:threadId/fork` получает необязательное тело с одним из двух полей. Боковой чат передаёт `throughSeq` — сообщение, по которое ответвление наследует историю включительно. Правка передаёт `edit` — номер исправляемого сообщения и новый текст: ответвление наследует всё, что стоит в истории перед этим сообщением, и сразу получает исправленный текст вместо него. Правка называет само исправляемое сообщение, а не запись перед ним: перед сообщением может стоять результат вызова или событие сбоя, и веб не должен знать служебные записи истории. Правка первого сообщения не наследует ничего: исправленный текст становится первой записью `task` ответвления, без которой корня беседы не бывает. Ответвление до сообщения не копирует список задач и `last_input_tokens` (готовый режим `copyHistory` без `withTasks`): они отражают конец исходной беседы, а не границу. Отдельный маршрут правки отвергнут: правка — это ответвление с границей плюс отправка, и второй путь создания ответвления дублировал бы первый.

#### KD-7: Состояние беседы выводится при чтении списка, отметку «прочитано до» ставит веб

Состояние не хранится: список выводит его на каждую страницу одним запросом по id её бесед — открытый вопрос в дереве, работа корня и агентов, последний ответ и последний сбой, стоящий после отметки «прочитано до», в истории корня, — и чистой функцией рядом с `chatStatus` ([pure-decision.md](../../code-system/patterns/pure-decision.md)). Хранится только отметка «прочитано до» — новое поле `seen_through_seq` корневой строки `conversations`, номер последней прочитанной записи истории корня. Её поднимает отдельный маршрут, который веб зовёт, когда показывает записи открытой беседы, поэтому «пока беседа открыта, новые ответы прочитаны» держит веб, а сервер только не даёт отметке уменьшиться. Отметка как побочный эффект чтения истории отвергнута: чтение истории повторяется на каждом обновлении ленты, и GET с записью труднее понять и проверить.

#### KD-8: Пару в разрешение беседы добавляет ответ на карточке, убирает маршрут отзыва, а отправка вызова список не меняет

Пара попадает в список той же транзакцией, что закрывает карточку третьим ответом. Если бы её добавляла отправка, вызов, который идёт во время отзыва, вернул бы отозванное разрешение (AC-04.4). Подтверждённый вызов отправляется по своему решению и несёт отметку беседы, есть ли пара в списке к этому моменту или уже нет. Повторный ответ на закрытую карточку ничего не даёт: разрешение выдаёт только ответ, который её закрыл.

Список приходит в `ConversationView`, а не отдельным чтением: веб уже перечитывает этот вид по живому событию `summary`, а сбой чтения списка становится ошибкой всего вида и не выглядит как «разрешений нет» (AC-18.4). Отзыв — отдельный маршрут, потому что ни один маршрут беседы пару не принимает. Пара идёт в теле, как место и архив беседы: имя инструмента задаёт чужой сервер, а имя `..` браузер схлопывает в пути даже закодированным. Тело и ответы `POST /api/decisions/:decisionId` прежние, поэтому карточка в вебе работает без изменений.

## Terms

- **Пара** — «MCP-сервер + инструмент», `{server, tool}`; единица разрешения беседы.
- **Ход расписания** — шаги агентов беседы, на которых действует разрешение расписания ([personal-assistant design-core.md](../personal-assistant/design-core.md), KD-13).
- **Запись решения** — запись истории `tool_decision`: подтверждён ли вызов и чьим разрешением.
- **Граница ответвления** — номер `seq` последней записи истории источника, которую наследует ответвление.
- **Отметка «прочитано до»** — номер `seq` последней записи истории корня, которую сотрудник видел.

## Part

- **Prerequisite ADRs**: [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база, репозитории в `packages/db`, модули NestJS), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс исполняет шаги, объект агента живёт один шаг).
- **Новый ADR не нужен**: место записи пары и маршрут отзыва (KD-8) меняются без переноса данных и действуют только внутри этой фичи.

**Out of scope**

- Планировщик (`ScheduleTriggersService`) не меняется: он отправляет сообщение с отметкой.
- Порядок проверок шага до карточки не меняется: права и схема аргументов идут первыми.
- Карточки обычной беседы, правила отказа в ответвлении (`ForkRefusalReason`) и копия истории целиком остаются как есть.
- Экраны дерева агентов над полем ввода, `@`, «отправить позже» и «в основной чат» (FR-09, FR-10, FR-12, FR-13) берут нужное из существующих контрактов: дерево агентов и решения в `ConversationView`, отправку `POST /api/threads/:threadId/messages`, создание расписания `POST /api/schedules`.
- Блок разрешений в «Обзоре» (FR-18) строит фича `feed-widgets`; эта часть даёт ему список и отзыв ([Contract Definitions](#contract-definitions)).

**Constraints**

- PoC без обратной совместимости.
- Новых таблиц, настроек и переменных окружения нет: два поля лежат на корневой строке беседы (KD-2, KD-7).
- Каждый запрос к таблицам — в репозиториях `packages/db`; правило вызова и состояние беседы — чистые функции; сервисы — injectable NestJS.
- Список бесед держит цель проекта: 200 бесед, p95 не больше 300 мс (`project-context`). Страница добавляет один запрос на 20 строк, без запросов на строку; цель проверяет существующий тест производительности списка.
- Логи идут через логгер `common` с id вызова, агента, корня, расписания и пары; секретов в них нет. Ответ на карточке и отзыв пишут по одной записи: сотрудник, беседа, пара и изменился ли список.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| ветка подтверждения в `runToolStep` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | перед карточкой зовёт правило вызова (KD-1, KD-4) |
| правило вызова с подтверждением | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | искали в `packages/agents/src/tools/calls/call-rule.ts`, `call-check.ts`, `ToolRunner`: правила по происхождению хода нет |
| `History` | — | extended | чтение сообщений хода |
| `CallRecords` | — | extended | запись решения с `grant`; список разрешений не трогает (KD-8) |
| `interruptedResults` (`tools/calls/call-records.ts`) | — | extended | вызов с намерением `tool_sent` закрывается «неизвестно» с текстом о потерянном ответе (FR-01) |
| `ToolRunner.sendUnasked` | — | reused | отправка без вопроса с отметкой разрешения |
| `BaseAgent` | — | extended | свойство `@Inject` с `SchedulesRepository` |
| `ControlOperations.resolveConfirmation` | — | extended | третий ответ: проверка, что карточка — MCP-инструмента; ответ, пара беседы, запись аудита и сигнал — одна транзакция (KD-8) |
| порт `ACCESS_AUDIT`, `AuditLog` | — | extended | вид `conversation_grant`; через порт он пишется в открытой транзакции, как `mcp_token_changed` (KD-3) |
| `signalConversation` | — | reused | событие `summary` о выдаче и отзыве |
| `ToolRegistry.displays` | — | reused | названия инструментов списка из сохранённых списков серверов, без вызова сервера |
| `ConversationCopies.fork`, `copyHistory` | — | extended | граница и сообщение (KD-6) |
| `MessagesRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | сообщения хода |
| `ConversationsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | добавить и убрать пару беседы — оба метода говорят, изменилась ли строка; поднять отметку; `stateFacts` — факты состояния страницы, с последним ответом или сбоем, одним запросом |
| `SchedulesRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | reused | `findOwned` отдаёт уровень доступа |
| состояние беседы | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | рядом с `chatStatus`; искали `chatStatus`, `forkRefusal`, `AgentView.status`: ни одно не знает «прочитано» |
| `ConversationsService`, `ThreadsController` | — | extended | состояние в списке, отметка и список разрешений в виде беседы, маршруты отметки и отзыва разрешения, тело ответвления |
| `ModelClient`, `AgentsEmbeddings`, `provider-rejection.ts` | — | extended | один запрос без повторов, разбор ошибки в причину (KD-5) |

## Acceptance Criteria

### FR-01: Потерянный ответ на вызов

- From the PRD: AC-01.1. Поведение уже в коде: шаг закрывает вызов в состоянии `sending` исходом «неизвестно» с текстом о потерянном ответе (`ANSWER_LOST_TEXT` в `tools/calls/call-records.ts`), а интеграционный тест INT-3 E в `packages/agents/test/agent-platform-agents.int.e2e-spec.ts` проверяет, что вызов не ушёл второй раз и модель видит этот текст.
- Прерывание, остановка и копия ответвления закрывают вызов с намерением `tool_sent` тем же исходом «неизвестно» и тем же текстом о потерянном ответе, что и шаг после рестарта: этот исход даёт `interruptedEnding` в `tools/calls/call-records.ts`.

### FR-02: Сбой провайдера без повторов

- From the PRD: AC-02.1.
- Служба эмбеддингов на сбой провайдера отвечает «недоступно» с причиной после одного запроса пачки.

### FR-03: Ход расписания без карточек

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5.

### FR-04: Разрешение беседы

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7.
- Ответвление беседы с разрешением показывает карточку на тот же инструмент.
- Третий ответ на карточке, которая не принадлежит изменяющему MCP-инструменту, отвечает 400 `VALIDATION_FAILED`, и карточка остаётся открытой.
- Третий ответ на уже закрытой карточке отвечает `already_resolved` и разрешения не даёт.
- Отзыв пары, которой в списке нет, отвечает 204 и не пишет ни аудита, ни живого события.
- Выдача и отзыв, изменившие список, шлют событие `summary` этой беседы, в том числе когда карточка принадлежит сабагенту.

### FR-05: Ответвление до сообщения

- From the PRD: AC-05.1, AC-05.2.
- Правка первого сообщения создаёт ответвление, чья история начинается исправленным текстом, и агент на него отвечает.
- Граница бокового чата не на сообщении беседы и правка не сообщения сотрудника отвечают 400 `VALIDATION_FAILED`, и ничего не создаётся.

### FR-06: Состояние беседы и отметка «прочитано»

- From the PRD: AC-06.1, AC-06.2.
- Ответ, пришедший, пока беседа открыта, состояния «новый ответ» не даёт после того, как веб отметил показанные записи.

## Design

### Architecture (C1–C4)

Контейнеры не меняются: веб, api с пакетами в одном процессе, Postgres, MCP-серверы и провайдеры моделей. Меняются компоненты внутри api.

#### C3 · Components: api

**api — ход расписания доходит до записи**

```mermaid
---
title: "C3 · Components — api: запись в ходе расписания"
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
    @keyframes lit_c3s{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3s{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ наступил срок расписания"])
    subgraph api["api"]
        trig["1 · ScheduleTriggersService<br/>срабатывание"]
        send["2 · ConversationsService<br/>отправка в беседу"]
        step["3 · шаг инструментов<br/>вызов ждёт решения"]
        rule["4 · правило вызова<br/>чистая функция"]
    end
    db[("Postgres<br/>история, расписания, беседы")]
    mcp(["MCP-сервер"])
    entry --> trig
    trig e1@-->|"инструкция с отметкой"| send
    send e2@-->|"сообщение с отметкой"| db
    step e3@-->|"сообщения хода, разрешение"| db
    db e4@-->|"отметка и доступ"| step
    step e5@-->|"факты вызова"| rule
    rule e6@-->|"отправить или отказать"| step
    step -->|"разрешённый вызов"| mcp
    db ~~~ mcp
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 3
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3s 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3s 7.2s linear 6s infinite
    class entry entry
    class trig,send,mcp unchanged
    class db changed
    class step changed
    class rule new
    class api frame
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`ScheduleTriggersService` и `ConversationsService.send` не меняются: они кладут сообщение с отметкой расписания в историю корня. Когда вызову нужна карточка, а решения нет, шаг инструментов читает сообщения хода через `History` (KD-1) и, по отметке расписания, строку расписания через `SchedulesRepository.findOwned` или корневую строку беседы через `ConversationsRepository`. Правило вызова — чистая функция ([pure-decision.md](../../code-system/patterns/pure-decision.md)) — решает по уже прочитанному; runtime будит шаг, как всегда. Postgres красный, потому что у `conversations` появляются поля (Data Model). Тот же путь проходит вызов в обычной беседе: шаг читает разрешение беседы вместо уровня расписания.

**api — разрешение беседы: выдача, чтение, отзыв**

```mermaid
---
title: "C3 · Components — api: разрешение беседы"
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
flowchart LR
    entry(["▶ сотрудник"])
    subgraph api["api"]
        ctl["AgentControlService<br/>ответ на карточке"]
        conv["ConversationsService<br/>вид беседы и отзыв"]
        step["шаг инструментов<br/>вызов ждёт решения"]
        reg["ToolRegistry<br/>названия инструментов"]
        live["поток событий"]
    end
    db[("Postgres<br/>разрешения, аудит")]
    entry -->|"разрешить в беседе"| ctl
    entry -->|"открыть, отозвать"| conv
    ctl g1@-->|"добавить пару"| db
    conv g2@-->|"убрать пару"| db
    db g3@-->|"список пар"| conv
    db g4@-->|"список пар"| step
    conv -->|"пары списка"| reg
    ctl -->|"summary"| live
    conv -->|"summary"| live
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:4 3
    classDef write stroke:#f4a5a5,stroke-width:2px
    classDef read stroke:#9ec1f7,stroke-width:2px
    class entry entry
    class ctl,conv,step changed
    class reg,live,db unchanged
    class api frame
    class g1,g2 write
    class g3,g4 read
```

Список меняют два места, и оба пишут аудит и событие только вместе с изменением списка. Шаг инструментов его только читает: и для корня, и для сабагента — у корня дерева, поэтому отзыв видят все агенты беседы.

#### How the call rule works

Правило решает судьбу вызова, которому нужна карточка и у которого ещё нет решения сотрудника. Дерево обучения сюда не доходит: оно отправляет вызов без вопроса раньше.

```mermaid
---
title: "Правило вызова, которому нужна карточка"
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
    entry(["▶ вызову нужна карточка,<br/>решения нет"])
    turn{"действует разрешение<br/>расписания?"}
    sched{"у расписания<br/>уровень full?"}
    brief{"карточка брифа<br/>глубокого агента?"}
    sendS["отправить без карточки<br/>отметка расписания"]
    refusal["отказ unattended<br/>без вопроса"]
    conv{"MCP-пара в разрешении<br/>беседы?"}
    sendC["отправить без карточки<br/>отметка беседы"]
    card["карточка"]
    entry --> turn
    turn -->|"да"| sched
    sched -->|"да"| sendS
    sched -->|"нет"| brief
    brief -->|"да"| sendS
    brief -->|"нет"| refusal
    turn -->|"нет"| conv
    conv -->|"да"| sendC
    conv -->|"нет"| card
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class turn,sched,brief,sendS,refusal,conv,sendC new
    class card unchanged
```

Права по ролям срабатывают раньше правила, поэтому разрешение не обходит отнятое право (AC-03.4). Карточку строит инструмент (`ToolRunner.confirmationRequest`) до правила: проверка брифа перед карточкой может отказать сама, а содержимое карточки уходит в отправку без вопроса как подтверждённое, так же как у дерева обучения. Разрешить в беседе можно только пару MCP-инструмента: у `run_code`, скрипта и записи библиотеки пары нет, поэтому в обычной беседе они всегда идут в карточку. Правило отдаёт отметку разрешения — расписания с его id или беседы, — и намерение вызова пишет её в запись решения; список разрешений намерение не меняет (KD-8). Каждый вызов одного ответа модели читает список заново, поэтому отзыв посреди шага действует уже на следующий вызов этого шага. Отказ `unattended` закрывает вызов, и модель читает объяснение: подтвердить некому, закончи без этой записи и скажи в ответе, что она требует разрешения владельца.

#### How the fork boundary works

Ответвление наследует историю источника по границу включительно. У бокового чата граница — сообщение `throughSeq`: запись `task`, `user_message` или ответ модели без вызовов инструментов в истории корня источника. У правки граница — запись прямо перед исправляемым сообщением `edit.seq`, которое должно быть записью `task` или `user_message` без отметки расписания; правка первого сообщения не наследует ничего. Любой другой номер — ошибка запроса.

```mermaid
---
title: "Граница ответвления: боковой чат и правка"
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
flowchart LR
    q1["вопрос 1"]
    a1["ответ 1"]
    q2["вопрос 2"]
    a2["ответ 2"]
    aside["боковой чат у ответа 1<br/>вопрос 1, ответ 1"]
    edit2["правка вопроса 2<br/>вопрос 1, ответ 1, новый текст"]
    edit1["правка вопроса 1<br/>только новый текст"]
    q1 --> a1 --> q2 --> a2
    a1 -.->|"throughSeq"| aside
    q2 -.->|"edit.seq"| edit2
    q1 -.->|"edit.seq"| edit1
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class q1,a1,q2,a2 unchanged
    class aside,edit2,edit1 new
```

Граница правки может прийти на служебную запись — результат вызова перед сообщением, доставленным посреди хода, или событие сбоя. Вызов, который на границе ещё открыт, копия закрывает исходом «прервано» или «неизвестно», как и копия целиком. Отказ ответвления решается по текущему дереву источника, а не по границе, поэтому правила отказа те же (AC-05.2).

#### How the conversation state works

Список бесед выводит одно состояние на беседу из четырёх фактов о ней: открыт ли вопрос где-то в её дереве, работает ли корень или кто-то из её агентов, какая последняя запись ответа и какая запись сбоя после отметки есть в истории корня и где отметка «прочитано до».

```mermaid
---
title: "Состояние беседы в списке"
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
    entry(["▶ строка страницы списка"])
    question{"в дереве открыт<br/>вопрос?"}
    waiting["ждёт вас"]
    busy{"корень отвечает или<br/>агент работает?"}
    working["работает"]
    last{"после отметки «прочитано»<br/>последним был"}
    failed["сбой"]
    answer["новый ответ"]
    none["без метки"]
    entry --> question
    question -->|"да"| waiting
    question -->|"нет"| busy
    busy -->|"да"| working
    busy -->|"нет"| last
    last -->|"сбой"| failed
    last -->|"ответ"| answer
    last -->|"ничего"| none
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    class entry entry
    class question,waiting,busy,working,last,failed,answer,none new
```

Открытый вопрос — незаконченная задача-вопрос с корнем этой беседы: так карточка сабагента делает беседу «ждёт вас», хотя корень при этом «работает» (AC-06.2). «Работает» — корень не ждёт сообщения и не закончен, или под ним есть незаконченная задача; это те же факты дерева, по которым ответвление отказывает (`answering`, `tasks_running`). Ответ — запись `model_answer` без вызовов инструментов, сбой — запись `event` со значением `failed`; из них берётся последняя с номером больше отметки. Поэтому сбой, после которого сотрудник продолжил беседу и получил ответ, показывается как «новый ответ», а прочитанный сбой метки не даёт.

### Runtime Flows

#### Flow 1: ход расписания доходит до записи

**Starts when:** наступает срок расписания или владелец нажимает «Запустить сейчас», for AC-03.1, AC-03.2, AC-03.3, AC-03.4

```mermaid
---
title: "Flow 1 · запись в ходе расписания"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,10.0%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,10.0%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f1 10.8s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_f1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_f1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:lit_f1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    box api
        participant Trig as ScheduleTriggersService
        participant Conv as ConversationsService
        participant Step as шаг инструментов
    end
    participant DB@{ "type": "database" } as Postgres
    participant MCP as MCP-сервер
    participant Model as модель
    Trig->>Conv: инструкция с отметкой расписания
    Conv->>DB: сообщение в историю корня
    Note over Conv,DB: user_message или task с полем schedule
    Conv-->>Trig: сообщение принято
    Step->>DB: сообщения хода и уровень расписания
    Note over Step,DB: отметка расписания и access
    alt уровень full
        Note over Step,DB: tool_decision с grant расписания и tool_sent до отправки
        Step->>MCP: вызов инструмента
        MCP-->>Step: результат
        Note over Step,DB: tool_result вызова
        Step->>Model: результат вызова
    else бриф глубокого агента
        Note over Step,DB: tool_decision с grant расписания, старт глубокого агента
        Step->>Model: глубокий агент стартовал
    else любая другая запись
        Note over Step,DB: tool_result refused с причиной unattended
        Step->>Model: подтвердить некому, скажи в ответе
    end
```

Отметку расписания пишет в историю действие планировщика. Решение, его отметка и намерение `tool_sent` коммитятся до отправки, поэтому разрешённый вызов после рестарта не уходит второй раз, а заканчивается по FR-01. Если владелец отнял право на инструмент, вызов отклоняется по правам до этой развилки, причиной `no_access` и записью `access_denied`, как в чате (AC-03.4).

#### Flow 2: разрешение беседы с карточки

**Starts when:** сотрудник отвечает на карточку изменяющего MCP-инструмента «разрешить в этой беседе», for AC-04.1, AC-04.2, AC-04.4, AC-04.5, AC-04.6

```mermaid
---
title: "Flow 2 · разрешение беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2{0%,9.0%{stroke:#991b1b;stroke-width:6px}10.0%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f2{0%,9.0%{stroke:#1d4ed8;stroke-width:6px}10.0%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f2 12.0s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f2 12.0s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f2 12.0s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f2 12.0s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f2 12.0s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f2 12.0s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_f2 12.0s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f2 12.0s linear 8.4s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_f2 12.0s linear 9.6s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_f2 12.0s linear 10.8s infinite}
---
sequenceDiagram
    participant Web as веб
    box api
        participant Ctl as AgentControlService
        participant Step as шаг инструментов
    end
    participant DB@{ "type": "database" } as Postgres
    participant MCP as MCP-сервер
    Web->>Ctl: POST decisions с allowInConversation
    alt карточка не изменяющего MCP-инструмента
        Ctl-->>Web: 400 VALIDATION_FAILED
    else карточка MCP-инструмента
        Ctl->>DB: ответ на вопрос и пара беседы
        Note over Ctl,DB: результат вопроса, пара в granted_tools корня, аудит conversation_grant и сигнал summary одной транзакцией
        Ctl-->>Web: resolved
        Step->>DB: решение и намерение вызова
        Note over Step,DB: tool_decision с grant беседы и tool_sent до отправки
        Step->>MCP: вызов инструмента
        MCP-->>Step: результат
        Step->>DB: следующий вызов той же пары, разрешение беседы
        Note over Step,DB: пара есть, tool_decision с grant беседы без карточки
        Step->>MCP: вызов инструмента
        MCP-->>Step: результат
    end
```

Разрешение действует с момента ответа: его видят и агенты беседы, чьи шаги идут в это время. Пара берётся из самой карточки, а беседа — корень дерева её вопроса, поэтому карточка сабагента разрешает пару всей беседе. Список разрешения — множество: когда пара в нём уже есть, вызов выполняется, а аудита и события нет. Разрешение остаётся и тогда, когда сам подтверждённый вызов не выполнился: ход прервали или право на инструмент отняли. Вызовы того же ответа модели, стоявшие после открытой карточки, идут в следующем шаге и уже видят разрешение. Другой инструмент и та же пара в другой беседе или в ответвлении разрешения не находят и получают карточку (AC-04.2).

#### Flow 3: правка сообщения через ответвление

**Starts when:** веб отправляет исправленный текст сообщения, for AC-05.1, AC-05.2; боковой чат — тот же поток с `throughSeq` и без сообщения

```mermaid
---
title: "Flow 3 · ответвление до сообщения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f3{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f3{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f3 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f3 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f3 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f3 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f3 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f3 8.4s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_f3 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant Web as веб
    box api
        participant Conv as ConversationsService
        participant Copies as ConversationCopies
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Conv: POST fork с edit
    alt edit не на сообщении сотрудника или дерево не свободно
        Conv-->>Web: 400 VALIDATION_FAILED или 409 FORK_REFUSED
    else можно ответвить
        Conv->>Copies: ответвить перед сообщением с новым текстом
        Copies->>DB: новый корень и копия по границу
        Note over Copies,DB: записи 2 … перед edit.seq, событие forked, отметка «прочитано» на последней записи
        Copies->>DB: исправленное сообщение ответвлению
        Note over Copies,DB: user_message без отметки расписания, корень будет отвечать
        Copies-->>Conv: id ответвления
        Conv-->>Web: 201 ThreadSummary ответвления
    end
```

Ответвление и сообщение создаются вместе: либо есть ответвление с исправленным сообщением, либо нет ничего. Чип записи в сообщении проверяется до создания, по правилу отправки. При правке первого сообщения копии нет: исправленный текст становится первой записью `task` ответвления, и корень отвечает на него, как новая беседа на первое сообщение. Ответвление до сообщения не копирует список задач и `last_input_tokens` (KD-6); ответвление целиком копирует их.

#### Flow 4: состояние в списке и отметка «прочитано»

**Starts when:** сотрудник открывает беседу или загружает список бесед, for AC-06.1, AC-06.2

```mermaid
---
title: "Flow 4 · отметка «прочитано» и список"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f4{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f4{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f4 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f4 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f4 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f4 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f4 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f4 9.6s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f4 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f4 9.6s linear 8.4s infinite}
---
sequenceDiagram
    participant Web as веб
    box api
        participant Conv as ConversationsService
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Conv: GET history беседы
    Conv-->>Web: ConversationView с seenThroughSeq
    Web->>Conv: PUT seen с номером последней показанной записи
    Conv->>DB: поднять отметку корня
    Note over Conv,DB: seen_through_seq не уменьшается и не выходит за последнюю запись
    Conv-->>Web: 204
    Web->>Conv: GET threads
    Conv->>DB: страница бесед и их состояния одним запросом
    Note over Conv,DB: вопрос в дереве, работа, последний ответ или сбой, отметка
    Conv-->>Web: страница со state у каждой беседы
```

Разделитель перед первым непрочитанным веб ставит по `seenThroughSeq`, полученному до своей отметки. Пока беседа открыта, веб отмечает каждую новую показанную запись, поэтому ответ в открытой беседе не становится «новым». Отметку видят все устройства: она в строке беседы.

#### Flow 5: отзыв разрешения беседы

**Starts when:** владелец беседы отзывает пару, for AC-04.3, AC-04.4, AC-04.6, AC-04.7

```mermaid
---
title: "Flow 5 · отзыв разрешения беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
sequenceDiagram
    participant Web as веб
    box api
        participant Conv as ConversationsService
        participant Step as шаг инструментов
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Conv: POST granted-tools/revoke с парой
    alt беседы нет или она чужая
        Conv-->>Web: 404 THREAD_NOT_FOUND
    else беседа сотрудника
        Conv->>DB: убрать пару из разрешения
        Note over Conv,DB: пара была — granted_tools без неё, аудит conversation_grant и сигнал summary одной транзакцией
        Conv-->>Web: 204
        Step->>DB: следующий вызов пары, разрешение беседы
        Note over Step,DB: пары нет, открыт вопрос, вызов не отправлен
        Web->>Conv: GET history по событию
        Conv-->>Web: ConversationView с карточкой и grantedTools без пары
    end
```

Отзыв не ищет и не останавливает вызовы. Вызов, у которого уже есть решение сотрудника или для которого шаг уже прочитал разрешение, выполняется и список не меняет (AC-04.4). Карточка, открытая до отзыва, остаётся открытой, и третий ответ на ней снова добавляет пару (AC-04.5). Второй отзыв той же пары, например из другой вкладки, строку не меняет и отвечает тем же 204.

### Contract Definitions

Все маршруты — под `/api`, за `SessionGuard`; чужая беседа, расписание или решение отвечают так же, как отсутствующие.

- **`POST /api/decisions/:decisionId`** — тело `DecisionRequest` несёт необязательное поле `allowInConversation`: `true` вместе с `approve: true` выполняет вызов и разрешает его пару беседе. Допустимо только для карточки вида `AGENTS_TOOL_CONFIRMATION` с непустым `server`; иначе, и вместе с `approve: false`, — 400 `VALIDATION_FAILED`. Остальные ответы: `resolved`, `already_resolved`, 404 `DECISION_NOT_FOUND`. Пару разрешает только ответ `resolved`; после `already_resolved` список прежний.
- **`POST /api/threads/:threadId/granted-tools/revoke`** — тело `ToolPair`, `{server, tool}`: убирает пару из разрешений беседы. Возвращает 204 без тела, в том числе когда пары в списке нет. Ошибки: 400 `VALIDATION_FAILED` — `server` или `tool` нет или они пусты; 404 `THREAD_NOT_FOUND` — беседы нет, она удалена или чужая.
- **`POST /api/threads/:threadId/fork`** — тело `ForkRequest`, необязательное, не больше одного из полей `throughSeq` и `edit`. Без полей ответвляет беседу целиком. С `throughSeq` ответвление наследует историю по это сообщение включительно. С `edit` — `{seq, text, recordId?}` — ответвление наследует историю перед сообщением `seq`, получает `text` (с чипом `recordId`, как у отправки) сообщением сотрудника вместо него, и агент отвечает. Возвращает 201 `ThreadSummary` ответвления; `forkedFrom.throughSeq` — последняя унаследованная запись, `0` у правки первого сообщения. Ошибки: 400 `VALIDATION_FAILED` — оба поля сразу, `throughSeq` не на сообщении или `edit.seq` не на сообщении сотрудника, в том числе на сообщении с отметкой расписания; 409 `FORK_REFUSED` с причинами `ForkRefusalReason`; 409 `START_REFUSED` и ошибки чипа — как у отправки сообщения; 404 `THREAD_NOT_FOUND`.
- **`PUT /api/threads/:threadId/seen`** — тело `{throughSeq?}`, целое не меньше 0: поднимает отметку «прочитано до» корня беседы, без `throughSeq` — до последней записи беседы. Отметка не уменьшается, а номер больше последней записи истории становится номером последней записи. Возвращает 204. Ошибки: 400 `VALIDATION_FAILED`, 404 `THREAD_NOT_FOUND`.
- **`GET /api/threads`** — каждая беседа страницы — `ThreadSummary` с полем `state`.
- **`GET /api/threads/:threadId/history`** — `ConversationView` несёт поле `seenThroughSeq`: отметка «прочитано до» на момент чтения. У решения в `decisions` поле `resolution` несёт `allowInConversation`: `true`, когда ответ был «разрешить в этой беседе», иначе поля нет. Значение берётся из ответа на вопрос, где сервер его уже хранит, поэтому новой записи не нужно; по нему карточка после перечитывания показывает итог «Разрешено в этой беседе». Поле `grantedTools` — массив `GrantedTool` в порядке выдачи, пустой, когда беседе ничего не разрешено. Если список или названия прочитать не удалось, ошибкой отвечает весь запрос.
- **Событие `change` вида `summary`** потока `GET /api/events` — беседе выдали разрешение или его отозвали; `threadId` — id беседы и тогда, когда карточка принадлежит сабагенту. Веб по нему перечитывает `ConversationView`.
- **Запись `audit_events` вида `conversation_grant`** — одна на каждое изменение списка: `actor` — id сотрудника, `object_type` — `conversation`, `object_id` — id беседы, `at` — время. У выдачи `outcome` — `granted`, `before` — `null`, `after` — `{server, tool}`; у отзыва `outcome` — `revoked`, `before` — `{server, tool}`, `after` — `null`.
- **Причина отказа вызова** — `ToolRefusalReason` содержит значение `unattended`: вызов в ходе расписания, который некому подтвердить. Веб показывает его в блоке вызова, как остальные причины.

**ToolPair**

- `server` — имя MCP-сервера.
- `tool` — имя инструмента на сервере.

**GrantedTool** (элемент `grantedTools`) — поля `ToolPair` и:

- `title` — название инструмента, которое дал сервер; `null`, когда названия нет или инструмента либо сервера больше нет в реестре. Такая пара остаётся в списке, и её можно отозвать. Выключенный инструмент приходит с названием.

**ConversationState** (поле `state` строки списка)

- `waiting_for_you` — в дереве беседы открыт вопрос сотруднику.
- `working` — корень отвечает или работает агент под ним.
- `new_answer` — после отметки «прочитано» последним пришёл ответ.
- `failed` — после отметки «прочитано» последним был сбой.
- `null` — беседа прочитана и ничего не делает.

### Data Model

Два поля на корневой строке беседы; своих таблиц и CHECK-ограничений нет.

| Строка | Поле | Что хранит | Кто пишет |
|---|---|---|---|
| `conversations`, корень | `granted_tools` | пары, разрешённые беседе; по умолчанию пусто | третий ответ на карточке и маршрут отзыва |
| `conversations`, корень | `seen_through_seq` | номер последней прочитанной записи истории корня; по умолчанию 0 | маршрут отметки и создание ответвления |

Запись решения `tool_decision` в истории (jsonb) несёт необязательное поле `grant`: `{kind: 'schedule', scheduleId}` или `{kind: 'conversation'}`. Выдача и отзыв ложатся в существующие колонки `audit_events` ([Contract Definitions](#contract-definitions)). Ответвление начинает с пустым `granted_tools` и с отметкой «прочитано» на своей последней записи в момент создания.

## Test Strategy

Проверки встают в существующие наборы тестов тех же областей; новых наборов нет. UC-9 и UC-12 — интеграционные и e2e: выдача и отзыв живут в транзакции и маршруте. По правилу корневого [CLAUDE.md](../../../CLAUDE.md), «Tests», их пишут после проверки владельца в браузере. Из чистых функций они касаются только правила вызова, и его проверяет существующий табличный тест `tools/calls/call-rule.spec.ts`.

- **UC-1: потерянный ответ после рестарта** — covers AC-01.1
  - Given: агент отправил изменяющий вызов, намерение записано.
  - When: шаг теряется до ответа и продолжается после рестарта; в другом случае ход прерывают после отправки, до ответа.
  - Then: вызов не отправлен второй раз, исход «неизвестно», модель видит текст о потерянном ответе в обоих случаях. Рестарт проверяет существующий INT-3 E; прерывание добавляется к нему тем же сценарием.
- **UC-2: сбой провайдера — один запрос** — covers AC-02.1
  - Given: провайдер отвечает 503, 529, 429, 408 или обрывом сети.
  - When: агент вызывает модель или служба эмбеддингов шлёт пачку.
  - Then: провайдер получил ровно один запрос, причина — `provider_unavailable`, ход закончился сбоем. То, что следующее сообщение продолжает беседу, уже проверяют тесты `agent-platform` FR-09.
- **UC-3: ход расписания делает разрешённую запись** — covers AC-03.1
  - Given: у расписания Ани уровень `full`; у Ани есть право на изменяющий инструмент `backoffice`.
  - When: наступает срок, затем Аня нажимает «Запустить сейчас»; скриптовая модель вызывает этот инструмент.
  - Then: оба вызова отправлены на сервер без карточки, у их записи решения отметка этого расписания.
- **UC-4: ход расписания не делает неразрешённое** — covers AC-03.2
  - Given: у расписания уровень `read`.
  - When: скриптовая модель в ходе расписания вызывает изменяющий инструмент и `run_code` с записью.
  - Then: оба вызова закрыты отказом `unattended`, вопросов в дереве нет, ход закончился ответом, сервер не получил ни одного изменяющего вызова. `run_code` представляет все изменяющие вызовы без пары: изменяющий скрипт и запись библиотеки идут тем же путём. Все ветки правила проверяет табличный тест `packages/agents/src/tools/calls/call-rule.spec.ts`.
- **UC-5: бриф без карточки** — covers AC-03.3
  - Given: ход расписания.
  - When: модель отправляет бриф глубокому агенту.
  - Then: вопроса нет, глубокий агент стартовал.
- **UC-6: право отнято** — covers AC-03.4
  - Given: у расписания уровень `full`, право на инструмент у Ани отнято.
  - When: ход расписания вызывает инструмент.
  - Then: отказ `no_access` и запись `access_denied`, как в чате.
- **UC-7: владелец написал в беседу расписания** — covers AC-03.5
  - Given: беседа расписания «эта беседа» с уровнем `full`.
  - When: Аня пишет в беседу, и ход вызывает изменяющий инструмент; затем наступает срок, пока беседа ждёт решения.
  - Then: открыта карточка; сообщение расписания стоит в очереди и ответом на карточку не становится. Сам ход задачи по времени карточку не открывает.
- **UC-9: разрешение беседы** — covers AC-04.1, AC-04.2
  - Given: карточка изменяющего MCP-вызова в беседе Ани.
  - When: Аня отвечает «разрешить в этой беседе»; модель вызывает ту же пару, другой инструмент; Аня ответвляет беседу и вызывает ту же пару там; Аня шлёт третий ответ на карточку брифа.
  - Then: оба вызова пары ушли, у обоих отметка беседы; другой инструмент и ответвление получили карточку; третий ответ на карточку брифа — 400. Решение Бориса по карточке Ани — 404.
- **UC-10: ответвление до сообщения и правка** — covers AC-05.1, AC-05.2
  - Given: беседа Ани из шести сообщений.
  - When: Аня ответвляет до третьего; правит первое сообщение; правит сообщение, доставленное посреди хода; ответвляет, пока агент отвечает; Борис ответвляет беседу Ани до сообщения.
  - Then: в первом ответвлении три сообщения, исходная не изменилась; во втором история начинается исправленным текстом и агент на него ответил; в третьем унаследовано всё перед исправленным сообщением, затем исправленный текст; четвёртое — 409 `answering`; у Бориса — 404.
- **UC-11: состояния и отметка** — covers AC-06.1, AC-06.2
  - Given: у Ани беседа с законченным ответом, беседа с карточкой сабагента и беседа, где агент работает.
  - When: Аня читает список; отмечает первую беседу прочитанной из второго сеанса; Борис ставит отметку в беседу Ани.
  - Then: состояния `new_answer`, `waiting_for_you`, `working`; после отметки у первой беседы `state` — `null`; у Бориса — 404. Порядок состояний и прочитанный сбой проверяет табличный тест чистой функции, цель 300 мс — существующий тест производительности списка.
- **UC-12: отзыв разрешения** — covers AC-04.3, AC-04.4, AC-04.6, AC-04.7
  - Given: Аня ответила на карточку «разрешить в этой беседе», а шаг ещё не отправил подтверждённый вызов.
  - When: Борис читает беседу Ани и отзывает её пару; Аня отзывает пару дважды; шаг продолжается, и модель снова вызывает ту же пару — в корне и в сабагенте.
  - Then: Борис оба раза получил 404, и разрешение Ани не изменилось; подтверждённый вызов ушёл с отметкой беседы, а список остался пустым; оба следующих вызова открыли карточки; в `audit_events` одна запись `granted` и одна `revoked` с сотрудником, беседой и парой.

## Security Considerations

- **Authentication & Authorization**: шаг читает расписание только по паре «id отметки + владелец вызова», поэтому чужая отметка ничего не разрешает. Разрешение беседы лежит на корне дерева вызова и доступно только его агентам; список читает и отзывает только владелец беседы, а выдаёт только его ответ на его же карточке. Права по ролям проверяются на каждом вызове до разрешения. Новые и изменённые маршруты отвечают на чужой объект как на отсутствующий (NFR-02).
- **Input Validation**: тела проверяют схемы `@overture-os/contracts`; контроль решений — вид карточки для третьего ответа; разрешаемая пара берётся из карточки, а не из тела запроса; ответвление — что граница указывает на сообщение.
- **Sensitive Data Handling**: логи шага пишут id вызова, агента, корня, расписания, пару, вид разрешения и причину отказа; аргументы вызова логируются, токены и ключи — никогда.

## Risks and Mitigation

- **Разрешённая запись повторяется в каждом срабатывании** — среднее влияние, средняя вероятность. Полный доступ ставит только форма с согласием, у каждого такого вызова отметка в записи решения.
- **Модель не говорит в ответе, что запись не сделана** — низкое влияние. Отказ `unattended` виден в блоке вызова и в истории беседы.
- **Короткая перегрузка провайдера обрывает долгий ход** — среднее влияние. Владелец принял эту цену; сотрудник продолжает следующим сообщением.
- **Ответвление до сообщения начинает без списка задач** — низкое влияние. Модель видит историю до границы и может завести задачи снова; копия задач после границы противоречила бы этой истории.
- **Запрос состояний замедляет список** — низкое влияние. Один запрос на страницу из 20 бесед по первичным ключам истории и дерева; цель проверяет существующий тест производительности.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-27 | Первая версия |
| 1.1 | 2026-11-27 | `resolution.allowInConversation` в решениях `ConversationView`; находка I004 принята как есть — исполнителю нужны пути и список тестов; расширение FR-01 на прерывание, остановку и копию ответвления остаётся |
| 1.2 | 2026-11-27 | По коду: `ANSWER_LOST_TEXT` и `interruptedEnding` в `tools/call-records.ts`, `provider-rejection.ts`, 400 третьего ответа в `AgentControlService`, `stateFacts`, `SendGrant` правила, отказ правки сообщения расписания, `tools/call-rule.spec.ts`; два принятых владельцем риска |
| 1.3 | 2026-11-30 | Решение владельца: зависимости агента — свойства `@Inject` класса `BaseAgent`, объект агента живёт один шаг |
| 1.4 | 2026-12-06 | Чистка от устаревших описаний |
| 1.5 | 2026-12-23 | Список и отзыв разрешений беседы: пару пишет ответ на карточке, а не отправка; `grantedTools`, маршрут отзыва, запись аудита `conversation_grant`, событие `summary` (KD-2, KD-3, новый KD-8, FR-04, C3, Flow 2, новый Flow 5, Contract Definitions, Data Model, UC-12, Security). По коду: повтор вызова считается в пределах хода, путь к `call-rule` (Building-block Inventory, UC-4), необязательный `throughSeq` у `PUT seen` |
| 1.6 | 2026-12-26 | По коду: над полем ввода — дерево агентов |
| 1.7 | 2026-12-30 | Ход расписания определяет разрешение по ходу и у сабагентов (personal-assistant design-core, KD-13), а не последнее сообщение беседы (Overview, KD-1, C3, правило вызова, Flow 1, Risks) |
| 1.8 | 2026-12-30 | Состояние беседы берёт только сбой после отметки «прочитано до» (KD-7); разрешение расписания у сабагента снимает сообщение сотрудника на пути от корня до него (personal-assistant design-core, KD-13), поэтому такого риска нет (Risks) |
| 1.9 | 2026-12-30 | Правила повтора вызова нет; ответвление делает `ConversationCopies` (Flow 3) |
| 1.10 | 2026-12-31 | Уровень доступа берётся у задачи (Overview, KD-2, KD-4); UC-7 без ссылки на сценарий расписаний |
| 1.11 | 2026-12-31 | По коду: пути `call-rule.ts` и `call-records.ts` |
