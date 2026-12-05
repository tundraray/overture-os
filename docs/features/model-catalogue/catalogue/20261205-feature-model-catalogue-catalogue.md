---
feature: model-catalogue
part: catalogue
design: design-catalogue.md
temporary: true
---

# Work Plan: Каталог моделей, загрузка у провайдера и выбор модели — catalogue

## Snapshot

**Overview.** План строит часть `catalogue` по `design-catalogue.md` (DD) в три фазы. Фаза 1 меняет данные и контракты разом: колонки `models`, семь уровней рассуждения вместо булевой отметки, создание моделей списком, новые поля списка моделей сотрудника, новые причины отказов во всех перечнях, посев, пересборку базовой миграции. В ней же `apps/web` и существующие int/e2e-спеки догоняют контракт, чтобы всё собиралось. После фазы 1 — СТОП: оркестратор пересоздаёт базы. Фаза 2 — правила отказов: вердикт модели и эмбеддингов, выбор модели беседы, модели по умолчанию, сохранение агента, старт, сбой шага. Фаза 3 — загрузка списка моделей провайдера. Подход — horizontal по зависимостям: каждая следующая фаза читает контракт фазы 1; фаза 3 от фазы 2 не зависит.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Колонка и поле `reasoning` удаляются без замены, тело создания — только список (DD §Part «Constraints»). Никаких защит сверх DD.
- **Тесты.** Unit — только из Proof Obligations, test-first. Новые int/e2e не пишутся и не заготавливаются (шаг тестов после проверки владельцем). Существующий int/e2e-спек, который ломает изменение фазы, правится в той же фазе: так, чтобы он собирался и не ждал удалённого поведения (Notes, «Что ломается»).
- **Конец фазы.** `lint` и `typecheck` тронутых пакетов (`pnpm --filter <пакет> lint|typecheck`) и `pnpm --filter <пакет> exec vitest run <тронутые unit-файлы>` — по одной тяжёлой команде за раз. Пакеты экспортируют `src`: сборка зависимостей перед typecheck не нужна. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Базы.** Исполнитель не трогает ни одну базу: никаких `db:migrate`, `psql`, `seed:access`, e2e-конфигов.
- **Git.** Исполнитель не коммитит. Оркестратор коммитит явным списком путей вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции; файл плана — через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана.

- **Does not change**: права на модели и квоты, цены и порог длинного контекста, окно модели, проверка подключения провайдера, выключение провайдера, копирование записи библиотеки; применение уровней, предела ответа и PDF в запросе вызова и `AGENT_MAX_OUTPUT_TOKENS` — часть `runtime`; новые экраны — часть `web` (DD §Part «Out of scope»).
- **Biggest risk**: семь уровней и новые причины отказов попадают во все исчерпывающие перечни сразу — `switch` и `Record` в `agents`, `api` и `web`, CHECK `conversations` и `code_calls`, литералы в спеках. Пропуск всплывёт красным typecheck посреди чужого пакета или CHECK-ом в базе после пересоздания. Встречает фаза 1: все значения перечней — в ней, до единственной пересборки миграции.
- **Open questions**: нет.
- **Design items no phase covers**: (1) дата отключения — владелец убрал её из фичи 2026-12-05; DD v1.1 её уже не содержит, в UXRD могут остаться её тексты (MC-4, MC-5) — не строить. (2) Integration и E2E доказательства — шаг тестов после проверки владельцем (Notes, «Входы для тестов»).

## Implementation Phases

### Phase 1: Данные и контракты каталога, создание списком, клиенты догоняют контракт
**Purpose**: у модели каталога есть новые поля и признак «включена»; модели создаются списком в одной транзакции; список моделей сотрудника несёт новые поля; все перечни знают семь уровней и новые причины; посев заводит модели с новыми полями; всё собирается.
**Change Category**: boundary-change

