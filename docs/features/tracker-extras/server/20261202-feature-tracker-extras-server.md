---
feature: tracker-extras
part: server
design: design-server.md
temporary: true
---

# Work Plan: Трекер: приоритет, срок, метки, подзадачи — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в три фазы, вертикальными срезами. Каждая фаза даёт поведение, видимое через API. Фаза 1 — четыре новые колонки задачи, их контракт, правка новых полей и создание подзадачи с правилом одного уровня. После неё экран задачи отдаёт поля и родителя. Фаза 2 — список с фильтром по метке, порядком и `status=all`, родитель и счёт подзадач в строке, подзадачи на экране задачи и удаление задачи вместе с подзадачами. Фаза 3 — новые поля в общем тексте задачи, на котором стоят стартовое сообщение и снимок упоминания, и журнал. Порядок задают зависимости: фаза 2 читает колонки фазы 1, фаза 3 — родителя фазы 1 и чтение подзадач фазы 2. Подход — vertical slice: у трёх срезов разные маршруты и одна таблица, общего фундамента, который стоило бы строить отдельно, нет.

Ветка — `feat/agent-essentials`, поверх собранных turn-context, conversation-files, composer-context, attention-push, history-organisation и document-coediting. Фаза 3 меняет функцию текста задачи, которую composer-context перенесла в `apps/api/src/chat/` (её фаза 1), и снимок задачи в `MentionsService` (её фаза 2).

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал устаревшее.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку: тестовые данные получают нейтральные значения новых полей. Интерфейс строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Схема.** Схемная миграция `0000_schema.sql` пересоздаётся генератором (`pnpm db:generate`, `packages/db/CLAUDE.md`), руками не правится. Базы пересоздаёт оркестратор один раз, в конце части (Notes). Поэтому Operational Verification всех трёх фаз выполняется одним проходом после этого.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD или паттерна — через `technical-designer` с точным текстом.
- **Платных вызовов нет.** Поручение и отправка с упоминанием будят модель, поэтому проверка части их не вызывает. Текст задачи доказывает unit-таблица фазы 3, а путь поручения — существующий int e2e трекера в CI на сценарной модели.
- **Журнал.** Названия, описания и текст меток в лог не идут (DD §Security Considerations, «Sensitive Data Handling»).

- **Does not change**: статусы и кто их ставит (статус родительской задачи не выводится из подзадач — AC-04.5), `tracker_report` и его правила, передача комментария агенту, вид беседы, события `/api/events`, лента задачи; экраны — часть `web` (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: продуктовый риск DD — метки одной темы расходятся (DD §Risks). Регистр и пробелы снимает одна схема меток фазы 1, её доказывает unit-таблица. Технический риск плана — счёт «готово n из m» и название родителя по отфильтрованным строкам. Его закрывает фаза 2: счёт берётся подзапросом по всем подзадачам, а название — соединением с родительской строкой, без фильтра списка (DD KD-3).
- **Open questions**: нет.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). NFR-01 числом не проверяется (DD §Acceptance Criteria, NFR-01 – NFR-03). Остальное покрыто.

## Implementation Phases

### Phase 1: Поля задачи и создание подзадачи
**Purpose**: у задачи есть приоритет, срок, метки и родитель. Правка принимает новые поля, создание — `parentId` с правилом одного уровня, а вид задачи отдаёт поля и родителя.

#### Target Files
- `packages/db/src/schema/tracker-tasks.ts` — четыре колонки, CHECK приоритета, индекс родителя
- `packages/db/src/migrations/0000_schema.sql` — только генератором
- `packages/db/test/migrations.e2e-spec.ts` — CHECK приоритета в карте CHECK (только ожидание; файл гоняет CI)
- `packages/db/src/repositories/tracker-tasks.repository.ts` — типы вставки и правки
- `packages/contracts/src/conversations/tracker.ts` и новый unit-файл схемы меток рядом с ним
- `apps/api/src/tracker/tracker.service.ts`, `tracker.controller.ts`
- `apps/web/src/test/int/task-tracker-web.int.test.tsx` — разбор вида получает новые поля (только данные)

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — колонки и типы строк репозитория трекера (extended)
- `docs/code-system/patterns/auth-boundary.md` — родитель читается с условием владельца сеанса (extended)
- Приведение меток — new, без паттерна: DD §Building-block Inventory, последняя строка; KD-7

