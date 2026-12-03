---
feature: history-organisation
part: server
design: design-server.md
temporary: true
---

# Work Plan: История бесед: закрепление, разделы, архив, переходы — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в пять фаз, вертикальными срезами по FR. Каждый срез даёт поведение, видимое через API. Фаза 1 кладёт место и архив в строку корня беседы, заводит разделы сотрудника и меняет `GET /api/threads`: первая страница несёт закреплённые и разделы, страница по датам их не несёт. Фаза 2 даёт экран архива его маршрут и учит поиск искать только в архиве. Фаза 3 — лёгкий список сообщений для оглавления с проверкой скорости на 1 000 сообщений. Фаза 4 — выгрузка беседы в файл. Фаза 5 — загрузка беседы из файла: она стоит на схеме файла фазы 4 и встречает главный риск. Подход — вертикальные срезы, потому что FR сервера почти не зависят друг от друга. Порядок задают зависимости: фазе 2 нужна колонка архива фазы 1, фазе 5 — файл выгрузки фазы 4.

Ветка — `feat/agent-essentials`. До этой фичи на ней собраны `turn-context`, `conversation-files`, `composer-context` и `attention-push`. Часть `web` начинается после этого плана и пересоздания баз.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал устаревшее.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку: фикстуры получают нейтральные значения. Интерфейс строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Схема.** По `packages/db/CLAUDE.md` схемная миграция пересоздаётся генератором (`pnpm --filter @overture-os/db db:generate`), миграция встроенных строк остаётся прежней. Базы пересоздаёт оркестратор один раз, в конце части (Notes). До этого API на базе разработки не стартует (миграция в ожидании), поэтому Operational Verification всех фаз выполняется одним проходом после пересоздания.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD или паттерна — через `technical-designer` с точным текстом.
- **Журнал.** Выгрузка и загрузка пишут в лог сотрудника, беседу, размер, счётчики и исход; текст записей, документов и байты файлов в лог не идут (DD §Constraints «Лог без содержимого», NFR-02).

- **Does not change**: проверка «своя живая беседа» (`ConversationsRepository.root`, `ownedLiveRoot`), общее чтение корней `roots` для списка агентов и счётчика ждущих решений, отправка, срабатывание расписания и трекера, уведомления, удаление беседы, форма записей истории (DD §Snapshot «Не меняется», §Part «Out of scope»).
- **Biggest risk**: подделанный файл загрузки становится историей, которую агент читает как свою (DD §Security Considerations «Подделанный файл»). Его встречает фаза 5: строгая схема файла, событие `forked` с причиной загрузки, разрешения беседы не переходят. Второй по весу — условие архива, попавшее в общее чтение корней: тогда архив остановил бы агентов и уведомления (AC-02.2–AC-02.4). Его закрывает фаза 1: условия места и архива стоят только в запросах списка.
- **Open questions**: одно, со значением по умолчанию; работа не стоит (Notes, «Открытые вопросы»).
- **Design items no phase covers**: integration и E2E доказательства, в том числе e2e с двумя сотрудниками на каждую новую операцию (NFR-01), — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Место и архив беседы, разделы и первая страница списка
**Purpose**: беседу закрепляют, кладут в раздел и убирают в архив; разделы сотрудника создаются, переименовываются, удаляются и переставляются; `GET /api/threads` отдаёт закреплённые и разделы целиком на первой странице, а страницы по датам их не несут. Каждое изменение места и архива шлёт `summary`.

#### Target Files
- `packages/db`: `src/schema/conversations.ts` (три колонки корня, проверки), новая `src/schema/conversation-sections.ts` и `src/schema/index.ts`, новый `src/repositories/conversation-sections.repository.ts` и `src/repositories/index.ts` (`REPOSITORIES`), `src/repositories/conversations.repository.ts` (`ROOT_COLUMNS`, запись места и архива, чтения списка), `src/migrations/*` (генератор), `test/migrations.e2e-spec.ts` (`APP_TABLES`, только список)
- `packages/contracts/src/conversations/threads.ts`: поля сводки, ответ списка, тела места и архива, раздел, код `SECTION_NOT_FOUND`
- `packages/agents`: `src/session/sessions.ts` (`RootSession`, `toRootSession`), `src/operations/view-operations.ts` (три чтения списка рядом с `roots`)
- `apps/api`: `src/chat/threads/conversations.service.ts` (`list`, место, архив, сводка новой беседы в `create`), `thread-summary.ts`, `threads.controller.ts` (`PUT …/place`, `PUT …/archived`), новые служба и контроллер разделов в `src/chat/`, `chat.module.ts`, `chat.errors.ts`
- `apps/web/src/test/fixtures.ts` (`threadSummary`, `threadList` — только сборка)

#### Patterns
- `docs/code-system/patterns/owner-ordered-list.md` — таблица разделов, её репозиторий, служба и контроллер (new, DD KD-2)
- `docs/code-system/patterns/repository-over-transaction.md` — колонки корня и чтения списка (extended)
- `docs/code-system/patterns/auth-boundary.md` — маршруты `/api/sections` своим контроллером (reused)

#### Contracts
- DD KD-1, KD-2, KD-3 (абзацы о странице по датам и первой странице), KD-4; C3 «api — место беседы, архив и разделы», «api — разделы», «api — список бесед и архив» (кроме архива); Flow 1 и абзац под ним — implements
- DD §Contract Definitions «Список и место беседы» (`GET /api/threads`, `PUT …/place`, `PUT …/archived`), «Разделы», «Сводка беседы» (`pinned`, `sectionId`, `archivedAt`), «Раздел списка», «Ошибки» (`SECTION_NOT_FOUND`), «Живые события» — reproduce exactly: пути, тела, имена полей, коды и статусы, порядок групп, правило названия раздела
- DD §Data Model `conversations`, `conversation_sections`; §State Transitions Invariants 1–4 — reproduce exactly: колонки, внешние ключи и их поведение при удалении, проверки таблицы, порядок чтения разделов
- DD §Constraints «Архив не останавливает работу», «Одинаковый ответ чужому», «Список за 300 мс на 200 бесед», «Схема и база»
- `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md` — ссылка беседы на раздел

