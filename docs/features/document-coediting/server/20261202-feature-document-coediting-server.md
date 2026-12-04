---
feature: document-coediting
part: server
design: design-server.md
temporary: true
---

# Work Plan: Документ вместе с агентом — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в четыре фазы, вертикальными срезами. Фаза 1 переносит текст документа в неизменные версии с указателем на строке и проводит все записи агентов через одну службу изменения документа; поведение глубоких агентов и проверка отчёта не меняются. Фаза 2 даёт сотруднику маршруты сохранения, версий и возврата с проверкой `expectedVersion`, правило «только чтение» и живое событие `documents`. Фаза 3 добавляет предложение: после первой правки сотрудника запись агента ложится в предложение, а сотрудник его принимает или отклоняет. Фаза 4 даёт блокнот агенту чата с областью всего дерева беседы и объявляет формат первой строки ответа записи в `packages/contracts`. Подход — вертикальные срезы поверх одного правила: каждая фаза — наблюдаемое через API или инструмент поведение; порядок задают данные — предложению нужна «версия сотрудника» (фаза 2), агенту чата — правило записи с предложением (фаза 3).

Ветка — `feat/agent-essentials`. До этой фичи на ней собраны или собираются `turn-context`, `conversation-files`, `composer-context`, `attention-push` и `history-organisation` (условие — Notes, «Перед фазой 1»); их код, который читает или пишет документы (снимок упоминания, выгрузка и загрузка истории), эта часть переводит на версии в фазе 1. Часть `web` начинается после этого плана и пересоздания баз.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое (столбцы `documents.text` и `updated_by`, приватная `edit()` инструментов, приватное правило области `runOf` в нынешнем виде) удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал удалённое.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза, которая меняет `@overture-os/contracts`, запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку (фикстуры документа — нейтральные значения новых полей); интерфейс строит часть `web`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Схема.** По `packages/db/CLAUDE.md` схемная миграция пересоздаётся (Notes, «Схема»). Базы пересоздаёт оркестратор один раз, в конце части. До этого API на базе разработки не стартует, поэтому Operational Verification всех фаз — один проход после пересоздания.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD или паттерна — через `technical-designer` с точным текстом.
- **Журнал.** Каждая операция над документом пишет номер документа, беседу, автора, вид операции и длину текста — никогда сам текст документа, версии или предложения (DD §Constraints «Журнал без текстов», NFR-01).

