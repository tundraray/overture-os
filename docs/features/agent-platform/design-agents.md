# Платформа агентов — Design Document — agents

**Status:** На утверждении · **Date:** 2026-11-21 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-runtime.md](./design-runtime.md#contract-definitions)

## Snapshot

**Overview.** Эта часть делает агента: модель с промптом и инструментами, у которой есть своя сессия в базе и родитель. Агент — задача runtime одного из трёх типов: `chat` у корня беседы, `agent` у агента и сабагента, `deep_agent` у глубокого агента. Каждый его шаг делает одно из двух: вызывает модель один раз или исполняет инструменты, которые модель попросила в последнем ответе; после каждого шага история агента сохранена. Поэтому сообщение работающему агенту встаёт в историю сразу после результата инструмента, прерывание отменяет только текущий шаг, а рестарт теряет не больше одного шага. Агент запускает агента встроенным инструментом и сразу получает его id; ребёнок заканчивает, когда отвечает необрезанным текстом без вызовов, и этот текст уходит родителю как отчёт через очередь runtime. Инструменты внешних систем приходят с MCP-серверов, которых администратор зарегистрировал в реестре; читающий исполняется сразу, а любой другой ждёт подтверждения сотрудника через вопрос runtime. Что запускается, задаёт неизменяемая версия агента: беседа запуска ссылается на неё (Terms, «Версия»).

- **Не меняется**: контракты runtime — часть их только потребляет. Беседа — корневая сессия этой части ([design-chat.md](./design-chat.md), KD-1).
- **Biggest risk**: Haiku не удерживает цикл агента и плохо делегирует ([Risks and Mitigation](#risks-and-mitigation)).
- **Open questions**: нет.

### Key Decisions

#### KD-1: Шаг агента — либо один вызов модели, либо исполнение вызовов одного ответа

Шаг модели собирает историю, вызывает модель и сохраняет ответ вместе с открытыми вызовами инструментов. Следующий шаг исполняет эти вызовы по порядку и сохраняет их результаты. Ответ модели сохранён до того, как начались инструменты, поэтому прерванный или потерянный шаг инструментов оставляет в истории видимые открытые вызовы, а не пропавший ответ. Сообщения, которые runtime отдаёт в начале шага, шаг модели ставит в историю перед вызовом модели, а шаг инструментов — после результатов своих вызовов. Так сообщение всегда стоит сразу за результатом инструмента (AC-07.1). Шаг, который не закрыл все вызовы ответа (остановился на подтверждении или исполнил подтверждённый вызов, а следующие ещё открыты), тоже пишет сообщения после своих результатов; `ModelClient`, собирая сообщения провайдера, ставит такие сообщения после последнего результата этого ответа, поэтому пара «вызов — результат», которую требует провайдер, не разрывается. Шаг сжатия пишет сообщения после сводки, а шаг, который падает по пределу ходов, — перед событием сбоя: модель увидит их после продолжения.

Не взяты: модель и инструменты в одном шаге — прерывание теряло бы ответ модели вместе с вызовами.

#### KD-2: Ход кончается ответом без вызовов инструментов

Если модель ответила текстом без вызовов, ход окончен. Исключение — обрезанный ответ: беседа сама продолжает его, а дочерний агент не сдаёт его отчётом ([agent-harness design-core.md, KD-3](../agent-harness/design-core.md#kd-3-обрезку-видит-modelclient-по-причине-завершения-сабагент-пишет-отчёт-заново-а-беседа-продолжает-ответ)). Корневая сессия (беседа) после этого ждёт сообщений. Дочерний агент без незаконченных детей завершается, и этот текст становится его отчётом. Дочерний агент, у которого дети ещё работают, ждёт их уведомлений, а его текст остаётся промежуточной репликой. Отдельного инструмента «finish» и форм результата нет: Haiku надёжнее заканчивает ход текстом, чем вызовом формы. Ответ без текста и без вызовов там, где агенту нужен ответ, ход не заканчивает, а даёт сбой `empty_answer` ([agent-harness design-core.md, KD-9](../agent-harness/design-core.md#kd-9-пустой-ответ-модели--сбой-empty_answer-а-не-конец-хода)).

#### KD-3: Прерывание работающего агента приходит сообщением `interrupt`

Операция прерывания вызывает `tasks.interrupt` runtime с сообщением вида `interrupt` с пустыми данными. Исключение — агент, который ждёт ответа сотрудника на свой запрос (`waiting` с причиной `children` и открытым вопросом в его поддереве): он останавливается с поддеревом, как по кнопке «Остановить» (Flow 7), а его открытый запрос закрывается без ответа, ответ — `interrupted`. По контракту runtime `tasks.interrupt` принимает необязательное сообщение с теми же полями, что `inbox.enqueue` ([design-runtime.md](./design-runtime.md#contract-definitions)). Шаг, который получил такое сообщение, закрывает все открытые вызовы с исходом «прервано» (вызов в `sending` — «исход неизвестен», а запуск кода — «прервано») и пишет событие `interrupted`. Модель из-за прерывания не вызывается: если в шаге нет других сообщений, шаг ставит сессии отметку «прерван» и ждёт, а сообщения, которые уже стояли в очереди, шаг берёт вместе с `interrupt` и продолжает с ними. Новое сообщение сотрудника, пока агент работает, идёт обычным `send`. Только так шаг отличает прерывание от рестарта: после рестарта открытые читающие вызовы исполняются заново, а после прерывания — нет. Статус «Прерван» виден сразу после команды: пока шаг не взял сообщение, его выводят из ждущего сообщения `interrupt`, а потом — из отметки. Отметку снимает первый шаг, который доставил сообщение другого вида.

Не взято: прерывание runtime без сообщения — следующий шаг видит только признак потерянной попытки и не знает, что это было.

#### KD-4: Инструмент с подтверждением ждёт ответа на вопрос runtime, а перед отправкой пишет намерение

MCP-инструмент читающий, только если сервер в `tools/list` пометил его `readOnlyHint: true`; любой другой изменяющий (FR-11). MCP разрешает это поле, по умолчанию оно `false`, и считать его можно только у доверенного сервера — серверы регистрирует администратор в реестре, поэтому они доверенные ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-1; [MCP — Tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools), [MCP — ToolAnnotations](https://modelcontextprotocol.io/specification/2025-06-18/schema#toolannotations); поле есть в установленном `@modelcontextprotocol/client` 2.4.0). Изменяющий вызов останавливает шаг вопросом `effects.ask` с исходом `wait`, и тот же коммит дописывает в историю запись `tool_confirmation`. После подтверждения следующий шаг дописывает решение и намерение `tool_sent`, коммитит их через `guard` и только потом зовёт сервер. Потерянный после намерения шаг даёт вызову исход «исход неизвестен», и вызов не повторяется (AC-01.2). Тот же механизм «инструмент с подтверждением» открыт для инструментов верхних частей. Инструмент может решать по аргументам, нужно ли подтверждение: так изменяющий запуск `run_code` ждёт решения, а читающий — нет ([design-code-execution.md](../code-execution/design-code-execution.md), KD-4).

#### KD-5: MCP-инструменты вызываются прямо из шага, вне транзакции

Шаг инструментов зовёт MCP-сервер сам, вне транзакции: вызов MCP дочерней задачей был бы лишним шагом и лишним ожиданием.

Серверы и их списки инструментов лежат в реестре в базе, каждый вызов открывает своё соединение Streamable HTTP с общим токеном сервера или токеном аккаунта сотрудника ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-1–KD-3, KD-5). Права на пару «сервер — инструмент» отвечает порт `AccessGate` и при сборке набора инструментов, и перед каждым вызовом ([design-access.md](../enterprise-access/design-access.md), KD-1, KD-2).

#### KD-6: Обёртка модели — Mastra `Agent` на вызов без повторов и без счёта токенов до вызова

`ModelClient` строит на каждый вызов новый Mastra `Agent` без памяти и хранилища и зовёт `stream` с `maxSteps: 1`; инструменты передаются через `createTool` без `execute`, поэтому Mastra их не исполняет. MCP-схемы входят как JSON Schema: тип `inputSchema` у `createTool` в установленном `@mastra/core` 1.80 принимает `JSONSchema7` (`@mastra/schema-compat` 1.3.17, `dist/schema.types.d.ts`). Обёртка передаёт сигнал отмены и не повторяет вызов после сбоя провайдера. Сжатие (KD-7) берёт размер из `usage` прошлого вызова. Каждая оплачиваемая попытка — строка журнала токенов runtime.

Модель, метку кеша и подключение обёртка берёт у адаптера вида провайдера и из реестра провайдеров в базе ([model-providers/design-core.md](../model-providers/design-core.md), KD-2, KD-3; [ADR-0019](../../adr/ADR-0019-model-provider-registry-in-agents.md)), id модели — `<провайдер>/<модель>` ([ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md)). Перед первой попыткой она спрашивает `AccessGate.model`; цена строки журнала приходит с разрешением ([design-access.md](../enterprise-access/design-access.md), KD-3, KD-4).

#### KD-7: Ответвление ссылается на историю родителя, а сжатие — запись-сводка в той же истории

Ответвление хранит ссылку «сессия родителя и номер последней записи до вызова запуска»: история родителя только дописывается, поэтому ссылка не устаревает, и копии нет (FR-25). Сжатие (FR-27) — шаг, который вызывает модель с просьбой о сводке и пишет запись `compaction`; модель дальше видит сводку и записи после неё, а сотрудник читает всю историю. Сжатие запускается, когда входные токены прошлого вызова модели достигли порога модели следующего вызова: 90% её окна из каталога или 200 000 токенов, когда окна нет ([context-window/design-core.md](../context-window/design-core.md), KD-3).

## Terms

- **Шаг модели** и **шаг инструментов** — два вида шага агента (KD-1).
- **Открытый вызов** — вызов инструмента из ответа модели, у которого ещё нет результата.
- **Записи вызова** — записи истории о судьбе одного вызова с его `callId`: запрос подтверждения, решение сотрудника, намерение и закрывающий результат. Состояние вызова нигде не хранится — его выводят из этих записей.
- **Намерение** — запись `tool_sent` перед вызовом с подтверждением; через `guard` runtime она коммитится до отправки.
- **Инструмент с подтверждением** — инструмент, который исполняется только после решения сотрудника: изменяющий MCP-инструмент, изменяющий запуск `run_code` или инструмент верхней части.
- **Событие истории** — запись в истории о смене состояния без реплики модели: прерван, остановлен, продолжен, сжат, сбой.
- **Версия** — неизменяемая версия агента (`agent_versions`), с которой стартовал запуск: промпт, инструменты, серверы, кого он может запустить, модель и предел ходов. Беседа запуска ссылается на неё (`conversations.agent_version_id`), и шаг строит из неё определение запуска одной чистой функцией ([immutable-versions.md](../../code-system/patterns/immutable-versions.md)).
- **Список запуска** — агенты, которых описание инструмента старта называет: у корня — записи, которые чат может предложить, у агента — записи из его `agents` ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md), KD-4). Запуск по имени список не ограничивает ([data-model/design-agents.md](../data-model/design-agents.md), KD-5).

## Part

- **Part**: `agents` — вторая часть Delivery Parts в PRD.
- **Covers**: FR-03–FR-13, FR-25, FR-27; NFR-01 и NFR-04 в доле агента; NFR-06 и NFR-07.
- **Depends on**: [design-runtime.md, Contract Definitions](./design-runtime.md#contract-definitions) — `RuntimeModule`, `TaskHandler`, `StepContext`, `StepResult`, `tasks` (с `answer`), `inbox`, `effects.ask`, `TaskEndHooks`, `ledger`, логгер `packages/common`.
- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md) (Postgres — единственный владелец состояния, Mastra без durability), [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md) (Drizzle, миграции вперёд), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md) в части правил пакетов. Код следует и более поздним решениям: [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md) (реестр MCP), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) (`AccessGate` и каталог моделей), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md) (беседа на неизменной версии агента), [ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md) и [ADR-0019](../../adr/ADR-0019-model-provider-registry-in-agents.md) (id модели и реестр провайдеров).
- **Sibling parts**: `chat` (беседа как корневая сессия, стриминг, API для веба), `web`.

**Out of scope**

- Стриминг по токенам и HTTP API для веба — часть `chat`. Эта часть даёт корневую сессию, которая ведёт себя как агент, и единственное место вызова модели, куда `chat` добавил стриминг. Главный чат — агент по умолчанию с ключом `chat` из миграции встроенных строк ([data-model/design-agents.md](../data-model/design-agents.md), KD-4).
- Агенты и их версии (`agents`, `agent_versions`) — [data-model/design-agents.md](../data-model/design-agents.md); библиотека и список чата — фича `custom-agents`; права, роли и квоты — [design-access.md](../enterprise-access/design-access.md); реестр MCP-серверов, транспорт и аккаунты сотрудников — [design-mcp-connect.md](../enterprise-access/design-mcp-connect.md); провайдеры моделей и эмбеддинги — [model-providers/design-core.md](../model-providers/design-core.md); `run_code` — [design-code-execution.md](../code-execution/design-code-execution.md).

**Constraints**

- Слои: `packages/agents` зависит только от `runtime`, `db`, `contracts`, `common` и `code-runner`; Mastra и пакеты AI SDK объявляет только он ([code system](../../code-system/README.md)).
- Всё состояние агента в таблицах `conversations` и `messages`, после каждого шага. В памяти процесса — реестр инструментов, открытые запросы подключения MCP-аккаунтов, обновления токенов в работе и объект агента на время одного шага ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)). Один вызов модели на шаг, без памяти, хранилища и цикла инструментов Mastra (KD-1, KD-6); каждый оплачиваемый вызов — строка журнала токенов runtime, месячные квоты проверяет `AccessGate` ([design-access.md](../enterprise-access/design-access.md), KD-5).
- Логирование через логгер `common`: каждый шаг, вызов модели и вызов инструмента с идентификаторами, без секретов ([logging.md](../../code-system/patterns/logging.md)).
- Тесты — немного и только критичное, модель подменяется на границе обёртки ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `AgentsModule` пакета, `parseAgentsConfig`, `AgentsModule` в `apps/api` | [composition-root.md](../../code-system/patterns/composition-root.md) | new | настройки разбирает пакет, а не `apps/api` |
| `AgentStepHandler` — классы `ChatAgent`, `Agent` и `DeepAgent` над общим `BaseAgent`, обработчики задач `chat`, `agent` и `deep_agent` | [step-handler.md](../../code-system/patterns/step-handler.md) | new — KD-1 | всё читать заново из базы каждый шаг |
| Репозитории `conversations`, `messages` и записей вызова | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | вызов — элемент `model_answer`; состояние выводит чистая функция `foldCalls` из записей вызова; запись в транзакции шага |
| `ModelClient` над Mastra | — | new — KD-6 | разбор ошибки провайдера; модель и подключение — адаптеры и реестр провайдеров ([model-providers/design-core.md](../model-providers/design-core.md), KD-2, KD-3) |
| Конверт данных `<data>` против инъекций | — | new | `DATA_PREAMBLE` и `envelope` |
| Правило языка ответа | — | new | `LANGUAGE_RULE`: `ModelClient` добавляет его к инструкциям каждого вызова агента рядом с `DATA_PREAMBLE`; агент отвечает на языке последнего сообщения сотрудника, а агент с поручением — на языке поручения, что бы ни было на другом языке в инструкциях, результатах инструментов и данных, если его явно не попросили о другом языке; поручения другим агентам он пишет на языке сотрудника |
| Встроенные инструменты и реестр инструментов | — | new | — |
| Изменяющий инструмент фикстуры | — | extended | `packages/mcp-fixture` получает `create_incident_note`; фикстура — HTTP-процесс ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-7) |