#### Work Items
- [x] 1. У корня беседы есть время закрепления, раздел и время архивации; таблица держит одно место у корня и запрещает все три колонки у дочерних бесед; раздел — строка `conversation_sections` своего владельца, и его удаление обнуляет раздел у всех его бесед, в том числе архивных. Схемная миграция пересоздана генератором, новая таблица — в `APP_TABLES` — covers KD-1, KD-2, DD §Data Model, Invariant 1
- [x] 2. Разделы: создание встаёт последним в порядке сотрудника, переименование и удаление ищут раздел по id и владельцу, перестановка одной транзакцией переписывает номера всех разделов сотрудника по правилу DD KD-2. Чужой, несуществующий и не-uuid раздел — 404 `SECTION_NOT_FOUND`; название — по правилу DD «Разделы». Операции с разделами событий не шлют — covers KD-2, DC-3, AC-01.3, Invariant 3
- [x] 3. `PUT …/place` ставит беседу закреплённой (с текущим временем, без раздела), в свой раздел (без закрепления) или в группы по датам; `PUT …/archived` ставит и убирает время архивации, не трогая место. Обе записи идут через проверку «своя живая беседа» (404 `THREAD_NOT_FOUND` на чужую, удалённую, несуществующую), раздел ищется по id вместе с владельцем (404 `SECTION_NOT_FOUND`, место прежнее), и в той же транзакции уходит `summary` этой беседы. Время архивации пишется с точностью курсора, как `updated_at` (Notes, «Факты») — covers KD-1, KD-4, DC-2, AC-01.2, AC-02.1, Invariants 2, 4, NFR-01
- [x] 4. Сводка беседы везде, где она строится, несёт `pinned`, `sectionId` и `archivedAt`, включая сводку новой беседы без записи — covers DD §Contract Definitions «Сводка беседы»
- [x] 5. `GET /api/threads` без `cursor` отдаёт первую страницу по датам, все закреплённые вне архива от последней закреплённой и все разделы сотрудника в его порядке с беседами вне архива по `updatedAt`, пустой раздел — с пустым списком; с `cursor` — следующую страницу по датам, `pinned` и `sections` — `null`. Страница по датам идёт прежним индексом владельца и отбрасывает беседы с местом и архивные. Состояния бесед всех трёх групп читаются одним запросом. Общее чтение корней `roots` не меняется — covers KD-3, DC-1, DC-4, DC-8, AC-01.1, AC-05.1–AC-05.4 (данные)
- [x] 6. `pnpm --filter web typecheck` чист: фикстура сводки получает нейтральные значения новых полей, фикстура списка — пустые `pinned` и `sections` — covers правило «Конец фазы»

#### Proof Obligations
- DC-3 (правило перестановки): `unit`, одна таблица над чистой функцией нового порядка. Строки: перечислены все — присланный порядок; перечислена часть — остальные следом в прежнем порядке; чужой и неизвестный id — пропущены; повтор id в запросе — одна позиция; пустой список — порядок прежний. Красная, если неперечисленный раздел теряется, чужой id меняет порядок или прежний порядок остальных нарушен.
- DC-1, DC-2, DC-4, DC-8, AC-01.1–AC-01.3, AC-02.1, NFR-01 — `integration`/`e2e`, шаг тестов (Notes): правила живут в SQL, проверках таблицы и внешнем ключе.
- Invariant 4 (отправка, ответ агента, расписание, ответвление и удаление не меняют место и архив): держится конструкцией — других записей колонок нет; строка в «Входах для тестов».

#### Operational Verification
- В проходе конца части (Notes). (A) Создать два раздела, переставить (`PUT /api/sections/order` с одним id) — оставшийся встал вторым. (B) Закрепить беседу, затем положить её в раздел — `pinned: false`, `sectionId` раздела; закрепить снова — `sectionId: null` (AC-01.2). (C) `GET /api/threads` без курсора — `pinned`, `sections` с пустым разделом, в `threads` нет закреплённой и разложенной; с `nextCursor` — `pinned: null`, `sections: null`. (D) Удалить раздел с беседой — беседа в `threads`, `sectionId: null` (AC-01.3). (E) Открытый поток `GET /api/events` получает `change` `summary` на место и архив и ничего — на операции с разделами. (F) Второй сотрудник (`curl` с `Origin`) — 404 на `PUT …/place`, `PUT …/archived` и на раздел первого. (G) На `overture_os_test`: `BEGIN READ ONLY; SET LOCAL enable_seqscan = off; EXPLAIN` запроса страницы по датам — `conversations_owner_page_idx`.

#### Investigation Notes
- Порядок проверок `PUT …/place`: сначала раздел (не uuid, чужой, нет — 404 `SECTION_NOT_FOUND`, ничего не пишется), затем запись через `ownedLiveRoot` (404 `THREAD_NOT_FOUND`). Чужая беседа с несуществующим разделом отвечает `SECTION_NOT_FOUND`; про беседу это ничего не раскрывает.
- Репозиторий: `datePage` и `roots` идут через общий приватный `rootsPage` (тот же курсор и порядок индекса); `placedRoots` отдаёт закреплённые по `pinned_at desc`, затем разложенные по `updated_at desc` — служба только фильтрует. Колонки места и архива добавлены в `ROOT_COLUMNS`, `roots` условий не получил (KD-3).
- Добавлен индекс `conversations_section_idx` на `section_id` — для `set null` при удалении раздела. Проверка «у дочерней нет места и архива» вписана в `conversations_root_check`, «одно место» — `conversations_place_check`.
- Сигнал `summary` вынесен в приватный `ConversationsService.signalSummary` (уровень уведомлений, место, архив).
- Перестановка: `sectionOrder` (чистая, `apps/api/src/chat/sections/section-order.ts`) + `writeOrder` одним `UPDATE … FROM (VALUES …)` в транзакции службы. Тело `sectionIds` — строки до 255, не-uuid отбрасываются правилом до SQL.
- Пересоздание миграции: `drizzle-kit generate` требует существующий `meta/_journal.json` — перед генерацией положить пустой журнал (`entries: []`), затем `generate --name schema`, `generate --custom --name builtin_rows` и вернуть прежний текст `0001_builtin_rows.sql`.
- Files changed: `packages/contracts/src/conversations/threads.ts`; `packages/db/src/schema/{conversations,conversation-sections,index}.ts`, `packages/db/src/repositories/{conversations,conversation-sections}.repository.ts`, `packages/db/src/repositories/index.ts`, `packages/db/src/migrations/{0000_schema.sql,meta/0000_snapshot.json,meta/0001_snapshot.json,meta/_journal.json}`, `packages/db/test/migrations.e2e-spec.ts`; `packages/agents/src/session/sessions.ts`, `packages/agents/src/operations/view-operations.ts`; `apps/api/src/chat/{chat.errors,chat.module}.ts`, `apps/api/src/chat/threads/{conversations.service,thread-summary,threads.controller}.ts`, `apps/api/src/chat/sections/{section-order,section-order.spec,sections.service,sections.controller}.ts`; `apps/web/src/test/fixtures.ts`, `apps/web/src/features/chat/threads-api-client.test.ts`.

