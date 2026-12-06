---
feature: trainer-continue
part: server
design: design-server.md
temporary: true
---

# Work Plan: Беседы тренера не закрываются — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в три фазы. Фаза 1 открывает беседу тренера. Одно правило продолжения в `apps/api` считает причину закрытия. Отправка, повтор и вид беседы зовут его. Оживление проходит проверки старта и открывает окно расхода. `ControlOperations` пропускает к корню дерева обучения только сообщение и повтор. Фаза 2 даёт раунды обучения: колонки `trainings.proposed_version_id`, `round` и `round_started_at`, номер раунда и имя агента в видах, инструмент `retrain`, передачу хода между моделью и кодом, итог раунда в `notice` и новый промпт тренера. После неё оркестратор пересоздаёт базы. Фаза 3 даёт повтор с места сбоя (оборванные запуски стартуют заново) и судью на модели версии тренера. Порядок задают зависимости: фаза 2 читает правило фазы 1, фаза 3 — колонку и передачу хода фазы 2. Подход — vertical slice: каждая фаза даёт поведение, видимое через API.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся и не заготавливаются: их пишут отдельным шагом после проверки владельцем (Notes, «Входы для тестов»). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался; их устаревшие ожидания чинит шаг тестов (Notes, «Что сломается»).
- **Конец фазы.** `lint` и `typecheck` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку. Экраны строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Базы.** Исполнитель не трогает ни одну базу: никаких `db:migrate`, `psql`, e2e-конфигов. Базы пересоздаёт оркестратор после фазы 2 (Notes).
- **Git.** Исполнитель не коммитит. Оркестратор коммитит после фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD — через `technical-designer` с точным текстом.
- **Журнал.** В лог идут id беседы, агента и начавшего, причина отказа, новый потолок и число перезапущенных запусков; текст сообщений — нет (DD §Security Considerations).

- **Does not change**: права на модели и маршрут выбора модели (`PUT /api/threads/:threadId/model` уже принимает любой свой корень, DD KD-6); защита повторов и запусков тестов от записей наружу; активация только человеком; «одно обучение агента за раз» через ключ исключительности старта; запрет перезапуска агентов дерева обучения; бюджет `ModelClient` (сравнение расхода дерева с `trainings.cap_usd`).
- **Biggest risk**: обход проверок оживления. Проверку прав и «одно за раз» делает `apps/api`, а `agents` после фазы 1 пропускает корень дерева без проверки фазы. Любой путь отправки в корень мимо правила (отложенное сообщение, расписание, трекер, маршрут `POST /api/agents/:agentId/messages`) дал бы оживление без прав и без нового окна. Закрывает фаза 1: правило стоит в общей точке доставки сообщения беседы и в маршруте агента.
- **Open questions**: (1) открытый вопрос DD о формулировке PRD «база раунда» — решает владелец, сборку не блокирует; (2) два решения плана, которых нет в DD, — в Notes, «Решения плана»; подтверждает `technical-designer`, работа идёт на них.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes). Остальное покрыто.

## Implementation Phases

### Phase 1: Беседа тренера открыта — правило продолжения, оживление, окно расхода
**Purpose**: сообщение и повтор в законченную беседу тренера принимаются по одному правилу продолжения и проверкам старта; сообщение, которое оживляет корень, открывает новое окно расхода; вид беседы и вид прогона показывают причину закрытия.
**Change Category**: boundary-change

#### Target Files
- `packages/contracts/src/agents/training.ts` (код ошибки, набор причин закрытия, `TestRunSummary`), `packages/contracts/src/conversations/chat.ts` (`ConversationTraining.closedReason`)
- `packages/agents/src/operations/control-operations.ts` и его unit-доубли, если есть; `packages/agents/src/errors.ts`
- `packages/db/src/repositories/trainings.repository.ts` — одна запись «новый потолок, `capped_at` пуст»; чтение прав сотрудника по id в существующем репозитории ролей или сеансов (Notes, «Факты»)
- `apps/api/src/training/`: новое чистое правило рядом с `training-rules.ts` (заменяет `closedReason` из `test-run-rules.ts`) и его unit-таблица в `training-rules.spec.ts`; `training.service.ts` (проверка оживления и окно), `test-run.service.ts` (`canSend`), `training.errors.ts`, `training-api.module.ts` (экспорт сервиса)
- `apps/api/src/chat/`: `chat.module.ts` (импорт модуля обучения), `threads/conversations.service.ts` (доставка, повтор, вид, правило «только чтение» документов), `threads/conversation-view.ts` (`trainingOf` получает и отдаёт `closedReason`), `threads/test-run-summary.ts`, `agent-control.service.ts` (отправка в корень и вид страницы агента), `chat.errors.ts`, `delayed/delayed-message.ts` и `delayed-message.spec.ts` (строка кода)
- `apps/web`: только сборка — `features/library/library-errors.ts`, `features/chat/thread/test-run-footer.tsx`, `thread.aui.tsx`, `src/test/fixtures.ts`, `features/chat/feed/to-feed.test.ts` и `src/test/int/self-learning-web.int.test.tsx` (данные)

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — правило продолжения (new, DD KD-1)
- `docs/code-system/patterns/repository-over-transaction.md` — запись окна в транзакции отправки (extended, DD KD-2)
- `docs/code-system/patterns/step-handler.md` — `ControlOperations.send`, `retry` (extended)
- `docs/code-system/patterns/auth-boundary.md` — чужая беседа и беседа сабагента — 404 (reused)

