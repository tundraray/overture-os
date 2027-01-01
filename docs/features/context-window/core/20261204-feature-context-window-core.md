---
feature: context-window
part: core
design: design-core.md
temporary: true
---

# Work Plan: Окно модели и порог сжатия — core

## Snapshot

**Overview.** План строит часть `core` по `design-core.md` (DD) в две фазы. Фаза 1 — сервер: колонка `models.context_window_tokens`, поле `contextWindowTokens` в контрактах и правилах каталога, метод `AccessGate.contextWindow`, порог по окну в `BaseAgent.step` и удаление `AGENT_COMPACT_AT_TOKENS`. В ней же окна в посеве `seed:access` и пересборка базовой миграции. После фазы 1 оркестратор пересоздаёт базы. Фаза 2 — web: поле окна в диалоге модели (CW-01) и колонка окна в каталоге (CW-02). Подход — vertical slice по слою: фаза 2 читает контракт фазы 1.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Переменная удаляется целиком, без замены и без защит сверх DD (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только из Proof Obligations, test-first. Integration и E2E в фазах не пишутся и не заготавливаются. Существующие int/e2e-файлы правятся только так, чтобы пакет собирался (Notes, «Что сломается»).
- **Конец фазы.** `lint` и `typecheck` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза 1 меняет `@overture-os/contracts`, поэтому запускает ещё `pnpm --filter web typecheck` и чинит в `apps/web` только сборку. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Базы.** Исполнитель не трогает ни одну базу: никаких `db:migrate`, `psql`, `seed:access`, e2e-конфигов.
- **Общий checkout.** Параллельно может идти `trainer-continue` (фаза 3 сервера, часть `web`). Проверки — только по своим файлам; чужие изменения не трогать и не откатывать.
- **Git.** Исполнитель не коммитит. Оркестратор коммитит явным списком путей вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, добавлять через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана.

- **Does not change**: шаг сжатия, запрос сводки, правило пустой сводки, превью после переполнения; перенос выбора хода (`turn-context`); вердикт модели и `ModelClient`; `GET /api/access/models`; `AGENT_MAX_OUTPUT_TOKENS` (DD §Part, Out of scope).
- **Biggest risk**: порог от модели не того вызова. Если шаг прочтёт окно до переноса выбора хода или передаст шагам сжатия и модели другое число, чем то, по которому выбрал работу, смена модели (AC-02.3) и принудительное сжатие (KD-4) сломаются молча. Закрывает фаза 1, пункт 5: одно чтение окна после переноса выбора, один порог на весь шаг.
- **Open questions**: (1) окна моделей посева — плановое значение, владелец сверяет (Notes, «Решения плана», 3); сборку не блокирует.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes). Остальное покрыто.

## Implementation Phases

### Phase 1: Сервер — окно в каталоге, порог шага по окну, без переменной окружения
**Purpose**: администратор задаёт окно модели чата через API каталога; каждый шаг агента считает порог сжатия от окна модели своей беседы; `AGENT_COMPACT_AT_TOKENS` больше нет; посев заводит модели чата с окном.
**Change Category**: boundary-change

#### Target Files
- `packages/db/src/schema/models.ts`; `packages/db/src/migrations/` — пересобирается (Notes, «Пересборка миграций»)
- `packages/contracts/src/access/access.ts` — схемы создания, строки каталога и правки модели
- `apps/api/src/access/rules/catalogue-rules.ts` (+ `catalogue-rules.spec.ts`), `rules/model-rows.ts`, `access.service.ts`; литералы строк модели в `rules/model-choice.spec.ts`, `rules/model-verdict.spec.ts`
- `apps/api/src/cli/seed-access-cli.ts`; `apps/api/src/agents/agents.module.ts`; `apps/api/.env.example`
- `packages/agents/src/access-gate.ts`, `testing.ts` (`createAccessGateDouble`), `config.ts` (+ `config.spec.ts`), `agent/base-agent.ts`, `agent/step/compaction-step.ts`, `step/step-common.ts`, `step/model-step.ts`; новая unit-таблица правила порога рядом с `compaction-step.ts`; доубли в `access-gate.spec.ts`, `agent/tool-declaration.spec.ts`
- `apps/web`: только сборка — литерал `CatalogModel` в `src/test/fixtures.ts` и литералы в `src/test/int/model-providers-web.int.test.tsx` получают `contextWindowTokens: null`

