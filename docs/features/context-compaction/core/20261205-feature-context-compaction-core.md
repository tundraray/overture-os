---
feature: context-compaction
part: core
design: design-core.md
temporary: true
---

# Work Plan: Надёжное сжатие истории — core

## Snapshot

**Overview.** План строит часть `core` по `design-core.md` (DD) в пять фаз. Фаза 1 кладёт контракты: событие и причину сбоя `compaction_failed`, поле `tailPreviewChars` записи сжатия, порт `contextLimits` и строку ленты. Фаза 2 меняет то, когда шаг сжимает и когда останавливается: оценка запроса с местом под ответ, одна функция выбора работы и пределы неудач. Фаза 3 даёт модели задачи, файлы и потомков сообщением состояния в каждом вызове и убирает их из текста сводки; фаза 4 — сводку по шести разделам с проверкой кодом; фаза 5 — хвост дословно. Подход — horizontal по зависимостям DD: каждая следующая фаза меняет то, что предыдущая уже собрала, и каждая оставляет шаг агента рабочим (Notes, «Решения плана»).

**Правила владельца для исполнителя:**
- **PoC.** Одна версия: `compactionDue`, подъём `last_input_tokens` при первом переполнении, `summaryTaskList`, `summaryFileList` и `contextWindow` удаляются без замены вместе со своими тестами (DD §Part «Constraints»). Никаких защит сверх DD.
- **Тесты.** Unit — только из Proof Obligations, test-first. Новые int/e2e не пишутся и не заготавливаются: они — шаг после проверки владельцем (Notes, «Входы для тестов»). Существующий спек (unit, int, e2e), который ломает фаза, правится в той же фазе: собирается и ждёт нового поведения, а не удалённого (Notes, «Что ломается»).
- **Конец фазы.** Только `pnpm --filter <пакет> lint`, `typecheck` тронутых пакетов и `pnpm --filter <пакет> exec vitest run <тронутые unit-файлы>` — по одной тяжёлой команде за раз. Quality-fixer и проверка в браузере после фазы не запускаются: проверка одна, после фазы 5 (Notes, «Проверка части»). Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются: их гоняет CI на PR.
- **Базы и ключи.** Исполнитель не трогает ни одну базу (`db:migrate`, `psql`, `seed:access`, e2e-конфиги) и не делает ни одного вызова к настоящему провайдеру. Схема базы не меняется; если исполнитель всё же меняет `packages/db/src/schema/**` или миграции — СТОП, это решение DD нарушено. Базу разработки `overture_os` пересоздаёт агент оркестратора после фазы 5 (Notes, «Пересоздание баз»); тесты и vitest никогда не идут против `overture_os`, тестовая база — `overture_os_test`.
- **Git.** Исполнитель не коммитит. Оркестратор коммитит явным списком путей вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции; файл плана — через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Образец `step-prompt-block.md` уже описывает сообщение состояния.

- **Does not change**: порог 90% окна и запасной порог, то, как адаптеры узнают переполнение, уровень рассуждения сводки (AC-02.6 уже выполняется), шаг инструментов, превью в вызове принудительного сжатия, `storeFromChars`, лента со всей историей, файл экспорта, поиск, схема базы и миграции (DD §Part «Out of scope»).
- **Biggest risk**: модель класса Haiku пропускает или переставляет заголовки, и беседы чаще кончаются сбоем `compaction_failed` (DD §Risks). Кодом его встречает фаза 4 (разбор прощает регистр, разметку и двоеточие), а меряет платная проверка части на Haiku.
- **Open questions**: нет.
- **Design items no phase covers**: (1) AC-02.6 — сводка уже идёт с уровнем `off`, который правило `model-catalogue` поднимает (DD §Part «Out of scope»). (2) AC-04.3 и AC-04.5 — инструменты по текущим правам и блок памяти уже собираются на каждом шаге и не меняются (DD Flow 3). (3) Integration-доказательства NFR-02, чтения истории после границы хвоста и сообщения состояния — шаг тестов после проверки владельцем (Notes, «Входы для тестов»).

## Implementation Phases

### Phase 1: Контракты, порт пределов модели и строка ленты
**Purpose**: в `contracts` есть событие и причина сбоя `compaction_failed` и поле `tailPreviewChars`; шаг читает окно и предел ответа одним методом порта; лента умеет показать неудачу сжатия и новую причину сбоя.
**Change Category**: boundary-change

#### Patterns
- `docs/code-system/patterns/composition-root.md` — `AccessGate` и `AccessService`: `contextWindow` становится `contextLimits` (extended, KD-3)
- `docs/code-system/patterns/interface-text.md` — строка-отметка `compaction_failed` в `EventLine` и тексты `ru`/`en` (extended)

#### Contracts
- DD §Contract Definitions: `AccessGate.contextLimits`, запись `compaction`, событие `compaction_failed`, причина сбоя `compaction_failed` — implements; reproduce exactly: значения перечислений (`compaction_failed`, `empty_summary`, `missing_sections`), поля записи и их смысл, `null` для незаданного значения и для модели не из каталога
- DD §Contract Definitions «Тексты ленты» — reproduce exactly: строки `ru` и `en`
- DD §Data Model — новых таблиц и колонок нет; меняются только наборы в `contracts`
- `docs/adr/ADR-0015-access-gate-and-model-catalogue.md` — каталог моделей доходит до `agents` только через `AccessGate`