#### Contracts
- DD KD-1, KD-2; Flow 1–3 (ветки отказа и запись потолка); C3 «api — сообщение или повтор в беседу тренера» — implements
- DD §Contract Definitions: `POST .../messages`, `POST .../retry`, `GET .../history`, `GET /api/test-runs/:testRunId`, «Вид беседы: изменённые поля», «Ошибка `TRAINER_NOT_ACCEPTING`» — reproduce exactly: коды и HTTP-статусы отказов, значения `closedReason`; причина `TRAINER_NOT_ACCEPTING` идёт в поле `reason` тела ошибки, как у прежнего `TEST_RUN_NOT_ACCEPTING` (`trainingError(code, reason)`; web читает `ApiRequestError.reason`), у `TEST_RUN_RUNNING` — `testRunId` и `testRunTitle`; правило `chat.retryable`, поведение `chat.status`, поля, удалённые из `TestRunSummary`
- DD §Data Model, `cap_usd` и `capped_at`; Invariants 1, 2 — reproduce exactly: что переписывает запись окна
- `docs/features/turn-context/design-server.md` KD-5 — consumes: сообщение `retry` с оживлением и `isRetryable`
- `docs/adr/ADR-0022-one-database-and-nestjs-modules.md` — запросы только в `packages/db`

#### Work Items
- [x] 1. Контракт: `TEST_RUN_NOT_ACCEPTING` заменён на `TRAINER_NOT_ACCEPTING`. Набор причин закрытия — `working`, `taken`, `agent_deleted`. Вид беседы несёт `training.closedReason`, а у `TestRunSummary` нет `canSend` и `closedReason`. Прежний набор причин прогона удалён, если без потребителей. Сборка `apps/web` починена минимально: поле ввода прогона открыто, когда `training.closedReason` пуст, строка причины знает только новые причины. Экраны переделывает часть `web` — covers DD §Contract Definitions «Вид беседы: изменённые поля», «Ошибка `TRAINER_NOT_ACCEPTING`»
- [x] 2. Одна чистая функция `apps/api` считает причину закрытия беседы тренера по фактам обучения и прогона. Она заменяет `closedReason` из `test-run-rules.ts` и проверку фазы в `ControlOperations` — covers KD-1, AC-01.3, AC-01.4, AC-01.5, DC-2
- [x] 3. `ControlOperations` пропускает сообщение и повтор только к корню дерева обучения, обучения и прогона одинаково. Повтору прошлой задачи, запуску теста и их сабагентам отвечает как отсутствующему агенту, а перезапуск отказывает всему дереву, как сегодня. Проверка фазы прогона, её зависимости и код `TEST_RUN_NOT_ACCEPTING` удалены из `agents` вместе с переводом этого кода в `chat.errors.ts` — covers KD-1 (третий абзац), DC-1
- [x] 4. Доставка сообщения в беседу со строкой `trainings` зовёт правило и, когда сообщение оживляет законченный корень, проверки оживления по KD-1. Права начавшего читаются из его текущих ролей, а не из запроса. Это одна общая точка для отправки сотрудника, отложенного сообщения, расписания и трекера. Причина закрытия даёт 409 `TRAINER_NOT_ACCEPTING`, отказ проверки — коды старта, и при отказе ничего не записано. Оживляющее сообщение в той же транзакции пишет потолок «расход дерева + `trainingCapUsd` настроек» и снимает `capped_at`. Сообщение в разговор, где корень ждёт сообщений, потолок не трогает — covers KD-1, KD-2, Flow 1, Flow 3, AC-01.1, AC-01.2, AC-05.1, AC-05.2, AC-06.1 – AC-06.4, AC-06.6, DC-7, DC-8
- [x] 5. Повтор беседы тренера проходит ту же причину закрытия и проверки оживления, затем правило повтора turn-context. Потолок он не меняет — covers Flow 2 (ветка отказа), AC-05.3, AC-06.1 (повтор)
- [x] 6. Маршрут `POST /api/agents/:agentId/messages`, адресованный корню дерева обучения, идёт через ту же проверку и окно (Notes, «Решения плана», 1) — covers KD-1, Invariant 1
- [x] 7. Вид беседы и вид страницы агента (`AgentPageView`, Notes, «Решения плана», 3): `training.closedReason` из правила, `chat.retryable` для беседы тренера по DD, `chat.status` — как у обычной беседы при пустой причине. Правило «только чтение» документов беседы следует тому же признаку. `TestRunView.canSend` считает то же правило. Отложенные сообщения считают `TRAINER_NOT_ACCEPTING` закрытой беседой — covers DD §Contract Definitions (`GET .../history`, `TestRunView`), KD-1 (последний абзац)

#### Proof Obligations
- KD-1 (правило), AC-01.3 – AC-01.5, DC-2: `unit`, таблица над чистой функцией. Обучение: корень `queued`/`running`/`waiting` — `working`; `completed`/`stopped`/`failed` — пусто; агент удалён — `agent_deleted`. Прогон: фазы `dialog`, `result`, `ended` — пусто; `working` — `working`; взят агент — `taken`; созданный агент удалён — `agent_deleted`; без агента — не `agent_deleted`. Красная, если законченное обучение или прогон, остановленный на потолке, снова закрыты, или работающий тренер принимает сообщение.
- `delayed-message.spec.ts`: строка нового кода заменяет строку прежнего; нового теста нет.
- AC-01.1, AC-01.2, AC-05.1 – AC-05.3, AC-06.1 – AC-06.4, AC-06.6, AC-06.7, DC-1, DC-7, DC-8 — `integration`/`e2e`, шаг тестов (Notes).

