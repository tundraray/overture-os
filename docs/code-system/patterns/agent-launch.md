# Запуск агента

## Problem

Новый агент — ребёнок, которого запускает инструмент родителя, корень беседы, повтор тренера, пробный запуск — должен появиться целиком и сразу: задача в runtime, строка сессии, первая запись журнала и связь с вызовом родителя. И новый агент, и агент после рестарта сервера должны начинать работу одним путём. Признак: код, который создаёт задачу агента.

## Shape

- **Сессию пишет тот, кто запускает**, в той же транзакции, что создаёт задачу. Сессия — это строка `conversations` (версия, имя запуска, модель, описание, родитель, `start_call_id`, точка форка) и первая запись журнала `task` с заданием. Обе пишет одна функция `Sessions.ensureSession`; повтор транзакции ничего не дублирует.
- **Ребёнок** — инструмент старта в коммите шага родителя: `effects.spawn` создаёт задачу ребёнка, `ensureSession` пишет его сессию, `start_call_id` — id вызова родителя. Каждый старт ребёнка — инструментом старта, сабагента `task` (`openDelegations`), повтора тренера и пробного запуска — идёт через одну функцию `startChild`. Глубину проверяет одно правило `childTooDeep`: ребёнок не глубже `AGENT_MAX_DEPTH`; по нему же `runtimeToolsOf` убирает инструменты старта из списка хода.
- **Корень** — операция старта в своей транзакции: `TaskControl.create` создаёт задачу, `ensureSession` пишет сессию, затем идёт работа `after` той же транзакции (копия истории форка). Срабатывание расписания делает то же в транзакции вызывающего.
- **До транзакции** — `prepare` инструмента или начало операции: версию и модель выбирает `resolveStart`, права проверяет `AccessGate` ([ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md)). Операция вне шага берёт разбор у службы стартов `AgentStarts`: `resolve` отдаёт запуск или отказ значением и пишет отказ проверки прав в аудит, а `startRun` превращает отказ в ошибку `START_REFUSED`. Транзакция только пишет.
- **После коммита** ребёнок существует целиком: его видно по имени в дереве, он связан с вызовом родителя. Объекта в памяти у него нет, и никто не передаёт runtime готовый объект.
- **Каждый шаг.** Runtime зовёт обработчик типа задачи — `AgentFactory.step`. Он выбирает класс по типу задачи и строит объект через `ModuleRef.create`, агент делает `start(ctx)`: входит в сессию по id своей задачи и собирает контекст из строки сессии и журнала. Затем фабрика зовёт `step(ctx)`, и шаг собирает список инструментов хода (`BaseAgent.step`). С концом шага объект исчезает ([agent-object.md](./agent-object.md)). Первый шаг, следующий шаг и шаг после рестарта или сбоя идут этим одним путём.
- **Тип задачи ребёнка** выбирает чистая функция `childTypeOf` по виду и исполнителю версии.
- **Ребёнок в CLI** — агент, у версии которого исполнитель Codex или Claude Code. Его запускает тот же `start_agent` через `startChild`, без карточки. `prepare` спрашивает порт `CLI_ACCESS` и отклоняет запуск с причиной `desktop_required`, `desktop_offline` или `folder_not_chosen`, а выключенный плагин даёт `plugin_off`. Тип задачи — `cli_agent`. Вместе с сессией `ensureSession` пишет, где он работает: номер установки Desktop и ключ места `placeId`. Модель и её права для него не проверяются. Сообщение от агента `message_agent` доставляет ему только тогда, когда тот же порт не называет причины отказа: плагин включён, вызов идёт с компьютера беседы, канал открыт ([design-cli.md](../../features/local-agents/design-cli.md#kd-10-поручение-cli--это-start_agent), KD-10).

Опробован «Обработчик шага» ([step-handler.md](./step-handler.md)): он создаёт задачу ребёнка, но runtime не знает о сессиях, поэтому запись сессии рядом с задачей — отдельный паттерн пакета `agents`.

## Reference

- `packages/agents/src/tools/agents/start-child.ts` — `startChild`: `childTooDeep`, `effects.spawn` и `ensureSession` в коммите шага; его зовут инструменты старта и `openDelegations`
- `packages/agents/src/session/sessions.ts` — `Sessions.ensureSession`
- `packages/agents/src/operations/agent-starts.ts` — `AgentStarts`: разбор старта вне шага и `createAgent`
- `packages/agents/src/deep/task-delegation.ts` — поручения `task` функциями шага: `checkDelegations`, `openDelegations`, `delegationClosings`, `closeWithResult`

## Not For

| Looks like | Use instead |
|---|---|
| ребёнок, который не агент, или вопрос человеку | `effects.spawn` и `effects.ask` без сессии ([step-handler.md](./step-handler.md)) |
| сообщение уже запущенному агенту | `effects.enqueue` инструмента `message_agent` |
| выбор версии и модели старта | `resolveStart` ([immutable-versions.md](./immutable-versions.md), Старт) |

## Used In

- [data-model design-runtime.md](../../features/data-model/design-runtime.md) — строка беседы в транзакции создания задачи на каждом пути старта (KD-8)
- [design-task.md](../../features/deep-agents/design-task.md) — сабагенты `task` как ждущие дети с сессией в коммите шага
- [design-training.md](../../features/self-learning/design-training.md) — повторы тренера в коммите его шага
- [conversation-files/design-server.md](../../features/conversation-files/design-server.md) — сводки переданных файлов в первой записи `task` ребёнка; перезапуск переносит их с текстом (KD-6)
- [daily-learning/design-core.md](../../features/daily-learning/design-core.md) — корень разбора пары `memory_review` от имени сотрудника в транзакции захвата, вне списка бесед (KD-4)
- [local-agents/design-cli.md](../../features/local-agents/design-cli.md) — ребёнок в CLI запускается тем же `start_agent` (KD-10)
