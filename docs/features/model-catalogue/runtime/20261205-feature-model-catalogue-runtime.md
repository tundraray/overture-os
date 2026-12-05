---
feature: model-catalogue
part: runtime
design: design-runtime.md
temporary: true
---

# Work Plan: Каталог моделей, загрузка у провайдера и выбор модели — runtime

## Snapshot

**Overview.** План строит часть `runtime` по `design-runtime.md` (DD) в три фазы поверх собранной части `catalogue` (вердикт уже несёт `reasoningLevels`, `maxOutputTokens`, `pdfInput`). Фаза 1 — уровень: правило отправляемого уровня и `recommendedReasoningLevel` в `contracts`, уровень каждого вызова по правилу, стартовый уровень сессии, проверка выбора по списку уровней и правило выбора в вебе. Фаза 2 — запрос из вердикта: предел ответа модели вместо `AGENT_MAX_OUTPUT_TOKENS`, PDF по отметке модели, просьба Gemini вернуть рассуждение. Фаза 3 — поток и журнал: части рассуждения в событие `delta` с видом и строка журнала сбойного вызова с расходом провайдера. Подход — horizontal по зависимостям: фаза 2 берёт отправляемый уровень фазы 1 для `completeText`, фаза 3 меняет клиент хода, который фаза 2 уже трогала.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия: `AGENT_MAX_OUTPUT_TOKENS` удаляется без замены, событие `delta` меняет форму в один шаг (DD §Part «Constraints»). Никаких защит сверх DD.
- **Тесты.** Unit — только из Proof Obligations, test-first. Новые int/e2e не пишутся и не заготавливаются (Notes, «Входы для тестов»). Существующий спек (unit, int, e2e), который ломает фаза, правится в той же фазе: собирается и не ждёт удалённого поведения (Notes, «Что ломается»).
- **Конец фазы.** `pnpm --filter <пакет> lint`, `typecheck` тронутых пакетов и `pnpm --filter <пакет> exec vitest run <тронутые unit-файлы>` — по одной тяжёлой команде за раз. Пакеты экспортируют `src`: сборка зависимостей перед typecheck не нужна. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Базы и ключи.** Исполнитель не трогает ни одну базу (`db:migrate`, `psql`, `seed:access`, e2e-конфиги) и не делает ни одного вызова к настоящему провайдеру. Схема базы не меняется; если исполнитель всё же меняет `packages/db/src/schema/**` — СТОП, оркестратор пересоздаёт базы.
- **Git.** Исполнитель не коммитит. Оркестратор коммитит явным списком путей вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции; файл плана — через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана.

- **Does not change**: путь шага агента и его сбои, причина сбоя шага, учёт квот и месячного расхода, вердикт доступа и его отказы (тексты `model_disabled` и `tools_not_supported` в `modelRefusalMessage` уже есть от части `catalogue`), перевод уровня в поля провайдера (AI SDK), сжатие истории кроме уровня и предела его вызова, схема базы, экраны части `web` (DD §Part «Out of scope»).
- **Biggest risk**: `kimchi` может не передать `glm-5.3` поле `reasoning_effort`, и модель продолжит тратить предел ответа на рассуждение (DD §Risks). Кодом это не снимается; встречает проверка сборки B после фазы 3 (только оркестратор, платная).
- **Open questions**: нет.
- **Design items no phase covers**: (1) тексты отказов `model_disabled` и `tools_not_supported` для сбоя вызова (DD C3 «вызов модели») — уже построены частью `catalogue`. (2) Integration-доказательство FR-15 — шаг тестов после проверки владельцем (Notes, «Входы для тестов»). (3) Показ рассуждения по частям, подменю уровней и показ отправляемого уровня — часть `web`; до неё веб пропускает части рассуждения (Notes, «Решения плана», 1).

## Implementation Phases

### Phase 1: Уровень вызова, стартовый уровень сессии и проверка выбора
**Purpose**: каждый вызов модели уходит на уровне, который модель поддерживает; новая сессия получает рекомендуемый уровень или уровень родителя; выбор беседы принимает только уровни модели; веб шлёт только принимаемый выбор.
**Change Category**: boundary-change

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — правило отправляемого уровня и `recommendedReasoningLevel` в `contracts` (new, KD-1, KD-3); `modelChoiceRefusal` (extended, KD-7)
- `docs/code-system/patterns/model-capability-flag.md` — `ModelClient` берёт уровни из вердикта (extended, KD-1)