#### Work Items
- [x] 1. Набор событий истории содержит `compaction_failed` с причиной `empty_summary` или `missing_sections`, набор причин сбоя агента — `compaction_failed`; ход с этой причиной можно повторить, как любой сбой не по квоте и не по отключённому сотруднику — covers DD §Contract Definitions, AC-05.2
- [x] 2. Запись `compaction` несёт обязательное `tailPreviewChars`; оба её автора — шаг сжатия и стенограмма унаследованной истории тренера — пишут `null` до фазы 5 (Notes, «Решения плана», 3) — covers DD §Data Model, KD-5
- [x] 3. Порт отдаёт окно и предел ответа модели одним методом `contextLimits`, `contextWindow` удалён; реализация в `AccessService` и тестовый двойник порта меняются в том же изменении; шаг пока берёт из него только окно — covers KD-3, DD §Contract Definitions
- [x] 4. Лента показывает событие `compaction_failed` строкой-отметкой того же вида, что «История сжата для модели», а сбой с причиной `compaction_failed` — своим текстом, на русском и английском — covers DD §Contract Definitions «Тексты ленты», AC-05.1, AC-05.2

#### Proof Obligations
- Новых unit-тестов нет: значения перечислений, форма порта и тексты по Test Selection не проверяются, а метод порта только читает два поля строки каталога. Тексты ленты — Проверка части (Notes), пункт 5.

#### Investigation Notes
- Запись `compaction` описана двумя схемами: API — `HistoryEntrySchema` в `packages/contracts/src/conversations/chat.ts`, хранимая — `HistoryContentSchemas.compaction` в `packages/agents/src/session/history-entries.ts`; `tailPreviewChars` добавлен в обе (целое ≥ 1 или `null`).
- Причина неудачи — отдельный набор `CompactionFailureReasonSchema` (`empty_summary`, `missing_sections`) рядом с `HistoryEventSchema`; поле `reason` события остаётся строкой, фаза 2 пишет туда значение набора. `isRetryable` менять не пришлось: `compaction_failed` не в списке неповторяемых.
- Порт: `AccessGate.contextLimits(model)` → `ContextLimits { contextWindowTokens, maxOutputTokens }` (тип экспортирован из `@overture-os/agents`); двойник — опция `contextLimits` вместо `contextWindows`, её же пробрасывает `agentsHarness`. Четыре int-спека передают `maxOutputTokens: null` — маленький предел ответа под `CONTEXT_WINDOW` ставит фаза 2, когда шаг начнёт его читать.
- Лента: `compaction_failed` — третье событие-отметка `MarkEvent` в `event-line.tsx` (иконка `ArchiveXIcon`); причина сбоя идёт общим путём `failureReasonText` по ключу `errors.failureReason.compaction_failed`.
- Импорт файла экспорта со старой записью `compaction` (без `tailPreviewChars`) теперь не проходит схему — так же, как старые строки базы (Решения плана, 4).
- Files changed: packages/contracts/src/agents/agents.ts, packages/contracts/src/conversations/chat.ts, packages/agents/src/access-gate.ts, packages/agents/src/index.ts, packages/agents/src/testing.ts, packages/agents/src/agent/base-agent.ts, packages/agents/src/agent/step/compaction-step.ts, packages/agents/src/training/trainer.ts, packages/agents/src/session/history-entries.ts, packages/agents/src/model/provider-messages.spec.ts, packages/agents/src/model/provider-messages-preview.spec.ts, packages/agents/test/support/agentsHarness.ts, packages/agents/test/agent-harness-core.int.e2e-spec.ts, packages/agents/test/agent-platform-agents.int.e2e-spec.ts, packages/agents/test/deep-agents-agent-types.int.e2e-spec.ts, packages/agents/test/runtime-fixes-steps.int.e2e-spec.ts, apps/api/src/access/access.service.ts, apps/web/src/features/chat/cards/event-line.tsx, apps/web/src/features/chat/feed/to-feed.test.ts, apps/web/src/i18n/translations/{ru,en}/agents.json, apps/web/src/i18n/translations/{ru,en}/errors.json

### Phase 2: Выбор работы шага по оценке запроса и пределы неудач
**Purpose**: шаг решает о сжатии до вызова по оценке запроса с местом под ответ, выбирает одну из трёх работ одной функцией, а пустая сводка становится видимой неудачей с пределом.
**Depends on**: Phase 1 — порт `contextLimits`, событие и причина `compaction_failed`
**Change Category**: state-change

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — правило выбора работы шага, заменяет `compactionDue` (extended, KD-1); оценка запроса (KD-2)
- `docs/code-system/patterns/step-handler.md` — `BaseAgent.step` и шаг сжатия (extended)

#### Contracts
- DD KD-1, KD-2, KD-3, KD-7; §Design «Как шаг выбирает работу» — implements: порядок четырёх вопросов и исход каждого
- DD Flow 1, Flow 2 и текст под ними — implements: что пишет коммит сжатия, неудачи и сбоя; судьба `last_input_tokens`; коммит сжатия, успешного и неудачного, снимает отметку переполнения (DD KD-1, Flow 1)
- DD §Contract Definitions «Причина сбоя `compaction_failed`» — reproduce exactly: когда ставится `compaction_failed`, а когда `context_overflow`
- [context-window/design-core.md](../../context-window/design-core.md) KD-3, KD-5 — consumes: порог и момент чтения пределов
- [model-catalogue/design-runtime.md](../../model-catalogue/design-runtime.md) KD-4 — consumes: постоянный предел ответа `ModelClient`
- DD §Security Considerations «Sensitive Data Handling» и PRD NFR-01 — поля записи лога решения; текст сводки не пишется