## Acceptance Criteria

### FR-03: Определение агента

- From the PRD: AC-03.1, AC-03.2. Определение агента — неизменная версия в `agent_versions`, и беседа запуска ссылается на неё ([custom-agents/prd.md](../custom-agents/prd.md) FR-12, FR-13; [data-model/design-agents.md](../data-model/design-agents.md), KD-6).
- Предел ходов считает вызовы модели с начала задания, кроме вызова сжатия, и обнуляется, когда агент закончил ход: сдал отчёт, упал, остановлен или прерван и ждёт сообщений; в корневой сессии он обнуляется ещё и с каждым доставленным сообщением сотрудника (DC-1).

### FR-04: Модель агента

- From the PRD: AC-04.1, AC-04.2, AC-04.3. Модель запуска — модель версии. Запуск отклоняется до создания агента, если модель сотруднику не подключена или не разрешена или её провайдер не готов (DC-2); правило старта — [custom-agents/design-runtime.md](../custom-agents/design-runtime.md), KD-2.

### FR-05, FR-06, FR-10: Запуск в фоне, отчёт, агент запускает агента

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-06.1, AC-06.2, AC-06.3, AC-10.1, AC-10.2, AC-10.3.
- Дочерний агент завершается необрезанным ответом без вызовов только без незаконченных детей; с ними он ждёт их уведомлений (DC-3).
- `start_agent` не запускает глубокого агента (`not_allowed`); любое другое имя запускает видимого агента или временного ([data-model/design-agents.md](../data-model/design-agents.md), KD-5).

### FR-07: Сообщение работающему агенту

- From the PRD: AC-07.1, AC-07.2, AC-07.3.

### FR-08, FR-09: Прерывание, остановка, продолжение, запуск с нуля

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4, AC-09.1, AC-09.2.
- После рестарта открытые читающие вызовы исполняются один раз заново, изменяющий вызов с намерением без результата получает исход «исход неизвестен» (DC-5). Запуск кода любого класса не исполняется заново: его исход — «прервано» ([design-code-execution.md](../code-execution/design-code-execution.md), KD-7).

### FR-11, FR-12: MCP и подтверждение

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-12.1, AC-12.2, AC-12.3, AC-12.4, AC-12.5; AC-01.2 в доле агента. Права на серверы и инструменты задаёт фича `enterprise-access` ([enterprise-access/prd.md](../enterprise-access/prd.md) FR-16–FR-18; [design-access.md](../enterprise-access/design-access.md), KD-1, KD-2).
- Вызов, которому отказано, не доходит до MCP-сервера, а в истории у него исход «отказ» и причина (DC-6).