#### Target Files
- `packages/db/src/schema/models.ts`; `packages/db/src/migrations/**` — пересобирается (Notes, «Пересборка миграции»)
- `packages/contracts/src/access/access.ts` (+ `access.spec.ts`), `access/model-providers.ts` (`EmbeddingFailureReasonSchema`), `agents/agents.ts`, `agents/library.ts`, `conversations/threads.ts`
- `apps/api/src/access/rules/{catalogue-rules,model-rows,model-choice}.ts` и их спеки, `model-verdict.spec.ts`; `access.service.ts`, `admin-models.controller.ts`; `apps/api/src/library/tools/record-tools.ts` (`refusalOf`); `apps/api/src/cli/seed-access-cli.ts`
- `packages/agents/src/access-gate.ts`, `model/mastra-turn.ts`, `model/model-client.ts`, `model/embeddings/embeddings.ts`, `testing.ts`; исчерпывающие `switch` по причинам (`model-client.ts`); спеки с литералом вердикта (`model-client*.spec.ts`, `provider-rejection.spec.ts`, `access-gate.spec.ts`)
- `apps/web`: `features/admin/admin-api.ts`, `models/model-dialog.tsx`, `models/catalog-section.tsx`, `lib/form-rules.ts`, `features/chat/model-choice.ts`, `chat/thread/model-picker.tsx`, `features/admin/access-texts.ts`, `features/library/library-errors.ts`, `lib/agent-format.ts`, `lib/admin-errors.ts`, `i18n/translations/{ru,en}/*.json`; литералы в `src/test/fixtures.ts` и unit-тестах
- Существующие int/e2e — Notes, «Что ломается», фаза 1

#### Patterns
- `docs/code-system/patterns/model-capability-flag.md` — колонки, поля контрактов, правила каталога, аудит (extended, KD-1)
- `docs/code-system/patterns/repository-over-transaction.md` — создание списком в одной транзакции (extended, KD-3)

