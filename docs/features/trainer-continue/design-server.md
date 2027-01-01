# Беседы тренера не закрываются — дизайн части `server`

**Status:** На утверждении · **Date:** 2026-12-04 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Обучение продолжается после итога, сбоя и остановки. Перед каждым сообщением и повтором в беседу обучения сервер проверяет, можно ли её продолжить: закрыта только беседа, агента которой удалили, а оживление проходит те же проверки, что старт. У прогона своей беседы нет: тренер в нём сабагент чата сотрудника, и прогон продолжают сообщением в этот чат. Пробуждение законченного тренера прогона проверяет право и правило «один прогон». Повтор будит упавшего тренера обучения обычным повтором хода, и раунд идёт дальше: заново стартуют только запуски раунда, которые оборвало падение, — повторы базы и новой версии, судьи, запуски тестов. Сообщение в законченном обучении отдаёт ход модели тренера: она отвечает на вопрос или своим инструментом начинает новый раунд того же агента. Выбор модели беседы сервер принимает у любого корня сотрудника; судья — отдельный встроенный агент на модели своей версии.

- **Вне части**: права на модели и выбор модели беседы, защита повторов и запусков тестов от записей во внешние системы, активация версии только человеком, правило «одно обучение агента за раз», запрет перезапуска агентов дерева обучения.
- **Главный риск**: общий расход беседы тренера сверху держит только месячная квота сотрудника ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: один, о формулировке PRD — [Open Questions](#open-questions).

### Key Decisions

#### KD-1: Можно ли продолжить обучение, решает одна чистая функция `apps/api`; отправка, повтор и вид беседы зовут её, а `agents` пропускает к корню дерева обучения всё, что пропустил `apps/api`

Решению нужны права начавшего и флажок самообучения агента. Их знает только `apps/api`, поэтому проверка живёт в `apps/api`, а не в `ControlOperations.send` пакета `agents`. Обучение закрыто с причиной `agent_deleted`, если его агента удалили. Причина `working` значит, что тренер обучения работает: корень обучения не закончен. Тренер прогона по тому же правилу не принимает сообщений никогда (причина `test_run`): у прогона нет своей беседы, тренер в нём сабагент чата, а сотрудник пишет в этот чат. Причину показывает вид беседы, и по ней вид решает, можно ли повторить ход. Отправка и повтор зовут ту же функцию до записи, поэтому экран и сервер не расходятся.

Оживление — сообщение или повтор в беседу обучения, корень которой закончен. Оно проходит проверки старта и получает те же коды отказа (AC-06.1 – AC-06.4). Проверяются четыре вещи: право начавшего обучать агента по правилу `canTrain`, включённое самообучение, отсутствие идущего прогона этого агента и другого обучения этого агента. Права начавшего читаются из его ролей в момент отправки, поэтому отложенное сообщение проверяется так же, как набранное. Сообщение в обучение, где корень ждёт сообщений, — не оживление: оно проверяет только причину закрытия.

Прогон продолжают сообщением в чат (AC-01.2), и чат остаётся обычной беседой и тогда, когда в прогоне взяли найденного агента (AC-01.4). Тренера прогона будит только чат: он передаёт ему просьбу через `message_agent`, и эта доставка не проходит правило закрытия. Пробуждение законченного тренера проходит две свои проверки — у начавшего есть право обучать своих агентов и нет другого незаконченного прогона (KD-2).

`ControlOperations` оставляет себе одно правило четвёртого места признака дерева обучения: писать и повторять можно только тренеру, который является корнем беседы. Повтору прошлой задачи, запуску теста, их сабагентам и тренеру прогона API отвечает как отсутствующему агенту, а перезапуск отказывает всему дереву. Код отказа по причине закрытия — `TRAINER_NOT_ACCEPTING`; отложенные сообщения считают его закрытой беседой.

#### KD-2: Законченного тренера прогона чат будит как любого законченного сабагента; своего предела расхода у беседы тренера нет

Чат передаёт просьбу инструментом `message_agent`, и законченный, остановленный или упавший тренер прогона оживает так же, как обычный сабагент. Сверх этого код проверяет только право начавшего и правило «один прогон» ([design-trainer-dialog.md, KD-8](../create-and-test/design-trainer-dialog.md#key-decisions)). Писал ли сотрудник после конца прогона, код не смотрит: возвращаться ли к тренеру, решает модель чата.

Расход беседы — сумма журнала токенов по дереву тренера. Её показывает вкладка, а сверху держат месячная квота, лимит ходов агента и «Остановить» (`self-learning` FR-21).

#### KD-3: Повтор продолжает раунд с места сбоя: шаг кода, который доставляет повтор или сообщение, заново стартует оборванные запуски раунда

Падение корня в той же транзакции останавливает всех его незаконченных потомков (`TaskEnder`, причина `parent_failed`). Повторы базы и новой версии, судьи и запуски тестов, которые шли в этот момент, кончаются статусом `stopped`. Шаг кода раунда, который доставляет сообщение `retry` (в прогоне — сообщение чата тренеру; в обучении сообщение отдаёт ход модели, KD-5), сначала очищает каждый слот текущего раунда, чей запуск кончился `stopped`, а цифры запуска или оценка судьи ещё не записаны: повторы и судей задач раунда, запуски и судей тестов прогона. Очищает их одна чистая функция, общая для обучения и прогона. Слоты с записанным результатом остаются, и их запуск второй раз не идёт и не оплачивается (AC-02.2, AC-02.3). Прошлые раунды шаг не трогает. `retry` после сбоя не пишет конец раунда: раунд идёт с места, где упал ([trainer-optimizer, Ход раунда](../trainer-optimizer/design-training.md#ход-раунда)).

Правило действует только в шаге оживления. Если сотрудник остановил один повтор из вкладки сабагента, пока тренер ждёт, следующий шаг считает его кончившимся без ответа: ни один критерий не выполнен, и повтор не перезапускается по кругу. Повтор есть только у обучения. Это сообщение `retry` с оживлением ([turn-context design-server.md, KD-5](../turn-context/design-server.md#kd-5-повтор--сообщение-очереди-retry-которое-будит-упавший-корень-и-не-пишет-записи)): он будит упавший корень, а шаг после него идёт туда же, куда шёл упавший, — в ход модели или в раунд кода.

#### KD-4: Новый раунд обучения начинает собственный инструмент тренера `retrain`; он дописывает раунд в список `trainings.rounds`

Сообщение в законченное обучение может быть вопросом или просьбой переобучить. Различает их модель тренера, а всё остальное делает код. Модель отвечает текстом или вызывает `retrain`. Инструмент не принимает аргументов и в коммите своего шага дописывает в строку обучения новый раунд: время начала, базу — активную версию агента в этот момент (AC-03.3), цель — текст последнего сообщения сотрудника, задачи — по правилу выбора прошлых задач, с критериями из прежних раундов, — а пул тренера пишет заново ([trainer-optimizer, Flow 1](../trainer-optimizer/design-training.md#flow-1-старт-раунда-и-повтор-базы)). Дальше раунд идёт как первое обучение ([trainer-optimizer, Ход раунда](../trainer-optimizer/design-training.md#ход-раунда)).

Модель видит `retrain` и может его вызвать, когда конец последнего раунда записан, в том числе значением `stopped`. При пустом конце инструмент отказывает «раунд ещё идёт»: текущий раунд не закончен, и новый не нужен. Если подходящих прошлых задач у агента нет, инструмент отказывает, и тренер говорит об этом сотруднику.

Всё о раунде лежит в его элементе списка: версия, база, задачи и конец ([trainer-optimizer, KD-1](../trainer-optimizer/design-training.md#kd-1-раунд--один-элемент-списка-trainingsrounds)). Ссылка `agent_versions.training_id` говорит, какое обучение создало версию, но не говорит, в каком раунде, а раунд может кончиться и без версии (AC-03.4). Прогон этот список не пишет, его раунды — это его версии по порядку ([create-and-test design-trainer-dialog.md, KD-7](../create-and-test/design-trainer-dialog.md#kd-7-раунды--список-гипотеза-версии-живёт-в-версии-каждый-раунд-по-просьбе-добавляет-в-пул-свою-задачу)). Вид обучения отдаёт все раунды, а шаг тренера и включение версии работают с последним (AC-03.5). Номер раунда — его место в списке. Активация сверяет активную версию с базой раунда, и смена активной версии после начала раунда даёт отказ `TRAINING_BASE_CHANGED` (AC-03.6).

#### KD-5: В обучении ход модели или раунд кода выводится из хранимых фактов; сообщение сотрудника в раунд с пустым концом отдаёт ход модели

Кто делает шаг обучения, решает `trainingMove` по хранимым фактам раунда: набор фактов и схема хода — в [trainer-optimizer, KD-2](../trainer-optimizer/design-training.md#kd-2-порядок-раунда-ведёт-код-а-конец-раунда-всегда-отдаёт-ход-модели). Здесь решено, что делает сообщение сотрудника: сообщение, которое пришло после старта раунда, пока конец раунда пуст, отдаёт ход модели. Правило читает таблицу истории, а не загруженную часть, которую могло укрыть сжатие.

Так повтор после сбоя возвращает ход тому, кто упал, — коду в повторах и оценке, модели в предложении (KD-3). Сообщение (не повтор) после остановки или сбоя посреди раунда отдаёт ход модели: остановку сделал человек, и снова тратить деньги на брошенный раунд без его просьбы платформа не начинает. Шаг, который его доставляет, пишет раунду конец `stopped` и ничего не стартует (DC-8 в [trainer-optimizer](../trainer-optimizer/design-training.md#fr-09-одна-попытка)). Модель отвечает или начинает новый раунд. Сообщение после записанного конца раунд не меняет. У прогона своё правило — передача хода `testRunMove`: сообщение чата тренеру прогона, остановленного посреди раунда, продолжает раунд кодом, а модель отвечает после раунда. Каждое сообщение сотрудника начинает новый ход обучения (`chatTurns`), поэтому длинная беседа не упирается в предел ходов версии тренера.

Отчёты запусков раунда в разговор тренера обучения не входят: код раунда читает результаты этих запусков из их строк, поэтому общая доставка сообщений отчёты отбрасывает. Тренер прогона отчёты запусков получает, как любой агент.

#### KD-6: Выбор модели не меняет схему

`PUT /api/threads/:threadId/model` принимает любой живой корень сотрудника. Беседа обучения, ветка и беседа рядом — такие корни, а чат, в котором идёт прогон, — обычная беседа; выбор модели чата на уже запущенного тренера прогона не действует. Шаг, который начинает ход корня, переносит выбор в модель беседы в `BaseAgent.step` для любого вида агента, тренера тоже, поэтому текущий ход тренера доходит на прежней модели, а следующий идёт на выбранной (AC-07.2). Беседа сабагента — не корень: маршрут отвечает `THREAD_NOT_FOUND`, а CHECK `conversations_next_choice_check` не даёт записать выбор строке с родителем (AC-07.5). Схема поэтому не меняется.

Перенесённый выбор меняет `run.model` тренера, но не судью: судья — встроенный агент `judge` на модели своей версии, без неё — на модели чата по умолчанию ([judge-agent design-server.md](../judge-agent/design-server.md), KD-1). Повторы прошлых задач и запуски тестов берут модель своей версии агента.

#### KD-7: Итог раунда обучения — запись `notice` в истории тренера; модель читает её текст, лента показывает её поле `trainingRound`

Шаг, который кончает раунд, в одном коммите пишет конец раунда, закрывает задачу итога в пуле и пишет в историю тренера запись `notice` так же, как прогон пишет итог своего раунда ([trainer-optimizer, Flow 2](../trainer-optimizer/design-training.md#flow-2-версия-оценка-и-совет)). Текст записи на английском, для модели: сравнение версии с базой или причина, почему версии нет. По ней модель сразу пишет сотруднику итог и совет, а в следующих ходах отвечает на вопросы о результате (AC-03.1). Поле `trainingRound` называет раунд и его конец ([trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions)), и лента ставит по нему карточку итога. После нового раунда итог прежнего остаётся в ленте сообщением тренера (AC-03.5). Раунд без оценённой версии тоже получает запись, а остановленный раунд её не получает: его конец — `stopped`.

## Terms

- **Беседа тренера, законченная, упавшая, закрытая беседа, оживление, раунд обучения, база раунда** — как в [PRD, Terms](./prd.md#terms).
- **Корень** — главный агент беседы, задача runtime без родителя; у беседы обучения это задача `trainer`, а тренер прогона — сабагент чата.
- **Дерево обучения** — задача `trainer` и всё под ней: повторы прошлых задач и запуски тестов с их сабагентами.
- **Причина закрытия** — почему тренеру нельзя писать сейчас: `working`, `agent_deleted` или `test_run`; пусто — писать можно.
- **Разбор раунда** — работа модели тренера над задачами пула «разбор прошлых запусков» и «предложение версии»: от чтения прошлых запусков до предложения версии.
- **Раунд кода** — работа кода до и после предложения модели: повторы базы, повторы новой версии и судьи в обучении, запуски тестов и судьи в прогоне.
- **Оборванный запуск** — повтор, судья или запуск теста, который кончился `stopped` без результата, потому что упал или был остановлен тренер.

## Part

- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md) (runtime — владелец задач), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) (каждая ссылка — внешний ключ)

**Out of scope**

- Экраны: «Повторить» у тренера, поле сообщения и строка причины закрытия, итог раунда в ленте, последний раунд во вкладке и выбор модели в каждом поле ввода строит часть `web` по контракту ниже.
- Автоматический повтор, тайм-ауты в настройках, выбор модели в беседе сабагента, ответвление беседы тренера и новые тесты при продолжении прогона (PRD, Won't Have).
- Перезапуск агентов дерева обучения: он отказывает.
- Включение версии прежнего раунда: включить можно только оценённую версию последнего раунда ([trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions)).
- Ход раунда — повторы, судья, сравнение и совет тренера: его описывает [trainer-optimizer design-training.md](../trainer-optimizer/design-training.md). Здесь — как беседа продолжается и как раунд начинается заново.

**Constraints**

- **Переиспользование.** Своих сущностей нет. Повтор — `retry` с оживлением. Раунд — пул, повторы, судья и сравнение обучения. Выбор модели — общий маршрут выбора. Своё у части — только инструмент `retrain` и поле `trainingRound` записи `notice`.
- **Права на модели.** Выбор проверяет `AccessGate` (turn-context AC-02.4).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Проверки оживления прогона | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | `message_agent` для законченного тренера своего прогона; порт `AccessGate` переиспользован ([design-trainer-dialog.md, KD-8](../create-and-test/design-trainer-dialog.md#key-decisions)) |
| Правило продолжения тренера | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | одно правило для тренера обучения и тренера прогона (KD-1) |
| Проверка оживления в `TrainingService` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | проверки старта обучения переиспользованы (KD-1) |
| `ConversationsService`: отправка, повтор, вид беседы | — | extended | для беседы со строкой `trainings` зовёт проверку перед отправкой и повтором; `ChatModule` импортирует модуль обучения обычным импортом, цикла нет |
| `ControlOperations.send`, `retry` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | четвёртое место признака дерева обучения сужено до «только корню» (KD-1) |
| Инструмент `retrain` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | собственный инструмент тренера рядом с `propose_version`; пробовали сам `propose_version`, но раунду нужны новые прошлые задачи и пул до разбора, а не после (KD-4) |
| `training.agentName` вида беседы | — | extended | имя из строки агента, которую уже читает `findAny` и в которой удалённый агент остаётся с пометкой; новое хранение не нужно |
| Шаги тренера: передача хода обучения, оборванные запуски, итог раунда | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | `TrainingAgent.modelStep` и `TestRunAgent.modelStep`, шаг раунда обучения и шаг раунда прогона (KD-3, KD-5, KD-7) |
| Модель судьи | — | extended | цепочка модели старта тренера: модель версии, иначе модель чата по умолчанию, как в `roundStart` прогона (KD-6) |

## Acceptance Criteria

Критерии DC-n принадлежат этому дизайну.

### FR-01: Беседа тренера не закрывается

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5
- Сообщение или повтор, адресованные повтору прошлой задачи, запуску теста, их сабагенту или тренеру прогона, отклоняются как отсутствующему агенту; перезапуск любого агента дерева обучения тоже (DC-1).
- Сообщение в беседу обучения, где тренер работает, получает 409 `TRAINER_NOT_ACCEPTING` с причиной `working`, а остановка обучения проходит (DC-2).

### FR-02: Повтор упавшего тренера

- From the PRD: AC-02.1, AC-02.2, AC-02.3
- Повтор после сбоя во время разбора отдаёт ход модели, а после сбоя в раунде кода — коду (DC-3).
- Упавший прогон сотрудник продолжает сообщением в чат: чат передаёт просьбу тренеру, и шаг раунда заново запускает только неоценённые тесты; «Повторить» у тренера прогона нет (AC-02.3).
- Если сотрудник остановил один повтор прошлой задачи из вкладки сабагента, а тренер жив, повтор считается кончившимся без ответа и не стартует заново (DC-4).

### FR-03: Сообщение в законченное обучение

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5, AC-03.6
- Сообщение (не повтор) в раунд с пустым концом после остановки или сбоя отдаёт ход модели: шаг пишет конец раунда `stopped`, а оборванные повторы не стартуют, пока сотрудник не попросит новый раунд (DC-5).
- Пока конец последнего раунда пуст, `retrain` отказывает «раунд ещё идёт», а `propose_version` отказывает, когда у раунда есть версия или конец (DC-6).

### FR-04: Сообщение в законченный прогон

- From the PRD: AC-04.1, AC-04.2

### FR-06: Проверки при продолжении

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4, AC-06.5, AC-06.6, AC-06.7
- Отказы оживления обучения — те же коды, что у старта: 403 `TRAINING_FORBIDDEN`, 409 `SELF_LEARNING_OFF`, `TRAINING_RUNNING`, `TEST_RUN_RUNNING`; при отказе сообщения и расхода нет (DC-8). Пробуждение законченного тренера прогона чатом проверяет право обучать своих агентов и отсутствие другого незаконченного прогона, но не самообучение; отказ получает чат, и сообщения, оживления и расхода нет (KD-1, KD-2).

### FR-07: Модель в каждой беседе, куда пишет сотрудник

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4, AC-07.5
- Судья раунда, начатого после выбора другой модели тренеру, идёт на модели своей версии или модели чата по умолчанию, а не на выбранной (DC-9; judge-agent KD-1).

## Design

### Architecture (C1–C4)

Контейнеры те же: `web`, `api`, Postgres и провайдер модели. Меняются компоненты внутри `api`.

#### C3 · Components: api

**api — сообщение или повтор в беседу обучения**

```mermaid
---
title: "C3 · Components — api, сообщение в беседу обучения"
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
    @keyframes lit_tcvc3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сообщение или повтор"])
    subgraph apiBox["api"]
        svc["1 · ConversationsService<br/>беседа обучения?"]
        gate["2 · TrainingService<br/>правило продолжения"]
        ops["3 · ControlOperations<br/>только корню"]
        inbox["4 · Inbox<br/>оживление корня"]
        disp["5 · Dispatcher<br/>шаг корня"]
        trainer["6 · Trainer<br/>ход модели или раунд кода"]
        client["7 · ModelClient<br/>запрос к модели"]
    end
    pg[("Postgres<br/>trainings, очередь")]
    llm(["провайдер модели"])
    entry --> svc
    svc e1@-->|"проверка"| gate
    gate e2@-->|"разрешено"| svc
    svc e3@-->|"сообщение"| ops
    ops e4@-->|"retry или текст"| inbox
    inbox e5@-->|"сообщение"| pg
    pg e6@-->|"готовый корень"| disp
    disp e7@-->|"шаг"| trainer
    trainer e8@-->|"вызов модели"| client
    client -->|"запрос"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 7.2s infinite
    classDef w8 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcvc3 9.6s linear 8.4s infinite
    class entry entry
    class svc,gate,ops,trainer,pg changed
    class inbox,disp,client,llm unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    class e8 w8
```

- `ConversationsService` по строке `trainings` узнаёт беседу обучения и перед отправкой и повтором зовёт проверку `TrainingService`. Вид беседы зовёт то же правило, чтобы показать причину закрытия и решить, можно ли повторить ход.
- `TrainingService` читает факты беседы и права начавшего и зовёт правило продолжения (KD-1). Модуль обучения отдаёт сервис наружу, а `ChatModule` импортирует его обычным импортом: модуль обучения от чата не зависит.
- `ControlOperations` пропускает к корню дерева обучения сообщение и повтор и отказывает остальным задачам дерева.
- `Trainer` решает, чей шаг: модели или кода (KD-5). Шаг кода в шаге оживления заново стартует оборванные запуски (KD-3), а в конце раунда обучения пишет итог `notice` (KD-7). Судья — встроенный агент `judge` на модели своей версии (KD-6). Инструмент `retrain` — собственный инструмент тренера.

### Runtime Flows

#### Flow 1: Сообщение в законченное обучение

**Starts when:** начавший пишет в беседу законченного обучения, for AC-01.1, AC-01.3, AC-03.1, AC-03.2, AC-03.3, AC-06.1 – AC-06.4

```mermaid
---
title: "Сообщение в законченное обучение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcvf1{0%,6%{stroke:#991b1b;stroke-width:6px}6.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcvf1 18s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcvf1 18s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcvf1 18s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcvf1 18s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcvf1 18s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcvf1 18s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcvf1 18s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcvf1 18s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcvf1 18s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_tcvf1 18s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_tcvf1 18s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_tcvf1 18s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_tcvf1 18s linear 14.4s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:lit_tcvf1 18s linear 15.6s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:lit_tcvf1 18s linear 16.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST сообщения в беседу обучения
    alt беседа закрыта, тренер работает или проверка старта отказала
        API-->>E: 409 или 403 с причиной
    else оживление разрешено
        API->>DB: сообщение с оживлением
        API-->>E: 202
        Note over API,DB: шаг доставляет сообщение и переносит выбор модели
        API->>LLM: ход тренера на модели беседы
        LLM-->>API: вызов retrain
        API->>DB: новый раунд: база, цель, задачи, пул
        API->>DB: повторы базы стартуют
        API->>LLM: разбор раунда
        LLM-->>API: вызов propose_version с гипотезой и критериями
        API->>DB: версия раунда, её повторы стартуют
        API->>LLM: судья — агент `judge` на модели своей версии
        LLM-->>API: ответы по критериям и баллы
        API->>DB: оценки, конец раунда со сравнением
        API->>E: событие ленты: итог и совет тренера
    end
```

Отказ возвращается до записи: очередь не меняется, и расхода нет. На вопрос модель отвечает текстом без `retrain`: тренер завершается после ответа, а повторов и судьи нет (AC-03.1). Повторы и судья раунда — те же, что в первом обучении ([trainer-optimizer, Ход раунда](../trainer-optimizer/design-training.md#ход-раунда)). Судья у каждой задачи раунда свой; на схеме они свёрнуты в один вызов.

#### Flow 2: Повтор упавшего обучения в раунде кода

**Starts when:** начавший жмёт «Повторить» у сбоя тренера, for AC-02.1, AC-02.2

```mermaid
---
title: "Повтор упавшего обучения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcvf2{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcvf2 10.8s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tcvf2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcvf2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcvf2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcvf2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcvf2 10.8s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcvf2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcvf2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcvf2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST повтора беседы обучения
    Note over API,DB: корень failed, его повторы остановлены падением
    alt проверка продолжения или повтора отказала
        API-->>E: 409 или 403 с причиной
    else повтор принят
        API->>DB: сообщение retry, корень в очереди
        API-->>E: 202
        API->>DB: оборванные слоты снова пусты, их запуски стартуют
        API->>LLM: судья готовой пары ответов
        LLM-->>API: ответы по критериям и баллы
        API->>DB: оценка задачи, раунд идёт дальше
        API->>E: событие ленты
    end
```

Слоты, решённые до сбоя, — кончившиеся повторы и оценённые задачи, — сохраняются и запусков не получают (AC-02.2). Повтор конец раунда не пишет: раунд идёт с места сбоя. Если сбой случился во время разбора, шаг после повтора — ход модели, и модель продолжает разбор или предложение версии. Отказ повтора — те же проверки оживления и 409 `RETRY_NOT_AVAILABLE`, если корень не `failed` или упал по квоте или отключённой учётной записи.

#### Flow 3: Продолжение прогона из чата

**Starts when:** сотрудник просит в чате продолжить или исправить прогон, который подвёл итог, был остановлен или упал, for AC-01.2, AC-02.3, AC-04.1, AC-04.2, AC-06.1, AC-06.6

```mermaid
---
title: "Продолжение прогона из чата"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcvf3{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcvf3 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tcvf3 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcvf3 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tcvf3 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcvf3 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcvf3 14.4s linear 6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcvf3 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcvf3 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcvf3 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcvf3 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcvf3 14.4s linear 12s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcvf3 14.4s linear 13.2s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST сообщения в чат
    API->>LLM: ход главного агента
    LLM-->>API: вызов message_agent тренеру
    API->>DB: проверки оживления, сообщение тренеру
    API->>DB: оборванные тесты раунда снова стартуют
    API->>LLM: судья теста на модели своей версии
    LLM-->>API: ответы по критериям и баллы
    API->>LLM: ход тренера с просьбой
    LLM-->>API: ответ или propose_version
    API->>DB: новая версия и тесты на ней
    API->>DB: отчёт тренера в чат
    API->>E: событие ленты
```

Чат принимает сообщение как обычное, а проверки проходит `message_agent` (KD-1): при отказе чат получает причину, и тренер не оживает. Если раунд прогона не был оборван, шаг кода тесты не перезапускает, и просьбу сразу получает модель тренера: она продолжает разговор о плане, если агента ещё нет (AC-04.2), или делает исправление, и тогда код запускает тесты на новой версии (AC-04.1). В прогоне, где взяли найденного агента, тренер на сообщение завершается без вызова модели.

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Чужая беседа и беседа сабагента отвечают 404 `THREAD_NOT_FOUND`, даже администратору (AC-06.7).

- **`POST /api/threads/:threadId/messages`** — сообщение в беседу обучения принимается, когда причины закрытия нет. Иначе 409 `TRAINER_NOT_ACCEPTING` с `closedReason`. Сообщение, которое оживляет законченный корень, проходит проверки оживления (KD-1) с кодами старта: 403 `TRAINING_FORBIDDEN`, 409 `SELF_LEARNING_OFF`, 409 `TRAINING_RUNNING`, 409 `TEST_RUN_RUNNING` с `threadId` и `threadTitle` беседы, где идёт прогон. Возвращает 202.
- **`POST /api/threads/:threadId/retry`** — повтор упавшего хода тренера обучения: те же причина закрытия и проверки оживления, затем правило повтора turn-context. Возвращает 202 без тела.
- **`PUT /api/threads/:threadId/model`** — принимает главную беседу, ветку, беседу рядом и беседу обучения. Выбор действует со следующего хода, а сабагенту не применяется.
- **`GET /api/threads/:threadId/history`** — вид беседы: поля `training.closedReason`, `training.agentName` и `training.round`, правило `chat.retryable`, сводка прогона и поле `trainingRound` записи `notice`.
- **`GET /api/library/:id/training/:trainingId`** (`TrainingView`) — все раунды по порядку; форма вида — в [trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions). `spentUsd` — расход всей беседы.
- **`POST /api/library/:id/training/:trainingId/activate`** — включает версию последнего раунда; тело, ответ и отказы — в [trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions). 409 `TRAINING_BASE_CHANGED` — активная версия сменилась после начала этого раунда (KD-4).

**Вид беседы: поля**

- `training.closedReason` — почему тренер не принимает сообщений: `working`, `agent_deleted`, `test_run`; `null`, когда писать можно. `test_run` стоит в виде тренера прогона, а в виде чата, который запустил прогон, поле `null`. У беседы без тренера всего `training` нет.
- `training.agentName` — имя агента обучения или созданного прогоном агента. Удалённый агент остаётся строкой с пометкой удаления, поэтому имя есть и после удаления, хотя `training.agentId` тогда пуст. `null` у прогона, пока агента нет; агента, взятого из библиотеки, называет `training.run.taken`.
- `training.round` — номер последнего раунда обучения, с 1: длина списка раундов; `null` у прогона: его раунды — `training.run.rounds`.
- `chat.retryable` — для беседы тренера `true`, когда корень упал не по квоте и не по отключённой учётной записи и `training.closedReason` пуст. Проверки прав и «одно за раз» поле не считает: их отказ приходит ответом на повтор.
- `chat.status` — беседа тренера с пустой причиной закрытия ведёт себя как обычная беседа; с непустой — ожидание сообщений показано как работа.
- `training.run` (`TestRunSummary`) — сводка прогона; её фаза `ended` значит, что прогон закончился без итога, и чат при этом остаётся обычной беседой.

**Запись `notice`: новое поле**

- `trainingRound` — номер раунда обучения и его конец, `{ round, end }` ([trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions)). Сравнение раунда веб берёт из `TrainingView.rounds`. Поле есть только у записи итога раунда; у остальных записей `notice` его нет.

**Раунд обучения в истории тренера.** Раунд начинается с начала беседы (первый раунд) или с успешного результата инструмента `retrain` и кончается записью `notice` итога раунда. Остановленный раунд записи итога не получает. По этим записям лента ставит карточку каждого раунда и её итог, а запись `retrain` стоит после сообщения, которое попросило переобучить.

**Ошибка `TRAINER_NOT_ACCEPTING`** — статус 409, поле `closedReason` — причина закрытия.

**Модель видит** (тексты для модели на английском, формулировки — у реализации)

- Отказ `message_agent` законченному тренеру своего прогона: нет права обучать своих агентов или идёт другой прогон (словами старта).
- Инструмент `retrain` в обучении, когда конец последнего раунда записан: без аргументов ([trainer-optimizer, Contract Definitions](../trainer-optimizer/design-training.md#contract-definitions), «Инструменты тренера»). Он начинает новый раунд того же агента на его активной версии и возвращает число выбранных прошлых задач. Отказ называет причину: прошлых задач нет или раунд ещё идёт.
- Промпт встроенного тренера: после итога сотрудник может задавать вопросы или просить переобучить. На вопрос модель отвечает текстом, а на просьбу переобучить вызывает `retrain`.
- Текст записи итога раунда (KD-7).

### Data Model

- **`trainings.rounds`** — раунды обучения по порядку; форма и правила записи — в [trainer-optimizer, Data Model](../trainer-optimizer/design-training.md#data-model). `retrain` дописывает элемент и прежних не меняет. Прогон этот список не пишет.
- **`agent_versions.training_id`** — без изменений: обучение или прогон, создавшие версию.

### State Transitions and Invariants

Кто ходит в беседе обучения:

```mermaid
---
title: "Ход модели и раунд кода в обучении"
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
    direction LR
    state "Раунд идёт: ход кода или модели" as running
    state "Конец раунда записан" as ended
    state "Остановлен или упал, конец пуст" as halted
    state "Ответ: ход модели" as answer
    [*] --> running : «Обучить»
    running --> ended : итог раунда
    running --> halted : остановка, сбой
    halted --> running : повтор после сбоя
    halted --> answer : сообщение пишет stopped
    ended --> answer : сообщение
    answer --> ended : ответ текстом
    answer --> running : retrain
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    class running,ended,halted changed
    class answer new
```

Кто делает шаг внутри идущего раунда — повтор базы, предложение, оценка версии, итог — показывает схема «Ход раунда» в [trainer-optimizer](../trainer-optimizer/design-training.md#ход-раунда). Повтор после сбоя возвращает ход тому, кто упал: модели — в предложении, коду — в повторах и оценке.

**Invariants**

1. От сотрудника сообщение и повтор принимает только тренер, который является корнем беседы обучения, и только когда правило продолжения не нашло причины закрытия и, для оживления, проверки старта прошли. Тренеру прогона сообщения передаёт только его чат, а законченного он будит только после проверок оживления.
2. Слот с записанным результатом — кончившийся повтор, оценённая задача, оценённый тест — не стартует снова; оборванный запуск стартует заново только в шаге оживления, и `retry` конец раунда не пишет.
3. У раунда обучения не больше одной версии; включить можно только оценённую версию последнего раунда.
4. Судья обучения и прогона — агент `judge` на модели своей версии, какую бы модель ни выбрал сотрудник тренеру.
5. Агенту беседы сабагента выбор модели не записывается.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Отправка, повтор и выбор модели действуют только в беседе владельца, то есть начавшего: чужая беседа отвечает `THREAD_NOT_FOUND` и администратору. Оживление обучения проверяет права начавшего по его текущим ролям, как старт, поэтому снятое право действует со следующего сообщения (AC-06.1). Тренера прогона будит только чат того же сотрудника, и при оживлении право обучать своих агентов проверяется заново.
- **Input Validation**: `retrain` не принимает аргументов. Выбор модели проверяет `AccessGate`.
- **Sensitive Data Handling**: защита повторов и запусков тестов не меняется: меняющие вызовы записываются, а не отправляются, вопросов сотруднику нет. В лог идут id беседы, агента и начавшего, причина отказа и число перезапущенных запусков; текст сообщений в лог не идёт.

## Risks and Mitigation

- **Беседа тренера тратит без своего предела** — раунды и просьбы складываются, а чат может вернуться к тренеру прогона и без нового сообщения сотрудника. Вероятность средняя. Расход виден во вкладке, а сверху держит месячная квота.
- **Обучение, оборванное остановкой и затем продолженное вопросом, показывает неполный раунд** — тренер после ответа завершается, и вкладка показывает остановленный раунд: записанные оценки есть, а сравнения и совета нет. Вероятность низкая. Активацию решает человек, а полный раунд даёт просьба переобучить.
- **Старт нового обучения в ту же секунду, что и оживление прежнего** — оба проходят проверку, а частичный уникальный индекс ключа исключительности не пускает второго в живые статусы. Оживление тогда падает внутренней ошибкой, и ничего не записывается. Вероятность низкая; сотрудник видит ошибку и повторяет позже.
- **Перезапуск оборванного запуска оплачивает его второй раз** — оборванный повтор или судья успел потратить деньги до падения. Вероятность средняя, цена — один лишний запуск на оборванный слот. Принято: слоты с результатом не стартуют снова.
- **Модель класса Haiku путает вопрос и просьбу переобучить** — вызывает `retrain` на вопрос или не вызывает на просьбу. Вероятность средняя. Сотрудник видит новый пул или ответ и пишет ещё раз; лишний раунд можно остановить.
- **Сотрудник выбрал тренеру слабую модель** — разбор, критерии, версия и совет станут хуже. Выбор задач, повторы, судья и сравнение от модели тренера не зависят (KD-6), а активацию решает человек.

## Open Questions

- PRD называет базой раунда активную версию в момент сообщения, начавшего раунд. Дизайн берёт её в момент вызова `retrain`, который идёт в ходе, начатом этим сообщением: момент сообщения нигде не хранится. Разница бывает, только если активную версию сменили за секунды между сообщением и вызовом. Предложение — записать в PRD «в момент, когда тренер начинает раунд». Это не блокирует сборку; решает владелец.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-04 | Первая версия |
| 1.1 | 2026-12-04 | Для части `web`: поля вида беседы `training.agentName` и `training.round`, `TrainingView.round` и `startedAt` как начало последнего раунда; колонки `trainings.round` и `round_started_at` (KD-4, Contract Definitions, Data Model, Flow 1) |
| 1.2 | 2026-12-05 | Сообщение в корень `waiting`, чьё дерево потратило не меньше `cap_usd`, открывает новое окно расхода (DC-7, KD-2, Flow 3, Contract Definitions, Data Model, инвариант 2) |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-13 | Приведён к [trainer-optimizer design-training.md](../trainer-optimizer/design-training.md) 1.4: раунд с попытками и концом в `round_ends`, `retrain` без аргументов с целью из сообщения, ход модели по сообщению при пустом конце, оборванные слоты повторов и судьи, итог раунда в `notice` с `TrainingRound` (KD-3, KD-4, KD-5, KD-7, Contract Definitions, Data Model, State Transitions) |
| 1.5 | 2026-12-21 | `retrain` отказывает, когда прошлых задач меньше трёх |
| 1.6 | 2026-12-22 | `trainingRound` записи `notice` равен `null` только у раунда с концом `nothing_to_improve` без оценённой попытки (KD-7, Contract Definitions) |
| 1.7 | 2026-12-24 | У прогона своей беседы нет: тренер — сабагент чата, продолжают прогон сообщением в чат через `message_agent` без «Повторить», окна расхода и проверок оживления; причины закрытия — `working`, `agent_deleted`, `test_run` (Snapshot, KD-1 – KD-3, KD-5, KD-6, Terms, AC, Flows 2–3, Contract Definitions, инварианты, Security) |
| 1.8 | 2026-12-24 | Оживление тренера прогона чатом проходит проверки права и «один прогон», а новое сообщение сотрудника открывает окно расхода (Snapshot, KD-1, KD-2, инвентарь, AC, Flow 3, Contract Definitions, Data Model, инварианты, Security) |
| 1.9 | 2026-12-25 | Отчёты запусков раунда в разговор тренера обучения не входят; после ответа сотруднику в незаконченном раунде концы запусков не вызывают модель (KD-5) |
| 1.10 | 2026-12-30 | Конец задачи — служба `TaskEnder` |
| 1.11 | 2027-01-01 | По PRD 1.8 и [trainer-optimizer design-training.md](../trainer-optimizer/design-training.md) 2.0: потолка и окна расхода нет, законченного тренера прогона чат будит после проверок права и «один прогон» (KD-1, KD-2); раунды — список `trainings.rounds`, одна версия в раунде, `trainingRound` — номер и конец раунда (KD-3 – KD-5, KD-7, AC, Flows, Contract Definitions, Data Model, инварианты, Risks) |