### Phase 2: Архив — свой маршрут и поиск только в архиве
**Purpose**: `GET /api/archive` листает архивные беседы по времени архивации; поиск ищет только в архиве по `archived=true` и в каждом совпадении отдаёт `archivedAt`.
**Depends on**: Phase 1 — колонка архива и поле `archivedAt` сводки

#### Target Files
- `packages/contracts/src/conversations/threads.ts`: ответ архива, `archived` в запросе поиска, `archivedAt` в совпадении
- `packages/db/src/repositories/conversations.repository.ts` (страница архива), `src/repositories/conversation-search.repository.ts` (условие на корень, время архивации в строке)
- `packages/agents/src/operations/view-operations.ts` (страница архива)
- `apps/api`: новый контроллер `GET /api/archive` в `src/chat/threads/`, `conversations.service.ts`, `thread-cursor.ts` (курсор по времени архивации), `src/chat/search/conversation-search.service.ts` (`toMatch`, фильтр в обоих проходах), `search.controller.ts`, `chat.module.ts`
- `apps/web/src/test/fixtures.ts` (`conversationMatch` — только сборка)

#### Patterns
- `docs/code-system/patterns/auth-boundary.md` — контроллер архива, как у поиска (reused)
- `docs/code-system/patterns/full-text-read.md` — одно условие на корень найденного места (extended)
- `docs/code-system/patterns/repository-over-transaction.md` — чтение страницы архива

#### Contracts
- DD KD-3 (абзац об архиве и поиске); C3 «api — список бесед и архив» (архив, поиск); Flow 2 и абзац под ним — implements
- DD §Contract Definitions `GET /api/archive`, `GET /api/search` — reproduce exactly: путь, параметры, форма ответа без `state`, размер страницы, порядок, ответ на испорченный курсор, имя поля `archivedAt`
- DD FR-02 DC-5, DC-6, DC-7

#### Work Items
- [x] 1. `GET /api/archive` своим контроллером отдаёт живые архивные корни сотрудника от новых по времени архивации, страницами `THREAD_PAGE_SIZE` с курсором по времени архивации и id; испорченный курсор — как у списка. Удалённая архивная беседа в архиве не стоит — covers KD-3, DC-5, AC-02.6, AC-07.1 (данные)
- [x] 2. Поиск принимает `archived=true` и тогда отдаёт совпадения только архивных бесед — одно условие на корень найденного места для совпадений в названии, в сообщении и в сохранённом результате, в строгом и в нестрогом проходе. Каждое совпадение любого поиска несёт `archivedAt` своей беседы — covers DC-7, AC-02.5, AC-07.2 (данные)
- [x] 3. Сообщение и ответ в архивной беседе двигают `updatedAt` и не трогают время архивации; она остаётся в архиве и вне страниц списка — covers DC-6, AC-02.2, AC-02.3

#### Proof Obligations
- DC-5, DC-7, AC-02.5, AC-02.6 — `integration`, шаг тестов (Notes): порядок, курсор и условие поиска живут в SQL.
- DC-6, AC-02.2, AC-02.3: держится конструкцией — `touchRoot` и запись ответа время архивации не пишут; строка в «Входах для тестов».

#### Operational Verification
- В проходе конца части. (A) Архивировать беседы А, затем Б — `GET /api/archive` отдаёт Б выше А, `state` нет. (B) Слово из архивной и из обычной беседы: `GET /api/search?q=…&archived=true` — только архивная, у совпадения `archivedAt` не `null`; без `archived` — обе. (C) Сообщение в архивную беседу — 202, `updatedAt` вырос, `archivedAt` прежний, беседа не в `GET /api/threads`. (D) Удалить архивную — её нет ни в архиве, ни в поиске.

#### Investigation Notes
- Курсор архива — тот же `{ u, i }`, что у списка, только `u` — время архивации: `RootPosition` теперь `{ at, rootId }`, приватный `rootsPage` принимает колонку порядка (`updated_at` по умолчанию, `archived_at` у `archivePage`); в службе общие `pageRequest`/`pageOf`, курсор пишет `encodeRowCursor` (`thread-cursor.ts`). Испорченный курсор архива — 400 `INVALID_CURSOR`, как у списка (DD пишет `VALIDATION_FAILED`; код взят «как у списка»).
- Страница архива идёт без индекса по `archived_at` (условие `archived_at is not null` поверх строк владельца) — для сотен бесед незаметно, как риск страницы по датам в DD.
- Поиск: условие «только архив» стоит в CTE `page` (до `limit`), а не в итоговой выборке — иначе страница недобиралась бы и курсор пропускал совпадения; одно `exists` по корню `found.root_id` для трёх видов мест. Флаг идёт в `ConversationSearchInput.archived`, поэтому нестрогий повтор наследует его. `archivedAt` совпадения — `to_char` времени архивации корня в итоговой выборке.
- Пункт 3 держится конструкцией: `archived_at` пишет только `setArchived`.
- Files changed: `packages/contracts/src/conversations/threads.ts`; `packages/db/src/repositories/{conversations,conversation-search}.repository.ts`; `packages/agents/src/operations/view-operations.ts`; `apps/api/src/chat/chat.module.ts`, `apps/api/src/chat/threads/{archive.controller,conversations.service,thread-cursor}.ts`, `apps/api/src/chat/search/{conversation-search.service,search.controller}.ts`; `apps/web/src/test/fixtures.ts`.

### Phase 3: Список сообщений для оглавления
**Purpose**: `GET /api/threads/:threadId/outline` отдаёт строку на каждое сообщение сотрудника и ответ главного агента одним лёгким запросом; скорость проверена на 1 000 сообщений.

#### Target Files
- `packages/contracts/src/conversations/`: ответ и строка оглавления
- `packages/db/src/repositories/messages.repository.ts` (чтение строк оглавления)
- `packages/agents/src/operations/view-operations.ts` (строки оглавления)
- `apps/api/src/chat/threads/threads.controller.ts`, `conversations.service.ts`

#### Patterns
- Чтение оглавления — new, без паттерна (DD §Building-block Inventory, последняя строка; KD-7)
- `docs/code-system/patterns/repository-over-transaction.md` — запрос репозитория