#### Contracts
- DD KD-1, KD-3, KD-6, KD-7; C3 «api — добавление моделей списком»; Flow 2 — implements
- DD §Contract Definitions: `POST`, `PATCH`, `GET /api/admin/models`, «Поля модели каталога», `MyModel`, «Уровни рассуждения» — reproduce exactly: имена полей, значения по умолчанию, nullable и смысл `null` в правке, пределы длины, предел размера списка, путь ошибки `models.<номер>.<поле>`, поле `model` у `MODEL_ID_TAKEN` и `MODEL_PROVIDER_INVALID`, порядок уровней
- DD §Contract Definitions — reproduce exactly: новые значения причин `model_disabled` и `tools_not_supported` во всех перечислениях, которые там названы (`MODEL_REFUSED`, `MODEL_DEFAULT_INVALID`, `RECORD_REJECTED`, `START_REFUSED` и исход `refused`, `failureReason`, `unavailableReason`, отказы `AccessGate.model` и `AccessGate.embedding`)
- DD §Data Model — reproduce exactly: колонки, типы, умолчания и проверки (без `shutdown_at`)
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md`, `ADR-0022-one-database-and-nestjs-modules.md`; `packages/db/CLAUDE.md` — две миграции
- `uxrd.md` MC-6 (названия уровней и тексты отказов), MC-7, MC-8 — reproduce exactly ru и en для текстов, которые появляются в этой фазе (Notes, «Решения плана», 2)

#### Work Items
- [x] 1. Контракты: `ReasoningLevelSchema` — семь уровней, `ModelReasoningLevelSchema` — шесть; поля модели каталога в строке, теле создания и теле правки, с отказом схемы на поле чата у модели эмбеддингов и на `main` у неё; тело создания — список `{ models }`; `MyModel` с новыми полями и без `reasoning`; новые причины во всех перечнях DD §Contract Definitions, а `model_disabled` — ещё в `EmbeddingFailureReason` — covers KD-1, KD-3, KD-4, KD-5, KD-6, §Contract Definitions, AC-03.2, AC-03.5, AC-05.3
- [x] 1a. Новые причины проходят насквозь там, где перечень исчерпывающий: инструменты записей главного чата переводят отказ сохранения `tools_not_supported` в отказ инструмента `tools_not_supported` с текстом «`<путь>: <модель>` — the model can't call tools; choose another model»; служба эмбеддингов отдаёт `model_disabled` своим сообщением (не «не настроена»), и её ответ о модели называет выключенную модель по умолчанию `model_disabled` — covers KD-4, KD-5, AC-04.5
- [x] 2. У `models` семь новых колонок с проверками по DD §Data Model, колонки `reasoning` нет; CHECK уровней `conversations` и причин `code_calls` принимают новые значения. Базовая миграция пересобрана по процедуре Notes; `0001_builtin_rows.sql` байт в байт прежний; повторный `db:generate` изменений не находит — covers §Data Model, §Part «Constraints»
- [x] 3. Правила каталога: значения по умолчанию у новой модели, у модели эмбеддингов поля чата пусты или `false`, уровни хранятся по возрастанию; слияние правки — `null` стирает предел ответа и описание, отсутствие оставляет прежнее; правка новых полей пишется в аудит — covers KD-1, C3 «добавление», AC-03.1, AC-03.3, AC-03.4, AC-03.6, AC-04.6, AC-05.2
- [x] 4. `POST /api/admin/models` добавляет список в одной транзакции: провайдер каждой модели проверяется, строка и запись аудита на модель, первая ошибка откатывает всё; повтор id внутри списка — `MODEL_ID_TAKEN`; ответ 201 — список в порядке тела — covers KD-3, Flow 2, AC-02.1 – AC-02.4
- [x] 5. `GET /api/access/models` отдаёт новые поля; выключенная модель остаётся в списке с `unavailableReason: 'model_disabled'` — covers KD-4, KD-6, §Contract `MyModel`, AC-04.2, AC-05.1
- [x] 6. Разрешающий вердикт `AccessGate.model` несёт `reasoningLevels` вместо `reasoning`, а также `pdfInput` и `maxOutputTokens`; `ModelClient` даёт вызову уровень беседы только модели с непустым списком уровней; тип уровня вызова — платформенный набор из семи. Доубль порта даёт новые поля. Выбор модели беседы отказывает уровню выше `off` у модели с пустым списком (`reasoning_not_supported`) — covers KD-1, §Contract «Внутри платформы», DD §Part «Out of scope» (одно правило вызова)
- [x] 7. `seed:access` шлёт модели списком из одной и задаёт моделям чата предел ответа, уровни, вызов инструментов и чтение PDF (Notes, «Решения плана», 3) — covers FR-07, AC-07.1
- [x] 8. `apps/web` собирается и работает на новом контракте: диалог модели шлёт список из одной модели и читает первую из ответа; отметка «умеет рассуждать» читается и пишется через `reasoningLevels` (Notes, «Решения плана», 1); меню беседы получает названия трёх новых уровней; новые причины получают тексты MC-6, MC-7, MC-8 — covers DD §Part «Out of scope» (правки `web` части `catalogue`)
- [x] 9. Существующие int/e2e-спеки из Notes, «Что ломается», фаза 1, собираются и шлют и ждут новый контракт — covers правило владельца «Тесты»

**СТОП после фазы 1: оркестратор пересоздаёт `overture_os` и `overture_os_test` (Notes, «Пересоздание баз»). Фаза 2 начинается только после этого.**

#### Proof Obligations
- AC-03.2, AC-03.5, AC-05.3, путь ошибки KD-3: `unit`, строки в `packages/contracts/src/access/access.spec.ts` над схемами тела создания и правки: предел 0 и 1.5, повтор уровня, уровень `off`, поле чата у эмбеддингов в создании и правке, `main` у эмбеддингов, пустой список и 1001 модель — отказ; ошибка в третьей модели даёт путь, начинающийся с `models.2`. Красная, если схема пропускает поле другого назначения или путь теряет номер модели.
- AC-03.1, AC-03.4, AC-04.6, правка: `unit`, строки в `catalogue-rules.spec.ts`: создание без полей даёт `toolCalling: true`, `pdfInput: false`, пустые уровни, `enabled: true`, `main: false`; уровни `high, low` сохраняются как `low, high`; правка `maxOutputTokens: null` стирает, правка без поля оставляет прежнее. Красная, если слияние идёт через `??` или уровни не упорядочены.
- `model-choice.spec.ts`: существующая строка `reasoning_not_supported` переводится на пустой список уровней; нового теста нет.
- AC-02.1 – AC-02.4, AC-05.1, AC-05.2, AC-07.1 — `integration`/OV, шаг тестов и проверка части (Notes).

#### Operational Verification
Проверка части (Notes), пункты 1 и 2.

#### Investigation Notes
- Проверка части, пункт 1 (2026-12-05, api на `overture_os`, `curl` с `Origin` под `ui-check`): список из двух, вторая с занятым id `anthropic/claude-haiku-5-5` — 409 `MODEL_ID_TAKEN` с `model`, первой (`anthropic/ov-check-a`) в базе нет; список из двух верных — 201, обе в `GET` с умолчаниями (включены, `toolCalling: true`, уровни пусты, `pdfInput: false`, не основные); эмбеддинги с `vision` — 400 `models.1.vision`; `PATCH maxOutputTokens: 1000` → `null` стирает. **Не проверено**: `PATCH main: true` у эмбеддингов — ни один провайдер dev-базы не берёт эмбеддинги (Anthropic — 422 `embeddings_not_supported`), модель эмбеддингов не создать. Пробные модели удалены.
- Пункт 2: `\d app.models` — семь новых колонок (`reasoning_levels`, `max_output_tokens`, `tool_calling`, `pdf_input`, `description`, `enabled`, `main`), колонки `reasoning` нет, CHECK `models_reasoning_levels_check` вида `<@ ARRAY[...]`. AC-07.1 по коду: `seed-access-cli.ts` шлёт список из одной модели с пределом 64 000, `low, medium, high`, вызовом инструментов и PDF и пропускает 409 `MODEL_ID_TAKEN`.

### Phase 2: Отказы выключенной модели и модели без вызова инструментов
**Purpose**: выключенную модель и модель без вызова инструментов отказывает вердикт на каждом вызове, выборе модели беседы и старте; модели по умолчанию и сохранение агента не принимают новую модель без вызова инструментов.
**Depends on**: Phase 1 — колонки `enabled`, `tool_calling` и причины в контрактах

#### Target Files
- `apps/api/src/access/rules/{model-verdict,model-choice,catalogue-rules}.ts` (+ спеки), `access.service.ts`
- `apps/api/src/library/records/save-rules.ts` (+ `save-rules.spec.ts`), `library-save.ts`, `library-records.ts`
- `packages/agents/src/start/resolve-start.ts`, `agent/step/step-common.ts`, `model/model-client.ts`; вердикт эмбеддингов — `AccessService.embedding` в `apps/api/src/access/access.service.ts`

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — `modelVerdict`, правило моделей по умолчанию, правило сохранения агента (extended, KD-4, KD-5)
- `docs/code-system/patterns/model-capability-flag.md` — отказ по отметке модели (extended)

#### Contracts
- DD KD-4, KD-5; C3 «api — вердикт модели при шаге агента и при выборе» (порядок проверок `modelVerdict`, два места выбора со своей проверкой); Flow 3 — implements
- DD §Contract Definitions — reproduce exactly: коды, статусы, `reason`, `model`, `values` и путь `model` у `PUT /api/admin/model-defaults`, `PUT /api/threads/:threadId/model`, сохранения агента, `START_REFUSED` и `refused`, `failureReason`; повторяемость обеих причин
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md` — проверка только через `AccessGate`

