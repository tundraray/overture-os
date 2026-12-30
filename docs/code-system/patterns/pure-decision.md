# Чистая функция решения

## Problem

Правило по уже прочитанным данным решает, можно ли действие, какой у объекта статус или что делать дальше: разрешён ли запуск агента, доступен ли инструмент, какой статус показать, кончился ли ход. Признак: ветвление по полям данных, которое нужно проверить на многих сочетаниях, а его итог читают несколько мест.

## Shape

- **Функция решения** — одна экспортируемая функция в своём файле рядом с местом использования; правило, которое нужно и вебу, и бэкенду, лежит в `contracts`. Вход — один объект с уже прочитанными данными, выход — решение: значение из закрытого набора или объект с видом и причиной. Функция не читает базу, часы и окружение и ничего не пишет.
- **Вызывающий** — шаг, сервис или реализация порта — сам читает данные, зовёт функцию и исполняет решение: пишет строки, возвращает отказ, логирует причину. Если решение нужно нескольким местам, все зовут одну функцию, а не повторяют правило.
- **Проверка** — один табличный тест в файле `*.spec.ts` рядом: строка на сочетание входа с ожидаемым решением. Интеграционный тест проверяет только, что вызывающий подключил функцию, и не повторяет её случаи.

## Reference

- `packages/agents/src/tools/agents/tool-gate.ts`

## Not For

| Looks like | Use instead |
|---|---|
| решение требует чтения из базы посреди правила | вызывающий читает всё до вызова функции; если данных слишком много, правило разделяется на шаги |
| изменение состояния с записью в транзакции | сервис над [repository-over-transaction.md](./repository-over-transaction.md) |
| правило одной строки, которое читает одно место | обычное условие в коде вызывающего |

## Used In

- [design-access.md](../../features/enterprise-access/design-access.md) — `effectiveAccess`: права, запреты и квоты сотрудника (KD-2)
- [design-library.md](../../features/custom-agents/design-library.md) — правила сохранения, аудитории и замены в копии
- [design-runtime.md](../../features/custom-agents/design-runtime.md) — `gateStart` и список чата `chatListing`
- [design-memory.md](../../features/self-learning/design-memory.md) — отказ `decideSave` флажку самообучения у агента по умолчанию (KD-4)
- [model-catalogue/design-runtime.md](../../features/model-catalogue/design-runtime.md) — уровень запроса по уровням модели в `agents` и `recommendedReasoningLevel` в `contracts` (KD-1, KD-3)
- [design-core.md](../../features/agent-harness/design-core.md) — обрезанный ответ в `endOfTurn` и правило повтора одинаковых вызовов (KD-3, KD-5)
- [design-agent-types.md](../../features/deep-agents/design-agent-types.md) — путь в отказе `decideSave`, запрет запуска глубокого агента в `gateStart` (KD-2, KD-4)
- [design-task.md](../../features/deep-agents/design-task.md) — проверка вызова `task` и таблица ответов; поля ответа и финальный сабагент из `task` в `endOfTurn`; ветки команды в `gateStart` нет (KD-5, KD-6, KD-7)
- [design-task-list.md](../../features/deep-agents/design-task-list.md) — одна функция проверяет форму аргументов инструментов списка задач (KD-3)
- [design-notepad.md](../../features/self-learning/design-notepad.md) — правило правки документа: дописать, заменить фрагмент, предел (`editDocument`, KD-2, KD-5)
- [design-schedules.md](../../features/schedules-search-memory/design-schedules.md) — правило сроков (KD-7)
- [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md) — проверка записи памяти по фиксированному списку шаблонов, `memoryCheckReason` (KD-4)
- [design-steps.md](../../features/runtime-fixes/design-steps.md) — правило переполнения в адаптерах провайдеров (KD-4)
- [attention-push/design-server.md](../../features/attention-push/design-server.md) — правило уровня уведомлений `levelAllows` в `contracts` для вкладки и push (KD-5)
- [tracker-extras/design-server.md](../../features/tracker-extras/design-server.md) — текст задачи чата с приоритетом, сроком, метками, родителем и подзадачами для стартового сообщения и снимка упоминания (KD-5)
- [context-compaction/design-core.md](../../features/context-compaction/design-core.md) — выбор работы шага, граница хвоста и разбор сводки по заголовкам (KD-1, KD-4, KD-5)
- [chat-elements/design-api.md](../../features/chat-elements/design-api.md) — правило конца хода `endsTurn` в `contracts` для нумерации источников шага инструментов (KD-2); порог сжатия `compactionThreshold` для вида беседы (KD-5)
- [chat-elements/design-web.md](../../features/chat-elements/design-web.md) — `endsTurn` из `contracts` для карты источников ленты (KD-1); изменённые места и сборка текста предложения в `line-diff.ts` (KD-6)
- [app-builder/design-api.md](../../features/app-builder/design-api.md) — проверка программы приложения по набору компонентов при сохранении (KD-3); пределы запуска функции и её ответ маршруту (KD-5)
- [personal-assistant/design-safe-actions.md](../../features/personal-assistant/design-safe-actions.md) — «то же действие» по опознавательным значениям и правило вызова с запретом и неизвестной попыткой (KD-2, KD-3); поле секрета по целым словам имени (KD-10)
- [personal-assistant/design-sources.md](../../features/personal-assistant/design-sources.md) — причина, почему известная сотруднику система не работает (KD-4)