#### Contracts
- DD KD-7; Flow 5 и абзац под ним — implements
- DD §Contract Definitions `GET /api/threads/:threadId/outline`, «Строка оглавления» — reproduce exactly: поля, значения `author`, длина текста, правило имён вложений, порядок
- DD FR-14 DC-17, DC-18; §Constraints «Оглавление за 2 с на 1 000 сообщений»

#### Work Items
- [x] 1. Строки оглавления читаются одним запросом по диапазону первичного ключа `messages` корня: записи `task`, `user_message` и `model_answer` по возрастанию `seq`, из каждой — номер, время, начало текста и имена вложений; содержимое других видов запрос не читает. Ответ модели даёт строку, если у него есть текст или нет вызовов; ответ только с вызовами строки не даёт — covers KD-7, DC-17, DC-18, AC-14.1
- [x] 2. Маршрут проходит проверку «своя живая беседа» — архивная проходит её как любая (AC-14.2), чужая, удалённая и несуществующая — 404 `THREAD_NOT_FOUND`. Записи сабагентов в ответ не попадают — covers Flow 5, AC-14.2, NFR-01

#### Proof Obligations
- DC-17, DC-18, AC-14.1, AC-14.2 — `integration`, шаг тестов (Notes): отбор и обрезка живут в SQL.
- NFR-03 (серверная доля) — измерение в проходе конца части (Operational Verification), вне набора тестов.

#### Operational Verification
- В проходе конца части. (A) Беседа с вызовами инструментов и сабагентом — строки только сообщений сотрудника и ответов с текстом или без вызовов, по `seq`; сообщение с вложением — имена в `files`. (B) Скорость (NFR-03), только `overture_os_test`, после `select current_database()`: одна транзакция `BEGIN` → строки-заготовки (сотрудник, задача, корень, 1 000 записей `user_message` и `model_answer` с текстом, 2 000 записей `tool_result` с крупным содержимым) → `EXPLAIN (ANALYZE, BUFFERS)` запроса оглавления (SQL — из `.toSQL()` репозитория) → `ROLLBACK`. Записать в Investigation Notes план и время. Годно: скан по диапазону `messages_pkey` корня и время много ниже 2 с. Полное открытие вкладки мерит проверка части `web` в браузере.

#### Investigation Notes
- Запрос — `MessagesRepository.outline`: `conversation_id` корня, `kind in (task, user_message, model_answer)`, у ответа — текст не пуст или `toolCalls` пуст; текст — `left(content->>'text', OUTLINE_TEXT_MAX_CHARS)` (200 символов Postgres, не единиц UTF-16, поэтому в схеме строки нет `.max`), имена — `jsonb_path_query_array(content, '$.files[*].name')`, у ответа — `[]`. Выражения считаются только над отобранными строками, поэтому содержимое `tool_result` не разворачивается.
- `author` (`model_answer` → `agent`, иначе `employee`) и ISO-время ставит `ConversationsService.outline` после `owned()`; `ViewOperations.outline(rootId)` только читает и пишет в лог число строк. Константа и схемы — `OUTLINE_TEXT_MAX_CHARS`, `OutlineRowSchema`, `ThreadOutlineResponseSchema` в `contracts/.../threads.ts`.
- Запрос проверен на `overture_os_test` во временной таблице в откатанной транзакции (схемы `app` там пока нет): длинный текст обрезан до 200, ответ только с вызовами отброшен, ответ посреди хода и пустой ответ без вызовов — строки, `tool_result` и `child_report` не попали. План и время на 1 000 сообщений (OV B) — в проходе конца части, после пересоздания баз.
- Files changed: `packages/contracts/src/conversations/threads.ts`; `packages/db/src/repositories/messages.repository.ts`; `packages/agents/src/operations/view-operations.ts`; `apps/api/src/chat/threads/{conversations.service,threads.controller}.ts`.

### Phase 4: Выгрузка беседы в файл
**Purpose**: `GET /api/threads/:threadId/export` отдаёт файл выгрузки — хранимые записи корня, полные результаты его вызовов, документы и файлы дерева — или отказ 422, когда файл превысил бы предел.

#### Target Files
- `packages/agents`: схема файла выгрузки (новый файл рядом с `src/session/history-entries.ts`, на `HistoryContentSchemas`), `src/operations/view-operations.ts` (сборка файла)
- `packages/db/src/repositories/`: `messages.repository.ts` (все записи корня с временем), `tool-results.repository.ts` (результаты корня), `documents.repository.ts` (документы дерева с текстом), `files.repository.ts` (размеры и байты файлов дерева)
- `packages/contracts/src/conversations/threads.ts`: код `EXPORT_TOO_LARGE` и тело ошибки с `limitMb`
- `apps/api/src/chat/threads/threads.controller.ts` (ответ-вложение), `conversations.service.ts` (владелец, лог), `chat.errors.ts`
- новая чистая функция предела файла выгрузки и её unit-тест в `packages/agents`

#### Patterns
- `docs/code-system/patterns/binary-route.md` — ответ-вложение с `nosniff` (extended)
- `docs/code-system/patterns/logging.md` — поля лога выгрузки

#### Contracts
- DD KD-5; C3 «api — выгрузка беседы» и абзац под ним; Flow 3 и абзац под ним — implements
- DD §Contract Definitions `GET /api/threads/:threadId/export`, «Файл выгрузки», «Ошибки» (`EXPORT_TOO_LARGE`) — reproduce exactly: заголовки ответа, имена и порядок полей файла, отметка формата, отступ и кодировка, код, статус и поле ошибки
- DD FR-03 DC-9, DC-10; §Constraints «Лог без содержимого», «Пределы тела»; §Security Considerations «Sensitive Data Handling»

#### Work Items
- [x] 1. Схема файла выгрузки в пакете `agents` описывает файл по DD «Файл выгрузки»: записи — в форме хранения по схеме своего вида, полные результаты, документы, файлы с байтами в base64. Её строит выгрузка этой фазы и разбирает загрузка фазы 5 — covers KD-5, DD «Файл выгрузки»
- [x] 2. Выгрузка читает уже закоммиченные строки: все записи корня по `seq` с видом, `callId` и временем, полные результаты вызовов корня, документы и файлы всего дерева (те же, что вкладки «Документы» и «Файлы»). Записи сабагентов не читаются. Выгрузка не ждёт агента и не отказывает, пока он отвечает — covers KD-5, DC-9, AC-03.1, AC-03.2, AC-03.4
- [x] 3. До чтения байтов размер base64 файлов дерева сверяется с `MAX_FILE_MB_MAX`; готовый текст сверяется ещё раз. Больше — 422 `EXPORT_TOO_LARGE` с `limitMb`, байты не читаются, файла нет — covers KD-5, DC-10, AC-03.5
- [x] 4. Маршрут проходит проверку «своя живая беседа» (архивная — тоже), отдаёт JSON с отступами вложением без имени, с `nosniff`; лог несёт сотрудника, беседу, размер, число записей, документов, файлов и исход — covers DD §Contract Definitions, AC-03.3, NFR-01, NFR-02