### FR-13: История агента

- From the PRD: AC-13.1, AC-13.2, AC-13.3.

### FR-25, FR-27: Ответвление и сжатие

- From the PRD: AC-25.1, AC-27.1.

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — agents"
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
    @keyframes lit_ag2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ag2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сообщение или команда агенту"])
    subgraph aos["Overture OS"]
        api["api<br/>runtime и agents"]
        db[("Postgres<br/>задачи и сессии")]
    end
    mcp(["MCP-серверы<br/>Streamable HTTP"])
    llm(["Провайдеры моделей<br/>из реестра в базе"])
    entry --> api
    api e1@-->|"вызов модели"| llm
    api e2@-->|"вызов инструмента"| mcp
    api e3@-->|"шаг и история"| db
    db e4@-->|"история и события"| api
    style aos fill:none,stroke:#4b5563,stroke-dasharray:5 5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag2 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag2 4.8s linear 2.4s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ag2 4.8s linear 3.6s infinite
    class entry entry
    class api,db changed
    class llm,mcp unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r1
```

- `api` собирает `packages/agents` в `AgentsModule` и регистрирует обработчик `agent` в runtime до старта воркеров. HTTP-входов эта часть не добавляет: их даёт часть `chat`.
- `Postgres` хранит таблицы `conversations` и `messages`; схему создаёт базовая миграция пакета `db`.
- `MCP-серверы` зарегистрированы в реестре; каждый вызов открывает своё соединение ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-3). Тестовая фикстура — отдельный HTTP-процесс с изменяющим инструментом `create_incident_note`.
- Провайдеры моделей, их ключи и модели по умолчанию лежат в базе ([model-providers/design-core.md](../model-providers/design-core.md), KD-1, KD-5).

#### C3 · Components: api

**api — шаг агента**

```mermaid
---
title: "C3 · Components — api, шаг агента"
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
    @keyframes lit_ag3{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ag3{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ runtime отдаёт шаг"])
    subgraph api["api"]
        rt["runtime<br/>Dispatcher и TokenLedger"]
        h["1 · AgentStepHandler<br/>выбирает вид шага"]
        mc["2 · ModelClient<br/>один вызов через Mastra"]
        tr["3 · ToolRunner<br/>доступ и исполнение"]
        mcpc["4 · McpClient<br/>соединение на вызов"]
    end
    llm(["Провайдер модели"])
    mcp(["MCP-сервер"])
    db[("Postgres")]
    entry --> rt
    rt e1@-->|"контекст шага"| h
    h e2@-->|"история и инструменты"| mc
    mc e3@-->|"вызов модели"| llm
    mc e4@-->|"запись вызова"| rt
    h e5@-->|"открытые вызовы"| tr
    tr e6@-->|"MCP-вызов"| mcpc
    mcpc e7@-->|"tools/call"| mcp
    h e8@-->|"итог шага"| rt
    rt e9@-->|"одна транзакция"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ag3 10.8s linear 0s infinite
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 1.2s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 2.4s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 3.6s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 4.8s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 6s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 7.2s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 8.4s infinite
    classDef w8 stroke:#f4a5a5,stroke-width:2px,animation:lit_ag3 10.8s linear 9.6s infinite
    class entry entry
    class rt,llm,db,mcp unchanged
    class h,mc,tr,mcpc new
    class e1 r1
    class e2 w1
    class e3 w2
    class e4 w3
    class e5 w4
    class e6 w5
    class e7 w6
    class e8 w7
    class e9 w8
```

- `AgentStepHandler` — это класс агента (`BaseAgent` и его наследники в `packages/agents/src/agent/` и `deep/`). `AgentFactory` на каждом шаге строит объект класса по типу задачи, и объект живёт один шаг ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)). В начале шага объект входит в свою сессию по id задачи и восстанавливает контекст из строки сессии и журнала, выбирает вид шага по правилу ниже и возвращает runtime итог с записями истории. Права, инструменты сессии и список записей он тоже читает в начале шага.
- `ModelClient` превращает историю в сообщения провайдера, оборачивает данные инструментов, детей и родителя в конверт `<data>`, принимает вердикт `AccessGate.model` от шага, вызывает модель через Mastra и пишет строку журнала токенов через `ledger.record` (KD-6).
- `ToolRunner` проверяет вызов (инструмент в наборе, право на пару «сервер — инструмент» у `AccessGate`, аргументы встроенного инструмента), решает, нужно ли подтверждение, и исполняет его: MCP, `run_code`, `list_agents` и `stop_agent` — вне транзакции, `start_agent` и `message_agent` — в транзакции итога шага через `effects`.
- `McpClient` на каждый вызов открывает соединение Streamable HTTP с токеном вызова и закрывает его после ответа; список инструментов сервера лежит в реестре в базе ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-2, KD-3).

#### Как шаг выбирает работу

Шаг сначала доставляет сообщения из контекста. Сообщение `interrupt` закрывает открытые вызовы исходом «прервано» (KD-3). Затем шаг идёт по схеме.

```mermaid
---
title: "Выбор вида шага агента"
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
    d1{"есть открытые вызовы?"}
    t["шаг инструментов<br/>итог continue"]
    d2{"вход прошлого вызова у порога?"}
    c["шаг сжатия<br/>итог continue"]
    d3{"предел ходов исчерпан?"}
    f["итог fail<br/>turn_limit"]
    m["шаг модели"]
    d4{"в ответе есть вызовы?"}
    e["конец хода<br/>отчёт, ожидание или continue"]
    d1 -->|"да"| t
    d1 -->|"нет"| d2
    d2 -->|"да"| c
    d2 -->|"нет"| d3
    d3 -->|"да"| f
    d3 -->|"нет"| m
    m --> d4
    d4 -->|"да: continue"| t
    d4 -->|"нет"| e
```

Конец хода (KD-2) выбирает итог так:

- непустой обрезанный ответ беседы, а также агента, которому некого ждать, — `continue` с уведомлением ([agent-harness design-core.md, KD-3](../agent-harness/design-core.md#kd-3-обрезку-видит-modelclient-по-причине-завершения-сабагент-пишет-отчёт-заново-а-беседа-продолжает-ответ));
- корневая сессия — `wait`;
- у агента есть незаконченные дети или недоставленное уведомление ребёнка — `wait`, уведомление его разбудит;
- иначе — `complete` с отчётом: текстом ответа.

Пустой ответ там, где агенту нужен ответ, вместо этого даёт `fail` с причиной `empty_answer` ([agent-harness design-core.md, KD-9](../agent-harness/design-core.md#kd-9-пустой-ответ-модели--сбой-empty_answer-а-не-конец-хода)).

Шаг инструментов исполняет открытые вызовы по порядку. Если очередной вызов требует подтверждения, а решения в контексте нет, шаг фиксирует уже готовые результаты, задаёт вопрос `effects.ask` и возвращает `wait`; остальные вызовы ждут следующего шага.

### Runtime Flows

Во всех потоках `agents` и `runtime` — пакеты внутри `api`; Postgres пишет только runtime в транзакции итога шага или своей операции.

#### Flow 1: Один ход агента

**Starts when:** задача агента готова к шагу, а последняя запись истории — доставленное сообщение или результат инструмента; for AC-03.1, AC-12.1, AC-13.1, AC-04.1.

```mermaid
---
title: "Один ход агента: шаг модели и шаг инструментов"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ga1 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_ga1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ga1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ga1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ga1 10.8s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_ga1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_ga1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_ga1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    autonumber
    participant M as Провайдер модели
    participant X as MCP-сервер
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    RT->>AG: шаг модели с ждавшими сообщениями
    AG->>M: промпт, история, инструменты сотрудника
    M-->>AG: текст и вызовы инструментов
    AG->>RT: ledger.record, модель и токены
    Note over RT,DB: строка журнала своей транзакцией
    AG->>RT: итог continue с записями
    Note over RT,DB: сообщения и ответ с его вызовами в истории, сигнал runtime_tree
    RT->>AG: шаг инструментов
    AG->>X: читающий вызов без вопроса
    X-->>AG: результат
    AG->>RT: итог continue с результатами
    Note over RT,DB: результаты вызовов, затем ждавшие сообщения
```

**Outcome:** в истории ответ модели и по записи результата на каждый вызов с временем, аргументами и исходом; у ответа ссылка на строку журнала токенов; модель вызова — модель сессии.

**Failure handling:**

- Инструмент вне набора, пара «сервер — инструмент» не разрешена сотруднику или аргументы встроенного инструмента не прошли схему → результат с исходом «отказ» и причиной (`tool_not_in_definition`, `no_access`, `invalid_arguments`); сервер не вызывается (AC-03.1, AC-11.3). У сервера с личным OAuth без аккаунта сотрудника вызов получает исход `auth_required` ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-5).
- MCP вернул `isError` → исход «ошибка инструмента»; пустой результат → «пустой результат»; обрыв, таймаут `MCP_CALL_TIMEOUT_MS` или ошибка протокола → «сбой связи»; агент продолжает (AC-11.2).
- Успешный результат MCP длиннее порога из настройки `tool_result_settings` → модель получает обёртку с размером, `callId` и превью, а весь текст лежит в `tool_results`; дочитать его модель может инструментами `read_tool_result` и `search_tool_result`. Каждый текст MCP, который получает модель, замаскирован.
- Провайдер ответил ошибкой → итог `fail` с причиной `model_error` или названной причиной провайдера `provider_*` ([model-providers/design-core.md](../model-providers/design-core.md), KD-2).
- `AccessGate` отказал в вызове модели (квота, модель не разрешена, сотрудник выключен) → модель не вызывается, итог `fail` с причиной отказа ([design-access.md](../enterprise-access/design-access.md), KD-5).
- Шаг потерян или отсечён → строка журнала остаётся, ответ модели не записан, и шаг выполняется заново (Flow 2 в `design-runtime.md`).

#### Flow 2: Запуск в фоне и отчёт родителю

**Starts when:** модель агента или беседы вызвала `start_agent`; for AC-05.1, AC-05.2, AC-05.3, AC-06.1, AC-06.2, AC-06.3, AC-10.1.

```mermaid
---
title: "Запуск в фоне и отчёт родителю"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ga2 8.4s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_ga2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ga2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ga2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ga2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ga2 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_ga2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    participant M as Провайдер модели
    box api
    participant P as agents, родитель
    participant K as agents, ребёнок
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    P->>RT: итог шага инструментов со spawn
    Note over RT,DB: задача ребёнка queued, сессия с заданием, результат start_agent с id агента
    RT->>K: первый шаг ребёнка
    K->>M: промпт версии и текст задания
    M-->>K: ответ без вызовов инструментов
    K->>RT: итог complete с отчётом
    Note over RT,DB: ребёнок completed, child_finished в очереди родителя, свободный родитель queued
    RT->>P: шаг родителя с уведомлением
    P->>M: история с отчётом ребёнка
```

**Outcome:** родитель получил результат `start_agent` с id агента в том же шаге и продолжил работу; история ребёнка начинается с задания; в истории родителя — запись отчёта с описанием агента, статусом, причиной, числом вызовов инструментов и длительностью.

**Failure handling:**

- Имя глубокого агента → `not_allowed`; модель не разрешена → отказ по модели; задача не создаётся (AC-10.2; [custom-agents/design-runtime.md](../custom-agents/design-runtime.md), KD-2; [data-model/design-agents.md](../data-model/design-agents.md), KD-5).
- Глубина ребёнка больше `AGENT_MAX_DEPTH` → отказ `depth_limit` (AC-10.3).
- Модель версии не подключена или не разрешена запускающему, её провайдер не готов или модель по умолчанию не выбрана → отказ `model_not_connected`, `model_not_allowed`, `provider_*` или `model_not_configured` (DC-2; [model-providers/design-core.md](../model-providers/design-core.md), KD-2, KD-5).
- Родитель занят → уведомление ждёт в его очереди и доставляется в начале следующего шага (AC-06.2); родитель ждёт решения → уведомление доставляется после решения.
- Ребёнок упал или остановлен → уведомление runtime со статусом и причиной; агент отображает его родителю той же записью отчёта без текста (AC-06.3).
- Агент упал, а его дети ещё работают → потребитель событий `agents` на `task.failed` агента вызывает для каждого незаконченного ребёнка тот же `tasks.stop`, что в Flow 7, и поддерево останавливается.

#### Flow 3: Сообщение занятому агенту

**Starts when:** сотрудник или родитель пишет агенту, пока тот исполняет инструмент; for AC-07.1, AC-07.2, AC-01.3.

```mermaid
---
title: "Сообщение занятому агенту"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga3{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ga3 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga3 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ga3 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ga3 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ga3 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ga3 9.6s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ga3 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_ga3 9.6s linear 8.4s infinite}
---
sequenceDiagram
    autonumber
    participant C as Вызывающий
    participant M as Провайдер модели
    participant X as MCP-сервер
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    AG->>X: вызов инструмента, шаг идёт
    C->>AG: сообщение агенту
    AG->>RT: inbox.enqueue вида user_message
    Note over RT,DB: pending, следующий номер в очереди агента
    AG-->>C: номер сообщения, ждёт доставки
    X-->>AG: результат
    AG->>RT: итог continue с результатом
    Note over RT,DB: результат в истории, сообщение ещё ждёт
    RT->>AG: шаг модели с сообщением
    AG->>M: история, где сообщение стоит за результатом
```

**Outcome:** в истории результат инструмента, сразу за ним сообщение, затем следующий ответ модели; несколько сообщений встают по порядку номеров. Ответ без вызовов (AC-07.3) — тот же путь: сообщение будит ждущую беседу или доставляется в начале следующего шага.

**Failure handling:**

- Агент ждёт подтверждения → сообщение ждёт до решения; модель видит его после последнего результата ответа (KD-1).
- Шаг потерян → сообщение не отмечено доставленным и придёт в повторном шаге один раз (runtime, Invariant 4).

#### Flow 4: Прерывание

**Starts when:** сотрудник прерывает агента; for AC-08.1, AC-08.2, NFR-01.

```mermaid
---
title: "Прерывание агента, который исполняет инструмент"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga4{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga4{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ga4 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga4 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ga4 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ga4 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ga4 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ga4 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_ga4 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    participant C as Вызывающий
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    C->>AG: прервать
    AG->>RT: tasks.interrupt с сообщением interrupt
    Note over RT,DB: queued, попытка шага недействительна, сообщение в очереди
    RT-->>AG: interrupted
    AG-->>C: прерван
    RT->>AG: сигнал interrupted шагу в работе
    Note over AG: MCP-вызов отменён сигналом, итог шага отвергнут
    RT->>AG: новый шаг с сообщением interrupt
    AG->>RT: итог шага
    Note over RT,DB: записи tool_result закрывают вызовы, событие interrupted, wait или continue с ждущими сообщениями
```

**Outcome:** статус «Прерван» виден сразу после команды. При пустой очереди после шага у сессии отметка «прерван», и задача ждёт сообщений. Если в очереди уже ждали сообщения, шаг берёт их вместе с `interrupt`: они стоят в истории после закрытых вызовов, и вызов модели идёт тем же шагом (AC-08.1). Новое сообщение во время работы агента идёт обычным `send` (Flow 3).

**Failure handling:**

- Агент закончен, свободен и ждёт сообщений или ждёт только своих сабагентов → `not_active`, ничего не меняется.
- Агент ждёт ответа сотрудника на свой запрос → шаг не идёт: агент останавливается с поддеревом, как по кнопке «Остановить» (Flow 7), а его открытый запрос закрывается без ответа, ответ `interrupted`, статус агента «Остановлен».
- Отсечённый шаг успел записать намерение изменяющего вызова → при закрытии такой вызов получает исход «исход неизвестен», а не «прервано».
- Отсечённый шаг модели успел зафиксироваться раньше прерывания → его новые вызовы открыты, и шаг с `interrupt` закрывает их исходом «прервано».

#### Flow 5: Изменяющее MCP-действие с подтверждением

**Starts when:** шаг инструментов дошёл до вызова инструмента с подтверждением; for AC-12.2, AC-12.3, AC-12.4, AC-12.5, AC-01.2, NFR-07.

```mermaid
---
title: "Изменяющее действие ждёт подтверждения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga5{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga5{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ga5 13.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga5 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ga5 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ga5 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ga5 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ga5 13.2s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ga5 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_ga5 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_ga5 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_ga5 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_ga5 13.2s linear 12s infinite}
---
sequenceDiagram
    autonumber
    participant C as Вызывающий
    participant X as MCP-сервер
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    RT->>AG: шаг инструментов, вызов изменяющий
    AG->>RT: итог wait и вопрос effects.ask: агент, инструмент, аргументы
    Note over RT,DB: запись tool_confirmation в истории, вопрос runtime.question waiting human, задача waiting children
    C->>AG: подтвердить запрос
    AG->>RT: tasks.answer
    Note over RT,DB: вопрос completed, задача queued
    RT-->>AG: answered
    AG-->>C: подтверждено
    RT->>AG: шаг с решением
    AG->>RT: guard, решение и намерение tool_sent
    Note over RT,DB: записи tool_decision и tool_sent закоммичены, попытка текущая
    AG->>X: изменяющий вызов, один раз
    X-->>AG: результат
    AG->>RT: итог continue с результатом
    Note over RT,DB: запись tool_result «успех» закрывает вызов, дальше следующие вызовы ответа
```

**Outcome:** до подтверждения MCP-сервер не получил ни одного вызова; после подтверждения он получил ровно один; агент продолжает. Беседа видит запрос агента любой глубины в поле `confirmations` результата `historyTree` (AC-17.3 части `chat`).

**Failure handling:**

- Сотрудник отклонил → вызов закрыт исходом «отклонено пользователем», сервер не вызывается, шаг идёт к следующему вызову (AC-12.4).
- Рестарт, пока запрос открыт → запрос и вызов ждут, подтвердить можно как раньше (AC-12.5).
- Шаг потерян после намерения → повторный шаг видит признак потери и намерение без результата и закрывает вызов исходом «исход неизвестен» без повтора (AC-01.2).
- `guard` ответил `fenced` (агента прервали или остановили) → вызов не отправляется.
- Право на пару «сервер — инструмент» отняли, пока запрос ждал → перед отправкой `AccessGate` отвечает отказом, и вызов закрыт исходом «отказ» с причиной `no_access` ([design-access.md](../enterprise-access/design-access.md), KD-1).
- Агента остановили, пока запрос открыт → runtime отменяет запрос, вызов закрыт исходом «прервано» (Flow 7).
- Повторное решение → `already_resolved`.

#### Flow 6: Продолжение законченного агента

**Starts when:** сотрудник или родитель пишет агенту в статусе «Завершён», «Сбой» или «Остановлен»; for AC-09.1, DC-1.

```mermaid
---
title: "Продолжение законченного агента с историей"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga6{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga6{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ga6 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga6 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ga6 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ga6 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ga6 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ga6 8.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_ga6 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    participant C as Вызывающий
    participant M as Провайдер модели
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    C->>AG: сообщение законченному агенту
    AG->>RT: inbox.enqueue с revive
    Note over RT,DB: completed становится queued
    AG-->>C: номер сообщения
    RT->>AG: шаг с сообщением
    AG->>M: вся прежняя история и новое сообщение
    M-->>AG: ответ без вызовов, новый отчёт
    AG->>RT: итог complete с новым отчётом
    Note over RT,DB: событие continued, счётчик ходов с нуля, второе уведомление родителю
```

**Outcome:** тот же id и та же сессия; история продолжается после прежнего отчёта; родитель получает второй отчёт.

**Failure handling:**

- Сообщение с `revive` пришло, пока агент делал последний шаг → по контракту runtime итог `complete` или `fail` всё равно заканчивает задачу: конечный статус, одно уведомление родителю. Затем задача возвращается в `queued` с этим сообщением, с тем же id и историей ([design-runtime.md](./design-runtime.md#contract-definitions)).

#### Flow 7: Остановка с потомками

**Starts when:** сотрудник или родитель останавливает агента; for AC-08.3, AC-08.4, AC-06.3.

```mermaid
---
title: "Остановка агента и его потомков"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ga7{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ga7{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ga7 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ga7 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ga7 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ga7 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ga7 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ga7 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ga7 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    participant C as Вызывающий
    box api
    participant AG as agents
    participant RT as runtime
    end
    participant DB@{ "type": "database" } as Postgres
    C->>AG: остановить агента
    AG->>RT: tasks.stop
    Note over RT,DB: агент, незаконченные потомки и их вопросы stopped, уведомления родителям
    RT-->>AG: остановленные задачи
    AG-->>C: список остановленных агентов
    RT->>AG: сигнал stopped шагам в работе
    Note over AG: вызовы модели и MCP отменены, итоги шагов отвергнуты
    C->>AG: window остановленного агента
    AG-->>C: записи, закрытые вызовы и событие stopped
```

**Outcome:** агент и все его незаконченные потомки остановлены одной командой runtime; новых вызовов модели и инструментов у них нет; родитель каждого получил уведомление со статусом. `agents` в этой операции ничего не пишет. Для остановленного агента `window` добавляет к сохранённым записям его открытые вызовы как закрытые и событие `stopped` — `stopped_with_parent`, если родителя остановила та же команда (у них одно время конца). Первый шаг после продолжения записывает эти записи в историю по-настоящему.

**Failure handling:**

- Вызов был в `sending`, когда агента остановили → он показан и записан с исходом «исход неизвестен», а не «прервано»: действие могло дойти до сервера.
- Агент ждал подтверждения → runtime отменил запрос, вызов закрыт исходом «прервано».
- Агент уже закончен → пустой список, ничего не меняется.

### Contract Definitions

Все операции принимают владельца (`ownerId`). Агент чужого владельца отвечает так же, как несуществующий: `AGENT_NOT_FOUND`. Владельца проверяет runtime в каждой операции, которую `agents` вызывает первой.

**Сборка**

- **`AgentsModule.forRootAsync(options)`** — модуль пакета над `DbModule` и `RuntimeModule`: разобранные настройки `AgentsConfig`, шов модели, порт `AccessGate` с хуком аудита и порт библиотеки `RecordLibrary`, которые привязывает `AgentsPortsModule` в `apps/api`. В `onModuleInit` регистрирует в runtime обработчики типов задач `chat`, `agent` и `deep_agent` (`AgentFactory.step`) и крючки конца и прерывания задачи. Отдаёт сервисы: `ToolRegistry`, операции ниже (`StartOperations`, `ControlOperations`, `ViewOperations`), `ConversationOperations`, а также сервисы более поздних фич, среди них `McpRegistry` и `McpAccounts` ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md#contract-definitions)), `AgentsProviders`, `AgentsEmbeddings` и `ModelClient` с `completeText` ([model-providers/design-core.md](../model-providers/design-core.md#contract-definitions)). Процедура старта `resolveStart` — [custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions).
- **`parseAgentsConfig(variables)`** — проверяет переменные из `Runtime settings`; неверное значение останавливает старт с именем переменной.
- **Закрытие реестра инструментов** — в `onApplicationBootstrap` пакет закрывает регистрацию инструментов (`ToolRegistry.seal`). Записи и их модели проверяет каждый старт, MCP-соединений пакет при старте не открывает.
- **Остановка** — только пишет лог: соединение MCP живёт один вызов, закрывать нечего.

**Определения агентов**

Старт выбирает версию агента в `agent_versions` от имени запускающего (`resolveStart`), а беседа запуска ссылается на неё; содержимое версии — по схеме вида агента ([data-model/design-agents.md](../data-model/design-agents.md), KD-1, KD-6; [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md)). Корень пишет `createAgent`, ребёнка — `startChild` ([agent-launch.md](../../code-system/patterns/agent-launch.md)). `general-purpose` и главный чат — агенты по умолчанию из миграции встроенных строк (там же, KD-4).

**Инструменты (`tools`)**

- **`register(tool)`** — добавляет инструмент верхней части в `onModuleInit`, до закрытия реестра. Инструмент задаёт `name`, `description`, zod-схему аргументов и один из двух способов исполнения. Внутри транзакции итога шага (`mode: 'in_commit'`) он транзакцию не получает — его записи сами входят в открытую транзакцию; он получает `effects` и помощник запуска дочернего агента и внешних вызовов не делает; запросы, которые нельзя делать при открытой транзакции, он делает в необязательном `prepare` до неё. Помощник берёт версию, задание, описание и ссылку ответвления, а владельца и родителя — от вызывающего агента, и возвращает `agentId` ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions)). Вне транзакции инструмент может звать внешнюю систему и получает сигнал отмены и `guard` шага. По желанию инструмент объявляет подтверждение: вид запроса, содержимое для сотрудника, признак, можно ли править аргументы, и условие, нужно ли подтверждение этому вызову. Признак `rootOnly` даёт инструмент только корню, `everySession` — каждой сессии.
- Встроенные инструменты пакета, имена для модели:
  - `start_agent` — аргументы `description` (несколько слов для списка и карточки), `agent`, `prompt`; `agent` — номер записи или `fork` ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions)). Запускает ребёнка в транзакции итога и возвращает `agentId` сразу. С `fork` ребёнок получает версию вызывающего и ссылку на его историю до текущего ответа (KD-7).
  - `message_agent` — `agentId`, `message`: кладёт сообщение потомку с `revive`, поэтому законченный потомок продолжает работу.
  - `list_agents` — потомки вызывающего: id, описание, имя запуска, модель, статус.
  - `stop_agent` — `agentId`: останавливает потомка и его потомков.
  - `read_tool_result` и `search_tool_result` есть в каждой сессии: страница и поиск по большому результату MCP своей сессии и своего владельца.
  - `run_code` есть в каждой сессии ([design-code-execution.md](../code-execution/design-code-execution.md), KD-3).
  - Цель `message_agent` и `stop_agent` — только потомок вызывающего; иначе отказ `unknown_agent`.
- MCP-инструмент виден модели под именем `mcp__<server>__<tool>`, с описанием и схемой сервера. В набор попадают инструменты включённых серверов версии, чью пару «сервер — инструмент» `AccessGate` разрешает владельцу; у сервера с личным OAuth — только при аккаунте владельца ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-2).

**Операции агентов** (`StartOperations`, `ControlOperations`, `ViewOperations`)

- **`start({ agentId?, ownerId, prompt, description, record? })`** — создаёт корень беседы из встроенной записи `chat`: задачу и сессию одной транзакцией. Детей создаёт только помощник запуска в транзакции итога шага. Возвращает `agentId`. Ошибки: `START_REFUSED` с причиной и моделью ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions)), `TASK_EXISTS` runtime для занятого `agentId`.
- **`send({ agentId, ownerId, text, record? })`** — сообщение сотрудника, вид `user_message`, с `revive`; `record` — чип сообщения. Возвращает `messageId`. Ошибки: `AGENT_NOT_FOUND`, `PAYLOAD_TOO_LARGE`.
- **`interrupt({ agentId, ownerId })`** — прерывание по KD-3; у агента, который ждёт ответа сотрудника на свой запрос, это остановка с поддеревом и закрытие запроса без ответа. Возвращает `interrupted` или `not_active`.
- **`stop({ agentId, ownerId })`** — `tasks.stop` и ничего больше. Возвращает список остановленных `agentId`, пустой для законченного агента. Закрытые вызовы и событие остановки показывает `window` (Flow 7).
- **`restart({ agentId, ownerId })`** — запуск с нуля законченного агента: новый агент с тем же заданием и родителем на версии, которую заново выбирает процедура старта (AC-09.2; [custom-agents/design-runtime.md](../custom-agents/design-runtime.md), KD-2). Возвращает новый `agentId`. Ошибки: `AGENT_NOT_FOUND`, `NOT_FINISHED`, `START_REFUSED`, `PARENT_FINISHED`.
- **`get(agentId, ownerId)`** — `AgentView`.
- **`list(rootId, ownerId)`** — все агенты дерева как `AgentView` в порядке создания; корень дерева тоже в списке.
- **`window({ agentId, ownerId, beforeSeq?, afterSeq?, limit })`** — окно истории по порядку, не больше `limit` (до 500) записей: страница после `afterSeq`, записи перед `beforeSeq` или, без обоих, последние. Возвращает `entries` и `hasOlder`; у остановленного агента — с выведенными записями остановки (Flow 7).
- **`historyTree(agentId, rootId, ownerId)`** один раз читает дерево владельца и возвращает агентов дерева (`agents`), фоновые скрипты выбранного агента (`scripts`) и запросы подтверждения всего дерева в любом статусе (`confirmations`). Каждый запрос содержит `decisionId`, `agentId`, описание агента, вид запроса, инструмент, сервер, аргументы, содержимое карточки, статус, решение, время. Источником служат задачи-вопросы `runtime.question` дерева. Вход задачи хранит запрос, итог — решение ([design-chat.md](./design-chat.md), KD-1).
- **`resolveConfirmation({ decisionId, ownerId, approve, args? })`** — решение сотрудника. `args` принимаются, только если инструмент разрешает правку. Решение — ответ на вопрос через `tasks.answer`. Возвращает `resolved` или `already_resolved`; ошибки `TASK_NOT_FOUND` runtime (вопроса нет, он чужой или удалён), `INVALID_ARGUMENTS`.
- Операции корневой сессии `ConversationOperations` (`root`, `titleRootIfEmpty`, `deleteRoot`) и запросы корней `ConversationsRepository` (`rootOwner`, `roots`, `updateRoot`) описаны в [design-chat.md](./design-chat.md#contract-definitions) (KD-1). `deleteRoot` одной транзакцией вызывает `tasks.deleteTree` runtime в этой транзакции и помечает корневую сессию удалённой; после неё операции агентов над деревом отвечают `AGENT_NOT_FOUND`, а операции корня беседы не видят.

**AgentView**

- `agentId`, `parentId`, `rootId`, `depth`, `description`, `model`, `createdAt`, `finishedAt`.
- `name` и `origin` — имя запуска и запись, с которой он стартовал ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions)).
- `status` — `working`, `awaiting_confirmation`, `interrupted`, `completed`, `failed`, `stopped` (метки MC-3, отображение — в State Transitions).
- `failureReason` — при `failed`: значение `AgentFailureReasonSchema` (`turn_limit`, `model_error`, `empty_answer` — [пустой ответ модели](../agent-harness/design-core.md#kd-9-пустой-ответ-модели--сбой-empty_answer-а-не-конец-хода), `answer_limit` — [предел ответа исчерпан до первого текста или вызова](../agent-harness/design-core.md#kd-3-обрезку-видит-modelclient-по-причине-завершения-сабагент-пишет-отчёт-заново-а-беседа-продолжает-ответ), причины провайдера `provider_*` и отказы `AccessGate`) или причина runtime (`handler_error`, `step_timeout`, `recovery_exhausted`, `invalid_step_result`).
- `forkedFrom` — при ответвлении: `agentId` родителя и `throughSeq`; историю до этого номера читают у родителя.

**HistoryEntry** — запись истории: `seq`, `kind`, `createdAt` и содержимое вида.

- `task` — текст задания; первая собственная запись.
- `user_message` — текст сотрудника; `agent_message` — текст и `agentId` родителя. У `task` корня и у `user_message` есть чип записи `record` ([custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions)).
- `child_report` — `agentId`, описание, статус, причина, текст отчёта или его нет, число вызовов инструментов, длительность.
- `model_answer` — текст и вызовы инструментов этого ответа.
- `tool_result` — результат одного вызова: `callId`, инструмент, сервер, аргументы, исход, причина отказа, модель отказа `refusalDetail`, текст результата, время начала и конца; у `run_code` ещё вывод скрипта ([design-code-execution.md](../code-execution/design-code-execution.md#contract-definitions)).
- `notice` — сообщение кода модели.
- `event` — `interrupted`, `stopped`, `stopped_with_parent`, `continued`, `failed` с причиной, `compacted`, `compaction_failed`, `forked`; у каждого события обязательное поле `model` — модель упавшего вызова у `failed`; у `failed` сбоя, который записал runtime, и у остальных событий — `null` ([turn-context design-server.md, KD-8](../turn-context/design-server.md#kd-8-событие-истории-называет-модель-вызова-и-блок-ошибки-берёт-её-из-события-failed)).
- `compaction` — сводка и номер последней записи, которую она заменяет для модели.

Исходы вызова (`ToolOutcome`): `success`, `empty`, `tool_error`, `transport_failure`, `refused`, `rejected`, `interrupted`, `unknown`, `auth_required` (у сервера с личным OAuth нет аккаунта сотрудника или токен отвергнут — [design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-5). Каждый вызов в `model_answer` несёт состояние: открытый — `requested`, `awaiting_confirmation` или `sending`, закрытый — `done`. `window` выводит состояние из записей вызова, а сами записи `tool_confirmation`, `tool_decision` и `tool_sent` в страницы не попадают.

**Сообщения и события**

- Виды сообщений очереди: `user_message` (сотрудник), `agent_message` (родитель), `interrupt` (прерывание, без данных) и `child_finished` runtime. В историю они встают с тегом источника; данные родителя и детей модель видит в конверте `<data>`.
- Вид запроса решения: `agents.tool_confirmation`; вид запроса инструмента верхней части задаёт сама часть.
- История пишется только в коммите шага, а коммит шлёт сигнал `runtime_tree` с id корня; по нему веб перечитывает вид.

**Error handling**

- `AGENT_NOT_FOUND` — агента нет или он чужой.
- `START_REFUSED` — процедура старта отказала записи; причина и модель — в [custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions). Выключенный владелец даёт `OwnerDisabledError`.
- `DEPTH_LIMIT` — помощник запуска получил ребёнка глубже `AGENT_MAX_DEPTH`; `start_agent` отказывает раньше причиной `depth_limit`.
- `not_active` — прерывание законченного агента, свободного агента, который ждёт сообщений, или агента, который ждёт только своих сабагентов.
- `NOT_FINISHED` — запуск с нуля работающего агента.
- `INVALID_ARGUMENTS` — правка аргументов, которую инструмент не разрешает или которая не прошла его схему.
- `PARENT_FINISHED`, `PAYLOAD_TOO_LARGE`, `TASK_NOT_FOUND`, `TASK_EXISTS` — из runtime без изменений.
- Причины отказа в результате вызова — `ToolRefusalReasonSchema`. Этой части принадлежат `tool_not_in_definition`, `no_access`, `not_allowed`, `depth_limit`, `unknown_agent`, `invalid_arguments`. Остальные добавили более поздние фичи: `record_unavailable`, `run_limit`, `read_only`, `shared` и отказы старта по модели и провайдеру — [custom-agents/design-runtime.md](../custom-agents/design-runtime.md#contract-definitions) и [model-providers/design-core.md](../model-providers/design-core.md); `not_callable_from_code`, `changing_in_read_run`, `not_in_confirmed_script` — [design-code-execution.md](../code-execution/design-code-execution.md).

**Runtime settings**

Переменные читает `apps/api` и передаёт в `parseAgentsConfig`. Провайдеры моделей, их ключи и модели по умолчанию, реестр MCP-серверов и права живут в базе и в панели администратора, а не в окружении ([model-providers/design-core.md](../model-providers/design-core.md), KD-1, KD-5; [design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-1; [design-access.md](../enterprise-access/design-access.md), KD-1). Пороги больших результатов инструментов — настройка `tool_result_settings` в таблице `settings`. Предел ответа модели — поле `maxOutputTokens` модели в каталоге; у модели без предела вызов берёт 16 000 токенов ([model-catalogue/design-runtime.md](../model-catalogue/design-runtime.md)).

- `AGENT_MAX_DEPTH` — default `3`; наибольшая глубина агента, у беседы 0.
- `MCP_CALL_TIMEOUT_MS` — default `60000`; предел одного MCP-вызова вместе с рукопожатием.
- `NODE_ENV` — всё, кроме `production`, разрешает адреса `http` у MCP-серверов и серверов авторизации ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md)).
- `CODE_RUN_TIMEOUT_MS`, `CODE_RUN_MEMORY_MB`, `CODE_RUN_MAX_TOOL_CALLS`, `CODE_RUN_MAX_CONCURRENT`, `CODE_RUN_MAX_CONCURRENT_PER_USER` — пределы `run_code` ([design-code-execution.md](../code-execution/design-code-execution.md)).

### Data Model

```mermaid
---
title: "Таблицы agents и их связь с runtime"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
erDiagram
    runtime_tasks ||--|| conversations : "задача агента"
    conversations ||--o{ messages : "история и записи вызовов"
    conversations |o..o{ conversations : "родитель, ответвление от"
    agent_versions ||--o{ conversations : "версия запуска"
    runtime_tasks |o..o{ runtime_model_calls : "журнал токенов"
```

- `conversations` — одна строка на агента; ключ — id задачи runtime с внешним ключом и каскадом. Строка ссылается на родителя и на версию агента, с которой стартовал запуск (`agent_version_id`); здесь же имя запуска, описание, модель, ссылка ответвления, счётчик ходов и отметка «прерван». Корень — беседа без родителя, и только у него есть заголовок и время последнего изменения. Корень, глубину, статус и отметку удаления `deleted_at` хранит `runtime_tasks`.
- Удалённая беседа — дерево задач с отметкой `deleted_at`, которую `deleteRoot` ставит в runtime. Беседы и записи вызовов — аудит и переживают удаление, а id удалённой беседы не становится беседой снова ([design-chat.md](./design-chat.md), KD-1). Операции корня и список бесед владельца видят только неудалённые корни; частичный индекс списка `conversations_owner_page_idx` построен по корням. Беседы удалённых деревьев по-прежнему считаются в числе запусков записи, по которому упорядочен список записей чата.
- `messages` — история: номер растёт в пределах беседы, записи только дописываются, ни одна не меняется. У `model_answer` ссылка на строку журнала токенов без внешнего ключа и вызовы ответа — `callId`, инструмент, сервер, аргументы; место в списке — позиция вызова.
- Записи вызова в той же истории говорят, что стало с вызовом: `tool_confirmation` — вызов поставлен перед сотрудником; `tool_decision` — решение и правленые аргументы; `tool_sent` — намерение, его пишет и запуск кода любого класса; `tool_result` — закрывающий результат, у `start_agent` с id задачи ребёнка. Каждого вида у вызова не больше одной записи, только после карточки входа у него бывает вторая `tool_confirmation` и второй `tool_sent` ([personal-assistant design-core.md](../personal-assistant/design-core.md), KD-12): это держит частичный уникальный индекс `messages_call_once_idx`. Правленые аргументы модель видит как свой вызов.
- `callId` записи вызова и время конца `tool_result` лежат в своих столбцах, поэтому вызовы читают из истории запросом, не разбирая содержимое записей: так считают число вызовов в отчёте ребёнка и строят окна `window`. Шаг читает историю один раз, начиная со сводки последнего сжатия. Записи вызова — аудит вызова; сотрудник — владелец задачи.
- Запрос подтверждения — задача-вопрос `runtime.question` в runtime ([design-runtime.md](./design-runtime.md#contract-definitions)).
- `tool_results` и `code_calls` — [design-code-execution.md](../code-execution/design-code-execution.md) (KD-5, KD-6), `mcp_servers` и `mcp_accounts` — [design-mcp-connect.md](../enterprise-access/design-mcp-connect.md) (KD-1), `model_providers` — [model-providers/design-core.md](../model-providers/design-core.md) (KD-1).

Корень создаёт операция `start`: задачу и беседу одной транзакцией. Ребёнка создаёт транзакция итога родителя вместе со `spawn`. Запуск с нуля тоже создаёт задачу и беседу одной транзакцией.

### State Transitions and Invariants

Статус агента для сотрудника выводится из статуса задачи runtime и отметки сессии:

| Статус задачи runtime | Статус агента | Метка MC-3 |
|---|---|---|
| `queued`, `running`, `waiting` с причиной `messages` — без признаков ниже | `working` | «Работает» |
| `waiting` с причиной `children` и открытым вопросом `runtime.question` | `awaiting_confirmation` | «Ждёт подтверждения» |
| `queued` или `running` с ждущим сообщением `interrupt`; `waiting` с отметкой «прерван» | `interrupted` | «Прерван» |
| `completed` | `completed` | «Завершён» |
| `failed` | `failed` | «Сбой» |
| `stopped` | `stopped` | «Остановлен» |

Вызов инструмента проходит состояния. Состояние нигде не хранится: чистая функция `foldCalls` выводит его из записей вызова, и каждый переход — новая запись в истории, а не правка строки.

```mermaid
---
title: "Состояния вызова инструмента"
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
    state "requested" as req
    state "awaiting_confirmation" as conf
    state "sending" as send
    state "done" as done
    [*] --> req: model_answer
    req --> done: tool_result
    req --> conf: tool_confirmation
    conf --> send: tool_decision и tool_sent
    send --> conf: tool_confirmation карточки входа
    conf --> send: вход и второй tool_sent
    conf --> done: tool_result, отклонено или остановка
    send --> done: tool_result, в том числе unknown
```

**Invariants**

1. У каждого закрытого вызова ровно одна запись `tool_result`: вторую не пустит уникальный индекс по вызову и виду записи (Data Model). До неё в истории нет ответа модели новее этого вызова.
2. Инструмент с подтверждением не вызывается без записей `tool_decision` «подтверждено» и `tool_sent`, закоммиченных до отправки; вызов с `tool_sent` и без результата после потери шага не повторяется.
3. Доставленное сообщение стоит в истории после всех результатов, записанных тем же шагом, а в сообщениях провайдера — после последнего результата своего ответа и до следующего ответа модели.
4. Дочерний агент не завершается, пока у него есть незаконченные дети.
5. История только дописывается; ответвление и сжатие не меняют записей родителя и прежних записей.
6. Модель всех вызовов одной сессии — модель, выбранная при запуске.

## Test Strategy

Тесты пишутся с задачами и запускаются один раз в конце части. Модель подменяется на границе `ModelClient` сценарием ответов; MCP — настоящий процесс фикстуры, а её журнал вызовов показывает, что дошло до сервера. Ревью тестов — для рестартов, прерывания и подтверждений.

### Main Use Cases

- **UC-1: Фоновые агенты и их отчёты** — covers AC-05.1, AC-05.2, AC-05.3, AC-06.1, AC-06.2, AC-10.1, AC-02.1, DC-3
  - Given: корневая сессия, чей сценарий запускает двух агентов `general-purpose`; первый ребёнок отвечает отчётом после одного читающего вызова, второй запускает внука, отвечает текстом, пока внук работает, и отчитывается после отчёта внука.
  - When: воркеры работают, а корень в это время исполняет медленный вызов.
  - Then: результаты `start_agent` записаны в одном шаге с двумя `agentId`; дети работали одновременно; история каждого начинается с задания без записей родителя; второй ребёнок после первого текста остался `working` и завершился только после отчёта внука, который получил он, а не корень; отчёт, пришедший во время медленного вызова, доставлен корню на следующем шаге; свободный корень проснулся сам, и его вызов модели видит оба отчёта; на каждый вызов модели одна строка журнала с задачей сессии и моделью.
- **UC-2: Сообщения занятому агенту** — covers AC-07.1, AC-07.2, AC-07.3, NFR-04
  - Given: агент исполняет вызов, который фикстура задерживает; отдельно — корень, который ответил текстом и ждёт.
  - When: агенту отправляют два сообщения, корню — одно.
  - Then: у агента — результат, затем оба сообщения по порядку, затем ответ модели, чей вход их содержит; корень проснулся и начал ход с сообщения.
- **UC-3: Изменяющее действие** — covers AC-12.1, AC-12.2, AC-12.3, AC-12.4, AC-12.5, NFR-07
  - Given: агент, сценарий которого вызывает `create_incident_note`, затем читающий инструмент; варианты строками: подтвердить, отклонить, перезапустить сервер до решения и подтвердить.
  - When: шаги идут до запроса, затем выполняется вариант.
  - Then: читающий вызов прошёл без запроса; до решения в журнале фикстуры нет вызова `create_incident_note`; запрос содержит агента, инструмент и аргументы; подтверждение — один вызов и исход «успех»; отклонение — ноль вызовов и исход «отклонено»; после рестарта запрос открыт и подтверждается.
- **UC-4: Продолжение и запуск с нуля** — covers AC-09.1, AC-09.2, DC-1
  - Given: агент, который упал по пределу ходов, и агент, который завершился.
  - When: первому пишут сообщение, второго запускают с нуля.
  - Then: первый работает в той же сессии с полным пределом ходов и сдаёт отчёт, родитель получил второе уведомление; второй — новый `agentId` с той же записью, заданием и родителем, история с задания, прежний в списке.

### Error and Edge Use Cases

- **UC-E1: Прерывание** — covers AC-08.1, AC-08.2, NFR-01
  - Given: агент ждёт долгого читающего вызова; строки: в очереди ждёт сообщение, отправленное `send`, и очередь пуста.
  - When: агента прерывают.
  - Then: `get` показывает `interrupted` не позже чем через 5 с после команды; открытый вызов — «прервано»; ждавшее сообщение стоит за ним и следующий вызов модели его видит; при пустой очереди новых вызовов модели нет до сообщения.
- **UC-E2: Остановка с потомками** — covers AC-08.3, AC-08.4, AC-06.3
  - Given: агент с ребёнком и внуком, у ребёнка открыт запрос подтверждения.
  - When: агента останавливают.
  - Then: все трое `stopped`, вызов ребёнка «прервано», в `window` у агента событие `stopped`, у ребёнка и внука — `stopped_with_parent`; после этого сценарий модели не получил вызовов; родитель агента получил уведомление со статусом `stopped`.
- **UC-E3: Предел ходов** — covers AC-03.2
  - Given: запись агента с `maxTurns` 2, сценарий всегда просит инструмент.
  - When: агент работает.
  - Then: два вызова модели, агент `failed` с `turn_limit`, родитель получил уведомление с причиной.
- **UC-E4: Отказы до сервера** — covers AC-03.1, AC-10.2, AC-10.3, AC-11.3, DC-6
  - Given: правило проверки вызова; строки: инструмент вне набора, `start_agent` без инструмента в записи, глубина больше предела, пара «сервер — инструмент» не разрешена, пара разрешена.
  - When: проверяют вызов.
  - Then: причины `tool_not_in_definition`, `tool_not_in_definition`, `depth_limit`, `no_access` и «разрешено»; одна строка интеграционно: вызов неразрешённой пары даёт отказ в истории, а журнал фикстуры пуст.
- **UC-E5: Доступ к серверам и сервер недоступен** — covers AC-11.1, AC-11.2
  - Given: права дают сотруднику А инструменты сервера `logs`, сотруднику Б — ничего; сервер `logs` недоступен в момент вызова.
  - When: сценарии обоих просят инструмент `logs`.
  - Then: модель А видит инструменты `logs`, модель Б — нет; вызов А — «сбой связи», агент продолжает.
- **UC-E6: Рестарт посреди шага инструментов** — covers AC-01.1, AC-01.2, AC-01.3, DC-5, NFR-04
  - Given: агент с открытыми читающим вызовом и подтверждённым изменяющим с записанным намерением и ждущим сообщением, процесс убит в шаге.
  - When: второй экземпляр продолжает.
  - Then: читающий вызов исполнен ровно один раз и записан один раз; сообщение в истории один раз; изменяющий — «исход неизвестен», в журнале фикстуры не больше одного его вызова; агент сдал отчёт.
- **UC-E7: Чужой агент** — covers AC-13.3, NFR-06
  - Given: агент сотрудника А.
  - When: от имени Б вызывают `get`, `window`, `send`, `interrupt`, `stop`, `restart`, `resolveConfirmation`.
  - Then: каждый ответ `AGENT_NOT_FOUND` или `DECISION_NOT_FOUND`, ничего не изменилось.
- **UC-E8: Выбор модели** — covers AC-04.1, AC-04.2, AC-04.3, AC-13.2, DC-2
  - Given: процедура старта; строки: запись с моделью, запись без модели, запись с моделью, которую сотруднику не разрешили.
  - When: агента запускают.
  - Then: модель записи, модель чата по умолчанию и отказ `model_not_allowed` до создания агента; `get` показывает модель версии без токенов и стоимости. Остальные отказы старта проверяют тесты [custom-agents/design-runtime.md](../custom-agents/design-runtime.md) и [model-providers/design-core.md](../model-providers/design-core.md).
- **UC-E9: История вызова** — covers AC-13.1
  - Given: агент сделал читающий вызов, вызов с ошибкой инструмента и вызов, которому отказано.
  - When: читают историю.
  - Then: у каждого вызова время, инструмент, аргументы и исход `success`, `tool_error`, `refused`; на каждый вызов одна запись `tool_result`.
- **UC-E10: Ответвление** — covers AC-25.1
  - Given: корень с историей из трёх реплик.
  - When: сценарий корня вызывает `start_agent` с `fork`.
  - Then: первый вызов модели ответвления содержит реплики корня до этого вызова и задание; история корня не изменилась.
- **UC-E11: Сжатие** — covers AC-27.1
  - Given: сценарий отчитывается о входных токенах выше порога сжатия модели агента.
  - When: агент делает следующий ход.
  - Then: в истории запись сводки и событие `compacted`; следующий вызов модели получает сводку вместо старых записей; `window` по-прежнему отдаёт и записи до сводки.

## Security Considerations

- **Authentication & Authorization**: часть не принимает внешних запросов; владельца передаёт `apps/api`. Каждая операция начинается с операции runtime, которая проверяет владельца. Инструменты и модели сотрудника фильтрует и проверяет порт `AccessGate` и при сборке набора, и перед каждым вызовом ([design-access.md](../enterprise-access/design-access.md), KD-1, KD-4); агенты наследуют владельца дерева. Встроенные инструменты действуют только на потомков вызывающего.
- **Input Validation**: аргументы встроенных инструментов проверяет zod, аргументы MCP — сервер. Ответ модели, результаты инструментов, отчёты детей и сообщения родителя модель видит в конверте `<data>` с экранированием разделителей. Изменяющее действие исполняется только после решения сотрудника (Invariant 2).
- **Sensitive Data Handling**: ключи провайдеров логгер узнаёт из общей памяти секретов процесса и маскирует ([model-providers/design-core.md](../model-providers/design-core.md), KD-7); токен MCP читается перед вызовом и уходит только на сервер этого вызова ([design-mcp-connect.md](../enterprise-access/design-mcp-connect.md), KD-3, KD-5). Логи содержат аргументы и результаты вызовов, как требует CLAUDE.md, обрезанные логгером. Токены и стоимость не попадают в историю (AC-13.2).

## Risks and Mitigation

- **Haiku не удерживает цикл агента и плохо делегирует** — высокое влияние, средняя вероятность. Предел ходов и модель в записи; проверка ручным прогоном после части `chat` (PRD, Assumptions).
- **Шаг с сообщением `interrupt` ждёт свободного слота воркера, и открытые вызовы ещё показаны как исполняемые** — малое влияние, низкая вероятность. Статус «Прерван» виден из ждущего сообщения сразу после команды (KD-3); шаг закрытия вызовов не вызывает модель и занимает миллисекунды.
- **MCP-схемы в JSON Schema поведут себя у провайдера иначе, чем zod** — среднее влияние, низкая вероятность. Тип проверен по установленному Mastra; поведение на проводе — допущение, которое первая задача плана проверяет пробой с инструментом фикстуры.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-14 | Первая версия |
| 1.1 | 2026-11-14 | Утверждена |
| 1.2 | 2026-11-14 | Замечания соседних частей |
| 1.3 | 2026-11-21 | Сверка с кодом: вызовы инструментов в истории |
| 1.4 | 2026-11-21 | Сверка с фичами, построенными позже |
| 1.5 | 2026-11-21 | Удаление беседы — `deleteRoot` |
| 1.6 | 2026-11-22 | Удалено описанное, чего нет в коде |
| 1.7 | 2026-11-30 | Решение владельца: `AgentFactory` строит объект агента на каждом шаге, объект живёт один шаг |
| 1.8 | 2026-11-30 | Чистый репозиторий: из заголовка KD-2 убрана ссылка на сторонний продукт |
| 1.9 | 2026-12-04 | Сверка с context-window: `AGENT_COMPACT_AT_TOKENS` удалена, порог сжатия считается от окна модели |
| 1.10 | 2026-12-06 | Чистка от устаревших описаний |
| 1.11 | 2026-12-06 | Сверка с кодом: запросы корней — `ConversationsRepository`; MCP — `McpRegistry` и `McpAccounts` |
| 1.12 | 2026-12-06 | Сверка с кодом: модуль больше не отдаёт отдельный сервис чтений MCP для библиотеки |
| 1.13 | 2026-12-06 | Правило языка ответа `LANGUAGE_RULE` |
| 1.14 | 2026-12-13 | Сверка с кодом: прерывание агента, который ждёт ответа на свой запрос, останавливает его с поддеревом (KD-3); `not_active` — только ожидание сообщений, конец работы или ожидание сабагентов |
| 1.15 | 2026-12-13 | Сверка с кодом: `ModelClient` принимает вердикт `AccessGate.model` от шага |
| 1.16 | 2026-12-22 | Сверка с кодом: у события `failed` сбоя, который записал runtime, `model: null` |
| 1.17 | 2026-12-23 | Запуск кода после рестарта не исполняется заново, записи попыток у него нет |
| 1.18 | 2026-12-24 | Пустой ответ модели там, где нужен ответ, — сбой `empty_answer` |
| 1.19 | 2026-12-24 | Обрезанный ответ без вызовов ход не кончает: беседа продолжает его, дочерний агент не сдаёт его отчётом |
| 1.20 | 2026-12-24 | `ViewOperations.listTrees`: агенты нескольких деревьев одним вызовом |
| 1.21 | 2026-12-25 | Среди причин `failureReason` — `answer_limit` |
| 1.22 | 2026-12-26 | По коду: агентов отдаёт только `ViewOperations.list` одного дерева (Contract Definitions) |
| 1.23 | 2026-12-30 | После карточки входа у вызова бывает вторая `tool_confirmation` и второй `tool_sent` (Data Model, состояния вызова; personal-assistant design-core, KD-12) |
| 1.24 | 2026-12-30 | Запросы корней — `rootOwner`, `roots`, `updateRoot` |
| 1.25 | 2026-12-31 | По коду: историю читает `ViewOperations.window` |
| 1.26 | 2026-12-31 | По коду: состав `AgentView` и счёт по удалённым деревьям |
