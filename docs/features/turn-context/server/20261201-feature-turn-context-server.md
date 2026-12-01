---
feature: turn-context
part: server
design: design-server.md
temporary: true
---

# Work Plan: Контекст хода и управление ходом — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в восемь фаз. Фаза 1 — спайк на реальных моделях: механизм KD-3 (уровень рассуждения и возврат частей рассуждения провайдеру) за одним швом вызова модели, без хранения и маршрутов. Дальше вертикальные срезы, сначала самые дешёвые и полезные: контекст хода и время отправки (фаза 2), модель беседы и выбор на следующий ход (фаза 3), рассуждение в вызове модели на механизме спайка (фаза 4), повтор (фаза 5), уведомление `child_waiting` (фаза 6), лимит запущенных агентов (фаза 7), режим согласования (фаза 8). Подход — risk-first, затем vertical slices: каждая фаза даёт наблюдаемое поведение через API.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия: заменённое удаляется в той же фазе вместе со своими тестами; слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем в браузере (входы — в Notes). Существующие int/e2e-тесты правятся только так, чтобы пакет собирался и тест не утверждал удалённое поведение.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, гоняет ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку (фикстуры, пустые формы, исчерпывающие карты — нейтральными значениями), без интерфейса: его строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются вовсе.
- **Схема.** По `packages/db/CLAUDE.md`: схемная миграция пересоздаётся генератором (`db:generate`), сгенерированный SQL руками не правится; строки по умолчанию — только в миграции встроенных строк. Пересоздание баз — шаг оркестратора в конце такой фазы (Notes, «Пересоздание баз»).
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки (`docs/code-system/*`, `docs/features/turn-context/design-server.md`). Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана; правка паттерна или DD — через `technical-designer` с точным текстом.
- **Платные вызовы** модели делает только оркестратор: оценка до, фактическая цена после (в Investigation Notes фазы), стоп при неконтролируемом расходе.

- **Does not change**: подтверждение изменяющих вызовов, бриф глубокого агента, цепочка выбора модели при старте без выбора сотрудника, месячная квота, предел шагов процесса и `RUNTIME_CONCURRENCY`; модель и уровень расписаний; экраны (часть `web`) (DD §Snapshot, §Part Out of scope).
- **Biggest risk**: возврат подписанных блоков рассуждения провайдеру в цикле инструментов (DD §Risks) — встречает фаза 1. Провал блокирует только фазу 4; фазы 2–3 и 5–8 от спайка не зависят.
- **Open questions**: два, см. Notes «Открытые вопросы» (`propose_steps` вне режима согласования; ключ Gemini для спайка) — у обоих есть значение по умолчанию, работа не стоит.
- **Design items no phase covers**: integration/E2E-доказательства всех FR — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Спайк S-1 — рассуждение через Mastra/AI SDK
**Purpose**: до работы над хранением и шагами проверить на реальных моделях механизм KD-3: общая настройка `reasoning`, части рассуждения ответа с метаданными провайдера и их возврат той же модели на следующем шаге цикла инструментов.

#### Target Files
- `packages/agents/src/model/mastra-turn.ts` (вызов, сообщения хода, результат хода)
- Одноразовый раннер вне коммита — в git-ignored `.temp/` (не коммитится)

#### Contracts
- DD KD-3, §Risks (первые два пункта) — implements, критерии проверки
- DD §Data Model `messages.content` (что хранит часть рассуждения: текст, метаданные провайдера, id модели) — reproduce exactly: состав полей

#### Work Items
- [x] 1. Шов вызова модели принимает уровень рассуждения и передаёт его общей настройкой SDK; уровень «выключено» не передаёт ничего, и запрос остаётся как сегодня — covers KD-3
- [x] 2. Шов возвращает части рассуждения ответа (текст, метаданные провайдера, id модели) и принимает их обратно в сообщении ассистента; шаги, хранение, маршруты и контракты не трогаются — covers KD-3, DD §Data Model `messages.content`
- [x] 3. Одноразовый раннер через этот шов: ключ и адрес провайдера читает из строки провайдера базы разработки (только чтение, ключ не печатается), части между вызовами проводит через JSON, как их проведёт хранение — covers DD §Risks

#### Proof Obligations
- KD-3 — проверка на реальных моделях (Operational Verification). Unit-доказательство возврата частей — в фазе 4.

#### Operational Verification
- Оркестратор, платно (оценка: Haiku, ≤10 коротких вызовов, < $0.05). (A) Модель Anthropic из каталога разработки, уровень «высокий»: вызов с одним инструментом → результат инструмента → следующий вызов с частями из JSON — провайдер принимает. Каждый уровень `low`/`medium`/`high` принят без 400; текст рассуждения в ответе читаемый, а не пустой (AC-02.6). Записать: что SDK кладёт в запрос на каждый уровень и при «выключено» (у текущих моделей Claude мышление может быть включено по умолчанию, а текст рассуждения пустым без запроса краткого изложения). (B) То же на одной модели Gemini с рассуждением и инструментами — если ключ Gemini есть (Notes, открытый вопрос 2).
- **Стоп-ворота.** Провал (A) или вывод, который меняет KD-3 (иная настройка, нужен запрос текста рассуждения), — отчёт оркестратору; оркестратор отдаёт точную правку KD-3 `technical-designer`; фаза 4 не начинается до исправленного KD-3. Провал (B) записывается; мера DD §Risks (администратор не отмечает такие модели) остаётся, план не меняется.

#### Investigation Notes

- Спайк выполнен 2026-12-01 (исполнитель, по разрешению оркестратора), модель `anthropic/claude-haiku-5-5`, два прогона, 13 вызовов. Стоимость по ценам каталога базы разработки — $0.0028 (≈4,4 тыс. входных и ≈4,7 тыс. выходных токенов; по ценам Haiku 4.5 было бы < $0.03).
- Что уходит в запрос: `low`/`medium`/`high` — `thinking: {type: "adaptive", display: "summarized"}` и `output_config.effort` с тем же значением; запрос краткого текста рассуждения (`display: "summarized"`) адаптер `@ai-sdk/anthropic` ставит сам. `off` — ни `thinking`, ни `effort`, запрос как сегодня. Ни один уровень не дал 400; текст рассуждения читаемый (431–1417 символов).
- `off` у Haiku 5.5 не выключает мышление: модель думает по умолчанию (адаптивно) и возвращает часть рассуждения с подписью и пустым текстом; выходных токенов столько же, сколько на `medium`. Это поведение и сегодня. По таблице адаптера Sonnet 5.5 и Opus 5.5 мышление выключить не дают вовсе.
- Адаптивное мышление решает само: на простых вопросах части рассуждения пусты на любом уровне.
- Возврат в цикле инструментов: ответ `high` с вызовом инструмента дал одну часть (текст и `providerMetadata.anthropic.signature`, 1400 символов); части прошли `JSON.stringify`/`JSON.parse` и ушли блоком `thinking` с подписью — провайдер принял (A2). Контроль без частей (A3) провайдер тоже принял, без 400, но модель думала заново (174 выходных токена против 59). На Haiku 5.5 возврат блока не обязателен, а сохраняет ход рассуждения и токены.
- (B) Gemini не выполнялся: ключа Gemini нет (Notes, вопрос 2).
- Шов: `AgentTurnCall.reasoning: ReasoningLevel` (`off` | `low` | `medium` | `high`, обязательное; `ModelClient` пока шлёт `off`); `AgentTurnGeneration.reasoning: ReasoningPart[]` (`text`, `providerMetadata` или `null`, `model` — id каталога); у сообщения ассистента необязательное `reasoning`, которое уходит частями `reasoning` с `providerOptions`. Какие ответы несут части, решает вызывающий — это правило фазы 4 (`provider-messages.ts`).
- Для фазы 4: ответ на `off` (и на любом уровне) может нести часть с пустым текстом и подписью — вид истории должен отдавать `null` при пустом тексте.
- Раннер: `.temp/turn-context-spike/spike.ts` (git-ignored), запуск `packages/agents/node_modules/.bin/tsx .temp/turn-context-spike/spike.ts`; провайдер и модель читаются из базы разработки транзакцией только для чтения, ключ не печатается.
- Files changed: `packages/agents/src/model/mastra-turn.ts`, `model-client.ts`, `testing.ts`, `mastra-turn.spec.ts`, `model-client.spec.ts`, `model-client-partial-text.spec.ts`, `provider-rejection.spec.ts` (последние пять — `reasoning` в дублёрах и вызове).