#### Work Items
- [x] 1. `modelVerdict` отказывает выключенной модели (`model_disabled`), затем модели без вызова инструментов (`tools_not_supported`) — оба раньше прав и квоты; вердикт эмбеддингов (`AccessService.embedding`) отказывает выключенной модели эмбеддингов по умолчанию — covers KD-4, KD-5, C3 «вердикт», AC-04.3, AC-04.5, AC-06.2, AC-03.6
- [x] 2. Отказ вердикта доходит до каждого пути с причиной: шаг агента — сбой с `failureReason` и аудитом `access_denied`, повторяемый; выбор модели беседы и первое сообщение — 409 `MODEL_REFUSED`; старт — `START_REFUSED` и исход `refused` с моделью — covers Flow 3, §Contract «Для части web», AC-04.3, AC-04.4, AC-06.2
- [x] 3. Модели по умолчанию: модель чата без вызова инструментов — 422 `MODEL_DEFAULT_INVALID` `tools_not_supported`; выключенная модель принимается — covers KD-5, AC-04.2, AC-06.1
- [x] 4. Сохранение агента и глубокого агента: новая модель записи без вызова инструментов — 422 `RECORD_REJECTED` `tools_not_supported` с путём `model`; модель прежней версии записи сохраняется; право роли на такую модель выдаётся как обычно — covers KD-5, AC-06.1, AC-06.2, AC-06.3

#### Proof Obligations
- AC-04.3, AC-04.5, AC-06.2 (вердикт): `unit`, строки в `model-verdict.spec.ts`: выключенная модель без права — `model_disabled`; включённая без инструментов — `tools_not_supported`; выключенная модель эмбеддингов по умолчанию — `model_disabled`; разрешение несёт уровни, предел и PDF строки. Красная, если отказ по свойству модели стоит после прав или разрешение теряет поле.
- AC-06.1 (модели по умолчанию), AC-04.2: `unit`, строки в `catalogue-rules.spec.ts` над `modelDefaultsRule`: чат без инструментов — `tools_not_supported`; выключенная — принята.
- AC-06.1, AC-06.2 (сохранение): `unit`, строки в `save-rules.spec.ts`: новая модель без инструментов — отказ; та же модель в прежней версии — принята. Красная, если правило отказывает уже стоявшей модели.
- AC-04.4, AC-06.3, проводка отказа в сбой, 409 и `START_REFUSED` — `integration`, шаг тестов (Notes).

#### Operational Verification
Проверка части (Notes), пункт 3.

