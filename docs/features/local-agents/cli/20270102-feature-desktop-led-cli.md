---
feature: local-agents
part: cli
design: design-cli.md
plan: 2 of 2
depends-on: 20261230-feature-local-agents-cli.md
temporary: true
---

# Work Plan: Плагины Codex и Claude Code — cli, беседу ведёт Desktop

## Snapshot

**Overview.** Первый план части построил беседу, в которой ход ведёт шаг сервера. Этот план отдаёт ход Desktop, а серверу оставляет историю. Подход горизонтальный: сервер, Desktop и окно меняют форму вместе и встречаются на одном контракте, поэтому контракт идёт первым. Дальше сервер и главный процесс Desktop строятся одновременно, потом так же — окно и серверная часть остановки и поручения. В конце живые проверки и после них все тесты.

- **Порядок**: 1 → (2 ‖ 3) → (4 ‖ 5) → 6 → 7.
- **Первый сквозной путь** собран после группы 2 ‖ 3: сообщение из окна Desktop, ответ программы, история в Web. До фазы 4 сообщение идёт из окна через сервер (DD Flow 2), а после неё — сразу в главный процесс (DD Flow 1). Вживую путь впервые проходит фаза 6.
- **Чего нет между фазами**:
  - после фазы 1 сообщение из Web сервер ещё отклоняет;
  - внутри группы 2 ‖ 3 беседа с CLI не работает;
  - до фазы 4 на карточки ответить нельзя, контекст сжать нельзя, без связи окно закрыто целиком, сообщение в начатой беседе с заново выбранной моделью сервер отклоняет;
  - до фазы 5 поручение CLI не заканчивается, а остановка основной беседы программу не завершает.
- **Open questions**: DD OQ-1 решает владелец с юристом, она блокирует раздачу сборки. DD OQ-2 решает владелец, план строит «один процесс на ход». PRD OQ-1 закрывает фаза 6.
- **Design items no phase covers**: нет. Адаптеры обеих программ, поиск программы, готовность, место беседы и дерево процессов построены первым планом и не меняются; фаза 6 проверяет их вживую.

