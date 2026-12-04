---
feature: composer-context
part: server
design: design-server.md
temporary: true
---

# Work Plan: Поле сообщения: контекст, повтор и отложенная отправка — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в пять фаз, вертикальными срезами. Каждый срез даёт поведение, видимое через API. Фаза 1 переводит отправку платформы на сообщение целиком (KD-3) и переносит текст задачи из трекера в чат (KD-2). На этом стоят упоминания и отложенные сообщения. Фаза 2 — упоминания в отправке: снимки с проверкой владельца, файл большого снимка, строка модели, ответвление и правка. Она даёт первую ценность и встречает главный риск. Фаза 3 — список вариантов `GET /api/mentions`. Фаза 4 — звёздочки и история отправленного `GET /api/prompts`. Фаза 5 — отложенные сообщения: таблица, проход по сроку, маршруты, `delayed` в виде беседы. Подход — вертикальные срезы по FR. Порядок фаз задают зависимости: фазы 2 и 5 используют отправку фазы 1, фаза 5 отправляет упоминания фазы 2.

Ветка — `feat/agent-essentials`, поверх собранных `turn-context` и `conversation-files`.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал устаревшее.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку: фикстуры получают нейтральные значения. Интерфейс строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Схема.** По `packages/db/CLAUDE.md` схемная миграция пересоздаётся генератором, миграция встроенных строк остаётся прежней. Базы пересоздаёт оркестратор один раз, в конце части (Notes). Поэтому Operational Verification фаз 2–5 выполняется одним проходом после этого.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD или паттерна — через `technical-designer` с точным текстом.
- **Платные вызовы** модели делает только оркестратор: оценка до, фактическая цена после (в Investigation Notes фазы), стоп при неконтролируемом расходе.
- **Журнал.** Текст снимков, сообщений, отложенных сообщений и запросов истории в лог не идёт (DD §Security Considerations, «Sensitive Data Handling»).