#### Operational Verification
Проход проверки части (Notes), пункт 1: без платных вызовов. Сообщение в беседу работающего обучения — 409 `TRAINER_NOT_ACCEPTING` `working`. Сообщение в законченное обучение при снятом у роли праве обучать своих агентов — 403 `TRAINING_FORBIDDEN`, `trainings.cap_usd` и очередь не изменились. Сообщение в законченное обучение агента с выключенным самообучением — 409 `SELF_LEARNING_OFF`. Сообщение и повтор в беседу повтора прошлой задачи через `POST /api/agents/:id/...` — 404 `AGENT_NOT_FOUND`. Вид беседы законченного обучения — `training.closedReason: null`.

#### Investigation Notes

- Правило — `trainerClosedReason` в `apps/api/src/training/training-rules.ts` (таблица в `training-rules.spec.ts`); порядок: `taken`, затем `agent_deleted`, затем `working`. Факты читает `TrainingService.closedReason(row)` (статус корня, фаза прогона через `runPhase`, `findAny` агента); его зовут вид беседы, «только чтение» документов, страница агента и `TestRunView.canSend`.
- `TrainingService.admit(row, ownerId, 'message' | 'retry')` — причина закрытия, затем для законченного корня проверки старта с правами начавшего (`IdentityDirectory.rightsOf` → `IdentityUsersRepository.rights`), затем для сообщения `TrainingsRepository.openWindow` (потолок = `sumTree` + `trainingCapUsd`, `capped_at` = null). Проверки обучения делит со стартом `startableTarget` (право, идущий прогон агента, флажок); `TRAINING_RUNNING` оживления — любая незаконченная строка агента. `ConversationsService.deliver` зовёт `admit` и `control.send` в одной `db.transaction` (присоединяется к транзакции вызывающего), `retry` — перед `control.retry`.
- Пункт 6: маршрут `POST /api/agents/:agentId/messages` до корня не доходит — `AgentControlService.agent()` отвечает `AGENT_NOT_FOUND` любому корню, корню дерева обучения тоже; новой проверки не понадобилось. Остальные агенты дерева отсекает `ControlOperations` (`trainingTreeMember`).
- `ControlOperations` больше не зависит от `TrainingsRepository`, `AgentsRepository`, `ConversationTasksRepository`, `RuntimeModelCallsRepository`; `AgentsError.closedReason` и код `TEST_RUN_NOT_ACCEPTING` удалены. `TestRunClosedReasonSchema` заменён `TrainerClosedReasonSchema`.
- Web (только сборка): `TestRunFooter` получил проп `closedReason`; строка `agent_deleted` берёт готовый текст `errors.library.testRun.agentDeleted`. Ключи `chat.testRun.closed` и `errors.library.testRun.trainingRunning` остались без потребителя — их убирает или переиспользует часть `web`.

Files changed: packages/contracts/src/agents/training.ts, packages/contracts/src/conversations/chat.ts, packages/agents/src/errors.ts, packages/agents/src/operations/control-operations.ts, packages/db/src/repositories/trainings.repository.ts, packages/db/src/repositories/identity-users.repository.ts, apps/api/src/identity/identity-directory.ts, apps/api/src/training/training-rules.ts, apps/api/src/training/training-rules.spec.ts, apps/api/src/training/test-run-rules.ts, apps/api/src/training/test-run.service.ts, apps/api/src/training/training.service.ts, apps/api/src/training/training.errors.ts, apps/api/src/training/training-api.module.ts, apps/api/src/chat/chat.module.ts, apps/api/src/chat/chat.errors.ts, apps/api/src/chat/agent-control.service.ts, apps/api/src/chat/threads/conversations.service.ts, apps/api/src/chat/threads/conversation-view.ts, apps/api/src/chat/threads/test-run-summary.ts, apps/api/src/chat/delayed/delayed-message.ts, apps/api/src/chat/delayed/delayed-message.spec.ts, apps/web/src/features/chat/thread/test-run-footer.tsx, apps/web/src/features/chat/thread/thread.aui.tsx, apps/web/src/features/library/library-errors.ts, apps/web/src/test/fixtures.ts, apps/web/src/features/chat/feed/to-feed.test.ts, apps/web/src/test/int/self-learning-web.int.test.tsx

### Phase 2: Раунды обучения — версия раунда, `retrain`, передача хода, итог раунда
**Purpose**: сообщение в законченное обучение отдаёт ход модели: на вопрос она отвечает, на просьбу переобучить вызывает `retrain`, и новый раунд идёт как первое обучение. Результат обучения — последний раунд, его итог — запись `notice` с `trainingRound`.
**Depends on**: Phase 1 — правило продолжения и оживление