«DD» — [design-cli.md](../design-cli.md), «UXRD» — [uxrd.md](../uxrd.md), критерии AC — в [PRD](../prd.md#functional-requirements), DC — в DD §Acceptance Criteria, «hw» — [PRD рабочего пространства](../../hybrid-workspace/prd.md#functional-requirements).

## Implementation Phases

### Phase 1: Контракт
**Purpose**: всё, чем обмениваются сервер, Desktop и окно, описано в `contracts` один раз. Следующие фазы его не меняют.
**Change Category**: boundary-change
**Читать**: DD KD-2, KD-16, §События беседы, §Contract Definitions, §Data Model; `packages/contracts/CLAUDE.md`
**Файлы**: `packages/contracts/src/conversations` (`cli.ts`, `cli-turn.ts`, `desktop-commands.ts`, `chat.ts`), `packages/contracts/src/agents/agents.ts`; читатели изменённых полей в `apps/api/src/chat`, `packages/agents/src/operations`, `packages/client/src`, `packages/ui/src/features/chat/cli`, `apps/storybook/src`; тестовые данные этих пакетов и `apps/web/src/test/int`

#### Work Items
- [x] 1. В контракте есть команда `cli` с двумя делами и ответами на них, `runId` канала, пачка событий с ответом на неё, девять видов события, запрос CLI и набор действий. Пачка с пропуском номера и имя вызова вне набора `cli_*` разбор не проходят — covers DD §Contract Definitions («Команда канала `cli`», «История беседы», «Событие», «Запрос»), §Security Considerations («Вход событий»)
- [x] 2. Перевод событий в записи истории — одна чистая функция в `contracts`: записи в общей форме со временем события, вызовы, которые остались открытыми, место в счёте для сообщения с сервера — covers DD KD-16, §Contract Definitions («Перевод события в записи»)
- [x] 3. В контракте есть значения моста: `conversation`, снимок беседы, изменения подписки, исход решения — covers DD §Contract Definitions («Мост Desktop»)
- [x] 4. В истории есть `message_refused`, в видах строк очереди — `cli_turn_changed`, ошибка `CONVERSATION_CLOSED` объявлена — covers DD §Contract Definitions («История», «История беседы»)
- [x] 5. Чтение беседы отдаёт `pluginOff`, `here` и `firstPending` вместо `closed`, у дочерней беседы нет `delayed`. Сервер эти поля заполняет, окно их читает. Вместо поля сообщения строка стоит только при выключенном плагине; причины «откройте в Desktop» и «другой компьютер» удалены вместе с их историей в Storybook — covers DD §Contract Definitions («Чтение беседы»), §Что уходит из кода (`packages/ui`), UXRD LC-13
- [x] 6. Сервер и Desktop компилируются на прежнем протоколе: его схемы ещё стоят рядом. Если имя нужно новой схеме, переименована прежняя. Команду `cli` Desktop до фазы 3 отклоняет как `desktop_outdated` — covers DD §Snapshot («Biggest risk»)

#### Investigation Notes
- Новое лежит в `packages/contracts/src/conversations`: `cli-events.ts` (`CliEventsSchema` — пачка, `CliEventsResponseSchema`, `CliActionsSchema`), `cli-entries.ts` (`cliEntries`, `closedCliCalls`), `cli-bridge.ts` (`CliSnapshot`, `CliChange`, `CliLedState`, `CliMessage`, `CliDecisionOutcome`), `cli.ts` (`CliConversation`, `CliRequest`, `CliDecision`), `desktop-commands.ts` (команда `cli`, `CliStopResult`, `DesktopCommandsQuery` с `runId`). На `message` отвечает `PreparedPlace`. Прежний протокол — весь `cli-turn.ts`, его `CliEvent` и `CliRequest` теперь `CliTurnEvent` и `CliTurnRequest`.
- `cliEntries(events, openCalls, conversationId)` берёт третий аргумент: событие `message` с номером самой беседы места не занимает, задание уже стоит в истории. Одна запись результата — один `seq`; `server_message` — место для слов из очереди, `tool_decision` окну не отдаётся. У вызова не больше одного `tool_decision`.
- Открытый вызов хранит `requestIds` и `decided`, чтобы событие `decision` нашло свой вызов. Сервер между пачками восстанавливает их из истории и открытых карточек. `reasoning` приходит текстом, хранимые части собирает сервер; `fileId` у `tool_result` он же меняет на `file`.
- В событии `request` поля карточки лежат в `request`, потому что у них свой `kind`. Состояние моста несёт в идущем ходе `compact`, а карточка — вызов `call`: по ним окно рисует сжатие и карточку без сервера.
- До фазы 2 `firstPending` равен пустому `lastTurnAfterSeq`, а сообщения, снятые остановкой с дочерней беседы, в окне не видны. `message_refused` пока рисуется одной строкой «Сообщение не принято», причину добавляет фаза 4.

**Files changed:** `packages/contracts/src` (`conversations/cli.ts`, `cli-turn.ts`, `cli-events.ts`, `cli-entries.ts`, `cli-bridge.ts`, `chat.ts`, `desktop-commands.ts`, `agents/agents.ts`, `index.ts`, `testing.ts`); `packages/agents/src` (`start/cli-access.ts`, `agents/cli`: `action-calls.ts`, `attached-turn.ts`, `cli-entries.ts`, `cli-step.spec.ts`, `request-cards.ts`); `apps/api/src` (`chat/cli/cli-access.service.ts`, `chat/agent-control.service.ts`, `chat/threads/conversations.service.ts`, `common/api-error.ts`) и `apps/api/test` (`cli-turns.int.e2e-spec.ts`, `support/desktop.ts`); `apps/desktop/src/main` (`run-command.ts`, `command-channel.ts`, `cli/adapter.ts`, `cli/turn-feed.ts`, `cli/turns.test.ts`); `packages/client/src` (`to-feed.ts`, `cli-feed.test.ts`, `feed-store.test.ts`); `packages/ui/src` (`features/chat/cli`: `cli-closed.tsx`, `cli-composer.tsx`, `cli-place.ts`, `cli-feed.test.tsx`; `features/chat/thread`: `thread.aui.tsx`, `thread-context.ts`, `feed-tray.aui.tsx`; `features/chat/cards/event-line.tsx`, `translations/en/chat.json`, `translations/ru/chat.json`); `apps/storybook/src` (`feed/cli.tsx`, `feed/cli-closed.stories.tsx`, `decisions/cli-cards.stories.tsx`).

### Phase 2: Сервер принимает историю и передаёт слова
**Purpose**: сервер пишет в историю всё, что прислал Desktop, и одной командой отдаёт ему слова, пришедшие на сервер. Прежний ход на сервере удалён.
**Parallel with**: Phase 3
**Depends on**: Phase 1
**Change Category**: boundary-change, state-change
**Читать**: DD KD-1, KD-2, KD-5, KD-7, KD-9, KD-12 – KD-14, §Как беседа получает CLI, Flow 2 – Flow 4, Flow 5 (только «Прервать» из Web), Flow 6, §Data Model, §State Transitions and Invariants, §Security Considerations; `CLAUDE.md` пакетов `runtime`, `db`, `agents`, `apps/api`
**Файлы**: `packages/runtime/src`, `packages/db/src` (`schema/conversations.ts`, миграция), `packages/agents/src` (`agents/cli`, `agents/agent-factory.ts`, `agents-registration.ts`, `plugin-actions`, `mcp/questions`, `operations`, `tools/calls`, `shared`), `apps/api/src` (`desktop`, `chat/cli`, `chat/threads`, `chat/agent-control.service.ts`, `chat/delayed`, `agents/agents-ports.module.ts`), `apps/api/test`, `packages/db/test`; из чужих пакетов — только `notices.ts` в `contracts` и `delayed-errors.ts` в `packages/ui/src/lib`

#### Patterns
- docs/code-system/patterns/repository-over-transaction.md — приём истории
- docs/code-system/patterns/step-handler.md — обработчик `cli_agent`, очередь и вопрос задачи
- docs/code-system/patterns/auth-boundary.md — два маршрута Desktop

#### Work Items
- [x] 1. У runtime есть операция «держать задачу» в любом её состоянии, а вопрос задачи принимает готовый номер — covers DD §Architecture (C3, сервер), §Building-block Inventory («Вопрос задачи»)
- [x] 2. Поле `cli` беседы держит `feed`, `turn` и `lastTurnAfterSeq` в новой форме — covers DD §Data Model
- [x] 3. Маршрут событий принимает пачку одной транзакцией: записи со временем компьютера, состояние хода, последний номер. Повтор пачки ничего не добавляет. Отказы 400, 401, 403, 410 и 413 — как в контракте, живой текст уходит в ленту без записи — covers AC-03.1, AC-14.1, AC-15.2, DC-5, DD Flow 3, §Invariants 1, 2, 5, 8
- [x] 4. Запрос CLI открывает карточку с тем же номером, решение и снятие приходят событиями, уведомления шлёт приём истории. Решение через API получает 409 `other_desktop` — covers AC-04.1 – AC-04.3, DC-3, DC-4, DD KD-7, Flow 4
- [x] 5. Маршрут набора отдаёт действия включённых плагинов, которые выполняются на компьютере и открыты сотруднику. Вызов действия, его итог и аудит пишет приём истории — covers AC-13.1, AC-13.3, DD KD-9, Flow 6
- [x] 6. Слова из очереди и первое сообщение беседы шаг отправляет одной командой. Принял их Desktop или закрыла ошибка, решается один раз; отказ компьютера в начатой беседе встаёт строкой `message_refused` — covers AC-02.2, AC-02.3, AC-02.6, AC-16.1 – AC-16.3, DC-15, DC-16, DD KD-12, KD-13, Flow 2
- [x] 7. Написать и прервать можно из любого клиента, пока компьютер беседы на связи, иначе ответ — 409 `desktop_offline` и в истории ничего нет. При выключенном плагине — `PLUGIN_OFF`. Сжатие через API и выбор модели в начатой беседе отклоняются — covers AC-02.5, AC-05.1 – AC-05.3, DC-2, DC-7, DD §Contract Definitions («Сообщение и остановка из Web»)
- [x] 8. Канал, открытый с другим номером запуска, до `ready` закрывает прежние ходы этого компьютера: карточки сняты, открытые вызовы «неизвестен», причина `turn_lost` — covers AC-15.4, DC-6, DD KD-14, Flow 3
- [x] 9. Удалено то, что осталось без вызова: строки `packages/runtime`, `packages/db`, `packages/agents`, `apps/api` таблицы DD §Что уходит из кода и причина отказа `interrupted`. Миграция проходит на базе, где отложенные сообщения с этой причиной есть, `docs/database.md` обновлён командой `db:docs`. `CLAUDE.md` пакета `agents` не называет `CliAgent` — covers DD §Что уходит из кода, §Testing (вторая таблица)
- [x] 10. `cli-step.spec.ts` и `desktop-turns.spec.ts` удалены, остальные unit-тесты компилируются. `support/desktop.ts`, `cli-turns.int.e2e-spec.ts`, `local-runs.int.e2e-spec.ts` и `data-model-agents.int.e2e-spec.ts` переведены на новый канал и маршруты без запуска; проверки прежнего хода из них ушли — covers DD §Testing (вторая таблица)

#### Investigation Notes
- Фазе 5: приём истории не обрабатывает `stopDone` и не шлёт `stop`. Ход при остановке пока закрывает `CliHistory.taskEnded` (исход `interrupted`, очередь не сохраняется). События законченной задачи пишутся в историю, но карточек не открывают; запуск `message_agent` по расписанию не проверяет `desktop_required`.
- Фазе 5: в `contracts` остались без вызова `cli-turn.ts`, коды `TURN_NOT_ATTACHED` и `TURN_CLOSED`, `placeId` команды `action`, `forSession` в теле решения, `computer_offline`. Сам `contracts` фаза меняла только в `notices.ts`.
- Фазе 4: `view.chat.cli` больше не смотрит на `here`, писать можно отовсюду; `compactable` всегда `false`. Причина `failed` у первого сообщения бывает `file_not_saved`, её нет в `CliFailureReasonSchema`, имя файла и причина лежат в `detail`.
- Контроллеры канала и событий стоят в `apps/api/src/chat/cli`: `DesktopModule` не может брать сервисы `agents`, он сам их порт. Порт слов — `CliComputer` (`DesktopCli`). Записи об остановке и продолжении пишет шаг до отправки команды, чтобы счёт `lastSeq` в Desktop сошёлся; чужой `fileId` в событии сотрудника отбрасывается, пачка не падает.
- Проверено вживую на временных базах: миграция со строкой `interrupted` и маршруты Desktop, Web и шага по скрипту. Не проверены: действие плагина от CLI, слова агента дочерней беседе, файлы.

**Files changed:** `packages/runtime/src` (`steps/step-context.ts`, `steps/step-contract.ts`, `tasks/task-control.ts`, `tasks/tasks.ts`); `packages/contracts/src/conversations/notices.ts`; `packages/ui/src/lib/delayed-errors.ts`; `packages/db/src` (`schema/conversations.ts`, `repositories`: `conversations`, `messages`, `runtime-inbox`; `migrations/0021_drop_interrupted_refusal.sql` с `meta`); `docs/database.md`; `packages/agents` (`CLAUDE.md`, `src/agents-registration.ts`, `agents.module.ts`, `index.ts`, `agents/agent-factory.ts`, `agents/base`, `agents/cli` — папка переписана, `mcp/questions/mid-step-questions.ts`, `operations`, `plugin-actions`, `session/history.ts`, `shared`, `start/cli-access.ts`, `start/cli-start.ts`, `tools`, `test/support/agentsHarness.ts`); `apps/api/src` (`agents/agents-ports.module.ts`, `chat/agent-control.service.ts`, `chat/decisions.controller.ts`, `chat/chat.module.ts`, `chat/cli`, `chat/delayed`, `chat/threads`, `desktop`) и `apps/api/test` (`cli-turns.int.e2e-spec.ts`, `support/desktop.ts`)

### Phase 3: Desktop ведёт беседу
**Purpose**: главный процесс сам держит очередь, ход, карточки, модель и события беседы, выполняет действия плагинов и говорит с окном через мост.
**Parallel with**: Phase 2
**Depends on**: Phase 1
**Change Category**: boundary-change, state-change
**Читать**: DD KD-2, KD-5 – KD-7, KD-9, KD-12, KD-14, KD-17, §Место и сессия, §Как адаптер ведёт ход, §Запросы CLI и карточки, Flow 1 – Flow 6, §Contract Definitions («Команда канала `cli`», «История беседы», «Мост Desktop»), §Security Considerations; «Ловушки Claude Code» и «Ловушки Codex» в [первом плане](./20261230-feature-local-agents-cli.md)
**Файлы**: `apps/desktop/src/main` (`cli`, `desktop.ts`, `bridge.ts`, `run-command.ts`, `command-channel.ts`), `apps/desktop/src/preload`, `apps/desktop/src/shared/desktop.ts`, `apps/desktop/src/renderer/app-platform.tsx`, `packages/ui/src/lib/app-platform.tsx` и `packages/ui/src/testing/computer.ts`; в `packages/client` — только тип порта `computer`

#### Work Items
- [x] 1. У беседы один список событий через все её ходы. Он переживает обрыв, повтор и рестарт сервера, выбрасывает `refused`, раз в пять секунд спрашивает об остановке — covers AC-15.2, DC-5, DD KD-2, Flow 3
- [x] 2. Беседа ведёт очередь, ход, открытые карточки, «Отложено» и модель без сервера. Сообщение во время хода входит в него. Если программа закончила, не получив сообщение из ленты, она запускается с ним в том же ходе — covers AC-02.5, AC-05.2, AC-05.3, AC-15.1, DC-1, DC-17, DD Flow 1
- [x] 3. Слова с сервера программа получает только после того, как сервер принял событие. Во время карточки они ждут решения. Отказ о папке и файле ход не прерывает. Второе сообщение не обгоняет первое — covers AC-02.6, AC-16.1, AC-16.2, DC-15, DC-16, DD KD-12, KD-13, Flow 2
- [x] 4. Решение из окна сразу уходит программе, снятый запрос отвечает `gone`. В ходе, который начал агент, запрос разрешения получает отказ — covers AC-04.1 – AC-04.3, AC-04.7, DC-3, DD Flow 4
- [x] 5. Прервать можно из окна, командой `stop` и ответом `stop` на пачку. Событие о конце уходит после конца дерева процессов, остаток истории — вместе с подтверждением. Сжатие контекста — ход без сообщения — covers AC-05.1, AC-05.4, DC-8, DD Flow 5, §Invariants 6, 7
- [x] 6. Действия плагинов выполняются на месте, в папке беседы, с проверкой аргументов и сроком. Набор берётся с сервера не дольше пяти секунд, без связи — последний полученный. Без связи действие с файлом возвращает ошибку — covers AC-13.1 – AC-13.3, AC-15.3, DC-11, DD KD-9, Flow 6
- [x] 7. Истёкшая сессия и закрытый канал ход не трогают. Закрытие, выход и вход другого сотрудника завершают программы и меняют номер запуска, а события уходят только под сессией своего сотрудника — covers AC-15.2, AC-15.4, DC-6, DC-13, DC-14, DD KD-14, Flow 3
- [x] 8. Мост даёт окну порт `computer` и подписку `cli`; записи приходят с номерами строк истории. Страница по-прежнему не может обратиться к `/api/desktop` — covers DD KD-17, §Contract Definitions («Мост Desktop»), Flow 8, §Security Considerations
- [x] 9. Удалено то, что осталось без вызова в `apps/desktop` (DD §Что уходит из кода), вместе с `turns.test.ts`. `command-channel.test.ts`, `desktop.test.ts`, `action-server.test.ts`, `action-http.test.ts` компилируются на новых типах — covers DD §Что уходит из кода, §Testing (вторая таблица)

#### Investigation Notes
- Меняются порт адаптера в части событий и действий и то, что стоит над ним. Разбор потоков обеих программ, место беседы и дерево процессов остаются.
- Пока схемы `cli_turn` и `cli_answer` есть в `contracts`, Desktop отвечает на них `desktop_outdated`. Схемы и эту ветку убирает фаза 5.
- Порт окна — `platform.cliOnComputer.conversations`, его тип `CliComputer` лежит в `packages/client/src/cli-computer.ts`. `onChange` приносит изменения всех бесед, окно отбирает свою по `conversationId`.
- В снимке `openCli` только записи, которых сервер ещё не принял: принятые окно читает с сервера. Записи `server_message` и `tool_decision` в окно не приходят, но номер занимают, поэтому в номерах бывают пропуски. Номер файла у результата действия виден только после чтения с сервера. Решённые карточки остаются в `state.cards`, пока не начался следующий ход.
- Записи после `refused` приходят снова, с исправленными номерами: `from` может указывать на строку, которую окно уже показало. После ответа 400 или 413 беседа до перезапуска Desktop ничего не отправляет и программ не запускает: сообщение и сжатие отклоняются, текст остаётся в поле. Чтобы нулевой символ не вызвал такой ответ, тексты всех событий чистит и ограничивает лента (`shownValue`), а действие с ним в аргументах не выполняется.

**Files changed:** `apps/desktop/src/main` (`cli`: новые `conversations.ts`, `conversation.ts`, `conversation-feed.ts`, `cards.ts`, `program-run.ts`, `run-action.ts`, `action-set.ts`; изменены `adapter.ts`, `event-text.ts`, `place.ts`, `action-server.ts`, `action-server.test.ts`, `action-http.test.ts`; удалены `turn.ts`, `turns.ts`, `turn-feed.ts`, `turns.test.ts`; `desktop.ts`, `desktop.test.ts`, `bridge.ts`, `run-command.ts`, `command-channel.ts`, `command-channel.test.ts`), `apps/desktop/src/preload/index.ts`, `apps/desktop/src/shared/desktop.ts`, `apps/desktop/src/renderer/app-platform.tsx`; `packages/client/src` (`cli-computer.ts`, `index.ts`); `packages/ui/src` (`lib/app-platform.tsx`, `testing/computer.ts`, `features/chat/feed/use-feed-runtime.test.tsx`).

### Phase 4: Окно
**Purpose**: лента показывает беседу из главного процесса, пишут и решают через мост, а без связи открытая беседа с CLI остаётся рабочей. Из Web в беседу пишут и прикладывают файлы.
**Parallel with**: Phase 5
**Depends on**: Phase 2, Phase 3
**Change Category**: state-change
**Читать**: DD KD-17, Flow 8, §Contract Definitions («Чтение беседы», «Мост Desktop»), §Invariants 9; UXRD §Key Decisions, §Elements, §States, §Texts, §Accessibility; `packages/ui/CLAUDE.md`
**Файлы**: `packages/client/src` (`feed-store.ts`, `to-feed.ts`, `cli-view.ts`), `packages/ui/src` (`features/chat`, `features/agents`, `features/shell`, `translations`), `apps/desktop/src/renderer`, `apps/storybook/src`, тесты `apps/web/src/test/int`; в `contracts` — только удаление `forSession`, `computer_offline` и поля `cli` у сообщения агенту

#### Patterns
- docs/code-system/patterns/shell-route.md — общее значение интерфейса и запрос к API
- docs/code-system/patterns/interface-text.md — тексты на двух языках

#### Work Items
- [x] 1. Стор ленты соединяет записи сервера и главного процесса по номеру, без пропажи и повтора строки. Ход, карточки, очередь, «Отложено» и модель своей беседы он берёт из порта `computer` — covers AC-03.1, AC-15.1, AC-15.2, DD Flow 8, §Invariants 9
- [x] 2. Отправка, прерывание, решение, сжатие, выбор модели и «Отложено» на компьютере беседы идут в мост, у остальных — в API. Выбор стоит в одном месте, в сторе; передача `computer` через поле сообщения удалена — covers AC-02.5, AC-04.1, AC-05.1, AC-05.3, AC-05.4, DD KD-17, §Что уходит из кода (`packages/ui`), UXRD KD-8, LC-9 – LC-11, LC-21
- [x] 3. В Web и на другом компьютере есть поле с файлами, без модели, папки и «Сжать контекст». Видны очередь, ошибка отправки с сохранённым текстом, «Сообщение не принято» и отказ прерывания — covers AC-16.1 – AC-16.3, AC-05.1, AC-02.6, UXRD LC-20 – LC-22, LS-7 – LS-9, LS-53 – LS-57
- [x] 4. Без связи открытая беседа с CLI, во вкладке или в панели, работает со строкой связи под шапкой. Остальное окно закрыто, вкладки переключаются. Без открытой беседы с CLI экран закрывает всё — covers AC-15.1, AC-15.3, UXRD KD-12, LC-18, LC-19, LS-58 – LS-62
- [x] 5. Переключение вкладок без связи не теряет прочитанную историю: сторы дочерних бесед живут, пока вкладка открыта — covers DD Flow 8 («Окно без связи»)
- [x] 6. Прерванный ход, остановка без связи и компьютер не на связи читаются по UXRD, объявления и фокус тоже — covers AC-05.1, AC-15.4, UXRD LC-17, LS-20, LS-21, LS-39, LS-40, LS-49, §Accessibility
- [x] 7. Истории Storybook показывают изменённые элементы. Из контракта, окна и переводов ушли `forSession` в теле решения, `computer_offline` и выбор модели в сообщении агенту — covers UXRD §Elements, DD §Что уходит из кода
- [x] 8. `cli-feed.test.ts`, `cli-feed.test.tsx`, `use-feed-runtime.test.tsx` и тесты `apps/web` компилируются на порте `computer` — covers DD §Testing (вторая таблица)

#### Investigation Notes
- Проверено в Storybook на широком и узком экране, по одной теме на ширину (широкий — светлая, узкий — тёмная). Сервера и настоящего Desktop в фазе не было: окно без связи, соединение записей и команды через мост вживую ждут фазы 6, новые тесты не запускались.
- Вживую проверить: обрыв сервера во время ответа и возврат связи (строки без пропажи и повтора), переключение вкладок без связи, беседу с CLI в панели рядом с обычной, сообщение с файлом из Web во время хода.
- Сервер всегда отдаёт `compactable: false` для беседы с CLI, поэтому «Сжать контекст» на её компьютере стор решает сам.
- Сообщение из Web стоит в очереди, пока его не возьмёт компьютер. На компьютере беседы его показывает главный процесс, своей временной строки у окна нет.
- `cli` осталось только в теле первого сообщения беседы (`POST /threads/:threadId/messages`); поля `forSession` в решении, `computer_offline` и `cli` в сообщении агенту удалены.

**Files changed:** `packages/contracts/src` (`conversations/chat.ts`, `agents/agents.ts`); `packages/client/src` (новый `cli-led.ts`; `cli-computer.ts`, `feed-store.ts`, `feed-store.test.ts`, `to-feed.ts`, `panel-store.ts`, `agent-api.ts`, `index.ts`); `packages/ui/src` (новые `elements/server-wait.tsx`, `lib/shell/server-wait.ts`; `elements`: `card-parts.tsx`, `index.ts`; `lib`: `app-platform.tsx`, `shell/index.ts`, `shell/shell-services.ts`; `features/agents/agent-chat.tsx`; `features/chat`: `cards/delayed-tray.tsx`, `cards/event-line.tsx`, `cli/cli-cards.tsx`, `cli/cli-composer.tsx`, `cli/cli-interrupt.tsx`, `cli/cli-place.ts`, `cli/cli-reply-error.tsx`, `feed/agent-feed-provider.tsx`, `feed/use-feed-runtime.ts`, `feed/use-feed-runtime.test.tsx`, `thread/composer.aui.tsx`, `thread/feed-tray.aui.tsx`; `features/shell`: `chat-header.tsx`, `chat-runtime-provider.tsx`, `chat-shell.tsx`, `create-shell-services.ts`, `workspace/beside-tab.tsx`, `workspace/panel-tabs.tsx`; `testing/computer.ts`, `testing/shell-services.tsx`, `index.ts`, `translations` en и ru: `agents.json`, `announce.json`, `chat.json`); `apps/desktop/src/renderer` (новый `cli-on-computer.ts`; `app-platform.tsx`, `app-platform.test.tsx`, `desktop-shell.tsx`, `main.tsx`, `tab-row.test.tsx`, `workspace.ts`); `apps/storybook/src` (новый `shell/lost-server.stories.tsx`; `environments.tsx`, `feed/cli.tsx`, `feed/cli-lines.stories.tsx`, `feed/cli-composer.stories.tsx`, `feed/delayed-tray.stories.tsx`).

### Phase 5: Остановка и поручение на сервере
**Purpose**: остановка основной беседы и поручения доходит до программы, поручение заканчивается отчётом или причиной, прежний протокол удалён.
**Parallel with**: Phase 4
**Depends on**: Phase 2, Phase 3
**Change Category**: state-change
**Читать**: DD KD-10, KD-15, Flow 5, Flow 7, §Data Model («Кто ещё читает состояние беседы с CLI»), §State Transitions and Invariants; `packages/agents/CLAUDE.md`, `apps/api/CLAUDE.md`
**Файлы**: `packages/agents/src` (`agents/cli`, `agents-registration.ts`, `tools/agents`, `start`, `operations`), `packages/db/src/repositories`, `apps/api/src` (`chat`, `assistant`), `apps/api/test`; `cli-turn.ts` и `desktop-commands.ts` в `contracts`, `apps/desktop/src/main/run-command.ts`

#### Patterns
- docs/code-system/patterns/step-handler.md — крючок конца задачи и конец поручения
- docs/code-system/patterns/tool-declaration.md — `start_agent` и `message_agent`

#### Work Items
- [x] 1. Остановка ставит отметку сразу и снимает карточки, открытые вызовы ждут своих итогов. Ответ на пачку несёт `stop`, пока Desktop не подтвердил. Остаток истории с решениями и аудитом встаёт после отметки, второй отметки нет — covers AC-05.1, DC-8, DD KD-15, Flow 5
- [x] 2. Поручение ждёт конца хода и заканчивается отчётом из последнего хода с сообщениями или причиной. Потерянный ход его закрывает, недоставленное уточнение при идущем ходе — нет. После «Прервать» самого сотрудника поручение ждёт его сообщения — covers AC-09.2, DC-10, DC-17, DD Flow 7
- [x] 3. `start_agent` запускает CLI на компьютере последнего сообщения сотрудника, с одним заданием и названными файлами, или отказывает с причиной. Имя CLI при выключенном плагине не запускает агента с моделью — covers AC-09.1, AC-09.4, DC-11, DD KD-10, §Как беседа получает CLI («Выключенный плагин»)
- [x] 4. `message_agent` доходит до CLI, пока компьютер беседы на связи, откуда бы ни написал сотрудник; без сотрудника отказывает `desktop_required`. Слова агента помечены `byAgent`. Перезапуск поручения проверяет плагин и канал — covers AC-09.5, AC-04.2, DC-2, DD KD-10, §Contract Definitions
- [x] 5. Список бесед, статус, «беседа отдыхает», обзор и помощник считают беседу работающей, пока ход идёт и не остановлен — covers AC-15.4, DD §Data Model («Кто ещё читает состояние беседы с CLI»)
- [x] 6. Прежних схем `cli_turn` и `cli_answer`, кодов `TURN_NOT_ATTACHED` и `TURN_CLOSED`, `placeId` команды `action` и ветки отказа в Desktop больше нет — covers DD §Что уходит из кода (`packages/contracts`)
- [x] 7. `start-agent.spec.ts` и `tool-gate.spec.ts` компилируются, интеграционные проверки остановки и поручения отвечают новому поведению, без запуска — covers DD §Testing (вторая таблица)

#### Investigation Notes
- Проверено временным сценарием с подставной программой на временной базе (она удалена): поручение до отчёта, уточнение во время хода, «Прервать» самого сотрудника, потерянный ход, перезапуск; остановка поручения без связи с остатком истории, решением и аудитом; события действия плагина от CLI; остановка основной беседы; своя беседа после остановки. Настоящий Desktop и отказ `desktop_required` в ходе по расписанию не проверены.
- Строка `cli_turn_changed` несёт `end`: исход хода или `null`, когда ход начался. Вторая будит законченную задачу. Крючок остановки стоит после доставки сообщений: отметка — последняя запись сделанного до неё. Если остановка опередила событие о принятых словах, ход открывается сразу остановленным, и Desktop получает `stop`.
- «Ход идёт и не остановлен» — одно условие в `packages/db/src/repositories/cli-turn.ts`, для SQL и для кода. Поле `offline` в `CliView` смотрит на сам ход, в том числе остановленный: по нему окно пишет, что CLI остановят позже. Запросы CLI, которые ждут решения, лежат в `cli.turn.requests` (запрос → вызов), а не в карточках: иначе решение, пришедшее после остановки отдельной пачкой, теряет свой вызов. Конец задачи всегда ставит беседе `closed`, по нему шаг пишет запись о продолжении.
- Ловушка: ход, начатый без связи после последней пачки, сервер при остановке не видит, `stop` не пошлёт, и `start` из накопленного оживит беседу. Слова, принятые вместе со `stop`, программа не получает: поручение после них ждёт следующего сообщения.
- В `cli-turns.int.e2e-spec.ts` добавлены проверки поручения и остановки без связи, они не запускались; фазе 7 остаются строки тестов 3 и 4, которых в них нет.

**Files changed:** `packages/contracts/src` (`conversations/desktop-commands.ts`, `index.ts`; удалён `conversations/cli-turn.ts`); `packages/db/src/repositories` (новый `cli-turn.ts`, `conversations.repository.ts`, `runtime-tasks.repository.ts`, `index.ts`); `packages/agents/src` (`agents/cli`: новый `turn-change.ts`, `cli-history.ts`, `cli-events.ts`, `cli-delivery.ts`, `cli-conversation.ts`; `agents-registration.ts`, `agents/base/step/deliver.ts`, `session/resume.ts`, `operations/view-operations.ts`, `tools/tool.ts`, `tools/agents/start-agent.ts`, `tools/agents/agent-control-tools.ts`); `apps/api/src` (`common/api-error.ts`, `chat/agent-control.service.ts`, `chat/threads`: `chat-status.ts`, `chat-status.spec.ts`, `conversations.service.ts`, `conversation-view.ts`; `assistant/work-state.ts`, `assistant/work-progress.ts`) и `apps/api/test` (`cli-turns.int.e2e-spec.ts`, `support/desktop.ts`); `apps/desktop/src/main` (`run-command.ts`, `command-channel.ts`).

### Phase 6: Живые проверки на Windows
**Purpose**: обе программы пройдены в собранном и установленном Desktop и в Web, найденные дефекты исправлены здесь же. Тестов фаза не пишет.
**Depends on**: Phase 4, Phase 5
**Читать**: PRD §Local Runs Verification, DD §Testing («Вручную на Windows»), §Risks and Mitigation, UXRD §States; «Стенд для программ» и обе «Ловушки» в [первом плане](./20261230-feature-local-agents-cli.md)
**Файлы**: те, где найден дефект

#### Work Items
- [ ] 1. Сценарии из Operational Verification пройдены с Claude Code вживую и с Codex на подставной модели — covers DD §Testing, PRD §Local Runs Verification, AC-01.1 – AC-16.3
  Осталось: у Claude Code — отметка остановки без связи; у Codex — строка фоновой команды, сабагент, незнакомое событие, вопрос карточкой в поручении, вид на английском; кнопка «Папки проекта» не нажималась.
- [x] 2. Codex пройден с настоящей моделью, в том числе с действием плагина на две минуты — covers AC-13.2, DD §Risks and Mitigation («Живая модель Codex»)
- [ ] 3. Четыре прохода приёмки приняты: Codex и Claude Code, каждый в самостоятельной беседе и по поручению — covers PRD §Local Runs Verification («Приёмка»)
  Осталось: проходы не приняты и требуют установленного Desktop (проверялась сборка из `win-unpacked`); живой карточки разрешения Codex нет — в настройках владельца `approval_policy = "never"`, программа не спрашивает.
- [x] 4. Исход каждой проверки записан в Investigation Notes: пройдена, не пройдена, не установлена. Из него ведущий заказывает правку PRD (§Local Runs Verification, OQ-1) и протокола проверки — covers PRD OQ-1

#### Operational Verification
Каждый сценарий — для обеих программ.
- **Первый путь**: сообщение из Desktop, текст частями в Desktop и Web, одна полная история после закрытия Desktop.
- **Готовность и начало**: нет программы, нет входа, старый Codex; папка проекта, своя папка, нет папки, папка недоступна; выбор модели и строка о том, кто платит.
- **Вложения**: картинка, PDF, другой файл из Desktop и из Web; файл, который не сохранился, оставляет идущий ход в работе.
- **Разрешения**: запрос приходит до изменения файла, при отказе файл прежний. Один раз, до конца ответа и снова вопрос в следующем ходе. Доступ за пределы папки и в сеть. Правила и режим из настроек Codex соблюдаются. Вопрос, план Claude Code.
- **Остановка**: из окна, из Web, основной беседы; посреди команды и при карточке. После каждой дерева процессов нет, сообщения Desktop стоят в «Отложено».
- **Продолжение**: вторым сообщением, после остановки, после перезапуска Desktop, после выхода и входа программа помнит сказанное. Недоступная сессия даёт причину.
- **Обрыв сети на минуту во время хода**: в окне идёт ответ, приняты решение по карточке и новое сообщение, вкладки двух бесед переключаются, остальное окно закрыто. После возврата связи в Web всё стоит по порядку и по одному разу. То же при рестарте сервера.
- **Остановка без связи**: «Прервать» из Web отклонено с причиной, остановка основной беседы ставит отметку сразу, а остаток истории приходит после возврата связи.
- **Конец Desktop**: закрытие, выход и снятый процесс прерывают ход без повтора, причина видна в Web. Истёкшая сессия: тот же сотрудник входит — история цела, другой — ход прерван, чужих событий нет.
- **Телефон**: сообщение с телефона доходит до программы и видно в обоих клиентах; во время карточки стоит в ленте и уходит программе после ответа; без связи текст остаётся в поле.
- **Действия плагина**: файл добавлен в беседу без вопроса, в проекте и вне его; без связи CLI получает ошибку; выключенный плагин исчезает со следующего хода; по одной записи аудита.
- **Поручение**: одно вложение из двух, разрешение в ходе агента отклонено само, вопрос стоит карточкой, уточнение из Web учтено в отчёте, итог у основного агента.
- **Остальное**: сабагент и команда в фоне, сжатие контекста, ошибка входа в отдельном профиле, незнакомое событие.
- **Вид**: 1280, 900 и 360 px, обе темы, два языка, клавиатура.
- **Прежнее поведение**: беседа с агентом Overture, его очередь, карточки и кнопка «Папки проекта» работают как раньше.
- **Секреты**: в базе, ответах API и журналах нет учётной записи и ключей программ; в журналах нет текстов, команд и путей.

#### Investigation Notes
Проверена упакованная сборка из `win-unpacked` (Claude Code 2.1.358, Codex 0.180.0) и собранный Web; в систему Desktop не устанавливался. «Живьём» — учётные записи владельца, «стенд» — та же программа с отдельным профилем и подставной моделью.

| Сценарий | Claude Code | Codex |
|---|---|---|
| Первый путь | пройден живьём | пройден живьём |
| Готовность и начало | пройден: готовая программа и папки живьём, «не установлен» и «нужен вход» в отдельном профиле | пройден так же, старая версия — подставной файл с номером 0.100.0 |
| Вложения | пройден живьём | пройден живьём |
| Разрешения | пройден живьём, включая сеть, вопрос и план | карточки пройдены на стенде: правка, отказ, до конца ответа, следующий ход, вне папки; сеть — командой с повышенными правами. Живьём карточка не установлена: в настройках владельца `approval_policy = "never"`. Само это правило живьём соблюдено |
| Остановка | пройден живьём | посреди команды живьём, при карточке на стенде; пройден |
| Продолжение | пройден живьём, недоступная сессия на стенде | так же |
| Минута без сети, рестарт сервера, старая беседа после запуска Desktop | пройден живьём вместе с карточкой | пройден живьём, карточка без сети на стенде |
| Остановка без связи | отказ «Прервать» пройден; отметка без связи отдельно не проверялась | пройден живьём остановкой поручения |
| Конец Desktop | пройден живьём; после снятия процесса начатая команда дожила до своего конца сиротой, повтора нет | пройден живьём |
| Телефон | пройден живьём | сообщение живьём, при карточке на стенде; пройден |
| Действия плагина | пройден живьём, действие на две минуты — 2 мин 3 с | пройден живьём, 2 мин 10 с |
| Поручение | пройден живьём | пройден живьём, кроме вопроса карточкой: не установлен. Отказ на разрешение сам собой — на стенде |
| Сабагент, фон, сжатие | пройден живьём | сжатие живьём; строка фоновой команды и сабагент не установлены |
| Ошибки входа, лимита, оплаты, перегрузки | вход, лимит и перегрузка пройдены на стенде; оплата (402) даёт общую ошибку с «Подробнее» | вход, лимит и оплата пройдены на стенде; 503 даёт общую ошибку с «Подробнее» |
| Незнакомое событие | строка показана на стенде | не установлено: программа приняла незнакомый элемент, строки в ленте нет, ответ не сломан |
| Вид | пройден: три ширины, две темы, два языка, ответ на карточку с клавиатуры | три ширины и две темы пройдены, английский отдельно не снимался |

- Прежнее поведение: беседа с агентом Overture, очередь, карточка вопроса и запуск программы из папки проекта работают. Кнопка «Папки проекта» не нажималась.
- Секреты: в базе и ответах API учётной записи и ключей программ нет, в журналах нет текстов сообщений, команд и путей. Журнал API хранит имя загруженного файла и название поручения, которое дал основной агент.
- Исправлено: список бесед оставался в ошибке после возврата связи; строка «Сообщение не принято» пряталась в свёрнутых шагах; отправка новой беседы с CLI без папки оставляла пустую беседу и теряла текст.
- «Прервать» в основной беседе останавливает только её агента, поручения продолжают работу; их дерево завершают «Остановить» у агента и удаление основной беседы.
- Codex 0.180.0 зависает на правке без запроса при `read-only` с `[windows] sandbox = "unelevated"`. То же даёт прямой запуск программы, «Прервать» такой ход завершает.
- После живых проверок изменено: неудачный ход с ошибкой провайдера 402 у Claude Code теперь называется оплатой, с 503 у Codex — перегрузкой (в таблице — исход до правки). Случай 402 закрыт строкой unit-теста; на стенде ни тот ни другой повторно не проверялся.

**Files changed:** `packages/ui/src/features` (`shell/history/thread-history-list.tsx`, `chat/thread/turn-chain.tsx`, `chat/feed/use-feed-runtime.ts`).

### Phase 7: Тесты
**Purpose**: дорогие дефекты закрыты тестами, вся часть проходит один общий прогон.
**Depends on**: Phase 6
**Читать**: DD §Testing (обе таблицы), §Invariants; корневой `CLAUDE.md` («Tests»)
**Файлы**: `apps/desktop/src/main`, `packages/client/src`, `packages/agents/src`, `apps/api/test`; `apps/desktop/package.json` — `fast-check`, который в репозитории уже есть

#### Work Items
- [x] 1. Написаны unit-тесты из Proof Obligations, программу в них заменяют записанные события. Тесты адаптеров, которые уже ловят названный дефект, не повторены — covers DD §Testing
- [x] 2. Написаны четыре интеграционных теста, локально они не запускаются. Проверки прежних наборов, которые они повторяют, удалены — covers DD §Testing
- [x] 3. Unit-тесты, сборка, knip и jscpd пройдены один раз по всему репозиторию, кода без вызова нет — covers DD §Что уходит из кода

#### Proof Obligations
- Конец хода обеих программ — `unit` — turns red when ход закрыт при работающем сабагенте или непрочитанном сообщении, не закрыт после ошибки или исчезновения процесса
- Перевод потоков обеих программ — `unit` — turns red when вызов потерян или перепутан, запрос обогнал свой вызов, оборванный текст Codex пропал, сообщение, которое заблокировал хук, принято за ответ
- AC-04.3, ответ на разрешение Claude Code — `unit` — turns red when правило ушло в настройки проекта или вместе с согласием вернулись запрет, удаление правила, другой режим
- DC-5, лента Desktop против получателя, который отвечает по контракту, — `unit`, `fast-check` — turns red when при любой череде потерь, повторов и обрывов событие пропало, удвоилось или встало не на место
- DC-13, DC-14, DC-15, DC-17, беседы Desktop — `unit` — turns red when истёкшая сессия завершила ход, после выхода остался прежний номер запуска, второе сообщение обогнало первое, события ушли под чужой сессией, программа получила непринятое сообщение, `end` ушёл раньше ответа на принятое
- DD §Invariants 9, KD-17, `FeedStore` — `unit` — turns red when строка задвоилась или пропала при приёме пачки, действие ушло в API вместо моста
- AC-09.2, отчёт поручения — `unit` — turns red when в отчёт попал текст сабагента или другого хода
- Выключенный плагин — `unit`, строка таблицы имён запуска — turns red when вместо CLI отвечает модель
- Тест 1, слова с сервера. DC-15, DC-16, AC-09.5 — `integration`, строки: очередь, первое сообщение, уточнение во время хода — turns red when сообщение доставлено дважды, ошибка стоит рядом с принятым или недоставленное уточнение закончило поручение
- Тест 2, доступ. DC-2, DC-4, DD §Invariants 5 — `integration`, строки: чужой сотрудник, другой компьютер, удалённая беседа, сессия Web, решение через API, сообщение без канала — turns red when любое из них принято
- Тест 3, номер запуска. DC-5, DC-6, DC-10, DD §Invariants 3 — `integration`, строки: принято сообщение без `start`, открыт вызов `cli_*`, открыто действие плагина, прежний номер, повтор пачки — turns red when живой ход закрыт, потерянный остался, поручение висит, действие закрыто не как `unknown`, платформа исполнила вызов `cli_*` или повтор записан второй раз
- Тест 4, остановка без связи. DC-8 — `integration` — turns red when нет отметки, их две, пропал остаток истории, итог вызова, решение или аудит

#### Investigation Notes
- Четыре интеграционных теста (`apps/api/test/cli-turns.int.e2e-spec.ts`) ещё ни разу не выполнялись: проверены типы и линтер, первым их запустит CI.
- Три теста `apps/web` (`enterprise-access-admin`, `model-providers-web`, `personal-token-web`) дважды упали в полном прогоне со всеми процессами. С `--maxWorkers=2` прошли все 98, по одному файлу эти три тоже. Вероятная причина — ожидание в одну секунду под нагрузкой; на коде до этой ветки не проверено.
- `requestId` запроса CLI становится идентификатором карточки в общей таблице, поэтому в тестах с одной базой он каждый раз новый.
- Запись `payment-required.jsonl` получена из записи перегрузки заменой кода ответа на 402, с живой программы она не снята.
- После проверки кода исправлены: размер карточки правки, повтор номера вызова в следующем ходе, вечная работа законченного поручения после недоставленного сообщения сотрудника, потерянный сигнал о ходе перед сжатием. Номера вызовов в истории — свои UUID, номер программы стоит рядом с ними в журнале Desktop (`cli call named`).
- Живьём после правок: Claude Code — команда, правки и карточки, второй ход после перезапуска Desktop; Codex — команда в двух ходах. Правка Codex прошла на стенде с подставной моделью: в папке без доверия настройки владельца дают Codex только чтение.

**Files changed:** `apps/desktop` (`package.json`; `src/main/cli`: новые `testing.ts`, `conversation-feed.test.ts`, `conversations.test.ts`, `claude-code/recorded/payment-required.jsonl`; `claude-code/turn.test.ts`, `claude-code/requests.test.ts`; удалён `turns.test.ts`); `pnpm-lock.yaml`; `packages/client/src/feed-store.test.ts`; `packages/ui/src/features/shell` (`new-chat-drafts.test.tsx`, `history/thread-history-list.test.tsx`); `packages/agents/src` (новый `agents/cli/cli-delivery.spec.ts`; `agents/cli/index.ts`, `apps/index.ts`, `index.ts`, `model/index.ts`, `model/provider-messages.ts`, `session/history-entries.ts`, `session/index.ts`); `apps/api/test` (`cli-turns.int.e2e-spec.ts`, `support/desktop.ts`, `support/desktop-suite.ts`, `support/createTestApp.ts`). Исправления: `apps/desktop/src/main/cli` (`program-run.ts`, `event-text.ts`, `codex/calls.ts`, `codex/translator.test.ts`, `conversations.test.ts`, `conversation-feed.test.ts`); `packages/contracts/src/conversations` (`cli.ts`, `cli-events.ts`); `packages/runtime/src` (`steps/step-contract.ts`, `steps/step-commit.ts`, `tasks/task-end.ts`, `tasks/task-ender.ts`); `packages/agents/src/agents/cli` (`cli-delivery.ts`, `cli-delivery.spec.ts`, `cli-events.ts`, `cli-history.ts`); `packages/ui/src` (`features/chat/cli`: `cli-call.ts`, `cli-row.tsx`, `cli-edit-diffs.tsx`; `lib/shell/feed-widgets.ts`; `features/shell/new-chat-drafts.test.tsx`); `apps/api` (`src/chat/threads/chat-status.spec.ts`, `test/cli-turns.int.e2e-spec.ts`).

## Notes

- Фазу делает один агент. Он начинает с `CLAUDE.md` корня и своих пакетов, разделов из «Читать» и Investigation Notes прежних фаз, потом смотрит код из «Файлы».
- Фаза 1–5 заканчивается проверкой типов, линтером и форматированием затронутых пакетов. Тесты до фазы 7 не запускаются. Фаза 6 после правок проходит те же проверки. Интеграционные и E2E-наборы гоняет CI.
- В группе проверки идут, когда готовы обе её фазы: рабочая копия одна. Тяжёлая команда на компьютере всегда одна.
- Контракт фазы 1 параллельные фазы не меняют, кроме названного в их «Файлы». Чего в нём не хватает, фаза сообщает ведущему.
- Новых E2E-тестов нет: DD §Testing их не называет. Семь интеграционных строк DD сведены к четырём тестам и одной unit-строке.
- Записи прежних бесед с CLI новый код не читает (PRD §Won't Have). Перед фазой 6 база разработки создаётся заново, живые проверки идут на ней. Настоящие настройки сотрудника не меняются: опыты с ошибками и доверием идут в отдельных `CODEX_HOME` и `CLAUDE_CONFIG_DIR`.
- Лимит живой модели Codex по первому плану сбрасывается 2027-01-05 в 02:24. До этого фаза 6 проходит остальное, фаза 7 может начаться без пунктов 2 и 3 фазы 6.
- Открытые пункты фаз 12 и 13 первого плана о живых проверках и приёмке выполняет фаза 6 этого плана.