#### Investigation Notes
- Вердикт эмбеддингов вынесен в чистую `embeddingVerdict` рядом с `modelVerdict` (`model-verdict.ts`); `AccessService.embedding` только читает строки и пишет лог.
- Старт сводил любой отказ вердикта к `model_not_allowed`: `resolve-start.ts` теперь передаёт причину вердикта как есть, только `no_models_allowed` даёт `model_not_allowed`. Строка в `resolve-start.spec.ts`.
- Шаг агента и выбор модели беседы правок не потребовали: `refusedResult` и `modelChoiceRefusal` уже несут причину вердикта; обе причины повторяемы (вне `UNRETRYABLE_REASONS`).
- Правило сохранения получает `toolLessModels` (модели чата каталога без вызова инструментов) в `SaveInput`, а не в `SaveChoices`: это факт каталога, одинаковый для сотрудника и администратора. Проверка идёт после `model_not_allowed`.
- Проверка части, пункт 3 (2026-12-05): `PATCH enabled: false` у `anthropic/ov-check-a` (с правом `ui-check`) — `GET /api/access/models` даёт строку с `unavailableReason: model_disabled`; `PUT /api/threads/:id/model` на неё — 409 `MODEL_REFUSED` `model_disabled`; `PUT /api/admin/model-defaults` с `anthropic/ov-check-b` (`toolCalling: false`) — 422 `MODEL_DEFAULT_INVALID` `tools_not_supported`, модели по умолчанию не изменились. Пробные модели и право удалены.
- Files changed: `apps/api/src/access/rules/{model-verdict,catalogue-rules}.ts` (+ спеки), `apps/api/src/access/access.service.ts`, `apps/api/src/library/records/{save-rules,library-save,library-records}.ts`, `save-rules.spec.ts`, `packages/agents/src/start/resolve-start.ts` (+ спек).

### Phase 3: Загрузка списка моделей провайдера
**Purpose**: администратор получает список моделей провайдера с полями, которые тот сообщил, и отметкой «уже в каталоге»; ничего не сохраняется.
**Depends on**: Phase 1 — поля модели каталога в контрактах

#### Target Files
- `packages/contracts/src/access/model-providers.ts` (+ спек) — `ProviderModel`, `ProviderModelsLoad`
- `packages/agents/src/model/providers/adapters.ts` (+ `adapters.spec.ts`), `provider-registry.ts`
- `apps/api/src/agents/admin-model-providers.controller.ts`; `apps/api/src/access/access.service.ts` — id моделей каталога провайдера

#### Patterns
- `docs/code-system/patterns/outbound-call.md` — запрос страницы и разбор по виду в адаптере (extended, KD-2)
- `docs/code-system/patterns/port-module-split.md`, `auth-boundary.md` — маршрут и отметка каталога (extended)
- Форма `ProviderModel` — new, KD-2 и DD §Building-block Inventory, без паттерна

#### Contracts
- DD KD-2; C3 «api — загрузка списка моделей», «Как адаптер читает список каждого вида»; Flow 1 — implements
- DD таблица «Как адаптер читает список каждого вида» — reproduce exactly: параметры страниц, источник каждого поля, правила по умолчанию, отбрасывание уровней и отрицательных цен, обрезка, перевод цены за токен в цену за миллион; строка «дата отключения» не строится (Snapshot)
- DD §Contract Definitions `GET /api/admin/model-providers/:name/models`, `ProviderModelsLoad`, `ProviderModel` — reproduce exactly: варианты `result`, предел `message`, порядок моделей, `null` несообщённого, 404 (без `shutdownAt`)
- PRD NFR-01, NFR-02; DD §Security Considerations — поля записи лога, один таймаут проверки на все страницы
- `docs/adr/ADR-0019-model-provider-registry-in-agents.md`, `ADR-0018-model-id-provider-prefix.md`

#### Work Items
- [x] 1. Адаптер каждого вида строит запрос страницы из запроса проверки и разбирает страницу в модели провайдера и курсор по таблице DD; 2xx, который не читается как список моделей, — `unreachable` с сообщением — covers KD-2, AC-01.3, AC-01.4, FR-01 (ответ не список)
- [x] 2. Реестр загружает все страницы под одним таймаутом проверки, раскладывает отказ правилом проверки, отдаёт модели новыми первыми, когда есть дата появления, и пишет одну запись лога (провайдер, исход, число моделей, длительность) без ключа и пути адреса — covers KD-2, Flow 1, AC-01.2, AC-01.5, NFR-01, NFR-02
- [x] 3. `GET /api/admin/model-providers/:name/models` под `@AdminOnly()`: 404 для незнакомого провайдера, отметка `inCatalogue` по id каталога этого провайдера; ничего не пишется ни в базу, ни в аудит — covers KD-2, Flow 1, AC-01.1, AC-01.6, AC-01.7