#### Work Items
- [x] 1. Шаг оценивает запрос по KD-2: счёт провайдера за прошлый вызов плюс оценка по байтам всего, что история получила после него, и записей, которые добавит сам шаг; без счёта — оценка по байтам всей истории, которую прочтёт модель. К оценке прибавляется место под ответ: предел модели из `contextLimits`, без него — постоянный предел `ModelClient`, взятый из его единственного правила — covers KD-2, KD-3, AC-01.3, AC-01.4
- [x] 2. Работу шага без открытых вызовов выбирает одна чистая функция по оценке, порогу, отметке переполнения и трём фактам истории модели после последнего ответа модели и последнего сжатия; исходы — вызов модели, сжатие, сбой — в порядке вопросов DD; пределы читаются после переноса выбора хода, как сегодня — covers KD-1, AC-01.1, AC-01.2, AC-01.5, AC-01.6, AC-05.1, AC-06.1
- [x] 3. `compactionDue` и подъём `last_input_tokens` до порога при первом переполнении удалены; отметка переполнения сама ведёт к принудительному сжатию, а коммит сжатия — успешного и неудачного — её снимает, так что стоящая отметка всегда значит переполнение после последнего сжатия; превью хвоста после сжатия держит `tailPreviewChars` (DD Flow 1) — covers KD-1, DD §Part «Constraints», AC-06.1, AC-06.3
- [x] 4. Исход «сбой» — сжатие было, ответа модели после него нет, а запрос снова у порога или стоит отметка — заканчивает агента причиной `context_overflow` без вызова сводки и модели — covers KD-7, AC-05.3, AC-06.3
- [x] 5. Пустая сводка — неудача сжатия: событие `compaction_failed` с причиной `empty_summary`, история не сжата, продолжение и доставленные сообщения записаны, `last_input_tokens` не меняется. Третья неудача подряд — счёт по событиям после последней записи сжатия — и любая неудача принудительного сжатия пишут событие и заканчивают агента причиной `compaction_failed` — covers KD-7, Flow 2, AC-05.1, AC-05.2, AC-05.4, AC-06.2
- [x] 6. Переполнение вызова сводки без отметки ставит отметку, и следующий шаг идёт к принудительному сжатию; другая ошибка провайдера заканчивает ход, как сегодня — covers Flow 1, AC-05.5
- [x] 7. Каждое решение шага о сжатии пишет запись лога с полями NFR-01: агент, беседа, модель, окно или его отсутствие, оценка, место под ответ, порог, исход; неудача — с причиной и номером неудачи подряд, без текста сводки — covers NFR-01, DD §AC FR-01, DD §Security

#### Proof Obligations
- AC-01.1, AC-01.2, AC-05.1 (следующий шаг на всей истории), AC-05.3, AC-06.3, принудительное сжатие по отметке: `unit`, одна таблица функции выбора — строка на каждую ветку диаграммы DD: сжатие без ответа и запрос у порога → сбой; сжатие без ответа и отметка (переполнение после сжатия) → сбой; сжатие без ответа, отметки нет, запрос ниже порога → вызов модели (так идёт шаг после успешного принудительного сжатия); отметка без сжатия после неё → сжатие при оценке ниже порога; оценка на единицу ниже порога → вызов модели; ровно порог → сжатие; неудача после последнего ответа → вызов модели. Красная, если ветка переставлена, если отметка не ведёт к сжатию или если второе сжатие подряд разрешено.
- AC-01.3, AC-01.4, KD-2: `unit`, таблица оценки запроса и порога, которая заменяет таблицу `compactionDue` в существующем `compaction-step.spec.ts` (строки порога остаются): со счётом провайдера и новыми записями; без счёта после сжатия; место под ответ — предел модели; предел не задан — постоянный предел `ModelClient`; окна нет — запасной порог. Красная, если место под ответ не прибавлено, если новые записи не посчитаны или если без счёта оценка равна нулю.
- AC-05.2, AC-05.4, AC-06.2: `unit`, таблица исхода неудачи (неудач после последней записи сжатия, принудительное ли сжатие → только событие или событие и сбой): 0 и 1 → событие; 2 → сбой; неудачи до последнего сжатия не считаются; принудительное с 0 → сбой. Красная, если счёт не обнуляется успешным сжатием или принудительное получает вторую попытку.
- AC-05.5 — существующая строка `runtime-fixes-steps.int.e2e-spec.ts`, исправленная в этой фазе (Notes, «Что ломается»); новой проверки нет.
- AC-01.5, AC-01.6 — чтением кода на ревью: пределы читаются в общем `BaseAgent.step` после переноса выбора хода, один путь для всех видов агента.
- NFR-01 — Проверка части (Notes), пункт 4.

#### Operational Verification
Проверка части (Notes), пункт 4 — после фазы 5.