#### Contracts
- DD KD-1, KD-2, KD-6, KD-7; Flow 1 и абзац под ним — implements
- DD §Contract Definitions: `POST /api/tracker/tasks`, `PATCH /api/tracker/tasks/:id`, `TrackerTaskPriority`, `TrackerTaskCreateBody`, `TrackerTaskPatchBody`, «Метка», `TrackerTaskView` (поля `priority`, `dueDate`, `labels`, `parent`), «Error handling» — reproduce exactly: значения приоритета и их порядок, пределы `TRACKER_LABEL_MAX_LENGTH` и `TRACKER_LABELS_MAX`, правило приведения меток, коды и HTTP-статусы отказов
- DD §Data Model — reproduce exactly: имя CHECK, умолчания колонок, каскад и индекс ссылки на родителя
- `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md` — ссылка на родителя — внешний ключ с правилом удаления; `docs/adr/ADR-0022-one-database-and-nestjs-modules.md` — запросы только в `packages/db`

#### Work Items
- [x] 1. У задачи четыре новые колонки по DD §Data Model: приоритет с умолчанием `none` и CHECK по набору, срок — календарный день, метки — массив текста с пустым умолчанием, родитель — ключ на задачу с каскадом и индексом. Схемная миграция пересоздана генератором, тест миграций знает новый CHECK — covers KD-1, §Data Model
- [x] 2. Репозиторий пишет родителя при вставке, а приоритет, срок и метки — при правке. Правка нового поля поднимает `updatedAt`, как правка названия — covers KD-1, §Building-block Inventory (строка репозитория)
- [x] 3. Контракт несёт набор приоритетов, пределы меток и одну схему меток: она обрезает пробелы по краям, переводит в нижний регистр, снимает повторы с первым вхождением на своём месте и отказывает пустой и длинной метке и списку длиннее предела после снятия повторов. Тело правки получает `priority`, `dueDate` (день `YYYY-MM-DD` или `null`) и `labels`, а проверка «правка не пустая» перечисляет все шесть полей. Тело создания получает `parentId`, коды отказов — `TRACKER_NESTED_SUBTASK` — covers KD-7, DC-1, DC-2, DC-3, AC-02.2
- [x] 4. Создание с `parentId` читает родительскую задачу с условием владельца. Нет её, она чужая или id не uuid — 404 `TRACKER_TASK_NOT_FOUND`; она сама подзадача — 409 `TRACKER_NESTED_SUBTASK`; в обоих случаях ничего не создано. Задача и подзадача создаются в `todo`, с приоритетом `none`, без срока и меток; родительская задача не меняется и не поднимает `updatedAt` — covers KD-2, Flow 1, AC-01.1, AC-04.1 (создание), AC-04.2, AC-04.9
- [x] 5. Правка пишет приоритет, срок (`null` снимает его) и метки (список заменяется целиком). Правка новых полей не пишет событий ленты и не шлёт `summary`; `summary` по-прежнему шлёт только смена названия — covers KD-6, AC-01.2 (запись), AC-01.3, AC-02.1
- [x] 6. Вид задачи несёт `priority`, `dueDate`, `labels` в порядке добавления и `parent` — id и название родительской задачи или `null` — covers §Contract Definitions `TrackerTaskView`, AC-07.3 (данные)

#### Proof Obligations
- AC-02.2, DC-3 (приведение и пределы меток): `unit`, таблица над схемой меток в `packages/contracts`. Строки: « Прод » при «прод» — одна метка «прод»; «b», «a», «B» — «b», «a»; метка из пробелов — отказ; 50 знаков — принята, 51 — отказ; 21 различная метка — отказ; 21 метка, из них 20 различных, — принята. Красная, если регистр или пробелы дают вторую метку, порядок первых вхождений меняется или предел числа считается до снятия повторов.
- DC-1, DC-2, AC-01.1, AC-01.3, AC-04.1, AC-04.2, AC-04.9 — `integration`/`e2e`, шаг тестов (Notes).