#### Target Files
- `packages/db/src/schema/trainings.ts` (колонки `proposed_version_id`, `round`, `round_started_at`); `packages/db/src/migrations/` — пересоздаётся (Work Item 1); `trainings.repository.ts` (запись и очистка версии раунда, запись раунда `retrain` с номером и началом раунда); `agents.repository.ts` (`findTrainingVersion` удаляется, если без потребителей)
- `packages/contracts/src/agents/training.ts` (`TRAINER_TOOLS` — `retrain` в конце; `TrainingView.round`), `packages/contracts/src/conversations/chat.ts` (`trainingRound` записи `notice`; `ConversationTrainingSchema.agentName` и `round`)
- `packages/agents/src/training/`: `trainer.ts` (передача хода, ходы, показ `retrain`), `trainer-tools.ts` или новый файл инструмента рядом с `propose-version.ts`, `propose-version.ts`, `trainer-step.ts` (итог раунда), `training-reads.ts` (предел «до пяти» переезжает сюда к `pastTaskIds`), `pool.ts`; unit-таблица передачи хода рядом с `trainer.ts`; `model/provider-messages.ts`, если список инструментов там должен знать `retrain`
- `packages/agents/src/agent/own-tools.ts` — сборка `retrain` рядом с `createTrainerTools` и `createProposeVersionTool`, с репозиторием задач беседы для перезаписи пула
- `packages/agents/src/operations/training-operations.ts` — старт читает перенесённый предел
- `apps/api/src/training/training.service.ts` (вид, активация, состояние — версия из колонки; `TrainingView.round` и `startedAt`); `test-run.service.ts` — `startedAt` не меняется
- `apps/api/src/chat/threads/conversations.service.ts` (вид беседы: строка агента через `AgentsRepository.findAny` вместо `agents.exists`), `threads/conversation-view.ts` (`trainingOf` — `agentName`, `round`), `agent-control.service.ts` (страница агента строит `training` тем же `trainingOf`, Notes, «Решения плана», 3)
- `apps/web`: только сборка — литералы `ConversationTraining` и `TrainingView` в `src/test/fixtures.ts`, `src/test/msw-server.ts`, `features/chat/feed/to-feed.test.ts`, `src/test/int/self-learning-web.int.test.tsx` получают нейтральные значения новых полей

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — колонки `proposed_version_id`, `round`, `round_started_at` (new, DD KD-4)
- `docs/code-system/patterns/tool-declaration.md` — `retrain`, собственный инструмент тренера (new, DD KD-4)
- `docs/code-system/patterns/step-handler.md` — `Trainer.modelStep`, шаг раунда обучения (extended)
- `docs/code-system/patterns/builtin-record.md` — промпт встроенного тренера правится в строках встроенной миграции

#### Contracts
- DD KD-4, KD-5, KD-7; Flow 1 от «ход тренера на модели беседы»; §State Transitions — implements
- DD §Data Model — reproduce exactly: колонки `proposed_version_id`, `round`, `round_started_at`, внешний ключ, умолчания и кто их пишет и очищает; что `retrain` переписывает в строке
- DD §Contract Definitions: `TrainingView` (`round`, `startedAt`), `GET .../history` и «Вид беседы: изменённые поля» (`training.agentName`, `training.round`), `activate` (коды отказа), «Запись `notice`: новое поле», «Раунд обучения в истории тренера», «Модель видит» — reproduce exactly: когда `agentName` и `round` пусты, поля `trainingRound`, коды `TRAINING_BASE_CHANGED` и `TRAINING_NOT_ACTIVATABLE` и их условия, когда `retrain` показан и чем отказывает, о чём промпт
- `docs/features/self-learning/design-training.md` KD-3, KD-4 — consumes: повторы, судья и пул раунда, как в первом обучении
- `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md` — колонка — внешний ключ с индексом
- `packages/db/CLAUDE.md` — две миграции: схема генератором, встроенные строки руками

#### Work Items
- [x] 1. У `trainings` колонка `proposed_version_id`: внешний ключ на `agent_versions` с индексом, пустая, пока раунд не предложил версию. Правило удаления — Notes, «Решения плана», 2. Ещё две колонки: `round` — целое, не пустое, по умолчанию 1; `round_started_at` — `timestamptz`, не пустое, по умолчанию `now()`. Миграции пересобраны по процедуре (Notes, «Пересборка миграций»). В восстановленном `0001_builtin_rows.sql` промпт версии тренера получает абзац «после итога»: на вопрос — ответ текстом, на просьбу переобучить — `retrain`; повторный `db:generate` изменений не находит — covers KD-4, §Data Model, DD «Модель видит» (промпт), §Part «Constraints»
- [x] 2. `propose_version` обучения пишет версию в колонку. Второй вызов в раунде отклоняется, когда версия у раунда уже есть. Прогон колонку не пишет и считает раунды, как сегодня. Шаг тренера, вид обучения, активация и состояние карточки читают версию раунда из колонки. Активация сверяет активную версию с базой раунда — covers KD-4, AC-03.5, AC-03.6, DC-6 (второй `propose_version`), Invariant 4
- [x] 3. Передача хода в обучении по KD-5: шаг кодовый, только пока идёт раунд кода. Правило читает историю из таблицы. Каждое сообщение сотрудника начинает новый ход и в обучении — covers KD-5, AC-03.1, DC-5
- [x] 4. Инструмент `retrain` без аргументов. Он показан модели только в обучении и только после закрытия задачи «Предложить новую версию». В коммите своего шага пишет базой активную версию агента, выбирает до пяти новейших подходящих прошлых задач правилом старта, пишет их новым списком сравнения, очищает версию раунда и включение, ставит `round = round + 1` и `round_started_at` — время коммита, и переписывает пул шестью задачами, первая выполнена. Прогон `round` и `round_started_at` не меняет никогда. Без подходящих прошлых задач отказывает, и строка не меняется. Результат несёт число выбранных задач — covers KD-4, Flow 1, AC-03.2, AC-03.3, AC-03.4, DC-6
- [x] 5. Шаг, решивший последнюю пару раунда с версией, пишет в историю тренера `notice`: английский текст для модели (номер версии, счёт вердиктов, вердикт и причина по задаче) и поле `trainingRound` (номер версии и четыре счёта). Раунд без версии записи не получает — covers KD-7, AC-03.1, AC-03.5
- [x] 6. `TrainingView` несёт `round` из `trainings.round`, а `startedAt` — из `trainings.round_started_at`, то есть начало последнего раунда. `startedAt` вида прогона не меняется — covers DD §Contract Definitions (`TrainingView`), §Data Model (`round_started_at`), AC-03.5
- [x] 7. Вид беседы и страница агента несут `training.agentName` и `training.round`. Строка агента читается `AgentsRepository.findAny` вместо `agents.exists`: агент жив, если у строки нет пометки удаления; имя берётся из строки и остаётся после удаления, когда `agentId` уже пуст; без агента — `null`. `round` — номер раунда обучения, у прогона `null` — covers DD §Contract Definitions «Вид беседы: изменённые поля» (`training.agentName`, `training.round`), KD-4