#### Proof Obligations
- DC-10, AC-03.5 (предел): `unit`, таблица над чистой функцией. Строки: сумма размеров файлов, чей base64 ровно на пределе, — проходит; на байт больше — отказ до чтения байтов; текст ровно на пределе в байтах UTF-8 — проходит; на байт больше — отказ; многобайтный текст на границе. Красная, если base64 не учтён, граница смещена на единицу или текст меряется в символах.
- DC-9, AC-03.1, AC-03.2, AC-03.4, NFR-01 — `integration`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части. (A) Беседа с вложенной картинкой, отчётом глубокого агента и файлом, сохранённым агентом: `curl -OJ`… файл открывается текстовым редактором; в нём записи корня по порядку, текст отчёта, оба файла в base64, вызов сабагента и его ответ без шагов сабагента (AC-03.1–AC-03.3). (B) Выгрузка во время ответа агента — 200, агент продолжает. (C) Лог — без текста и байтов. (D) Предел: `file_settings.maxFileMb` поднять до 25 и вложить файлы суммой около 19 МБ — 422 `EXPORT_TOO_LARGE` с `limitMb: 25`; вернуть настройку.

#### Investigation Notes
- Схема — `ExportFileSchema` в `packages/agents/src/session/export-file.ts` (`EXPORT_FORMAT`, `filesExceedExportLimit`): запись — `z.strictObject` на каждый вид с `HistoryContentSchemas[kind]` (дискриминатор `kind`), `data` — `z.base64()` (25 МБ проверяются ~20 мс), `superRefine` — первая запись `task` с `seq` 1 и рост номеров. Тип `ExportFile` и экспорт схемы из пакета не заведены (knip): фаза 5 добавит их вместе с первым потребителем.
- Выгрузка прогоняет собранный объект через `ExportFileSchema.parse`: порядок полей файла — порядок схемы, а файл выгрузки заведомо разбирается загрузкой.
- Чтения: `MessagesRepository.stored` (записи с `callId`), `ToolResultsRepository.ofSession`, `DocumentsRepository.fullInTree` (текст — колонка `documents.text`; `document_versions` в коде нет), `FilesRepository.listInTree` (тот же набор, что вкладка «Файлы») и `bytesOf` одним запросом после проверки base64. Текст файла проверяется `exceedsFileLimit(text, MAX_FILE_MB_MAX)` — правило UTF-8-байтов уже доказано строками `file-rules.spec.ts`, поэтому таблица `export-file.spec.ts` несёт только строки base64 файлов.
- Пустое название корня (`''`) идёт в файл как `title: null`.
- Лог: `agents.exportFile` (байты, записи, документы, файлы или `limitMb`) и строка маршрута `GET /threads/:threadId/export` с теми же счётчиками; текст и байты в лог не идут.
- Files changed: `packages/contracts/src/conversations/threads.ts`; `packages/db/src/repositories/{messages,tool-results,documents,files}.repository.ts`; `packages/agents/src/session/{export-file,export-file.spec}.ts`, `packages/agents/src/operations/view-operations.ts`, `packages/agents/src/index.ts`; `apps/api/src/chat/chat.errors.ts`, `apps/api/src/chat/threads/{conversations.service,threads.controller}.ts`.

### Phase 5: Загрузка беседы из файла
**Purpose**: `POST /api/threads/import` строит из файла выгрузки новую беседу главного чата сотрудника по правилам ответвления: записи с прежними номерами и временем, новые строки файлов и документов, переписанные id, хвост ответвления; модель не вызывается.
**Depends on**: Phase 4 — схема файла выгрузки

#### Target Files
- `packages/contracts/src/conversations/threads.ts`: коды `IMPORT_INVALID`, `IMPORT_FILE_TOO_LARGE` и тело с `fileName` и `limitMb`; `forkedFrom.threadId` и `title` могут быть `null`
- `packages/db/src/repositories/`: `messages.repository.ts` (вставка записей с присланными `seq` и временем), `tool-results.repository.ts` (вставка), `documents.repository.ts` (вставка документов корня), `files.repository.ts` (вставка с присланным `createdAt` — `NewFileRow` его сегодня не берёт; список дерева берёт и файлы, добавленные беседой дерева), `conversations.repository.ts` (`create`: время первой записи)
- `packages/agents`: `src/operations/start-operations.ts` (операция загрузки рядом с `fork`), `src/operations/fork-history.ts` (общий хвост), `src/session/sessions.ts` (`SessionStart` — время первой записи; `toRootSession` — `forkedFrom` без источника), `src/files/conversation-files.ts` (запись байтов файла выгрузки с видом по байтам), новые чистые функции замены id и названия загруженной беседы с unit-тестом
- `apps/api/src/chat/threads/threads.controller.ts` (приём `multipart` до предела), `conversations.service.ts` (владелец, лог, `writing` документа корня), `chat.errors.ts`
- `apps/web`: только сборка — `src/features/chat/cards/event-line.tsx` (`ForkDivider`: `threadId: null` идёт веткой удалённого источника; вид загруженной беседы строит часть `web`), фикстуры

#### Patterns
- `docs/code-system/patterns/root-from-history.md` — корень из готовой истории, общий хвост с ответвлением (new, DD KD-6)
- `docs/code-system/patterns/agent-launch.md` — первая запись `task` со временем из файла (extended)
- `docs/code-system/patterns/binary-route.md` — приём `multipart` с пределом и одним полем (extended)

#### Contracts
- DD KD-6; C3 «api — загрузка беседы» и абзац под ним; Flow 4 и абзац под ним — implements
- DD §Contract Definitions `POST /api/threads/import`, «Сводка беседы» (`forkedFrom`), «Ошибки», «Живые события» (загрузка), «Модель видит» — reproduce exactly: части тела и пределы поля, коды, статусы и поля ошибок в порядке проверки, правило названия, смысл причины `forked`
- DD §Data Model `files`, `documents`, `messages`, `tool_results`; Invariant 5; §Security Considerations (весь раздел); §Constraints «Пределы тела», «Без русского на сервере»
- DD FR-04 DC-11–DC-16
- `docs/adr/ADR-0017-run-snapshots-from-library.md` — главный чат на текущей версии; `docs/adr/ADR-0023-live-task-objects-one-stepping-process.md` — корень и первая запись

