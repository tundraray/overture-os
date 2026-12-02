---
feature: conversation-files
part: server
design: design-server.md
temporary: true
---

# Work Plan: Файлы в беседе — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в шесть фаз. Фаза 1 — спайк главного риска DD: байты картинки и PDF через Mastra к Haiku 5.5 и тело в 20 МБ через переписывание адресов веба; хранения и маршрутов в ней нет. Дальше вертикальные срезы, каждый с поведением, видимым через API: хранение, загрузка, предел и скачивание (фаза 2); файлы в сообщении, истории, ответвлении и заголовке (фаза 3); файлы в вызове модели по правилу вида (фаза 4, на механизме спайка); `read_file`, `save_file` и список файлов после сжатия (фаза 5); файлы при старте детей и в `run_code` (фаза 6). Подход — сначала риск, затем вертикальные срезы. Правило «файлы агента» (KD-2) строит фаза 5, поэтому фазы 5–6 от спайка не зависят.

План начинается, когда план `turn-context/server` весь отмечен и закоммичен: ветка та же (`feat/agent-essentials`), а фаза 4 стоит на `ModelVerdict.reasoning` и шве `mastra-turn` оттуда.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия: заменённое удаляется в той же фазе вместе со своими тестами; слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал устаревшее (Notes, «Факты»).
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, гоняет ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку (фикстуры и исчерпывающие карты — нейтральными значениями), без интерфейса: его строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются вовсе.
- **Схема.** По `packages/db/CLAUDE.md`: схемная миграция пересоздаётся генератором (`db:generate`), сгенерированный SQL руками не правится; строка по умолчанию — только в миграции встроенных строк. Базы пересоздаёт оркестратор один раз, в конце части (Notes), поэтому Operational Verification фаз 2–6 выполняется одним проходом после этого.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана; правка DD или паттерна — через `technical-designer` с точным текстом.
- **Платные вызовы** модели делает только оркестратор: оценка до, фактическая цена после (в Investigation Notes фазы), стоп при неконтролируемом расходе.
- **Журнал (NFR-01).** Запись о файле несёт id, беседу, имя, вид и размер; байты, текст файла, страница `read_file`, `content` вызова `save_file` и `input` скрипта не логируются нигде.

- **Does not change**: история только дописывается; права на беседу и месячная квота; `packages/code-runner`; `message_agent`, сообщения расписаний, трекера и тренера — без файлов; карточка подтверждения `start_deep_agent`; поиск по беседам; экраны — часть `web` (DD §Snapshot, §Part Out of scope).
- **Biggest risk**: проход байтов картинки и PDF через список сообщений Mastra к провайдеру (DD §Risks, первый пункт) — встречает фаза 1. Провал блокирует только фазу 4.
- **Open questions**: четыре, у каждого есть значение по умолчанию, работа не стоит (Notes, «Открытые вопросы»).
- **Design items no phase covers**: integration/E2E-доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Спайк — байты картинки и PDF через Mastra, тело 20 МБ через веб
**Purpose**: до хранения и маршрутов проверить на реальной модели механизм KD-4 (картинка и PDF байтами в сообщении пользователя) и предел тела у переписывания адресов `/api/*` веба.

#### Target Files
- `packages/agents/src/model/mastra-turn.ts` (содержимое сообщения пользователя)
- Одноразовые раннер и приёмник — в git-ignored `.temp/conversation-files-spike/` (не коммитятся)

#### Contracts
- DD KD-4, §Building-block Inventory «Ссылка на файл в сообщении модели», §Risks (пункты 1 и «Предел тела у переписывания адресов Next») — implements; критерии проверки
- DD §Terms «Вид файла» — reproduce exactly: список форматов картинок

#### Work Items
- [x] 1. Шов вызова модели принимает сообщение пользователя с текстом и частями картинки и файла (байты, тип содержимого, имя) и передаёт их Mastra; строка остаётся допустимым содержимым, нынешние вызовы не меняются — covers KD-4, DD §Building-block «Ссылка на файл в сообщении модели»
- [x] 2. Одноразовый раннер через этот шов: провайдер и модель читает из базы разработки транзакцией только для чтения, ключ не печатает — covers DD §Risks (пункт 1)
- [x] 3. Одноразовый приёмник на порту API считает байты тела; код продукта не меняется — covers DD §Risks («Предел тела у переписывания адресов Next»)

#### Proof Obligations
- KD-4 — проверка на реальной модели (Operational Verification). Unit-доказательство правила вида — в фазе 4.

#### Operational Verification
- Оркестратор, платно (оценка: Haiku 5.5, ≤ 6 вызовов с PNG около 100 КБ и PDF на 1–2 страницы, < $0.05). (A) `anthropic/claude-haiku-5-5`: PNG и JPEG из `Buffer` — ответ называет, что на картинке; PDF с таблицей — ответ называет число из неё. Записать: что уходит в запрос (блок картинки, блок документа), прошёл ли `Buffer` через Mastra без скачивания, остаётся ли метка кэша на сообщении с частями. (B) Gemini — не выполняется: ключа Gemini в базе разработки нет; записать «не выполнено», GIF у Gemini остаётся отклонённым (Notes, вопрос 1). (C) Веб в режиме разработки и приёмник вместо API: `multipart/form-data` на 20 МБ в `http://localhost:3000/api/...` доходит до порта API целиком (число байтов совпадает).
- **Стоп-ворота.** Провал (A) или вывод, который меняет KD-4, — отчёт оркестратору; оркестратор отдаёт точную правку KD-4 `technical-designer`; фаза 4 не начинается до исправленного KD-4, а оркестратор идёт фазами 2, 3, 5, 6. Провал (C) — записать действующий предел; оркестратор передаёт его части `web` (DD §Risks: «часть `web` поднимает его»); план не меняется.

