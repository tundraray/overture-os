# Пакет `runtime`

Durable-владелец работы ([ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md)): задачи, которые идут шагами и переживают рестарт сервера, очередь сообщений задачам, ожидание ждущих детей, вопросы человеку (задачи типа `runtime.question`), крючки конца задачи, сигнал изменения дерева, журнал токенов и возврат брошенных задач. Таблиц у него три: `runtime_tasks` и `runtime_inbox` держат работу задач, а `runtime_model_calls` — запись расходов, которую агенты сообщают движку; её пишет `TokenLedger` вне транзакции шага, и выполнение задач от неё не зависит. Об агентах и беседах пакет не знает: работу шага делает обработчик верхнего слоя, зарегистрированный по типу задачи. Шаги исполняет один процесс, и между шагами он ничего о задаче не держит ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)). Контракт — [data-model design-runtime.md](../../features/data-model/design-runtime.md#contract-definitions).

```mermaid
---
title: "runtime · путь одного шага"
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
    @keyframes lit_rt{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_rt{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ шаг готов"])
    disp["1 · Dispatcher<br/>захватывает шаг"]
    handler["2 · обработчик типа<br/>делает работу шага"]
    commit["3 · StepCommitter<br/>итог одной транзакцией"]
    pg[("Postgres")]
    hub["5 · LiveHub<br/>заметка tree"]
    entry --> disp
    disp e1@-->|"контекст шага"| handler
    handler e2@-->|"итог шага"| commit
    commit e3@-->|"задача, сообщения, сигнал"| pg
    pg e4@-->|"сигнал корня"| hub
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_rt 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_rt 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_rt 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_rt 6s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class disp,handler,commit,pg,hub unchanged
```

`Dispatcher` захватывает шаг и зовёт `step` обработчика его типа из `HandlerRegistry`. Обработчик делает внешнюю работу вне транзакции и возвращает итог. `StepCommitter` одной транзакцией пишет новый статус задачи, записи обработчика, доставку сообщений, детей и вопросы; конец задачи в той же транзакции останавливает потомков упавшей задачи, зовёт крючки конца и пишет родителю `child_finished`. Каждая запись статуса или очереди отправляет `pg_notify` на канал `runtime_tree` с id корня; после коммита его получают `LiveHub` в `apps/api` и `Dispatcher`. Как писать обработчик — [step-handler.md](../patterns/step-handler.md).

Запросы к таблицам `runtime_*` лежат в репозиториях `packages/db`, а сервисы этого пакета работают поверх них ([repository-over-transaction.md](../patterns/repository-over-transaction.md)). Таблиц и SQL пакет не знает: lint пакета запрещает его коду `drizzle-orm` и любой экспорт `@overture-os/db` с именем со строчной буквы, то есть любую таблицу. `Tasks` решает, какие колонки меняет переход, и передаёт `RuntimeTasksRepository` закрытый набор значений, а SQL строит репозиторий; `pg_notify` сигнала тоже отправляет метод `RuntimeTasksRepository`. Типы строки задачи и охраны — `RuntimeTaskRow` и `RuntimeTaskRowGuard` из `@overture-os/db`.

## Модуль

`RuntimeModule` глобальный. Он отдаёт сервисы, которые внедряют модули выше: `HandlerRegistry`, реестр крючков конца задачи, реестр фоновых проходов, `TaskControl`, `Inbox`, `TokenLedger`, `RuntimeWorkers` и часы `CLOCK`. Верхние модули регистрируют обработчики, крючки конца и фоновые проходы в своём `onModuleInit`. Фоновый проход — имя, период и функция прохода; runtime не знает, что она делает, и крутит её в `WorkerLoop` ([design-schedules.md](../../features/schedules-search-memory/design-schedules.md), KD-3). `RuntimeWorkers` запускает воркеры и проходы в `onApplicationBootstrap`, если `RUNTIME_WORKERS` не выключен, и останавливает воркеры в `beforeApplicationShutdown` ([composition-root.md](../patterns/composition-root.md)).

## Правила

- Статус задачи меняют только сервисы этого пакета — итогом шага и командами `TaskControl`: правила переходов живут в них.
- Транзакция идёт к обработчику, а не от него: `StepCommitter` открывает транзакцию итога шага и зовёт в ней `commit(effects)` итога. Репозитории и сервисы, которые обработчик зовёт там, сами входят в эту транзакцию. Охраняемую запись посреди шага обработчик делает через `StepContext.guard(work)`: `work` идёт в короткой отдельной транзакции.
- Шаг занимает один из слотов `RUNTIME_CONCURRENCY` процесса от захвата до конца. Шаг, который внутри себя ждёт человека (запрос данных от сервера MCP, вход на карточке подключения), отдаёт слот через `StepContext.yieldSlot()` и продолжается; слот освобождается один раз, и между шагами ничего не остаётся.
- Шаги исполняет один процесс. `Dispatcher` заносит шаг в `RunningTaskRegistry` ещё в транзакции захвата. Конец задачи ведёт одна служба `TaskEnder` (`tasks/task-ender.ts`): в транзакции вызывающего она ставит конечный статус, останавливает потомков упавшей задачи, зовёт крючки конца и пишет родителю `child_finished`. Команда (прерывание, остановка, удаление дерева) после своей транзакции обрывает идущий шаг в этом же процессе: `TaskEnder.cutOff` подаёт сигнал шага через `RunningTaskRegistry.abortTask`. Задачу в `running`, шага которой нет в реестре, `RecoverySweeper` возвращает в очередь при старте и затем раз в `RUNTIME_REAPER_MS` ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)).
- Между шагами движок ничего о задаче не держит: обработчик служит всем задачам своего типа, а всё, что нужно шагу, читает из базы. Создатель задачи пишет строки и готового объекта runtime не передаёт, поэтому первый шаг новой задачи, следующий шаг и первый шаг после рестарта идут одним путём. Так встают в runtime агенты: каждый вид — тип задачи, чей обработчик на каждом шаге строит объект агента заново ([packages/agents.md](./agents.md), Объект агента).
- Контекст запуска — владелец, корень, родитель и глубина — принадлежит runtime. Он пишет их в строку задачи при создании: ребёнок от `effects.spawn` или от `TaskControl.create` с родителем получает владельца и корень родителя и глубину на один больше, а задача `TaskControl.create` без родителя — сама себе корень с глубиной 0 и владельца, которого назвал создатель. Обработчик получает их в `StepContext` каждого шага и не меняет.
- Вопрос человеку — задача `runtime.question` двух видов. Конец вопроса коммита шага (`effects.ask`) приходит спросившему как `child_finished`. С итогом «ждать» вопрос держит спросившего как ждущий ребёнок, с итогом «продолжить» — не держит ([step-handler.md](../patterns/step-handler.md)). Вопрос посреди шага ставит `TaskControl` своей транзакцией, пока внешний вызов не может кончиться без человека: вызов открыт и ждёт его ответа (запрос данных MCP-сервера) или отклонён из-за входа и повторится после него (карточка подключения, [design-personal-token.md](../../features/enterprise-access/design-personal-token.md), KD-8). Такой вопрос — не ждущий ребёнок: его конец не будит родителя и не оставляет ничего в истории родителя, а шаг узнаёт об ответе по сигналу на канале `runtime_tree` ([chat-forms/design.md](../../features/chat-forms/design.md), KD-4).
- Транзакция начинает со строки задачи, ради которой идёт, и повторяется после взаимной блокировки (`40P01`) до трёх раз, если сама её открыла ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md), п. 6).
- Журнала событий нет: изменение дерева видно по сигналу на канале `runtime_tree`, история работы — в логах с идентификаторами задачи, корня, владельца, шага и попытки.
- Чужой домен пакет не знает: проверку владельца, удаление беседы и смысл вопроса ему передают верхние слои параметрами, видом вопроса или крючком.
- «Не больше одной незаконченной задачи на что-то» держит ключ исключительности: создающий передаёт `TaskControl.create` непрозрачную строку, а частичный уникальный индекс по типу и ключу среди задач в `queued`, `running` и `waiting` не пускает вторую. Вставка задачи — первая запись транзакции; при занятом ключе вставка (её конфликт без цели) ничего не пишет, и `Tasks.insert` и `TaskControl.create` возвращают `null` вместо id — кода ошибки нет; задача выходит из индекса, когда движок переводит её в конечный статус. Первый пользователь — задача `trainer` с id обучаемого агента ([design-training.md](../../features/self-learning/design-training.md), KD-1).
- Владелец задачи — id сотрудника; задача работы самой платформы может быть без владельца. `RuntimeTasksRepository.findOwned(taskId, ownerId)` с `null` находит только задачи без владельца; путь сотрудника всегда передаёт id.