#### Operational Verification
Выполняется в проходе конца части (Notes, «Проверка части»), пункт 1:
- `\d tracker_tasks` на базе разработки — четыре колонки, CHECK `tracker_tasks_priority_check`, ключ родителя с `ON DELETE CASCADE`, индекс родителя.
- Создание без полей — вид с `priority: "none"`, `dueDate: null`, `labels: []`, `parent: null` (AC-01.1). Правка `labels: [" Прод ", "прод", "отчёт"]` — `["прод", "отчёт"]` (AC-02.2). Правка `priority: "high", dueDate: "2026-12-10"` — оба значения в виде, затем `dueDate: null` — срок снят (AC-01.3). `dueDate: "2026-13-01"` и пустое тело — 400 `VALIDATION_FAILED`.
- Подзадача с `parentId` — 201 и `parent` с названием, у родителя `updatedAt` прежний; подзадача внутри неё — 409 `TRACKER_NESTED_SUBTASK`; `parentId: "x"` и случайный uuid — 404 `TRACKER_TASK_NOT_FOUND`.

#### Investigation Notes
- `parentId` в теле создания — `z.string().optional()` без проверки uuid: не-uuid отвечает 404 через `owned()`, как требует DD (AC-04.9); проверка uuid стоит в службе до запроса.
- Родитель в виде читается `findOwned(parentId, ownerId)` в `parentOf` службы (по строке на вид); фаза 2 может заменить это своим чтением подзадач и родителя одним запросом.
- `TrackerLabelSchema` (одна метка) и `TrackerLabelsSchema` (список) экспортированы из контракта; фаза 2 разбирает `label` фильтра `TrackerLabelSchema`. `ConversationTrackerTaskSchema` перенесён выше `TrackerTaskViewSchema` и служит формой `parent`.
- Строка unit-таблицы « Прод »/«прод» записана латиницей (« Prod »/«prod»): корневой `CLAUDE.md` запрещает кириллицу в тестах. Перевод кириллицы в нижний регистр — `toLowerCase` JS, библиотечное поведение.
- Умолчание приоритета — `TrackerTaskPrioritySchema.enum.none`. Миграции пересозданы по процедуре оркестратора; `0001_builtin_rows.sql` восстановлен байт в байт (`cmp`), `drizzle-kit check` чистый. Журнал правки ещё старый (фаза 3).
- Files changed: `packages/contracts/src/conversations/tracker.ts`, `packages/contracts/src/conversations/tracker.spec.ts`, `packages/db/src/schema/tracker-tasks.ts`, `packages/db/src/migrations/0000_schema.sql`, `packages/db/src/migrations/meta/0000_snapshot.json`, `packages/db/src/migrations/meta/0001_snapshot.json`, `packages/db/src/migrations/meta/_journal.json`, `packages/db/test/migrations.e2e-spec.ts`, `packages/db/src/repositories/tracker-tasks.repository.ts`, `apps/api/src/tracker/tracker.service.ts`, `apps/web/src/test/int/task-tracker-web.int.test.tsx`

### Phase 2: Список, подзадачи на экране задачи, удаление с подзадачами
**Purpose**: список фильтрует по метке, сортирует по сроку и приоритету и отдаёт все статусы для доски. Строка несёт родителя и счёт подзадач, экран задачи — её подзадачи, удаление уносит подзадачи и сообщает их беседам.
**Depends on**: Phase 1 — колонки, схема меток и родитель