#### Work Items
- [x] 1. Хвост ответвления — закрыть неоконченные вызовы прерванными результатами, дописать событие `forked` с причиной, поставить `forked_through_seq` на последнюю пришедшую запись, отметку «прочитано» — на событие — общий для ответвления и загрузки; поведение ответвления не меняется — covers KD-6, DC-13
- [x] 2. Первая запись `task` нового корня получает время из файла; записи 2…N и полные результаты вставляются с присланными `seq`, видом, `callId` и временем; документы пишутся строками нового корня (беседа запуска и последний писатель — корень); файлы — строками сотрудника сеанса с `createdAt` из файла (Notes, открытый вопрос 1), вид и тип решают байты, файлы, сохранённые агентом, отмечены новой беседой — covers KD-6, DC-11, DD §Data Model, AC-04.1, AC-04.3
- [x] 3. Каждый прежний id файла в записях и полных результатах заменяется id новой строки; id документа переписывается только в поле документа отчёта сабагента. Название — по правилу DD «`POST /api/threads/import`» из названия источника и присланной отметки — covers KD-6, DC-12, DC-16
- [x] 4. Список файлов дерева берёт и файлы, добавленные беседой дерева; документ корня отдаётся с `writing: false` — covers DD §Data Model `files`, `documents`
- [x] 5. Сводка беседы с `forked_through_seq` без источника отдаёт `forkedFrom` с `threadId: null`, `title: null` и `throughSeq`; у обычного ответвления сводка прежняя — covers KD-6, DC-14
- [x] 6. Операция загрузки в `StartOperations`: до транзакции — строгий разбор файла (400 `IMPORT_INVALID` по причинам DD), сверка каждого файла внутри с текущим `file_settings.maxFileMb` (413 `IMPORT_FILE_TOO_LARGE` с первым таким файлом), выбор версии и модели главного чата как у первого сообщения (409 `START_REFUSED`); в одной транзакции — корень, ждущий сообщения, файлы, документы, записи, результаты, хвост с причиной загрузки на английском. Модель не вызывается; беседа появляется целиком или не появляется; разрешения, ждущие решения, расписания и связи трекера не переходят; живое `state` шлёт создание корня — covers KD-6, DC-13, AC-04.1, AC-04.2, AC-04.4–AC-04.8, DD «Модель видит»
- [x] 7. Маршрут `POST /api/threads/import` принимает `multipart` с частью `file` и полем `titleSuffix`: тело больше `MAX_FILE_MB_MAX` — 413 `FILE_TOO_LARGE` с `limitMb` до разбора; нет части или поля, лишняя часть — 400 `VALIDATION_FAILED`; владелец — сотрудник сеанса; ответ — 201 со сводкой. Лог — сотрудник, новая беседа, размер, число записей, документов и файлов, исход — covers DC-15, AC-04.3, AC-04.9, NFR-02
- [x] 8. `pnpm --filter web typecheck` чист: разделитель ответвления ведёт `threadId: null` веткой удалённого источника — covers правило «Конец фазы»

#### Proof Obligations
- DC-12 (замена id): `unit`, таблица над чистой функцией. Строки: id файла во вложениях записи сотрудника, в аргументах и тексте вызова `read_file`, в результате `save_file`, в списке файлов сводки сжатия, в `value` и `text` полного результата; id документа в отчёте сабагента; число, равное id документа, в тексте — не меняется; id, которого нет в файле, — не меняется. Красная, если хоть одно место ссылки осталось со старым id или затронут посторонний текст.
- DC-16 (название): `unit`, таблица в том же файле. Строки: название и отметка через пробел; источник без названия — пустое; длина на пределе `THREAD_TITLE_MAX_LENGTH` после добавления — обрезана до предела. Красная, если пробел потерян, пустое название получает отметку или предел смещён.
- DC-11, DC-13, DC-14, DC-15, AC-04.1–AC-04.9 — `integration`/`e2e`, шаг тестов (Notes); причины `IMPORT_INVALID` — строки одной таблицы там же.

#### Operational Verification
- В проходе конца части. (A) Выгрузить беседу фазы 4 (A) и загрузить (`curl -F file=@… -F titleSuffix=(import)` с `Origin`) — 201; название с отметкой; беседа первая в `GET /api/threads`; записи до `forked` совпадают с файлом видом, `seq` и временем; вложение скачивается, отчёт открывает документ новой беседы; `forkedFrom.threadId: null`; `GET …/files` и `…/documents` — те же имена и тексты, файлы в том же порядке, документ с `writing: false`; в истории нет вызова модели (AC-04.1, AC-04.4 — механизм). (B) Тот же файл загружает второй сотрудник — беседа его, у первого ничего не изменилось (AC-04.3). (C) Отказы: не JSON, без `format`, `seq` не растут — 400 `IMPORT_INVALID`; файл внутри больше пониженного `maxFileMb` — 413 `IMPORT_FILE_TOO_LARGE` с именем; тело больше 25 МБ — 413 `FILE_TOO_LARGE`; ни в одном случае новой беседы нет. (D) Платно, только оркестратор: в загруженной беседе с отчётом «сделай короче» — агент сокращает отчёт (AC-04.4); исходная беседа с разрешением «в этой беседе» — в загруженной изменяющий вызов снова просит подтверждения (AC-04.5). Оценка до, цена после — в Investigation Notes.