#### Investigation Notes
- **Шов (п. 1).** `AgentTurnMessage` пользователя: `content: string | readonly UserContentPart[]`, где часть — `{ type: 'text', text }` или `{ type: 'file', data: Uint8Array, mediaType, name }`. Один вид части на картинку и PDF: `@ai-sdk/anthropic` сам делает из файловой части с `image/*` блок `image`, а с `application/pdf` — блок `document`. `mastra-turn` переводит часть в файловую часть AI SDK (`filename` = имя). Двойники тестов читают текст сообщения через `userText` из `@overture-os/agents/testing`.
- **(A) Haiku 5.5, выполнено, 3 вызова, $0.00026.** PNG (1,8 КБ) — «A red circle and a blue square.»; JPEG (7 КБ) — «A green triangle.»; PDF с таблицей — «2793» (число из таблицы). В запрос уходит блок `image` (`source.type: base64`, `media_type` image/png или image/jpeg, без имени: у блока картинки Anthropic нет поля имени) и блок `document` (`base64`, `application/pdf`, `title` = имя файла). `Buffer` из `readFileSync` (как `bytea` из `pg`) проходит без скачивания по сети: Mastra передаёт байты дальше как `data:`-адрес, и путь запроса читает его вызовом `fetch` в процессе; других запросов, кроме `api.anthropic.com/v1/messages`, нет. Метка кэша остаётся на сообщении с частями: `cache_control: ephemeral` встаёт на последний блок (файл); вызов с PDF записал 1661 токен в кэш. Для фазы 4: имя картинки модель не видит — если оно нужно, его несёт текстовая часть рядом.
- **(B) Gemini — не выполнено:** ключа Gemini в базе разработки нет; GIF у Gemini остаётся отклонённым адаптером (Notes, вопрос 1).
- **(C) Провал: действующий предел 10 МБ.** Next 16.4.6 отдаёт тело внешнего переписывания (`/api/*` → API) через `cloneBodyStream()` с пределом `experimental.proxyClientMaxBodySize` (по умолчанию `10 * 1024 * 1024` = 10 485 760 байт; `dist/server/lib/router-server.js`, `body-streams.js`), а не только запросам через `proxy.ts`. Проверено одноразовым приложением Next той же версии с тем же переписыванием на порту 3100 и приёмником на 4100 (рабочие серверы 3000/4000 не трогались): 9 МБ дошли целиком (9 437 351 из 9 437 351 байта); 20 МБ — Next пишет «Request body exceeded 10MB … Only the first 10MB will be available», обрывает тело на 10 МБ, приёмник получает обрыв, клиент — 500 через 30 с; напрямую в приёмник 20 МБ доходят целиком. С `experimental: { proxyClientMaxBodySize: '30mb' }` 20 МБ через переписывание дошли целиком (20 971 687 из 20 971 687). Предел передаётся части `web`: она поднимает `proxyClientMaxBodySize` в `apps/web/next.config.ts` выше наибольшего `maxFileMb` плюс накладные расходы multipart.
- **Стоп-ворота.** (A) прошёл, KD-4 не меняется; фаза 4 может идти. (C) провалился — правка не в KD-4, а в DD §Risks (пункт «Предел тела у переписывания адресов Next»): утверждение «`/api/*` его минует» неверно.
- **Одноразовое** — в `.temp/conversation-files-spike/` (раннер `spike.ts`, фикстуры, приёмник, отправитель, приложение Next без `node_modules`); данных в базах не создано.
- Files changed: `packages/agents/src/model/mastra-turn.ts`, `packages/agents/src/testing.ts`, `packages/agents/src/model/model-client-partial-text.spec.ts`, `packages/agents/test/enterprise-access-mcp-connect.int.e2e-spec.ts`, `apps/api/test/create-and-test-run.int.e2e-spec.ts`, `apps/api/test/custom-agents-runtime.int.e2e-spec.ts`, `apps/api/test/data-model-agents.int.e2e-spec.ts`, `apps/api/test/self-learning-training.int.e2e-spec.ts`, `apps/api/test/enterprise-access-access.int.e2e-spec.ts`.

### Phase 2: Хранение файла, загрузка, предел и скачивание
**Purpose**: сотрудник загружает файл до сообщения, администратор задаёт предел, а список и скачивание файлов беседы работают через права на беседу.

#### Target Files
- `packages/db`: новая схема `files` (первая двоичная колонка схемы), новый репозиторий в `REPOSITORIES`, `migrations/*`
- `packages/contracts`: `settings.ts` (`file_settings`), сводка файла, строка списка и коды ошибок файлов, ответ `me` и схема тела 413 `FILE_TOO_LARGE` (расширение `ApiErrorSchema` с `limitMb`)
- `packages/agents`: новая служба `ConversationFiles` и её подключение в модуль
- `apps/api`: новый `src/chat/files.controller.ts`, новый контроллер `/api/admin/files` в `src/settings/`, `settings.module.ts`, `threads.controller.ts`, `conversations.service.ts`, `chat.errors.ts`, `auth.controller.ts`

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — таблица `files` и её репозиторий
- `docs/code-system/patterns/keyed-settings.md` — ключ `file_settings`
- `docs/code-system/patterns/binary-route.md` — загрузка и скачивание (новый, KD-3)
- `docs/code-system/patterns/auth-boundary.md` — список и скачивание через `owned()` беседы

#### Contracts
- DD KD-1, KD-3, KD-4 (вид при записи), Flow 1 (загрузка), Flow 3, C3 «загрузка файла» — implements
- DD §Contract Definitions `POST /api/files`, `GET /api/threads/:threadId/files`, `GET /api/threads/:threadId/files/:fileId`, `GET /api/auth/me`, `GET|PUT /api/admin/files`, «Сводка файла», «Строка списка файлов», «Ошибки», «Runtime settings» — reproduce exactly: пути, статусы, коды ошибок, заголовки ответа, имена полей, правило `mediaType`, значение по умолчанию
- DD §Data Model `files`, `settings`; Invariants 1, 3, 4; §Security Considerations
- `docs/adr/ADR-0003-drizzle-data-layer.md`, `docs/adr/ADR-0025-settings-key-table.md` — bind this phase

#### Work Items
- [x] 1. Таблица `files` по DD §Data Model; репозиторий пишет строку, читает её по id вместе с владельцем и находит файлы, на которые ссылаются записи дерева беседы (`files` записей `task` и `user_message`, `file` записи `tool_result`); правки и удаления нет — covers KD-1, Invariant 1, AC-01.6
- [x] 2. Ключ `file_settings` в реестре и его строка по умолчанию в миграции встроенных строк; администратор читает и задаёт предел маршрутами `/api/admin/files` с записью `admin_change`, недопустимое значение — 400; `me` отдаёт `maxFileMb` любому сотруднику — covers AC-07.3, AC-07.5, DC-15
- [x] 3. `ConversationFiles` записывает файл: вид по сигнатуре байтов и по UTF-8 без нулевого байта, тип содержимого по правилу «Сводки файла», предел из `file_settings`, прочитанный на каждую запись; наружу отдаёт сводку без байтов — covers KD-4, AC-07.4, Invariant 4
- [x] 4. `POST /api/files` принимает одну часть `file` с именем в UTF-8 и обрывает приём сверх предела, прочитанного на этот запрос, — 413 `FILE_TOO_LARGE` с `limitMb` (тело по `ApiErrorSchema`, своя схема в `contracts`, как `StartRefusedErrorSchema`); нет части или пустое имя — 400; владелец — сотрудник сеанса; ответ 201 со сводкой — covers AC-01.2, AC-07.4, KD-3
- [x] 5. Список и скачивание файлов беседы: `owned()` беседы, затем ссылки её дерева; список новыми сверху, каждый файл один раз, `addedBy` по DD; скачивание отдаёт байты с заголовками DD; чужая, удалённая или несуществующая беседа — 404 `THREAD_NOT_FOUND`; файл, на который дерево не ссылается (в том числе загруженный и не отправленный), — 404 `FILE_NOT_FOUND` — covers AC-06.1–AC-06.4, DC-13, DC-14
- [x] 6. Загрузка и скачивание пишут в журнал только id, беседу, имя, вид и размер — covers NFR-01
- [x] 7. Схемная миграция пересоздана генератором (таблица `files`, CHECK ключей настроек) — covers DD §Constraints «Схема и база»