### Phase 2: Контекст хода и время отправки
**Purpose**: каждый шаг знает дату, пояс и имя сотрудника, а каждое сообщение сотрудника — время отправки; пояс сотрудника хранится в профиле.

#### Target Files
- `packages/db` (схема `identity_users`, репозиторий пользователей; миграции), `packages/contracts` (`me`, записи истории)
- `packages/agents/src/agent/step/step-common.ts`, `model-step.ts`, `compaction-step.ts`, `model/provider-messages.ts`, `agent/base-agent.ts`, `session/sessions.ts`, `history-entries.ts`
- `apps/api` (`auth.controller.ts`, `users.service.ts`, `schedules.service.ts`)

#### Patterns
- `docs/code-system/patterns/step-prompt-block.md` — блок контекста хода (новый, KD-1)

#### Contracts
- DD KD-1, §Contract Definitions `GET /api/auth/me`, `PUT /api/auth/me/time-zone`, «Профиль сотрудника», «Записи истории» (`sentAt`), «Модель видит» (блок и строка времени) — implements; reproduce exactly: коды ответов, формат `sentAt`
- DD §Data Model `identity_users.time_zone`, `messages.content`; §Constraints (NFR-02, NFR-03); Invariant 6
- `docs/adr/ADR-0001-durable-runtime-owner.md` — задача шага и её владелец

#### Work Items
- [x] 1. Пояс сотрудника хранится в профиле; маршрут сотрудника пишет его с проверкой по базе поясов IANA, `me` его отдаёт; новое расписание по умолчанию берёт пояс сотрудника, а без него — нынешнее правило — covers AC-01.8, AC-01.9
- [x] 2. Каждый шаг модели и шаг сжатия любого вида агента получает блок контекста хода, построенный по владельцу задачи шага: пояс по правилу KD-1 (расписание, затем сотрудник, затем система с пометкой), дата с днём недели, смещение на начало даты, имя, если не пустое; блок последний, после памяти — covers AC-01.1, AC-01.3–AC-01.7, DD §AC FR-01 (сжатие), NFR-02
- [x] 3. Записи `task` и `user_message` несут `sentAt`: для сообщения в беседе — время вставки строки очереди, для первой записи корня — время операции старта, у `task` сабагента — `null`; обе декларации формы содержимого (agents и contracts) совпадают — covers AC-01.2, DD §Data Model `messages.content`
- [x] 4. Модель видит строку времени отправки перед текстом каждого сообщения сотрудника и первой записи корня, в поясе блока; байты истории между шагами одного дня не меняются — covers AC-01.2, NFR-03
- [x] 5. Схемная миграция пересоздана генератором; оркестратор пересоздаёт `overture_os` и `overture_os_test` — covers DD §Constraints «Схема и база»

#### Proof Obligations
- AC-01.1, AC-01.3, AC-01.5, AC-01.6, NFR-03 (блок меняется только с датой, поясом или именем) — `unit`, одна таблица сборки блока и выбора пояса: Asia/Novosibirsk 00:30 при сервере в предыдущих сутках, пояс неизвестен, имя пустое, пояс расписания, день перехода на летнее время — красная, если дата берётся по поясу сервера, пояс системы не помечен, пустое имя попадает в текст или смещение считается не на начало даты.
- AC-01.2, AC-01.4, AC-01.7, NFR-02 — `integration`, шаг тестов после проверки владельцем (Notes).

#### Operational Verification
- Оркестратор, API локально на базе разработки: `PUT /api/auth/me/time-zone` с `Asia/Novosibirsk` — 204, с `Mars/Base` — 400 `VALIDATION_FAILED`; `GET /api/auth/me` отдаёт пояс. Платно (< $0.01): вопрос «какое сегодня число и день недели?» — ответ по поясу сотрудника; `GET .../history` — у сообщения `sentAt`.

#### Investigation Notes

- Миграция `0000_schema.sql` пересоздана `drizzle-kit generate --name schema`; `0001_builtin_rows.sql` — пустой файл `drizzle-kit generate --custom --name builtin_rows`, в который возвращён прежний текст. Дифф схемы — одна колонка `time_zone`. Базы `overture_os` и `overture_os_test` не пересоздавались — шаг оркестратора.
- Проверка пояса — в `TimeZoneBodySchema` (contracts) через `Intl.DateTimeFormat`, отказ даёт `ZodValidationPipe` (400 `VALIDATION_FAILED`); проверено: `Asia/Novosibirsk`, `UTC` — да, `Mars/Base`, пустая строка — нет. Шаг считает дату через `Temporal` (тот же ICU), поэтому записанный пояс шаг всегда знает; в `packages/agents/tsconfig.json` добавлена библиотека `ESNext.Temporal`, как в `apps/api`.
- Блок и строка времени: `agent/step/turn-context.ts` (`turnContextOf` — правило пояса и текст блока, `sentLine`, `readTurnContext`). Пояс расписания — по метке расписания последнего сообщения корня (`scheduleMarkOf`, как у `offeredTools`); удалённое расписание — пояс сотрудника. Блок последним в `withStepBlocks` (поле `turn`); строка `[Sent YYYY-MM-DD HH:MM]` ставится в `asModelReads` (`step-common.ts`) перед текстом, чип — после; `provider-messages.ts` не менялся. Часы — `CLOCK` у `BaseAgent`, `Sessions`, `TrainingOperations`; системный пояс — `Temporal.Now.timeZoneId()`.
- `sentAt`: `user_message` — `StepMessage.createdAt` (время вставки строки `runtime_inbox`); `task` корня — `clock.now()` в `Sessions.ensureSession`, у сабагента `null`; сообщение описания тестового запуска тренера — время старта. Решение исполнителя: ответвление, которое сохраняет первое сообщение исходной беседы, сохраняет и его `sentAt` (`SessionStart.sentAt`), иначе первое сообщение ответвления оказалось бы позже следующих за ним копий; при правке первого сообщения — время старта.
- Пояс нового расписания из чата (`SchedulesService.chatDefaults`): профиль → последнее расписание → сервер. Форма расписания присылает пояс сама (часть `web`).
- Чтобы `api` собирался, в `test/custom-agents-runtime.int.e2e-spec.ts` и `test/data-model-agents.int.e2e-spec.ts` добавлено `reasoning: []` в ответ без сценария (остаток фазы 1); в `apps/web/src/test/fixtures.ts` — `sentAt: null` и `timeZone: null`.
- Files changed: `packages/db/src/schema/identity-users.ts`, `repositories/identity-users.repository.ts`, `repositories/identity-sessions.repository.ts`, `migrations/*`; `packages/contracts/src/access/identity.ts`, `conversations/chat.ts`; `packages/agents/tsconfig.json`, `src/agent/base-agent.ts`, `agent/step/{turn-context.ts,turn-context.spec.ts,step-common.ts,model-step.ts,compaction-step.ts,deliver.ts}`, `session/{sessions.ts,history-entries.ts}`, `operations/{start-operations.ts,training-operations.ts}`, `access-gate.spec.ts`, `deep/deep-agent-run.spec.ts`, `model/provider-messages.spec.ts`, `model/provider-messages-preview.spec.ts`; `apps/api/src/identity/{auth-user.ts,session/session.store.ts,session/session.guard.ts,sign-in/auth.controller.ts,users/users.service.ts}`, `src/schedules/schedules.service.ts`, `src/chat/threads/conversation-view.spec.ts`, два e2e-файла выше; `apps/web/src/test/fixtures.ts`.