**СТОП после фазы 2: оркестратор пересоздаёт `overture_os` и тестовую базу (Notes, «Пересоздание баз»). Фаза 3 начинается только после этого.**

#### Proof Obligations
- Пункты 6 и 7 — нового unit-теста нет: это перенос значений строки в вид без ветвления. Их проверяет шаг тестов (Notes).
- KD-5, AC-03.1, DC-5 (и DC-3 для обучения): `unit`, таблица над правилом передачи хода. Строки: разбор не кончился — модель; задача 4 закрыта или версия есть, задача 6 открыта, сообщения сотрудника после `propose_version` нет — код; то же с сообщением после `propose_version` — модель; задача 6 закрыта — модель. Красная, если сообщение после итога или после остановки посреди повторов отдаёт ход коду (тренер закончится без ответа или снова потратит деньги на брошенный раунд), или повтор после сбоя в раунде кода отдаёт ход модели.
- AC-03.2 – AC-03.6, DC-6, KD-7 — `integration`/`e2e`, шаг тестов (Notes).

#### Operational Verification
Проход проверки части (Notes), пункт 2: `\d app.trainings` — три колонки с умолчаниями, внешний ключ, индекс; промпт версии тренера в базе содержит новый абзац. Платный пункт 4 Notes проверяет раунд целиком.

#### Investigation Notes

- Правило передачи хода — `trainingMove` в `packages/agents/src/training/trainer-step.ts` (таблица в `trainer-step.spec.ts`). Входы: версия раунда есть (`trainings.proposed_version_id`), задачи 4 и 6 закрыты, сообщение сотрудника в сообщениях этого шага (оно ещё не в таблице), `MessagesRepository.succeededSinceLastMessage(trainer, 'propose_version')` — из таблицы, только когда версия есть. Раунд без версии (задача 4 закрыта, версии нет) — код, если этот шаг не доставляет сообщение сотрудника: якоря `propose_version` у него нет.
- `retrain` — `training/retrain.ts`, собран в `own-tools.ts`. Прошлые задачи выбирает `prepare` (вне транзакции, `AccessGate`), запись — `TrainingsRepository.startRound` (база = активная версия из `findAny`, `round + 1`, `round_started_at = now()`, версия и включение очищены) и перезапись пула `POOL_TASKS`. Показ: `Trainer.offeredDeclaration` убирает `retrain`, пока задача 4 открыта; в прогоне его нет в `kindTools`. Отказ кодом `not_allowed`. `COMPARISONS_MAX` и `comparisonsOf` — в `training-reads.ts`, их читают старт и `retrain`.
- Версия раунда: `propose_version` обучения отказывает при непустой колонке и пишет её `setProposedVersion`; `runTrainerStep` читает версию по колонке из строки, которую ему передаёт `Trainer.modelStep`; `TrainingService.proposedOf` — вид, активация, карточка. `AgentsRepository.findTrainingVersion` удалён; `agents.exists` остался (его зовёт `library-chat.service.ts`).
- Итог раунда — `notice` с `trainingRound` пишется в коммите шага, решившего последнюю пару, после записи пула. `trainingRound` добавлен в обе схемы `notice` (contracts `HistoryEntrySchema` и `agents` `history-entries.ts`), схема — `TrainingRoundSchema` в contracts.
- Промпт тренера: абзац «After the summary …» после абзаца «Only if nothing would make the agent better …» раздела обучения; JSON строки проверен, `cmp` — разница только в строке промпта; повторный `db:generate` — «No schema changes».
- `trainingOf` принимает строку агента (`findAny`) вместо флага: `agentName` — имя строки и после удаления, `round` — `null` у прогона. Web: только нейтральные значения новых полей в `to-feed.test.ts` и `self-learning-web.int.test.tsx`.

Files changed: packages/contracts/src/agents/training.ts, packages/contracts/src/conversations/chat.ts, packages/db/src/schema/trainings.ts, packages/db/src/migrations/0000_schema.sql, packages/db/src/migrations/0001_builtin_rows.sql, packages/db/src/migrations/meta/0000_snapshot.json, packages/db/src/migrations/meta/0001_snapshot.json, packages/db/src/migrations/meta/_journal.json, packages/db/src/repositories/trainings.repository.ts, packages/db/src/repositories/agents.repository.ts, packages/agents/src/training/retrain.ts, packages/agents/src/training/trainer.ts, packages/agents/src/training/trainer-step.ts, packages/agents/src/training/trainer-step.spec.ts, packages/agents/src/training/propose-version.ts, packages/agents/src/training/training-reads.ts, packages/agents/src/agent/own-tools.ts, packages/agents/src/session/history-entries.ts, packages/agents/src/operations/training-operations.ts, apps/api/src/training/training.service.ts, apps/api/src/chat/threads/conversation-view.ts, apps/api/src/chat/threads/conversations.service.ts, apps/api/src/chat/agent-control.service.ts, apps/web/src/features/chat/feed/to-feed.test.ts, apps/web/src/test/int/self-learning-web.int.test.tsx