- **Does not change**: ход агента по сообщению — права, квота, модель беседы, карточки подтверждения; история только дописывается; расписания, их проход, страница и инструменты; `runtime_inbox` и правило пробуждения; `GET /api/search`; `POST /api/agents/:agentId/messages`; экраны — часть `web` (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: агент не читает файл большого снимка и отвечает мимо упомянутого (DD §Risks, первый пункт). Механизм строит фаза 2, проверка на реальной модели — в проходе конца части. Второй по весу — отложенное сообщение уходит дважды (AC-03.7): его закрывает захват строки фазы 5.
- **Open questions**: два, у каждого есть значение по умолчанию, работа не стоит (Notes, «Открытые вопросы»).
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Отправка платформы целиком и текст задачи в чате
**Purpose**: одна отправка без ключа принимает сообщение целиком, отправка сотрудника — это захват ключа и тот же вызов. Текст задачи собирается в чате, и стартовое сообщение беседы задачи получает строку статуса.

#### Target Files
- `apps/api/src/chat/threads/conversations.service.ts` (`send`, `sendWithoutKey`, `deliver`)
- `apps/api/src/schedules/schedule-triggers.service.ts`, `apps/api/src/tracker/tracker.service.ts` — вызывающие
- `apps/api/src/tracker/start-message.ts`: текст задачи и отбор последних комментариев переезжают в новый файл в `apps/api/src/chat/`; в трекере остаётся сборка стартового сообщения поверх них
- `apps/api/test/task-tracker-server.int.e2e-spec.ts` — локальный помощник `startMessage` получает строку статуса (только сборка ожиданий)

#### Patterns
- `docs/code-system/patterns/platform-send.md` — `sendWithoutKey` и `send` (extended), три вызывающих (reused)
- `docs/code-system/patterns/pure-decision.md` — текст задачи остаётся чистой функцией, не провайдером

#### Contracts
- DD KD-2 (абзац о тексте задачи и направлении «трекер → чат»), KD-3; §Building-block Inventory, строки `sendWithoutKey`/`send` и «Срабатывание расписания, поручение и комментарий трекера» — implements
- DD §Contract Definitions «Модель видит», второй пункт: состав снимка задачи — reproduce exactly
- `docs/code-system/packages/api.md` — правило «модуль пишет в беседу сотрудника через `ConversationsService`; `ChatModule` их не импортирует»

#### Work Items
- [x] 1. Отправка без ключа принимает сообщение целиком — текст, id чипа, id файлов, отметку плана — и сама проверяет файлы и чип до любой записи: 404 `FILE_NOT_FOUND` и 404 `RECORD_NOT_FOUND` как сегодня. Она входит в транзакцию вызывающего и не запускает название — covers KD-3
- [x] 2. Отправка сотрудника — захват ключа и тот же вызов в одной транзакции. Повтор ключа отдаёт `messageId: null` и ничего не создаёт. Отказ откатывает ключ. Название запускается после коммита только у новой отправки, выбор модели первого сообщения проверяется как сегодня — covers KD-3
- [x] 3. Срабатывание расписания, поручение и комментарий трекера передают тот же текст и чип объектом сообщения, а метку, название и отметку трекера — параметрами. Их поведение и записи не меняются — covers KD-3, DD §Building-block «Срабатывание расписания…»
- [x] 4. Текст задачи — название, описание, статус и последние комментарии с авторами — собирает чистая функция в чате вместе с отбором последних комментариев. Стартовое сообщение трекера собирается поверх неё со строкой работы и правилами отчёта и получает строку статуса. `ChatModule` не импортирует модуль трекера — covers KD-2, AC-01.4

#### Proof Obligations
- KD-3, поведение вызывающих не изменилось: `integration`, существующий `apps/api/test/task-tracker-server.int.e2e-spec.ts` (сверяет точный текст стартового сообщения и пересылку комментария; гоняет CI). Строка помощника обновлена в этой фазе. Отправка расписания — шаг тестов (Notes).
- AC-01.4 (статус в тексте задачи): тот же int-файл, после обновления помощника. Нового unit-теста нет: у функции нет ветвления сверх нынешнего.

#### Operational Verification
- Сразу после фазы, на базе разработки: схема и содержимое записей не меняются. API локально. Поручение задачи из трекера — первое сообщение беседы содержит строку статуса и прежние правила отчёта. Комментарий на задаче приходит в беседу сообщением сотрудника. Ручной запуск расписания «в эту беседу» — сообщение с меткой расписания. Отправка в чат с файлом, чипом и `plan: true` — 202, в записи `files`, `record` и `plan`. Повтор того же `sendKey` — `messageId: null`. Файл другого сотрудника — 404 `FILE_NOT_FOUND`, ключ не занят: повтор с новым телом проходит.

#### Investigation Notes
- `sendWithoutKey(threadId, ownerId, message, options)`: `message` — `OutgoingMessage` (Pick `text`/`recordId`/`files`/`plan` из `SendThreadMessageRequest`), `options` — `schedule`, `title`, `trackerTask`, `choice`. Возвращает `SentMessage` (`messageId`, `created`, `untitled`, `files`); `send` берёт из него признаки для названия. Фаза 2 добавляет `mentions` в `OutgoingMessage` и строит снимки в `sendWithoutKey` после проверки файлов и чипа.
- Текст задачи — `apps/api/src/chat/task-text.ts`: `taskText({ language, title, description, status, comments })` и `lastTaskComments(events, links, note?)`. Строка `Status: …` стоит после описания, перед комментариями. Для снимка фаза 2 зовёт с `language: 'en'`, без `note`, со статусом строки задачи.
- Стартовое сообщение получает статус `in_progress` — тот, что ставит поручение в той же транзакции; порядок «отправка, затем статус задачи» оставлен, чтобы корень беседы по-прежнему писался раньше строки задачи.
- Operational Verification на базе разработки не выполнялась исполнителем — она за оркестратором.
- Files changed: `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/chat/task-text.ts` (new), `apps/api/src/tracker/start-message.ts`, `apps/api/src/tracker/tracker.service.ts`, `apps/api/src/schedules/schedule-triggers.service.ts`, `apps/api/test/task-tracker-server.int.e2e-spec.ts`

### Phase 2: Упоминания в отправке — снимки, файл большого снимка, ответвление и правка
**Purpose**: сообщение несёт ссылки упоминаний. Отправка проверяет владельца и кладёт снимок в запись, а большой снимок — файлом беседы. Модель видит каждое упоминание. Ответвление и правка переносят упоминания.
**Depends on**: Phase 1 — отправка сообщения целиком и текст задачи в чате

#### Target Files
- `packages/contracts/src/conversations/chat.ts`: ссылка и упоминание, `mentions` в теле отправки и в `edit` ответвления, в записях `task`/`user_message`, в ждущем сообщении сотрудника, `unavailableMentions` в виде беседы, пределы `MENTIONS_MAX` и `MENTION_INLINE_MAX_CHARS`
- `packages/agents`: `session/history-entries.ts`, `session/sessions.ts` (`SessionStart`, `ensureSession`), `agent/step/deliver.ts` (схема полезной нагрузки), `operations/control-operations.ts`, `operations/start-operations.ts` (первая запись ответвления и перезапуска — `restartStart`, правка первого и более позднего сообщения), `operations/fork-history.ts`, `agent/step/step-common.ts` (строка модели), unit-спеки с литералами записей
- `apps/api`: новая служба `MentionsService` и правила снимка в `src/chat/`, `chat.module.ts`, `chat/threads/conversations.service.ts`, `conversation-view.ts`, `threads.controller.ts`
- `apps/web/src/test/fixtures.ts` (только сборка)

#### Patterns
- `docs/code-system/patterns/message-mark.md`, раздел Not For — `mentions` едет путём метки: отправка → очередь → запись → ответвление (extended)
- `docs/code-system/patterns/repository-over-transaction.md` — `MentionsService` (new)
- `docs/code-system/patterns/platform-send.md` — снимки строит отправка без ключа

#### Contracts
- DD KD-1, KD-2, Flow 1 и абзац под ним, C3 «api — отправка с упоминаниями» — implements
- DD §Contract Definitions: `POST /api/threads/:threadId/messages`, `POST /api/threads/:threadId/fork`, `GET /api/threads/:threadId/history` (поля `mentions` и `unavailableMentions`), «Ссылка упоминания», «Упоминание», «Пределы», «Модель видит» — reproduce exactly: имена полей, значения пределов, коды ошибок, состав строки модели и снимка беседы
- DD §Data Model `messages.content`, `runtime_inbox.payload`; Invariants 3, 4; §Security Considerations — проверка владельца, неотличимость чужого и удалённого, поля журнала
- UXRD MC-5 — reproduce exactly: имя файла большого снимка
- `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md` — запись сообщения в очередь и первая запись корня

#### Work Items
- [x] 1. Тело отправки и `edit` ответвления принимают `mentions` — ссылки по DD: одинаковые сливаются в одну, больше `MENTIONS_MAX` — 400 `VALIDATION_FAILED`. Без поля правка уходит без упоминаний — covers DD §Contract Definitions (`POST …/messages`, `POST …/fork`)
- [x] 2. Записи `task` и `user_message` несут `mentions` (пустой список без упоминаний) в обеих декларациях формы содержимого — `agents` и `contracts`. Поле проходит путь отправка → сообщение очереди → запись, а у первого сообщения — в первую запись корня. Ждущее сообщение сотрудника в виде беседы отдаёт `mentions`. Перезапуск агента беседы переносит `mentions` первой записи вместе с её текстом и `files` (Notes, открытый вопрос 1) — covers Invariant 3, AC-01.5, DD §Data Model
- [x] 3. `MentionsService` строит снимок каждой ссылки только после проверки владельца. Беседа — живой корень сотрудника; снимок — сообщения сотрудника и ответы главного агента по порядку, с пометкой автора, без вызовов инструментов, их результатов, карточек и лент сабагентов. Документ — сначала живой корень сотрудника, затем документ в его дереве; снимок — текст документа. Задача — своя задача; снимок — текст задачи фазы 1 без строки работы и правил отчёта. Чужое, удалённое и несуществующее дают одно и то же упоминание без названия и снимка, и отправка идёт дальше — covers AC-01.2, AC-01.3, AC-01.4, AC-01.7, AC-02.3, Invariant 4, NFR-01
- [x] 4. Снимок не длиннее `MENTION_INLINE_MAX_CHARS` лежит в записи. Более длинный пишется файлом беседы без автора-агента, то есть как файл сотрудника, с именем по UXRD MC-5. Файл встаёт в `files` сообщения, упоминание называет его id. Снимок длиннее предела `file_settings.maxFileMb` обрезается до предела, и последняя строка файла говорит, что текст обрезан — covers KD-1, AC-01.6, DC-1, DC-2
- [x] 5. Снимки строятся в транзакции отправки после захвата ключа, поэтому отказ откатывает и файлы снимков. Упоминание задачи не ставит отметку трекера на корень и не пишет связь задачи с беседой — covers DD Flow 1, AC-01.8
- [x] 6. Модель видит каждое упоминание после текста сообщения и строки чипа: вид и название, затем снимок, имя файла снимка с указанием на `read_file` или строку о недоступности — covers DC-3, AC-01.1, AC-01.5
- [x] 7. Ответвление переносит `mentions` в пересобранную первую запись ветки, а скопированные записи несут их как есть. Правка — и первого, и более позднего сообщения — строит снимки заново из ссылок запроса правки, новыми файлами. Файлы прежних снимков правленого сообщения в новое сообщение не переходят, а его обычные вложения переходят как сегодня — covers AC-01.9, DC-4, Invariant 3
- [x] 8. Чтение беседы для ленты отдаёт `unavailableMentions` — ссылки упоминаний своего окна, которые сотрудник сейчас открыть не может, по тем же проверкам владельца — covers DC-5
- [x] 9. Журнал отправки несёт ссылки упоминаний, длину снимка и id файла снимка, без текста снимка — covers DD §Security Considerations

#### Proof Obligations
- KD-1, DC-1, DC-2, AC-01.6 (где лежит снимок): `unit`, одна таблица правила снимка. Строки: ровно `MENTION_INLINE_MAX_CHARS` — в записи; на символ больше — файл; ровно предел файла в байтах UTF-8 — файл целиком; на байт больше — обрезан, и последняя строка о том, что текст обрезан; многобайтный текст на границе. Красная, если граница смещена на единицу, предел файла считается в символах или обрезанный файл превышает предел.
- AC-01.2 (состав снимка беседы): `unit`, таблица над записями истории — `task`, `user_message`, `model_answer` с текстом и пустой, `tool_result`, `child_report`, `agent_message`. Красная, если в снимок попадает результат инструмента или отчёт сабагента или нарушен порядок.
- AC-01.7, AC-02.3, Invariant 4, NFR-01 (проверка владельца): `unit` над `MentionsService` с двойниками чтений, одна таблица. Строки: чужая, удалённая и несуществующая беседа; документ, когда корень не свой (двойник чтения документа в дереве отдаёт документ, как реальный запрос без проверки владельца); номер вне дерева; чужая и несуществующая задача. Каждая строка должна дать упоминание с `title`, `text` и `fileId`, равными `null`. Красная, если пропущена проверка корня перед документом или в результат попадает хоть слово содержимого.
- AC-01.5, AC-01.8, AC-01.9, DC-4, DC-5 — `integration`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части (Notes), платно. (A) В беседе А агент назвал факт; в беседе Б «что ты нашёл?» с упоминанием А — ответ опирается на факт (AC-01.1). (B) Главный риск: упоминание беседы со снимком длиннее `MENTION_INLINE_MAX_CHARS`. Файл стоит в `files` сообщения и в списке файлов беседы с `addedBy: null`; агент вызывает `read_file` и отвечает по содержимому. Записать: прочитал ли агент файл без подсказки сотрудника. Если не прочитал — отчёт оркестратору: DD §Risks, без правки плана. (C) Второй сотрудник шлёт `curl` с id беседы первого — 202, упоминание с `title: null`, в записи нет слов её содержимого. (D) Упоминание задачи — у агента нет `tracker_report`, у задачи нет ссылки на беседу. (E) Ответвление после сообщения — упоминание в новой беседе; правка с упоминанием — новый файл снимка, прежний файл в новое сообщение не перешёл.

#### Investigation Notes
- Контракты: `MentionRefSchema` (дискриминированный союз по `kind`; `id` беседы и задачи — uuid, номер документа — строка 1–20 символов, проверяется в службе как маршрутом документа), `MentionSchema` (ссылка + `title`/`text`/`fileId`), `sameMentionRef`, `MENTIONS_MAX`, `MENTION_INLINE_MAX_CHARS`. Тело отправки и `edit` ответвления получают `mentions` из общей схемы: `max(MENTIONS_MAX)` по сырому списку, затем слияние одинаковых. `POST /api/agents/:agentId/messages` упоминаний не принимает.
- `mentions` обязательно в содержимом `task`/`user_message` (обе декларации), в полезной нагрузке `user_message` очереди и в ждущем сообщении — как `files`. Схема базы не менялась (только jsonb). Строки базы разработки без поля не разбираются до пересоздания или backfill (`messages.content`, `runtime_inbox.payload` вида `user_message`).
- Код: `apps/api/src/chat/mentions/` — `MentionsService` (`snapshots`, `unavailable`) и чистые правила `mention-rules.ts` (`snapshotPlacement`, `snapshotFileName`, `conversationSnapshot`, `documentNumber`, `mentionRef`). `ConversationsService.document` берёт `documentNumber` оттуда же. Снимок беседы читает всю историю корня страницами `HISTORY_PAGE_SIZE` через `ViewOperations.history`; автор — `Employee:`/`Agent:`, пустые сообщения и ответы пропускаются.
- Открытый вопрос 1 — по умолчанию: `restart` переносит `mentions` первой записи. Открытый вопрос 2 — по умолчанию: пустое название → `{kind}.txt`, длинное обрезается до 251 code point + `.txt`.
- Правка: `ForkBoundary` вида `edit` несёт `mentions` и `mentionFiles` (файлы новых снимков); `inheritedThrough` исключает из файлов правленой записи те, чьи id названы в её `mentions`; «пустая правка» проверяется по оставшимся обычным файлам, новые файлы снимков добавляются после. Снимки правки строятся до `starts.fork`, вне его транзакции (DD Risks: файлы отказанного ответвления остаются).
- Строка модели — `mentionText` в `step-common.ts`: после текста и строки чипа, перед строкой режима плана. `SentMessage.files` теперь включает файлы снимков (они же уходят в название первой беседы).
- `unavailableMentions` — проверка всех различных ссылок записей окна (не ждущих сообщений), по одной проверке владельца на ссылку.
- Operational Verification не выполнялась — за оркестратором в проходе конца части.
- Files changed: `packages/contracts/src/conversations/chat.ts`, `packages/agents/src/session/history-entries.ts`, `packages/agents/src/session/sessions.ts`, `packages/agents/src/agent/step/deliver.ts`, `packages/agents/src/agent/step/step-common.ts`, `packages/agents/src/operations/agent-sessions.ts`, `packages/agents/src/operations/control-operations.ts`, `packages/agents/src/operations/start-operations.ts`, `packages/agents/src/operations/training-operations.ts`, `packages/agents/src/deep/deep-agent-run.spec.ts`, `packages/agents/src/files/agent-files.spec.ts`, `packages/agents/src/model/provider-messages.spec.ts`, `packages/agents/src/model/provider-messages-preview.spec.ts`, `apps/api/src/chat/mentions/mentions.service.ts` (new), `apps/api/src/chat/mentions/mention-rules.ts` (new), `apps/api/src/chat/mentions/mentions.service.spec.ts` (new), `apps/api/src/chat/mentions/mention-rules.spec.ts` (new), `apps/api/src/chat/chat.module.ts`, `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/chat/threads/conversation-view.ts`, `apps/api/src/chat/threads/conversation-view.spec.ts`, `apps/api/test/verify/conversation-search.verify.ts`, `apps/web/src/test/fixtures.ts`

### Phase 3: Варианты упоминания — `GET /api/mentions`
**Purpose**: сотрудник получает свои беседы, документы и задачи по части названия, недавние первыми.

#### Target Files
- `packages/contracts`: запрос и ответ вариантов
- `packages/db/src/repositories/documents.repository.ts`, `tracker-tasks.repository.ts`, чтение корней сессий: выборки по фрагменту названия
- `packages/agents/src/operations/view-operations.ts` (`roots` с фрагментом названия)
- `apps/api`: `MentionsService`, маршрут в `src/chat/`

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — новые чтения репозиториев
- `docs/code-system/patterns/auth-boundary.md` — владелец из сеанса

#### Contracts
- DD C3 «api — отправка с упоминаниями» (абзац о `ViewOperations.roots` и чтениях по фрагменту), Flow 1 (первые три сообщения) — implements
- DD §Contract Definitions `GET /api/mentions`, «Вариант упоминания» — reproduce exactly: параметры, их пределы, имена полей
- UXRD MN-01 — reproduce exactly: сколько строк в группе

#### Work Items
- [x] 1. Беседы — живые корни сотрудника, в названии которых есть `q` без учёта регистра, недавно изменённые первыми, не больше числа MN-01. Беседы `threadId` среди них нет, беседы сабагентов и удалённые не попадают. Без `q` — последние изменённые — covers AC-02.1, AC-02.2, DC-6
- [x] 2. Документы блокнота из деревьев живых бесед сотрудника по фрагменту названия, с беседой и её названием — covers AC-02.1, DC-6
- [x] 3. Задачи сотрудника любого статуса по фрагменту названия — covers AC-02.1, DC-6
- [x] 4. Маршрут `GET /api/mentions` под входом сотрудника отдаёт три группы; чужого нет ни в одной — covers DD §Contract Definitions, AC-02.3, NFR-01

#### Proof Obligations
- AC-02.1–AC-02.3, DC-6 — `integration`, шаг тестов: правило владельца и подстроки живёт в SQL, unit-уровень его не видит.

#### Operational Verification
- В проходе конца части: `q` из части названия своей беседы, документа и задачи — все три в группах; текущая беседа (`threadId`) отсутствует; второй сотрудник с тем же `q` их не видит; `q` с `%` и `_` ищет эти знаки буквально.

#### Investigation Notes
- Контракты: `MENTION_OPTIONS_MAX = 5` (MN-01), `MentionOptionsQuerySchema` (`q` — trim, до 200; пустой после trim — как без `q`; `threadId` — uuid), `MentionOptionsResponseSchema` (три группы, каждая `max(5)`; `title` беседы и `threadTitle` документа — `null`, пока беседа без названия, как в `ThreadSummary`; `id` документа — номер строкой; `status` задачи — `TrackerTaskStatusSchema`).
- Подстрока: общий `containsPattern` в `packages/db/src/repositories/contains-pattern.ts` (экранирует `%`, `_`, `\`); прежний `escapeLikePattern` из `identity-users.repository.ts` заменён им.
- Беседы: `ConversationsRepository.roots` и `ViewOperations.roots` получили `titleFragment`; служба просит `MENTION_OPTIONS_MAX + 1` и отбрасывает `threadId` в коде. Сабагенты не корни (`parent_id is not null`), поэтому не попадают.
- Документы: `DocumentsRepository.listOwned` — документы запусков дерева, корень которого (`runtime_tasks.root_id`) принадлежит сотруднику, `parent_id is null`, а задача корня не удалена; `threadId` = id корня, как ждёт `MentionsService.document`.
- Задачи: `TrackerTasksRepository.listByTitle` — любой статус.
- Маршрут: `MentionsController` (`GET /api/mentions`, `src/chat/mentions/`), в журнале длина `q`, не текст; запросы трёх групп идут через `Promise.all` вне транзакции.
- Web: только MSW-умолчание `/api/mentions` (пустые группы) в `apps/web/src/test/msw-server.ts`.
- Unit-тестов фаза не добавляла (Proof Obligations — integration). Operational Verification — за оркестратором в проходе конца части.
- Files changed: `packages/contracts/src/conversations/chat.ts`, `packages/db/src/repositories/contains-pattern.ts` (new), `packages/db/src/repositories/identity-users.repository.ts`, `packages/db/src/repositories/conversations.repository.ts`, `packages/db/src/repositories/documents.repository.ts`, `packages/db/src/repositories/tracker-tasks.repository.ts`, `packages/agents/src/operations/agent-sessions.ts`, `packages/agents/src/operations/view-operations.ts`, `apps/api/src/chat/mentions/mentions.service.ts`, `apps/api/src/chat/mentions/mentions.controller.ts` (new), `apps/api/src/chat/chat.module.ts`, `apps/web/src/test/msw-server.ts`

### Phase 4: Звёздочки и история отправленного
**Purpose**: сотрудник ищет по своим отправленным текстам — одна строка на текст, избранные первыми — и ставит и снимает звёздочку.

#### Target Files
- `packages/db`: новая схема `message_stars` и её репозиторий в `REPOSITORIES`, `src/repositories/conversation-search.repository.ts` (запрос истории), `src/migrations/*`, `test/migrations.e2e-spec.ts` (`APP_TABLES`)
- `packages/contracts`: запрос и строка истории, коды `MESSAGE_NOT_FOUND`, `starredSeqs` в виде беседы
- `apps/api`: новая служба `PromptsService` и контроллер `/api/prompts` в `src/chat/`, маршруты звёздочки в `threads.controller.ts`, `conversations.service.ts` (`view`), `chat.errors.ts`, `chat.module.ts`
- `apps/web/src/test/fixtures.ts` (только сборка)

#### Patterns
- `docs/code-system/patterns/history-side-mark.md` — таблица `message_stars` (new)
- `docs/code-system/patterns/full-text-read.md` — запрос истории рядом с поиском (new)

#### Contracts
- DD KD-4, KD-5, Flow 4 и абзац под ним, C3 «api — мои промпты» — implements
- DD §Contract Definitions `GET /api/prompts`, `PUT|DELETE /api/threads/:threadId/messages/:seq/star`, `GET …/history` (`starredSeqs`), «Строка истории», «Ошибки» — reproduce exactly: параметры, порядок, размер страницы, статусы и коды
- DD §Data Model `message_stars`; Invariant 5; §Risks «Индекс по тексту для двух видов записей»
- `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md` — ссылка звёздочки на сообщение

#### Work Items
- [x] 1. Таблица `message_stars` по DD §Data Model и репозиторий; схемная миграция пересоздана — covers KD-4
- [x] 2. `PUT …/star` ставит звёздочку на запись `task` или `user_message` корня живой беседы сотрудника; повтор ничего не меняет. Беседа не своя — 404 `THREAD_NOT_FOUND`, записи нет — 404 `MESSAGE_NOT_FOUND` — covers AC-04.5
- [x] 3. `DELETE …/star` снимает звёздочки со всех своих сообщений с текстом этого сообщения — covers AC-04.4, DC-12
- [x] 4. Запрос истории в `ConversationSearchRepository` на построителе слов и выражении индекса поиска. В отбор входят только свои записи `task` и `user_message` корня живой беседы, без метки расписания, с непустым текстом, без стартового сообщения беседы задачи. Пересланный комментарий трекера остаётся. Одинаковые тексты сводятся в строку с последней беседой, `seq` и временем. Избранные идут первыми, внутри групп — от новых. Страницы — с курсором, фильтр по беседе — `threadId`. Пустая первая страница повторяется нестрого, как в поиске — covers KD-5, AC-04.1–AC-04.4, AC-04.6, AC-04.7, DC-11, DC-13
- [x] 5. `GET /api/prompts`: испорченный курсор — 400 `INVALID_CURSOR`, `threadId` не живая беседа сотрудника — 404 `THREAD_NOT_FOUND` — covers DD §Contract Definitions, NFR-02
- [x] 6. Правило избранного держит `PromptsService` в одном месте: страница истории, постановка, снятие и `starredSeqs` окна, который спрашивает чтение беседы — covers DD C3 «мои промпты», Invariant 5
- [x] 7. Журнал несёт владельца, беседу, `seq` и число строк, без текста запроса и сообщений — covers DD §Security Considerations
- [x] 8. Строка истории несёт `marks` — найденные слова `q` в её `text`. Запрос истории размечает их тем же `ts_headline` и теми же метками, что сниппет поиска, но над всем текстом. `PromptsService` переводит метки в диапазоны тем же разбором, что поиск по беседам. Форма — `marks` у `MarkedText`; без `q` список пуст — covers DD §Contract Definitions «Строка истории», KD-5, DC-11

#### Proof Obligations
- AC-04.1–AC-04.7, DC-11–DC-13, Invariant 5 — `integration`, шаг тестов. Сведение по тексту, избранное «хотя бы на одном сообщении в живой беседе», снятие со всех и исключения живут в SQL, unit-уровень их не видит.
- DD §Risks «Индекс … не проверен» — `EXPLAIN` в Operational Verification.

#### Operational Verification
- В проходе конца части. (A) На `overture_os_test` после пересоздания, только чтение: в транзакции `BEGIN READ ONLY` с `SET LOCAL enable_seqscan = off` выполнить `EXPLAIN` запроса истории с непустым `q`. В плане должен быть `messages_text_search_idx`. На пустой базе без этой установки планировщик всегда выбирает последовательный проход. Если индекса нет — запрос не повторяет выражение или условие индекса буквально; оркестратор поручает исправление запроса до гейта части. (B) API: один текст в двух беседах — одна строка; звёздочка на одной — строка первая; удалить эту беседу — текст остаётся, но не избранный; снять звёздочку из ленты другой беседы — снята со всех; сообщение расписания и стартовое сообщение задачи отсутствуют; второй сотрудник получает 404 на звёздочку чужого сообщения.

#### Investigation Notes
- Таблица `message_stars`: ключ (`conversation_id`, `seq`) — он же индекс ссылки; составной внешний ключ `message_stars_message_fk` на `messages` с каскадом. Правило «текст избранный» — одно SQL-выражение `isStarredText` рядом с таблицей (`schema/message-stars.ts`): его берут и страница истории, и `starredSeqs` окна. Виды сообщений сотрудника — `EMPLOYEE_MESSAGE_KINDS` в `schema/messages.ts` (им же стал прежний литерал в `MessagesRepository.lastMessage`).
- Запрос истории — `ConversationSearchRepository.prompts`; CTE слов вынесен в `wordsOf`, общий с поиском. Отбор повторяет `SEARCHED_MESSAGE_KINDS` и добавляет `EMPLOYEE_MESSAGE_KINDS`; метка расписания отсекается `jsonb_typeof(content -> 'schedule') is distinct from 'object'`; стартовое сообщение беседы задачи — запись `task` при `runtime_tasks.input ->> 'trackerTask'`. Сведение — `distinct on (text)` по последнему `created_at`; `sentAt` строки — `created_at` записи (то же время, что у курсора). Пустой и пробельный `q` — как без `q`; нестрогий повтор — только при `q`.
- Курсор `{ s, u, i, l? }`: группа избранного, время в мс, ключ `conversation_id:seq`, режим нестрогого запроса.
- `seq` пути, который не целое 0…2^31−1, — 404 `MESSAGE_NOT_FOUND` (как запись, которой нет). Проверка владельца беседы вынесена в `threads/owned-root.ts` (`ownedRoot`), её зовут `ConversationsService` и `PromptsService`.
- Сущности для типов `db`: `SentTextInput`, `SentTextRow`, `SentTextPosition` (имя `PromptHistoryRow` занято контрактом).
- EXPLAIN (A) выполнен на `overture_os_test` (пересоздана пустой, миграции применены; `current_database()` проверен), `BEGIN READ ONLY` + `SET LOCAL enable_seqscan = off`, `q = 'отчёт продажи'`. Только с этой установкой планировщик выбирает путь от владельца: `conversations_owner_page_idx` → `messages_call_idx` (оценка 4.17 против 8.55 у GIN на пустых таблицах) — `messages_text_search_idx` в плане нет. С добавленным `enable_nestloop = off` план берёт `Bitmap Index Scan on messages_text_search_idx`, а условие частичного индекса уходит из Recheck: выражение и условие видов совпадают с индексом, предикат доказан. Поиск `GET /api/search` в той же установке берёт GIN сразу. Выбор — по стоимости пустых таблиц, а не несовпадение выражения; решение за оркестратором. Проверка `root_id` вместо `parent_id is null` план не меняет.
- Unit-тестов фаза не добавляла (Proof Obligations — integration). Operational Verification (B) — за оркестратором в проходе конца части.
- Files changed: `packages/db/src/schema/message-stars.ts` (new), `packages/db/src/schema/index.ts`, `packages/db/src/schema/messages.ts`, `packages/db/src/repositories/message-stars.repository.ts` (new), `packages/db/src/repositories/index.ts`, `packages/db/src/repositories/messages.repository.ts`, `packages/db/src/repositories/conversation-search.repository.ts`, `packages/db/src/migrations/0000_schema.sql`, `packages/db/src/migrations/meta/*`, `packages/db/test/migrations.e2e-spec.ts`, `packages/contracts/src/conversations/threads.ts`, `packages/contracts/src/conversations/chat.ts`, `apps/api/src/chat/prompts/prompts.service.ts` (new), `apps/api/src/chat/prompts/prompts.controller.ts` (new), `apps/api/src/chat/threads/owned-root.ts` (new), `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/chat/threads/threads.controller.ts`, `apps/api/src/chat/chat.errors.ts`, `apps/api/src/chat/chat.module.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/test/msw-server.ts`

### Phase 5: Отложенные сообщения
**Purpose**: сотрудник откладывает сообщение со сроком. Проход в срок отправляет его обычной отправкой сотрудника ровно один раз, а отказ оставляет на строке с причиной.
**Depends on**: Phase 1 — отправка без ключа целиком; Phase 2 — снимки упоминаний в отправке

#### Target Files
- `packages/db`: новая схема `delayed_messages` и её репозиторий в `REPOSITORIES`, `src/migrations/*`, `test/migrations.e2e-spec.ts` (`APP_TABLES`, CHECK причины)
- `packages/contracts`: отложенное сообщение, тело создания, ответ «сейчас», набор причин, коды `DELAYED_NOT_FOUND`, `SEND_AT_PASSED`, `delayed` в виде беседы
- `apps/api`: новая служба `DelayedMessagesService` с проходом, чистое правило захвата и причин рядом с ней, маршруты в `src/chat/`, `chat.module.ts`, `chat.errors.ts`, `conversations.service.ts` (`view`); константа периода (Notes, «Факты»)
- `apps/web/src/test/fixtures.ts` (только сборка)

#### Patterns
- `docs/code-system/patterns/due-row-pass.md` — строка со сроком, проход, захват, «сейчас» (new)
- `docs/code-system/patterns/platform-send.md` — действие захвата — отправка без ключа
- `docs/code-system/patterns/repository-over-transaction.md` — таблица и репозиторий
- `docs/code-system/patterns/pure-decision.md` — правило захвата и причин

#### Contracts
- DD KD-6, KD-7, Flow 2, Flow 3 и абзацы под ними, C3 «api — отложенное сообщение» — implements
- DD §Contract Definitions `POST /api/threads/:threadId/delayed`, `POST …/delayed/:delayedId/send`, `DELETE …/delayed/:delayedId`, `GET …/history` (`delayed`), «Отложенное сообщение», «Ошибки» — reproduce exactly: тело, статусы, коды, значения причин, порядок списка
- DD §Data Model `delayed_messages`; §State Transitions and Invariants (диаграмма, Invariants 1, 2); DC-7–DC-10
- `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md` — проходы в одном процессе шагов; `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md`

#### Work Items
- [x] 1. Таблица `delayed_messages` по DD §Data Model: CHECK причины из набора `contracts`, частичный индекс по сроку для строк без причины. Репозиторий; схемная миграция пересоздана — covers KD-6
- [x] 2. `POST …/delayed` проверяет тело как отправку: текст пустой только с файлами, `sendAt` — ISO 8601 со смещением. Срок не позже часов runtime — 400 `SEND_AT_PASSED`, и ничего не записано. Беседа — живая своя (404 `THREAD_NOT_FOUND`), файлы свои (404 `FILE_NOT_FOUND`), чип виден (404 `RECORD_NOT_FOUND`). Строка хранит сообщение, как его собрал сотрудник, со ссылками упоминаний без снимков. Создание шлёт событие изменения беседы; ответ 201 — covers AC-03.10, DC-9, DC-10, DD Flow 2
- [x] 3. Захват строки по паттерну. Первая запись транзакции — по строке, затем строка перечитывается: строки нет — ничего не делать; проход не трогает строку с причиной. Сообщение уходит отправкой без ключа от имени сотрудника в точке сохранения — с id файлов, чипом, отметкой плана и упоминаниями, снимки берутся в этот момент, метки расписания нет. Тем же коммитом строка удаляется, или на ней пишется причина из набора KD-7, а любая другая ошибка пишется в лог целиком. Отказ шлёт событие изменения беседы — covers KD-6, KD-7, Invariants 1, 2, AC-03.1–AC-03.5, AC-03.7–AC-03.9, DC-8, DC-10
- [x] 4. Проход зарегистрирован в `onModuleInit` с периодом расписаний и той же партией. Созревшие строки идут по сроку, при одном сроке — по порядку создания; полная партия, где хоть один захват прошёл, просит следующий проход сразу — covers AC-03.11, DC-7
- [x] 5. `POST …/send` — тот же захват из запроса, и для строки с причиной тоже. Ответ 200 `{ refusal }`; строки нет, она чужая или уже ушла — 404 `DELAYED_NOT_FOUND` — covers AC-03.6, AC-03.9, DD Flow 3
- [x] 6. `DELETE …/delayed/:delayedId` удаляет строку и шлёт событие изменения беседы; ответ 204, иначе 404 `DELAYED_NOT_FOUND` — covers AC-03.6, DC-10
- [x] 7. Чтение беседы для ленты отдаёт `delayed` её строк в порядке DD, владелец — из сеанса. Строки удалённой беседы никому не видны, в ветке их нет — covers AC-03.6, AC-03.8, NFR-02
- [x] 8. Журнал несёт id, беседу, срок, причину и ошибку отправки целиком, без текста сообщения — covers DD §Security Considerations
- [x] 9. Создание, удаление, отказ и принятая отправка отложенного сообщения (из прохода и из `POST …/send`) шлют событие `change` вида `state` по беседе через `signalConversation`, тем же коммитом, что меняет строку. Сигналы runtime этого события для строк `delayed_messages` не дают — covers DC-10, DD Flow 2, Flow 3

#### Proof Obligations
- Invariant 2, KD-7, DC-8 (решение захвата и причина): `unit`, одна таблица чистого правила. Строки «вход прохода или «сейчас», перечитанная строка или её нет, причина на строке» → «отправлять или нет». Строки «ошибка отправки» → причина: чип недоступен, беседы нет или она удалена, беседа не принимает сообщения, прочее → `not_accepted`. Красная, если проход отправляет строку с причиной, захват отправляет исчезнувшую строку или ошибка попадает не в ту причину.
- AC-03.7, Invariant 1 (не больше одного раза при проходе и «сейчас» одновременно, после рестарта), AC-03.1–AC-03.5, AC-03.8, AC-03.11, DC-7, DC-9, DC-10 — `integration`, шаг тестов.

#### Operational Verification
- В проходе конца части, платно (одно короткое сообщение на ход). Срок через 30 с — в пределах 5 с после срока в ленте обычное сообщение сотрудника без метки расписания, строки нет. Время в строке модели — момент постановки в очередь. Срок в прошлом — 400 `SEND_AT_PASSED`. Чип агента, выключенного до срока, — строка с `agent_unavailable`. Беседа удалена до срока — `conversation_closed`, в виде беседы строк нет. «Сейчас» по строке с причиной после возврата агента — `{ refusal: null }`. `DELETE` — строка ушла и не отправится. API остановлен на срок и запущен — сообщение ушло один раз. Два сообщения с одним сроком — в порядке создания. Ответвление — отложенные только в исходной беседе.

#### Investigation Notes
- Таблица `delayed_messages` (`schema/delayed-messages.ts`): `message` — jsonb по `DelayedMessageContentSchema` (`text`, сводки `files`, `record` — чип или `null`, `plan`, ссылки `mentions`); CHECK `delayed_messages_refusal_check` из `DelayedRefusalSchema`; индексы ссылок `conversation_id`, `owner_id` (ADR-0024) и частичный `delayed_messages_due_idx` (`send_at`, `created_at`) `where refusal is null`. Миграция пересоздана: `0000_schema` — генератор, `0001_builtin_rows` — тот же SQL, его снимок — снимок новой схемы.
- Контракты: тело — `DelayMessageRequestSchema` = `pick` из общей основы отправки без `refine` (`ThreadMessageBodySchema`) + `sendAt` (`z.iso.datetime({ offset: true })`) + то же правило «текст или файлы» (`hasTextOrFiles`, одно для отправки и отложенного). Ответ «сейчас» — `SendDelayedResponseSchema`. Коды `DELAYED_NOT_FOUND` (404), `SEND_AT_PASSED` (400).
- `SCHEDULE_PASS_PERIOD_MS` и партия `SCHEDULE_PASS_BATCH` переехали в `apps/api/src/chat/due-pass.ts`; расписания читают оттуда. Проход регистрирует `DelayedMessagesService.onModuleInit` под именем `delayed-messages`.
- Проверку файлов и чипа отправка и создание отложенного берут из одного места: `ConversationsService.checkedParts` (бывшие строки `sendWithoutKey`).
- Правило: `chat/delayed/delayed-message.ts` — `claimSends` (Invariant 2) и `refusalOf` по коду ошибки: `RECORD_NOT_FOUND` → `agent_unavailable`; `THREAD_NOT_FOUND`, `AGENT_NOT_FOUND`, `TASK_NOT_FOUND`, `TEST_RUN_NOT_ACCEPTING` → `conversation_closed`; прочее → `not_accepted`. Таблица — `delayed-message.spec.ts` (13 строк).
- «Сейчас» и удаление ищут строку по id, беседе пути и владельцу сеанса; чужая — как отсутствующая. Строка удалённой беседы для «сейчас» не 404, а отказ `conversation_closed` от отправки; в виде беседы её нет (беседа отвечает 404). Удаление такой строки по прямому запросу проходит.
- Отправка в срок не запускает генерацию названия (`sendWithoutKey` её не запускает; беседа уже есть, создание требует живую беседу).
- Отказ пишется в лог `warn` с ошибкой целиком для любой причины. Событие `change`/`state` шлётся на создание, удаление, отказ и принятую отправку тем же коммитом.
- Не запускались: int/e2e/verify (шаг тестов, CI), Operational Verification — в проходе конца части.
- Files changed: `packages/contracts/src/conversations/chat.ts`, `packages/contracts/src/conversations/threads.ts`, `packages/db/src/schema/delayed-messages.ts` (new), `packages/db/src/schema/index.ts`, `packages/db/src/repositories/delayed-messages.repository.ts` (new), `packages/db/src/repositories/index.ts`, `packages/db/src/migrations/0000_schema.sql`, `packages/db/src/migrations/meta/*`, `packages/db/test/migrations.e2e-spec.ts`, `apps/api/src/chat/due-pass.ts` (new), `apps/api/src/chat/delayed/delayed-message.ts` (new), `apps/api/src/chat/delayed/delayed-message.spec.ts` (new), `apps/api/src/chat/delayed/delayed-messages.service.ts` (new), `apps/api/src/chat/delayed/delayed-messages.controller.ts` (new), `apps/api/src/chat/chat.module.ts`, `apps/api/src/chat/chat.errors.ts`, `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/schedules/schedule-triggers.service.ts`, `apps/api/src/schedules/schedules.module.ts`, `apps/web/src/test/fixtures.ts`

- Fix round (post-verification), 2026-12-02:
  - Снимок упоминания в сообщении сотрудника — в конверте данных (`envelope`, автор `MODEL_AUTHOR`, источник `mentioned <kind> "<title>"`); название и имя файла снимка в строках упоминания экранирует `escapeData` (экспортирован из `provider-messages.ts`). Модульных тестов на `mentionText` не было — ожиданий править не пришлось.
  - `MentionsService.unavailable` берёт только проверку владельца (`opens`: `views.root`; `views.root` + `findInTree` через общий `documentRow`; `trackerTasks.findOwned`), снимок не строит. Чужое, удалённое и отсутствующее — одинаково `false`.
  - `mentionRefOf` и `distinctMentionRefs` — в `packages/contracts` рядом с `sameMentionRef`; ими заменены `mentionRef` в `mention-rules.ts`, `refOf` в `to-feed.ts`, дедупликация в `MentionRefsSchema` и в `unavailable`. Комментарий о длине имени файла указывает на `FILE_NAME_MAX` правил файлов `agents`.
  - Проход отложенных: отключённый сотрудник (`IdentityDirectory.isActive`, как у триггеров расписаний) — сообщение не отправляется, отказ `not_accepted`, `warn` «owner disabled». `ChatModule` импортирует `IdentityModule`. Правило в сервисе, не в `delayed-message.ts` — новой строки таблицы нет.
  - Files changed: `packages/contracts/src/conversations/chat.ts`, `packages/agents/src/model/provider-messages.ts`, `packages/agents/src/agent/step/step-common.ts`, `apps/api/src/chat/mentions/mentions.service.ts`, `apps/api/src/chat/mentions/mention-rules.ts`, `apps/api/src/chat/threads/conversations.service.ts`, `apps/api/src/chat/delayed/delayed-messages.service.ts`, `apps/api/src/chat/chat.module.ts`
## Notes

**Перед фазой 1 (оркестратор).** В файлах, которые трогают фазы, лежат чужие незакоммиченные правки, например `apps/api/src/chat/threads/conversations.service.ts`, `threads.controller.ts`, `files.controller.ts`, `title*.ts` и `apps/web/**`. Коммит по списку путей унёс бы их с фазой. Фаза начинается, когда хозяин этих правок их закоммитил или подтвердил, что их можно взять. Если целевой файл фазы всё ещё несёт чужие правки, исполнитель останавливается и сообщает об этом.

**Пересоздание баз и проход конца части (оркестратор, после фазы 5).** В тихой точке, без идущих исполнителей и тяжёлых команд:
1. `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop и create, `pnpm --filter api build`, `pnpm --filter api db:migrate`.
2. Вернуть из дампа пользователей, провайдеров, модели и права; после restore только данных выставить каждую последовательность (`setval`) по максимуму колонки.
3. `overture_os_test` — drop, create и `db:migrate` с `DATABASE_URL` на неё, после проверки `select current_database()`.
4. Operational Verification фаз 2–5 по порядку. EXPLAIN фазы 4 — только на `overture_os_test`, в транзакции только для чтения. Платная часть — Haiku 5.5, около 15 коротких вызовов и одно чтение файла снимка, оценка < $0.20; фактическая цена — в Investigation Notes фазы 5.

**Гейт после фазы 5.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы и int/e2e/verify локально не запускаются: их гоняет CI на PR. Проверка в браузере — после части `web`.

**Факты для исполнителя.**
- **zod.** `SendThreadMessageRequestSchema` и `ForkRequestSchema.edit` строятся из `SendMessageRequestSchema` через `.extend`/`.omit`. В zod 4.6 на схеме с `refine` `.omit` бросает ошибку при загрузке всегда, а `.extend` — когда переопределяет её ключ. Тело `POST …/delayed` («текст пустой только с файлами») строится от схемы без `refine` и добавляет свой. Поле, добавленное в тело отправки, уходит и в `edit` ответвления.
- **Путь поля сообщения** (фаза 2): `SendRequest` и `StartRequest` → `ControlOperations.send` → `MessagePayloadSchemas.user_message` в `deliver.ts` → `entriesOf` → `messages.content`; первое сообщение — `SessionStart`/`ensureSession`. Схема полезной нагрузки — объект zod, который молча срезает незнакомые ключи: пропущенное там поле исчезает без ошибки. Ответвление пересобирает первую запись через `createAgent` явным списком полей (`start-operations.ts`), правка позднего сообщения ставит в очередь полезную нагрузку тоже явным списком. Ждущее сообщение для поля читает узкую `UserPayloadSchema` в `conversation-view.ts`.
- **Две декларации записи:** `agents` (`history-entries.ts`) и `contracts` (`HistoryEntrySchema`). Веб `historyEntry()` накладывает частичное содержимое на `ENTRY_CONTENT`, поэтому в вебе меняется только `fixtures.ts`. Обязательные поля `ConversationViewSchema` (`unavailableMentions`, `starredSeqs`, `delayed`) требуют значения в фикстуре `conversationView`. У `AgentPageViewSchema` своё `pending`, и DD его не меняет.
- **Файлы снимков при правке.** `StartOperations.inheritedThrough` отдаёт файлы правленой записи. Файлы, чьи id названы в её `mentions`, из них исключаются (DC-4).
- **Файл снимка.** `ConversationFiles.upload` не проверяет предел (`maxFileMb()` публичный, мегабайт = 1 048 576, как в `conversation-files`) и пишет `addedBy: null`. Имя проходит `FileNameSchema`: 1–255 символов, без управляющих.
- **Владелец.** `DocumentsRepository.findInTree` владельца не проверяет — сначала `ViewOperations.root(threadId, ownerId)`. `TrackerTasksRepository.findOwned`: чужая и удалённая задача дают `undefined`. `ViewOperations.history` отдаёт страницы по `HISTORY_PAGE_SIZE`, а снимок беседы читает все. Ответ главного агента — `model_answer.content.text`, он бывает пустым.
- **Текст задачи для снимка** — на английском (DD «Модель видит»: формулировки на английском). Стартовое сообщение трекера сохраняет язык запроса.
- **Подстрока названия** (фаза 3): `%`, `_` и `\` в `q` экранируются для `ILIKE`.
- **Запрос истории** (фаза 4). Выражение `to_tsvector` и условие видов повторяются буквально: `searchVector(messageText(...))`, конфигурация через `sql.raw`, список видов — литералом, не параметром. Иначе планировщик не докажет условие частичного индекса. `created_at` хранит микросекунды, курсор — миллисекунды: порядок и «после курсора» — через `date_trunc('milliseconds', …)`. Курсор несёт ещё и группу (избранные или нет). Только корень — `place.parent_id is null`. Стартовое сообщение беседы задачи отличает `runtime_tasks.input->>'trackerTask'` корня; в содержимом записи метки нет. Пересланный комментарий трекера — обычный `user_message`, он остаётся (DC-13).
- **Проход** (фаза 5). Образец — `apps/api/src/schedules/schedule-triggers.service.ts` (`pass`, `claimDue`, `inSavepoint` из `@overture-os/runtime`, `CLOCK`), регистрация — `schedules.module.ts`. `SCHEDULE_PASS_PERIOD_MS` объявлен в модуле расписаний, а `SchedulesModule` импортирует `ChatModule`. Константа переезжает на сторону чата, расписания читают её оттуда: одно значение, и чат не зависит от расписаний. Отказы отправки в идущую беседу — facts §12 (`.temp/side_reserch/composer-context-server-facts.md`): `RECORD_NOT_FOUND`, `THREAD_NOT_FOUND`, `AGENT_NOT_FOUND` из `agents`, `TEST_RUN_NOT_ACCEPTING`. Событие изменения беседы — `signalConversation` из `agents`, как в `ConversationsService`.
- **Схема.** `pnpm --filter @overture-os/db db:generate` пересоздаёт `0000_schema`; `0001_builtin_rows` возвращается без изменений, его `meta`-снимок — снимок новой схемы. Новые таблицы и CHECK вносятся в `packages/db/test/migrations.e2e-spec.ts` (`APP_TABLES`; гоняет CI).
- **Строки базы разработки** без `mentions` в записях не разберутся схемой до пересоздания баз. Это не повод для правки кода: базы пересоздаются в конце части.

**Открытые вопросы** (решает `technical-designer`; работа идёт на значении по умолчанию):
1. Перезапуск агента беседы пересобирает первую запись из текста и `files` (conversation-files DC-12); DD про `mentions` при перезапуске молчит, а без них небольшой снимок первого сообщения пропадёт из следующих ходов (AC-01.5). По умолчанию — перезапуск переносит `mentions` первой записи как есть, это делает фаза 2, пункт 2 (`restartStart` в `start-operations.ts` сегодня берёт только текст и `files`).
2. Имя файла снимка по MC-5 — «{название}.txt», но название беседы бывает пустым, а длинное не влезет в 255 символов `FileNameSchema`. По умолчанию — пустое название заменяется английским видом (`conversation.txt`), длинное обрезается так, чтобы имя с `.txt` уложилось в 255.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; сценарная модель — без платных вызовов; правила, доказанные unit-таблицами, не повторяются):
- KD-3: сообщение расписания «в эту беседу» после рефакторинга — с меткой и без файлов (поручение и комментарий трекера держит существующий `task-tracker-server`).
- AC-01.5, DC-3: большой снимок — файл в `files`, в списке файлов беседы с `addedBy: null`, у модели строка упоминания с именем файла; объект после отправки изменён — запись не меняется.
- AC-01.8: упоминание задачи — нет `tracker_report` в списке инструментов хода, нет строки связи.
- AC-01.9, DC-4: ответвление переносит упоминания; правка первого и позднего сообщения — новые снимки, прежние файлы снимков не перешли; перезапуск — упоминания первого сообщения на месте.
- DC-5: упоминание беседы, удалённой после отправки, — в `unavailableMentions`.
- AC-02.1–AC-02.3, DC-6: группы по подстроке, текущая и чужая беседа отсутствуют, документы только из своих живых бесед, задачи любого статуса.
- AC-04.1–AC-04.7, DC-11–DC-13: одна строка на текст, избранные первыми, снятие со всех, удалённая беседа, исключения расписания, стартового сообщения задачи и пустого текста, пересланный комментарий на месте, курсор, чужой `threadId` — 404, чужая звёздочка — 404.
- AC-03.1–AC-03.11, DC-7–DC-10 (сценарные часы runtime): срок и порядок при одном сроке; занятый агент — сообщение в очереди; файлы, чип, `plan` и упоминания в записи; причины; удалённая беседа; ответвление; одновременные проход и «сейчас» — одно сообщение; рестарт до срока — одно сообщение; `SEND_AT_PASSED` без строки; событие беседы на создание, удаление и отказ.
- NFR-02: другой сотрудник — 404 на историю с чужим `threadId`, на звёздочку, на «сейчас» и удаление отложенного.