#### Proof Obligations
- AC-01.3, AC-01.4, разбор: `unit`, таблица в `adapters.spec.ts` по трём видам на одной странице-образце каждого: поля и `null` несообщённого, назначение `embedding` у Gemini с `embedContent`, отметки по умолчанию, отброшенный неизвестный уровень, отрицательная цена — `null`, цена за токен ×10⁶, обрезанные имя и описание. Красная, если несообщённое поле угадано или эмбеддинги приходят чатом.
- AC-01.2, AC-01.5, страницы и отказ: `unit`, строки в той же таблице с доублем `fetch`: две страницы Anthropic (`has_more`) и Gemini (`nextPageToken`) — модели обеих, Anthropic новыми первыми; 401 — `key_rejected`; 2xx с `{}` — `unreachable`; молчащий провайдер — `unreachable` по таймауту. Красная, если загрузка останавливается на первой странице или таймаут считается на страницу.
- AC-01.1, AC-01.6, AC-01.7, NFR-01 (лог) — `integration`/OV, шаг тестов и проверка части (Notes).

#### Operational Verification
Проверка части (Notes), пункты 4 и 5.

#### Investigation Notes
- `ProviderModelSchema` и `ProviderModelsLoadSchema` живут в `contracts/src/access/access.ts`, а не в `model-providers.ts`: `access.ts` уже импортирует `model-providers.ts`, а схеме нужны `ModelIdSchema` и уровни — обратный импорт дал бы цикл модулей. `MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH`, `MODEL_NAME_MAX_LENGTH`, `MODEL_DESCRIPTION_MAX_LENGTH` теперь экспортируются (обрезка в адаптере, предел сообщения в реестре).
- Чтение страниц — `packages/agents/src/model/providers/model-list.ts` (по функции на вид); адаптер получил `modelsPageRequest` (запрос проверки + параметры страницы) и `readModelsPage`. `loadProviderModels` в `provider-registry.ts` — один `AbortSignal.timeout` на все страницы; `checkProvider` и загрузка делят `refusalOf`/`unreachableOf`.
- Модель эмбеддингов Gemini приходит с пустыми полями чата и `toolCalling: false` — как правила каталога пишут их модели эмбеддингов; имя сохраняется.
- Цена за токен ×10⁶ округляется до 12 значащих цифр (`0.0000001` → `0.1`, а не `0.09999…`). Порядок «новые первыми» — только когда дата есть у каждой модели списка (Anthropic `created_at`, `openai_compatible` `created`), иначе порядок ответа.
- Уровни Anthropic: ключи `capabilities.effort.<уровень>.supported === true` (форма `CapabilitySupport` по документации Models API); без них `capabilities.thinking.supported` даёт `low, medium, high`.
- Отметку `inCatalogue` даёт `AccessService.modelIdsOfProvider` (фильтр каталога по колонке `provider`, без нового запроса в `packages/db`).
- Проверка части, пункт 4 (2026-12-05): `GET /api/admin/model-providers/anthropic/models` — `works`, 14 моделей новыми первыми, `inCatalogue: true` только у `claude-haiku-5-5`; `nope` — 404 `MODEL_PROVIDER_NOT_FOUND`; под сотрудником без ролей (`ov-employee`, создан для проверки и заблокирован после) — 403 `ADMIN_REQUIRED`, запроса к провайдеру нет (записи загрузки нет). В логе одна запись `model provider models load done` (`provider`, `result`, `models`, `outcome`, `durationMs`) — без ключа и адреса. Строк в `models` и аудите загрузка не добавила.
- Пункт 5: `capabilities` в ответе Anthropic есть — проверено через новый маршрут, отдельный прямой вызов не делался: у моделей пришли окно (1 000 000 у 4.6+ и 5.x, 200 000 у 4.5), предел ответа (128 000 / 64 000), уровни по `effort` (`low…max` у 4.7+ и 5.x, `low, medium, high, max` у 4.6, `low, medium, high` у 4.5), `toolCalling`, `vision`, `pdfInput` — `true`. Цены Anthropic не сообщает (`null`). Haiku 5.5: окно 1 000 000, ответ 128 000, `low, medium, high, xhigh, max`, vision и PDF.
- Files changed: `packages/contracts/src/access/{access,model-providers}.ts`, `packages/agents/src/model/providers/{adapters,model-list,provider-registry}.ts`, `adapters.spec.ts`, `apps/api/src/access/access.service.ts`, `apps/api/src/agents/admin-model-providers.controller.ts`.