### Phase 3: Модель беседы и выбор на следующий ход
**Purpose**: сотрудник сохраняет модель и уровень беседы маршрутом или в первом сообщении; выбор вступает в силу со следующего хода; каталог знает, какие модели рассуждают.

#### Target Files
- `packages/db` (схемы `conversations`, `models`; `conversations.repository.ts`; миграции), `packages/contracts` (`chat.ts`, `access.ts`)
- `packages/agents` (`base-agent.ts`, `sessions.ts`, `resolve-start.ts`, `start-agent.ts`, `start-deep-agent.ts`, `task-delegation.ts`, `operations/agent-sessions.ts`, `start-operations.ts`)
- `apps/api` (`threads.controller.ts`, `conversations.service.ts`, `conversation-view.ts`, `access.service.ts`, `my-access.controller.ts`)

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — колонки уровня и выбора на следующий ход
- `docs/code-system/patterns/auth-boundary.md` — новый маршрут под входом сотрудника

#### Contracts
- DD KD-2, Flow 1, §Contract Definitions `POST .../messages` (поля `model`, `reasoning`), `PUT .../model`, `GET .../history` (`chat.model`, `chat.reasoning`), `GET /api/access/models`, `/api/admin/models`, «Выбор модели и уровня: поля», ошибка `MODEL_REFUSED`, «Модель каталога» — implements; reproduce exactly: коды и статусы, значения `reasoning`, список причин `reason`
- DD §Data Model `conversations.reasoning`, `next_model`, `next_reasoning`, `models.reasoning`; Invariant 2; §Security (NFR-01)
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md` — вердикт `AccessGate` и каталог

#### Work Items
- [x] 1. У модели каталога назначения `chat` есть отметка рассуждения (по умолчанию нет); администратор ставит её существующими операциями каталога с аудитом; список моделей сотрудника её отдаёт — covers AC-02.9
- [x] 2. Маршрут выбора проверяет модель вердиктом `AccessGate` с квотой, готовностью провайдера и отметкой рассуждения и сохраняет только выбор на следующий ход; отказ — 409 `MODEL_REFUSED` с причиной, прежний выбор цел; чужая беседа — 404 — covers AC-02.4, AC-02.5, NFR-01
- [x] 3. Первое сообщение принимает `model` и `reasoning` (без них — цепочка как сегодня и «выключено») с той же проверкой; отказ — 409 `MODEL_REFUSED`, беседа не создана; в идущей беседе эти поля — 400 — covers AC-02.3, AC-02.10, DD §AC FR-02 (первое сообщение)
- [x] 4. Шаг корня, который доставляет сообщение сотрудника, идёт на сохранённом выборе и в своём коммите переносит его в модель и уровень беседы и очищает; остальные шаги хода идут на прежней модели; выбор, сохранённый во время этого шага, ждёт следующего хода — covers AC-02.1, AC-02.2, Invariant 2
- [x] 5. Сабагент стартует с уровнем «выключено» и моделью по нынешней цепочке; ответвление берёт модель и уровень исходной беседы с учётом её выбора на следующий ход — covers AC-02.7, AC-02.8
- [x] 6. Вид беседы отдаёт `model` и `reasoning` следующего хода — covers DD §Contract «Вид беседы `chat`»
- [x] 7. Схемная миграция пересоздана; оркестратор пересоздаёт обе базы — covers DD §Constraints «Схема и база»

#### Proof Obligations
- AC-02.4, AC-02.5 — `unit`, таблица правила отказа выбора: вердикт с каждой причиной, провайдер не готов, уровень выше «выключено» у модели без отметки, допустимый выбор — красная, если отказ теряет причину или уровень пропускается без отметки.
- AC-02.1, AC-02.2, AC-02.7, AC-02.8, AC-02.10, NFR-01 — `integration` и `e2e`, шаг тестов (Notes).

#### Operational Verification
- Оркестратор, API локально: `PUT .../model` с моделью вне каталога — 409 `MODEL_REFUSED`, с уровнем `medium` у модели без отметки — 409 `reasoning_not_supported`, допустимый — 200 и `chat.model` после перечитывания; чужая беседа — 404. Первое сообщение с недопустимым выбором — 409, беседы в списке нет.

#### Investigation Notes

- Дополнительный пункт DD v1.1 (KD-2, «Список моделей сотрудника: новое поле», AC-02.3) сделан: `GET /api/access/models` отдаёт `startModel`. `MyAccessController` читает `resolveBuiltin('chat')` через порт `RECORD_LIBRARY` (в `AccessAdminModule` добавлен импорт `AgentsPortsModule`, который его экспортирует) и передаёт `content.model` входом в `AccessService.myModels(ownerId, { readinessOf, chatModel })`. Цепочку считает `chainModel` из `start/resolve-start.ts` (экспорт пакета `agents`); `startOfRecord` считает модель старта той же функцией.
- Правило отказа выбора — `apps/api/src/access/rules/model-choice.ts` (`modelChoiceRefusal`: вердикт, затем провайдер, затем `reasoning_not_supported`); туда же переехал `unavailableReasonOf`. `AccessService.modelChoice` читает вердикт `model()` с квотой, строку каталога и готовность провайдера (вход от вызывающего, `AgentsProviders.readiness`). `ChatModule` импортирует `AccessModule`; `ConversationsService.setModel` и первое сообщение проверяют одним `checkChoice`: сначала владение (404), потом выбор (409).
- Перенос выбора (п. 4): `turnChoiceOf` в `prelude.ts` — шаг, доставляющий `user_message`, берёт `session.nextChoice`; `BaseAgent.step` подменяет модель и уровень сессии и пересобирает `launch` (дети этого шага стартуют с новой моделью вызывающего), а `preludeOf` кладёт в patch `adoptedChoice`. `ConversationsRepository.update` пишет его одним `UPDATE`: `model`, `reasoning` — выбранные, `next_*` очищаются только если всё ещё равны принятому выбору, поэтому выбор, сохранённый во время шага, ждёт следующего хода. В шаге модели patch пишется вместе с доставкой сообщения до вызова (`guardWithDelivery`), в шагах инструментов и сжатия — в коммите. Фаза 5 добавит `retry` в `turnChoiceOf`.
- Решения исполнителя: `reasoning` в первом сообщении без `model` — 400 (`refine` схемы `SendThreadMessageRequestSchema`; маршрут агента `/agents/:id/messages` остаётся на `SendMessageRequestSchema` без полей выбора). При гонке двух первых сообщений проигравшее уходит обычным сообщением, и его выбор не применяется. `reasoning` в теле создания модели каталога необязательное (по умолчанию `false`), в `PATCH` — поле модели чата. CHECK `conversations_next_choice_check`: `next_model` и `next_reasoning` пусты вместе и заданы только у корня.
- Ответвление (п. 5) берёт `nextChoice ?? {model, reasoning}` источника; рестарт корня — по цепочке и `off`; сабагенту уровень не пишется (default `off`).
- `chat.model` вида беседы теперь — модель следующего хода (`nextTurnOf` по строке `conversations.find`), модель текущего хода — `model` вида корня в дереве.
- Миграция: `0000_schema.sql` пересоздана `drizzle-kit generate --name schema` (дифф — колонки `reasoning`, `next_model`, `next_reasoning` и три CHECK у `conversations`, `reasoning` у `models`), `0001_builtin_rows.sql` возвращён без изменений. Базы не пересоздавались — шаг оркестратора.
- Чтобы собирались `api` и `web`: e2e `enterprise-access-access.int.e2e-spec.ts` ждёт `reasoning: false` у моделей; фикстуры `web` получили `reasoning` у `chat` и моделей и `startModel: null`. Проверено: typecheck contracts/db/agents/api/web, lint contracts/db/agents/api, unit-тесты `apps/api/src/access/rules/*`, `conversation-view.spec.ts`, шесть spec-файлов `agents`, три unit-файла `web`. Int/e2e не запускались.
- Files changed: `packages/contracts/src/access/access.ts`, `conversations/chat.ts`, `conversations/threads.ts`; `packages/db/src/schema/{conversations.ts,models.ts}`, `repositories/conversations.repository.ts`, `migrations/*`; `packages/agents/src/{index.ts,access-gate.spec.ts}`, `agent/base-agent.ts`, `agent/step/prelude.ts`, `operations/{agent-sessions.ts,start-operations.ts}`, `session/sessions.ts`, `start/resolve-start.ts`, `tools/agents/tool-gate.spec.ts`; `apps/api/src/access/{access.service.ts,access-admin.module.ts,my-access.controller.ts}`, `access/rules/{model-choice.ts,model-choice.spec.ts,model-rows.ts,catalogue-rules.ts,catalogue-rules.spec.ts,model-verdict.spec.ts}`, `chat/{chat.errors.ts,chat.module.ts}`, `chat/threads/{conversations.service.ts,conversation-view.ts,threads.controller.ts}`, `test/enterprise-access-access.int.e2e-spec.ts`; `apps/web/src/test/{fixtures.ts,msw-server.ts}`, `src/test/int/*` (пять файлов), `features/chat/feed/to-feed.test.ts`, `features/admin/access-texts.test.ts`, `features/account/models-section.test.tsx`.

### Phase 4: Рассуждение в вызове модели
**Purpose**: беседа с уровнем выше «выключено» на отмеченной модели рассуждает; части рассуждения хранятся в ответе и возвращаются той же модели; лента получает текст рассуждения.
**Depends on**: Phase 1 — пройденные стоп-ворота (или исправленный KD-3); Phase 3 — уровень беседы и отметка каталога.

#### Target Files
- `packages/agents` (`model-client.ts`, `mastra-turn.ts`, `provider-messages.ts`, `model-step.ts`, `history-entries.ts`), `packages/contracts` (`chat.ts`), `apps/api` (`conversation-view.ts`)

#### Contracts
- DD KD-3, §Contract «Записи истории» (`model_answer.reasoning`), §Data Model `messages.content`, §Security (лог без текста рассуждения) — implements; reproduce exactly: состав хранимой части, поле вида

#### Work Items
- [x] 1. Шаг передаёт в вызов уровень, на котором он идёт: шаг начала хода — сохранённый выбор на следующий ход (фаза 3, пункт 4; DD KD-2), остальные — уровень беседы; только если модель отмечена в каталоге; без отметки (и после её снятия) вызов идёт без рассуждения, а уровень беседы не меняется — covers AC-02.6, DD §AC FR-02 (снятая отметка)
- [x] 2. Ответ модели хранит части рассуждения с метаданными провайдера и id модели; шаг возвращает их провайдеру, когда у вызова включено рассуждение и ответ написан той же моделью — covers KD-3
- [x] 3. Вид истории отдаёт у `model_answer` только текст рассуждения, `null` без него; лог пишет модель и уровень, но не текст — covers AC-02.6, DD §Security

#### Proof Obligations
- KD-3 — `unit`, таблица сборки сообщений для провайдера: та же модель и рассуждение включено — части уходят; другая модель — не уходят; «выключено» — не уходят — красная, если подпись уходит чужой модели или теряется в цикле инструментов.
- KD-2 (уровень шага начала хода) — `unit`, строка: шаг начала хода с сохранённым выбором шлёт выбранный уровень — красная, если он шлёт прежний уровень беседы с новой моделью.
- AC-02.6 (рассуждение в истории) — `integration`, шаг тестов (Notes).

#### Operational Verification
- Оркестратор, платно (< $0.05): отметить модель Anthropic как рассуждающую в админке, `PUT .../model` с `high`, сообщение, которое вызывает читающий инструмент (например, чтение памяти) — следующий шаг проходит без ошибки провайдера; `GET .../history` — у ответа текст рассуждения.

#### Investigation Notes

### Phase 5: Повтор упавшего хода
**Purpose**: сотрудник повторяет упавший ход корня на месте, без копии своего сообщения; второй повтор того же сбоя не проходит.
**requiresTestReview**: true — конкуренция повторов

#### Target Files
- `packages/agents` (`control-operations.ts`, `deliver.ts`, `prelude.ts`, `model-step.ts`, виды сообщений агента в `contracts` `agents.ts`), `apps/api` (`threads.controller.ts`, `conversations.service.ts`, `conversation-view.ts`)

#### Patterns
- `docs/code-system/patterns/step-handler.md` — вид сообщения `retry`

#### Contracts
- DD KD-5, Flow 3, §Contract `POST .../retry`, `chat.retryable`, §Data Model `runtime_inbox.kind`, §Constraints «Только дописывание истории», Invariant 3 — implements; reproduce exactly: коды 202/404/409, исключённые причины сбоя

#### Work Items
- [x] 1. Маршрут повтора в транзакции вставки, удерживая строку корня, принимает повтор, только если корень `failed` и причина не `quota_exhausted` и не `owner_disabled`, и ставит корню `retry` с флагом оживления; иначе 409 `RETRY_NOT_AVAILABLE`, чужая беседа — 404 — covers AC-04.3, AC-04.4, AC-04.6, AC-04.7
- [x] 2. `retry` будит корень тем же продолжением, что новое сообщение, и не пишет записи; упавший ответ и `failed` на месте, продолжение пишет `continued` и новый ответ после них; повторно упавший ход снова повторяем; неизвестный вид сообщения — по-прежнему сбой — covers AC-04.1, AC-04.2, AC-04.5
- [x] 3. Шаг, доставляющий `retry`, начинает ход: переносит выбор на следующий ход по правилу фазы 3 — covers DD §AC FR-02 (повтор на новом выборе), Invariant 2
- [x] 4. Вид беседы отдаёт `retryable` по тому же правилу, что маршрут — covers DD §Contract «Вид беседы `chat`»

#### Proof Obligations
- AC-04.3, AC-04.6 (правило доступности) — `unit`, одна таблица правила, общего для маршрута и вида: `failed` со сбоем ответа, `quota_exhausted`, `owner_disabled`, не `failed` — красная, если отказ по квоте повторяем или вид и маршрут расходятся.
- AC-04.1, AC-04.2, AC-04.4, AC-04.5, Invariant 3 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Оркестратор, API локально: повтор беседы, корень которой не `failed`, — 409 `RETRY_NOT_AVAILABLE`; чужой беседы — 404; `chat.retryable` — `false`. Путь «сбой → повтор» — в int-тесте на сценарной модели.

#### Investigation Notes

- Удержание строки корня: маршрут читает корень, проверяет `isRetryable` и вставляет `retry` через `Inbox.insertMessage` в своей транзакции (`withTxRetry`); вставка держит строку задачи (`Tasks.hold`) и будит корень. Принят только повтор, чья вставка разбудила корень (`woken`): второй параллельный запрос ждёт строку, видит `queued`, не будит и откатывает всю транзакцию с 409. Новый примитив runtime не понадобился.
- Правило — `isRetryable` в `@overture-os/contracts` (`agents.ts`), его зовут `ControlOperations.retry` и вид беседы; unit-таблица — `packages/contracts/src/agents/agents.spec.ts`.
- Обучающее дерево не повторяется, как и не принимает сообщение (`send`): маршрут — 404, вид — `retryable: false`.
- `retry` начинает ход: общий `startsTurn` (`deliver.ts`) читают `chatTurns` и `turnChoiceOf`; строка «a chat resets on a retry» добавлена в таблицу `deliver.spec.ts`. Лента ожидающих (`toPending`) и `entriesOf` пропускают `retry`.
- Для шага тестов: проверить, что повтор после сбоя с сохранённым частичным ответом модели не упирается в отказ провайдера (последнее сообщение — ответ модели); в unit это не видно.
- Operational Verification (API локально, 409/404/`retryable`) — шаг оркестратора, не выполнялась.

Files changed: `packages/contracts/src/agents/agents.ts`, `packages/contracts/src/agents/agents.spec.ts`, `packages/contracts/src/conversations/chat.ts`, `packages/contracts/src/conversations/threads.ts`, `packages/agents/src/errors.ts`, `packages/agents/src/operations/control-operations.ts`, `packages/agents/src/agent/step/deliver.ts`, `packages/agents/src/agent/step/deliver.spec.ts`, `packages/agents/src/agent/step/prelude.ts`, `apps/api/src/chat/chat.errors.ts`, `apps/api/src/chat/threads/threads.controller.ts`, `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/chat/threads/conversation-view.ts`, web-фикстуры `retryable: false` (`apps/web/src/features/chat/feed/to-feed.test.ts`, `apps/web/src/test/int/{agent-platform,deep-agents,live-feed,model-providers,self-learning}-web.int.test.tsx`)

### Phase 6: Родитель узнаёт, что сабагент ждёт сотрудника
**Purpose**: сабагент, открывший первую карточку, шлёт прямому родителю одно уведомление; родитель, ждущий детей, просыпается и видит его.

#### Target Files
- `packages/agents` (`tool-step.ts`, `step-commit.ts`, `deliver.ts`, `deep-agent.ts`), `packages/runtime/src/messaging/inbox.ts`, `packages/contracts` (`agents.ts`)

#### Patterns
- `docs/code-system/patterns/step-handler.md` — вид сообщения `child_waiting`

#### Contracts
- DD KD-6, Flow 4, §Data Model `runtime_inbox.kind`, «Модель видит» (запись `notice`), Invariant 4 — implements
- `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md` — правило пробуждения в runtime

#### Work Items
- [x] 1. Коммит шага инструментов сабагента, который открывает карточку, когда других открытых карточек у сабагента нет, ставит прямому родителю `child_waiting` с id сабагента и тем, чего он ждёт; пока карточка открыта, новых уведомлений нет — covers AC-05.1, AC-05.2, AC-05.3, AC-05.5
- [x] 2. `child_waiting` будит родителя, который ждёт детей, если сам он не ждёт сотрудника; иначе уведомление ждёт его следующего шага — covers AC-05.1, DD §AC FR-05
- [x] 3. Шаг родителя пишет уведомление записью `notice`; глубокий агент, разбуженный раньше конца сабагентов, закрывает открытый `task` как «ещё работает» и снова ждёт детей — covers AC-05.4, AC-05.6

#### Proof Obligations
- AC-05.1–AC-05.6, Invariant 4 — `integration`, шаг тестов (Notes). Unit-доказательства нет: правило пробуждения и «первая открытая карточка» видны только с таблицами.

#### Operational Verification
- Оркестратор, платно (< $0.05): главный агент запускает сабагента, который зовёт изменяющий инструмент с карточкой; в истории корня появляется `notice` о сабагенте, а второй вызов сабагента с карточкой до ответа второго `notice` не даёт.

#### Investigation Notes

- Правило пробуждения осталось общим: runtime не знает вида `child_waiting`. У `EnqueueMessage` (и `NewMessage`) необязательный флаг `wakesAwaiting`: такое сообщение будит получателя в `waiting(children)`, если среди его незаконченных ждущих детей текущего шага нет вопроса (`runtime.question`, т. е. он сам ждёт сотрудника); проверка — `RuntimeTasksRepository.hasUnfinishedAwaitedOfType`. Без флага всё как раньше: `waiting(messages)` будит любое сообщение, `waiting(children)` — только `child_finished` ждущего ребёнка. Флаг ставит только шаг инструментов агентов.
- Отправка: `waitNoticeOf` в `tool-step.ts`, внутри коммита до `effects.ask` — у корня (`parentId` null) нет уведомления; при другом открытом вопросе агента (`hasOpenQuestion` по `listTree`) нет. Полезная нагрузка — `{ agentId, waitsFor }`, `waitsFor` по виду карточки: `agents.question` — `answer`, `identity.instructions` — `instructions`, остальные — `confirmation` (`waitsForOf` в `deliver.ts`). Порядок строк ADR-0023 соблюдён: получатель сообщения шага — родитель.
- Родитель: `entriesOf` пишет `child_waiting` записью `notice` с описанием сабагента из его сессии; `startsTurn` его не считает. Глубокий агент с открытыми `task` идёт в шаг инструментов, который закрывает их «ещё работает» (как сегодня), а поздние `child_finished` приходят обычными сообщениями. Главный агент в `waiting(messages)` будится старым правилом.
- `toPending` (`apps/api`, лента ожидающих) пропускает `child_waiting`, иначе вид беседы падал бы на неизвестном виде; строка добавлена в существующий тест `conversation-view.spec.ts`.
- Проверено: typecheck contracts/db/runtime/agents/api/web, lint contracts/db/runtime/agents/api, unit `conversation-view.spec.ts`, `deliver.spec.ts`, `agents.spec.ts` (contracts), `prettier --check .`. Int/e2e не запускались; платная проверка — оркестратора. Схема не менялась.
- Files changed: `packages/contracts/src/agents/agents.ts`; `packages/db/src/repositories/runtime-tasks.repository.ts`; `packages/runtime/src/messaging/inbox.ts`, `steps/step-contract.ts`, `steps/step-commit.ts`; `packages/agents/src/agent/step/{tool-step.ts,deliver.ts}`; `apps/api/src/chat/threads/{conversation-view.ts,conversation-view.spec.ts}`.

### Phase 7: Лимит запущенных агентов на сотрудника
**Purpose**: захват шага пропускает сотрудников, у которых работает столько агентов, сколько разрешил администратор; вид показывает причину ожидания.
**requiresTestReview**: true — захват под лимитом

#### Target Files
- `packages/runtime/src/dispatcher.ts`, `packages/db` (`runtime-tasks.repository.ts`, индекс, ключ настроек, миграции), `packages/contracts` (`settings.ts`, `agents.ts`, `chat.ts`), `apps/api` (контроллер настроек администратора по образцу `admin-self-learning-settings.controller.ts`, `agent-view.ts`, `conversation-view.ts`)

#### Patterns
- `docs/code-system/patterns/keyed-settings.md` — ключ `running_agents_settings`
- `docs/code-system/patterns/step-handler.md` — условие лимита в захвате

#### Contracts
- DD KD-7, Flow 5, §Contract `GET/PUT /api/admin/settings/running-agents`, «Runtime settings», `waitReason` в виде беседы и агента, §Data Model `settings`, `runtime_tasks`, Invariant 5 — implements; reproduce exactly: значение по умолчанию, смысл `0`, коды и тело ответа, значение `agent_limit`
- `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md`, `docs/adr/ADR-0025-settings-key-table.md` — bind

#### Work Items
- [x] 1. Ключ `running_agents_settings` со строкой по умолчанию в миграции встроенных строк; администратор читает и задаёт его маршрутами с проверкой и аудитом `admin_change` — covers AC-06.5, AC-06.6
- [x] 2. Захват берёт самую старую задачу в очереди, у владельца которой работающих задач меньше лимита; лимит читается в транзакции захвата; `0` снимает лимит; в счёт идут все задачи владельца в `running`, ждущие — нет — covers AC-06.1, AC-06.2, AC-06.3, AC-06.7, Invariant 5
- [x] 3. Вид агента на каждом маршруте и вид беседы выводят `waitReason` при чтении — covers AC-06.4
- [x] 4. Схемная миграция пересоздана (CHECK ключей, частичный индекс); оркестратор пересоздаёт обе базы — covers DD §Constraints «Схема и база»

#### Proof Obligations
- AC-06.1–AC-06.7, Invariant 5 — `integration` и `e2e` (маршруты администратора), шаг тестов (Notes). Unit-доказательства нет: правило — условие запроса.

#### Operational Verification
- Оркестратор, API локально: `GET /api/admin/settings/running-agents` — `perEmployee: 4`; `PUT` с `-1` и `1.5` — 400; `PUT` с `1` — новое значение и запись аудита; при лимите 1 главный агент запускает двух сабагентов — один в `running`, второй с `waitReason: agent_limit` в дереве, затем стартует. Вернуть 4.

#### Investigation Notes

- Захват: `RuntimeTasksRepository.findReady(types, perOwner)` — условие в том же запросе: задача без владельца или `(select count(*) … owner_running where owner_id = задача.owner_id and status = 'running') < perOwner`; при `0` условия нет. Задача полного владельца пропускается, следующая по возрасту чужая берётся. Лимит читает `Dispatcher.claimNext` внутри транзакции `withTxRetry` захвата (`readRunningLimit`, `SettingsRepository` + `parseSettingsValue`). Сгенерированный SQL проверен чтением на `overture_os_test` (запрос валиден, `current_database()` подтверждена).
- Частичный индекс `runtime_tasks_owner_running_idx` по `owner_id` где `status = 'running'`; он служит и счёту захвата, и виду.
- Правило вида — чистая `waitsForSlot` (`packages/runtime/src/tasks/running-limit.ts`): `queued`, владелец есть, лимит > 0, работающих ≥ лимита; unit-таблица `running-limit.spec.ts` (на границе, выше, свободное место, `0`, без владельца, `running`, `waiting`). `TaskControl.waitsForSlot(task)` читает счёт и лимит только для задачи в очереди; `ViewOperations.view` кладёт его в `toAgentView`, поэтому `waitReason` несут дерево, список агентов и страница агента; `chat.waitReason` — `waitReason` вида корня. Условие запроса захвата и `waitsForSlot` — одно правило в двух местах (SQL и вид); unit-тест покрывает только вид.
- Решение исполнителя: задача без владельца (`owner_id` null, работа платформы) под лимит не попадает.
- Маршруты: `AdminRunningAgentsController` (`apps/api/src/settings/`, `@AdminOnly()`, по образцу `AdminAppearanceController`), запись через `SettingsService.write` с `admin_change`; схема `UpdateRunningAgentsSettingsBodySchema` — целое ≥ 0, strict.
- Миграция: `0000_schema.sql` пересоздана `drizzle-kit generate --name schema` (дифф — CHECK `settings_key_check` с новым ключом и индекс), `0001_builtin_rows.sql` — пустой custom-файл с прежним текстом и строкой `('running_agents_settings', '{"perEmployee": 4}')`. Базы не пересоздавались — шаг оркестратора.
- Вход для int-теста (шаг тестов): лимит 1, два корня одного владельца и корень другого в очереди в порядке A1, A2, B1; A1 в `running` → захват берёт B1, не A2; A2 — `waitReason: agent_limit`; A1 переходит в `waiting` → захват берёт A2. Лимит 0 — берётся A2 при работающем A1.
- Проверено: typecheck contracts/db/runtime/agents/api/web, lint тех же, unit `running-limit.spec.ts` (runtime), `deep-agent-run.spec.ts`, `agent-view.spec.ts` (agents), `conversation-view.spec.ts` (api), `to-feed.test.ts`, `threads-api-client.test.ts` (web), `prettier --check .`. Int/e2e не запускались.
- Files changed: `packages/contracts/src/settings.ts`, `conversations/chat.ts`; `packages/db/src/schema/runtime-tasks.ts`, `repositories/runtime-tasks.repository.ts`, `migrations/*`; `packages/runtime/src/tasks/{running-limit.ts,running-limit.spec.ts,task-control.ts}`, `steps/dispatcher.ts`; `packages/agents/src/session/agent-view.ts`, `operations/view-operations.ts`, `deep/deep-agent-run.spec.ts`; `apps/api/src/settings/{admin-running-agents.controller.ts,settings.module.ts}`, `chat/threads/{conversation-view.ts,conversation-view.spec.ts,conversations.service.ts}`; `apps/web/src/test/fixtures.ts`, `features/chat/feed/to-feed.test.ts`, `src/test/int/{agent-platform,deep-agents,live-feed,model-providers,self-learning}-web.int.test.tsx`.

### Phase 8: Сообщение в режиме согласования
**Purpose**: сообщение с меткой «сначала согласовать» оставляет главному агенту только чтение, пока сотрудник не одобрит порядок действий карточкой `agents.action_plan`.

#### Target Files
- `packages/agents` (`tools/tool.ts` и встроенные инструменты, `agent/rules/call-rule.ts`, `offered-tools.ts`, `tool-step.ts`, новый инструмент рядом с `ask-user.ts`, `operations/control-operations.ts`, `start-operations.ts`), `packages/db` (`messages.repository.ts`; миграции), `packages/contracts` (`chat.ts`, `agents.ts`), `apps/api` (`threads.controller.ts`, `conversations.service.ts`, `conversation-view.ts`, читающие инструменты `apps/api`)

#### Patterns
- `docs/code-system/patterns/message-mark.md` — метка согласования (новый, KD-4)
- `docs/code-system/patterns/tool-declaration.md` — отметка `readOnly` встроенного инструмента и `propose_steps`

#### Contracts
- DD KD-4, Flow 2, §State Transitions (диаграмма и Invariant 1), §Contract `POST .../messages` (`plan`), `POST /api/decisions/:decisionId`, «Записи истории» (`plan`), «Карточка `agents.action_plan`», «Модель видит» (строка режима) — implements; reproduce exactly: границы числа шагов, значение вида карточки, причина `plan_not_approved`

#### Work Items
- [x] 1. Встроенные инструменты несут отметку `readOnly` по списку KD-4; без неё инструмент изменяющий — covers KD-4
- [x] 2. Сообщение (и первое сообщение беседы) несёт метку `plan`; вид истории отдаёт её у `task` и `user_message` — covers AC-03.1, DD §Contract «Записи истории»
- [x] 3. Шаги корня, пока у его последнего сообщения есть метка и после него нет успешного результата `propose_steps` (читается из таблицы истории), показывают модели только читающие инструменты, `run_code` без карточки и `propose_steps`; изменяющий вызов отклоняется с `plan_not_approved`, даже если модель назвала скрытый инструмент; шаги сабагентов метку не применяют — covers AC-03.1, AC-03.5, AC-03.6, AC-03.7, Invariant 1, DD §AC FR-03
- [x] 4. `propose_steps` всегда открывает карточку `agents.action_plan` через путь подтверждения; одобрение даёт результат «действуй», и следующий шаг видит все инструменты с карточками как обычно; отклонение даёт `rejected`, корень остаётся в режиме чтения — covers AC-03.2, AC-03.3, AC-03.4
- [x] 5. Модель видит строку режима согласования после текста сообщения с меткой — covers DD §Contract «Модель видит»
- [x] 6. `plan_not_approved` входит в CHECK причин отказа `code_calls` — схемная миграция пересоздана; оркестратор пересоздаёт обе базы — covers DD §Constraints «Схема и база»

#### Proof Obligations
- AC-03.1, AC-03.3, AC-03.7, Invariant 1 — `unit`, строки в таблице правила показа и вызова инструментов: режим согласования × читающий, изменяющий, `run_code`, скрытый, но названный; после одобрения; шаг сабагента — красная, если изменяющий инструмент виден или исполняется до одобрения, или метка действует на сабагента.
- AC-03.2, AC-03.4, AC-03.5, AC-03.6 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Оркестратор, платно (< $0.05): сообщение с `plan: true` «создай задачу в списке задач …» — открыта карточка `agents.action_plan` со шагами, изменяющего вызова нет; `POST /api/decisions/:id` с `approve: true` — агент создаёт задачу; повтор с `approve: false` — короткий ответ без действий; следующее сообщение без `plan` — обычный ход.

#### Investigation Notes

- Отметка каталога приходит в `ModelClient` вердиктом: у `ModelVerdict` `allowed` новое поле `reasoning` (отметка строки каталога, `modelVerdict` в `apps/api`). Вердикт читается на каждом вызове, поэтому снятая отметка действует со следующего шага, а `conversations.reasoning` не меняется. `ModelClient.call` шлёт `reasoning = verdict.reasoning ? request.reasoning : 'off'`; лог `model call answered` пишет `reasoning`, `requestedReasoning` и число частей, текста нет. Правило выбора фазы 3 (`modelChoiceRefusal`) берёт отметку из того же вердикта: второе чтение каталога в `AccessService.modelChoice` удалено, вход `reasoningMark` убран.
- `ModelCallRequest.reasoning` обязательное: шаг модели и шаг сжатия передают `session.reasoning` (после `adopt` шага начала хода это сохранённый выбор); судейские вызовы тренера — `off`.
- Хранение: `model_answer.content.reasoning` (agents) — необязательный массив частей `{ text, providerMetadata | null, model }`; пишется только когда ответ дал части, поэтому старые строки `messages` читаются без пересоздания базы. Схема БД не менялась (jsonb), миграции нет.
- Возврат: `buildProviderMessages` кладёт части в сообщение ассистента всегда; `withReasoningOf` (`provider-messages.ts`) в `ModelClient` оставляет только части модели вызова и только при уровне выше `off`.
- Вид: `reasoningText` (`session/agent-view.ts`) — тексты непустых частей через пустую строку, `null` без них (пустая подписанная часть Haiku 5.5 на `off` даёт `null`); `AgentHistoryEntry.model_answer.content.reasoning: string | null`, `HistoryEntrySchema` (contracts) — `reasoning: string | null`; фикстура `web` — `reasoning: null`.
- Проверено: typecheck contracts/agents/api/web, lint contracts/agents/api, unit-тесты `access-gate.spec.ts`, `provider-messages*.spec.ts`, `agent-view.spec.ts`, `model-client*.spec.ts`, `provider-rejection.spec.ts`, `mastra-turn.spec.ts` (agents), `model-choice.spec.ts`, `model-verdict.spec.ts`, `conversation-view.spec.ts` (api), `to-feed*.test.ts` (web). Int/e2e не запускались; платная проверка — оркестратора.
- Files changed: `packages/agents/src/{access-gate.ts,access-gate.spec.ts,testing.ts}`, `model/{model-client.ts,provider-messages.ts,provider-messages.spec.ts,model-client.spec.ts,model-client-partial-text.spec.ts,provider-rejection.spec.ts}`, `agent/step/{model-step.ts,compaction-step.ts}`, `session/{history-entries.ts,agent-view.ts,agent-view.spec.ts}`, `operations/{agent-sessions.ts,view-operations.ts}`, `training/{test-run-step.ts,trainer-step.ts}`; `packages/contracts/src/conversations/chat.ts`; `apps/api/src/access/{access.service.ts,rules/model-verdict.ts,rules/model-verdict.spec.ts,rules/model-choice.ts,rules/model-choice.spec.ts}`, `chat/threads/{conversation-view.ts,conversation-view.spec.ts}`; `apps/web/src/test/fixtures.ts`.

Заметки фазы 8 (записи выше — фазы 4, стоят здесь по ошибке; переносит владелец плана):

- Отметка `readOnly` — поле `AgentToolBase` рядом с `attendedOnly`; стоит у `task_get`, `task_list`, `list_agents`, `read_skill`, `read_tool_result`, `search_tool_result`, `ask_user`, `read_memory`, `notepad_read`, `notepad_list`, `notepad_past` и инструментов `apps/api` `list_records`, `read_record`, `list_schedules`, `library_overview`. У MCP — прежний `mcp.readOnly`.
- Метка: `plan: true` в содержимом `task`/`user_message` (в `agents` — `z.literal(true).optional()`, пишется только при метке; в контракте вида — `z.boolean().optional()`), поэтому web-фикстуры не менялись. Путь: тело `POST .../messages` `plan` → `ConversationsService.deliver` (chip) → `ControlOperations.send` (payload очереди) или `StartOperations.start` → `Sessions` (первая запись); `deliver.ts` переносит её в `user_message`. Ответвление с сохранённым первым сообщением сохраняет метку.
- Чтение: `messageMarksOf(agent, ctx)` (`offered-tools.ts`) заменил `scheduleMarkOf` — одно чтение последнего сообщения корня на обе метки; режим — только когда `ctx.taskId === ctx.rootId`, метка есть и `MessagesRepository.succeededSinceLastMessage(rootId, 'propose_steps')` (успешный `tool_result` встроенного инструмента с `seq` больше последнего `task`/`user_message`) ложно. Его зовут показ (`offeredTools`), шаг инструментов и `readTurnContext`.
- Правило — одна таблица в `call-rule.ts`: `planOffer` внутри `toolOffer` и `planRefusal` для вызова; факты инструмента — `toolFactsOf` (`readOnly`, `proposesSteps`, `cardByArgs`). В шаге инструментов отказ стоит после правила повтора и до `attendedOnly`/делегирования/карточки. Unit: строки в `call-rule.spec.ts` (показ и вызов), `offered-tools.spec.ts` (сабагент, одобрение, без метки).
- Решение по открытому вопросу 1 (по умолчанию): `propose_steps` показывается только в режиме согласования до одобрения. Вызов, названный вне режима, не отклоняется: он лишь открывает карточку — новой причины отказа в DD нет.
- `propose_steps` (`tools/propose-steps.ts`) — собственный инструмент чата (`ChatAgent.kindTools`), `outside`, карточка `agents.action_plan` с `{ steps }` (1–20, `ProposeStepsArgsSchema` в contracts), аргументы не правятся; одобрение — результат «действуй», отклонение — `rejected` в шаге инструментов, как у любой карточки.
- Строка режима для модели — `PLAN_MODE_LINE` в `step-common.ts` после текста и чипа сообщения с меткой.
- Web: нейтральные записи для `agents.action_plan` — `FEED_WIDGETS` → `DecisionCard`, `waitingTitleOf`/`waitingSourceOf` как у `agents.tool_confirmation`. Настоящую карточку строит часть `web`.
- Миграция: `0000_schema.sql` пересоздана `drizzle-kit generate --name schema` (дифф — только CHECK `code_calls_refusal_reason_check` с `plan_not_approved`), `0001_builtin_rows.sql` — пустой custom-файл с прежним текстом. Базы не пересоздавались — шаг оркестратора.
- Проверено: typecheck contracts/db/agents/api/web, lint тех же, unit `call-rule.spec.ts`, `offered-tools.spec.ts`, `deliver.spec.ts`, `memory-tools.spec.ts`, `read-skill.spec.ts`, `tool-registry.spec.ts`, `provider-messages.spec.ts`, `turn-context.spec.ts` (agents), `to-feed.test.ts` (web), `prettier --check .`. Int/e2e не запускались; платная проверка — оркестратора.
- Files changed: `packages/contracts/src/agents/agents.ts`, `conversations/chat.ts`; `packages/db/src/repositories/messages.repository.ts`, `migrations/*`; `packages/agents/src/tools/{tool.ts,propose-steps.ts,ask-user.ts,read-skill.ts,memory/memory-tools.ts,notepad/notepad-tools.ts,results/tool-result-tools.ts,task-list/task-list-tools.ts,agents/agent-control-tools.ts}`, `agent/{chat-agent.ts,own-tools.ts}`, `agent/rules/{call-rule.ts,call-rule.spec.ts}`, `agent/step/{offered-tools.ts,offered-tools.spec.ts,tool-step.ts,step-common.ts,turn-context.ts,deliver.ts}`, `session/{history.ts,history-entries.ts,sessions.ts}`, `operations/{agent-sessions.ts,control-operations.ts,start-operations.ts}`; `apps/api/src/chat/threads/{threads.controller.ts,conversations.service.ts}`, `library/tools/{record-tools.ts,test-run-tools.ts}`, `schedules/schedule-tools.ts`; `apps/web/src/features/chat/feed/{feed-widgets.tsx,to-feed.ts}`.

## Notes

**Пересоздание баз (шаг оркестратора в фазах 2, 3, 7, 8).** В тихой точке, без идущих исполнителей и тяжёлых команд: `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop/create, `pnpm --filter api build`, `pnpm --filter api db:migrate`, вернуть из дампа пользователей, провайдеров, модели и права; после data-only restore выставить каждую последовательность (`setval`) по максимуму колонки и проверить. `overture_os_test` — drop/create; любая команда тестов — только с `DATABASE_URL` на `overture_os_test` и проверкой `select current_database()`. Базу разработки не трогает ни один тест.

**Гейт после фазы 8.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы, int/e2e/verify локально не запускаются: их гоняет CI на PR.

**Факты базы разработки (2026-12-01).** В каталоге одна модель — `anthropic/claude-haiku-5-5`, провайдер — только Anthropic с ключом. Проверку смены модели между двумя моделями фаз 3–4 оркестратор делает отказами и уровнем; вторую модель в каталог не добавлять без нужды.

**Открытые вопросы** (решает `technical-designer`; работа идёт на значении по умолчанию):
1. Показывается ли `propose_steps` вне режима согласования? DD говорит только о режиме. По умолчанию — только пока действует режим согласования, до одобрения.
2. Модели Gemini для спайка (фаза 1, B) нет: в базе разработки только Anthropic. По умолчанию — B записывается «не выполнено», мера DD §Risks остаётся; если владелец подключит Gemini, оркестратор повторяет B до фазы 4.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; сценарная модель — без платных вызовов):
- AC-01.2, NFR-03: сообщение ждало в очереди — модель видит время вставки; байты истории (`sentAt` в содержимом) между двумя шагами одного дня одинаковы. Системный текст доказан unit-тестом фазы 2.
- AC-01.4, NFR-02: блок шага сабагента — по владельцу дерева; у двух сотрудников блоки не смешиваются.
- AC-02.2, Invariant 2: выбор сохранён во время хода — шаги хода на прежней модели, следующий ход на новой; выбор во время шага начала хода не теряется. AC-02.7, AC-02.8 — сабагент и ответвление.
- AC-02.10, NFR-01 (e2e): первое сообщение с недопустимым выбором — 409 без беседы; `PUT .../model` — 404 чужая, один 409 на отвергнутый выбор (проверка на сервере; причины доказаны unit-таблицей фазы 3); поля выбора в идущей беседе — 400.
- AC-02.6: история с текстом рассуждения при отмеченной модели; после снятия отметки вызов без уровня.
- AC-04.1, AC-04.2, AC-04.4, AC-04.5: повтор без второй записи сообщения, `continued` после `failed`; второй повтор того же сбоя — 409; два параллельных запроса — один принят; повторно упавший ход снова повторяем. AC-04.3 и AC-04.6 доказаны unit-таблицей фазы 5.
- AC-05.1–AC-05.6: одно уведомление на период ожидания, новое после закрытия всех карточек; родитель, ждущий сотрудника, не будится; глубокий агент снова ждёт детей.
- AC-06.1–AC-06.7: захват пропускает сотрудника с полным лимитом и берёт задачу другого; ждущие не в счёт; `0` без лимита; `waitReason` в дереве и списке агентов; маршрут администратора — 400 и аудит (e2e).
- AC-03.1–AC-03.7: скрытый изменяющий инструмент, названный моделью, — `plan_not_approved`; одобрение открывает все инструменты в том же ходе; отклонение — `rejected` и режим чтения; сабагент метку не применяет; решение карточки через `POST /api/decisions/:id` (e2e).