#### Proof Obligations
- KD-4 (вид и тип содержимого при записи) — `unit`, одна таблица: PNG, JPEG, GIF, WebP и PDF по сигнатуре при обманчивом имени и типе от браузера; текст UTF-8; текст с нулевым байтом; невалидный UTF-8; неизвестные байты с типом от браузера и без него; файл агента по расширению — красная, если файл, назвавшийся картинкой, с другими байтами получает вид `image`, или текст с нулевым байтом получает вид `text`.
- AC-07.4, Invariant 4 (предел) — `unit`, таблица: ровно предел принят, предел + 1 байт отклонён, многобайтный UTF-8 считается в байтах — красная, если предел сравнивается в символах или смещён на байт.
- AC-01.2, AC-06.1–AC-06.4, AC-07.3, AC-07.5, DC-13–DC-15 — `integration`/`e2e`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части (Notes), API локально: PNG с именем `x.txt` — 201 и `kind: image`; файл на 21 МБ — 413 `FILE_TOO_LARGE` с `limitMb: 20`; `PUT /api/admin/files` с `0` — 400, с `5` — 200, затем файл на 6 МБ — 413 с `limitMb: 5`, вернуть `20`; `GET /api/auth/me` отдаёт `maxFileMb`; только что загруженный файл по маршруту своей беседы — 404 `FILE_NOT_FOUND`; чужая беседа — 404 `THREAD_NOT_FOUND`.

#### Investigation Notes
- **Хранение.** `files.bytes` — `customType` `bytea` (в drizzle-orm 0.45.4 нет готового типа), `pg` отдаёт `Buffer`. `added_by` — FK на `conversations` с каскадом, как `documents.updated_by`; индексы на `owner_id` и `added_by` для каскадов, CHECK `files_kind_check`. Ссылки дерева читает подзапрос `FilesRepository.treeFileIds`: `files[].id` записей `task`/`user_message` и `file.id` записи `tool_result` во всех беседах с `runtime_tasks.root_id` = корень; фаза 3 и 5 должны писать ровно эти поля (`files` — массив, `file` — объект или `null`).
- **Служба.** `ConversationFiles` (`packages/agents/src/files/`) — в `PUBLIC_SERVICES`; правила в `file-rules.ts`: `uploadedFileType`, `savedFileMediaType` (для `save_file` фазы 5), `exceedsFileLimit` (строка меряется байтами UTF-8 — для `save_file`), `fileLimitBytes` (мегабайт = 1 048 576, вопрос 3 по умолчанию). Запись возвращает `{ kind: 'written', file }` или `{ kind: 'too_large', limitMb }`. Загруженный текст получает `mediaType` от браузера (или `application/octet-stream`) — по правилу «Сводки файла».
- **Приём.** `multer` 2.5.0 и `@types/multer` объявлены в `apps/api`. Предел читается на запрос и отдаётся multer (`fileSize`, `files: 1`, `defParamCharset: 'utf8'`); сверх предела multer перестаёт хранить байты и дочитывает остаток тела вхолостую, потом 413 — тело в памяти не растёт. Служба проверяет предел ещё раз (Invariant 4). Другие ошибки multer — 400; ошибка разбора самого тела (битый multipart) — 500: DD её не называет.
- **Изоляция.** Правило владельца — в SQL (`owned()` беседы, `inTree` + `find(id, ownerId)`), чистого правила нет; доказательство — шаг тестов (Notes, «Входы для тестов»: другой сотрудник — 404 на список и скачивание; неотправленный файл — 404 `FILE_NOT_FOUND`).
- **Сопутствующие правки тестов (не запускались, CI):** `packages/db/test/migrations.e2e-spec.ts` — таблица `files` и `files_kind_check`; `apps/api/test/enterprise-access-identity.int.e2e-spec.ts` — `maxFileMb: 20` в ответе `me` (там же не хватает `timeZone` от `turn-context` — не трогал). Фикстура веба `currentUser` получила `maxFileMb: 20`.
- **Миграции** пересозданы: `0000_schema` генератором, `0001_builtin_rows` — прежний текст плюс строка `file_settings` `{"maxFileMb": 20}`. Базы не пересоздавались. Operational Verification — в проходе конца части.
- Files changed: `packages/contracts/src/{conversations/files.ts,conversations/threads.ts,access/identity.ts,settings.ts,index.ts}`, `packages/db/src/schema/{files.ts,index.ts}`, `packages/db/src/repositories/{files.repository.ts,index.ts}`, `packages/db/src/migrations/*`, `packages/db/test/migrations.e2e-spec.ts`, `packages/agents/src/files/{file-rules.ts,file-rules.spec.ts,conversation-files.ts}`, `packages/agents/src/{agents.module.ts,index.ts}`, `apps/api/src/chat/{files.controller.ts,chat.errors.ts,chat.module.ts}`, `apps/api/src/chat/threads/{threads.controller.ts,conversations.service.ts}`, `apps/api/src/settings/{admin-files.controller.ts,settings.module.ts}`, `apps/api/src/identity/sign-in/auth.controller.ts`, `apps/api/test/enterprise-access-identity.int.e2e-spec.ts`, `apps/api/package.json`, `pnpm-lock.yaml`, `apps/web/src/test/fixtures.ts`.

### Phase 3: Файлы в сообщении, истории и ответвлении
**Purpose**: сообщение сотрудника несёт загруженные файлы до записи истории, а ответвление, правка и перезапуск переносят их.

#### Target Files
- `packages/contracts/src/conversations/chat.ts` (запросы отправки и ответвления, записи истории, ждущее сообщение)
- `packages/agents`: `session/history-entries.ts`, `session/sessions.ts` (`SessionStart`), `agent/step/deliver.ts`, `operations/control-operations.ts`, `operations/start-operations.ts`, `operations/fork-history.ts`, `operations/training-operations.ts`, unit-спеки с литералами записей истории
- `apps/api`: `chat/threads/conversations.service.ts`, `conversation-view.ts`, `title.service.ts`/`title-rules.ts`
- `apps/web/src/test/fixtures.ts` (только сборка)

#### Patterns
- `docs/code-system/patterns/agent-launch.md` — файлы первой записи через `SessionStart`

#### Contracts
- DD KD-1, KD-2, Flow 1, C3 «сообщение с файлами» — implements
- DD §Contract Definitions `POST /api/threads/:threadId/messages`, `POST /api/threads/:threadId/fork`, `GET .../history`, «Ошибки» — reproduce exactly: имена полей, статусы и коды отказов; тело `POST /api/agents/:agentId/messages` не меняется
- DD §Data Model `messages.content`, `runtime_inbox`; Invariant 5