## Notes

**Решения плана** (DD их не называет; работа идёт на них):
1. Диалог модели в `web` до части `web`: флажок «умеет рассуждать» отмечен при непустом `reasoningLevels`; включение флажка у модели без уровней шлёт `low, medium, high` (стандартный набор DD, таблица адаптеров), снятие — пустой список, без изменения флажка уровни не трогаются. Колонка каталога и меню беседы читают «рассуждает» как непустой список. Часть `web` заменяет это полем уровней MK-04.
2. Тексты `web`: три новых уровня в меню — названия MC-6; причины `model_disabled` и `tools_not_supported` — тексты MC-6 (отказ выбора), MC-7 (ошибка формы агента и моделей по умолчанию), MC-8 (сбой). Существующие названия уровней не переименовываются.
3. Посев: Haiku и Sonnet — предел ответа 64 000, уровни `low, medium, high`, вызов инструментов, PDF. Владелец сверяет числа со страницами моделей; сборку не блокирует.

**Факты для исполнителя.**
- `packages/db/src/schema/*` читает перечни `contracts` при `db:generate`: все значения перечней фазы 1 — до пересборки.
- `ModelRefusedReasonSchema` собирается из `AgentFailureReasonSchema.extract` и `ModelUnavailableReasonSchema.options`; `model_disabled` войдёт в обе — значение должно попасть в итоговый перечень один раз. `StartRefusedErrorSchema.reason` — `extract` из `ToolRefusalReasonSchema` (CHECK `code_calls_refusal_reason_check`).
- `mastra-turn.ts` держит свой `ReasoningLevel` из четырёх значений; `Sessions` передаёт в `ModelClient` уровень из `contracts`. Настройка AI SDK `reasoning` принимает `minimal` … `max` (`@ai-sdk/provider` 4.0.39).
- `modelUpdateRule` сливает отметки через `??`; nullable поле сливается через `=== undefined` (образец — `contextWindowTokens`). Ветка эмбеддингов тела создания — нестрогий `z.object`: отказ на поле чата нужен явным правилом (как у `contextWindowTokens`).
- `packages/db/test/migrations.e2e-spec.ts` сверяет CHECK вида `= ANY (ARRAY[...])` с перечнями через `toEqual`: CHECK уровней `models` в таком виде требует строки в этой карте; в виде `<@ ARRAY[...]` — нет.
- Ключи i18n `apps/web` типизированы (`src/i18n/next-intl.d.ts`); группы по причине (`providerNotStarting.<reason>`, `unavailable.<reason>`, `refusal`, `replyFailure`, `failureReason` в `errors.json`) потребуют ключей `model_disabled` и `tools_not_supported` в ru и en.
- `apps/api/tsconfig.json` без `include`: `apps/api/test/**` входит в typecheck `api`. `apps/web` typecheck включает `src/test/int/**`.
- `access-gate.spec.ts` собирает агента через `Object.assign`; доубль порта без новых полей падает во время теста, а не на typecheck.
- Проверка подключения Anthropic шлёт `anthropic-version: 2023-06-01` (`ANTHROPIC_VERSION` в `adapters.ts`).

**Что ломается в существующих int/e2e** (правит фаза, которая ломает; найти остальное — `rg` по `apps/api/test`, `packages/*/test`, `apps/web/src/test` на `reasoning: (true|false)`, `'/admin/models'`, `reasoningModels`, `CreateCatalogModelBody`):
- Фаза 1: `apps/api/test/support/access.ts` `addModel` — тело `{ models: [...] }`, ответ — список; `apps/api/test/model-providers-core.int.e2e-spec.ts` — строка проверки прав с телом `POST /admin/models` (около строки 687); `apps/api/test/enterprise-access-access.int.e2e-spec.ts` — ожидания `MyModel` с `reasoning: false` (строки около 1580–1870); `apps/web/src/test/fixtures.ts`, `src/test/int/model-providers-web.int.test.tsx`, `src/test/int/enterprise-access-admin.int.test.tsx` — литералы и MSW-ответы создания (список).
- Фаза 2: спек, где агент или беседа идёт на модели, созданной с `toolCalling: false`, — нет (по умолчанию `true`); `rg` по `tools_not_supported`, `model_disabled` — пусто до фазы.
- Фаза 3: не ломает.