#### Target Files
- `packages/contracts/src/conversations/tracker.ts` — параметры списка, строка списка, вид задачи
- `packages/db/src/repositories/tracker-tasks.repository.ts` — чтение списка одним запросом, подзадачи задачи, id бесед для списка задач
- `apps/api/src/tracker/tracker.service.ts` (`list`, вид задачи, `delete`), `tracker.controller.ts` (параметры списка)
- `apps/web/src/features/tracker/tracker-api.ts`, `apps/web/src/test/int/task-tracker-web.int.test.tsx` — только сборка и данные

#### Patterns
- `docs/code-system/patterns/repository-over-transaction.md` — чтения списка и подзадач в репозитории трекера, группировка — в службе (extended)
- `docs/code-system/patterns/auth-boundary.md` — фильтр, счёт и родитель читаются среди задач владельца (reused)

#### Contracts
- DD KD-3, KD-4, KD-7 (метка фильтра); Flow 2 и абзац под ним; C3 «api — список и экран задачи» — implements
- DD §Contract Definitions: `GET /api/tracker/tasks?status=&label=&sort=`, `DELETE /api/tracker/tasks/:id`, `TrackerTaskListQuery`, `TrackerTaskSummary`, `TrackerTaskView` (`subtaskCounts`, `subtasks`) — reproduce exactly: значения параметров и умолчание, порядок приоритетов, место задач без срока, правило равенства, что считают `done` и `total`, порядок подзадач экрана
- DD §Part «Constraints», «Производительность» и «Изоляция»; §Data Model, правила 2 и 3

#### Work Items
- [x] 1. Список принимает `status` (один статус, `all` или без него — открытые), `label` и `sort` (`updated`, `due_date`, `priority`). Метку фильтра приводит та же схема, что метки правки. Фильтры и порядок стоят в одном запросе среди задач владельца; при равном сроке или приоритете первыми идут недавно изменённые. Неизвестное значение параметра или негодная метка — 400 `VALIDATION_FAILED`; без новых параметров ответ прежний — covers KD-3, KD-7, DC-4, AC-02.3, AC-02.4, AC-03.1, AC-03.2, AC-03.3
- [x] 2. Строка списка несёт `priority`, `dueDate`, `labels`, `parent` и `subtaskCounts`. Название родителя есть, даже когда фильтр скрыл родительскую задачу. Счёт берётся по всем подзадачам задачи без фильтра списка; у подзадачи и у задачи без подзадач оба числа 0. Состояние бесед строк сводится одним чтением фактов, как сейчас — covers KD-3, DC-5, AC-01.2, AC-04.4, AC-07.4 (данные), NFR-01
- [x] 3. Вид задачи несёт `subtaskCounts` и `subtasks` — подзадачи всех статусов в порядке создания, видом строки списка, с состоянием их живых бесед. Беседы задачи и её подзадач сводятся одним чтением фактов; у подзадачи список пуст — covers DC-6, AC-04.4, AC-07.2 (данные), UXRD TX-10 (длина списка)
- [x] 4. Удаление задачи в транзакции службы до команды читает id бесед задачи и всех её подзадач, затем удаляет задачу одной командой, и подзадачи уходят каскадом. Каждая из этих бесед получает `change` `summary` после коммита и остаётся в списке бесед. Удаление подзадачи уносит одну строку и не трогает родителя. Смена названия шлёт `summary` беседам своей задачи, как сейчас — covers KD-4, Flow 2, DC-7, AC-04.7, AC-04.8

#### Proof Obligations
- DC-4, DC-5, DC-6, DC-7, AC-02.3, AC-02.4, AC-03.1 – AC-03.3, AC-04.4, AC-04.7, AC-04.8 — `integration`/`e2e`, шаг тестов (Notes). Unit-теста нет: правило порядка и счёта живёт в запросе к базе, а не в чистой функции, и ловит его только тест на настоящей базе.