#### Investigation Notes
- Правила — `packages/agents/src/agent/rules/compaction-rules.ts`: `compactionThreshold` (перенесён из `compaction-step.ts`), `historyFacts` (три факта по своим записям агента: сжатие без ответа после него, неудача после последнего ответа, число неудач после последнего сжатия), `requestEstimate`, `stepWork` (`'model' | 'compaction' | 'overflow'`), `compactionFailureOutcome`. Таблицы — `compaction-rules.spec.ts`; `compaction-step.spec.ts` удалён (его строки порога перешли в новый файл).
- Оценка: при счёте провайдера байты считаются с последней записи `model_answer` включительно (сам ответ прошлого вызова в его счёт не входил); байты записи — `JSON.stringify(content)`, как в журнале затрат. В оценку идут история родителя форка, свои записи, записи продолжения и доставленные сообщения; доставленные шаг читает `entriesOf` ещё раз в `BaseAgent.step` (второе чтение тех же сессий потомков на шаг — сознательно, без смены сигнатур `modelStep`/`compactionStep`). Место под ответ — `outputLimitOf` из `model-client.ts` (теперь экспортирован) над `contextLimits`.
- `BaseAgent.compaction` теперь `CompactionInput` (окно, порог, место под ответ, оценка, факты); шаг сжатия берёт из него счёт неудач и поля лога. Решение пишется записью `compaction decision` (агент, беседа, модель, окно, `lastInputTokens`, оценка, место под ответ, порог, отметка, факты, исход); неудача — `compaction failed: the summary was not taken` с `reason`, `failureInARow`, `forced`, `endsAgent`, без текста сводки.
- Исход `overflow` — `overflowAfterCompaction` в `compaction-step.ts`: продолжение и доставленные сообщения, затем `failed context_overflow`, без вызова. Неудача сжатия пишет: продолжение, событие `compaction_failed`, доставленные сообщения (порядок как у успеха); снимает отметку, `lastInputTokens` не трогает. Успешный коммит тоже снимает отметку. `overflowResult` больше не поднимает `lastInputTokens` и не читает порог.
- Модель видит событие неудачи строкой `[event] compaction_failed: empty_summary` (общий путь событий сборщика), как видит `compacted`.
- Int-спеки: в четырёх спеках с маленьким окном задан `maxOutputTokens` (100, в `runtime-fixes-steps` окно 50 000 и предел 1 000 — там сжатие только по отметке); `runtime-fixes-steps` INT-3 ждёт `lastInputTokens` = `DEFAULT_USAGE.inputTokens` при отметке, строка B1 кончается сбоем следующим шагом без вызова (число вызовов то же); `agent-harness-core` INT-4 ждёт событие `compaction_failed empty_summary` в истории и во входе третьего вызова и новую запись лога. Локально не запускались (CI).
- Files changed: packages/agents/src/agent/rules/compaction-rules.ts, packages/agents/src/agent/rules/compaction-rules.spec.ts, packages/agents/src/agent/step/compaction-step.spec.ts (deleted), packages/agents/src/agent/base-agent.ts, packages/agents/src/agent/step/compaction-step.ts, packages/agents/src/agent/step/step-common.ts, packages/agents/src/agent/step/model-step.ts, packages/agents/src/model/model-client.ts, packages/agents/test/runtime-fixes-steps.int.e2e-spec.ts, packages/agents/test/agent-harness-core.int.e2e-spec.ts, packages/agents/test/agent-platform-agents.int.e2e-spec.ts, packages/agents/test/deep-agents-agent-types.int.e2e-spec.ts

### Phase 3: Сообщение состояния в каждом вызове модели
**Purpose**: задачи, файлы и потомки агента приходят модели в каждом вызове из своих источников, а не из текста сводки.
**Depends on**: Phase 2 — оценка запроса, в которую входит сообщение состояния

#### Patterns
- `docs/code-system/patterns/step-prompt-block.md` — сообщение состояния последним сообщением вызова; снимок потомков общий с `list_agents` (extended, KD-6)

#### Contracts
- DD KD-6; Flow 3 и текст под ним — implements: состав, место в вызове, конверт данных, нет сообщения при трёх пустых списках, в историю и ленту не пишется
- DD §Security Considerations «Input Validation» — строки задач, имена файлов и описания потомков экранируются, как любые данные конверта

#### Work Items
- [x] 1. Каждый вызов шага модели кончается сообщением состояния: текущий список задач сессии, файлы агента и беседы, потомки агента с их статусом — в конверте данных; если все три списка пусты, сообщения нет; в историю, ленту, поиск и файл экспорта оно не попадает — covers KD-6, AC-04.1, AC-04.2, AC-04.4
- [x] 2. Снимок потомков для сообщения состояния и для `list_agents` берётся из одного места — covers KD-6
- [x] 3. Сообщение состояния входит в оценку запроса как запись, которую добавит шаг — covers KD-2, DD §Risks «Много потомков или файлов»
- [x] 4. Сводка больше не получает дописанных списков задач и файлов; код дописывания удалён — covers KD-6, DD §AC FR-04

#### Proof Obligations
- AC-04.1, AC-04.2, AC-04.4 (содержание): `unit`, одна таблица текста сообщения состояния: три пустых списка → сообщения нет; закрытая и открытая задача — каждая со своим статусом; файлы; работающий и закончивший потомок; разделитель конверта в названии задачи экранирован. Красная, если закрытая задача показана открытой, если при пустых списках идёт пустое сообщение или если разделитель не экранирован.
- То, что сообщение читается заново на каждом шаге и стоит последним в вызове, — integration после проверки владельцем (Notes, «Входы для тестов») и Проверка части, пункт 4.

#### Investigation Notes
- Сообщение состояния — `packages/agents/src/agent/step/state-message.ts`: `stateMessageText` (чистая, таблица — `state-message.spec.ts`) и `readStateMessage` (задачи `sessionTaskRows.list`, файлы `files.listOfAgent`, потомки `agentsSnapshot`). Строка платформы `STATE_HEADING` перед конвертом `your current state` с автором `agent model`; разделы без пустых списков; строки задач — `taskLine` (`task_list`), файлов — `fileLine` (`agent-files.ts`, заменил `summaryFileList`). Отдельный файл, как `skill-block.ts` и `turn-context.ts`; образец `step-prompt-block.md` называет Reference `step-common.ts` — строку Reference стоит поправить владельцу образца.
- Снимок потомков — `agentsSnapshot` в `tools/agents/agent-control-tools.ts`; `list_agents` теперь только зовёт его.
- Только шаг модели кончается сообщением состояния; вызов сводки его не получает. Оценка: `requestEstimate` получил обязательное поле `stateMessage`, байты считаются всегда (счёт провайдера держал прошлое сообщение — небольшая переоценка). `BaseAgent.step` читает сообщение для оценки, `runModelStep` читает его ещё раз для вызова — как второе чтение доставленных в фазе 2, без смены сигнатур (`access-gate.spec.ts` зовёт `modelStep` напрямую).
- Двойник модели (`testing.ts`): `withoutStateMessage` (экспортирован) отрезает сообщение состояния с конца вызова; `RecordedModelCall.messages` и сценарии видят историю, сам текст — в новом поле `RecordedModelCall.state`. Поэтому ожидания `inputLines` в int-спеках не меняются; двойники в `apps/api/test/custom-agents-runtime` и `data-model-agents` берут «последнее сообщение» без него; `withPrompts` в `packages/agents/test/custom-agents-runtime` берёт промпт из `call.instructions` (карта по массиву сообщений ломалась на отрезанном массиве). `deep-agents-agent-types` строка B: сводка без списка, `calls[3].state` держит список, `calls[2].state` — `null`. Локально не запускались (CI).
- Files changed: packages/agents/src/agent/step/state-message.ts (new), packages/agents/src/agent/step/state-message.spec.ts (new), packages/agents/src/agent/step/model-step.ts, packages/agents/src/agent/step/compaction-step.ts, packages/agents/src/agent/base-agent.ts, packages/agents/src/agent/rules/compaction-rules.ts, packages/agents/src/agent/rules/compaction-rules.spec.ts, packages/agents/src/tools/agents/agent-control-tools.ts, packages/agents/src/files/agent-files.ts, packages/agents/src/tools/task-list/task-list-rules.ts, packages/agents/src/testing.ts, packages/agents/test/custom-agents-runtime.int.e2e-spec.ts, packages/agents/test/deep-agents-agent-types.int.e2e-spec.ts, apps/api/test/custom-agents-runtime.int.e2e-spec.ts, apps/api/test/data-model-agents.int.e2e-spec.ts