#### Work Items
- [x] 1. `files` принимает только `POST /api/threads/:threadId/messages`; текст может быть пустым только при непустом `files`, пустое сообщение без файлов — 400 `VALIDATION_FAILED`; тело `POST /api/agents/:agentId/messages` не меняется; правка ответвления `edit` — тело отправки без `sendKey` и без `files`, пустой `edit.text` допустим, только если у правленой записи есть файлы (иначе 400 `VALIDATION_FAILED`); текст расписаний и другие схемы с текстом чата не меняются — covers AC-01.3, DC-3
- [x] 2. Записи `task` и `user_message` несут `files` (сводки; пустой список без файлов) в обеих декларациях формы содержимого — `agents` и `contracts`; сообщение очереди `user_message` несёт их, и шаг доставки переносит их в запись без изменений; ждущее сообщение сотрудника в виде беседы отдаёт `files` — covers AC-01.1, AC-01.4, DC-5
- [x] 3. Отправка в беседу находит сводки названных файлов только среди файлов отправителя, в той же транзакции до любой записи; хоть один чужой или несуществующий id — 404 `FILE_NOT_FOUND`, и не записаны ни беседа, ни строка очереди, ни ключ отправки — covers DC-2
- [x] 4. Первое сообщение новой беседы пишет сводки в первую запись `task`, в том числе файлы, загруженные до появления беседы — covers DC-1, AC-01.1
- [x] 5. Ответвление переносит `files` исходной первой записи в свою первую запись; правка первого сообщения — файлы правленой записи; правка более позднего — сообщение очереди с файлами правленой записи; скопированные записи сохраняют ссылки — covers AC-01.5, AC-01.7, Invariant 5
- [x] 6. Перезапуск агента переносит файлы первой записи вместе с её текстом — covers DC-12
- [x] 7. Первое сообщение без текста получает заголовок беседы по именам своих файлов — covers DC-4
- [x] 8. Сообщения расписаний, трекера и тренера несут пустой `files` — covers DD §Part Out of scope

#### Proof Obligations
- AC-01.1, AC-01.3–AC-01.5, AC-01.7, DC-1–DC-5, DC-12 — `integration`/`e2e`, шаг тестов (Notes). Чистого правила с ветвлением фаза не вводит; unit-тестов нет.

#### Operational Verification
- В проходе конца части: два загруженных файла и `POST .../messages` с `text: ""` — 202; в истории у записи `task` — `files`; список файлов беседы показывает оба с `addedBy: null`; скачанные байты совпадают с загруженными по sha256, заголовки — по DD; `text: ""` без файлов — 400; id файла другого сотрудника или случайный uuid — 404 `FILE_NOT_FOUND`, беседы в списке нет; ответвление после сообщения — файл в списке и скачивается в новой беседе; заголовок беседы без текста — имена файлов.

#### Investigation Notes
- **Форма.** `files: FileSummary[]` обязателен в `task` и `user_message` обеих деклараций (`agents` `HistoryContentSchemas`, `contracts` `HistoryEntrySchema`) и в полезной нагрузке очереди `user_message` (`deliver.ts`); ждущее сообщение источника `user` — отдельная ветка `PendingMessageSchema` с `files`, у `parent` его нет. Старые строки разработки без `files` не читаются (история разбирается схемой) — оркестратор дописывает `files: []` строкам `messages` видов `task`/`user_message` и `runtime_inbox` вида `user_message` (или пересоздаёт базы, Notes).
- **Запрос.** `SendThreadMessageRequestSchema` переопределяет `text` как обрезанную строку до 20 000 без `min(1)` и добавляет второй `refine` «текст или файлы»; `ForkRequestSchema.edit` — тот же `text` без `min(1)`. `ChatTextSchema` и тело `POST /api/agents/:agentId/messages` не тронуты. Пустая правка записи без файлов — новый исход `StartOperations.fork` `empty_edit` → 400 `VALIDATION_FAILED`; проверка идёт до отказа по дереву.
- **Владелец.** `ConversationFiles.ownSummaries(ownerId, ids)` над `FilesRepository.findOwned` (без байтов): сводки в порядке запроса, `undefined`, если хоть одного нет. `ConversationsService.send` вызывает его в транзакции после захвата ключа и до чипа и записи; 404 `FILE_NOT_FOUND` откатывает ключ вместе со всем.
- **Внутренние запросы.** `files` необязателен в `StartRequest`, `SendRequest`, `SessionStart` (как `record`/`schedule`); `ensureSession` и `ControlOperations.send` пишут `[]` без него — так расписания, трекер, тренер и дети (до фазы 6) несут пустой список. `History.task(id)` отдаёт первую запись целиком; `taskText` идёт через него; перезапуск берёт текст и `files` оттуда.
- **Ответвление.** Файлы правленой записи читает `StartOperations.inheritedThrough` (теперь отдаёт `{ throughSeq, files }`); правка первого — в первую запись, более позднего — в сообщение очереди; ответвление без правки переносит `files` исходной первой записи через `first.content`.
- **Заголовок (DC-4).** Толкование: источник генерации заголовка — текст, а без текста — имена файлов через «, » (`titleSource` в `title-rules.ts`), тот же вызов модели. Unit-теста нет по Proof Obligations.
- **Тестовая правка.** `apps/api/test/verify/conversation-search.verify.ts` — `files: []` в записях `task` (там же нет `sentAt` — не трогал). E2E-ожидания `toMatchObject` не утверждают устаревшее — не правились.
- **Проверено:** typecheck `contracts`, `db`, `agents`, `api`, `web`; lint этих пакетов; unit: 7 файлов `agents`, `conversation-view.spec`, `title-rules.spec`, `to-feed*.test`; `prettier --check .`. Operational Verification — в проходе конца части.
- Files changed: `packages/contracts/src/conversations/chat.ts`, `packages/db/src/repositories/files.repository.ts`, `packages/agents/src/{session/history-entries.ts,session/sessions.ts,session/history.ts,agent/step/deliver.ts,operations/agent-sessions.ts,operations/control-operations.ts,operations/start-operations.ts,operations/training-operations.ts,files/conversation-files.ts}`, specs `packages/agents/src/{access-gate.spec.ts,agent/step/offered-tools.spec.ts,deep/deep-agent-run.spec.ts,model/provider-messages.spec.ts,model/provider-messages-preview.spec.ts}`, `apps/api/src/chat/threads/{conversations.service.ts,conversation-view.ts,conversation-view.spec.ts,title-rules.ts,title.service.ts}`, `apps/api/test/verify/conversation-search.verify.ts`, `apps/web/src/test/fixtures.ts`.

### Phase 4: Файлы в вызове модели
**Purpose**: модель получает картинку и PDF байтами или строкой о файле с причиной — по отметке `vision`, виду провайдера и порогам его адаптера, на каждом вызове.
**Depends on**: Phase 1 — механизм и находки спайка (Investigation Notes фазы 1)

#### Target Files
- `packages/db/src/schema/models.ts`, `migrations/*`; `packages/contracts/src/access/access.ts`
- `apps/api/src/access/rules/{catalogue-rules,model-rows,model-verdict}.ts`, `access.service.ts`
- `packages/agents`: `access-gate.ts`, `model/{mastra-turn,model-client,provider-messages}.ts`, `model/providers/adapters.ts`, `agent/step/step-common.ts`, `training/judge.ts`, `testing.ts`, unit-спеки, которые строят сообщения пользователя

#### Patterns
- `docs/code-system/patterns/model-capability-flag.md` — отметка `vision` (второе применение после `reasoning`)