#### Operational Verification
Выполняется в проходе конца части, пункт 2:
- Задача с пятью подзадачами: две `done`, одна `cancelled`, две `in_progress`. Список по умолчанию — у задачи `subtaskCounts` `{ done: 2, total: 4 }`, хотя `done` и `cancelled` в нём не стоят (DC-5); строки подзадач несут название родителя. Вид задачи — пять подзадач в порядке создания (DC-6).
- `label=Прод` находит задачи с меткой «прод» (AC-02.3); вместе с `status=todo` действуют оба условия. `status=all` — все шесть статусов (DC-4). `sort=due_date` — ближайший срок сверху, без срока в конце; `sort=priority` — `urgent`…`none`; равные — по `updatedAt` (AC-03.1 – AC-03.3). `sort=x` и `label=` из пробелов — 400.
- Удаление родителя — 204; `select count(*) from tracker_tasks where parent_id = '<id>'` — 0 (AC-04.8). Удаление подзадачи — родитель на месте, его счёт уменьшился.

#### Investigation Notes
- Репозиторий: `listOwned(TrackerTaskListFilter)`, `findOwnedListed`, `subtasks(parentId, ownerId)` строятся одним частным `listRows`: соединение с родительской строкой (`alias parent_task`) и `left join` сгруппированного подзапроса подзадач владельца (`count(*) filter`, `::int`). Отдают `TrackerTaskListRow` (`task`, `parentTitle`, `subtasksDone`, `subtasksTotal`). Порядок приоритета — `array_position` по `TrackerTaskPrioritySchema.options`, `desc`; срок — `asc nulls last`; хвост всегда `updated_at desc, id desc`. Метка — `arrayContains`.
- `conversationIds(taskIds[])` вместо одной задачи; смена названия зовёт его с `[id]`. Удаление читает `subtasks` до команды — фаза 3 может взять число подзадач для журнала оттуда.
- `toView` перечитывает задачу `findOwnedListed` (заменил `parentOf` фазы 1); удалённая между записью и видом — 404. Состояние бесед задачи и подзадач — одно `links` и одно `statesOf`; беседы, `forwardTo` и лента — только самой задачи.
- `TrackerTaskListQuery.sort` — `.default('updated')`; `status` — статус или литерал `all`. Журнал списка пишет `status`, `sort` и `byLabel` (булево), без текста метки.
- SQL проверен скриптом на `overture_os_test` в откатанной транзакции (временная таблица): счёт 2 из 4 при фильтре, название родителя у подзадач, `status=all`, `due_date` с пустым сроком в конце, `priority`, метка, метка + статус, подзадачи по созданию, чужой владелец — пусто, каскад удаления.
- Files changed: `packages/contracts/src/conversations/tracker.ts`, `packages/db/src/repositories/tracker-tasks.repository.ts`, `apps/api/src/tracker/tracker.service.ts`, `apps/api/src/tracker/tracker.controller.ts`, `apps/web/src/test/int/task-tracker-web.int.test.tsx`

### Phase 3: Новые поля в тексте задачи и журнал
**Purpose**: стартовое сообщение поручения и снимок задачи в упоминании называют приоритет, срок, метки и родительскую задачу или подзадачи. Журнал маршрутов пишет новые поля без их текста.
**Depends on**: Phase 1 — родитель; Phase 2 — чтение подзадач задачи

#### Target Files
- чистая функция текста задачи в `apps/api/src/chat/` (её перенесла composer-context, фаза 1), её наборы `en` и `ru` и новый unit-файл рядом
- `apps/api/src/tracker/tracker.service.ts` (`delegate`) и сборка стартового сообщения трекера поверх текста задачи
- `MentionsService` в `apps/api/src/chat/` (composer-context, фаза 2) — снимок задачи
- `apps/api/src/tracker/tracker.controller.ts` (и служба, если число удалённых подзадач отдаёт она) — журнал
- `apps/api/test/task-tracker-server.int.e2e-spec.ts` — локальный помощник ожидаемого стартового сообщения; любой другой int-файл, который копирует текст задачи или снимок задачи (поиск по строке заголовка текста задачи), — только ожидания

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — текст задачи остаётся чистой функцией с новыми полями входа (extended)
- `docs/code-system/patterns/platform-send.md` — путь отправки поручения не меняется (reused)
- `docs/code-system/patterns/logging.md` — поля журнала маршрутов трекера (reused)

