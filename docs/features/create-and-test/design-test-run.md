# Создать и проверить агента — Design Document — test-run

**Status:** На утверждении · **Date:** 2026-11-24 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** — (строится на построенной части [`self-learning` training](../self-learning/design-training.md))

## Snapshot

**Overview.** Прогон проверяет нового агента до его первой настоящей задачи: это вторая работа встроенного тренера. Сотрудник пишет, что должен делать агент, тренер присылает план с тестами — до пяти, с ожидаемым результатом ([design-trainer-dialog.md, KD-3](./design-trainer-dialog.md#key-decisions)) — и после ответа сотрудника сам создаёт приватного глубокого агента без карточки подтверждения. Дальше работает платформа: запускает каждый тест под той же защитой, что повторы обучения, отдаёт каждый ответ судье (он ставит баллы, а «прошёл» по баллам и порогу решает код) и, если что-то не прошло, даёт тренеру один раз исправить агента и повторяет те же тесты. Всё это живёт в механизмах обучения — его задаче, таблице, потолке расхода и правилах версий. Результат видит только начавший: он включает исправленную версию или удаляет агента.

- **Не меняется**: пять мест, где код читает признак дерева обучения; правила сохранения записи; «Обучить» с карточки агента — у него только меняется порядок отказов (KD-3).
- **Главный риск**: у одной записи тренера две работы, и модель класса Haiku может спутать их; у каждой работы свой набор инструментов, а ход передаёт код по данным строки (KD-1, KD-4).
- **Открытые вопросы**: нет ([Open Questions](#open-questions)).

### Key Decisions

#### KD-1: Прогон — режим тренера, а не новая подсистема

Прогон живёт там же, где обучение: корневая задача типа `trainer`, её беседа, список задач беседы как пул, строка `trainings` с id корня, бюджет по сумме журнала токенов. Поэтому без единой правки работают признак дерева обучения ([design-training.md, KD-3](../self-learning/design-training.md#kd-3-повтор--ребёнок-тренера-на-заданной-версии-и-модели-исходной-беседы-меняющий-вызов-в-дереве-обучения-записывается)) и его пять мест: запуски тестов не задают вопросов, меняющий вызов кончается `recorded`, потолок проверяется перед каждым вызовом модели, память не меняется, а сообщение и перезапуск получают отказ. Так же работают остановка корня, список бесед начавшего и запрет запускать тренера из чата.

Режим — признак во входе задачи `trainer` (`runtime_tasks.input`), который пишет старт прогона. Объект тренера читает вход один раз при создании и при восстановлении, как любой агент, и по нему берёт пул, набор инструментов и шаг кода. Класс `Trainer` остаётся один; ветка по режиму — в его переопределённых методах, а не в общем коде. Строка `trainings` знает режим по своему описанию (KD-2): описание есть только у прогона.

Отвергнуто: свой тип задачи и свой класс — признак дерева проверяет тип корня `trainer`, и пришлось бы расширять его, бюджет и ответы бесед; вторая встроенная запись «тренер прогона» — вторая модель и второй промпт в панели, а PRD запрещает новые настройки и требует судью на модели тренера.

#### KD-2: Одна таблица `trainings`; у прогона агент и основа пусты до создания агента, а тесты — список в строке

Старт прогона пишет строку `trainings` сразу, потому что бюджет берёт потолок из неё с первого вызова модели. Агента в этот момент ещё нет, поэтому `agent_id` и `base_version_id` необязательны: у обучения их пишет старт, у прогона — инструмент создания агента, оба в одном коммите (KD-3). Основа прогона — версия 1 созданного агента: так `propose_version`, `agent_definition`, `try_script` и активация с проверкой «основа не сменилась» работают без изменений.

Колонки прогона — `description` (описание сотрудника, у обучения пусто) и `tests` — jsonb-список до пяти тестов; подтверждённый план и взятый агент — в колонках `plan` и `taken_agent_id` ([design-trainer-dialog.md](./design-trainer-dialog.md)). Элемент — задача, ожидаемый результат и по каждому раунду слот: id беседы запуска, вердикт, причина, id судьи и оценка судьи ([Слот теста прогона](../trainer-optimizer/design-training.md#contract-definitions)). Как списки `base_replays`, `attempts` и `round_ends` обучения ([trainer-optimizer KD-1](../trainer-optimizer/design-training.md#kd-1-попытка--версия-агента-созданная-обучением-строка-trainings-хранит-повторы-базы-последнего-раунда-попытки-всех-раундов-с-их-парами-и-итогом-и-конец-каждого-раунда)), он короткий, его читают только вместе со строкой и пишет только тренер; id бесед в нём — то же исключение из [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md). Цифры запуска — ошибки, вызовы, стоимость — список не копирует: вид считает их при чтении функцией профиля запуска ([trainer-optimizer KD-5](../trainer-optimizer/design-training.md#kd-5-профиль-запуска--одна-функция-над-журналом-вызовов-модели-исходами-инструментов-и-деревом-задач)). Исправленная версия — ссылка `agent_versions.training_id`, её гипотеза — колонка `agent_versions.hypothesis` ([trainer-optimizer KD-6](../trainer-optimizer/design-training.md#kd-6-гипотеза--поля-propose_version-хранятся-в-версии-вместо-текста-изменений-версия-попытки-строится-от-базы-или-от-попытки-этого-раунда)); списки обучения у прогона пусты.

Отвергнуто: своя таблица прогонов — бюджет, активация и ответы бесед читают `trainings`; общий jsonb для сравнений и тестов — две разные формы в одной колонке.

#### KD-3: Агента создаёт инструмент `create_agent` из `apps/api` по правилам `create_record`, без карточки, в коммите шага тренера

Правила сохранения записи живут в `apps/api` (`LibraryChatService`, `LibrarySave`), а `packages/agents` не импортирует `apps/api`. Поэтому `create_agent` устроен как инструменты записей главного чата: `apps/api` регистрирует его в реестре инструментов `agents` в `onModuleInit` ([tool-declaration.md](../../code-system/patterns/tool-declaration.md)), без `rootOnly` и `everySession`, а объявляет его только тренер в режиме прогона. Вне транзакции (`prepare`) инструмент собирает факты начавшего — серверы, которыми он может пользоваться, модели, `library_settings.defaultMaxTurns` — и проверяет запись тем же путём, что карточка `create_record`. В коммите шага (`execute`) запись сохраняется тем же путём, что одобренная карточка, только карточку никому не показывают: так решил PRD (Constraints).

Модель даёт имя, описание, промпт и серверы агента и его сабагентов: имя, описание «когда звать», промпт, серверы. Остальное ставит код: модель `null` — модель чата по умолчанию, `maxTurns` агента и сабагентов — `defaultMaxTurns`, у сабагента `maxRuns` — постоянная 3 (у администратора нет настройки для неё), `finalSubagent` пусто, самообучение выключено, скриптов нет. Запись — личная запись начавшего: он автор, ролям она не открыта, событие аудита `library_create` пишет `LibrarySave` от его имени. Сервер, недоступный начавшему, и занятое имя дают отказ с полем и правилом, как у `create_record`, а отказ сервера перечисляет серверы, которыми можно пользоваться; модель исправляет вызов (AC-02.2).

В том же коммите инструмент пишет в строку прогона агента и версию 1, закрывает задачу 1 пула и даёт беседе прогона название «Проверка «{имя}»» вместо «Проверка нового агента» (UXRD MC-4). Второй вызов получает отказ «агент уже создан». Рестарт не создаёт второго агента (NFR-02): запись агента, строка и результат вызова — один коммит; потерянный коммит не оставляет ничего, и вызов исполняется снова с новым id записи.

Ключ исключительности корню прогона не нужен: до создания агента ключа нет, а после него «пока прогон идёт, обучение агента не запускается» (AC-07.4) держит старт обучения. Он первым делом читает незаконченную работу тренера над агентом (`TrainingsRepository.running` находит и прогон) и отвечает 409 `TEST_RUN_RUNNING` раньше проверки прошлых задач. Ключ `trainer` по id агента остаётся для гонки двух обучений.

#### KD-4: Пул прогона из четырёх задач; модель создаёт агента и исправляет, всё остальное — код

Старт пишет в список задач беседы четыре задачи с заголовками UXRD MC-5 по порядку номеров, без зависимостей между ними ([Пул прогона и передача хода](#пул-прогона-и-передача-хода)). Задачу 1 «Создать агента» закрывает сам инструмент `create_agent`, а не модель, поэтому модель не может закрыть её без агента; тесты к этому времени уже записаны планом ([design-trainer-dialog.md, KD-3](./design-trainer-dialog.md#key-decisions)). Задача 3 «Исправить и проверить снова» — предложение версии: начинается работой модели и кончается работой кода — вторым раундом.

У режима свой набор инструментов: `library_overview` ([design-trainer-dialog.md, KD-4](./design-trainer-dialog.md#key-decisions)), `propose_plan` (там же, KD-3), `offer_agent`, общий `ask_user`, `create_agent`, `test_results` — чтение тестов с вердиктами и оценками судьи первого раунда, вызовами и отчётами их запусков, а также `agent_definition`, `try_script`, `propose_version` и инструменты списка задач, как у любого агента. Чтений прошлых задач и памяти (`past_tasks`, `read_past_task`, `read_past_document`, `agent_memory`) у режима нет: тренер прогона читает только описание, серверы начавшего, тесты, беседы их запусков, вердикты и оценки судьи (FR-02). Первая запись беседы — описание сотрудника как есть (UXRD CT-03).

Промпт встроенной записи тренера получает второй раздел — работу прогона, рядом с разделом обучения; общие правила остаются общими. Какая работа идёт, модель видит по заголовкам пула в результатах инструментов списка задач, а инструменты другой работы ей не даны.

#### KD-5: Судья оценивает один ответ запуском встроенного агента; вердикт теста пишет код по оценке и порогу

Судья — тот же встроенный агент `judge`, что в обучении ([trainer-optimizer KD-3](../trainer-optimizer/design-training.md#kd-3-судья-ставит-баллы-через-плоские-текстовые-поля-ответа-форму-ответа-держит-существующее-правило-answerfields); [judge-agent design-server.md](../judge-agent/design-server.md)): шаг кода тренера запускает его ребёнком с вызовом `judge:{тест}:{раунд}` на законченный запуск теста и пишет его id в слот теста. Задание судьи — одиночное, как описано в KD-3 trainer-optimizer, с ожидаемым результатом теста: описание, задача теста, ожидаемый результат, ответ запуска (его документ-отчёт, а без отчёта короткий ответ из итога задачи) и вызовы инструментов запуска с результатами; каждый текст не длиннее 40 000 знаков с пометкой обрезки. Судья отвечает не «прошёл» или «не прошёл», а баллами по `QualityDimension`, критическими ошибками, полем «оценить можно» и причиной через плоские `answerFields`; код разбирает их в `Assessment`.

Вердикт пишет код, когда кончается судья: «прошёл», «не прошёл» или «не проверен» — по оценке и порогу `qualityThreshold`, прочитанному в этот момент ([trainer-optimizer KD-4, FR-16 и DC-11](../trainer-optimizer/design-training.md#kd-4-проверка-цифры-рекомендации-и-прошёл--чистые-функции-agentstraining-итог-попытки-записывается-один-раз-рекомендации-считаются-при-чтении)). «Не проверен» — «недостаточно данных», ответ не по форме или судья кончился не `completed` (ошибка модели, отказ в её вызове, остановка). Запуск, который кончился не ответом (`failed`, остановка), судье не идёт: тест «не прошёл» с оценкой `no_result`, причина называет исход и текст сбоя (AC-05.2). Вердикт и оценка записаны и больше не меняются. Один шаг кода разбирает все законченные запуски и всех законченных судей раунда.

#### KD-6: Маршруты прогона — второй контроллер модуля `training`; результат и активация — только начавшему; удаление — обычное удаление записи

Маршрут с id записи в пути не подходит: агента нет до создания (AC-07.2), а после удаления его не видно. Поэтому у прогона свои маршруты `/api/test-runs/:testRunId` в модуле `training` `apps/api`, рядом с маршрутами обучения ([port-module-split.md](../../code-system/patterns/port-module-split.md)); id прогона — id его беседы. Один маршрут чтения отдаёт весь результат: тесты, оба раунда, исправление, расход и действия. Удаление агента сотрудником — пометка `agents.deleted_at`, а не удаление строки, поэтому строка прогона и её ссылки на агента и версии остаются, и экран остаётся записью прогона (UXRD KD-5). Строки агента физически уходят только вместе с их владельцем, а с ним каскадом уходят и беседа прогона, и строка `trainings`.

Строке меню и окну старта до прогона нужны право и потолок. Их отдаёт ответ, который оболочка уже читает: `GET /api/auth/me` (`CurrentUser`) получает `trainOwn` и `trainingCapUsd` — текущий потолок одного обучения. Старт берёт потолок заново в момент старта.

Начать прогон может сотрудник, у роли которого есть `trainOwn` (`AuthUser.trainOwn`); флажок самообучения и прошлые задачи не нужны. Старт пишет событие аудита `test_run_start` через `AuditLog` — тот же журнал, что `training_activate`, — сразу после коммита старта. Результат читает только начавший: остальным маршрут отвечает 404 `TRAINING_NOT_FOUND`, как отсутствующему, даже владельцу `trainAny` (AC-08.3). Активация — тот же путь, что включение попытки обучения ([trainer-optimizer, Flow 3](../trainer-optimizer/design-training.md#flow-3-итог-раунда-и-включение-попытки)): агент для смотрящего через `LibraryService.trainingTarget`, правило `canTrain` (автор с `trainOwn`), одна транзакция с указателем от основы и аудитом `training_activate`. Время и автора включения прогон пишет в `activated_at` и `activated_by` строки: только его включение пишет эти колонки ([trainer-optimizer KD-1](../trainer-optimizer/design-training.md#kd-1-попытка--версия-агента-созданная-обучением-строка-trainings-хранит-повторы-базы-последнего-раунда-попытки-всех-раундов-с-их-парами-и-итогом-и-конец-каждого-раунда)). Удаляет агента прежний `DELETE /api/library/:id`; потраченное остаётся в журнале токенов начавшего (AC-08.2).

Маршруты обучения прогонов не отдают: чтение и активация по id прогона отвечают 404 `TRAINING_NOT_FOUND`, а состояние для карточки агента (`TrainingState`) не показывает прогон ни идущим, ни последним законченным обучением.

## Terms

Термины обучения — тренер, судья, версия, основа, дерево обучения, пул, потолок — значат то же, что в [design-training.md, Terms](../self-learning/design-training.md#terms); термины прогона — в [PRD, Terms](./prd.md#terms).

- **режим прогона** — признак во входе задачи `trainer`: тренер делает прогон, а не обучение.
- **раунд** — запуски всех тестов на одной версии с их вердиктами: первый на версии 1, второй на исправленной.
- **оценка судьи** — `Assessment` ответа запуска: баллы, критические ошибки, причина ([trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions)).
- **вердикт теста** — «прошёл», «не прошёл» или «не проверен» (`passed`, `failed`, `unchecked`): код пишет его в слот теста по оценке судьи и порогу `qualityThreshold`.
- **шаг кода** — шаг тренера, в котором его модель не вызывается: код стартует запуски, зовёт судью и двигает пул.

## Part

Часть покрывает FR-01 – FR-08, NFR-01 и NFR-02. Экраны — меню «+», беседа прогона и экран результата — делает часть `test-web` по контракту этой части. Оценку судьи, гипотезу версии, вердикт по порогу и профиль запуска часть берёт из [trainer-optimizer design-training.md](../trainer-optimizer/design-training.md); ниже — только то, как прогон их использует.

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (записи библиотеки и видимость), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база, модули NestJS), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс исполняет шаги, объект агента живёт один шаг), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) (каждая ссылка — внешний ключ; исключение KD-2), [ADR-0025](../../adr/ADR-0025-settings-key-table.md) (настройки по ключу).

**Out of scope**

- Пять мест признака дерева обучения, правило «записать, не исполнять», бюджет, повторы и судья пар обучения — как в `training`.
- Правила сохранения записи и удаление записи — как в библиотеке; меняется только то, что вызывать их может тренер без карточки.
- Права обучать и потолок в панели — как в `training` и `training-web`.

**Constraints**

- PoC без переноса данных: схема генерируется заново (`0000_schema.sql`), промпт тренера правится в `0001_builtin_rows.sql`, базы пересоздаются.
- Без новых настроек: потолок — `self_learning_settings.trainingCapUsd`, порог теста — `self_learning_settings.qualityThreshold`, шаги агента — `library_settings.defaultMaxTurns`, модель — модель чата по умолчанию.
- Запросы — только в репозиториях `packages/db` ([repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md)).
- Лог через обёртку `packages/common`: старт, агент создан, тесты записаны, запуск начат, вердикт, итог раунда, предложение, потолок — с id и суммами, без текстов описания, тестов и ответов.

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Искал в `packages/agents/src/training`, `apps/api/src/library`, `apps/api/src/training` и `packages/db/src`: создания записи без карточки и оценки одного ответа в коде нет; всё остальное прогон берёт у обучения и библиотеки.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Класс `Trainer`: режим, пул прогона, передача хода | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | режим из входа задачи (KD-1, KD-4) |
| Шаг кода прогона: запуски тестов, судья, пул | [step-handler.md](../../code-system/patterns/step-handler.md) | new | рядом с `trainer-step.ts`, тот же старт детей и тот же коммит |
| Судья одного ответа | [builtin-record.md](../../code-system/patterns/builtin-record.md) | reused | `testBrief` в `judge.ts`, агент `judge` ([judge-agent](../judge-agent/design-server.md)); поля ответа и разбор в `Assessment` — [trainer-optimizer KD-3](../trainer-optimizer/design-training.md) |
| Вердикт теста по оценке и порогу | [pure-decision.md](../../code-system/patterns/pure-decision.md) | reused | функция из правил попытки `agents/training` ([trainer-optimizer KD-4](../trainer-optimizer/design-training.md)); своего правила у прогона нет |
| `create_agent`, `library_overview`, `propose_plan`, `offer_agent` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | в `apps/api` рядом с `record-tools.ts`; сохранение — `LibraryChatService`, текст списка — `record-listing.ts` |
| `test_results` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | инструмент тренера в `packages/agents` |
| `CurrentUser` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | `trainOwn`, `trainingCapUsd` |
| `agent_definition`, `try_script`, `propose_version` | — | reused | `propose_version` получает одну проверку режима (KD-4) и аргумент `hypothesis` ([trainer-optimizer KD-6](../trainer-optimizer/design-training.md)) |
| Старт прогона | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | extended | метод `TrainingOperations`; старт обучения — проверка идущей работы первой |
| `trainings`, `TrainingsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | KD-2 |
| Маршруты прогона, вид, активация | [auth-boundary.md](../../code-system/patterns/auth-boundary.md), [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | модуль `training`; правило `canTrain` то же |
| Промпт встроенного тренера | [builtin-record.md](../../code-system/patterns/builtin-record.md) | extended | второй раздел (KD-4) |

## Acceptance Criteria

Номера `DC-n` уточняют критерии PRD там, где дизайн решает больше, чем PRD.

### FR-01: старт из описания

- From the PRD: AC-01.1, AC-01.2, AC-01.3.
- Модель чата прогон не запускает: старт — только маршрут, инструмента старта нет (DC-1).

### FR-02: тренер создаёт агента сам

- From the PRD: AC-02.1, AC-02.2.
- В режиме прогона тренер не получает инструментов чтения прошлых задач и памяти; второй вызов `create_agent` получает отказ, а агент один (DC-2).

### FR-03: тесты пишет тренер

- From the PRD: AC-03.1, AC-03.2.
- `propose_plan` принимает от одного до пяти тестов; план принимает только кнопка карточки, а число исправлений не ограничено (DC-3, [design-trainer-dialog.md, KD-3](./design-trainer-dialog.md#key-decisions)).

### FR-04: запуски тестов под защитой обучения

- From the PRD: AC-04.1, AC-04.2.

### FR-05: судья оценивает каждый ответ

- From the PRD: AC-05.1, AC-05.2.
- Судья, кончившийся не `completed`, ответ не по форме и «недостаточно данных» дают тесту `unchecked`; запуск без ответа судье не идёт и получает `failed` с оценкой `no_result` (DC-4).

### FR-06: один раунд исправления

- From the PRD: AC-06.1, AC-06.2, AC-06.3.
- `propose_version` в прогоне получает отказ, пока в первом раунде есть тест без вердикта или когда в нём не было провала (DC-5).

### FR-07: потолок, остановка и сбой

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4.
- Старт обучения агента, чей прогон идёт, — 409 `TEST_RUN_RUNNING`, раньше `TRAINING_RUNNING` и `TRAINING_NO_PAST_TASKS` (DC-6).

### FR-08: результат и решение сотрудника

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4.
- Маршруты обучения на id прогона отвечают 404 `TRAINING_NOT_FOUND`, а карточка агента не показывает прогон обучением (DC-7).

## Design

### Как часть встраивается в работу системы

Пример на весь документ. У роли Ани есть право обучать своих агентов. 24 ноября она открывает «+» и пишет: «Агент разбирает ошибки оплаты по логам и заводит тикет в Jira. Примеры: „Почему с 14:00 падают оплаты?“, „Сколько ошибок у billing-api за сутки?“». Тренер читает её серверы инструментом `library_overview`: `logs` есть, Jira нет. Он создаёт «Разбор ошибок оплаты» с сервером `logs` и одним сабагентом, затем пишет четыре теста: два примера Ани и два своих. Первый раунд: прошло 3 из 4, а тест «Сколько ошибок у billing-api» не прошёл — агент не разделил ошибки по сервису. Тренер предлагает версию 2 с исправленным промптом, второй раунд: прошло 4 из 4. Потрачено $1,10 из $2. Аня включает версию 2.

C1 и C2 не рисуются: люди, процессы, база, MCP-серверы и провайдеры моделей те же. Новое лежит в процессе API — в пакете `agents` и в модулях `training` и `library` `apps/api`.

#### C3 · api — прогон

```mermaid
---
title: "C3 · Components — api: прогон"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes lit_trc3{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник: «+» и описание"])
    subgraph api["api"]
        routes["1 · маршруты прогона<br/>право и аудит"]
        ops["2 · старт прогона<br/>корень trainer и пул"]
        trainer["3 · тренер<br/>модель, затем код"]
        create["create_agent<br/>правила сохранения"]
        save["LibrarySave<br/>запись и аудит"]
        runs["4 · запуски тестов<br/>записи не уходят"]
        judge["судья<br/>оценка одного ответа"]
    end
    pg[("Postgres")]
    mcp(["MCP-серверы"])
    entry --> routes
    routes e1@-->|"старт"| ops
    ops e2@-->|"задача и беседа"| trainer
    trainer e3@-->|"после тестов"| runs
    runs e4@-->|"только чтения"| mcp
    trainer -.->|"вызов модели"| create
    create -.-> save
    save -.->|"агент"| pg
    trainer -.->|"конец запуска"| judge
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_trc3 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_trc3 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_trc3 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_trc3 4.8s linear 3.6s infinite
    class entry entry
    class routes,create,judge new
    class ops,trainer changed
    class save,runs,pg,mcp unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
```

- **Маршруты прогона** проверяют `trainOwn` и берут потолок из `self_learning_settings`.
- **Старт прогона** — метод `TrainingOperations` рядом со стартом обучения: та же модель тренера через `resolveStart` по ключу `trainer`, та же транзакция создания корня, но без ключа исключительности, с режимом во входе, с пулом прогона и с описанием первой записью беседы.
- **Тренер** в шагах модели работает инструментами режима, в шагах кода стартует запуски тестов детьми и зовёт судью ([Пул прогона и передача хода](#пул-прогона-и-передача-хода)).
- **Запуски тестов** — обычные запуски глубокого агента под тренером на глубине 1, как повторы обучения: сабагенты, блокнот и документ-отчёт, скрипты своей версии.

### Пул прогона и передача хода

Старт пишет четыре задачи с заголовками UXRD MC-5 по порядку номеров, без зависимостей между ними; все четыре видны с начала, задача 1 — в работе.

| № | Задача | Кто | Кончается |
|---|---|---|---|
| 1 | Создать агента | модель, `create_agent` | закрывает инструмент при успехе |
| 2 | Проверить первую версию | код | у всех тестов раунда есть вердикт |
| 3 | Исправить и проверить снова | модель, `propose_version`, затем код | код — когда у всех тестов второго раунда есть вердикт; без версии — пропуск с описанием от кода |
| 4 | Подвести итог | код | задача тренера `completed` |

Правила над пулом — собственная логика тренера ([design-task-list.md, «Список тренера»](../deep-agents/design-task-list.md#список-тренера)): `task_create` модели не предлагается, а удаление задач и смену задач 1, 2 и 4 тренер отклоняет до общей функции списка. Ход модели держит её незакрытая задача 3 — это правило конца хода самого тренера; задачи кода его не держат. Провал — тест раунда с вердиктом не `passed`: `failed` или `unchecked`. Пропущенную задачу 3 код закрывает и пишет ей описание: «Не понадобилось: все тесты прошли.» или «Тренер не нашёл, что исправить.» (UXRD MC-5); список задач беседы показывает его прежним путём. Как передаётся ход:

```mermaid
---
title: "Передача хода в прогоне"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
stateDiagram-v2
    state "создание — модель: агент и тесты" as create
    state "раунд 1 — код: запуски и судья" as r1
    state "исправление — модель: версия или причина" as fix
    state "раунд 2 — код: те же тесты на версии" as r2
    state "итог — код" as done
    [*] --> create: старт
    create --> r1: агент создан
    r1 --> done: провалов нет
    r1 --> fix: есть провал
    fix --> r2: версия предложена
    fix --> done: задача 3 закрыта без версии
    r2 --> done: у всех тестов есть вердикт
```

Перед каждым шагом модели тренер читает строку прогона и пул и решает по данным:

1. Агента нет — шаг модели.
2. Агент есть, а в первом раунде есть тест без вердикта — шаг кода раунда на версии 1.
3. В первом раунде у всех тестов есть вердикт, провал есть, версии нет и задача 3 не закрыта — шаг модели. Шаг кода, который записал последний вердикт первого раунда, закрывает задачу 2, ставит задачу 3 в работу — даже если модель закрыла её раньше, — и пишет в историю тренера строку платформы с итогом раунда. Поэтому в правиле 5 считается только закрытие, сделанное после этого шага.
4. Версия есть, а во втором раунде есть тест без вердикта — шаг кода раунда на ней; задача 3 остаётся в работе до последнего вердикта.
5. Задача 3 закрыта моделью без версии — код пишет ей описание «Тренер не нашёл, что исправить.», закрывает задачу 4, а итог задачи тренера — текст ответа модели, в котором стоит закрывающий вызов, как «улучшить нечего» в обучении.

Ход модели держит только задача 3; до создания агента тренер спрашивает сотрудника только карточками и сообщений не принимает ([design-trainer-dialog.md, KD-2](./design-trainer-dialog.md#key-decisions)). Предел ходов кончает тренера, как любого агента, статусом `failed` с причиной; вид отдаёт `failed` с `agent: null` или с пустым списком тестов, а экран показывает сбой до агента или после него (UXRD CT-04).

Если в первом раунде провалов нет, его последний шаг закрывает задачу 2, пропускает задачу 3 с описанием «Не понадобилось: все тесты прошли.», закрывает задачу 4, и тренер кончается итогом раунда (AC-06.1). После второго раунда код закрывает задачи 3 и 4, тренер кончается итогом двух раундов, и третьего раунда нет (AC-06.2).

Как в обучении, `task_update`, который закрывает задачу 3 в одном ответе с отклонённым `propose_version`, кончает прогон без исправления: код видит закрытую задачу без версии. Защищает правило промпта из раздела обучения, перенесённое в раздел прогона: вызывать `propose_version` одним вызовом в ответе и не закрывать задачу 3 после него. `propose_version` в прогоне до конца первого раунда и при раунде без провалов отвечает отказом (DC-5), поэтому версия не появляется раньше времени.

Шаг кода раунда устроен как шаг повторов обучения ([trainer-optimizer, Flow 2](../trainer-optimizer/design-training.md#flow-2-оценка-попытки-и-следующая-попытка)). До коммита он готовит старты всех тестов раунда без запуска и один вызов судьи на законченный запуск. В коммите он стартует детей с вызовом старта `test:{n}:{раунд}`, пишет их id, а для кончившегося судьи — оценку и вердикт в список тестов и двигает пул. Есть ещё законченный запуск без вердикта — следующий шаг идёт сразу, иначе тренер ждёт `child_finished`. Запуск идёт на версии раунда под именем агента; модель — модель версии, а без неё модель чата по умолчанию; старт проверяет `resolveStart` от имени начавшего. Отказ старта даёт тесту `failed` с причиной в том же коммите. Шаг, потерянный до коммита, повторяется с начала и ничего не дублирует.

### Runtime Flows

#### Flow 1: старт прогона

**Starts when:** сотрудник запускает прогон — `POST /api/test-runs`, for AC-01.1, AC-01.2, AC-01.3, DC-1

```mermaid
---
title: "Flow 1 · старт прогона"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_trf1{0%,12.8%{stroke:#991b1b;stroke-width:6px}14.2%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_trf1{0%,12.8%{stroke:#1d4ed8;stroke-width:6px}14.2%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_trf1 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_trf1 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_trf1 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_trf1 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_trf1 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_trf1 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_trf1 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
    participant Api as маршруты прогона
    participant Ops as старт прогона
    participant DB@{ "type": "database" } as Postgres
    end
    Emp->>Api: POST test-runs с описанием и файлами
    alt у роли нет trainOwn или файл чужой
    Api-->>Emp: 403 TRAINING_FORBIDDEN или 404 FILE_NOT_FOUND
    else можно
    Api->>Ops: старт: начавший, описание, файлы, потолок
    Ops->>DB: задача trainer без ключа, беседа, пул, строка прогона
    Note over Ops,DB: одна транзакция, тренер начинает после коммита
    Ops-->>Api: id прогона
    Api->>DB: аудит test_run_start
    Api-->>Emp: 201 id прогона
    end
```

Отказ — без записи и без расхода (AC-01.1). Описание с файлами — первая запись беседы тренера; старт в ответвлении — [design-trainer-dialog.md, KD-6](./design-trainer-dialog.md#key-decisions). Если начавшему недоступна модель тренера, `resolveStart` отказывает до транзакции: 409 `START_REFUSED`, как у старта обучения. Аудит пишется после коммита старта; если процесс упадёт между ними, прогон идёт без записи аудита (Risks). Корень без родителя попадает в список бесед начавшего, а беседа — только для чтения: сообщение тренеру отклоняет место 5 признака дерева, остановка — прежний `POST /api/agents/:agentId/stop` корня (AC-01.3).

#### Flow 2: тренер создаёт агента

**Starts when:** модель тренера вызывает `create_agent`, for AC-02.1, AC-02.2, DC-2, NFR-02

```mermaid
---
title: "Flow 2 · создание агента"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_trf2{0%,11.2%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_trf2{0%,11.2%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_trf2 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_trf2 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_trf2 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_trf2 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_trf2 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_trf2 9.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_trf2 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_trf2 9.6s linear 8.4s infinite}
---
sequenceDiagram
    box Overture OS
    participant Trainer as тренер
    participant Tool as create_agent
    participant Save as LibrarySave
    participant DB@{ "type": "database" } as Postgres
    end
    participant Prov as провайдер модели
    Trainer->>Prov: шаг модели: описание и итог library_overview
    Prov-->>Trainer: вызов create_agent
    Trainer->>Tool: имя, описание, промпты, серверы, сабагенты
    Tool->>Save: проверка правилами начавшего вне транзакции
    alt сервер недоступен начавшему или имя занято
    Save-->>Tool: отказ: поле и правило
    Tool-->>Trainer: отказ и серверы, которыми можно пользоваться
    else правила выполнены
    Tool->>DB: агент и версия 1, library_create, агент и основа в строке, задача 1
    Note over Tool,DB: коммит шага тренера вместе с результатом вызова
    Tool-->>Trainer: агент создан
    end
```

#### Flow 3: раунд и оценка

**Starts when:** агент и тесты записаны, или предложена исправленная версия, for AC-04.1, AC-04.2, AC-05.1, AC-05.2, AC-06.1, AC-06.2, DC-4, NFR-01

```mermaid
---
title: "Flow 3 · запуск теста и оценка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_trf3{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.3%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_trf3{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.3%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_trf3 14.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_trf3 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_trf3 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_trf3 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_trf3 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_trf3 14.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_trf3 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_trf3 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_trf3 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_trf3 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_trf3 14.4s linear 12s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_trf3 14.4s linear 13.2s infinite}
---
sequenceDiagram
    box Overture OS
    participant Trainer as тренер, шаг кода
    participant Run as запуск теста
    participant Runner as ToolRunner и callMcp
    participant DB@{ "type": "database" } as Postgres
    end
    participant Mcp as MCP-сервер
    participant Prov as провайдер модели
    Trainer->>DB: задача 2 в работе, запуски детьми, их id в тестах
    Note over Trainer,DB: коммит шага тренера, затем ожидание
    Run->>Runner: mcp__logs__search
    Runner->>Mcp: чтение по правам начавшего
    Mcp-->>Runner: ответ
    Runner-->>Run: результат
    Run->>Runner: mcp__jira__create_issue без вопроса
    Runner-->>Run: recorded, действие не выполнено
    Run->>DB: документ-отчёт, конец задачи, child_finished
    Trainer->>DB: запуск кончился, вердикта нет
    Trainer->>Prov: судья: описание, задача, ожидаемое, ответ
    Prov-->>Trainer: баллы, критические ошибки, причина
    Trainer->>DB: оценка, вердикт по порогу и причина в слоте теста
    Note over Trainer,DB: коммит шага, следующий запуск или ожидание
```

Беседа запуска — беседа задачи `deep_agent` под тренером, поэтому «Обучить» и прошлые документы блокнота её не берут: прошлая задача — беседа под корнем чата (AC-04.2). Ссылку «Запуск» веб открывает прежней страницей повтора: `GET /agents/:agentId/history` отдаёт беседу запуска с полем `training`, где `testRun` и `isRoot: false`, и страница показывает её только для чтения, с записанными вызовами (AC-04.1). Расход запусков, судьи и тренера — одна сумма журнала по корню; рестарт её не обнуляет, а потолок проверяется перед каждым вызовом модели ([design-training.md, Flow 3](../self-learning/design-training.md#flow-3-остановка-потолком)). Когда судья кончился, код разбирает его поля в `Assessment` и пишет вердикт по оценке и порогу ([trainer-optimizer, Flow 4](../trainer-optimizer/design-training.md#flow-4-оценка-теста-прогона)). Остановка, потолок и сбой прерывают раунд: вердикты, записанные до этого, остаются, у тестов без вердикта его нет, агент остаётся на версии 1, исправленная версия — неактивной (AC-07.1 – AC-07.3).

### Contract Definitions

**Маршруты прогона** (`apps/api`, модуль `training`, сессия сотрудника, без `@AdminOnly`). Отказ — код и сообщение, как у маршрутов обучения.

- **`POST /api/test-runs`** — начинает прогон; тело `StartTestRunBody` — `description`: текст сотрудника, после обрезки пробелов от 1 до 4 000 знаков; предел — постоянная `packages/contracts`, общая с вебом (UXRD CT-02, MC-3); `files` — необязательный список id своих загруженных файлов. Поле `originThreadId`, пустое описание с ним и отказы ответвления — [design-trainer-dialog.md, Contract Definitions](./design-trainer-dialog.md#contract-definitions). Возвращает 201 `TestRunStarted` — `{ testRunId }`, это и id беседы прогона. Ошибки: 400 — тело не прошло схему; 403 `TRAINING_FORBIDDEN` — у роли нет `trainOwn`; 404 `FILE_NOT_FOUND` — файла нет или он чужой; 409 `START_REFUSED` — начавшему недоступна модель тренера.
- **`GET /api/test-runs/:testRunId`** — результат, `TestRunView`. 404 `TRAINING_NOT_FOUND` — прогона нет, его начал другой сотрудник, id принадлежит обучению или беседу прогона удалили.
- **`POST /api/test-runs/:testRunId/activate`** — включает исправленную версию. Возвращает 200 `TrainingActivated` — `{ version, activatedAt }`. Ошибки: 404 `TRAINING_NOT_FOUND` — как у чтения; 404 `RECORD_NOT_FOUND` — агента нет или он удалён; 403 `TRAINING_FORBIDDEN` — у роли больше нет `trainOwn`; 409 `TRAINING_NOT_ACTIVATABLE` — прогон идёт, версии нет или она уже включена; 409 `TRAINING_BASE_CHANGED` — активная версия уже не версия 1.
- **Удаление агента** — прежний `DELETE /api/library/:id` с `agent.id` из вида, со своими отказами.
- **`POST /api/library/:id/training`** — новый отказ 409 `TEST_RUN_RUNNING`: прогон, создавший этого агента, ещё идёт.

**`TestRunView`** — всё для экрана результата:

- `id`, `description`, `startedAt`; `status` — `running`, `done`, `stopped`, `failed` из статуса корня, как `TrainingStatusSchema`; `failureReason` у `failed`; `cappedAt` — остановка пришла от потолка; `spentUsd` и `capUsd`.
- `pool` — четыре задачи пула и задачи раундов по просьбе ([design-trainer-dialog.md, KD-7](./design-trainer-dialog.md#key-decisions)): номер, заголовок, статус из `SessionTaskStatusSchema`; по нему видно, что прогон делает сейчас.
- `agent` — `null`, пока агента нет; иначе `id`, `name`, `description`, `deleted` и `content` — содержимое версии 1 целиком в форме содержимого записи глубокого агента (`DeepAgentContentSchema`): промпт, серверы, модель, `maxTurns`, сабагенты с их моделью, `maxTurns` и `maxRuns`, `finalSubagent`, флажки и скрипты. После удаления агента `content` остаётся: удаление только помечает строку агента, а версия 1 и ссылка на неё в строке прогона сохраняются и читаются по id версии (`AgentsRepository.findVersion` удалённых не отсеивает).
- `tests` — по порядку: `task`, `expected` и `first`, `second` — результат теста в раунде «Первая версия» и «Исправленная» или `null`, пока раунда нет. Результат — `verdict`, `reason`, `assessment`, `conversationId` беседы запуска, `errors`, `toolCalls`, `costUsd`. `verdict` — `passed` («прошёл»), `failed` («не прошёл»), `unchecked` («не проверен»), или `null`, пока прогон идёт и вердикта нет; тест без вердикта в кончившемся прогоне вид отдаёт `unchecked` с `reason: null`, и веб показывает свою причину (UXRD MC-8). `assessment` — `Assessment` из [Contract Definitions trainer-optimizer](../trainer-optimizer/design-training.md#contract-definitions) или `null`, пока судья не кончился; читатели `verdict` не меняются. У удалённого агента `conversationId` — `null`: экран остаётся записью без ссылок на запуски (UXRD CT-04).
- `rounds` — один или два, по порядку: номер версии раунда, `passed` и `total` для «прошло N из M», сумма `errors`, `toolCalls` и `costUsd` его запусков. Ошибки и стоимость запусков считает та же функция профиля запуска, что у повторов обучения ([trainer-optimizer KD-5](../trainer-optimizer/design-training.md#kd-5-профиль-запуска--одна-функция-над-журналом-вызовов-модели-исходами-инструментов-и-деревом-задач)); расход судьи в раунд не входит, только в `spentUsd`.
- `fix` — `version` (номер или `null`); `skipped` — `not_needed` (провалов в первом раунде нет), `nothing_to_fix` (тренер закрыл задачу 3 без версии) или `null`; `explanation` — текст тренера из итога его задачи при `nothing_to_fix`; `base` и `proposed` — промпты, сабагенты, скрипты и процедуры версий 1 и исправленной в форме `base` вида обучения ([Contract Definitions trainer-optimizer](../trainer-optimizer/design-training.md#contract-definitions)); `hypothesis` — `Hypothesis` исправленной версии (там же) или `null` без версии.
- `activatedAt`, `activeVersion` (номер или `null`, когда агента нет или он удалён); `canActivate` — прогон кончился, версия есть и не включена, активна всё ещё версия 1, агент не удалён, у смотрящего есть `trainOwn`; `canDelete` — прогон кончился, агент есть и не удалён.

**`CurrentUser`** (`GET /api/auth/me`) получает `trainOwn` — право роли обучать своих агентов, как в `AuthUser`, — и `trainingCapUsd` — текущий потолок одного обучения из `self_learning_settings`. По ним веб показывает строку меню «+» и потолок в ней и в окне старта до прогона (UXRD CT-01, CT-02).

**Беседы прогона** — поле `training` в `ConversationViewSchema` и `AgentPageViewSchema` (`ConversationTrainingSchema`) получает `testRun` — беседа принадлежит прогону, а `agentId` может быть `null`: у прогона — пока агента нет и после его удаления; сборка вида читает пометку удаления агента. Так кнопка «Открыть агента» пропадает после удаления (UXRD CT-03). У обучения `agentId` задан всегда, поэтому прежние читатели поля работают как раньше; ссылку на результат веб строит по `testRun`.

**Инструменты режима прогона** (агент и прогон — из строки по `ToolCaller.rootId`, никогда из аргументов)

- **`create_agent`** — имя, описание, промпт и серверы агента, сабагенты: имя, описание, промпт, серверы. Остальное ставит код (KD-3). Отказы — с полем и правилом, как у `create_record`; второй вызов — «агент уже создан».
- **`test_results`** — тесты с вердиктами, оценками судьи и причинами первого раунда и для каждого запуска его вызовы с исходами (в том числе `recorded`) и отчёт; полный итог хранится под `callId`, модели длинный итог отдаётся обёрткой, как у чтений тренера.
- **`agent_definition`**, **`try_script`**, **`propose_version`** — как в обучении; до создания агента они отвечают отказом «агента ещё нет», а `propose_version` — ещё и отказом DC-5. `propose_version` принимает `hypothesis` ([trainer-optimizer, Инструменты тренера](../trainer-optimizer/design-training.md#contract-definitions)); аргумента `from` в прогоне нет: версия строится от последней версии прогона.

**Ошибки** — `TrainingErrorCode` получает `TEST_RUN_RUNNING`; остальные коды прогона — коды обучения.

**Аудит** — `test_run_start`: актор — начавший, объект — прогон, после — потолок и длина описания, без текста.

**Runtime settings** — новых нет: `self_learning_settings.trainingCapUsd` — потолок прогона при старте; `self_learning_settings.qualityThreshold` — порог, который код читает, когда кончается судья теста ([trainer-optimizer, Runtime settings](../trainer-optimizer/design-training.md#contract-definitions)); `library_settings.defaultMaxTurns` — шаги агента и сабагентов.

### Что меняется и в каком порядке

Порядок держит сборку зелёной: каждый слой собирается на уже изменённом нижнем.

1. `packages/contracts` — схемы прогона (`StartTestRunBody` с пределом, `TestRunStarted`, `TestRunView`, слот теста с вердиктом и `assessment`), имена новых инструментов, `TEST_RUN_RUNNING`, поля `CurrentUser`, `testRun` и необязательный `agentId` в `ConversationTrainingSchema`. В той же правке веб строит ссылку на результат обучения в шапке беседы только при `testRun: false` — иначе он не соберётся; экраны прогона делает `test-web`.
2. `packages/db` — колонки `trainings` и CHECK, методы `TrainingsRepository` для прогона, новый `0000_schema.sql`; второй раздел промпта тренера в `0001_builtin_rows.sql`.
3. `packages/agents` — режим и пул тренера, шаг кода прогона, судья одного ответа, `test_results`, отказ «агента ещё нет» в чтении основы, проверка DC-5 в `propose_version`, старт прогона и проверка идущей работы первой в старте обучения.
4. `apps/api` — `create_agent` и `library_overview`, маршруты прогона с видом и общей активацией, аудит старта, отказ `TEST_RUN_RUNNING`, отказ маршрутов обучения на прогон, поля `CurrentUser` и вида беседы.
5. Тесты фичи — один раз, в конце ([Test Strategy](#test-strategy)).

### Data Model

#### `trainings` — изменения

| Колонка | Что это |
|---|---|
| `agent_id`, `base_version_id` | пусты только у прогона, пока агента нет; пусты или заданы вместе (CHECK). У прогона основа — версия 1 созданного агента |
| `description` | новая; описание сотрудника. Задано — строка является прогоном; у обучения пусто |
| `tests` | новая, jsonb, по умолчанию пустой список; до 5 элементов по порядку: задача, ожидаемый результат и для каждого раунда слот — id беседы запуска, вердикт (`passed`, `failed`, `unchecked`), причина, id судьи и оценка судьи (`Assessment`, пусто, пока судья не кончился); поля слота пусты, пока их нет ([Слот теста прогона](../trainer-optimizer/design-training.md#contract-definitions)). Id бесед без внешнего ключа (KD-2). У обучения — пустой список |

Остальные колонки строки — как в [Data Model trainer-optimizer](../trainer-optimizer/design-training.md#data-model): `goal`, `base_replays`, `attempts` и `round_ends` у прогона пусты; `activated_at` и `activated_by` пишет только включение прогона. Ссылки строки — внешние ключи: удаление агента сотрудником — пометка `agents.deleted_at`, поэтому строка и её ссылки переживают его (KD-6). `TrainingsRepository.running` находит незаконченную работу тренера над агентом любого режима, а `latestFinished` — только обучения. Вход задачи `trainer` получает признак режима прогона; у обучения его нет.

### State Transitions and Invariants

Состояние прогона — статус корня (`running`, `done`, `stopped`, `failed`), как у обучения; передачу хода внутри `running` показывает [Пул прогона и передача хода](#пул-прогона-и-передача-хода).

**Invariants**

1. Ни один вызов инструмента без `readOnlyHint` из запуска теста не уходит к MCP-серверу — ни прямой, ни из кода, ни после рестарта: запуск теста — в дереве обучения.
2. У прогона не больше одного агента; агент и его id в строке появляются в одном коммите.
3. Тесты пишет план, их от одного до пяти, и после создания агента они не меняются.
4. В раунде каждый тест запускается не больше одного раза; раундов не больше двух; второй — только на версии, предложенной после провала в первом.
5. Вердикт и оценка судьи теста в раунде записываются один раз.
6. Вызов модели в прогоне не начинается, если сумма журнала по корню уже дошла до потолка.
7. Результат читает и версию включает только начавший; сама система версию не включает.

## Test Strategy

Тесты пишутся один раз, в итоговом проходе фичи. Модель — тестовый провайдер с заданными ответами, MCP-сервер — тестовый сервер, считающий вызовы.

- **UC-1: запись из запуска теста не уходит** — covers AC-04.1, NFR-01
  - Интеграционный, `packages/agents`: тест прогона вызывает `jira.create_issue` и чтение. Then: сервер получил только чтение; вызов в беседе запуска — `recorded` с аргументами; вопросов начавшему нет.
- **UC-2: потолок на оба раунда** — covers AC-07.1, NFR-02
  - Интеграционный, `packages/agents`: потолок кончается в раунде исправления; в другом прогоне рестарт процесса после создания агента, посреди запусков. Then: после потолка нет вызовов модели и инструментов; вердикты первого раунда записаны, тесты второго без вердикта; агент один, на версии 1; после рестарта сумма прежняя и прогон останавливается на том же потолке.
- **UC-3: права и изоляция** — covers AC-01.1, AC-02.1, AC-02.2, AC-08.3, AC-08.4, DC-2, DC-7
  - Интеграционный, `apps/api`: старт без `trainOwn` — 403, агента и расхода нет; агент прогона — личная запись начавшего, другой сотрудник его не видит; сервер, недоступный начавшему, в агенте не оказался; результат другому сотруднику с `trainAny` — 404; после снятия права активация — 403, активна прежняя версия; маршрут обучения на id прогона — 404.
- **UC-4: не больше одного исправления** — covers AC-06.1, AC-06.2, AC-06.3, DC-5
  - Интеграционный, `packages/agents`: в одном прогоне все тесты проходят, в другом провалы в обоих раундах. Then: в первом версии нет и прогон кончается одним раундом; во втором одна версия с моделью, серверами, лимитами и сабагентами версии 1, ровно два раунда; `propose_version` до конца первого раунда получает отказ, а задача 3, закрытая моделью до конца первого раунда, после него снова в работе.
- **UC-5: главный путь** — covers AC-01.2, AC-01.3, AC-03.1, AC-03.2, AC-04.2, AC-05.1, AC-05.2, AC-07.2, AC-07.3, AC-07.4, AC-08.1, AC-08.2, DC-1, DC-3, DC-4, DC-6
  - Интеграционный, `packages/agents` и `apps/api`: старт пишет аудит; тренер создаёт агента и пишет тесты с двумя примерами из описания; один запуск падает. Then: в беседе видны тесты с ожидаемым результатом, а сообщение тренеру отклонено; «прошло N из M» по вердиктам, которые код пишет по оценке судьи и порогу, упавший тест не прошёл с причиной сбоя и оценкой `no_result` без вызова судьи, а тест, на котором модель судьи ответила ошибкой, — `unchecked`; во время прогона «Обучить» агента — 409 `TEST_RUN_RUNNING`; после включения новая беседа идёт на исправленной версии; после удаления агента новой беседы с ним не начать, а расход остался; у агента без бесед, кроме запусков, «Обучить» — `TRAINING_NO_PAST_TASKS`; остановка до создания агента оставляет библиотеку без агента, после создания — с агентом и `canDelete`.

## Security Considerations

- **Authentication & Authorization**: старт и активация требуют `trainOwn`; результат и активация — только начавшему, остальным 404 как отсутствующему. Каждый вызов инструмента в запусках тестов идёт по правам начавшего через `AccessGate`.
- **Исключение из подтверждения записей** — агента сохраняет тренер без карточки (PRD, Constraints): только как личную запись начавшего, только с серверами, которые начавший может использовать, без открытия ролям и без самообучения. Каждая запись во внешнюю систему в обычной работе агента ждёт решения сотрудника, как у любого агента.
- **Что читает тренер** — описание, приложенные начавшим файлы, серверы начавшего, тесты, беседы их запусков, вердикты и оценки судьи; инструментов чтения чужих бесед, памяти и других агентов у режима нет.
- **Input Validation**: описание проверяет схема тела; аргументы инструментов — их схемы и правила сохранения записи. Описание и тесты — тексты сотрудника и модели, а не правила: судья получает их в конверте данных с автором.
- **Sensitive Data Handling**: логи несут id, суммы и исходы, но не описание, тесты, промпты и ответы; аудит старта — без текста описания.

## Risks and Mitigation

- **Модель путает работы одного промпта** — средний. У режима свои инструменты, работу называет пул, который модель видит в результатах инструментов списка задач, а ход передаёт код по данным строки, а не по словам модели.
- **Задача 4 закрыта в одном ответе с отклонённым `propose_version`** — низкий, принят как в обучении. Прогон кончается без исправления с результатом первого раунда; правило промпта требует вызывать `propose_version` одним вызовом.
- **Агент удалён, пока прогон идёт** — низкий, принято. Запуски идут на версиях, которые не удаляются; вид показывает `deleted`, а начавший может остановить прогон.
- **Аудит старта пишется после коммита старта** — низкий, принято. Падение процесса между ними оставит прогон без записи аудита; лог старта есть.
- **Настоящие чтения только что созданного агента** — из PRD; тот же вопрос открыт для повторов обучения ([design-training.md, Open Questions](../self-learning/design-training.md#open-questions)) и здесь отдельно не решается.

## Open Questions

Нет. Вопрос о настоящих чтениях непроверенной версии — общий с обучением и решается там.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-24 | Первая версия |
| 1.1 | 2026-11-30 | Решения владельца: порядок пула, отказы модели и конец хода — собственная логика тренера, без зависимостей и блока задач в промпте; объект агента живёт один шаг (ADR-0023) |
| 1.2 | 2026-11-30 | По коду: пул прогона — четыре задачи, как в design-trainer-dialog.md KD-7; номера задач в KD-4, «Пул прогона и передача хода», Flow 3, `TestRunView` и UC-4 сдвинуты; ход модели держит только задача 3; тренеру не предлагается `task_create` |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-06 | `files` в `POST /api/test-runs`, отказ `FILE_NOT_FOUND` (Flow 1, Contract Definitions) |
| 1.5 | 2026-12-13 | По design-training.md trainer-optimizer 1.4: судья ставит баллы, вердикт теста пишет код по оценке и порогу; `assessment` в слоте и в `TestRunView`; `hypothesis` вместо `changes`; профиль запуска; колонки `trainings` — KD-2, KD-5, KD-6, DC-4, Flow 3, Contract Definitions, Data Model |
| 1.6 | 2026-12-23 | По коду: план и предложение принимают только кнопкой карточки, тренер прогона не принимает сообщений, инструмента взятия агента и колонок предложения нет |