#### Patterns
- `docs/code-system/patterns/model-capability-flag.md` — колонка, контракт, правила каталога (extended: целое nullable, до шага — методом порта, DD KD-1, KD-2)
- `docs/code-system/patterns/composition-root.md` — `AccessGate.contextWindow` в `AccessService` (extended)
- `docs/code-system/patterns/pure-decision.md` — правило порога и `compactionDue` (extended, KD-3)
- `docs/code-system/patterns/step-handler.md` — `BaseAgent.step` (extended)

#### Contracts
- DD KD-1 – KD-5; C3 «api — правка модели каталога» и «api — шаг агента выбирает сжатие»; Flow 1, Flow 2 — implements
- DD §Contract Definitions (`POST`, `PATCH`, `GET /api/admin/models`, `AccessGate.contextWindow`, «Поле модели чата», «Runtime settings») — reproduce exactly: где поле есть и где его нет, смысл `null` и отсутствия поля в правке, коды отказов, что отдаёт метод порта
- DD §Data Model — reproduce exactly: тип, nullable, проверка «больше нуля»
- DD KD-3 — reproduce exactly: доля и запасной порог (постоянные значения кода)
- PRD NFR-01 — поля записи лога шага сжатия
- `docs/features/runtime-fixes/design-steps.md` KD-5 — consumes: отметка переполнения и подъём `last_input_tokens`
- `docs/features/turn-context/design-server.md` KD-2 — consumes: перенос выбора хода до выбора работы
- `docs/adr/ADR-0004-agent-framework-packages.md`, `ADR-0015-access-gate-and-model-catalogue.md`, `ADR-0022-one-database-and-nestjs-modules.md`; `packages/db/CLAUDE.md` — две миграции

#### Work Items
- [x] 1. У `models` колонка окна по DD §Data Model. Базовая миграция пересобрана по процедуре Notes; встроенные строки не меняются, повторный `db:generate` изменений не находит — covers KD-1, §Data Model, §Part «Constraints»
- [x] 2. Контракт каталога: модель чата несёт `contextWindowTokens` в строке каталога (обязательное, nullable), в теле создания и в теле правки (необязательное, `null` стирает); правка с одним этим полем законна. Тело создания модели эмбеддингов с `contextWindowTokens` отклоняется схемой (Notes, «Факты»). Список моделей сотрудника поле не получает — covers KD-1, §Contract Definitions, AC-01.2, AC-01.4 (создание)
- [x] 3. Правила каталога в `apps/api`: окно — поле назначения «чат», правка модели эмбеддингов с ним получает прежний отказ «поле другого назначения». Слияние правки: число задаёт, `null` стирает, отсутствие оставляет прежнее. Строка переводится в модель каталога и обратно с окном; аудит пишет правку как любую — covers KD-1, Flow 2, AC-01.1, AC-01.3, AC-01.4 (правка), AC-03.1 (API)
- [x] 4. Порт `AccessGate.contextWindow(model)`: окно модели или `null` (окна нет или модели нет в каталоге), без прав и квот; реализует `AccessService` чтением строки по ключу. Доубль пакета получает опцию окон по модели, по умолчанию `null` — covers KD-2, §Contract Definitions `AccessGate.contextWindow`
- [x] 5. Чистое правило порога: 90% окна, без окна — 200 000 (Notes, «Решения плана», 1); `compactionDue` сравнивает с ним. `BaseAgent.step` читает окно один раз — после переноса выбора хода и только когда открытых вызовов нет, — считает порог по модели сессии и передаёт его шагам сжатия и модели; первое переполнение любого из них поднимает `last_input_tokens` до этого порога. Шаг инструментов окна не читает — covers KD-2, KD-3, KD-4, KD-5, Flow 1, AC-02.1 – AC-02.5
- [x] 6. Запись лога шага сжатия называет агента, беседу, модель, окно или его отсутствие и порог; предупреждение о переполнении пишет порог шага — covers NFR-01
- [x] 7. `AGENT_COMPACT_AT_TOKENS` удалена: схема и поле настроек пакета `agents`, строка в списке переменных `apps/api` и в `apps/api/.env.example`; доубли настроек в unit-спеках её не несут — covers KD-3, «Runtime settings»
- [x] 8. `seed:access` создаёт каждую модель чата с окном (Notes, «Решения плана», 3); у модели эмбеддингов окна нет — covers FR-04, AC-04.1