#### Investigation Notes
- Хвост ответвления — `endInheritedHistory` в `fork-history.ts` (прерванные результаты, `forked` с причиной, `forkedFromId` — только у ответвления, `forkedThroughSeq`, `seenThroughSeq`, `lastInputTokens` — только у ответвления целиком); `copyHistory` зовёт его. Причина загрузки — `IMPORTED_REASON` там же.
- Операция — `StartOperations.importConversation`. Новые id файлов выбираются до транзакции (`randomUUID`), поэтому замена id файлов (`withNewFileIds`, замена строки uuid во всём JSON записей и полных результатов) идёт до создания корня, и первая запись `task` сразу несёт новые id. Документы получают id в транзакции, после них `withNewReportDocuments` переписывает только `child_report.content.document.id`. Чистые функции и разбор файла — `packages/agents/src/session/import-file.ts` (`parseImportFile`: JSON, `ExportFileSchema`, имена файлов по `FileNameSchema`).
- Вид и тип файла — `ConversationFiles.importFile` через `uploadedFileType`; `mediaType` из файла выгрузки идёт как объявленный тип загрузки (решает, только когда подписи нет).
- Время: первая запись — `SessionStart.firstEntryAt` → третий параметр `ConversationsRepository.create`; записи 2…N, документы (`createdAt`, `updatedAt`) и файлы (`createdAt`) — из файла (открытый вопрос 1 — по умолчанию). Полные результаты получают время вставки: в файле его нет.
- `document_versions` в коде нет (DD 1.3 говорит о версиях document-coediting): документ пишется строкой `documents` с текстом, беседа запуска и `updated_by` — корень. Признак `writing` — `conversationId !== rootId && !isFinished(status)` в `toDocumentSummary`.
- Список файлов дерева: `treeFileIds` получил третью ветвь `union` — файлы, у которых `added_by` — беседа дерева; ею же пользуется `inTree` (скачивание).
- Приём `multipart` вынесен из `files.controller.ts` в `apps/api/src/chat/receive-form.ts` (`receiveForm`, лимиты `maxFileMb` и число полей); имя файла загрузки проверяет контроллер загрузки, `titleSuffix` — маршрут загрузки по `ImportTitleSuffixSchema` (contracts, 1–40 после обрезки). `rootDescription` перенесён из службы api в `packages/agents/src/session/sessions.ts`.
- Схема базы не менялась: миграция и заполнение строк не нужны.
- Не запускались: integration/e2e/verify (шаг тестов), Operational Verification (проход конца части).
- Files changed: `packages/contracts/src/conversations/threads.ts`; `packages/db/src/repositories/{messages,documents,files,conversations}.repository.ts`; `packages/agents/src/session/{import-file,import-file.spec,export-file,sessions}.ts`, `packages/agents/src/operations/{start-operations,fork-history,agent-sessions}.ts`, `packages/agents/src/files/conversation-files.ts`, `packages/agents/src/index.ts`; `apps/api/src/chat/{chat.errors,files.controller,receive-form}.ts`, `apps/api/src/chat/threads/{conversations.service,threads.controller}.ts`; `apps/web/src/features/chat/cards/event-line.tsx`.
- Fix round (post-verification): `withNewFileIds` — один проход по тексту одним регулярным выражением uuid, каждое совпадение ищется в карте id (раньше — выражение из всех id, файл с ~50 000 id держал цикл событий ~17 с). `importedEntries` (`import-file.ts`) снимает с записей связи с источником: `schedule` → `null` и `plan` у `task` и `user_message`, `taskIds` у `tool_sent` (открытый делегированный вызов закрывается `endInheritedHistory` как любой другой — «unknown» с текстом потерянного ответа; ответвление не изменилось), части рассуждения (`reasoning`) у `model_answer` целиком — текст и вызовы остаются: без подписи источника провайдер может отклонить их на следующем ответе. `callId` убран из записи файла выгрузки: импорт выводит его из содержимого через `callIdOf` (`history-entries.ts`, им же пользуется `History.append`); `superRefine` отклоняет повтор записи одного вида у одного вызова (`SINGLE_CALL_RECORD_KINDS`) и повтор `callId` в `toolResults`; `RangeError` из `z.json()` на глубокой вложенности ловится в `parseImportFile` → `not_export_file`. `MessagesRepository.stored` больше не читает `call_id`, `StoredEntryRow` удалён. Записи вставляются пачками по 2000 (`IMPORT_INSERT_CHUNK`) в той же транзакции. Курсор списка и архива: проверка uuid перенесена в `ThreadCursorSchema` (`isUuid`), `decodeRowCursor` удалён, вызовы берут `decodeThreadCursor`; строка «i is not a uuid» в `thread-cursor.spec.ts`, id в таблицах спеки — uuid. Unit: `import-file.spec.ts` — таблица `parseImportFile` (повтор записи вызова, два полных результата, поле `callId`, глубокая вложенность) и `importedEntries`.
- Files changed (fix round): `packages/agents/src/session/{import-file.ts,import-file.spec.ts,export-file.ts,history-entries.ts,history.ts}`, `packages/agents/src/operations/start-operations.ts`, `packages/db/src/repositories/messages.repository.ts`, `apps/api/src/chat/threads/{thread-cursor.ts,thread-cursor.spec.ts,thread-summary.ts,conversations.service.ts}`, `apps/api/src/chat/agent-control.service.ts`.

## Notes

**Перед фазой 1 (оркестратор).** В целевых файлах лежат чужие незакоммиченные правки: `apps/api/src/chat/threads/conversations.service.ts`, `threads.controller.ts`, `files.controller.ts`, `title*.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/features/chat/**` и другие (`git status`). Коммит по списку путей унёс бы их с фазой. Фаза начинается, когда хозяин этих правок их закоммитил или подтвердил, что их можно взять. Если целевой файл фазы всё ещё несёт чужие правки, исполнитель останавливается и сообщает об этом.

**Пересоздание баз и проход конца части (оркестратор, после фазы 5).** В тихой точке, без идущих исполнителей и тяжёлых команд:
1. `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop и create, `pnpm --filter api build`, `pnpm --filter api db:migrate`.
2. Вернуть из дампа пользователей, провайдеров, модели и права; после restore только данных выставить каждую последовательность (`setval`) по максимуму колонки.
3. `overture_os_test` — drop, create и `db:migrate` с `DATABASE_URL` на неё, после проверки `select current_database()`.
4. Operational Verification фаз 1–5 по порядку. Второй сотрудник — `identity:super-admin` с другим логином (администратор обхода не получает: NFR-01). `curl` под сеансом шлёт `Origin: http://localhost:3000`, иначе `SessionGuard` отвечает 403. Платная часть — только фаза 5 (D): Haiku 5.5, около пяти коротких ходов, оценка < $0.10.

**Гейт после фазы 5.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы и int/e2e/verify локально не запускаются: их гоняет CI на PR. Проверка в браузере — после части `web`.