**Пересборка миграции (фаза 1, пункт 2; по одной команде, в переднем плане).** Скопировать `packages/db/src/migrations/0001_builtin_rows.sql` в scratchpad. Удалить `packages/db/src/migrations/` целиком и положить `meta/_journal.json` с `version`, `dialect` и `entries: []` (как в прежнем журнале). `pnpm --filter @overture-os/db db:generate --name schema`, затем `pnpm --filter @overture-os/db exec drizzle-kit generate --custom --name builtin_rows`. В новый `0001_builtin_rows.sql` вернуть сохранённый текст без правок; `cmp` с копией — равны. Повторный `db:generate` — «No schema changes». Дифф `0000_schema.sql` против прежнего — только колонки `models`, их проверки и значения CHECK `conversations_*reasoning_check` и `code_calls_refusal_reason_check`.

**Пересоздание баз (оркестратор, после фазы 1).** В тихой точке, без идущих исполнителей и тяжёлых команд, по `packages/db/CLAUDE.md`: дамп `overture_os`, drop/create, `pnpm --filter api build`, `pnpm --filter api db:migrate`, data-only восстановление без встроенных строк, которые записала миграция; строки, указывающие на прежнюю встроенную роль (участники, права), — на id новой роли по имени; последовательности — по максимуму колонок. Таблица `models` восстанавливается явным списком колонок без `reasoning`: новые колонки берут умолчания (включена, вызов инструментов, уровни пусты). Тестовая `overture_os_test` — drop/create и migrate с `DATABASE_URL` на неё, `select current_database()` перед каждой командой.

**Проверка части (оркестратор, после фазы 3).**
1. `curl` с заголовком `Origin` под администратором разработки: `POST /api/admin/models` списком из двух моделей, вторая с занятым id — 409 с `model`, первой в каталоге нет; список из двух верных — 201, обе в `GET` с умолчаниями; поле чата у эмбеддингов — 400 с путём `models.N`; `PATCH` `maxOutputTokens: null` стирает; `PATCH` `main: true` у эмбеддингов — 400.
2. `psql` через `docker exec infra-postgres-1`, только чтение: `\d app.models`. AC-07.1 — по коду посева: восстановленные модели приходят без новых значений, а `seed:access` пропускает занятые id (409).
3. `PATCH enabled: false` у модели не по умолчанию: `GET /api/access/models` — строка с `model_disabled`; `PUT /api/threads/:id/model` на неё — 409 `model_disabled`; `PUT /api/admin/model-defaults` моделью чата без `toolCalling` — 422 `tools_not_supported`. Затем вернуть значения.
4. `GET /api/admin/model-providers/<anthropic>/models` — `works`, модели с `inCatalogue`; незнакомое имя — 404; под сотрудником — 403 `ADMIN_REQUIRED`; в логе api одна запись загрузки без ключа и пути. Ни одной новой строки в `models` и аудите.
5. **Только оркестратор, нужен ключ (проверка сборки, PRD Assumptions and Risks; DD §Risks).** Один вызов `GET https://api.anthropic.com/v1/models?limit=1` с `anthropic-version: 2023-06-01` и ключом провайдера: есть ли в ответе `capabilities`. Ключ не печатать и не логировать. Вызов бесплатный. Результат — строкой в Investigation Notes фазы 3; при отсутствии `capabilities` код не меняется (поля приходят пустыми по DD).
6. По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Int/e2e локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
7. Skill `browser-check`: диалог «Добавить модель» добавляет одну модель; флажок «умеет рассуждать» сохраняется и читается; меню модели беседы с новыми уровнями; три ширины, обе темы.

**Входы для тестов** (после проверки владельцем, в лимитах `integration-e2e-testing` на часть, без платных вызовов; правила unit-таблиц не повторяются):
- AC-02.1 – AC-02.3: список из трёх — все в каталоге и три `admin_change`; ошибка в одной — ни одной строки, ответ называет модель.
- AC-01.1, AC-01.6, AC-01.7: загрузка у сервера-образца — `inCatalogue`, ни строки в базе; не администратор — 403 до запроса к провайдеру.
- AC-04.3, AC-04.4, AC-06.2: шаг на выключенной модели и модели без инструментов — сбой с причиной и `access_denied`; после включения следующее сообщение идёт.
- AC-06.1, AC-06.3, `START_REFUSED`: сохранение агента, выбор беседы, старт — причины; право роли на модель без инструментов выдаётся.
- AC-05.1, AC-07.1: основные модели с описанием в списке сотрудника; посев на пустой базе.