**СТОП после фазы 1: оркестратор пересоздаёт `overture_os` и тестовую базу (Notes, «Пересоздание баз»). Фаза 2 начинается только после этого.**

#### Proof Obligations
- KD-3, AC-02.1, AC-02.2: `unit`, новая таблица над правилом порога и `compactionDue`. Строки: окно 1000 — 899 не сжимает, 900 сжимает; окно 1001 — 900 не сжимает, 901 сжимает; окна нет — 199 999 не сжимает, 200 000 сжимает; `lastInputTokens` пуст — не сжимает. Красная, если порог берётся не от окна, запасной порог не 200 000 или порог дробный.
- AC-01.3, AC-01.4 (правка): `unit`, строки в `catalogue-rules.spec.ts` над `modelUpdateRule`: окно у модели эмбеддингов — отказ «поле другого назначения»; `null` стирает окно; поле без окна оставляет прежнее; число задаёт. Красная, если слияние через `??` не даёт стереть окно или эмбеддинги принимают окно.
- `config.spec.ts`, `access-gate.spec.ts`, `tool-declaration.spec.ts`: ожидание и доубли без `compactAtTokens`; агент `access-gate.spec.ts` получает порт с окном. Нового теста нет.
- AC-01.1, AC-01.2, AC-01.4 (создание), AC-02.3 – AC-02.5, KD-4, NFR-01, AC-04.1 — `integration`/OV, шаг тестов и проверка части (Notes).

#### Operational Verification
Проверка части (Notes), пункты 1 и 2: после пересоздания баз `POST` модели чата с окном 0 и `POST` модели эмбеддингов с `contextWindowTokens` — 400 `VALIDATION_FAILED`; `PATCH` модели эмбеддингов с окном — 400, строка не изменилась; `PATCH` модели чата `contextWindowTokens: null` — `GET` отдаёт `null`; `\d app.models` — колонка и проверка.

#### Investigation Notes
- Порог шага держит само `BaseAgent`: `step` читает окно один раз (после переноса выбора, без открытых вызовов) и кладёт `{ window, threshold }` в поле шага; геттер `compaction` отдаёт его шагам сжатия и модели (`overflowResult`, запись лога сжатия). Подписи `modelStep`/`compactionStep` не менялись, поэтому переопределения `Trainer` не тронуты. Прямой вызов `compactionStep`/`modelStep` без `step` и с переполнением или успешным сжатием бросит «threshold is used before the step chose its work».
- Порог считается целочисленно: `ceil(window * 9 / 10)`; `0.9 * 70` в float дал бы 64. Строка «окно 70» добавлена в таблицу.
- Тело создания: одна схема окна `int > 0 | null`, `optional` в создании и правке (`null` в создании = без окна, тип совместим с `modelColumnsOf(CatalogModel)`). Ветка эмбеддингов отклоняет поле через `contextWindowTokens: z.never().optional()`; проверено: эмбеддинги с 1000 и с `null` — отказ, чат с 0 и 1.5 — отказ.
- Миграции пересобраны по процедуре; `0001_builtin_rows.sql` совпадает с копией (`cmp`), повторный `db:generate` — «No schema changes»; дифф `0000_schema.sql` против прежнего — только колонка и CHECK `models_context_window_tokens_check`.
- Int/e2e спеки с `variables: { AGENT_COMPACT_AT_TOKENS }` не правились (Notes, «Что сломается»).
- Files changed: `packages/db/src/schema/models.ts`, `packages/db/src/migrations/**`, `packages/contracts/src/access/access.ts`, `apps/api/src/access/rules/{catalogue-rules.ts,catalogue-rules.spec.ts,model-rows.ts,model-verdict.spec.ts}`, `apps/api/src/access/access.service.ts`, `apps/api/src/cli/seed-access-cli.ts`, `apps/api/src/agents/agents.module.ts`, `apps/api/.env.example`, `packages/agents/src/{access-gate.ts,testing.ts,config.ts,config.spec.ts,access-gate.spec.ts}`, `packages/agents/src/agent/{base-agent.ts,tool-declaration.spec.ts}`, `packages/agents/src/agent/step/{compaction-step.ts,compaction-step.spec.ts,step-common.ts}`, `apps/web/src/test/fixtures.ts`, `apps/web/src/test/int/model-providers-web.int.test.tsx`