### Phase 3: Повтор с места сбоя и модель судьи
**Purpose**: повтор упавшего тренера (и сообщение в прогон) заново стартует только оборванные запуски текущего раунда. Судья обучения и прогона идёт на модели версии тренера.
**Depends on**: Phase 2 — версия раунда из колонки и передача хода

#### Target Files
- `packages/agents/src/training/trainer-step.ts`, `test-run-step.ts` и `test-run-step.spec.ts`; чистое правило сброса оборванных запусков и его unit-таблица рядом
- `packages/agents/src/training/judge.ts` — только если модель судьи передаётся через него

#### Patterns
- `docs/code-system/patterns/step-handler.md` — шаг раунда обучения и шаг раунда прогона (extended, DD KD-3)
- `docs/code-system/patterns/pure-decision.md` — правило «какие запуски сбросить» (extended)

#### Contracts
- DD KD-3, KD-6; Flow 2; Flow 3 («оборванные тесты раунда снова стартуют», судья) — implements
- DD Invariants 3, 5 — reproduce exactly: что стартует заново и где; какая модель у судьи
- `docs/features/create-and-test/design-trainer-dialog.md` KD-7 — consumes: раунды прогона — его версии

#### Work Items
- [x] 1. Шаг кода раунда, который доставляет сообщение `retry` (в прогоне — и сообщение сотрудника), сначала возвращает в начальное состояние каждую пару обучения и каждый тест прогона текущего раунда, у которых нет вердикта и чей запуск кончился `stopped`. Пара стартует оба повтора заново, тест — свой запуск. Решённые пары и оценённые тесты не трогаются. В остальных шагах остановленный запуск решается как сегодня (`not_compared` / провал) и по кругу не стартует. В лог — число перезапущенных запусков — covers KD-3, Flow 2, Flow 3, AC-02.1, AC-02.2, AC-02.3, DC-3, DC-4, Invariant 3
- [x] 2. Судья обучения и судья прогона идут на модели версии, с которой тренер стартовал, а без неё — на модели чата по умолчанию. Выбор сотрудника в беседе тренера судью не меняет; повторы и запуски тестов берут модель своей версии, как сегодня — covers KD-6, AC-07.3, AC-07.4, DC-9, Invariant 5

#### Proof Obligations
- KD-3, AC-02.2, AC-02.3, Invariant 3: `unit`, таблица над правилом сброса. Строки обучения: пара с вердиктом — без изменений; пара без вердикта, один повтор `stopped`, другой `completed` — оба повтора сброшены; пара с идущим повтором — без изменений. Строки прогона: тест с вердиктом — без изменений; тест без вердикта с запуском `stopped` — сброшен. Красная, если решённая пара или оценённый тест стартуют снова (двойная оплата) или оборванный запуск остаётся без нового старта.
- DC-4 (сброс только в шаге оживления), DC-9, AC-07.1 – AC-07.5 — `integration`/`e2e`, шаг тестов (Notes). AC-07.1, AC-07.2, AC-07.5 держит существующий код (маршрут выбора, перенос выбора в `BaseAgent.step`, CHECK `conversations_next_choice_check`); новых строк кода фаза для них не пишет.

#### Investigation Notes

- Правило сброса — `withStoppedPairsReset` и `withStoppedTestsReset` в `packages/agents/src/training/stopped-runs.ts` (таблица в `stopped-runs.spec.ts`). Пара сбрасывается, когда вердикта нет, оба повтора кончились и один `stopped` (id повторов → `null`, `needsStart` стартует оба заново); тест — когда вердикта нет и запуск раунда `stopped` (слот раунда убирается, `roundStart` стартует заново). Повтор, который ещё идёт, не трогается.
- Признак шага оживления — `startsTurn(ctx.messages)` (`user_message` или `retry`). В обучении шаг кода с `user_message` не бывает (KD-5 отдаёт его модели), поэтому там это ровно `retry`. Статусы запусков читаются до шага; тот же сброс применяется к строке, перечитанной в коммите. Лог: `pairsRestarted` в `trainer step`, `test run stopped tests restarted` с числом.
- Модель судьи — `judgeModel(trainer)` в `trainer-step.ts`: `chainModel` с моделью версии тренера (`caller.run.version`, её выбор сотрудника не меняет), без модели вызывающего, иначе модель чата по умолчанию; без модели — ошибка шага. Его зовут оба судьи; `judge.ts` не менялся.
- Повторный старт идёт с прежним `callId` (`replay:{n}:{kind}`, `test:{n}:{k}`): `start_call_id` не уникален, вид делегаций тренера по нему не строится.

Files changed: packages/agents/src/training/stopped-runs.ts, packages/agents/src/training/stopped-runs.spec.ts, packages/agents/src/training/trainer-step.ts, packages/agents/src/training/test-run-step.ts

## Notes