#### Contracts
- DD KD-5; Flow 3 и абзац под ним; C3 «api — поручение» и «api — снимок упоминания» — implements
- DD §Contract Definitions «Стартовое сообщение» — reproduce exactly: какие строки появляются и когда опускаются, формат срока, порядок меток и подзадач, значения приоритета и статуса — значения контракта на обоих языках, снимок упоминания без строки работы и правил отчёта
- DD §Security Considerations, «Sensitive Data Handling» — reproduce exactly: что журнал пишет для правки, создания, итога маршрута и удаления
- `docs/features/composer-context/design-server.md` KD-2 — направление «трекер → чат»: `ChatModule` не импортирует модуль трекера, `MentionsService` читает задачу репозиторием

#### Work Items
- [x] 1. Текст задачи получает строку приоритета, когда он не `none`, строку срока, когда он стоит, и строку меток, когда они есть. У подзадачи в тексте название родительской задачи и её описание, когда оно не пустое, у задачи с подзадачами — каждая подзадача в порядке создания с названием и статусом. Оба набора `en` и `ru` — covers KD-5, AC-05.1, AC-05.2, AC-05.3
- [x] 2. Поручение задачи или подзадачи в своей транзакции читает её родителя или её подзадачи и строит стартовое сообщение на этом тексте. Связь и статус «в работе» пишутся только поручаемой задаче, остальной путь не меняется. Смена поля после поручения в беседу не пишет — covers Flow 3, AC-04.3 (поручение), AC-04.6, AC-05.4
- [x] 3. Снимок задачи в упоминании читает родителя и подзадачи теми же чтениями репозитория и даёт те же строки без строки работы и правил отчёта. Чужая задача даёт упоминание без снимка, как раньше — covers KD-5, DC-8, composer-context AC-01.4
- [x] 4. Журнал пишет: правка — имена изменённых полей, длины названия и описания и число меток, без текста меток; создание — id родительской задачи; итог маршрута задачи — id задачи и её родительской задачи; удаление — число удалённых подзадач — covers NFR-03, DD §Security Considerations
- [x] 5. Ожидаемый текст стартового сообщения в существующем int e2e трекера несёт новые строки для задачи, у которой они есть — covers DD §Part «Constraints», «Общий текст задачи»

#### Proof Obligations
- AC-05.1, AC-05.2, AC-05.3: `unit`, таблица над функцией текста задачи. Строки: приоритет `none`, без срока и меток — ни одной из трёх строк; `urgent`, `2026-12-10` и метки «прод», «отчёт» — три строки, значение приоритета `urgent`, метки через запятую в этом порядке; подзадача, у родителя описание — название и описание родителя; у родителя пустое описание — только название, без пустой строки; задача с тремя подзадачами — три строки в порядке входа со значениями статусов; та же задача в `ru` — значения приоритета и статуса прежние, значения контракта. Красная, если `none` или пустой список дают строку, подзадача пропала или переставлена или пустое описание родителя даёт строку.
- AC-05.4, AC-04.6, DC-8 — `integration`, шаг тестов (Notes). Путь поручения с новым текстом — существующий `apps/api/test/task-tracker-server.int.e2e-spec.ts` (CI).
- NFR-03 — Operational Verification ниже.

#### Operational Verification
Выполняется в проходе конца части, пункт 3, без поручений и упоминаний:
- Лог API после правки `{ priority, labels }` — имена `priority` и `labels` и число меток, текста меток нет; после создания подзадачи — id родителя в записи создания и в итоге маршрута; после удаления задачи с двумя подзадачами — число 2. Ни одна запись трекера не несёт название, описание или текст метки.