### Phase 2: Web — поле окна в диалоге модели и колонка в каталоге
**Purpose**: администратор вводит, меняет и стирает окно модели чата в диалоге и видит окна всех моделей в каталоге.
**Depends on**: Phase 1 — поле `contextWindowTokens` в контракте

#### Target Files
- `apps/web/src/features/admin/models/model-dialog.tsx`, `catalog-section.tsx`
- `apps/web/src/lib/form-rules.ts` (+ `form-rules.test.ts`) — значения и правила формы модели, разбор целого с разделителями групп
- `apps/web/src/i18n/translations/ru/admin.json`, `en/admin.json`

#### Patterns
- Разбор окна в форме модели — new, без паттерна (DD §Building-block Inventory: `parseDecimal` читает запятую как десятичный знак)

#### Contracts
- `docs/features/context-window/uxrd.md` CW-01 (место, ширина, ввод, значение, стирание, состояния), CW-02 (ячейки по назначению, вложенная строка длинных запросов), KD-1, KD-2, Alternative и Error Flows, Accessibility — implements
- UXRD §Content and Microcopy MC-1, MC-2 — reproduce exactly: ru и en тексты подписи, подсказки, ошибки, шапки и пустых значений
- `apps/storybook/src/controls/settings-form.stories.tsx` (вариант «Форма диалога»), `data-table.stories.tsx` — reproduce exactly
- DD C2 (абзац о `web`) и §Contract Definitions «Поле модели чата» — consumes: что уходит в теле создания и правки

#### Work Items
- [x] 1. Правило формы модели принимает окно: пусто — законно; целое больше нуля, в том числе с пробелом, запятой или точкой между группами по три цифры, читается как целое; любое другое значение — ошибка поля MC-1 — covers CW-01 «Ввод», AC-01.2
- [x] 2. Поле CW-01 в диалоге модели чата при создании и правке: место, ширина, цифровая клавиатура, подсказка и ошибка MC-1, значение сохранённой модели без пробелов. Смена назначения на «Эмбеддинги» убирает поле с введённым числом. Тело правки с пустым полем несёт `null`, тело создания без окна поля не несёт (Notes, «Решения плана», 2) — covers CW-01, AC-01.1, AC-01.3, AC-01.4
- [x] 3. Колонка CW-02 «Окно, токенов» между «Назначением» и «Входом»: число в формате языка интерфейса по правому краю, «не задано» без окна, «—» у эмбеддингов, пусто во вложенной строке — covers CW-02, AC-03.1, MC-2

#### Proof Obligations
- CW-01 «Ввод», AC-01.2: `unit`, строки в существующей таблице `form-rules.test.ts` над правилом формы модели: пусто — без ошибки; «200000», «200 000», «200,000», «200.000» — без ошибки и значение 200 000; «0», «-5», «1.5», «200,00», «2,000,0», «abc» — ошибка MC-1. Красная, если «200,000» даёт 200 или дробь проходит.
- AC-01.1, AC-01.3, AC-01.4 (диалог), AC-03.1 — web integration, шаг тестов (Notes).

#### Operational Verification
Проверка части (Notes), пункт 4: браузер, CW-01 и CW-02.