**Решения плана** (DD их не называет; подтверждает `technical-designer`, работа идёт на них):
1. `POST /api/agents/:agentId/messages` в корень дерева обучения идёт через ту же проверку продолжения и окно, что отправка в беседу (фаза 1, пункт 6). Без этого маршрут агента оживлял бы тренера без проверки прав и без нового окна (Biggest risk).
2. `trainings.proposed_version_id` — `ON DELETE cascade`, как `base_version_id`: версии удаляются только вместе с агентом, а с ним уходит и строка обучения.
3. `ConversationTrainingSchema` общий для вида беседы и страницы агента (`GET /api/agents/:agentId/history`, `agent-control.service.ts` через тот же `trainingOf`). На странице агента `training.closedReason` — причина закрытия корня дерева по тому же правилу, и для корня, и для страницы повтора или запуска теста. `training.agentName` и `training.round` (фаза 2) там — те же значения, что в виде беседы этого дерева.

**Пересборка миграций (фаза 2, пункт 1; по одной команде, в переднем плане).** Скопировать `packages/db/src/migrations/0001_builtin_rows.sql` в scratchpad. Удалить `packages/db/src/migrations/` целиком и положить пустой журнал `meta/_journal.json` (`entries: []`): без него `drizzle-kit generate` не стартует. Затем `pnpm --filter @overture-os/db db:generate --name schema` и `pnpm --filter @overture-os/db exec drizzle-kit generate --custom --name builtin_rows`. В новый `0001_builtin_rows.sql` вернуть сохранённый текст с одной правкой промпта тренера: `prompt` — одна строка JSON с разделителями `\n` и `\"`; после правки проверить байты (`cmp` с копией, разница только в промпте). Повторный `db:generate` — «No schema changes». Ни `db:migrate`, ни иная команда к базе не запускаются.

**Пересоздание баз (оркестратор, после фазы 2, до фазы 3).** В тихой точке, без идущих исполнителей и тяжёлых команд: дамп `overture_os`, drop/create, `pnpm --filter api build`, `pnpm --filter api db:migrate`, вернуть пользователей, провайдеров, модели и права, выставить последовательности. Тестовую базу `overture_os_test` — drop/create и migrate с `DATABASE_URL` на неё, проверка `select current_database()` перед любой командой. Промпт тренера приходит в базу только так: строки встроенной миграции уже мигрированные базы не перечитывают.

**Проверка части (оркестратор, после фазы 3).**
1. Operational Verification фазы 1 (`curl` с заголовком `Origin`, вход сотрудником разработки, skill `browser-check` поднимает api и web).
2. Operational Verification фазы 2 (`psql` через `docker exec` контейнера Postgres, только чтение).
3. По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Int/e2e локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
4. Платный проход (только оркестратор, оценка до и фактическая стоимость после, остановка при разгоне расхода): обучение агента до итога → вопрос (ответ без повторов и судьи) → «переобучи» (пул из шести задач, новая версия, повторы, судья, `notice` с `trainingRound`, вкладка — второй раунд) → активация. Сбой посреди повторов воспроизводится остановкой тренера в раунде кода, затем сообщение: ход у модели, оборванные повторы не стартуют (DC-5).

**Факты для исполнителя.**
- **Правило и вид.** Сегодня беседа прогона закрывается по `closedReason` в `apps/api/src/training/test-run-rules.ts` и второй копией — `ControlOperations.testRunClosed` в `packages/agents`. Вид беседы зовёт `readOnlyTree` для `chatStatus` и для правила «только чтение» документов (`ConversationsService.readOnly`). Повтор беседы тренера сегодня `retryable: false`, а `ControlOperations.retry` отвечает дереву обучения `AGENT_NOT_FOUND`.
- **Точка доставки.** `ConversationsService.deliver` — общая для `send`, `sendWithoutKey` (отложенные, расписания, трекер) и открывает транзакцию через вызывающего. `retry` идёт мимо неё. `AgentControlService.send` зовёт `control.send` своей транзакцией с ключом отправки.
- **Права.** `AuthUser` есть только в запросе. Права ролей по пользователю сегодня собирает чтение сеанса (`identity-sessions.repository.ts`, агрегаты прав ролей), а `LibraryService.trainingTarget` хочет `id`, `isAdmin`, `managePlugins`, `trainAny`. Для оживления нужно то же чтение по id владельца: расширить существующий репозиторий, а не заводить новый. Проверки старта — `TrainingService.start` (`running`, `SELF_LEARNING_OFF` у встроенного агента и при выключенном флажке) и `TestRunService.start` (`trainOwn`, `runningTestRun`).
- **Модули.** `TrainingApiModule` ничего не экспортирует и не импортирует `ChatModule`: экспорт `TrainingService` и импорт в `ChatModule` цикла не дают.
- **Ошибки.** «`TRAINER_NOT_ACCEPTING` с `closedReason`» в DD называет набор значений, а не новое поле тела: причина идёт в `reason`, как сейчас. `ANSWERS` в `training.errors.ts` — `Record<TrainingErrorCode, …>`: новый код без строки не соберётся. `apps/web/src/features/library/library-errors.ts` — `switch` по `TrainingErrorCode`.
- **Позиционные константы.** `TRAINER_TOOLS` читают по индексу и деструктуризацией (`propose-version.ts`, `trainer-tools.ts`, `trainer.ts`, `test-run-summary.ts`): `retrain` добавлять только в конец. `Trainer.kindTools` разворачивает весь `TRAINER_TOOLS`, поэтому без отдельного условия `retrain` попал бы в каждый шаг обучения и в прогон. По `packages/agents/CLAUDE.md` инструмент, который нельзя вызвать сейчас, не показывается; отказ остаётся защитой.
- **Версия раунда.** Сегодня её ищут по `agent_versions.training_id` (`findTrainingVersion`): `Trainer.modelStep`, `propose-version.ts`, `TrainingService` (вид, активация, состояние). С двумя раундами это чтение вернуло бы первую версию. Прогон читает `trainingVersions` и не меняется.
- **Старт обучения.** Прошлые задачи выбирает `pastTaskIds` (`training/training-reads.ts`), а предел — локальная константа `COMPARISONS_MAX = 5` в `operations/training-operations.ts`; она переезжает к `pastTaskIds`, и старт и `retrain` читают одну константу. Пул — `POOL_TASKS` (`training/pool.ts`). Перезапись пула — `ConversationTasksRepository.write`, как при старте; в `TrainerToolsDeps` этого репозитория сегодня нет. Собственные инструменты тренера собирает `agent/own-tools.ts`.
- **Модель судьи.** Сегодня обучение и прогон передают судье `trainer.caller.run.model` — модель беседы, которую меняет выбор сотрудника. Цепочка «модель версии, иначе модель чата по умолчанию» уже есть в начале раунда прогона (`test-run-step.ts`, `access.defaultChatModel()`).
- **Окно.** Бюджет (`training-budget.ts`) сравнивает `sumTree` с `cap_usd` строки и ставит `capped_at` через `markCapped`. Записи «новый потолок и пустой `capped_at`» сегодня нет.