#### Contracts
- DD KD-4, «Как модель получает вложение», C3 «шаг агента до вызова модели» — implements
- DD §Contract Definitions `GET|POST|PATCH /api/admin/models` (`vision`), «Модель видит» (строка о каждом вложении) — reproduce exactly: имя поля, состав строки о файле и причины
- DD §Risks (пункты 1–2) — reproduce exactly: начальные пороги адаптеров (для Gemini и `openai_compatible` — Notes, вопрос 4), GIF у Gemini; §Terms «Вид файла» — форматы картинок
- DD §Data Model `models.vision`
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md` — вердикт `AccessGate` и каталог

#### Work Items
- [x] 1. Модель каталога назначения `chat` несёт отметку `vision` (по умолчанию нет) во всех местах паттерна; администратор ставит её существующими маршрутами каталога с аудитом; разрешающий вердикт `AccessGate` несёт её — covers AC-07.1, AC-07.2
- [x] 2. Построитель сообщений превращает каждое вложение записей `task` и `user_message` в ссылку на файл в содержимом сообщения пользователя и байтов не читает — covers KD-4, DD §Building-block «Ссылка на файл в сообщении модели»
- [x] 3. Адаптер каждого вида провайдера задаёт пороги: форматы картинок, наибольшую картинку и общий объём за вызов; Gemini не принимает GIF; PDF принимают только Anthropic и Gemini — covers AC-02.3, AC-02.4, DD §Risks
- [x] 4. `ModelClient` на каждом вызове заменяет ссылки по правилу вида: строка о файле с байтами или строка о файле с причиной; текстовый файл — строка с указанием читать через `read_file`; байты кладутся от новых сообщений к старым, пока хватает общего объёма; файл, который не читается, — строка с причиной, ход не падает — covers AC-02.1–AC-02.8, DC-7, AC-07.1
- [x] 5. Шаг сжатия получает вложения тем же правилом через тот же `ModelClient` — covers DC-6
- [x] 6. Байты файлов не попадают в журнал вызова модели — covers NFR-01
- [x] 7. Схемная миграция пересоздана (`models.vision`) — covers DD §Constraints «Схема и база»

#### Proof Obligations
- AC-02.1–AC-02.7, DC-7 — `unit`, одна таблица правила вида: вид × отметка `vision` × вид провайдера × формат × размер × общий объём — картинка модели без `vision`, PDF у `openai_compatible`, GIF у Gemini, картинка больше порога, два PDF сверх общего объёма (новый байтами, старый строкой), текстовый файл, `other` — красная, если байты уходят туда, куда правило не пускает, причина теряется или общий объём достаётся старым файлам.
- AC-07.1 — `unit`, строка в существующей таблице `model-verdict.spec.ts` рядом со строкой `reasoning` — красная, если вердикт теряет отметку.
- AC-02.8, DC-6 — `integration`, шаг тестов (правило применяется на каждый вызов, и сжатие зовёт тот же `ModelClient`).

#### Operational Verification
- В проходе конца части, платно: Haiku 5.5 с отметкой `vision` — скриншот, модель пересказывает, что на нём; отметка снята — следующий ход говорит, что картинку не видит, ход завершается; PDF с таблицей — модель называет число; `PATCH /api/admin/models/:id` с `vision` — поле в `GET /api/admin/models` и аудит.

#### Investigation Notes
- **Ссылка.** `AgentTurnMessage` пользователя несёт части `text`, `file` и `file_ref` (`{ type: 'file_ref', file: FileSummary }`); `AgentTurnCall.messages` — `SentTurnMessage[]` без `file_ref`, поэтому ссылка не доходит до Mastra по типу. Построитель (`provider-messages.ts`) для `task`/`user_message` с файлами даёт `[ссылки…, текст]` (пустой текст опускается), без файлов — строку, как раньше.
- **Правило.** Чистые `fileDeliveries` и `fileLine` в `model/file-parts.ts`; пороги — `ProviderAdapter.files` (`imageTypes`, `maxImageBytes`, `maxCallBytes`, `pdf`). Размеры — в base64 (Notes, вопрос 2), и порог одной картинки тоже; МБ = 1 048 576. Anthropic: PNG/JPEG/GIF/WebP, 5 МБ, 32 МБ, PDF; Gemini: без GIF, 20/20 МБ, PDF; `openai_compatible`: четыре формата, 20/20 МБ, без PDF (вопрос 4 по умолчанию). Общий объём раздаётся с новых файлов; удержанный файл объёма не берёт. `other` и непрочитанный файл — одна причина «the file cannot be read».
- **Строка о файле:** `[File <id> "<имя>", <вид>, <размер> bytes: <как>]`, где «как» — `its content follows` (часть с байтами сразу после строки), `read its text with read_file` или `not shown: <причина>` (`this model does not see images`, `the provider does not accept PDF`, `the provider does not accept this image format`, `larger than the provider accepts`, `the file cannot be read`).
- **`ModelClient`.** После вердикта и подключения `withFiles` решает доставку по `verdict.vision` и адаптеру вида провайдера, читает байты через новый `ConversationFiles.bytesOf(fileId, ownerId)` (над `FilesRepository.find`, по разу на id за вызов); нет строки — причина `not_readable`, ход идёт. Лог `model call files resolved` — id, имя, вид, размер, доставка; байтов нет. `requestBytes` (оценка незавершённого запроса) считает часть файла её размером в base64, не сериализуя байты. Новый параметр конструктора `files` стоит перед `onTextDelta` — четыре unit-спеки получили двойник `{ bytesOf }`.
- **Сжатие (п. 5)** зовёт тот же `ModelClient.call` с сообщениями `providerMessagesOf` — правило действует без отдельного кода.
- **Отметка.** `vision` — схема, `CatalogModelSchema`/создание/правка (`refine` и его сообщение), оба списка полей и слияние в `catalogue-rules.ts`, `model-rows.ts`, вердикт `model-verdict.ts`, `ModelVerdict` в `access-gate.ts`, двойник `createAccessGateDouble({ visionModels })`. В `MyModel` отметка не добавлена: DD её у модели сотрудника не называет. Веб: только `vision: false` в фикстуре `catalogModel`; диалог модели не тронут (часть `web`).
- **Миграция:** `src/migrations` пересоздан генератором (`0000_schema` с `models.vision`, пустой `--custom builtin_rows`, в который возвращён прежний SQL встроенных строк без изменений).
- **Проверено:** typecheck `contracts`, `db`, `agents`, `api`, `web`; lint `contracts`, `db`, `agents`, `api`; unit: `file-parts.spec` (13 строк), `model-client*.spec`, `provider-rejection.spec`, `access-gate.spec`, `provider-messages*.spec`, `mastra-turn.spec`, `apps/api` `src/access/rules/*` (в т. ч. новая строка `vision` в `model-verdict.spec`), веб `model-providers.test`; `prettier --check .`. Int/e2e не запускались; API e2e-ожидания этой фазой не устарели (`myModels` без `vision`, ответы каталога разбираются схемой). Operational Verification — в проходе конца части, платно.
- Files changed: `packages/db/src/schema/models.ts`, `packages/db/src/migrations/{0000_schema.sql,meta/0000_snapshot.json,meta/0001_snapshot.json,meta/_journal.json}`, `packages/contracts/src/access/access.ts`, `apps/api/src/access/rules/{catalogue-rules.ts,model-rows.ts,model-verdict.ts,catalogue-rules.spec.ts,model-choice.spec.ts,model-verdict.spec.ts}`, `packages/agents/src/{access-gate.ts,testing.ts,files/conversation-files.ts,model/mastra-turn.ts,model/model-client.ts,model/provider-messages.ts,model/providers/adapters.ts,model/file-parts.ts}`, specs `packages/agents/src/{model/file-parts.spec.ts,access-gate.spec.ts,model/model-client.spec.ts,model/model-client-partial-text.spec.ts,model/provider-rejection.spec.ts}`, `apps/web/src/test/fixtures.ts`.

### Phase 5: `read_file`, `save_file` и список файлов после сжатия
**Purpose**: агент видит ровно файлы своей истории, читает их текст страницами, сохраняет текстовый файл и после сжатия знает свои файлы.

#### Target Files
- `packages/contracts` (имена инструментов, `file` записи `tool_result`)
- `packages/agents`: `agent/own-tools.ts`, новые инструменты рядом с `tools/results/`, `ConversationFiles` (файлы агента), `agent/step/compaction-step.ts`, `session/history-entries.ts`, `tools/tool-execution.ts`
- int/e2e-файлы с точными списками инструментов (Notes, «Факты»)

#### Patterns
- `docs/code-system/patterns/tool-declaration.md` — `read_file`, `save_file` в `OwnTools.reading`
- `docs/code-system/patterns/paged-text-read.md` — страница `read_file`
- `docs/code-system/patterns/pure-decision.md` — правило «файлы агента» по прочитанным записям

#### Contracts
- DD KD-2, KD-5, C3 «файл в руках агента», Flow 2 (чтение сабагентом) — implements
- DD §Contract Definitions «Инструменты модели» (`read_file`, `save_file`), «Модель видит» (список после сжатия), `GET .../history` (`file` у `tool_result`) — reproduce exactly: имена аргументов, тексты ошибок, состав строки списка
- DD §Data Model `messages.content` (`tool_result.file`); Invariant 2
- `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md` — запись в коммите шага

#### Work Items
- [x] 1. Файлы агента по KD-2: файлы, на которые ссылаются записи его истории (`files` у `task` и `user_message`, `file` у `tool_result`), а у сабагента вида `fork` — ещё записи родителя до точки его запуска; владелец файла — владелец задачи; чужой и несуществующий id отвечают одинаково — covers KD-2, Invariant 2, AC-03.4, AC-05.4, DC-9
- [x] 2. `read_file` и `save_file` есть у каждого агента в группе собственных инструментов — covers KD-5
- [x] 3. `read_file` отдаёт страницу текста файла агента по паттерну с пределом `readMaxTokens`; «file not found», «file is not text» и смещение за концом — по DD — covers AC-03.1, AC-03.2, AC-03.4
- [x] 4. `save_file` в коммите шага проверяет предел `file_settings` по байтам UTF-8, пишет файл с агентом-автором, типом по расширению и видом `text`; запись `tool_result` несёт сводку в поле `file` (обе декларации формы); то же имя второй раз — второй файл; сверх предела — «file is larger than N MB», файл не записан — covers AC-04.1–AC-04.4, AC-07.4, DC-10
- [x] 5. Шаг сжатия дописывает к сводке, которую видит модель, список файлов агента: id, имя, вид, размер, кто добавил — covers AC-03.3, DC-8
- [x] 6. Журнал вызовов несёт id, имя и размер файла, без страниц и `content` — covers NFR-01

#### Proof Obligations
- AC-03.4, AC-05.4, DC-9, AC-04.4 (часть правила) — `unit`, таблица правила «файлы агента» над записями: свои `files` и `file`, сабагент вида `fork` видит файлы родителя до точки запуска и не видит добавленные после, сабагент без `fork` файлов родителя не видит, файл, сохранённый ребёнком, родителю не виден — красная, если сабагент видит файл, добавленный родителем после его запуска, или сохранённый файл выпадает из списка.
- AC-03.1 — держит существующий тест `large-result.spec.ts` «consecutive pages ... join into exactly the stored text»; нового теста нет.
- AC-04.3, AC-07.4 для `save_file` — таблица предела фазы 2.
- AC-03.2, AC-03.3, AC-04.1, AC-04.2, DC-8, DC-10 — `integration`, шаг тестов.

#### Operational Verification
- В проходе конца части, платно: CSV около 60 КБ при `readMaxTokens` = 5 000 (вернуть прежнее значение) — агент читает его несколькими вызовами `read_file` до конца и отвечает по последним строкам; `save_file` с `incidents.csv` — файл в списке беседы с именем агента и скачивается тем же текстом; `read_file` по PNG — «file is not text».

#### Investigation Notes
- **Правило.** Чистая `agentFiles({ own, parent })` в `files/agent-files.ts` (таблица `agent-files.spec.ts`, 4 строки): `files` записей `task`/`user_message` и `file` записи `tool_result`, каждый файл один раз; у сабагента вида `fork` сначала записи родителя с `seq <= forkedThroughSeq`. Вызывающий — `ConversationFiles.ofAgent(agentId)`: сессия (`parentId`, `forkedThroughSeq`), вся история агента `history.after(id, 0)` (не только видимая после сжатия) и записи родителя `history.through`. Родитель берётся на один уровень: записи деда сабагенту-форку не видны и модели.
- **Чтение для инструментов.** `ConversationFiles.agentText(agentId, ownerId, fileId)` → `text | not_found | not_text`: id среди файлов агента и строка владельца задачи (`FilesRepository.find`); чужой, несуществующий и не сосланный id — один `not_found`. Фазе 6 (`run_code`, старт детей) — та же функция/`ofAgent`.
- **Инструменты** — `tools/files/file-tools.ts`, оба в `OwnTools.reading` после `search_tool_result` (порядок в списке хода: `read_tool_result, search_tool_result, read_file, save_file, run_code`). `read_file` — `outside`, `readOnly`; аргументы `fileId`, `offset` (от 1), `limit`; `pageOf` с `readMaxTokens`; ошибки `file not found`, `file is not text`, `offset N is past the last line M`. `save_file` — `in_commit`, без `readOnly`; `ConversationFiles.save` (предел `file_settings` по UTF-8 через `exceedsFileLimit`, тип по `savedFileMediaType`, вид `text`, `addedBy` = агент); ошибка `file is larger than N MB`; ответ `Saved file <id> "<name>", <size> bytes.`; `loggedArgs` — только `name`. Имена — `READ_FILE_TOOL`, `SAVE_FILE_TOOL` в `contracts`.
- **`tool_result.file`** — `FileSummary | null`, обязательное, в `agents` и `contracts`; путь как у `skill`: `ToolRunResult.file` → `ToolExecution.file` → `CallEnding.file` → `resultEntry` пишет `file: ending.file ?? null` для каждого закрытия. `shownResult` поле не срезает, история API его отдаёт.
- **Сжатие.** `ConversationFiles.listOfAgent(agentId, rootId)` — строки `listInTree` дерева, отфильтрованные по файлам агента (новые сверху, с `addedBy`); `summaryFileList` дописывает после списка задач блок `Your files (read a text file with read_file), newest first:` и строки `- <id> "<имя>", <вид>, <размер> bytes, added by the employee | the chat | agent "<имя>"`. `BaseAgent.files` — новое свойство с `@Inject(ConversationFiles)`.
- **Журнал:** `file read` — id, смещение, имя, размер, строки; `file saved` — id, имя, тип, размер; `file not saved: larger than the limit` — имя, размер, предел. Текста, страниц и `content` нет.
- **Строки базы разработки** без `file` в `tool_result` не разберутся схемой при чтении истории: до пересоздания баз — `update messages set content = content || '{"file": null}'::jsonb where kind = 'tool_result' and not (content ? 'file');`.
- **Проверено:** typecheck `contracts`, `agents`, `api`, `web`; lint `contracts`, `agents`, `api`, `web`; unit: `files/*.spec`, `access-gate.spec`, `skill-block.spec`, `deep-agent-run.spec`, `provider-messages*.spec`, `call-state.spec`, `large-result.spec`, `tool-declaration.spec`, `offered-tools.spec`, api `conversation-view.spec`, web `to-feed.test`; `prettier --check .`. Int/e2e не запускались: точные списки инструментов поправлены в `agent-platform-agents`, `enterprise-access-mcp-connect`, `custom-agents-runtime` (в `tool-result-reading`, `deep-agents-task`, `create-and-test-fork` точных списков нет). Operational Verification — в проходе конца части.
- Files changed: `packages/contracts/src/conversations/{chat.ts,files.ts}`, `packages/agents/src/{files/agent-files.ts,files/agent-files.spec.ts,files/conversation-files.ts,tools/files/file-tools.ts,agent/own-tools.ts,agent/base-agent.ts,agent/step/compaction-step.ts,agent/step/tool-step.ts,session/call-records.ts,session/history-entries.ts,tools/tool.ts,tools/tool-execution.ts}`, specs `packages/agents/src/{access-gate.spec.ts,agent/step/skill-block.spec.ts,deep/deep-agent-run.spec.ts,model/provider-messages.spec.ts,model/provider-messages-preview.spec.ts,session/call-state.spec.ts}`, `packages/agents/test/{agent-platform-agents,enterprise-access-mcp-connect,custom-agents-runtime}.int.e2e-spec.ts`, `apps/api/src/chat/threads/conversation-view.spec.ts`, `apps/web/src/test/fixtures.ts`.

### Phase 6: Файлы при старте детей и в `run_code`
**Purpose**: родитель передаёт свои файлы запущенным детям, а скрипт `run_code` получает тексты названных файлов.
**Depends on**: Phase 5 — правило «файлы агента»

#### Target Files
- `packages/agents`: `tools/agents/{start-agent,start-child,start-deep-agent}.ts`, `deep/task-delegation.ts`, `tools/run-code/run-code.ts`; схемы аргументов там, где они объявлены

#### Patterns
- `docs/code-system/patterns/agent-launch.md` — поле `files` старта ребёнка
- `docs/code-system/patterns/tool-declaration.md` — аргументы `files` инструментов

#### Contracts
- DD KD-6, KD-7, Flow 2 — implements
- DD §Contract Definitions «Инструменты модели» (`start_agent`, `start_deep_agent`, `task`, `run_code`) — reproduce exactly: имена полей, форма элемента `items`, тексты ошибок
- `docs/adr/ADR-0011-code-runner-quickjs-process.md` — исполнитель кода не меняется

#### Work Items
- [x] 1. `start_agent`, `start_deep_agent` и `task` принимают `files`; элемент `items` у `task` — строка или объект `{ item, files }`; первая запись `task` каждого запущенного ребёнка несёт его сводки — covers AC-05.1, AC-05.2, KD-6
- [x] 2. До записи любой задачи вызов сверяет каждый id с файлами вызывающего; хоть один не виден — «file not found», и не создана ни одна задача, в том числе в форме списка — covers AC-05.3, DC-11
- [x] 3. `run_code` принимает `files`: каждый проверяется так же, как в `read_file`, тексты кладутся в `input` по id; не найден или не текст — ошибка вызова, скрипт не запускается; `packages/code-runner` не меняется — covers AC-12.1–AC-12.3, DC-16, KD-7
- [x] 4. `input` скрипта и переданные тексты не попадают в журнал — covers NFR-01

#### Proof Obligations
- AC-05.1–AC-05.3, DC-11, AC-12.1–AC-12.3, DC-16 — `integration`, шаг тестов. Видимость доказана таблицей фазы 5; нового unit-теста нет.

#### Operational Verification
- В проходе конца части, платно: глубокий агент получает два файла и поручает `task` списком из двух элементов, каждому свой файл, — у каждого сабагента в первой записи только его файл; `start_agent` с id файла другой беседы — «file not found», ребёнка нет; `run_code` с CSV считает строки по `input`.

#### Investigation Notes
- **Проверка файлов.** Чистая `givenFiles(visible, ids)` в `files/agent-files.ts`: сводки в порядке вызова, каждый файл один раз, `undefined`, если хоть одного id нет среди файлов вызывающего. `ConversationFiles.givenBy(agentId, ids)` = `ofAgent` + `givenFiles`, без чтения истории при пустом списке. Тексты `FILE_NOT_FOUND`, `FILE_NOT_TEXT` перенесены из `file-tools.ts` в `agent-files.ts` — одно место для `read_file`, стартов, `task` и `run_code`.
- **`start_agent`, `start_deep_agent`.** Аргумент `files` — общий `CHILD_FILES_ARG` (`start-agent.ts`) над `ToolFileIdsSchema` из `contracts` (`z.array(z.string().min(1))`: чужая строка даёт «file not found», а не ошибку аргументов). Проверка — в `prepare` (вне транзакции, история агента только дописывается); в `execute` до гейта и `startChild` — `tool_error` «file not found», журнал старта с `refusal: 'file_not_found'`, задачи нет. `StartChildRequest.files` (необязательное) идёт в `SessionStart.files` → первая запись `task`. `loggedArgs` несут id файлов.
- **`task`.** Элемент `items` — `string | { item, files }` (`strictObject`), поле `files` вызова — каждому ребёнку; файлы ребёнка — файлы вызова, затем свои, без повторов. Проверка в чистом правиле `decideDelegations` (`filedForm`, вход `visibleFiles`): отказ всего вызова `invalid_arguments`, правило `file_not_found`, текст «file not found» — так `task` уже отклоняет аргументы; отказанный вызов не входит в счёт `answer_too_many_tasks`. `Delegations.decide` читает `files.ofAgent` только если вызовы ответа называют файлы. Форма `list` теперь несёт `DelegationItem { text, files }`, таблица результата берёт текст элемента (`itemText`).
- **`run_code`.** `RunCodeArgsSchema.files` в `contracts`; `inputOfFiles` в `run-code.ts` до `codeRun` (до места запуска и попытки) читает каждый файл через `ConversationFiles.agentText`, `input` = `{ [id]: text }`, без файлов — `null`; не найден / не текст — `tool_error`, скрипт не запускается. Журнал: `code run file given` (id, имя, размер), `code run not started: a file cannot be read` (id, найден ли) — без текстов. Описание `run_code` говорит про `input`. `packages/code-runner` не тронут (ADR-0011).
- **Остаток для части `web`.** Правка брифа на карточке `start_deep_agent` шлёт аргументы `{ deepAgent, question, boundaries, result }` (`decision-card.tsx`), поэтому правленый бриф теряет `files` вызова; без правки файлы доходят. Если файлы должны пережить правку — веб добавляет `files` исходных аргументов в отправку (сервер их примет: схема та же).
- **Проверено:** typecheck `contracts`, `agents`, `web`; lint `contracts`, `agents`; unit `src/deep`, `src/tools/agents`, `src/tools/run-code`, `src/files`, `src/agent` (15 файлов, 227 тестов; в `delegation-rules.spec` вход получил `visibleFiles: []`, в `start-deep-agent.spec` — зависимость `files` и `files: []` в ожидаемой записи старта); `prettier --check .`; `pnpm knip`. Новых unit-тестов нет (Proof Obligations). Int/e2e не запускались; e2e-ожидания этой фазой не устарели. Operational Verification — в проходе конца части.
- Files changed: `packages/contracts/src/agents/agents.ts`, `packages/agents/src/{files/agent-files.ts,files/conversation-files.ts,tools/files/file-tools.ts,tools/agents/start-agent.ts,tools/agents/start-child.ts,tools/agents/start-deep-agent.ts,tools/agents/runtime-tools.ts,deep/delegation-rules.ts,deep/task-delegation.ts,deep/deep-agent.ts,agent/base-agent.ts,tools/run-code/run-code.ts}`, specs `packages/agents/src/{deep/delegation-rules.spec.ts,tools/agents/start-deep-agent.spec.ts}`.

## Notes

**Пересоздание баз и проход конца части (оркестратор, после фазы 6).** В тихой точке, без идущих исполнителей и тяжёлых команд, вместе со схемными изменениями `turn-context`: `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop/create, `pnpm --filter api build`, `pnpm --filter api db:migrate`, вернуть из дампа пользователей, провайдеров, модели и права; после restore только данных выставить каждую последовательность (`setval`) по максимуму колонки. `overture_os_test` — drop/create; любая команда тестов — только с `DATABASE_URL` на `overture_os_test` и проверкой `select current_database()`. Затем Operational Verification фаз 2–6 по порядку; платная часть — оценка < $0.50 (Haiku 5.5, около 20 вызовов с маленькими файлами), фактическая цена — в Investigation Notes фазы 6.

**Гейт после фазы 6.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы и int/e2e/verify локально не запускаются: их гоняет CI на PR. Дальше — проверка в браузере после части `web`.

**Факты для исполнителя.**
- Поле `files` и правило «текст или файлы» получает только тело отправки в беседу; тело страницы агента и правка ответвления их не получают (у правки пустой текст проверяет сервер по файлам правленой записи); `SendThreadMessageRequestSchema` и правка в `ForkRequestSchema` строятся из `SendMessageRequestSchema` через `.extend`/`.omit`, а в zod 4.6 `.extend` схемы с `refine` бросает ошибку при загрузке; `ChatTextSchema` служит ещё тексту расписания и не меняется.
- `multer` — зависимость `@nestjs/platform-express`, но не `apps/api`; `@types/multer` не установлен. Новую зависимость объявлять в той фазе, которая её импортирует (иначе `knip`).
- Двоичных колонок в схеме нет; `pg` отдаёт и принимает `bytea` как `Buffer`.
- Новые собственные инструменты меняют точные списки инструментов в `packages/agents/test/{agent-platform-agents,enterprise-access-mcp-connect,tool-result-reading,deep-agents-task}.int.e2e-spec.ts`, `apps/api/test/create-and-test-fork.int.e2e-spec.ts` и, возможно, `model-client.spec.ts`, `provider-messages-preview.spec.ts` — правятся в фазе 5, только чтобы не утверждать устаревший список.
- Подписи встроенных инструментов в вебе (`apps/web/src/i18n/translations/*/tools.json`) — часть `web`.
- База разработки (2026-12-01): в каталоге одна модель `anthropic/claude-haiku-5-5`, провайдер — только Anthropic. До пересоздания баз в ней может не быть колонок `turn-context` (например, `models.reasoning`): раннер спайка читает провайдера и модель только нужными колонками, а не целыми строками через репозиторий.

**Открытые вопросы** (решает `technical-designer`; работа идёт на значении по умолчанию):
1. Модели Gemini для спайка нет. По умолчанию (B) фазы 1 — «не выполнено», GIF у Gemini отклоняется адаптером (DD §Risks); если владелец подключит Gemini, оркестратор повторяет (B) до фазы 4.
2. Общий объём за вызов (DC-7) считает сырые байты или байты в запросе (base64 больше на треть)? Предел запроса провайдера касается тела запроса. По умолчанию — размер в base64.
3. Мегабайт предела `maxFileMb` — 1 048 576 байт или 1 000 000? По умолчанию — 1 048 576, одинаково для загрузки и `save_file`.
4. Пороги Gemini и `openai_compatible` в DD §Risks — «до 20 МБ» — это наибольшая картинка или общий объём за вызов, и какие форматы картинок принимает `openai_compatible`? По умолчанию — 20 МБ и для одной картинки, и для общего объёма; `openai_compatible` принимает PNG, JPEG, GIF и WebP.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; сценарная модель — без платных вызовов; правила, доказанные unit-таблицами, не повторяются):
- DC-1, DC-2, AC-01.1, AC-06.3: файл загружен до беседы и уходит с первым сообщением; чужой или несуществующий id — 404 без беседы, строки очереди и ключа отправки; другой сотрудник — 404 на список и скачивание.
- AC-01.3, DC-3; AC-01.4, DC-5: пустой текст с файлами — 202, без файлов — 400; сообщение занятому агенту — в очереди с `files`, в записи `user_message` с теми же сводками.
- AC-01.5, AC-01.7, DC-12: ответвление, правка первого и более позднего сообщения, перезапуск — файлы на месте и скачиваются; DC-4 — заголовок по именам.
- AC-01.2, AC-07.3–AC-07.5, DC-15 (e2e): 413 с `limitMb`; предел 5 — файл 6 МБ отклонён; 400 на недопустимый предел; `maxFileMb` у сотрудника без права администратора; запись `admin_change`.
- AC-06.1–AC-06.4, DC-13, DC-14 (e2e): список новыми сверху, файл один раз, `addedBy` — сотрудник, «Чат» и имя сабагента; байты и заголовки скачивания; удалённая беседа и неотправленный файл — 404.
- AC-02.8, DC-6: одна связка — после снятия отметки или смены модели следующий вызов идёт со строкой о файле; шаг сжатия получает части по правилу.
- AC-03.1–AC-03.4, DC-8: CSV на 8 МБ читается страницами без потерь; нетекстовый — «file is not text»; файл другой беседы того же сотрудника — «file not found»; после сжатия сводка кончается списком файлов.
- AC-04.1–AC-04.4, DC-10: сохранённый файл скачивается тем же текстом; два файла с одним именем; сверх предела — отказ без строки; чтение сразу после сохранения; `file` в `tool_result`.
- AC-05.1–AC-05.4, DC-11: ребёнок получает PDF в первой записи; список из пяти — у каждого свой; чужой id — ни одной задачи; файл ребёнка родителю не виден.
- AC-12.1–AC-12.3, DC-16: скрипт считает по `input`; не найден и не текст — ошибка вызова без запуска.
- NFR-01: записи журнала загрузки, `read_file`, `save_file` и `run_code` с файлами не несут содержимого.