#### Investigation Notes
- Разбор окна — `parseGroupedInteger` в `form-rules.ts`: цифры подряд или группы по три с одним видом разделителя (пробел, запятая, точка); «200 000,000» (смешанные разделители) — ошибка. Строка добавлена в таблицу `form-rules.test.ts`. `parseDecimal` не тронут.
- Ошибка поля MC-1 — ключ `admin.field.contextWindowRule` каталога `errors` (en/ru `errors.json`): правила формы отдают ключи только этого каталога. Файлы `errors.json` в рабочем дереве уже изменены `trainer-continue`; добавлена одна строка после `dimensionsRule` — при коммите по путям учесть, что в файле изменения обеих фич.
- Подпись «(необязательно)» — новый ключ `admin.models.dialog.optional` (так каждый раздел держит свой). Поле шириной `w-32`; ошибка поля снимается вместе с остальными при смене назначения.
- Ячейка CW-02 «не задано» — `text-muted-foreground`; число — `format.number` в колонке `align: end` (табличные цифры дают стили таблицы).
- Files changed: `apps/web/src/lib/{form-rules.ts,form-rules.test.ts}`, `apps/web/src/features/admin/models/{model-dialog.tsx,catalog-section.tsx}`, `apps/web/src/i18n/translations/{en,ru}/{admin.json,errors.json}`

## Notes

**Решения плана** (DD их не называет; работа идёт на них):
1. Порог — целое: 90% окна с округлением вверх. Для целых входных токенов это то же правило «достигли 90%», а `last_input_tokens` — целая колонка, куда принудительное сжатие пишет порог.
2. Пустое поле окна в теле создания не передаётся: тело создания принимает поле как необязательное, и отсутствие однозначно значит «без окна».
3. Окна посева: 200 000 у обеих моделей чата посева (UXRD CW-02 показывает это число у Haiku). Владелец сверяет их со страницами моделей у провайдера (PRD, Undetermined Items).

**Пересборка миграций (фаза 1, пункт 1; по одной команде, в переднем плане).** База — рабочее дерево после `trainer-continue` (незакоммиченные `packages/db/src/migrations/*` с колонками `trainings`). Скопировать `packages/db/src/migrations/0001_builtin_rows.sql` в scratchpad. Удалить `packages/db/src/migrations/` целиком и положить пустой журнал `meta/_journal.json` (`entries: []`), без него `drizzle-kit generate` не стартует. Затем `pnpm --filter @overture-os/db db:generate --name schema` и `pnpm --filter @overture-os/db exec drizzle-kit generate --custom --name builtin_rows`. В новый `0001_builtin_rows.sql` вернуть сохранённый текст без правок; `cmp` с копией — файлы равны. Повторный `db:generate` — «No schema changes». В новом `0000_schema.sql` есть и колонки `trainings` от `trainer-continue`, и колонка `models`. Ни `db:migrate`, ни иная команда к базе не запускаются.

**Пересоздание баз (оркестратор, после фазы 1).** В тихой точке, без идущих исполнителей и тяжёлых команд; если `trainer-continue` ещё ждёт своего пересоздания, одно пересоздание покрывает обе фичи. Дамп `overture_os`, drop/create, `pnpm --filter api build`, `pnpm --filter api db:migrate`, вернуть пользователей, провайдеров, модели (список колонок явный: окно у них пусто) и права, выставить последовательности. Тестовая `overture_os_test` — drop/create и migrate с `DATABASE_URL` на неё, `select current_database()` перед любой командой. Строку `AGENT_COMPACT_AT_TOKENS` из локального `apps/api/.env` можно убрать: `apps/api` её больше не передаёт.

**Проверка части (оркестратор, после фазы 2).**
1. OV фазы 1 через `curl` с заголовком `Origin` под администратором разработки.
2. `psql` через `docker exec infra-postgres-1`, только чтение: `\d app.models`. AC-04.1 — только по коду посева: у каждой модели чата посева есть окно, у модели эмбеддингов нет. Восстановленные модели приходят без окна, а `seed:access` существующие модели пропускает (409), поэтому каталог после пересоздания окон посева не покажет; прогон посева на пустой базе — шаг тестов.
3. По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Int/e2e локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
4. Skill `browser-check`: диалог «Изменить» и «Добавить модель» (ввод «200,000» у одной модели чата, ошибка на «1.5», стирание окна у другой модели чата после того, как ей задано окно, смена назначения на «Эмбеддинги»), каталог — число, «не задано» и «—» одновременно; три ширины, обе темы.
5. Платный пункт (только оркестратор, оценка до и фактическая стоимость после, остановка при разгоне): окно Haiku 100 в панели, два коротких сообщения в беседу — второй ход начинается сжатием, в логе api запись шага сжатия с моделью, окном 100 и порогом 90; затем окно вернуть. Оценка — меньше $0,01.