**Факты для исполнителя** (подробности — `.temp/side_reserch/history-organisation-server-facts.md`).
- **Корень.** Колонки корня — в `conversations`, проверка корня `conversations_root_check`, индекс страницы `conversations_owner_page_idx` с условием `parent_id IS NULL`; условие `isRoot` в репозитории повторяет его слово в слово — новые чтения страницы берут его же, иначе индекс не используется. `ROOT_COLUMNS` — ещё и `.returning()` у `renameRoot`: туда идут только свои колонки `conversations`.
- **Время.** `updated_at` пишется как `NOW_MS` (`date_trunc('milliseconds', now())`), курсор списка — в миллисекундах. Время архивации и закрепления пишется так же, иначе курсор архива пропускает строки.
- **Общее чтение корней.** `ViewOperations.roots` / `ConversationsRepository.roots` зовут ещё список агентов и счётчик ждущих решений (`apps/api/src/chat/agent-control.service.ts`). Условия места и архива туда не идут (DD KD-3).
- **Сводка.** `ThreadSummary` строится `toThreadSummary` из `RootSession` и вручную в `ConversationsService.create()`; ещё её несёт `ConversationView.thread`, поэтому `archivedAt` открытой беседы приходит вебу без отдельной правки.
- **Событие.** `signalConversation(this.signals, { ownerId, event })` вызывается внутри транзакции записи и доставляется после коммита; образец — `ConversationsService.setNotificationLevel`.
- **Маршруты.** `@Get(':threadId')` в `ThreadsController` ловит любой одиночный сегмент: архив — свой контроллер (DD KD-3). `POST /threads/import` не сталкивается с `@Post()` создания. Разделы — свой контроллер; `PUT order` и `PATCH`/`DELETE :sectionId` — разные методы.
- **Поиск.** Условие «только архив» ставится на корень найденного места (`root` в итоговой выборке) и действует для трёх видов совпадений; пустая первая строгая страница повторяется нестрогой — фильтр нужен в обоих проходах. Новое поле строки доходит до веба только через `toMatch`.
- **Запись истории с номерами.** `MessagesRepository.copy` (`INSERT … SELECT`) и `History.append` (номер `max+1`) не годятся для записей из файла: нужна вставка присланных строк как есть. Первую запись пишет `ConversationsRepository.create` из `Sessions.ensureSession` со временем базы по умолчанию. `SessionStart` собирает первую запись явным списком полей: загрузка передаёт каждое поле содержимого `task` файла, включая `mentions` из `composer-context`.
- **Операция загрузки.** Образец — `StartOperations.fork` и `copyHistory` в `fork-history.ts` (`FORKED_REASON` там же; причина загрузки — своя константа на английском). `readForkRefusal` загрузка и выгрузка не зовут. Версию главного чата выбирает приватный `startRun({ kind: 'builtin', builtinKey: CHAT_BUILTIN_KEY })` → `resolveStart`. `createAgent` читает состояние агента до `after`: всё, что `after` пишет в новую беседу, агент видит после `agent.absorb()` (образец ответвления).
- **`forkedFrom`.** `toRootSession` сегодня отдаёт `forkedFrom`, только когда заданы и `forked_from_id`, и `forked_through_seq`. Проверка `conversations_fork_check` уже допускает пустой источник при заданном `forked_through_seq`.
- **Файлы.** Строки `files` принадлежат сотруднику и связаны с беседой только ссылками записей (`treeFileIds`). `ConversationFiles.upload` решает вид по байтам (`uploadedFileType`); предел беседы — `ConversationFiles.maxFileMb()`, проверка — `exceedsFileLimit`, имя — `FileNameSchema`. Мегабайт — `MEGABYTE` из contracts.
- **Документы.** `id` — общий счётчик идентичности; `writing` в списке документов сегодня — `!isFinished(status)` беседы запуска (`conversations.service.ts`), а корень не заканчивается, поэтому для документа корня это правило даёт `true` — фаза 5, пункт 4.
- **Приём тела.** Образец `multipart` с пределом и 413 — `apps/api/src/chat/files.controller.ts` (`receiveFile`, multer в памяти); общий разборщик JSON на 2 МБ этот маршрут не касается. Пересылка Next пропускает до 30 МБ (`apps/web/next.config.ts`). Ответ-вложение — `attachment()` + `StreamableFile` в `threads.controller.ts`.
- **zod.** Строгий разбор — `z.strictObject`; в zod 4.6 `.omit` и переопределяющий `.extend` на схеме с `refine` бросают при загрузке.
- **Строки базы разработки** до пересоздания не нужны: API без новой миграции не стартует.

**Открытые вопросы** (решает `technical-designer`; работа идёт на значении по умолчанию):
1. DD «Файл выгрузки» несёт у документа `createdAt` и `updatedAt`, у файла — `createdAt`, но не говорит, сохраняет ли загрузка эти времена. По умолчанию — сохраняет, как времена записей (AC-04.1: «те же документы и файлы»; вкладка «Файлы» упорядочена по `createdAt`); фаза 5, пункт 2.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; сценарная модель — без платных вызовов; правила, доказанные unit-таблицами, не повторяются):
- NFR-01: e2e с двумя сотрудниками (второй — администратор) на каждую новую операцию — место, архив, разделы (три маршрута и порядок), архив-список, оглавление, выгрузка; ответ — как на несуществующую беседу или раздел, у владельца ничего не изменилось. Загрузка — AC-04.3.
- DC-1, DC-4, AC-01.1, AC-05.1–AC-05.4: состав первой страницы и страницы по курсору, порядок закреплённых, разделов и бесед в разделе, пустой раздел.
- DC-2, AC-01.2, AC-01.3: чужой и несуществующий раздел, переход между закреплением и разделом, удаление раздела с обычной и архивной беседой.
- DC-8, AC-02.4: архивная беседа — в `GET /api/agents` и в счётчике ждущих решений.
- Invariant 4, DC-6, AC-02.2, AC-02.3: ответ агента, сообщение расписания и ответвление не меняют место и архив; ответвление закреплённой беседы — в группах по датам.
- DC-5, DC-7, AC-02.5, AC-02.6: порядок и курсор архива, поиск с `archived=true` в трёх видах совпадений и в нестрогом проходе, удалённая архивная беседа.
- DC-17, DC-18, AC-14.1, AC-14.2: виды и отбор строк, текст и имена вложений, архивная беседа.
- DC-9, AC-03.1, AC-03.2, AC-03.4: состав файла, записи сабагента не попали, выгрузка во время хода.
- DC-11, DC-13–DC-15, AC-04.1–AC-04.9: записи до `forked` совпадают с файлом, прерванные вызовы, `forkedFrom` без источника, причины `IMPORT_INVALID` таблицей, предел файла внутри и тела, `START_REFUSED` без записей, разрешения, ждущие решения, расписания и связи трекера не перешли, отказ ничего не пишет.