- **Does not change**: правило конца прогона глубокого агента и `REPORT_RULE`, описание отчёта для родителя (`childReportText`), состав инструментов блокнота глубокого агента и сабагента, аргументы инструментов, проверка владельца беседы, ответвление без копирования документов (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: сотрудник правит отчёт, который глубокий агент ещё дописывает, — весь остаток ложится в одно предложение, а прогон после продолжения должен закончиться как обычно (DD §Risks, Flow 4). Его встречает фаза 3: предложение двигает `updated_at`, и `latestReport` засчитывает доработку. Второй по весу — отказанная запись агента, оставившая версию без указателя: такой документ больше никто не изменит (Notes, «Факты», «Отказ в точке сохранения»); его закрывает фаза 1.
- **Open questions**: нет.
- **Design items no phase covers**: integration- и E2E-доказательства (DC-1…DC-9, AC-01.5, AC-02.5, AC-04.4, AC-06.3, гонки и два сотрудника) — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Версии документа и одна служба изменения
**Purpose**: текст документа живёт только в неизменных версиях `document_versions`, строка документа указывает на текущую; `notepad_create` даёт версию 1 `created`, каждая запись агента напрямую — новую версию `changed`. Все читатели получают сохранённый текст из текущей версии. Поведение агентов для модели не меняется.

#### Target Files
- `packages/db`: `src/schema/documents.ts` (без `text` и `updated_by`, с `current_version` и составным внешним ключом), новая `src/schema/document-versions.ts` и `src/schema/index.ts`, `src/repositories/documents.repository.ts` (вставка версии, перенос указателя, история, текст из текущей версии во всех чтениях), `src/migrations/*` (пересоздание), `test/migrations.e2e-spec.ts` (`APP_TABLES`, только список)
- `packages/contracts/src/conversations/threads.ts`: `DocumentVersionKindSchema`; в `DocumentSummary` — `version`, `writer: string | null`
- `packages/agents`: новая служба изменения документа рядом с `src/tools/notepad/notepad-tools.ts` и её unit-спек, `notepad-tools.ts` (записи через службу), модуль, который регистрирует и экспортирует службу (как `MemoryRecords`), `src/training/trainer-step.ts` и `trainer-tools.ts` (только если перестали собираться)
- `apps/api/src/chat/threads/conversations.service.ts` (`toDocumentSummary`: версия и писатель из текущей версии); код выгрузки и загрузки истории и снимка упоминания, который пишет или читает документы (Notes, «Факты», «Чужие читатели»)
- `apps/web/src/test/fixtures.ts`, `src/test/int/feed-widgets-web.int.test.tsx` (фикстура документа — только сборка)

#### Patterns
- `docs/code-system/patterns/immutable-versions.md` — `document_versions`, указатель и служба изменения (extended; служба — new, DD KD-5)
- `docs/code-system/patterns/repository-over-transaction.md` — `DocumentsRepository`: строки версий и указатель, без транзакций и логики
- `docs/code-system/patterns/tool-declaration.md` — инструменты блокнота зовут службу
- `docs/code-system/patterns/pure-decision.md` — `editDocument` без изменений (reused)

#### Contracts
- DD KD-1, KD-2 (часть о версии `created` и авторе), KD-4 (проверка агента по `updated_at`), KD-5; «How the agent's write is decided» (ветка «напрямую» и абзац под схемой); Flow 2 (ветка «версии сотрудника нет») — implements
- DD §Data Model `document_versions`, `documents` и третий пункт о чтениях; §State Transitions Invariants 1, 4 — reproduce exactly: ключ и нумерация версий, виды `DocumentVersionKindSchema`, автор — беседа агента или пусто, внешний ключ указателя и его поведение при каскаде, чтения без полей предложения
- DD §Contract Definitions «DocumentSummary» (`version`, `writer`, `updatedAt`, `chars`) — reproduce exactly: имена и смысл полей
- DD §Risks «Утверждённые чужие дизайны» — загрузка истории создаёт версию 1
- `docs/adr/ADR-0024-every-reference-is-a-foreign-key.md` — указатель и автор версии; `docs/adr/ADR-0003-drizzle-data-layer.md`, `ADR-0022-one-database-and-nestjs-modules.md`

#### Work Items
- [x] 1. У документа есть неизменные версии с номерами от 1 без пропусков: вид, весь текст, время, автор (беседа агента; пусто — сотрудник), номер возвращённой версии только у `reverted`. Строка документа держит указатель на текущую версию со внешним ключом на свою пару «документ, номер» и больше не хранит ни текста, ни последнего писателя. Версии уходят только каскадом с документом. Схемная миграция пересоздана, новая таблица — в `APP_TABLES` — covers KD-1, DD §Data Model, Invariant 1
- [x] 2. Все чтения документов — запуска, дерева, прошлых, отчёта (`latestReport`), тренера — отдают сохранённый текст текущей версии, а писателем — имя беседы автора текущей версии (`null` — сотрудник). `updated_at` строки по-прежнему двигает каждая запись и по нему по-прежнему сортируют списки и проверяют отчёт — covers KD-4, DD §Data Model (чтения)
- [x] 3. Служба изменения документа в пакете `agents` — одно правило для инструментов и (с фазы 2) маршрутов; транзакций не открывает. В этой фазе она создаёт документ с версией 1 `created` с создателем в авторах и проводит запись агента напрямую: новая версия `changed` с беседой агента в авторах, указатель и `updated_at` — только если `updated_at` строки равно прочитанному; иначе — нынешний отказ «изменён в параллельном шаге». Отказ не оставляет ни версии, ни сдвига указателя (Notes, «Факты», «Отказ в точке сохранения») — covers KD-4, KD-5, Flow 2, AC-02.1, AC-02.6, Invariant 4
- [x] 4. `notepad_create`, `notepad_append` и `notepad_replace` пишут только через службу; чистое `editDocument` применяется к сохранённому тексту, как сегодня, и его отказ по пределу ничего не пишет. Ответы инструментов, их описания, аргументы и область запуска не меняются — covers KD-5, DD «How the agent's write is decided» (абзац о пределе)
- [x] 5. Сводка документа в API несёт `version` текущей версии и `writer` (`null` — сотрудник), `updatedAt` — время текущей версии, `chars` — длину сохранённого текста — covers DD «DocumentSummary»
- [x] 6. Код, собранный до этой фичи, работает на версиях: загрузка истории создаёт каждому загруженному документу версию 1 `created` с автором — беседой загруженного дерева, которой принадлежит документ; выгрузка и снимок упоминания берут сохранённый текст текущей версии — covers DD §Risks «Утверждённые чужие дизайны», AC-02.4 (снимок, выгрузка)
- [x] 7. Журнал службы: номер документа, беседа, автор, вид операции, длина текста и исход, без текста — covers NFR-01
- [x] 8. `pnpm --filter web typecheck` чист: фикстуры документа получают `version` и прежнего писателя — covers правило «Конец фазы»

#### Proof Obligations
- Правило версий (агентская часть): `unit`, одна таблица над службой изменения с хранилищем строк в памяти, которое держит документ, его версии и указатель (утверждения — по итоговому состоянию, не по вызовам). Строки: создание — версия 1 `created`, автор — создатель; запись напрямую — версия N+1 `changed`, автор — беседа агента, указатель на N+1, `updated_at` сдвинут; запись с устаревшим `updated_at` — отказ, версий и указатель прежние; правка длиннее `DOCUMENT_MAX_CHARS` — отказ, ничего не записано. Красная, если запись меняет текст без новой версии, автор не тот, отказ оставляет версию или двигает указатель. Таблица растёт в фазах 2 и 3.
- Отказ без следа в настоящей транзакции, `latestReport` на версиях, загрузка с версией 1 — `integration`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части (Notes). (A) На `overture_os` после пересоздания: `\d app.documents` — нет `text` и `updated_by`, есть `current_version` и внешний ключ на `document_versions`. (B) Прогон глубокого агента из прошлых шагов прохода — `GET …/documents/:id` отдаёт текст и `version` по числу частей отчёта, `writer` — имя агента; `select version, kind from app.document_versions where document_id = …` — `created`, затем `changed` по каждой части. (C) Выгрузка беседы с отчётом и её загрузка — у загруженного документа одна версия `created`, текст тот же.

#### Investigation Notes
- Служба — `NotepadDocuments` (`packages/agents/src/tools/notepad/notepad-documents.ts`), экспортирована из модуля и пакета, как `MemoryRecords`. Чистое `editDocument` и `DocumentEdit` переехали в её файл без изменений; `writeByAgent(read, edit, agentId)` применяет правку к прочитанному сохранённому тексту, затем `touch` (условный `UPDATE updated_at`), затем версия N+1 и указатель; занятый номер или ушедший указатель после `touch` бросает (сломанный инвариант). `create` пишет строку, версию 1 `created`, указатель; необязательное `at` — времена загруженного документа (версия получает `updatedAt` выгрузки).
- Репозиторий: `insert`, `insertVersion` (`ON CONFLICT DO NOTHING`), `movePointer`, `touch`; `create` и `updateText` удалены. `findInRun`/`findPast` отдают `StoredDocumentRow` (строка, `updatedAt` строки для проверки, `version`, `text` текущей версии). Сводки (`listRun`, `listInTree`, `findInTree`): `version`, `writer` — имя беседы автора текущей версии через left join (`null` — сотрудник), `chars` и `updatedAt` — текущей версии; сортировка и `latestReport` — по `documents.updated_at`.
- `document_versions`: время — `created_at` (precision 3), `author_id` — ключ на `conversations` с NO ACTION (автор — беседа того же дерева, уходит с документом в одном каскаде; жёстких удалений одной беседы в коде нет), индекс по нему; CHECK вида и `reverted_from` только у `reverted`.
- `notepad_list` пишет `last written by the employee` при `writer: null` (в фазе 1 не встречается). Веб: `notepad-document.tsx` выводит `document.writer` строкой — `null` покажет часть `web`.
- Files changed: `packages/contracts/src/conversations/threads.ts`, `packages/db/src/schema/{documents,document-versions,helpers,index}.ts`, `packages/db/src/repositories/documents.repository.ts`, `packages/db/src/migrations/{0000_schema.sql,meta/*}`, `packages/db/test/migrations.e2e-spec.ts`, `packages/agents/src/tools/notepad/{notepad-documents,notepad-documents.spec,notepad-tools}.ts`, `packages/agents/src/agent/own-tools.ts`, `packages/agents/src/agents.module.ts`, `packages/agents/src/index.ts`, `packages/agents/src/operations/start-operations.ts`, `apps/web/src/test/int/feed-widgets-web.int.test.tsx`

### Phase 2: Сохранение, версии и возврат для сотрудника
**Purpose**: сотрудник сохраняет текст новой версией, читает список версий и одну версию, возвращает прежнюю; каждая операция проверяет `expectedVersion`, отказывает в беседе только для чтения и шлёт живое событие `documents` в своей транзакции.
**Depends on**: Phase 1 — версии, указатель и служба изменения

#### Target Files
- `packages/contracts/src/conversations/`: `threads.ts` (тела сохранения и возврата, `DocumentVersionsView`, `DocumentVersionSummary`, `DocumentVersion`, `readOnly` в `Document`, коды `DOCUMENT_VERSION_CONFLICT`, `DOCUMENT_READ_ONLY`), `chat.ts` (вид `documents` в `LiveChangeKindSchema`)
- `packages/db/src/repositories/documents.repository.ts` (история версий с именем автора, одна версия)
- `packages/agents`: служба изменения (сохранение, возврат) и её unit-спек
- `apps/api/src/chat/threads/`: `threads.controller.ts` (четыре маршрута), `conversations.service.ts` (владелец, документ в дереве, правило «только чтение», транзакция, сигнал, журнал), `apps/api/src/chat/chat.errors.ts` (`ANSWERS`)
- `apps/web/src/test/fixtures.ts` и int-фикстура документа (`readOnly` — только сборка)

#### Patterns
- `docs/code-system/patterns/auth-boundary.md` — новые маршруты: владелец из сеанса, `owned()`, документ через `findInTree` (extended)
- `docs/code-system/patterns/immutable-versions.md` — сохранение и возврат от ожидаемой версии, как у памяти
- `docs/code-system/patterns/logging.md` — поля журнала операций сотрудника

#### Contracts
- DD KD-2, KD-4 (проверка сотрудника по номеру), KD-5; C3 «api — операция сотрудника» и абзац под схемой; Flow 1 и абзац под ним — implements
- DD §Contract Definitions: `PUT …/documents/:documentId`, `GET …/versions`, `GET …/versions/:version`, `POST …/revert`, «Живое событие `documents`», «Document» (`readOnly`), «DocumentVersionsView», «DocumentVersionSummary», «DocumentVersion», «Error handling» (`DOCUMENT_VERSION_CONFLICT`, `DOCUMENT_READ_ONLY`) — reproduce exactly: пути, тела, имена полей, коды, статусы и порядок проверок, порядок версий
- DD §Acceptance Criteria FR-01 (DC-1, DC-2), FR-04 (DC-6), FR-05 (DC-7); Invariant 5; §Security Considerations

#### Work Items
- [x] 1. Служба изменения сохраняет текст сотрудника и возвращает версию: только если указатель на `expectedVersion`, новая версия `changed` или `reverted` (с номером возвращённой и её текстом) без автора, указатель, `updated_at`. Иначе — «изменился», и ничего не записано, без ошибки ключа. Возврат текущей версии или номера, которого нет, — отказ без записи. После сохранения или возврата у документа есть версия сотрудника — его первая правка — covers KD-2, KD-4, Flow 1, AC-01.1, AC-04.2, AC-04.3, DC-6, DC-7
- [x] 2. Правило «только чтение» в API: корень беседы с строкой `trainings`, кроме тестового прогона, который ещё принимает сообщения, — то же правило, по которому вид беседы ставит `training`. Документ приходит с `readOnly`, а пишущие маршруты в такой беседе отвечают 409 `DOCUMENT_READ_ONLY` и ничего не меняют — covers DC-1, AC-01.4
- [x] 3. Маршруты `PUT …/documents/:documentId`, `GET …/versions`, `GET …/versions/:version`, `POST …/revert` в `ThreadsController`: тела — схемами contracts (текст длиннее `DOCUMENT_MAX_CHARS` — 400 `VALIDATION_FAILED` до сервиса), номера из пути — с проверкой «туда и обратно»; сначала `owned()`, затем документ в дереве (чужое — 404 `THREAD_NOT_FOUND` / `DOCUMENT_NOT_FOUND`), затем «только чтение», затем транзакция. Ответ пишущего маршрута — документ, прочитанный в той же транзакции; список версий — новые первыми, без текстов, автор — имя агента или `null`; номера версии, которой нет, — 404 `DOCUMENT_NOT_FOUND`. Коды `DOCUMENT_VERSION_CONFLICT` (409), `DOCUMENT_READ_ONLY` (409) — в схеме кодов и `ANSWERS` — covers DD §Contract Definitions, AC-01.3, AC-01.5, AC-04.1, AC-04.4, DC-6, DC-7
- [x] 4. Каждая пишущая операция сотрудника отправляет `documents` без `agentId` через `signalConversation` в своей транзакции; вид `documents` есть в `LiveChangeKindSchema` и доходит до потоков владельца — covers DC-2, AC-01.6, Invariant 5
- [x] 5. Журнал операций сотрудника: сотрудник, беседа, номер документа, вид операции, номера версий, длина текста, исход. Чтение `GET …/documents/:documentId` пишет запись об открытии документа — сотрудник, беседа, номер документа, без текста (по ней считается критерий успеха PRD) — covers NFR-01
- [x] 6. `pnpm --filter web typecheck` чист: фикстура документа получает `readOnly: false` — covers правило «Конец фазы»

До фазы 3 запись агента после правки сотрудника идёт напрямую новой версией: предложения ещё нет. Это промежуточное состояние; правило предложения — фаза 3.

#### Proof Obligations
- Правило версий (часть сотрудника): `unit`, строки той же таблицы фазы 1. Строки: сохранение от текущей — версия N+1 `changed` без автора; сохранение от устаревшей — «изменился», ничего не записано; возврат версии K — версия N+1 `reverted` с текстом K и номером K; возврат текущей и несуществующей — отказ без записи; после сохранения и после возврата документ «правил сотрудник». Красная, если устаревшая версия записывает, возврат берёт не тот текст или номер, или возврат не считается первой правкой.
- DC-1, DC-2, AC-01.5, AC-04.4, Invariant 5 — `integration`/`e2e`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части. (A) `PUT` документа с `expectedVersion` текущей — 200, `version` +1, `writer: null`; повтор с тем же старым номером — 409 `DOCUMENT_VERSION_CONFLICT`, версий не прибавилось. (B) Текст длиннее предела — 400. (C) `GET …/versions` — новые первыми, у сохранения `writer: null`; `GET …/versions/1` — текст первой версии; `GET …/versions/999` — 404. (D) `POST …/revert` версии 1 — новая `reverted` с `revertedFrom: 1`; возврат текущей — 400. (E) Открытый `GET /api/events` получает `change` `documents` на каждую операцию (A, D). (F) Второй сотрудник (`curl` с `Origin`) — 404 на все четыре маршрута. (G) Документ беседы обучения (дерево тренера, если оно есть на базе после прохода; иначе — шаг тестов) — `readOnly: true`, `PUT` — 409 `DOCUMENT_READ_ONLY`. (H) Журнал API после (A) и (C): записи открытия и сохранения с номером документа и длиной, без текста.

#### Investigation Notes
- Служба: `NotepadDocuments.saveByEmployee(read, text, expectedVersion)` и `revertByEmployee(read, body)` — `read` = `id`, `conversationId`, `version` строки `findInTree`. Порядок возврата как у памяти: версия не та → `changed` (409), источник — текущая или несуществующая → `invalid_source` (400). Запись: вставка N+1 (`ON CONFLICT DO NOTHING` → `changed`), указатель (не сдвинулся — бросок), затем `DocumentsRepository.markChanged` (`updated_at = now()` без условия). Прежняя `addVersion` стала `advance` (false на занятом номере) и `mustAdvance` (бросок) для создания и записи агента. Версии сотрудника без автора — признак первой правки (KD-2) для фазы 3 лежит в версиях; отдельного метода «правил ли сотрудник» ещё нет — его добавит фаза 3.
- Репозиторий: `versions(documentId)` (новые первыми, `writer` — имя беседы автора через left join), `version(documentId, n)` с текстом, `markChanged(id)`.
- API: `ConversationsService.changeDocument` — `treeDocument` (owned + `findInTree`, 404) → `readOnly` → транзакция (служба, сигнал `documents`, документ из `findInTree` той же транзакции). Правило «только чтение» — чистая `readOnlyTree(training, run)`, ею же вид беседы ставит `training`; для тестового прогона `readOnly` строит `runSummary` (как вид). `GET …/documents/:id` отдаёт `readOnly`. Номер версии из пути — тем же `documentNumber` (общий разбор «туда и обратно», комментарий обобщён).
- Журнал: запись открытия документа — нынешняя `route answered` маршрута `GET …/documents/:documentId` (сотрудник, беседа, номер, `version`, `chars`), отдельной записи не заводил. Пишущие маршруты пишут `expectedVersion`, `chars`/`revertedFrom` и итоговую `version`; служба — `document change` с `authorId: null`, видом, `version`, длиной и исходом.
- Files changed: `packages/contracts/src/conversations/{threads,chat}.ts`, `packages/db/src/repositories/documents.repository.ts`, `packages/agents/src/tools/notepad/{notepad-documents,notepad-documents.spec}.ts`, `packages/agents/src/index.ts`, `apps/api/src/chat/threads/{conversations.service,threads.controller}.ts`, `apps/api/src/chat/chat.errors.ts`, `apps/api/src/chat/mentions/mention-rules.ts`, `apps/web/src/test/int/feed-widgets-web.int.test.tsx`

### Phase 3: Предложение агента, принятие и отклонение
**Purpose**: после первой правки сотрудника запись агента ложится в одно предложение на строке документа, агенты беседы читают документ с ним, остальные читатели — сохранённый текст; сотрудник принимает предложение новой версией `accepted` или отклоняет его.
**Depends on**: Phase 2 — версия сотрудника как признак первой правки

#### Target Files
- `packages/db`: `src/schema/documents.ts` (четыре поля предложения и проверка «все или ни одного»), `src/migrations/*` (пересоздание), `src/repositories/documents.repository.ts` (запись и очистка предложения; поля предложения только в чтениях области блокнота и маршрутов документа)
- `packages/contracts/src/conversations/threads.ts`: `proposal` в `DocumentSummary`, `proposalText` в `Document`, код `PROPOSAL_NOT_FOUND`
- `packages/agents`: служба изменения (ветка предложения, принятие, отклонение) и её unit-спек; `notepad-tools.ts` (`notepad_append`/`notepad_replace` поверх предложения, ответ о предложении, `notepad_read` и `notepad_list` с предложением)
- `apps/api/src/chat/threads/`: `threads.controller.ts` (`POST …/proposal/accept`, `POST …/proposal/reject`), `conversations.service.ts` (сводка с `proposal`, документ с `proposalText`), `apps/api/src/chat/chat.errors.ts`
- `apps/web/src/test/fixtures.ts` и int-фикстура документа (`proposal: null`, `proposalText: null` — только сборка)

#### Patterns
- `docs/code-system/patterns/immutable-versions.md` — предложение на строке рядом с указателем (extended)
- `docs/code-system/patterns/tool-declaration.md` — ответ и чтение инструментов с предложением
- `docs/code-system/patterns/auth-boundary.md` — маршруты решения

#### Contracts
- DD KD-2 (гонка «прочитал до первой правки»), KD-3, KD-4 (`updated_at` двигает каждая запись строки), «How the agent's write is decided» (ветка «предложение»); Flow 2 (ветка «версия сотрудника есть»), Flow 3 и абзац под ним, Flow 4 и абзац под ним — implements
- DD §Contract Definitions: `POST …/proposal/accept`, `POST …/proposal/reject`, «Инструменты блокнота для модели» (ответ записи в предложение, чтение и список с предложением), «DocumentSummary» (`proposal`: `writer`, `at`, `afterSave`), «Document» (`proposalText`), «Error handling» (`PROPOSAL_NOT_FOUND`) — reproduce exactly: пути, тела, коды, статусы, смысл `afterSave`
- DD §Data Model `documents` (поля предложения, правило «все или ни одного»), третий пункт о чтениях; Invariants 2–4
- DD §Acceptance Criteria FR-02 (DC-3, DC-4), FR-03 (DC-5), FR-05 (DC-8); §Part «Out of scope» (решение без сверки с прежним видом предложения)

#### Work Items
- [x] 1. У строки документа четыре поля предложения — текст, последний автор (беседа агента), время последнего изменения, основа — заданы все или пусты все. Схемная миграция пересоздана — covers KD-3, DD §Data Model, Invariant 3
- [x] 2. Запись агента в документ, у которого есть версия сотрудника, ложится в предложение: `editDocument` применяется к тексту предложения, если оно есть, иначе к сохранённому; текст, автор и время обновляются, основа ставится только при первом предложении; сохранённый текст и указатель не меняются; `updated_at` сдвигается. Проверка `updated_at` и отказ «изменён в параллельном шаге» — те же, что у записи напрямую, и отказ ничего не оставляет — covers KD-2, KD-3, KD-4, Flow 2, AC-02.2, AC-02.3, DC-4, Invariants 2, 4
- [x] 3. Ответ записи в предложение начинается той же строкой `Document <id>: <title>` и говорит, что изменение ждёт решения сотрудника, а сохранённый текст не изменился. `notepad_read` показывает агенту текст с предложением и говорит, что оно есть; `notepad_list` отмечает документы с предложением — covers DC-3, AC-02.2, AC-02.3, DD «Инструменты блокнота для модели»
- [x] 4. Поля предложения получают только чтения области блокнота и маршрутов документа; прошлые документы, отчёт для тренера, снимок упоминания и выгрузка получают сохранённый текст без них — covers KD-3, AC-02.4, DD §Data Model (чтения)
- [x] 5. Принятие от `expectedVersion`: новая версия `accepted` с текстом и последним автором предложения, указатель, поля предложения пусты, `updated_at`; указатель ушёл — «изменился»; предложения нет — «нет предложения». Отклонение очищает поля и двигает `updated_at` без версии. Ни то, ни другое не трогает ранние версии — covers KD-3, Flow 3, AC-03.3, AC-03.4, AC-05.2, DC-5
- [x] 6. Маршруты `POST …/proposal/accept` (тело — `expectedVersion`) и `POST …/proposal/reject` (без тела) — тот же порядок проверок, что у фазы 2, ответ — документ из той же транзакции, сигнал `documents`, журнал; 404 `PROPOSAL_NOT_FOUND` — в схеме кодов и `ANSWERS`. Сводка несёт `proposal` (`writer` — имя последнего автора, `at`, `afterSave` — текущая версия новее основы), документ — `proposalText` — covers DD §Contract Definitions, DC-5, DC-8, AC-03.1 (данные), AC-03.5, AC-05.2
- [x] 7. Сохранение и возврат сотрудника не трогают предложение; после них сводка отдаёт `proposal.afterSave: true` — covers DC-8, AC-05.1, AC-05.2
- [x] 8. Продолженный прогон, который дописал правленый отчёт в предложение, заканчивается с этим отчётом: `latestReport` видит сдвинутый `updated_at`, правило конца прогона не меняется — covers Flow 4, AC-02.5
- [x] 9. `pnpm --filter web typecheck` чист: фикстуры получают `proposal: null`, `proposalText: null` — covers правило «Конец фазы»

#### Proof Obligations
- Правило предложения: `unit`, строки той же таблицы. Строки: запись агента без версии сотрудника — напрямую (строка фазы 1); с версией сотрудника — предложение с основой N, сохранённый текст и указатель прежние; вторая запись — текст поверх предложения, автор новый, основа прежняя; принятие от текущей — версия `accepted` с последним автором предложения, поля пусты; принятие от устаревшей — «изменился», ничего не записано; принятие и отклонение без предложения — «нет предложения»; отклонение — поля пусты, версий прежнее число; сохранение при предложении — предложение прежнее, `afterSave` истинно. Красная, если запись после первой правки меняет сохранённый текст, вторая запись теряет первую или сдвигает основу, принятие пишет не того автора или отклонение добавляет версию.
- AC-02.4 (чужие читатели без предложения), AC-02.5 (продолжение прогона), DC-4 (две записи из параллельных шагов) — `integration`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части, на документе фазы 2 (уже правленом): платный шаг фазы 4 (C) даёт предложение. (A) `GET …/documents/:id` — `text` прежний, `proposalText` с дописанным, `proposal.writer` — имя агента, `afterSave: false`. (B) `PUT` сохранения — `proposal.afterSave: true`, предложение прежнее. (C) `POST …/proposal/accept` со старым номером — 409; с текущим — версия `accepted`, `proposal: null`. (D) Ещё одно предложение (платный шаг фазы 4 (D)), `POST …/proposal/reject` — `proposal: null`, версий прежнее число; повтор — 404 `PROPOSAL_NOT_FOUND`. (E) Снимок упоминания документа с ждущим предложением и выгрузка беседы — сохранённый текст.

#### Investigation Notes
- Схема: `documents.proposal_text`, `proposal_author_id` (ключ на `conversations`, NO ACTION, индекс — как автор версии), `proposal_at` (`timestamp(3)`, может быть пуст), `proposal_base`; CHECK `num_nulls(...) in (0, 4)`. Миграции пересозданы с нуля (`0000_schema`, `0001_builtin_rows` без изменений, `meta/*`); прежние — в scratchpad `dc-phase3-migrations`.
- Служба: `writeByAgent(read: NotepadDocumentRow, …)` правит `proposalText ?? text`, затем `touch` (проверка и блокировка строки), затем `DocumentsRepository.employeeEdited` (есть версия без автора, KD-2) → `propose` (текст, автор, `proposal_at = now()`, основа `coalesce(proposal_base, read.version)`) и ответ `proposed`; иначе версия напрямую. `acceptByEmployee(read, expectedVersion)`: `proposal(id)` → нет — `no_proposal`; затем та же запись версии, что у сохранения (вид `accepted`, автор — последний автор предложения), затем `clearProposal` (пусто и `updated_at`); исчезнувшее за это время предложение бросает (500, транзакция откатывается). `rejectByEmployee(read)` — `clearProposal`, false → `no_proposal`. Журнал: операции `proposed`/`rejected` рядом с видами версий; `authorId` записи версии — её автор.
- Чтения: поля предложения выбирают только `findInRun` (`NotepadDocumentRow`), `listRun`, `listInTree`, `findInTree` (сводка: `proposalWriter`, `proposalAt`, `proposalBase`; `findInTree` ещё `proposalText`). Тренер (`findInRun`, `listRun`) и снимок упоминания (`findInTree`) берут из строки только `text` и явные поля — сохранённый текст; `past`, `findPast`, `fullInTree` предложения не выбирают.
- Инструменты: ответ записи в предложение — `Document <id>: <title>`, строка о решении сотрудника и неизменном сохранённом тексте, `Proposal size`; `notepad_read` своего документа с предложением читает текст предложения со строкой-пометкой, прошлые — сохранённый; `notepad_list` — метка `[pending proposal]`. В описания `notepad_append`/`notepad_replace` добавлена одна фраза о предложении (остальное о «блокноте этого прогона» — фаза 4).
- API: `acceptProposal`/`rejectProposal` идут через `changeDocument` (порядок 404 → 409 read-only → 404 `PROPOSAL_NOT_FOUND` → 409 версия); `toDocument` собирает `Document` (`proposalText`) для чтения и ответа записи; `proposal.afterSave` = `version > proposalBase`. Тело принятия — `AcceptProposalBodySchema`.
- Пункты 7 и 8 кодом не потребовались: сохранение и возврат не трогают поля предложения, а запись в предложение двигает `updated_at` через `touch`, который видит `latestReport`.
- Files changed: `packages/db/src/schema/documents.ts`, `packages/db/src/repositories/documents.repository.ts`, `packages/db/src/migrations/{0000_schema.sql,meta/*}`, `packages/contracts/src/conversations/threads.ts`, `packages/agents/src/tools/notepad/{notepad-documents,notepad-documents.spec,notepad-tools}.ts`, `packages/agents/src/index.ts`, `apps/api/src/chat/threads/{conversations.service,threads.controller}.ts`, `apps/api/src/chat/chat.errors.ts`, `apps/web/src/test/int/feed-widgets-web.int.test.tsx`

### Phase 4: Блокнот у агента чата
**Purpose**: агент чата создаёт, дописывает, меняет, перечисляет и читает документы всей своей беседы по тем же правилам; документ корня никогда не «пишется»; формат первой строки ответа записи объявлен в contracts.
**Depends on**: Phase 3 — запись с предложением

#### Target Files
- `packages/contracts/src/conversations/threads.ts`: строка `Document <id>: <title>` — построение и разбор, рядом с `NOTEPAD_*`
- `packages/agents`: `src/agent/chat-agent.ts` (`kindTools`), `src/tools/notepad/notepad-tools.ts` (область по вызывающему, прошлые документы только у глубокого агента, первая строка из contracts, описания), unit-спеки, которые утверждают объявление агента чата (`src/agent/tool-declaration.spec.ts` и подобные — только список)
- `apps/api/src/chat/threads/conversations.service.ts` (`writing` документа корня — если правило ещё не стоит)

#### Patterns
- `docs/code-system/patterns/tool-declaration.md` — `ChatAgent.kindTools`, область из `ToolCaller` (extended)

#### Contracts
- DD KD-6, KD-7 — implements
- DD §Contract Definitions «Инструменты блокнота для модели» (состав у трёх вызывающих, `notepad_read` прошлых только у глубокого агента), «Строка документа в ответе записи», «DocumentSummary» (`agentId`, `writing`) — reproduce exactly: состав инструментов, формат строки
- DD §Acceptance Criteria FR-06 (DC-9); §Security Considerations (область из `ToolCaller`)

#### Work Items
- [x] 1. Агент чата получает пять инструментов блокнота — список сабагента без `notepad_past` — covers KD-6, AC-06.1, AC-06.2
- [x] 2. Область блокнота приходит из `ToolCaller`, никогда из аргументов: у корня беседы — всё её дерево (те же чтения, что у маршрутов документов), у глубокого агента и сабагента — их запуск, как сегодня. Документ, созданный агентом чата, принадлежит беседе корня, версия 1 — с ней в авторах. Документ вне области — нынешний ответ «нет такого документа» — covers KD-6, AC-06.2, AC-06.3, DD §Security Considerations
- [x] 3. `notepad_read` ищет прошлые документы только у глубокого агента; у агента чата и сабагента — нет (сегодняшнее условие пропускает любого вызывающего без сабагента, в том числе корень) — covers DD «Инструменты блокнота для модели»
- [x] 4. Описания инструментов перестают говорить «блокнот этого прогона» и подходят агенту чата и глубокому агенту; первая строка ответа каждой записи строится функцией из contracts, рядом — её разбор — covers KD-6, KD-7, DD «Строка документа в ответе записи»
- [x] 5. Документ корня беседы всегда отдаётся с `writing: false`; если загрузка истории уже поставила это правило, пункт только сверяет, что оно действует для любого документа корня — covers KD-7, DC-9

#### Proof Obligations
- AC-06.2, AC-06.3, DC-9 — `integration`, шаг тестов (Notes): область живёт в SQL дерева, сценарная модель.
- Разбор первой строки проверяет веб на карточке (часть `web`), отдельного теста нет.

#### Operational Verification
- В проходе конца части, платно, только оркестратор, Haiku, оценка < $0.05 на четыре коротких хода, цена — в Investigation Notes. Новая беседа главного чата. (A) «Создай документ "План встречи" из трёх пунктов» — в истории `tool_result` `notepad_create` начинается `Document <id>: План встречи`; `GET …/documents` — документ, `agentId` — id беседы, `writing: false`, `version: 1`. (B) «Добавь четвёртый пункт» — `version: 2`, `writer` — имя агента, предложения нет (AC-02.1). Затем `PUT` сотрудника (фаза 2 (A) на этом документе). (C) «Добавь пятый пункт» — `text` прежний, `proposal` есть (AC-02.2, AC-06.1 данные); ответ инструмента говорит о решении сотрудника. (D) После принятия (фаза 3 (C)) — «Добавь шестой пункт» — новое предложение для фазы 3 (D). Остановить на ходе, который начал повторять запись больше двух раз.

#### Investigation Notes
- Область: `NotepadScope` в `@overture-os/db` — `{ runId }` (глубокий агент и сабагент) или `{ rootId }` (корень: все беседы, чья задача в дереве). `findInRun`/`listRun` стали `findInNotepad(scope, id)`/`listNotepad(scope)` (тренер передаёт `{ runId }`). В инструментах `scopeOf(caller)`: `caller.root` → дерево, иначе запуск, как прежде; документ корня создаётся на `rootId`, автор версии 1 — сам корень. Список агента чата — в порядке создания, как у запуска (не `newestFirst` маршрута): тот же набор документов, что у `listInTree`, другой порядок; нужна строка `updated_at` строки для проверки записи, поэтому `findInTree` маршрута (там `updatedAt` — время версии) для записи не годится.
- Прошлые документы: `readsPast(caller)` = не корень и не сабагент; `findPast`/`past` берут `caller.agentId`.
- Список инструментов: `NOTEPAD_TOOLS_WITHOUT_PAST` экспортирован из `deep/deep-definition.ts` (бывший `SUBAGENT_NOTEPAD_TOOLS`), его же берёт `ChatAgent.kindTools`.
- Первая строка: `documentLine` и `parseDocumentLine` в `contracts/conversations/threads.ts`; веб пока читает своим регулярным выражением в `tool-fallback.aui.tsx` — перевод на `parseDocumentLine` за частью `web`.
- Пункт 5: правило уже стояло (`writing: conversationId !== rootId && …` в `toDocumentSummary`), обновлён только комментарий; в contracts уточнены описания `agentId` и `writing`.
- Существующие int-спеки с точным списком инструментов агента чата упадут в CI (Notes, «Входы для тестов»), локально не запускались.
- Files changed: `packages/contracts/src/conversations/threads.ts`, `packages/db/src/repositories/documents.repository.ts`, `packages/agents/src/tools/notepad/notepad-tools.ts`, `packages/agents/src/agent/{chat-agent,own-tools,tool-declaration.spec}.ts`, `packages/agents/src/deep/deep-definition.ts`, `packages/agents/src/training/{trainer,trainer-step,trainer-tools}.ts`, `apps/api/src/chat/threads/conversations.service.ts`
- Fix round (post-verification): сохранение, возврат и принятие сотрудника начинаются с одной условной записи строки `DocumentsRepository.touchAtVersion(id, expectedVersion)` (`UPDATE documents SET updated_at = now() WHERE id = ? AND current_version = ? RETURNING id`; нет строки → `changed`), она же блокирует строку; предложение и исходная версия возврата читаются уже под блокировкой. Так сохранение сотрудника и прямая запись агента больше не встают во взаимную блокировку (40P01), а принятие после параллельного отклонения отвечает 404 `PROPOSAL_NOT_FOUND`, а не 500. Отклонение осталось одной условной записью `clearProposal`. Удалены `markChanged`, `ON CONFLICT` в `insertVersion` (теперь `void`) и пара `advance`/`mustAdvance` (один `advance`, бросает при несдвинутом указателе). Порядок ошибок принятия: 409 версия раньше 404 предложения. `readOnly()` и вид беседы берут итог тестового прогона из одного `runSummary(threadId, ownerId, training, task)` (null — не тестовый прогон). Отказ после блокировки откатывает транзакция `apps/api`; строка спека «принятие без предложения» отмечена `locked`.
  Files changed: `packages/db/src/repositories/documents.repository.ts`, `packages/agents/src/tools/notepad/notepad-documents{,.spec}.ts`, `apps/api/src/chat/threads/conversations.service.ts`

## Notes

**Перед фазой 1 (оркестратор).** В целевых файлах могут лежать чужие незакоммиченные правки: `apps/api/src/chat/threads/conversations.service.ts`, `threads.controller.ts`, `apps/web/src/test/fixtures.ts`, `src/test/int/feed-widgets-web.int.test.tsx` и другие (`git status`). Коммит по списку путей унёс бы их с фазой. Фаза начинается, когда хозяин этих правок их закоммитил или подтвердил, что их можно взять; если целевой файл всё ещё несёт чужие правки, исполнитель останавливается и сообщает. Фаза 1 начинается, когда планы `composer-context/server` и `history-organisation/server` полностью отмечены и закоммичены: фаза переводит на версии их снимок упоминания, выгрузку и загрузку. Иначе оркестратор останавливается и сообщает — запуск раньше оставил бы этим частям столбец `documents.text`, которого больше нет.

**Схема.** Фазы 1 и 3 пересоздают миграции с нуля, как в коммите `31b80d9` (`0000_schema`, `0001_builtin_rows` и `meta/*` вместе): генерация разницы поверх старого снимка при удалённых и новых столбцах одной таблицы спрашивает «переименование или новый столбец», а исполнитель на вопросы не отвечает. Ручная миграция встроенных строк возвращается без изменений.

**Пересоздание баз и проход конца части (оркестратор, после фазы 4).** В тихой точке, без идущих исполнителей и тяжёлых команд:
1. `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop и create, `pnpm --filter api build`, `pnpm --filter api db:migrate`.
2. Вернуть из дампа пользователей, провайдеров, модели и права; после restore только данных выставить каждую последовательность (`setval`) по максимуму колонки.
3. `overture_os_test` — drop, create и `db:migrate` с `DATABASE_URL` на неё, после проверки `select current_database()`.
4. Operational Verification по порядку: фаза 4 (A, B), фаза 2 (A–H) на этом документе, фаза 4 (C), фаза 3 (A–C), фаза 4 (D), фаза 3 (D, E), фаза 1 (A–C). Для фазы 1 (B) — короткий прогон глубокого агента из главного чата (платно, оценка < $0.05; если не нужен — пропустить и отметить). Второй сотрудник — `identity:super-admin` с другим логином; `curl` под сеансом шлёт `Origin: http://localhost:3000`.
5. Документ и беседа этого прохода остаются на базе: часть `web` проверяет на них вкладку и карточку.

**Гейт после фазы 4.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы и int/e2e/verify локально не запускаются: их гоняет CI на PR.

**Факты для исполнителя** (подробности — `.temp/side_reserch/document-coediting-server-facts.md`).
- **Отказ в точке сохранения.** Внутрикоммитный вызов идёт в точке сохранения коммита шага, и она откатывается, только когда инструмент бросает (`tool-step.ts`, `closeInCommit`). Отказ, который инструмент возвращает результатом, оставляет всё записанное до него. Поэтому запись агента сначала проверяет и двигает `updated_at` строки (условный `UPDATE` берёт блокировку строки, и параллельный писатель после коммита первого видит новое время и получает отказ), и только потом вставляет версию и двигает указатель — или отказ бросается. Версия без указателя навсегда занимает номер N+1, и вставка `ON CONFLICT DO NOTHING` дальше отказывает каждому.
- **Внешний ключ указателя.** Указатель — составной ключ на «документ, номер» с NO ACTION, как `memories.current_version`; он пуст только внутри транзакции создания (сначала строка, затем версия 1, затем указатель). Конфликт номера — `ON CONFLICT DO NOTHING`, не ошибка ключа: ошибка оборвала бы транзакцию коммита шага.
- **Время.** `now()` — время начала транзакции: несколько записей одного шага получают одно `updated_at`, и проверка между ними проходит. Столбцы времени — `precision 3`, как сегодня.
- **Правило «только чтение».** Уже вычисляется для вида беседы: `conversations.service.ts`, `training: training !== undefined && run?.canSend !== true`. Маршрут берёт то же правило, не копию с другим условием.
- **Сигнал.** `signalConversation(this.signals, { ownerId, event })` внутри транзакции записи; образец — `ConversationsService.setNotificationLevel`.
- **Образец службы.** `MemoryRecords` (`packages/agents/src/tools/memory/memory-records.ts`): одна служба для инструментов и API, без транзакций; `apps/api` `MemoryService` оборачивает её в `db.transaction`. Коды ошибок документов — свои в `ThreadsErrorCodeSchema`, не коды библиотеки.
- **Область сегодня.** `runOf` отдаёт `agentId`, если вызывающий не сабагент; `notepad_read` берёт `findPast`, если `run.subagent === null` — у корня беседы оба условия ложно истинны. `ToolCaller.root` и `rootId` есть.
- **Чужие читатели** (собраны до этой фичи): снимок упоминания `composer-context` читает документ через `findInTree` и берёт `text`; выгрузка `history-organisation` читает документы дерева с текстом, загрузка вставляет строки документов корня. Найти их по вызовам `DocumentsRepository`. Тренер читает отчёт через `latestReport` и `findInRun`.
- **Имена кодов и событий** — только из DD; в вебе нет исчерпывающих `switch` по видам событий и кодам, новые значения сборку веба не ломают.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; сценарная модель — без платных вызовов; правила, доказанные unit-таблицей, не повторяются):
- Отказ без следа: две записи из параллельных шагов в один документ (напрямую и в предложение) — вторая получает отказ и повторяется, номера версий без пропусков, ни одна запись не потеряна (DC-4; `createLatch` и `latch` сценарного ответа в `@overture-os/agents/testing`).
- Гонка KD-2: агент прочитал документ до первой правки, сотрудник сохранил, агент пишет — отказ, на повторе — предложение.
- AC-02.5, Flow 4: продолжение прогона, чей отчёт правил сотрудник, доработка — предложением, прогон закончен с отчётом без напоминания.
- AC-02.4: прошлые документы, тренер, снимок упоминания и выгрузка при ждущем предложении — сохранённый текст.
- DC-1: беседа обучения и повтор — `readOnly`, 409 на четыре пишущих маршрута; тестовый прогон, который принимает сообщения, — пишет.
- DC-2, Invariant 5: событие `documents` на каждую операцию сотрудника, без него при отказе.
- AC-01.5, AC-04.4: второй сотрудник — 404 на все шесть маршрутов, документ и версии без изменений.
- AC-06.2, AC-06.3, DC-9: агент чата читает и меняет отчёт глубокого агента своей беседы; документ другой беседы того же сотрудника — «нет такого документа»; документ корня — `writing: false`.
- Загрузка истории: документ получает одну версию `created`.
- Существующие файлы, которые CI уронит: int-спеки с точным списком инструментов агента чата (`apps/api/test/agent-guidance-server.int.e2e-spec.ts`, `live-feed-server.int.e2e-spec.ts`, `schedules-search-memory-schedules.int.e2e-spec.ts` — проверить по `toolNames`), `apps/api/test/self-learning-notepad.int.e2e-spec.ts`, `packages/agents/test/{agent-platform-agents,custom-agents-runtime,deep-agents-agent-types,tool-output-shapes-core}.int.e2e-spec.ts`, `packages/db/test/migrations.e2e-spec.ts`.