**Факты для исполнителя.**
- Тело создания модели — `z.discriminatedUnion` по `purpose`; ветка эмбеддингов — нестрогий `z.object`, который молча отбрасывает лишние ключи. Отказ 400 на `contextWindowTokens` у эмбеддингов требует явного правила в схеме.
- `modelUpdateRule` сливает отметки через `??`; так окно нельзя стереть. Образец — слияние `longContext` (`=== undefined`). Списки `FIELDS_OF` и `UPDATE_FIELDS` и `refine` тела правки — три места, которые нужно дополнить вместе (pattern «Отметка модели каталога», Shape).
- `BaseAgent` сегодня не держит `AccessGate`: порт берётся новым свойством с явным токеном `ACCESS_GATE` (`packages/agents/CLAUDE.md`). Спеки, которые собирают агента через `Object.assign` (`access-gate.spec.ts` `agentOver`), должны передать порт, иначе шаг упадёт во время теста, а не на typecheck.
- Порог сегодня идёт из `this.config.compactAtTokens` в трёх местах: `compactionDue` в `BaseAgent.step`, `overflowResult` в `step-common.ts` (подъём счётчика и предупреждение), запись лога сжатия. Модель сессии после переноса выбора — `this.state.session.model`.
- `AccessService implements AccessGate`, `ACCESS_GATE` — `useExisting: AccessService` (`agents-ports.module.ts`).
- `parseAgentsConfig` отбрасывает незнакомые переменные: int-спеки, которые передают `AGENT_COMPACT_AT_TOKENS`, после фазы 1 собираются, но перестают сжимать по низкому порогу.
- Web: `parseDecimal` (`form-rules.ts`) читает запятую как десятичный знак; новый разбор целого не заменяет его. `ModelValues` и `modelRules` — в `form-rules.ts`, литерал `ModelValues` — в `form-rules.test.ts`.

**Что сломается в существующих int/e2e** (их чинит шаг тестов; в фазах — только сборка). Порог задают через опцию окон доубля `AccessGate` вместо `variables: { AGENT_COMPACT_AT_TOKENS }`: окно N даёт порог ⌈0,9·N⌉.
- `packages/agents/test/agent-harness-core.int.e2e-spec.ts` — INT-4 (`COMPACT_AT_TOKENS`, `variables` у строки 627)
- `packages/agents/test/agent-platform-agents.int.e2e-spec.ts` — INT-1 E (строка 1035)
- `packages/agents/test/deep-agents-agent-types.int.e2e-spec.ts` — строка 187
- `packages/agents/test/runtime-fixes-steps.int.e2e-spec.ts` — INT-3 (строка 650)
- `apps/web/src/test/int/model-providers-web.int.test.tsx` — литералы модели каталога; новых ожиданий поля и колонки пока нет.

**Входы для тестов** (после проверки владельцем, в лимитах `integration-e2e-testing` на часть, без платных вызовов; правила unit-таблиц не повторяются):
- AC-01.1 – AC-01.4: `POST`/`PATCH`/`GET /api/admin/models` — окно сохраняется и читается, неверное число и окно у эмбеддингов — 400 и строка не изменилась, `null` стирает, правка пишется в аудит.
- AC-04.1: `seed:access` на пустой базе — у моделей чата окно, у эмбеддингов нет.
- AC-02.3, KD-5: смена модели беседы на модель с меньшим окном — первый шаг хода сжимает на новой модели.
- AC-02.4: окно, изменённое между шагами, действует со следующего шага.
- AC-02.5: потомок и тренер считают порог от модели своей сессии.
- KD-4: первое переполнение поднимает `last_input_tokens` до порога модели шага, следующий шаг сжимает с превью.
- NFR-01: запись лога шага сжатия с моделью, окном и порогом.
- Web: диалог (ввод с разделителями, ошибка MC-1, стирание, эмбеддинги без поля) и колонка CW-02.