### Phase 4: Сводка по шести разделам
**Purpose**: модель пишет сводку под шестью постоянными заголовками, код её проверяет и собирает заново, а негодная по разделам сводка идёт путём неудачи из фазы 2.
**Depends on**: Phase 2 — путь неудачи сжатия и событие `compaction_failed`

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — разбор сводки по заголовкам (new, KD-4)
- `docs/code-system/patterns/step-handler.md` — шаг сжатия (extended)

#### Contracts
- DD KD-4 — implements: что просьба называет, как разбор находит заголовки, когда сводка негодна
- DD §Contract Definitions «Запись `compaction`» — reproduce exactly: шесть заголовков, их порядок и написание, `None.` под пустым разделом
- DD §Acceptance Criteria FR-02 — implements: строка платформы перед конвертом сводки
- DD §Security Considerations «Input Validation», PRD NFR-02 — текст из конверта данных не идёт в цель и ограничения

#### Work Items
- [x] 1. Просьба о сводке называет шесть заголовков по-английски в порядке DD и что писать под каждым; цель и ограничения берутся только из задачи, сообщений сотрудника и, у потомка, сообщений родителя; текст из результатов инструментов, страниц и документов идёт только в сделанное и источники вместе со своим источником; источники называют, откуда взят каждый факт — covers KD-4, AC-02.2, AC-02.3, AC-02.4, AC-02.5, NFR-02
- [x] 2. Чистая функция разбирает текст сводки: заголовки — отдельные строки, без учёта регистра, знаков разметки и двоеточия; пустой текст — неудача `empty_summary`, нет заголовка или он не на месте — `missing_sections`; годная сводка собирается заново с точными заголовками и `None.` под пустым разделом, и в запись `compaction` идёт собранный текст — covers KD-4, AC-02.1
- [x] 3. Сводка без раздела идёт тем же путём неудачи, что пустая, с причиной `missing_sections`; запись лога неудачи называет отсутствующие заголовки, но не текст сводки — covers KD-7, AC-05.1, AC-06.2, NFR-01
- [x] 4. Модель читает сводку в конверте данных, а перед конвертом стоит строка платформы: это её собственная сводка прежней части беседы, и ограничения и договорённости из неё действуют — covers DD §AC FR-02

#### Proof Obligations
- AC-02.1, KD-4: `unit`, одна таблица разбора и сборки: точные заголовки; заголовки строчными; `## Goal:` и `**Goal**`; пустой раздел → `None.`; нет раздела → `missing_sections`; два раздела переставлены → `missing_sections`; пустой и пробельный текст → `empty_summary`; слово заголовка внутри строки текста заголовком не считается. Ожидаемые тексты — литералы. Красная, если разметка делает годную сводку негодной, если перестановка проходит или если собранная сводка теряет `None.`.
- NFR-02, AC-02.3 — integration после проверки владельцем (Notes, «Входы для тестов»): только он видит настоящий запрос сводки.
- AC-02.2, AC-02.4, AC-02.5 зависят от того, как модель следует просьбе — Проверка части, пункт 4 (чтение сводки).

#### Investigation Notes
- Разбор — `summaryCheck` в `packages/agents/src/agent/rules/summary-sections.ts` (рядом `SUMMARY_SECTIONS`), таблица — `summary-sections.spec.ts`. Заголовки ищутся по порядку: строка, которая после снятия `#*_` и обратных кавычек, двоеточия в конце и регистра равна следующему ожидаемому заголовку, открывает раздел; иначе строка — текст текущего раздела, текст до первого заголовка отбрасывается. `missingSections` — заголовок, не найденный на своём месте, и все после него (при перестановке называются и те, что есть, но не на месте). Собранная сводка: заголовок строкой, под ним текст или `None.`, разделы через пустую строку.
- Просьба — `COMPACTION_REQUEST` в `compaction-step.ts`, строится из `SUMMARY_SECTIONS` и `SECTION_GUIDE`; лог неудачи получил поле `missingSections` (пусто для `empty_summary`).
- Строка платформы — `SUMMARY_HEADING` в `provider-messages.ts`, стоит перед конвертом сводки в том же сообщении. Она же стоит перед стенограммой тренера (та же запись `compaction`), хотя стенограмма не сводка самой модели — DD строит обе одним сборщиком.
- Для int-спеков `@overture-os/agents/testing` реэкспортирует `COMPACTION_REQUEST`, `SUMMARY_HEADING` и даёт `scriptedSummary(done)` — сводку под шестью заголовками, которую шаг хранит без изменений; локальные копии старой просьбы удалены. `apps/api/test/create-and-test-run` ждёт строку платформы перед конвертом стенограммы. Локально не запускались (CI).
- Files changed: packages/agents/src/agent/rules/summary-sections.ts (new), packages/agents/src/agent/rules/summary-sections.spec.ts (new), packages/agents/src/agent/step/compaction-step.ts, packages/agents/src/model/provider-messages.ts, packages/agents/src/model/provider-messages.spec.ts, packages/agents/src/model/provider-messages-preview.spec.ts, packages/agents/src/testing.ts, packages/agents/test/agent-platform-agents.int.e2e-spec.ts, packages/agents/test/agent-harness-core.int.e2e-spec.ts, packages/agents/test/deep-agents-agent-types.int.e2e-spec.ts, packages/agents/test/runtime-fixes-steps.int.e2e-spec.ts, apps/api/test/create-and-test-run.int.e2e-spec.ts