#### Investigation Notes
- Вход `taskText` получил `priority`, `dueDate`, `labels`, `parent` (`{ title, description } | null`) и `subtasks` (`{ title, status }[]`). Порядок строк: название, описание, статус, приоритет, срок, метки, «Parent task» и «Parent task description», «Subtasks» (`- название: статус`), комментарии. По `pure-decision` чтения делает вызывающий: `delegate` и `MentionsService.task` читают родителя `findOwned(parentId, ownerId)` и подзадачи `subtasks(id, ownerId)`.
- Журнал: правка — `changed` (ключи тела), длины, `labelCount`, `newStatus`; создание — `parentId`; итог маршрута задачи (`taskOutcome`) — `parentId`; удаление — `subtasks`: `TrackerService.delete` теперь возвращает число удалённых подзадач, маршрут по-прежнему 204.
- Пункт 5: ни одна поручаемая задача в `task-tracker-server.int.e2e-spec.ts` не несёт новых полей (приоритет `none`, без срока, меток, родителя и подзадач), поэтому литерал помощника `startMessage` верен без правки; задача с новыми полями — шаг тестов (Notes, AC-05.4/DC-8).
- Тестовые метки в unit-таблице английские (`prod`, `report`) по правилу языка тестов корневого `CLAUDE.md`.
- Files changed: `apps/api/src/chat/task-text.ts`, `apps/api/src/chat/task-text.spec.ts`, `apps/api/src/chat/mentions/mentions.service.ts`, `apps/api/src/chat/mentions/mentions.service.spec.ts`, `apps/api/src/tracker/tracker.service.ts`, `apps/api/src/tracker/tracker.controller.ts`
- Fix round (post-verification): `TrackerLabelSchema` отказывает управляющим символам (общее правило `ONE_LINE` из `contracts/agents/library.ts`, теперь экспортировано) — метка больше не подделывает строку в тексте задачи; строка в `tracker.spec.ts`. `parentId` тела создания ограничен 36 символами — его пишет журнал до проверки. Чистые преобразования `feedOf`, `toSummary`, `toConversation`, `isLive` (с `parentOf`, `taskState`, `toFeedItem`) перенесены в `apps/api/src/tracker/tracker-view.ts` без изменений. Проверено: `loggedRoute` пишет ошибку полем `error`, а логгер раскрывает каждое такое поле через `withoutQueryParams` (`expandErrorField` в `emit`), так что параметры запроса Drizzle в журнал маршрутов не попадают — правка не нужна.
- Files changed (fix round): `packages/contracts/src/conversations/tracker.ts`, `packages/contracts/src/conversations/tracker.spec.ts`, `packages/contracts/src/agents/library.ts`, `apps/api/src/tracker/tracker.service.ts`, `apps/api/src/tracker/tracker-view.ts` (новый).

## Notes

**Перед каждой фазой (оркестратор).** `git status --short` по Target Files фазы. Сегодня трекер, его схема, репозиторий и контракт чистые, а `apps/api/src/chat/threads/conversations.service.ts`, `apps/web/src/test/fixtures.ts` и `packages/db/src/repositories/files.repository.ts` несут чужие правки. Коммит по списку путей не должен унести чужое: если целевой файл фазы ещё несёт чужие правки, исполнитель останавливается и сообщает об этом.