**Что сломается в существующих int/e2e** (их чинит шаг тестов; сейчас — только сборка):
- `apps/api/test/create-and-test-run.int.e2e-spec.ts` — 409 `TEST_RUN_NOT_ACCEPTING` и причины `capped`/`stopped`/`failed`/`training_running`, `canSend` в сводке: теперь `TRAINER_NOT_ACCEPTING` только с `working`/`taken`/`agent_deleted`, а законченный прогон принимает сообщение. Судья прогона — по модели версии тренера.
- `apps/api/test/self-learning-training.int.e2e-spec.ts` — законченное обучение больше не закрыто (сообщение и повтор корню принимаются, вид — `closedReason: null`). TR-3 (потолок) остаётся, но сообщение после него теперь открывает окно. Версия обучения — из колонки.
- `apps/api/test/document-coediting-server.int.e2e-spec.ts` INT-3 — правило «только чтение» вставляет строку `trainings` в обычную беседу и ждёт «обучение — только чтение», «закрытый потолком прогон — только чтение». Теперь правило идёт по причине закрытия, и обе строки станут записываемыми.
- `apps/api/test/composer-context-delayed.int.e2e-spec.ts` — если где-то ждёт прежний код закрытой беседы.
- Любая спека, которая ждёт `AGENT_NOT_FOUND` или `RETRY_NOT_AVAILABLE` на сообщение или повтор в корень обучения (turn-context, live-feed): теперь корень принимает. `AGENT_NOT_FOUND` повтору прошлой задачи (TR-1) остаётся.
- `apps/web/src/test/int/self-learning-web.int.test.tsx` и `apps/web/src/test/fixtures.ts` — `canSend`, прежние причины, `TEST_RUN_NOT_ACCEPTING`; экранные ожидания переписывает часть `web`.

**Входы для тестов** (пишутся после проверки владельцем, в пределах лимитов `integration-e2e-testing` на часть; сценарная модель, без платных вызовов; правила, доказанные unit-таблицами фаз 1–3, не повторяются):
- AC-01.1, AC-01.2, AC-05.1, AC-05.2, AC-05.4: сообщение в законченное обучение и прогон принято; потолок = расход + настройка, `capped_at` пуст; расход беседы и месячный — сумма окон.
- AC-05.3, DC-7: повтор и сообщение в ждущий разговор прогона потолок не меняют.
- AC-06.1 – AC-06.4, AC-06.6, DC-8: каждый отказ оживления — код старта, ни сообщения, ни потолка; отложенное сообщение с отказом — `not_accepted`, с `TRAINER_NOT_ACCEPTING` — `conversation_closed`.
- AC-06.7, DC-1: чужой сотрудник и администратор — 404 на сообщение, повтор и модель; повтор прошлой задачи и запуск теста — `AGENT_NOT_FOUND`; перезапуск в дереве — отказ; маршрут агента в корень проходит ту же проверку.
- AC-02.1 – AC-02.3, DC-4: повтор после сбоя в раунде кода стартует только оборванные повторы и тесты; остановка одного повтора при живом тренере — `not_compared` без перезапуска.
- AC-03.1 – AC-03.6, DC-6: вопрос — ответ без повторов; `retrain` — новый пул, база — активная версия, второй раунд — результат, итог первого — `notice`; второй `propose_version` в раунде — отказ; смена активной версии — `TRAINING_BASE_CHANGED`.
- DD 1.1, `round` и `agentName`: после `retrain` вид обучения и вид беседы показывают `round: 2`, а `TrainingView.startedAt` сдвинулся на начало второго раунда. После удаления агента `training.agentName` остаётся, а `training.agentId` пуст. У прогона `round` — `null`.
- AC-04.1, AC-04.2: сообщение в остановленный прогон с агентом — новая версия и тесты на ней; без агента — разговор о плане.
- DC-9: судья раунда после выбора другой модели тренеру идёт на модели версии тренера.