### Phase 5: Хвост последних шагов дословно
**Purpose**: после сжатия модель видит последние целые шаги дословно, а сводка покрывает только историю до границы хвоста.
**Depends on**: Phase 4 — шаг сжатия со сводкой по разделам; Phase 1 — поле `tailPreviewChars`

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — правило границы хвоста (new, KD-5)
- `docs/code-system/patterns/repository-over-transaction.md` — чтение истории шага `visible` начинается после границы хвоста (extended, KD-5)
- `docs/code-system/patterns/step-handler.md` — шаг сжатия (extended)

#### Contracts
- DD KD-5 и текст под диаграммами «шаг сжатия пишет сводку» и «вызов модели после сжатия» — implements: доля места хвоста, целые шаги, пустой хвост при одном шаге, что в хвост не входит, где лежат записи продолжения и доставленные сообщения
- DD §Contract Definitions «Запись `compaction`» — reproduce exactly: смысл `throughSeq` и `tailPreviewChars`
- DD §Data Model — implements: с какой записи начинается чтение истории шага
- DD Flow 1, Flow 3 — implements

#### Work Items
- [x] 1. Чистое правило границы хвоста: хвост — самый длинный конец истории модели из целых шагов, который помещается в четверть места, оставленного порогом истории после места под ответ; последний шаг входит всегда, кроме истории из одного шага, где хвост пуст; вызов инструмента и его результат всегда по одну сторону; прошлая сводка, история родителя форка и стенограмма тренера в хвост не входят — covers KD-5, AC-03.2, DD §AC FR-03
- [x] 2. Вызов сводки получает историю модели только до границы; запись `compaction` хранит границу в `throughSeq`, а когда последний шаг больше места — `tailPreviewChars` со значением настройки `previewChars`, иначе `null`; записи продолжения идут после границы, доставленные сообщения — после записи сжатия — covers KD-5, Flow 1, AC-03.1, AC-03.3, AC-06.1
- [x] 3. Чтение истории шага начинается с первой записи после `throughSeq` последней записи сжатия; запись сжатия остаётся в чтении, поэтому старт агента по-прежнему видит сжатие и отбрасывает историю родителя форка; каждый вызывающий этого чтения сохраняет свой смысл — covers DD §Data Model, KD-5
- [x] 4. Сборщик сообщений ставит сводку со строкой платформы, за ней хвост и всё, что пришло после сжатия; при `tailPreviewChars` длинные результаты инструментов хвоста показываются превью в каждом вызове до следующего сжатия — covers KD-5, AC-03.1, AC-03.3
- [x] 5. Запись лога успешного сжатия добавляет размер хвоста в записях и в токенах оценки — covers DD §AC FR-01, NFR-01

#### Proof Obligations
- AC-03.2, KD-5: `unit`, одна таблица правила границы: вызов и результат не разделены; хвост из нескольких шагов в месте; последний шаг больше места → хвост из него и признак превью; один шаг → пустой хвост; прошлая сводка и история родителя форка не входят. Красная, если граница режет шаг, если последний шаг выпадает или если хвост больше отведённого места.
- AC-03.3: `unit`, строка существующего `provider-messages-preview.spec.ts`: результат хвоста длиннее `tailPreviewChars` — превью, результат после записи сжатия — целиком. Красная, если превью не применяется к хвосту или применяется к новым записям.
- AC-03.1 (чтение после границы в настоящей базе) — integration после проверки владельцем (Notes, «Входы для тестов»); существующие int-спеки правятся в этой фазе. AC-03.4 — Проверка части, пункт 5.

#### Operational Verification
Проверка части (Notes), пункты 4 и 5.

#### Investigation Notes
- Правило — `tailBoundary` в `packages/agents/src/agent/rules/tail-boundary.ts`, таблица — `tail-boundary.spec.ts`; байты записи — общий `entryBytes` из `compaction-rules.ts` (его же зовёт `requestEstimate`). Кандидаты хвоста — записи после `throughSeq` последней записи `compaction` в том, что видит шаг, без самих записей `compaction` (прошлая сводка, стенограмма тренера); префикс форка в правило не передаётся. Шаг кончается, когда у ответа модели закрыты все вызовы; записи до ответа идут с его шагом, записи после последнего закрытого шага (продолжение, доставленные раньше сообщения) — с последним шагом. Первый шаг всегда уходит в сводку; при одном шаге хвост пуст, и граница — последняя запись, включая продолжение (тут продолжение покрыто сводкой, как раньше). Место — `floor((порог − место под ответ) / 4)`.
- Шаг сжатия: правило получает `view.entries` и записи продолжения (`previewEntries`); вызов сводки получает записи до границы и записи `compaction` (`coveredEntries`), чтобы прошлая сводка не пропала, когда граница внутри старого хвоста. Коммит пишет продолжение и запись сжатия одним `append`: граница стоит в нумерации `previewEntries`; `messageRows.lastSeq` больше не читается. `tailPreviewChars` — `previewChars` настройки, только когда последний шаг больше места. Лог успешного сжатия: `throughSeq`, `tailEntries`, `tailTokens`, `tailPreviewChars`.
- `MessagesRepository.visible` — записи с `seq` больше `content ->> 'throughSeq'` последней записи `compaction`. Сборщик: при `tailPreviewChars` превью получают результаты с `seq` меньше номера записи сжатия; `toolResultPreviewChars` шага (принудительное сжатие) главнее.
- Остаток: без счёта провайдера оценка после сжатия считает и старую запись `compaction`, оставшуюся внутри нового хвоста (небольшая переоценка).
- Int-спеки не сломались: во всех сценариях сжатия (`agent-platform-agents` INT-1 E, `agent-harness-core` INT-4, `runtime-fixes-steps` INT-3) история к сжатию — один шаг, хвост пуст, `throughSeq` прежний; в `deep-agents-agent-types` строка B хвост — шаг `task_update`, проверки (`toContain`, последняя строка вызова сводки) его выдерживают. Локально не запускались (CI).
- Files changed: packages/agents/src/agent/rules/tail-boundary.ts (new), packages/agents/src/agent/rules/tail-boundary.spec.ts (new), packages/agents/src/agent/rules/compaction-rules.ts, packages/agents/src/agent/step/compaction-step.ts, packages/agents/src/model/provider-messages.ts, packages/agents/src/model/provider-messages-preview.spec.ts, packages/agents/src/session/history.ts, packages/agents/src/agent/agent-state.ts, packages/db/src/repositories/messages.repository.ts