**Проверка части (оркестратор, после фазы 3).**
1. Пересоздать базу разработки `overture_os` (сначала дамп) и тестовую `overture_os_test` по `packages/db/CLAUDE.md`; перед любой командой на тестовой базе — `select current_database()`.
2. API локально, вход сотрудником разработки (skill `browser-check` поднимает api и web и знает вход; `curl` к API — с заголовком `Origin`). Пройти Operational Verification фаз 1, 2 и 3 по порядку. `psql` — через `docker exec` контейнера Postgres, только чтение.
3. По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`. Int/e2e локально не запускаются: их гоняет CI на PR. Не выполнено локально — сказать один раз.

**Факты для исполнителя** (подробности — `.temp/side_reserch/tracker-extras-server-facts.md`; номера строк — по HEAD до composer-context).
- **Таблица.** Образцы колонок в `packages/db/src/schema/`: ссылка на себя через `AnyPgColumn` (`conversations.ts`, `agents.ts`), массив текста с пустым умолчанием (`mcp-servers.ts`), CHECK закрытого набора `isOneOf` (`helpers.ts`), как `tracker_tasks_status_check`. Колонки `date` в схеме ещё нет; `date()` drizzle по умолчанию отдаёт строку `YYYY-MM-DD` — значение идёт в контракт строкой, без `Date`, иначе пояс сдвинет день. `schema.ts` берёт наборы из `@overture-os/contracts` (src), поэтому набор приоритетов появляется в контракте до `db:generate`. Карта CHECK теста миграций — `packages/db/test/migrations.e2e-spec.ts`, рядом с `tracker_tasks_status_check`.
- **Репозиторий.** `NewTrackerTaskRow` и `TrackerTaskChange` — закрытые `Pick`: новое поле не пишется, пока его нет в списке. `update(id, ownerId, {})` служба зовёт как «тронуть» (комментарий, отчёт). `listOwned` фильтрует только по статусам с порядком `updated_at desc, id desc`. `conversationIds(taskId)` читает беседы одной задачи, в том числе удалённые; его зовут смена названия и удаление. `links(taskIds)` и `statesOf` уже берут список.
- **Контракт.** `TrackerTaskPatchBodySchema` — объект с `.refine`, который перечисляет три поля; zod 4.6.7: на схеме с `refine` `.omit` бросает всегда, `.extend` — при перезаписи ключа. Список проверяет `ZodValidationPipe(TrackerTaskListQuerySchema)`.
- **Служба.** `ANSWERS` — `Record<TrackerErrorCode, …>`: новый код без строки там не соберётся. `owned()` отвечает 404 на чужой, отсутствующий и не-uuid id одним телом. `toView` зовут все маршруты записи, поэтому всё, что читает вид, идёт после каждой записи. `delegate` читает `before` — всю строку задачи, новые колонки уже на ней. Статус «в работе» поручение ставит правкой без события.
- **Текст задачи и снимок.** После composer-context текст задачи и отбор последних комментариев — чистая функция в `apps/api/src/chat/`, стартовое сообщение собирается поверх неё в трекере со строкой работы и правилами отчёта. `MentionsService` читает задачу `TrackerTasksRepository.findOwned`. Ожидаемый текст стартового сообщения в `task-tracker-server.int.e2e-spec.ts` — ручная копия в локальном помощнике.
- **Журнал.** Сегодня правка пишет `ownerId, taskId, titleLength, descriptionLength, newStatus`, итог маршрута — `taskId, status, conversations`, удаление — `ownerId, taskId`; маршрут удаления отвечает 204 без тела.

**Входы для тестов** (пишутся после проверки владельцем, в пределах лимитов `integration-e2e-testing` на часть; правило меток доказано unit-таблицей фазы 1 и не повторяется; файлы — существующий `apps/api/test/task-tracker-server.int.e2e-spec.ts` или новый рядом):
- NFR-02, AC-02.4, AC-04.9: два сотрудника — фильтр по метке не отдаёт чужих задач; подзадача по чужому id — 404, подзадачи нет; родитель и счёт строки не видят чужих задач.
- DC-1, DC-2, AC-01.1 – AC-01.3: одно новое поле в правке принято, пустая правка и негодный срок — 400, задача не изменилась.
- DC-4, DC-5, AC-03.1 – AC-03.3, AC-04.4: `status=all`, порядок по сроку и приоритету с равными, счёт «2 из 4» при фильтре, скрывающем подзадачи, название родителя, когда родитель скрыт.
- AC-04.1, AC-04.2, DC-6: подзадача создана с нулями полей, 409 внутри подзадачи, вид родителя перечисляет подзадачи в порядке создания.
- DC-7, AC-04.7, AC-04.8: удаление родителя — подзадач нет, беседы на месте, `summary` каждой беседе задачи и подзадач, вид беседы подзадачи — `trackerTask: null`.
- AC-04.6, AC-05.4, DC-8: поручение родителя не меняет статусы подзадач, `tracker_report` из его беседы меняет только его; смена срока после поручения ничего не пишет в беседу; снимок задачи в упоминании несёт те же строки, что стартовое сообщение.