#### Contracts
- DD KD-1, KD-3, KD-7 (вторая половина — выбор уровня); Flow 3 — implements
- DD таблица «Как правило уровня выбирает уровень запроса» — reproduce exactly: каждая строка
- DD §Contract Definitions «Для части web»: `PUT /api/threads/:threadId/model`, `POST /api/threads/:threadId/messages` (первое сообщение), `recommendedReasoningLevel`, «Уровень беседы в представлении беседы» — reproduce exactly: условия принятия уровня, код и причина отказа, рекомендуемый уровень пустого и непустого списка
- DD §Security Considerations — поля записи лога вызова (запрошенный и отправленный уровни; текст рассуждения не пишется)
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md` — уровни модели `agents` читает только из вердикта `AccessGate.model`

#### Work Items
- [x] 1. В `contracts` есть правило отправляемого уровня (запрошенный уровень и уровни модели → уровень запроса или «без настройки») и `recommendedReasoningLevel`; обе функции экспортируются для `agents` и веба — covers KD-1, KD-3, AC-10.2, AC-10.3, AC-09.4
- [x] 2. `ModelClient` отправляет каждый вызов — шаг агента, сжатие, суждения тренера, `completeText` — на уровне по правилу из вердикта; части рассуждения прошлых ответов возвращаются провайдеру по отправляемому уровню; записи лога `call` и `completeText` называют запрошенный и отправленный уровни — covers KD-1, KD-3 (служебные вызовы), AC-10.1, AC-13.1, DD §Security
- [x] 3. Сессия создаётся с уровнем по KD-3: корень с заданным уровнем — с ним; корень без уровня — `recommendedReasoningLevel` по уровням модели сессии из вердикта (`off` при отказе вердикта); сабагент — хранимый уровень родителя, во всех путях `start_agent`, `start_deep_agent`, `task` и детях тренера. Корни обучения и прогона тренер создаёт с явным `off` — covers KD-3, AC-09.2, AC-12.1, AC-12.2, AC-12.3, AC-13.3
- [x] 4. Выбор модели беседы (`PUT` и первое сообщение) принимает уровень, если он есть у модели, или `off` у модели без уровней; иначе 409 `MODEL_REFUSED` `reasoning_not_supported`, выбор не меняется. Первое сообщение с `model` без `reasoning` создаёт беседу на рекомендуемом уровне модели — covers KD-7, Flow 3, AC-09.1, AC-09.2, AC-18.5 (серверная сторона)
- [x] 5. Веб при смене модели или уровня шлёт текущий уровень, если он есть у модели, иначе рекомендуемый уровень модели (`off` у модели без уровней) (Notes, «Решения плана», 2) — covers DD §Acceptance Criteria FR-09 (переключение модели), AC-09.3

#### Proof Obligations
- AC-10.1 (правило), AC-10.2, AC-10.3, AC-09.4, рекомендуемый уровень AC-09.2: `unit`, одна таблица в `packages/contracts` рядом с функциями: каждая строка таблицы DD «Как правило уровня…» плюс строки `recommendedReasoningLevel` — список с `medium`, список без `medium` (самый низкий), пустой (`off`). Красная, если `off` у рассуждающей модели уходит как `off`, если выбран уровень выше запрошенного при наличии ниже, или если рекомендуемый не `medium`.
- AC-09.1, AC-18.5 (сервер): `unit`, строки существующей таблицы `apps/api/src/access/rules/model-choice.spec.ts`: уровня нет у модели — отказ; `off` у рассуждающей — отказ; уровень модели — принят; `off` у модели без уровней — принят. Красная, если проверка идёт по «список не пуст», а не по членству.
- AC-09.3 (веб): `unit`, строки существующего `apps/web/src/features/chat/model-choice.test.ts`: уровень есть у новой модели — остаётся; нет — рекомендуемый; модель без уровней — `off`.
- AC-12.1, AC-10.1 (лог) — Operational Verification (Notes, «Проверка части», пункт 3). AC-12.2, AC-12.3, AC-13.3 — чтением кода на ревью: каждый путь `ensureSession` из Notes «Факты для исполнителя» берёт хранимый уровень родителя, а корни обучения и прогона тренера создаются с явным `off`.

#### Operational Verification
Проверка части (Notes), пункты 2 и 3.

#### Investigation Notes
- Правило — `sentReasoningLevel(requested, levels)` и `recommendedReasoningLevel(levels)` в `packages/contracts/src/access/access.ts`; «без настройки» — это `off` (как уже читает `mastra-turn.ts`). Уровни модели сортируются по порядку `ReasoningLevelSchema`, поэтому порядок в каталоге не важен.
- `completeText` пишет в лог `reasoning` (отправленный) и `requestedReasoning: 'off'`; фаза 2 берёт отправленный уровень оттуда же для выбора предела.
- `Sessions` получил `ACCESS_GATE` (`Pick<AccessGate, 'model'>`); сабагент берёт хранимый уровень родителя через `rows.find(parentId)`, `start.reasoning` у ребёнка игнорируется. Перезапуск ребёнка (`createChild`) идёт тем же путём.
- Первое сообщение с `model` без `reasoning`: `ConversationsService.send` берёт рекомендуемый уровень по вердикту `AccessService.model` (отказ → `off`, затем `checkChoice` отказывает своей причиной). Вердикт читается дважды (рекомендация и проверка) — сознательно, ради одного правила проверки.
- Веб: `choiceFor` оставляет уровень, если он есть у модели и не `off`, иначе `recommendedReasoningLevel`. Свежая беседа в `model-picker.tsx` всё ещё показывает `startModel` с `off` — показ уровня остаётся части `web`.
- Adjacent sweep: других мест, где выбор беседы или стартовый уровень ставят `off` при модели, нет (`rg "reasoning: 'off'"` — только сжатие, суждения тренера и корни тренера). Int/e2e-спеки используют модели без уровней — не ломаются.
- Operational Verification (пункты 2, 3) не выполнена исполнителем: нужен запущенный api на dev-базе и платный вызов — за оркестратором.
- Проверка части, пункт 2 (2026-12-05, api на `overture_os`, Haiku 5.5 с уровнями `low…max` через `PATCH`): `PUT /api/threads/:id/model` с `off` — 409 `MODEL_REFUSED` `reasoning_not_supported`; с `low` — 200; первое сообщение новой беседы с `model` без `reasoning` — беседа на `medium`, вызов `requestedReasoning: medium`. Так же первое сообщение с `reasoning: off` на модели с уровнями — 409 `reasoning_not_supported`: беседу на хранимом `off` для пункта 3 получили так — первое сообщение при пустых уровнях Haiku, затем уровни вернули.
- Пункт 3 (платно): шаг беседы с хранимым `off` после появления уровней — `model call answered` `requestedReasoning: off`, `reasoning: low`, `maxOutputTokens: 128000` (предел модели). Сабагент (`type: agent`) в том же сообщении — `requestedReasoning: off`, `reasoning: low`, как у родителя. `PATCH maxOutputTokens: null` → следующий вызов `maxOutputTokens: 16000`; предел вернули (128 000). Замечено: Haiku 5.5 при отправленном `off` (без настройки) всё равно прислал часть рассуждения (`reasoningParts: 1`).

Files changed: packages/contracts/src/access/access.ts, packages/contracts/src/access/access.spec.ts, packages/agents/src/model/model-client.ts, packages/agents/src/session/sessions.ts, packages/agents/src/operations/training-operations.ts, packages/agents/src/access-gate.spec.ts, apps/api/src/access/rules/model-choice.ts, apps/api/src/access/rules/model-choice.spec.ts, apps/api/src/chat/threads/conversations.service.ts, apps/web/src/features/chat/model-choice.ts, apps/web/src/features/chat/model-choice.test.ts

### Phase 2: Предел ответа, PDF и рассуждение Gemini из вердикта
**Purpose**: вызов ограничен пределом ответа модели, PDF уходит по отметке модели, Gemini возвращает текст рассуждения; переменной `AGENT_MAX_OUTPUT_TOKENS` нет.
**Depends on**: Phase 1 — отправляемый уровень (`completeText` выбирает предел по нему)

#### Patterns
- `docs/code-system/patterns/model-capability-flag.md` — предел ответа и `pdfInput` из вердикта (extended, KD-4, KD-7)

#### Contracts
- DD KD-2, KD-4, KD-7 (первая половина — PDF); Flow 1 — implements
- DD §Contract Definitions «Внутри платформы»: `ModelClient.completeText`, «Настройки пакета `agents`» — reproduce exactly
- PRD Constraints — reproduce exactly: постоянный предел для модели без предела (значение в коде пакета `agents`); DD KD-4 — reproduce exactly: ожидание заголовка
- `docs/adr/ADR-0019-model-provider-registry-in-agents.md` — опции запроса с рассуждением живут в адаптере вида

#### Work Items
- [x] 1. Шаг агента и сжатие идут с пределом ответа модели из вердикта, модель без предела — с постоянным пределом; `completeText` берёт предел модели (или постоянный), когда отправляемый уровень не `off`, иначе предел вызывающего; запись лога вызова называет предел — covers KD-4, AC-08.1, AC-08.2, AC-08.3, AC-13.2, DD §Security
- [x] 2. `AGENT_MAX_OUTPUT_TOKENS` нет ни в настройках пакета `agents`, ни в списке переменных `apps/api`, ни в `apps/api/.env.example`; `api` стартует без неё — covers KD-4, DD §Acceptance Criteria FR-08
- [x] 3. Заголовок беседы ждёт ответа модели до 30 секунд — covers KD-4, AC-13.2
- [x] 4. Правило доставки файлов отдаёт PDF целиком по `pdfInput` вердикта, иначе — строкой с именем, видом и размером; отметки PDF в адаптере вида нет, пределы размера остаются у адаптера — covers KD-7, AC-14.1, AC-14.2
- [x] 5. Адаптер вида даёт опции запроса с рассуждением (Gemini — просьба вернуть текст рассуждения, два других вида — ничего); клиент хода добавляет их только в вызов с уровнем — covers KD-2, AC-11.1

#### Proof Obligations
- Новых тестов нет. Существующие спеки, которые фаза ломает, правятся (Notes, «Что ломается», фаза 2).
- AC-08.1 – AC-08.3 — Operational Verification (Notes, «Проверка части», пункт 3); AC-13.2, AC-14.1, AC-14.2 — пункт 4; AC-11.1 — проверка сборки C (пункт 6); удаление переменной — пункт 1.

#### Operational Verification
Проверка части (Notes), пункты 1 и 4.

#### Investigation Notes
- Постоянный предел — `DEFAULT_MAX_OUTPUT_TOKENS = 16_000` в `model/model-client.ts` (не экспортируется); `outputLimitOf(verdict)` — единое место для `call` и `completeText`. `completeText` берёт предел модели, когда отправленный уровень не `off`. Записи `model call answered` и `model text completed` несут `maxOutputTokens`; `model call files resolved` — отметку `pdf`.
- PDF: `fileDeliveries` получает `FileModel { vision, pdf, limits }`; `pdf` — `verdict.pdfInput`, отметки в `FileThresholds` нет. Текст отказа модели — «this model does not read PDF».
- Gemini: `ProviderAdapter.reasoningOptions` — `{ google: { thinkingConfig: { includeThoughts: true } } }`, у двух других видов `null`; `mastra-turn.ts` кладёт их в `providerOptions` `agent.stream` только при уровне не `off`. `@ai-sdk/google` сливает `thinkingConfig` из опций с уровнем, который ставит сам (`resolveThinkingConfig`), если в опциях нет `thinkingBudget`/`thinkingLevel` — уровень не теряется. Поле `AgentTurnCall` не менялось, поэтому `mastra-turn.spec.ts` не тронут.
- Заголовок: `TITLE_TIMEOUT_MS = 30_000` в `title.service.ts`.
- Спеки: `config.spec.ts`, конструкторы `ModelClient` в четырёх спеках, строки PDF в `file-parts.spec.ts` (столбец отметок `{ vision, pdf }`). Int/e2e: `AGENT_MAX_OUTPUT_TOKENS`, PDF, `max_tokens` в папках тестов не встречаются — не ломаются.
- Operational Verification (пункты 1, 4) не выполнена исполнителем: нужен запущенный api и платный вызов — за оркестратором. Статически: `git grep AGENT_MAX_OUTPUT_TOKENS` вне `docs/` пусто.
- Проверка части, пункт 1 (частично, 2026-12-05): `rg AGENT_MAX_OUTPUT_TOKENS` вне `docs/` пусто, в `apps/api/.env` переменной нет, api стартовал. `pnpm turbo lint typecheck` и `pnpm knip` в этой проверке не запускались.
- Пункт 4 (платно): PDF на Haiku с `pdfInput: false` — шаг не упал, `model call files resolved` `pdf: false`, `delivery: pdf_not_accepted` (в плане названо `withheld`; значение в коде — `pdf_not_accepted`); после `pdfInput: true` — `delivery: bytes`, модель прочла кодовое слово. Заголовок новой беседы на рассуждающей Haiku написан моделью («Primary colour question» на «Name one primary colour…»), `model text completed` — `requestedReasoning: off`, `reasoning: low`, `maxOutputTokens: 128000`.

Files changed: packages/agents/src/config.ts, packages/agents/src/config.spec.ts, packages/agents/src/model/model-client.ts, packages/agents/src/model/file-parts.ts, packages/agents/src/model/file-parts.spec.ts, packages/agents/src/model/mastra-turn.ts, packages/agents/src/model/providers/adapters.ts, packages/agents/src/model/model-client.spec.ts, packages/agents/src/model/model-client-partial-text.spec.ts, packages/agents/src/model/provider-rejection.spec.ts, packages/agents/src/access-gate.spec.ts, apps/api/src/agents/agents.module.ts, apps/api/src/chat/threads/title.service.ts, apps/api/.env.example

### Phase 3: Части рассуждения в ленту и расход сбойного вызова
**Purpose**: текст рассуждения идёт в поток `GET /events` частями с видом, пока шаг идёт; сбойный вызов, о расходе которого сообщил провайдер, стоит в журнале затрат с этим расходом.
**Depends on**: Phase 2 — клиент хода с опциями рассуждения
**Change Category**: boundary-change

#### Contracts
- DD KD-5, KD-6; C3 «api — рассуждение по мере генерации»; Flow 1, Flow 2 — implements
- DD §Contract Definitions «Для части web», событие `delta` — reproduce exactly: поля `data`, значения `kind`, правило смещения по виду
- DD §Contract Definitions «Внутри платформы», `ON_TEXT_DELTA` — reproduce exactly: поле вида у `TextDelta`, сбой получателя только в лог
- DD KD-5 — reproduce exactly: три ветки выбора строки журнала (части рассуждения в ветке оценки не считаются)
- `docs/adr/ADR-0001-durable-runtime-owner.md` — части живут только в буфере; `docs/adr/ADR-0004-agent-framework-packages.md` — Mastra только в `agents`

#### Work Items
- [x] 1. Проверка сборки A (исполнитель, без ключа, доубль `fetch` как в `mastra-turn.spec.ts`, во временном файле): какие части полного потока Mastra несут рассуждение и текст; заканчивает ли Mastra ошибкой поток, где провайдер прислал только рассуждение, закончил по пределу и сообщил расход, и отдаёт ли `output.usage` этот расход после ошибки. Итог — строкой в Investigation Notes; временный файл удалить. Если Mastra не заканчивает такой поток ошибкой или `output.usage` после ошибки расхода не отдаёт — СТОП для пункта 5: не строить его обходом (сырой HTTP-ответ, свой разбор, оценка по частям рассуждения), вернуть итог проверки оркестратору, который отдаёт правку KD-5 `technical-designer`; пункты 2–4 строятся как написано — covers DD §Risks («расход после ошибки»)
- [x] 2. Клиент хода читает полный поток Mastra: части текста и части рассуждения идут каждая своему получателю по порядку; `textOf` и оценка сбойного вызова считают только текст ответа — covers KD-6, C3 «рассуждение», AC-11.2
- [x] 3. Часть несёт вид `text` или `reasoning` от `ModelClient` через `DeltaPublisher` (окно склейки на пару «агент и вид») и `LiveHub` до события `delta`; смещение каждого вида от нуля в каждом вызове; вызовы без публикации частей не публикуют ни один вид — covers KD-6, §Contract `delta`, `ON_TEXT_DELTA`, AC-11.2, AC-11.3
- [x] 4. Веб принимает новое событие `delta` и до части `web` отдаёт слушателям ленты только части `text` (Notes, «Решения плана», 1) — covers DD §Part «Constraints» (форма `delta` в один шаг)
- [x] 5. После ошибки клиент хода читает расход ответа и бросает ошибку вместе с ним, когда провайдер сообщил хотя бы один токен; `ModelClient` пишет строку журнала по трём веткам KD-5, причина сбоя шага разбирается по исходной ошибке, как сегодня; запись лога называет расход числами — covers KD-5, Flow 2, AC-15.1, AC-15.2

#### Proof Obligations
- AC-15.2 (части рассуждения не дают строки оценки): `unit`, одна строка существующей таблицы `packages/agents/src/model/model-client.spec.ts` («records a failed answer by its estimate»): только части рассуждения, затем сбой без расхода — строк журнала нет. Красная, если рассуждение считается начатым ответом.
- AC-15.1 — `integration`, шаг тестов (Notes, «Входы для тестов»).
- AC-11.2, AC-11.3 — Operational Verification (Notes, «Проверка части», пункт 5).

#### Operational Verification
Проверка части (Notes), пункты 5 и 6.

#### Investigation Notes
- Проверка сборки A (Mastra 1.85.0, доубль `fetch`, виды `anthropic` и `openai_compatible`; файл удалён): части полного потока — `text-delta` и `reasoning-delta` (`payload.text`). Поток «только рассуждение, конец по пределу, расход сообщён» Mastra заканчивает ошибкой `AGENT_STREAM_ERROR` («reached its maximum output length… no text or tool calls»), `output.error` задан, а `output.usage` после ошибки отдаёт расход провайдера (12/100). KD-5 подтверждён, пункт 5 построен как написано.
- Клиент хода читает `output.fullStream`; `StreamTurnOptions.onReasoning` необязателен (доубль хода в `testing.ts` не тронут). После ошибки клиент читает `output.usage` и, если провайдер сообщил хоть один токен, бросает `ReportedUsageError` (`cause` — исходная ошибка, `usage`); иначе исходную ошибку. `ModelClient.generate` разбирает причину и перебрасывает по `cause`; строка журнала — сообщённый расход, иначе оценка по `isBilled` (байты считаются только по частям текста), иначе нет. Лог: `failed model request recorded with reported usage` с числами и `estimated: false`.
- Вид части — `DeltaKindSchema`/`DeltaKind` в `contracts` (`chat.ts`), поле `kind` у `delta` и `TextDelta`. Окно `DeltaPublisher` — ключ `agentId:kind`; NOTIFY несёт `kind`, `LiveHub` проверяет его схемой. Веб (`live-store.ts`) отдаёт слушателям только `kind: 'text'`.
- Adjacent sweep: `deltaTargets` берёт только адрес — не меняется; int-спеки `agent-platform-chat` (`deltasOf` через `LiveEventSchema`) и `model-providers-core` (`textPartsOf`, фейк без рассуждения) не ломаются; веб-int получил `kind: 'text'` в трёх `emit`. Склейка разных видов одного агента отдельным тестом не покрыта — проверяет пункт 5 «Проверки части».
- Operational Verification (пункты 5, 6) не выполнена исполнителем: нужен запущенный api и платные вызовы — за оркестратором.
- Проверка части, пункт 5 (2026-12-05, платно): `curl -N` на `GET /api/events?watch=thread:<id>` во время шага на `low` — первая `delta` `kind: reasoning` (offset 0) пришла раньше первой `kind: text`; склеенные части рассуждения (119 символов) равны тексту рассуждения в истории беседы. Без `watch` поток `delta` не несёт — так по контракту. Шаг без частей рассуждения (`reasoningParts: 0`) шлёт только `text`.
- Пункт 6: **B не проверено** — в dev-базе нет провайдера `kimchi` (единственный провайдер — `anthropic`). **C не проверено** — ключа Gemini в dev-базе нет.
- Расход всей проверки обеих частей по `runtime_model_calls`: 11 вызовов, $0.0044. Haiku 5.5 оставлена с реальными значениями провайдера: уровни `low, medium, high, xhigh, max`, предел ответа 128 000, vision и PDF включены (было: уровней нет, предела нет, vision и PDF выключены); окно оставлено 200 000 (провайдер сообщает 1 000 000).

Files changed: packages/contracts/src/conversations/chat.ts, packages/agents/src/model/mastra-turn.ts, packages/agents/src/model/model-client.ts, packages/agents/src/model/model-client.spec.ts, apps/api/src/agents/delta-publisher.ts, apps/api/src/agents/delta-publisher.spec.ts, apps/api/src/chat/live/live-hub.ts, apps/web/src/lib/live/live-store.ts, apps/web/src/test/int/agent-platform-web.int.test.tsx

## Notes

**Решения плана** (DD их не называет; работа идёт на них):
1. До части `web` хранилище живого потока веба (`apps/web/src/lib/live/live-store.ts`, ветка `delta`) отдаёт слушателям только части `kind: 'text'`: сегодняшний черновик ленты одной строкой иначе дописал бы рассуждение в ответ. Часть `web` заменяет это черновиком из двух видов (design-web §«Черновик ленты»).
2. Правило выбора уровня в вебе (`choiceFor` в `apps/web/src/features/chat/model-choice.ts`) строится здесь, а не в части `web`: после фазы 1 сервер отказывает `off` у рассуждающей модели, и сегодняшнее правило (уровень беседы как есть) давало бы 409 при смене модели и в первом сообщении новой беседы. Правило — то, что описывает design-web KD-2; план части `web` его не повторяет. Пункт «выключено» в меню у рассуждающей модели до части `web` выбирает рекомендуемый уровень.
3. Перезапуск корня не передаёт уровень и по KD-3 получает рекомендуемый уровень модели; ребёнок при перезапуске — уровень родителя. Отдельной ветки нет.
4. Постоянный предел ответа живёт в пакете `agents` рядом с `ModelClient`, одним значением для `call` и `completeText`.

**Факты для исполнителя.**
- `ModelClient.call` сегодня шлёт уровень беседы при непустом списке уровней, иначе `off` (строка «A model without reasoning levels…»); `completeText` шлёт `'off'`; `withReasoningOf` решает возврат частей рассуждения по переданному уровню. Сжатие (`compaction-step.ts`) и суждения тренера (`trainer-step.ts`, `test-run-step.ts`) уже передают `'off'` — правило поднимает его само.
- `mastra-turn.ts` уже берёт `ReasoningLevel` из `contracts`; уровень уходит в `modelSettings.reasoning`, `off` — без настройки. Поток читается через `output.textStream`.
- `Sessions.ensureSession` (`packages/agents/src/session/sessions.ts`) пишет `start.reasoning ?? off`; у `Sessions` нет `ACCESS_GATE` — его надо внедрить. `access-gate.spec.ts` строит `new Sessions(sessionRows, systemClock)` — добавить аргумент. Пути создания: `createAgent` (`operations/operation-support.ts`) для корней, `startChild` (`tools/agents/start-child.ts`) для `start_agent`, `start_deep_agent` и детей тренера, `task-delegation.ts` для `task`. Корни тренера — `operations/training-operations.ts`, обучение и прогон (два вызова `createAgent` с `TRAINER_TASK_TYPE`); корень беседы из взятого прогона там же — обычная беседа, рекомендуемый уровень. Вердикт внутри `ensureSession` читается в транзакции вызывающего — так решает DD KD-3.
- Первое сообщение: `ConversationsService.send` (`apps/api/src/chat/threads/conversations.service.ts`) ставит `reasoning ?? 'off'` — это место меняется. Проверка выбора — `AccessService.modelChoice` → `modelChoiceRefusal`.
- `AGENT_MAX_OUTPUT_TOKENS`: `packages/agents/src/config.ts` (+ `config.spec.ts`), `apps/api/src/agents/agents.module.ts` (`AGENTS_VARIABLES`), `apps/api/.env.example`. `ModelClient` теряет `AGENTS_CONFIG` в конструкторе: позиционные конструкторы в `model-client.spec.ts`, `model-client-partial-text.spec.ts`, `provider-rejection.spec.ts`, `access-gate.spec.ts`. Заголовок — `TITLE_TIMEOUT_MS`, `TITLE_MAX_OUTPUT_TOKENS` в `apps/api/src/chat/threads/title.service.ts`.
- PDF: отметка `pdf` в `FileThresholds` (`model/file-parts.ts`) и в трёх адаптерах (`providers/adapters.ts`); `resolveFiles` получает её из `providerAdapter(kind).files`.
- Части: `TextDelta`, `deltaReceiver`, `holdingText`, `generate` (`streamedBytes`, `isBilled`) — в `model-client.ts`; `DeltaPublisher` (`apps/api/src/agents/delta-publisher.ts`, окно по `agentId`; часть со смещением 0 сбрасывает окно); `TextDeltaSchema` и `delta()` в `apps/api/src/chat/live/live-hub.ts`; `LiveEventSchema` в `packages/contracts/src/conversations/chat.ts`. Доубль хода `packages/agents/src/testing.ts` зовёт только `onText` — так и остаётся, если получатель рассуждения необязателен.
- Веб-тесты шлют события через `apps/web/src/test/live-source.ts`, `emit` типизирован по `LiveEvent`: обязательный `kind` ломает typecheck там, где `emit('delta', …)` без него.

**Что ломается в существующих спеках** (правит фаза, которая ломает; остальное — `rg` по `apps/api/test`, `packages/*/test`, `apps/web/src/test` и `*.spec.ts` на удалённые и переименованные имена):
- Фаза 1: `model-choice.spec.ts` (api), `model-choice.test.ts` (web), `access-gate.spec.ts` (`new Sessions`); строки `model-client*.spec.ts`, где модель с уровнями (`reasoningModels` в `testing.ts`) ждёт отправки `off`. Int/e2e: `rg reasoning` по папкам тестов — уровни сессий нигде не проверяются (на 2026-12-05).
- Фаза 2: `config.spec.ts` (строка предела), конструкторы `ModelClient` в четырёх спеках выше, `file-parts.spec.ts` и `adapters.spec.ts` (отметка `pdf`), `mastra-turn.spec.ts` при новом поле вызова. Int/e2e: `rg AGENT_MAX_OUTPUT_TOKENS` по папкам тестов — пусто (на 2026-12-05).
- Фаза 3: `delta-publisher.spec.ts` (`part()` без `kind`), строки `deltas` в `model-client.spec.ts`, `mastra-turn.spec.ts`; `apps/web/src/test/int/agent-platform-web.int.test.tsx` — три `live.emit('delta', …)` получают `kind: 'text'`. `apps/api/test/agent-platform-chat.int.e2e-spec.ts` (`deltasOf`, `toMatchObject`) и `packages/agents/test/model-providers-core.int.e2e-spec.ts` (`textPartsOf`; фейковый провайдер рассуждения не шлёт) — не ломаются, проверить чтением.

**Проверка части (оркестратор, после фазы 3; без строк в базе сверх обычного чата).**
1. По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`. `rg AGENT_MAX_OUTPUT_TOKENS` вне `docs/` — пусто; `api` стартует без переменной. Int/e2e локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
2. `curl` с заголовком `Origin` под сотрудником разработки: `PUT /api/threads/:id/model` с `off` на модели с уровнями — 409 `reasoning_not_supported`; с уровнем модели — 200; первое сообщение новой беседы с `model` без `reasoning` — беседа в представлении на рекомендуемом уровне. Модели с уровнями в dev-каталоге задать через `PATCH /api/admin/models/:id` и вернуть после.
3. **Только оркестратор, платно (Anthropic).** Одно сообщение беседы на модели с уровнями при уровне `off`: запись лога `model call answered` — `requestedReasoning: off`, `reasoning` — самый низкий уровень модели, предел — предел модели. Сообщение, где агент запускает сабагента: лог сабагента — уровень родителя. Затем `PATCH /api/admin/models/:id` с `maxOutputTokens: null` и ещё одно сообщение: лог называет постоянный предел (PRD Constraints) — новый предел действует со следующего вызова (AC-08.2, AC-08.3); предел вернуть. Оценка: три-четыре коротких вызова Haiku, меньше $0.05; фактическую стоимость назвать.
4. PDF: беседа с PDF на модели без `pdfInput` — шаг не падает, лог `model call files resolved` даёт `withheld`; с `pdfInput` — `bytes`. Заголовок новой беседы на рассуждающей модели пишет модель (не первые слова). Входит в вызовы пункта 3.
5. Во время шага пункта 3 на уровне `low`: `curl -N` на `GET /events` с `Origin` — события `delta` с `kind: 'reasoning'` раньше первого с `kind: 'text'`; после конца шага история несёт полный текст рассуждения.
6. **Проверки сборки, только оркестратор, нужен ключ** (DD §Risks; ключ не печатать и не логировать; остановить при неожиданном расходе): **B** — `glm-5.3` через `kimchi`: по одному короткому вызову на каждом уровне, который модель может принять (`low` … `max`), — меняется ли расход рассуждения и приходит ли текст ответа; принятые уровни записать модели через `PATCH` и строкой в Investigation Notes фазы 3. Если поле не доходит — поднять модели предел ответа (DD §Risks) и записать. Оценка — до семи вызовов, меньше $0.10. **C** — Gemini на `high`, если в dev-базе есть ключ Gemini: у ответа есть текст рассуждения (AC-11.1); без ключа — сказать, что не проверено.
7. Skill `browser-check`: беседа на рассуждающей модели отвечает; смена модели с модели без уровней на модель с уровнями проходит без отказа; ответ без строк рассуждения в черновике (до части `web`); три ширины, обе темы.

**Входы для тестов** (после проверки владельцем, в лимитах `integration-e2e-testing` на часть, без платных вызовов; правила unit-таблиц не повторяются):
- AC-15.1, одна integration-проверка на уровне журнала затрат (DD §Acceptance Criteria FR-15): настоящий Mastra и подменённый провайдер по HTTP (образец — `packages/agents/test/support/fake-provider.ts`) шлёт только рассуждение, заканчивает по пределу и сообщает расход; вызов заканчивается сбоем, а в журнале есть строка вызова с этим расходом по цене каталога, и месячный расход сотрудника её включает. Падает и при смене версии Mastra, где расход после ошибки недоступен (DD §Risks).