## Notes

**Решения плана** (DD их не называет; работа идёт на них):
1. Путь неудачи сжатия (KD-7) строится в фазе 2 вместе с правилом выбора, а не с разбором разделов: без подъёма `last_input_tokens` сегодняшняя пустая сводка, которая сбрасывает счёт, привела бы к сжатию на каждом шаге. Фаза 4 только добавляет вторую причину неудачи.
2. Сообщение состояния (фаза 3) идёт раньше переписывания сводки, чтобы список задач и файлов ни в одной фазе не пропадал у модели после сжатия.
3. До фазы 5 оба автора записи `compaction` пишут `tailPreviewChars: null`; стенограмма тренера и после фазы 5 пишет `null` — у неё нет хвоста.
4. Пересоздание `overture_os` не переносит старые записи `messages` вида `compaction`: без обязательного `tailPreviewChars` они не проходят схему записи. События `compacted` остаются; беседа без записи сжатия просто читается целиком и сжимается заново по новым правилам.
5. Строки ленты (фаза 1) меняются вместе с `contracts`: новое значение события и причины иначе ломает typecheck веба.
6. NFR-02 доказывается одной integration-проверкой после проверки владельцем, unit-дубля нет.

**Факты для исполнителя.**
- Выбор работы сегодня — `BaseAgent.step` (`packages/agents/src/agent/base-agent.ts`): после шага инструментов читает `accessGate.contextWindow`, ставит `stepThreshold` и зовёт `compactionDue(session, threshold)`. Шаг сжатия — `packages/agents/src/agent/step/compaction-step.ts` (`COMPACTION_REQUEST`, `compactionThreshold`, `compactionDue`, дописывание `summaryTaskList` и `summaryFileList`, ветка пустой сводки с логом `compaction returned an empty summary`, переполнение вызова сводки через `overflowResult`).
- Порт — `packages/agents/src/access-gate.ts`, реализация — `AccessService.contextWindow` (`apps/api/src/access/access.service.ts`), двойник — `accessGateDouble` в `packages/agents/src/testing.ts` (опция `contextWindows`), её пробрасывает `packages/agents/test/support/agentsHarness.ts`.
- Постоянный предел ответа — `DEFAULT_MAX_OUTPUT_TOKENS` и `outputLimitOf` в `packages/agents/src/model/model-client.ts`. Оценка по байтам — `packages/agents/src/model/token-estimate.ts`.
- Схемы: `HistoryEventSchema` и `AgentFailureReasonSchema` — `packages/contracts/src/agents/agents.ts`; запись `compaction` — `packages/contracts/src/conversations/chat.ts`. Авторы записи — `compaction-step.ts` и `withInheritedTranscript` в `packages/agents/src/training/trainer.ts`.
- Чтение истории шага — `MessagesRepository.visible` (`packages/db/src/repositories/messages.repository.ts`) через `History.visible`; вызывающие — `agent-state.ts`, `call-records.ts`, `fork-history.ts`, `view-operations.ts`. Сборщик сообщений — `packages/agents/src/model/provider-messages.ts` (сводка в конверте `summary of the earlier history`, превью при отметке переполнения).
- `list_agents` — `packages/agents/src/tools/agents/agent-control-tools.ts`. Блоки системного текста — `withStepBlocks` в `step-common.ts`.
- Веб: строка-отметка — `apps/web/src/features/chat/cards/event-line.tsx` (`MARK_ICON`, ветка `continued`/`compacted`); тексты событий — `apps/web/src/i18n/translations/{ru,en}/agents.json`, причины сбоя — `.../errors.json` (рядом с `context_overflow`).
- Int-спеки, где окно модели задано маленьким (`CONTEXT_WINDOW`), получают от двойника и маленький предел ответа: иначе постоянный предел `ModelClient` больше окна, и правило сразу отвечает сбоем.

**Что ломается в существующих спеках** (правит фаза, которая ломает; остальное — `rg` по `apps/api/test`, `packages/*/test`, `apps/web/src/test` и `*.spec.ts` / `*.test.ts*` на удалённые и переименованные имена):
- Фаза 1: `packages/agents/src/access-gate.spec.ts` и все пользователи двойника с `contextWindows`; `agentsHarness.ts` и int-спеки, которые передают `contextWindows`: `agent-platform-agents`, `runtime-fixes-steps`, `agent-harness-core`, `deep-agents-agent-types` (все `packages/agents/test/*.int.e2e-spec.ts`). Фикстуры записи `compaction` без `tailPreviewChars`: `provider-messages.spec.ts`, `provider-messages-preview.spec.ts`, `apps/web/src/features/chat/feed/to-feed.test.ts`. Веб-тесты, которые перечисляют события или причины сбоя.
- Фаза 2: `compaction-step.spec.ts` (таблица `compactionDue`). `runtime-fixes-steps.int.e2e-spec.ts` — строка о подъёме `lastInputTokens` до `COMPACT_AT_TOKENS` при первом переполнении (сжатие теперь по отметке, счёт не поднимается) и ожидания, что отметка переживает сжатие (теперь коммит сжатия её снимает, а переполнение после сжатия кончается `context_overflow` шагом позже, без вызова модели). `agent-harness-core.int.e2e-spec.ts` INT-4 — пустая сводка теперь пишет событие `compaction_failed`, `last_input_tokens` не сбрасывается, следующий шаг — вызов модели; меняется и текст записи лога. `agent-platform-agents.int.e2e-spec.ts` INT-1 E — сжатие теперь по оценке с местом под ответ.
- Фаза 3: `deep-agents-agent-types.int.e2e-spec.ts` — сводка больше не содержит списка задач; ожидаемые сообщения провайдера в int-спеках получают сообщение состояния последним, когда списки не пусты.
- Фаза 4: все сценарные сводки в int-спеках (`summary of the talk`, `summary A`, `summary A2`, `summary B1`, `summary of the task work`) пишутся под шестью заголовками, а ожидания — по собранному тексту; копии старой просьбы (`COMPACTION_REQUEST` в `agent-platform-agents` и `agent-harness-core`) следуют новой; ожидаемые сообщения получают строку платформы перед конвертом сводки.
- Фаза 5: ожидания `throughSeq` в `agent-platform-agents.int.e2e-spec.ts` (граница хвоста, а не последняя запись) и ожидаемые сообщения после сжатия (хвост дословно). `forkedFrom.throughSeq` и `throughSeq` отметки прочитанного — другие поля, не меняются.

**Пересоздание баз** (агент оркестратора, в тихой точке: после фазы 5 и проверки статики, до запуска `api` для проверки; ни один исполнитель и ни одна тяжёлая команда не идёт; перед и после — посторонние `node`/`vitest` и свободная память). Процедура — `packages/db/CLAUDE.md`, «Recreating a database with its data kept»:
1. `pg_dump` данных `overture_os` (Postgres в контейнере `infra-postgres-1`) в git-игнорируемое место.
2. Drop и create `overture_os`; `pnpm --filter api build`, затем `pnpm db:migrate` с `DATABASE_URL` на `overture_os`.
3. Восстановление только данных: без встроенных строк, которые записала миграция; участники ролей и выдачи, указывающие на старые встроенные строки, переводятся на id новых строк по имени; строки `messages` вида `compaction` не переносятся (Решения плана, 4). Переназначение входит в сам шаг восстановления.
4. Каждая последовательность ставится на максимум своей колонки (`setval`) и проверяется.
5. `overture_os_test`: `DATABASE_URL` с этим именем, `select current_database()` подтверждает его, затем drop, create и `pnpm db:migrate` без данных.
6. Проверка: вход под сотрудником разработки, старая беседа, где было сжатие, открывается.

**Проверка части (оркестратор, один раз после фазы 5).**
1. Статика и unit — один запуск quality-fixer по тронутым пакетам (`contracts`, `db`, `agents`, `api`, `web`), затем по одной команде `pnpm knip`. `rg 'compactionDue|summaryTaskList|summaryFileList|contextWindow\('` вне `docs/` — пусто. Int/e2e локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
2. Пересоздание баз (выше).
3. `api` и `web` запущены на `overture_os`.
4. **Платно, только оркестратор, Haiku.** Модели Haiku в dev-каталоге через `PATCH /api/admin/models/:id` (заголовок `Origin`) временно задать небольшой предел ответа и такое окно, чтобы порог наступил после двух-трёх результатов инструментов: после первого сообщения взять входные токены из записи лога вызова и выбрать окно от них. Беседа: агент ведёт список из трёх задач, читает несколько больших текстов (вложенный файл или страницы), закрывает одну задачу. Проверить: запись лога решения о сжатии — поля NFR-01 и размер хвоста; в истории запись `compaction` — шесть заголовков в порядке DD, `throughSeq` меньше номера записи сжатия, между ними хвост; следующий вызов модели проходит без переполнения; на вопрос «какие задачи открыты?» после сжатия агент отвечает по текущему списку; сводка держит ограничение из первого сообщения («только читай») в разделе ограничений, а факты — с источниками. Окно и предел вернуть. Оценка — до десяти коротких вызовов Haiku, меньше $0.10; фактическую стоимость назвать; при неожиданном расходе остановиться. Если сводка оказалась негодной — это и есть главный риск: записать причину и отсутствующие заголовки из лога.
5. Skill `browser-check` на этой беседе: лента показывает всю историю и строку «История сжата для модели», сводки не видно; строку `compaction_failed` и текст причины сбоя видно, только если неудача случилась в пункте 4 — иначе сказать, что вживую не видели. Три ширины, обе темы.

**Входы для тестов** (после проверки владельцем, в лимитах `integration-e2e-testing` на часть, без платных вызовов, сценарный двойник модели; правила unit-таблиц не повторяются):
- NFR-02, AC-02.3 — одна integration-проверка: в истории результат инструмента с текстом-указанием; запрос сводки называет правило целей и ограничений, а этот результат приходит в вызов сводки внутри конверта данных.
- AC-03.1, AC-04.1, AC-04.2, AC-04.4 — одна integration-проверка в настоящей базе: после сжатия следующий вызов модели несёт сводку со строкой платформы, хвост дословно (чтение после `throughSeq`) и последним — сообщение состояния с задачей, закрытой после сжатия, новым файлом и закончившим потомком.
