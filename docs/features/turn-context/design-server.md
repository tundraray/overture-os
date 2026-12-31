# Контекст хода и управление ходом — дизайн части `server`

**Status:** Approved · **Date:** 2026-12-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-append-only-history.md](../context-compaction/design-append-only-history.md#contract-definitions)

## Snapshot

**Overview.** Модель получает в начале запроса блок с датой, поясом и именем сотрудника, а каждое его сообщение — строку со временем отправки. Сотрудник сохраняет для беседы модель и уровень рассуждения, и они вступают в силу со следующего хода; сообщение может нести отметку «сначала согласовать», и тогда агент до одобрения только читает. Упавший ход повторяется особым сообщением очереди, которое будит корень и не пишет копии сообщения; событие сбоя хранит модель, которая упала, а модели после повтора не показаны события сбоя и продолжения. Сабагент, открывший карточку, шлёт родителю одно уведомление, а захват шага из очереди пропускает сотрудников, у которых уже работает столько агентов, сколько разрешил администратор.

- **Вне части**: подтверждение изменяющих вызовов, бриф глубокого агента, выбор модели при старте (цепочка «модель версии, затем модель по умолчанию»), месячная квота, общий предел шагов процесса.
- **Главный риск**: возврат блоков рассуждения провайдеру в цикле инструментов и цикл инструментов на уровне «выключено» проверены запросом только на Haiku 5.5; Sonnet и Opus 5.5 и модели Gemini не проверены, и Sonnet и Opus 5.5 до платной проверки в каталог не вносят ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Дата, пояс и имя — раздел начала запроса без часов; время отправки лежит в содержимом записи сообщения

Модели нужна дата, иначе «вчера» она угадывает. Блок контекста хода — раздел `turn` начала запроса (по образцу [step-prompt-block.md](../../code-system/patterns/step-prompt-block.md)), и несёт он только дату, пояс и имя. Системный текст повторяется слово в слово, а изменившийся блок модель получает сообщением платформы ([design-append-only-history.md](../context-compaction/design-append-only-history.md#contract-definitions)). Блок меняется в полночь по поясу сотрудника или когда меняется пояс или имя, то есть не чаще раза в сутки (NFR-03).

Точное время модель узнаёт из сообщений. Время отправки записывается в содержимое записи сообщения в момент, когда запись пишется: для сообщения в беседе это время вставки строки очереди, для первого сообщения беседы — время операции старта. При показе модели время стоит отдельной строкой перед текстом, в поясе, который действовал, когда модель увидела сообщение впервые. Время из колонки записи не годится: она хранит момент, когда агент взял сообщение (AC-01.2), а у ещё не записанной записи превью шага ставит время самого шага, и байты истории менялись бы от шага к шагу.

Пояс выбирается так: ход расписания — пояс расписания (AC-01.5); иначе пояс сотрудника из профиля; иначе пояс системы, и блок прямо говорит, что пояс сотрудника неизвестен (AC-01.6). Пояс сотрудника — колонка профиля рядом с языком и темой; интерфейс пишет её отдельным маршрутом, как язык и тему, и тот же пояс берётся по умолчанию для нового расписания (AC-01.9). Пробовали пояс последнего расписания: у большинства сотрудников расписаний нет.

#### KD-2: Выбор модели и уровня сохраняется сразу как выбор на следующий ход; шаг, который начинает ход, переносит его в модель беседы

Интерфейс сохраняет выбор, как только сотрудник отметил пункт меню, и выбор переживает перезагрузку (`uxrd.md` KD-1, TC-01). Но каждый шаг перечитывает строку беседы: если бы выбор сразу менял модель беседы, следующий шаг идущего хода пошёл бы на новой модели, а текущий ход должен дойти на прежней (AC-02.2). Поэтому у беседы два значения с разным смыслом: модель и уровень, на которых идёт ход (`model` и `reasoning`), и выбор на следующий ход (`next_model` и `next_reasoning`, пустые, пока выбора нет). Маршрут выбора проверяет модель и уровень и пишет только выбор на следующий ход (AC-02.4, NFR-01).

Ход начинает шаг корня, который доставляет сообщение сотрудника или сообщение повтора. До вызова модели такой шаг в одной записи с доставкой сообщения переносит выбор в модель и уровень беседы и очищает его, а затем вызывает модель уже на них. Если вызов упал, выбор остаётся перенесённым, и повтор идёт на нём; выбор, сохранённый после сбоя, повтор переносит так же, поэтому повтор после смены модели идёт на новой модели (`uxrd.md` KD-5). Беседы до первого сообщения не существует, и выбор новой беседы едет в теле первого сообщения: старт пишет его сразу в модель и уровень (AC-02.10). Если два первых сообщения одной беседы пришли одновременно, беседу создаёт одно из них, а второе доставляется в неё обычным сообщением, и его выбор не применяется. Модель без уровней рассуждения в каталоге принимает только «выключено», а выбор такой модели ставит уровень «выключено» (AC-02.5). Выбор в самом сообщении для идущей беседы отвергнут: выбор без отправки терялся бы при перезагрузке.

До первого сообщения интерфейс показывает, на какой модели начнётся новая беседа, если сотрудник ничего не выберет. Эту модель называет поле `startModel` списка `GET /api/access/models`, и вычисляет её та же цепочка, что старт главного агента беседы, поэтому показанное и стартовое не расходятся. Поле `defaultModel` из `GET /api/library/choices` не подошло: оно не учитывает модель версии агента чата.

#### KD-3: Рассуждение задаётся общей настройкой AI SDK, а блоки рассуждения хранятся в ответе и возвращаются той же модели

Установленные пакеты дают одну настройку вызова на все виды провайдеров: `reasoning` в `MastraModelSettings` (`@mastra/core` 1.85.0) передаётся в `LanguageModelV4CallOptions.reasoning` (`@ai-sdk/provider` 4.0.39). Адаптеры `@ai-sdk/anthropic` 4.0.107, `@ai-sdk/google` 4.0.124 и `@ai-sdk/openai-compatible` 3.0.94 сами переводят её в бюджет мышления, адаптивное мышление или `reasoning_effort`. Так снимается предположение PRD о переводе уровней по видам провайдеров: перевод делает SDK. Уровень «выключено» не передаёт ничего, и запрос идёт без настройки рассуждения. Haiku 5.5 думает по умолчанию: на «выключено» он тоже думает, а текст рассуждения приходит пустым, и такой пустой текст в вид беседы не попадает. Sonnet и Opus 5.5 мышление не выключают: так сказано в таблице моделей адаптера `@ai-sdk/anthropic` 4.0.107.

Anthropic в цикле инструментов ждёт ответ с вызовом вместе с его подписанным блоком мышления: Haiku 5.5 принимает продолжение и без блока, но тогда думает заново. Поэтому ответ модели хранит части рассуждения с метаданными провайдера и id модели, а шаг отправляет их обратно только той же модели. Anthropic получает их на любом уровне, кроме частей ответа старше начала запроса и частей, стоящих после вызова в своём ответе; остальные провайдеры — когда у вызова включено рассуждение. По типам `@ai-sdk/anthropic` такая часть превращается в блок `thinking` с подписью. Вариант «выключать рассуждение на продолжениях после инструментов» отвергнут: модели, которые думают всегда, его не выключают, и в цикле инструментов режим мышления менять нельзя. Тот же сохранённый текст рассуждения показывает лента (AC-02.6).

Вызов сжатия идёт на уровне беседы, как шаг: так он читает тот же кэш провайдера ([design-append-only-history.md](../context-compaction/design-append-only-history.md#key-decisions), KD-8).

#### KD-4: Согласование — метка на сообщении сотрудника, отметка «только читает» у встроенных инструментов и карточка нового вида от собственного инструмента

Метка «сначала согласовать» лежит в содержимом сообщения, как метка расписания, и шаг читает её из последнего сообщения корня. Это вторая метка такого рода, поэтому способ записан паттерном [message-mark.md](../../code-system/patterns/message-mark.md). В отличие от метки расписания ([personal-assistant design-core.md](../personal-assistant/design-core.md), KD-13), метку согласования применяют только шаги самого корня: сабагент, запущенный раньше, продолжает работать со своими инструментами (AC-03.7). Режим согласования действует, пока открыта карточка `propose_steps` корня, а без неё — пока у последнего сообщения корня есть метка и после него не был предложен и одобрен порядок действий ([personal-assistant design-core.md](../personal-assistant/design-core.md#как-ассистент-ведёт-отложенные-вызовы)); одобрение — успешный результат инструмента `propose_steps`, карточка которого открыта после этого сообщения, прочитанный из таблицы истории, а не из загруженной части, которую могло укрыть сжатие.

В режиме согласования модель видит раздел `mode:plan` и тот же список инструментов, что в обычном ходе, а изменяющие вызовы и запуск сабагента отклоняет правило вызова `planRefusal` (AC-03.1; [design-append-only-tools.md](../context-compaction/design-append-only-tools.md#contract-definitions)). У инструмента MCP признак чтения `readOnly`; встроенный инструмент несёт такую же отметку `readOnly`, а без неё считается изменяющим. Отметку ставят: чтение памяти и блокнота, `task_get`, `task_list`, `list_agents`, `read_skill`, `read_tool_result`, `search_tool_result`, `ask_user` и читающие инструменты `apps/api`. У инструмента, которому карточка нужна только для части вызовов (`run_code`), исполняются вызовы без карточки, как в ходе расписания с доступом на чтение.

Порядок действий агент предлагает своим инструментом `propose_steps`. Он стоит в списке всегда, а вне режима согласования, то есть и после одобрения, его вызов отклоняется с причиной `not_allowed` без карточки. В режиме согласования вызов `propose_steps` открывает карточку вида `agents.action_plan` через путь подтверждения (AC-03.2). Одобрение запускает инструмент, и его результат велит действовать; отклонение даёт результат `rejected`, и агент остаётся в режиме чтения (AC-03.4). Пробовали `propose_plan` тренера: это инструмент пробного запуска, его принимают сообщением.

#### KD-5: Повтор — сообщение очереди `retry`, которое будит упавший корень и не пишет записи

Сообщение сотрудника пишет запись истории, поэтому повтор идёт другим путём. Повтор отправляет корню сообщение вида `retry` с флагом оживления: оно будит закрытый корень тем же продолжением, что и новое сообщение, но записи истории не даёт (AC-04.1). Перезапуск агента отвергнут: он создаёт новую беседу с пустой историей.

Повтор принимается по строке корня, удержанной в транзакции вставки сообщения: она стоит в статусе `failed`, и причина сбоя в ней — не отказ по квоте и не отключённая учётная запись (AC-04.6). После нового сообщения или первого повтора корень уже не `failed`, поэтому второй запрос отклоняется (AC-04.3, AC-04.4). Удержание строки задачи перед вставкой — порядок записи очереди, и двух повторов одного сбоя он не пропускает.

Модель не видит событий `failed` и `continued`: сборщик сообщений провайдера пропускает их, как пропускает записи состояния вызова инструмента. В истории и в ленте оба события остаются (AC-04.2). Иначе после «Повторить» модель читала строки о сбое и продолжении и отвечала на них, а не на сообщение сотрудника. Все остальные события модель видит строкой события.

#### KD-8: Событие истории называет модель вызова, и блок ошибки берёт её из события `failed`

Блок ошибки ответа называет модель, которая упала. Вид беседы такой модели не хранит: `chat.model` — модель следующего хода, а `model` корня в дереве агентов — модель текущего хода, и после нового выбора или повтора на новой модели обе расходятся с упавшей. Поэтому содержимое записи `event` несёт обязательное поле `model`, которое может быть `null`. Событие `failed` пишет в него модель сессии, на которой шёл упавший вызов, — и при ошибке модели, и при отказе `AccessGate`. Событие `failed` сбоя, который записал runtime (упавший или потерянный шаг), пишет `null`: такой конец задачи не называет вызова модели. Остальные события (`continued`, `interrupted`, `stopped`, `stopped_with_parent`, `compacted`, `compaction_failed`, `forked`) пишут `null`. Своего вида записи и колонки нет: событие `failed` и есть запись о сбое. Форма содержимого объявлена в `agents` и в `contracts`, и каждое место, которое пишет событие, задаёт поле явно, поэтому пропуск ловит проверка типов.

#### KD-6: Ожидание сабагента — сообщение `child_waiting` родителю в коммите, который открывает первую карточку сабагента

Шаг инструментов сабагента открывает карточку в своём коммите. Если у сабагента в этот момент нет другой открытой карточки, тот же коммит ставит прямому родителю сообщение `child_waiting` с id сабагента и тем, чего он ждёт (AC-05.1, AC-05.2, AC-05.5). Пока карточка открыта, новых уведомлений нет; когда все карточки закрыты, следующая снова даст уведомление (AC-05.3). Отдельной отметки «уведомлён» не нужно: открытые карточки сабагента и есть его ожидание.

Родитель, который ждёт детей, просыпается от `child_finished` и от `child_waiting`: сообщение `child_waiting` будит его, если сам родитель не ждёт сотрудника. Иначе уведомление ждёт в очереди до его следующего шага. Шаг родителя пишет уведомление записью `notice`. Пробовали счётчик решений сотрудника: его видит только интерфейс.

#### KD-7: Лимит запущенных агентов — условие запроса захвата; причина ожидания выводится при чтении

Захват шага берёт самую старую задачу в очереди, у владельца которой работающих задач меньше лимита (AC-06.1, AC-06.2). Шаги захватывает один процесс, по одному за раз ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md)), поэтому счёт в запросе точен и лимит не превышается. Проверка после захвата пришлось бы откатывать захват, а в отдельном запросе счёт мог бы устареть. Лимит — ключ настроек ([keyed-settings.md](../../code-system/patterns/keyed-settings.md)), который захват читает в своей транзакции; 0 снимает лимит. Задача без владельца — работа самой платформы — лимитом не ограничена.

Статус задачи в очереди не меняется. Причину «лимит запущенных агентов» вид беседы и агента выводит при чтении: задача стоит в очереди, а у её владельца работает не меньше задач, чем лимит (AC-06.4). Поле статуса «почему жду» в строке задачи отвергнуто: его пришлось бы держать в согласии с каждым захватом и концом шага.

## Terms

- **Шаг** — один вызов обработчика задачи runtime: для агента это вызов модели или исполнение вызовов инструментов.
- **Захват** — транзакция, в которой процесс шагов берёт задачу из очереди и переводит её в `running`.
- **Очередь сообщений** — таблица `runtime_inbox`: сообщения задаче, которые получит её следующий шаг. Сообщение может разбудить ждущую задачу или оживить законченную.
- **Корень** — главный агент беседы; задача без родителя.
- **Метка сообщения** — поле содержимого сообщения сотрудника, которое меняет правила шагов его хода: метка расписания и метка согласования.
- **Блок промпта шага** — раздел начала запроса, который шаг собирает из таблиц; модель получает его в системном тексте, а изменившийся — сообщением платформы.
- **Карточка** — вопрос сотруднику, на котором агент стоит: задача-вопрос runtime с записью `tool_confirmation` в истории агента.

## Part

- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md) (runtime — владелец задач), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) (порт прав и каталог моделей), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов), [ADR-0025](../../adr/ADR-0025-settings-key-table.md) (таблица настроек по ключу)

**Out of scope**

- Экраны: выбор модели, переключатель согласования, карточка «Порядок действий», кнопка «Повторить», причина ожидания и поля администратора строит часть `web` по контракту ниже.
- Модель и уровень расписания: запуск расписания идёт на модели агента с уровнем «выключено».
- Беседы сабагентов и глубоких агентов, запущенных агентом: у них нет выбора модели, метки согласования и повтора. Выбор модели принимает любой живой корень сотрудника — главная беседа, ветка, «Беседа рядом», беседа обучения и беседа прогона.
- Живой поток рассуждения во время ответа: текст рассуждения появляется в истории вместе с ответом.
- Подписи мышления Gemini на вызовах инструментов: шаг их не хранит.

**Constraints**

- **Кэш промпта (NFR-03).** Блок контекста меняется не чаще раза в сутки (KD-1), а время отправки лежит в содержимом записи, поэтому история между шагами байт в байт та же. Смена модели или уровня сбрасывает кэш один раз: у провайдера другой ключ кэша.
- **Отказ на сервере (NFR-01).** Маршрут выбора и первое сообщение проверяют модель и уровень сами, независимо от интерфейса (KD-2).
- **Изоляция (NFR-02).** Блок контекста строится только по владельцу задачи шага, а время сообщений — из истории его же дерева.
- **Только дописывание истории.** Повтор не трогает упавший ответ и событие `failed`: продолжение пишет событие `continued` после них.
- **Схема и база.** Строку ключа настроек `running_agents_settings` создаёт миграция встроенных строк.
- **Настройки в базе.** Лимит — ключ настроек в панели администратора, а не переменная окружения.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Блок контекста хода | [step-prompt-block.md](../../code-system/patterns/step-prompt-block.md) | new | раздел `turn` после памяти; разделы начала запроса — единственный способ показать модели живое состояние |
| Метка согласования | [message-mark.md](../../code-system/patterns/message-mark.md) — новый паттерн, KD-4 | new | вторая метка после метки расписания; читается из последнего сообщения корня |
| Отметка `readOnly` встроенного инструмента | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | поле объявления инструмента рядом с `attendedOnly`; отбор кандидатов и правила вызова читают её |
| `propose_steps` и карточка `agents.action_plan` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | собственный инструмент агента, как `ask_user`; пробовали `propose_plan` тренера — он только для пробного запуска |
| Ключ `running_agents_settings` | [keyed-settings.md](../../code-system/patterns/keyed-settings.md) | new | группа из одного значения; другие ключи настраивают библиотеку, модели и вход, а не исполнение |
| Пояс сотрудника | — | new | колонка профиля и маршрут, как `language` и `theme`; пояс расписания относится к расписанию |
| Уровень рассуждения и выбор на следующий ход | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | колонки `conversations`; у адаптеров провайдеров и в беседе рассуждения нет, а одна колонка `model` не держит сразу ход и выбор (KD-2) |
| Уровни рассуждения модели | — | extended | `reasoning_levels` записи каталога моделей ([model-catalogue design-catalogue.md](../model-catalogue/design-catalogue.md)) |
| Модель старта новой беседы | [port-module-split.md](../../code-system/patterns/port-module-split.md) | extended | поле списка моделей сотрудника; цепочку модели берёт общую с `resolveStart`; `defaultModel` выбора библиотеки не учитывает модель версии агента чата |
| Сообщения очереди `retry` и `child_waiting` | [step-handler.md](../../code-system/patterns/step-handler.md) | new | виды сообщений агента рядом с `user_message` и `agent_message`; `interrupt` не оживляет задачу, `child_finished` принадлежит runtime |
| Условие лимита в захвате | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | условие запроса поиска готовой задачи и частичный индекс по владельцу работающих задач |
| Модель в событии истории | — | extended | поле содержимого `event`; `chat.model` и модель корня в дереве агентов — модели следующего и текущего хода, а не упавшего вызова (KD-8) |
| Сборщик сообщений провайдера `buildProviderMessages` | — | extended | пропускает `failed` и `continued`, как записи состояния вызова (KD-5) |
| Время шага | системное время, `new Date()` | reused | то же время, что у `ModelClient`; тесты задают дату через `vi.setSystemTime` |

## Acceptance Criteria

### FR-01: Контекст хода в каждом шаге

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7, AC-01.8, AC-01.9
- Сообщение, которое ждало в очереди, показывает модели время вставки в очередь, а не время, когда агент его взял (AC-01.2).
- Шаг сжатия несёт то же начало запроса и ту же историю, что шаги модели перед ним, поэтому видит тот же блок контекста.

### FR-02: Модель и уровень рассуждения беседы

- From the PRD: AC-02.1, AC-02.3, AC-02.4, AC-02.5, AC-02.6, AC-02.7, AC-02.8, AC-02.9, AC-02.10
- Выбор, сохранённый, пока агент работает, действует с шага, который доставляет следующее сообщение сотрудника или повтор; шаги текущего хода идут на прежней модели (AC-02.2).
- Повтор упавшего хода идёт на выборе, который перенёс упавший шаг, а если после сбоя сохранён новый выбор — на нём.
- Уровень в первом сообщении без модели отклоняется: 400 `VALIDATION_FAILED`, беседа не создаётся.
- Первое сообщение с недопустимым выбором отклоняется целиком: беседа не создаётся.
- Если администратор снял отметку рассуждения с модели, следующие шаги беседы идут без рассуждения, а уровень беседы не меняется.

### FR-03: Сообщение в режиме согласования

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5, AC-03.6, AC-03.7
- Вызов изменяющего инструмента до одобрения отклоняется с причиной `plan_not_approved`, хотя инструмент стоит в списке запроса.

### FR-04: Повтор упавшего хода на месте

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7

### FR-05: Родитель узнаёт, что сабагент ждёт сотрудника

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-05.5, AC-05.6
- Родитель, который сам ждёт ответа сотрудника на свою карточку, получает уведомление в следующем шаге после этого ответа, а не будится им.

### FR-06: Лимит запущенных агентов на сотрудника

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4, AC-06.5, AC-06.6, AC-06.7

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — сообщение с контекстом хода"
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
    @keyframes lit_tcs2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет в беседе"])
    subgraph os["Overture OS"]
        web["1 · web<br/>беседа и панель"]
        api["2 · api<br/>шаги агентов"]
        pg[("Postgres<br/>очередь, история")]
    end
    llm(["провайдер модели"])
    entry --> web
    web e1@-->|"сообщение, выбор, метка"| api
    api e2@-->|"очередь, захват"| pg
    api e3@-->|"контекст, уровень"| llm
    llm e4@-->|"ответ, рассуждение"| api
    api e5@-->|"запись хода"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcs2 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcs2 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcs2 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcs2 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcs2 6s linear 4.8s infinite
    class entry entry
    class web,api,pg changed
    class llm unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Контейнеры — api, runtime и Postgres; в Postgres часть хранит профиль сотрудника, беседу, каталог моделей, ключ настроек и индекс задач runtime ([Data Model](#data-model)). Внешних систем своих нет; к провайдеру модели вызов уходит с уровнем рассуждения и блоками рассуждения прошлых ответов.

#### C3 · Components: api

**api — от сообщения до вызова модели**

```mermaid
---
title: "C3 · Components — api, сообщение до вызова модели"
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
    @keyframes lit_tcc3{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST сообщения беседы"])
    subgraph apiBox["api"]
        svc["1 · ConversationsService<br/>проверяет выбор"]
        ops["2 · ControlOperations<br/>StartOperations"]
        inbox["3 · Inbox<br/>сообщение и пробуждение"]
        disp["4 · Dispatcher<br/>захват с лимитом"]
        step["5 · шаг агента<br/>контекст, метки, выбор"]
        client["6 · ModelClient<br/>уровень и рассуждение"]
        gate["AccessGate<br/>модель разрешена"]
    end
    pg[("Postgres")]
    llm(["провайдер модели"])
    entry --> svc
    svc e1@-->|"текст, выбор, метка"| ops
    svc -->|"вердикт модели"| gate
    ops e2@-->|"сообщение"| inbox
    inbox e3@-->|"строка очереди"| pg
    pg e4@-->|"готовая задача"| disp
    disp e5@-->|"шаг с сообщениями"| step
    step e6@-->|"промпт и история"| client
    client e7@-->|"запрос"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_tcc3 8.4s linear 7.2s infinite
    class entry entry
    class svc,ops,inbox,disp,step,client changed
    class gate,pg,llm unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

- `ConversationsService` проверяет выбор модели и уровня — маршрутом выбора и первым сообщением: вердикт `AccessGate` по модели вместе с квотой, готовность провайдера и отметку рассуждения в каталоге. Тот же сервис добавляет маршрут повтора.
- `ControlOperations` кладёт в сообщение очереди метку согласования и ставит сообщение `retry`; `StartOperations` пишет выбор в беседу, а метку и время отправки — в первую запись беседы.
- `Inbox` по новому правилу будит родителя, ждущего детей, сообщением `child_waiting`.
- `Dispatcher` читает лимит в транзакции захвата и передаёт его в запрос поиска готовой задачи.
- Шаг агента собирает блок контекста хода, читает метки сообщений корня ([message-mark.md](../../code-system/patterns/message-mark.md)), в начале хода корня до вызова модели переносит выбор на следующий ход в модель беседы вместе с доставкой сообщения и, пока действует согласование, добавляет раздел `mode:plan`. Его шаг инструментов отклоняет изменяющие вызовы до одобрения и в коммите, открывающем первую карточку сабагента, ставит родителю `child_waiting`.
- `ModelClient` передаёт уровень, если модель отмечена в каталоге, получает части рассуждения ответа и возвращает провайдеру прошлые части той же модели.
- Список моделей сотрудника называет модель старта новой беседы. `MyAccessController` берёт активную версию встроенного агента `chat` через порт `RecordLibrary` и передаёт её в `AccessService` входом, как уже передаёт готовность провайдеров ([port-module-split.md](../../code-system/patterns/port-module-split.md)): `AccessService` не зависит от `LibraryService`, иначе модули замкнулись бы в цикл. Модель считает тот же код цепочки, что `resolveStart` для корня беседы: модель версии, иначе `AccessGate.defaultChatModel`.

### Runtime Flows

#### Flow 1: Сообщение с выбором модели и время отправки

**Starts when:** сотрудник выбирает модель и уровень, а затем отправляет сообщение, for AC-01.1, AC-01.2, AC-01.7, AC-02.1, AC-02.2, AC-02.4, AC-02.6

```mermaid
---
title: "Сообщение с выбором модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf1 12s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcf1 12s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_tcf1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: PUT выбора модели и уровня
    alt модель или уровень недоступны
        API-->>E: 409 MODEL_REFUSED с причиной
    else выбор допустим
        API->>DB: выбор на следующий ход
        API-->>E: 200 с выбором
        E->>API: POST сообщения
        API->>DB: строка очереди, время вставки
        Note over API,DB: шаг начала хода доставляет сообщение с sentAt и до вызова переносит выбор в модель беседы
        API->>LLM: блок даты, история со временем отправки, выбранные модель и уровень
        LLM-->>API: ответ и части рассуждения
        API->>DB: ответ с частями рассуждения
        API->>E: событие ленты
    end
```

Отказ возвращается до записи, и выбор беседы остаётся прежним. Шаги идущего хода до доставки сообщения идут на модели беседы. Шаг, который доставляет сообщение, начинает новый ход: до вызова модели он в одной записи с доставкой переносит выбор на следующий ход в модель и уровень беседы и вызывает модель уже на них. Если вызов упал, выбор остаётся перенесённым. Новая беседа не знает маршрута выбора: выбор едет в теле первого сообщения, а старт пишет задачу корня, беседу с выбранными моделью и уровнем и первую запись `task` со временем операции старта (AC-02.10). До первого сообщения кнопка выбора показывает модель из поля `startModel` списка моделей сотрудника.

#### Flow 2: Согласование порядка действий

**Starts when:** сотрудник отправляет сообщение с меткой согласования, for AC-03.1, AC-03.2, AC-03.3, AC-03.4

```mermaid
---
title: "Согласование порядка действий"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf2{0%,6%{stroke:#991b1b;stroke-width:6px}6.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf2 18s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tcf2 18s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcf2 18s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tcf2 18s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcf2 18s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcf2 18s linear 6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcf2 18s linear 7.2s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcf2 18s linear 8.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcf2 18s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_tcf2 18s linear 10.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcf2 18s linear 12s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_tcf2 18s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_tcf2 18s linear 14.4s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_tcf2 18s linear 15.6s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:lit_tcf2 18s linear 16.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST сообщения с plan
    API->>DB: сообщение с меткой согласования
    API-->>E: 202
    API->>LLM: шаг с разделом mode:plan
    LLM-->>API: вызов propose_steps со шагами
    API->>DB: карточка agents.action_plan, корень ждёт
    API->>E: карточка «Порядок действий»
    E->>API: POST решения карточки
    API->>DB: решение, корень в очереди
    alt одобрено
        API->>LLM: результат propose_steps, режим снят
        LLM-->>API: изменяющие вызовы с подтверждением
        API-->>E: карточки подтверждения и ответ
    else отклонено
        API->>LLM: результат rejected, только чтение
        LLM-->>API: короткий ответ без действий
        API-->>E: ответ в ленте
    end
```

Одобрение — успешный результат `propose_steps`, карточка которого открыта после сообщения с меткой (KD-4). Следующий шаг видит его, в том же ходе сообщает модели, что режим согласования больше не действует, и изменяющие вызовы идут через свои карточки, как без согласования (AC-03.3). Отказ оставляет корень в режиме чтения до следующего сообщения без метки (AC-03.6). Если вопрос не требует действий, модель отвечает текстом и `propose_steps` не зовёт (AC-03.5).

#### Flow 3: Повтор упавшего хода

**Starts when:** сотрудник жмёт «Повторить» у сбоя корня, for AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6

```mermaid
---
title: "Повтор упавшего хода"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf3{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf3 10.8s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tcf3 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcf3 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcf3 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcf3 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcf3 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_tcf3 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_tcf3 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_tcf3 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST повтора беседы
    Note over API,DB: строка корня удержана в транзакции вставки
    alt корень failed со сбоем ответа
        API->>DB: сообщение retry, корень снова в очереди
        API-->>E: 202
        API->>DB: захват шага корня
        API->>LLM: та же история без failed и continued
        LLM-->>API: новый ответ
        API->>DB: событие continued и ответ после упавшего
        API->>E: событие ленты
    else беседа продолжена, повтор идёт или отказ
        API-->>E: 409 RETRY_NOT_AVAILABLE
    end
```

Сообщение `retry` не пишет записи, поэтому сообщение сотрудника в истории одно. Упавший ответ и событие `failed` остаются на месте; продолжение пишет `continued`, а новый ответ встаёт после них (AC-04.2). Модели оба события не показаны (KD-5). Если повтор снова упал, корень опять `failed`, и его снова можно повторить (AC-04.5).

#### Flow 4: Сабагент ждёт сотрудника

**Starts when:** шаг инструментов сабагента открывает карточку, for AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-05.6

```mermaid
---
title: "Уведомление родителю об ожидании сабагента"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf4{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf4 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tcf4 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcf4 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tcf4 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_tcf4 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tcf4 8.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tcf4 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    API->>LLM: шаг сабагента
    LLM-->>API: вызов инструмента с карточкой
    API->>DB: карточка сабагента и child_waiting родителю
    Note over API,DB: уведомление только при первой открытой карточке, родитель проснулся
    API->>LLM: шаг родителя с записью notice
    LLM-->>API: текст сотруднику о том, что сабагент ждёт
    API->>DB: ответ родителя, родитель снова ждёт
    API->>E: событие ленты
```

Уведомление называет сабагента и то, чего он ждёт: подтверждения, ответа на вопрос или инструкции (AC-05.1). Если родитель — главный агент беседы, его ответ виден сотруднику (AC-05.4). Глубокий агент, разбуженный раньше конца своих сабагентов, закрывает открытые вызовы `task` как «ещё работает» и после шага ждёт сообщений. Отчёт каждого оставшегося сабагента приходит обычным `child_finished` и будит его отдельно (AC-05.6).

#### Flow 5: Захват шага при лимите

**Starts when:** процесс шагов ищет готовую задачу, а сотрудник читает беседу, for AC-06.1, AC-06.2, AC-06.3, AC-06.4, AC-06.6

```mermaid
---
title: "Захват шага при лимите"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tcf5{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_tcf5{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tcf5 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_tcf5 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_tcf5 6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_tcf5 6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_tcf5 6s linear 4.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    API->>DB: захват самой старой задачи владельца с местом
    Note over API,DB: лимит прочитан в транзакции захвата, работающих у владельца меньше лимита
    API->>LLM: шаг захваченной задачи
    E->>API: GET беседы
    API->>DB: задачи дерева, работающие задачи владельца
    Note over API,DB: задача в очереди при полном лимите получает причину agent_limit
    API-->>E: вид беседы с waitReason
```

Задача сотрудника, у которого все места заняты, остаётся в очереди и не падает; захват берёт следующую по возрасту задачу другого сотрудника (AC-06.2). Когда шаг его агента заканчивается, следующий захват видит свободное место. Агент в ожидании сообщения, детей или сотрудника стоит в статусе `waiting` и в счёт не идёт (AC-06.3); в счёт идут все задачи владельца в `running`, какого бы вида ни был агент (AC-06.7).

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)); маршруты `/api/admin/...` — только для администратора.

- **`POST /api/threads/:threadId/messages`** — отправляет сообщение беседе, первое сообщение создаёт её. Необязательные поля тела — `model`, `reasoning` и `plan`. Возвращает 202. Отказ по выбору у первого сообщения — 409 `MODEL_REFUSED`, беседа при этом не создана. Если два первых сообщения одной беседы пришли одновременно, беседу создаёт одно; второе получает 202 и доставляется в неё обычным сообщением, а его `model` и `reasoning` не применяются.
- **`PUT /api/threads/:threadId/model`** — сохраняет выбор модели и уровня беседы на следующий ход, тело `{ model, reasoning }`. Возвращает 200 с сохранённым `{ model, reasoning }`. 404 `THREAD_NOT_FOUND` — беседы нет, она чужая или это беседа сабагента; 409 `MODEL_REFUSED` — выбор недопустим, прежний выбор остаётся.
- **`POST /api/threads/:threadId/retry`** — повторяет упавший ход корня беседы; тела нет. Возвращает 202 без тела. 404 `THREAD_NOT_FOUND` — беседы нет или она чужая; 409 `RETRY_NOT_AVAILABLE` — корень не в статусе `failed` или упал отказом по квоте или отключённой учётной записи.
- **`GET /api/threads/:threadId/history`** — вид беседы; в `chat` есть `reasoning`, `retryable` и `waitReason`, в записях истории — поля содержимого ниже.
- **Вид агента** (`AgentViewSchema`) несёт `waitReason`; его несёт каждый маршрут, который отдаёт агента: дерево беседы и история агента.
- **`POST /api/decisions/:decisionId`** — существующий ответ на карточку. Карточку `agents.action_plan` одобряют `approve: true` и отклоняют `approve: false`; другие поля тела к ней не применяются.
- **`GET /api/auth/me`** — в ответе есть `timeZone`.
- **`PUT /api/auth/me/time-zone`** — сохраняет пояс браузера сотрудника, тело `{ timeZone }`. Возвращает 204. 400 `VALIDATION_FAILED` — пояс не из базы поясов IANA.
- **`GET /api/access/models`** — модели, разрешённые сотруднику для чата; у каждой — `reasoningLevels`, в ответе — `startModel`.
- **`GET /api/admin/models`, `POST /api/admin/models`, `PATCH /api/admin/models/:id`** — у модели назначения `chat` есть поле `reasoningLevels`; правка пишет аудит.
- **`GET /api/admin/settings/running-agents`** — лимит запущенных агентов: `{ perUser, updatedAt }`.
- **`PUT /api/admin/settings/running-agents`** — задаёт лимит, тело `{ perUser }`. Возвращает новое значение с `updatedAt` и пишет `admin_change` с ключом `running_agents_settings`. 400 `VALIDATION_FAILED` — число отрицательное или дробное.

**Выбор модели и уровня: поля** (тело `PUT .../model` и поля первого сообщения)

- `model` — id модели каталога, которую сотрудник выбрал для беседы. В первом сообщении необязательное: без него модель выбирается по цепочке старта (AC-02.3). В сообщении идущей беседы поля `model` и `reasoning` не принимаются (400 `VALIDATION_FAILED`): выбор там сохраняет маршрут выбора.
- `reasoning` — уровень рассуждения: `off` или один из уровней модели (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`). В первом сообщении необязательное, по умолчанию `off`, и принимается только вместе с `model`: без него — 400 `VALIDATION_FAILED`. Для модели без уровней допустим только `off`.
- `plan` — поле сообщения: `true`, когда оно отправлено в режиме согласования; необязательное.

**Ошибка `MODEL_REFUSED`** — статус 409; поле `reason` — причина отказа вердикта `AccessGate` по модели (`model_not_allowed`, `no_models_allowed`, `model_not_connected`, `quota_exhausted`, `owner_disabled`), причина неготовности провайдера из `unavailableReason` списка `GET /api/access/models`, или `reasoning_not_supported`, когда выбран уровень, которого нет среди уровней модели. Первое сообщение с недопустимым выбором получает этот код, а не `START_REFUSED`.

**Список моделей сотрудника: поле `startModel`**

- `startModel` — id модели, на которой начнётся новая беседа с главным агентом, если в первом сообщении нет `model`: модель активной версии агента чата, а без неё — модель чата по умолчанию; `null`, когда не задана ни одна. Цепочка та же, что у старта корня беседы (KD-2). Права и провайдера поле не проверяет: модели может не быть в `models` или она может не работать, и тогда первое сообщение без выбора получает отказ старта. Уровень такой беседы — `off`.

**Вид беседы `chat`: поля части**

- `model`, `reasoning` — модель и уровень, на которых пойдёт следующий ход: сохранённый выбор, а без него — модель и уровень беседы. Модель, на которой идёт текущий ход, — поле `model` вида корня в дереве агентов.
- `retryable` — `true`, когда корень `failed` и причина сбоя — не `quota_exhausted`, не `owner_disabled` и не `model_refused` ([agent-harness](../agent-harness/design-core.md#key-decisions), KD-8). После нового сообщения или принятого повтора — `false`.
- `waitReason` — `agent_limit`, когда корень стоит в очереди, а у сотрудника работает не меньше агентов, чем лимит; иначе `null`.

**Вид агента: поле `waitReason`**

- `waitReason` — то же значение и то же правило для любого агента дерева.

**Записи истории: поля содержимого части**

- `task.sentAt`, `user_message.sentAt` — время отправки, ISO 8601 с часовым поясом UTC; у записи `task` сабагента — `null`.
- `task.plan`, `user_message.plan` — сообщение отправлено в режиме согласования.
- `model_answer.reasoning` — текст рассуждения модели перед ответом; `null`, если модель не рассуждала или текст рассуждения пуст. Метаданные провайдера в вид не попадают.
- `event.model` — обязательное поле: id модели упавшего вызова у события `failed`; `null` у `failed` сбоя, который записал runtime, и у остальных событий (KD-8).

**Карточка `agents.action_plan`**

- Значение вида карточки в `ConfirmationKindSchema`. Поле `tool` — `propose_steps`, `content` — `{ steps }`: шаги порядка действий по порядку, от 1 до 20 строк. Итог карточки в ленте — поле `resolution.approve`.

**Профиль сотрудника**

- `timeZone` — пояс браузера сотрудника, имя IANA; `null`, пока интерфейс его не сообщил.

**Модель каталога**

- `reasoningLevels` — уровни рассуждения, которые принимает модель, по возрастанию; пусто — модель не рассуждает ([model-catalogue design-catalogue.md](../model-catalogue/design-catalogue.md)).

**Runtime settings**

- `running_agents_settings.perUser` — по умолчанию `4`; сколько агентов одного сотрудника работают одновременно; `0` — без лимита. Действует со следующего захвата.

**Модель видит** (тексты для модели на английском; формулировки — у реализации)

- Блок контекста хода: дата с днём недели, пояс и его смещение от UTC на начало этой даты, имя сотрудника, если оно не пустое. Пояс системы помечен как пояс системы.
- Строка времени отправки перед текстом каждого сообщения сотрудника и первой записи корня, в поясе, который действовал, когда модель увидела сообщение впервые.
- Раздел `mode:plan`, пока действует согласование: только читать, предложить порядок действий через `propose_steps` или ответить текстом.
- Запись `notice` у родителя: какой сабагент ждёт сотрудника и чего.
- Каждое событие истории строкой события, кроме `failed` и `continued` (KD-5).

### Data Model

- **`identity_users.time_zone`** — пояс сотрудника, пустой, пока интерфейс его не сообщил. Пишет только маршрут сотрудника; значение проверено на запись, поэтому шаг не встречает неизвестный пояс.
- **`conversations.reasoning`** — уровень рассуждения, на котором идёт ход, по умолчанию `off`; CHECK пускает значения `ReasoningLevelSchema`. Старт пишет выбранный уровень корня, сабагенту — `off` (AC-02.7).
- **`conversations.next_model`, `conversations.next_reasoning`** — выбор на следующий ход; пустые, пока выбора нет. Пишет маршрут выбора, очищает шаг, который начинает ход корня. Ответвление берёт модель и уровень исходной беседы с учётом её выбора на следующий ход (AC-02.8).
- **`models.reasoning_levels`** — уровни рассуждения модели каталога ([model-catalogue design-catalogue.md](../model-catalogue/design-catalogue.md)).
- **`settings`** — ключ `running_agents_settings` в реестре и строка по умолчанию со значением `4`.
- **`runtime_tasks`** — частичный индекс по владельцу среди задач в `running`: счёт работающих задач владельца в запросе захвата и в виде беседы.
- **`messages.content`** — у `task` и `user_message` есть `sentAt` и `plan`, у `model_answer` — части рассуждения с метаданными провайдера и id модели, у `event` — `model` (KD-8). Форма содержимого объявлена дважды — в `agents` и в `contracts`; вид для интерфейса несёт только текст рассуждения.
- **`runtime_inbox.kind`** — виды `retry` и `child_waiting` шаг агента разбирает вместе с остальными; неизвестный вид — сбой.

Все изменения — только схема: базовая миграция генерируется заново, базы разработки и тестов пересоздаются, сохранять старые строки не нужно.

### State Transitions and Invariants

Режим согласования главного агента в пределах хода:

```mermaid
---
title: "Режим согласования хода корня"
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
    [*] --> normal
    normal --> readOnly: сообщение с меткой plan
    readOnly --> awaiting: вызов propose_steps
    awaiting --> approved: одобрено
    awaiting --> readOnly: отклонено
    readOnly --> normal: сообщение без метки
    approved --> normal: сообщение без метки
    approved --> readOnly: сообщение с меткой plan
    normal: обычный ход, все вызовы
    readOnly: только читающие вызовы
    awaiting: карточка «Порядок действий» открыта
    approved: все вызовы, изменения с подтверждением
```

**Invariants**

1. Пока действует режим согласования (KD-4), ни один изменяющий вызов самого корня не исполняется; шаги сабагентов метку не применяют.
2. Все шаги одного хода корня идут на одних модели и уровне: выбор на следующий ход переходит в модель беседы только в шаге, который начинает ход. Выбор, сохранённый, пока этот шаг идёт, не теряется и ждёт следующего хода.
3. Сообщение `retry` не пишет записи истории; у одного сбоя корня принимается не больше одного повтора.
4. У сабагента на один период ожидания сотрудника приходится одно сообщение `child_waiting` его прямому родителю.
5. После каждого захвата число задач владельца в `running` не превышает лимит, если лимит больше нуля.
6. Блок контекста шага построен по владельцу задачи этого шага и меняется только с датой в поясе блока, поясом или именем.

## Security Considerations

- **Authentication & Authorization**: новые маршруты стоят под входом сотрудника. Повтор и отправка действуют только на беседу владельца: чужая беседа отвечает `THREAD_NOT_FOUND`. Маршруты лимита и уровни рассуждения модели — под `@AdminOnly()`. Модель и уровень сервер проверяет при каждом выборе и в первом сообщении тем же портом `AccessGate`, что и вызов модели; шаг перед вызовом проверяет модель ещё раз (NFR-01).
- **Input Validation**: пояс проверяется по базе поясов на записи; уровень — по перечислению и по отметке модели; `perUser` — целое не меньше нуля; шаги порядка действий проверяет схема инструмента `propose_steps`.
- **Sensitive Data Handling**: имя сотрудника и пояс попадают только в промпт шагов его собственных задач (NFR-02). Текст рассуждения хранится в истории беседы владельца и виден только ему. Лог пишет id сотрудника, модель, уровень, вид сообщения и причину отказа; текст сообщений и рассуждения в лог не идёт.

## Risks and Mitigation

- **Возврат блоков рассуждения проверен только на Haiku 5.5** — спайк фазы 1 показал: Haiku 5.5 принимает продолжение цикла инструментов с подписанным блоком мышления, а без блока тоже принимает, но думает заново. Sonnet и Opus 5.5 и модели Gemini запросом не проверены, и их второй шаг цикла инструментов с включённым рассуждением может упасть ошибкой провайдера. Вероятность средняя. Если так случится, администратор снимает с модели отметку рассуждения, и её шаги идут без рассуждения.
- **Gemini 3 требует подписи мышления на вызовах инструментов** — шаг их не хранит, поэтому ход Gemini с рассуждением и инструментами может упасть. Вероятность средняя для этих моделей. Администратор не отмечает рассуждение у таких моделей.
- **Смещение пояса меняется при переходе на летнее время** — блок берёт смещение на начало даты, поэтому в день перехода он не меняется дважды; смещение позже в этот день расходится с реальным на час. Вероятность низкая; модель видит имя пояса.
- **Изменяющий встроенный инструмент без отметки `readOnly` отмечен по ошибке** — тогда в режиме согласования он доступен. Вероятность низкая: отметку ставят только читающим инструментам, а без неё вызов инструмента отклоняется; список отметок проверяется ревью.
- **Уведомление будит глубокого агента раньше конца сабагентов** — глубокий агент, который ждёт детей по вызовам `task`, просыпается от `child_waiting`, закрывает открытые вызовы `task` как «ещё работает» и переходит в ожидание сообщений. После этого конец каждого оставшегося сабагента будит его отдельно: при N сабагентах это до N лишних шагов вместо одного (AC-05.2). Принято: так бывает, только когда сабагент ждёт сотрудника.
- **Sonnet и Opus 5.5 на уровне «выключено» всё равно думают** — и платформа возвращает им подписанные блоки мышления и на этом уровне. Цикл инструментов на «выключено» проверен запросом только на Haiku 5.5. Sonnet и Opus 5.5 вносят в каталог только после платной проверки цикла инструментов на «выключено».
- **Лимит 4 замедляет глубокого агента с десятками сабагентов** — они идут по четыре. Администратор поднимает лимит или снимает его нулём (AC-06.5).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-01 | Первая версия |
| 1.1 | 2026-12-01 | Поле `startModel` в `GET /api/access/models` — модель старта новой беседы для части `web`; KD-3 уточнён по спайку фазы 1: продолжение без блока мышления и пустое рассуждение на «выключено»; документ утверждён |
| 1.2 | 2026-12-01 | По построенному коду: шаг начала хода переносит выбор вместе с доставкой сообщения до вызова модели (KD-2, Flow 1); `reasoning` в первом сообщении только с `model`, гонка двух первых сообщений; сжатие на «выключено» (KD-3); `propose_steps` показан только в режиме согласования (KD-4); повтор решается по удержанной строке корня (KD-5); задача без владельца вне лимита (KD-7); риски пробуждения глубокого агента и Sonnet/Opus 5.5 на «выключено» |
| 1.3 | 2026-12-04 | Выбор модели — у любого живого корня сотрудника, включая «В стороне» и беседы тренера; беседа сабагента — 404 |
| 1.4 | 2026-12-05 | Событие истории несёт модель вызова (KD-8); модель не видит событий `failed` и `continued` (KD-5) |
| 1.5 | 2026-12-06 | Чистка от устаревших описаний |
| 1.6 | 2026-12-22 | Сверка с кодом: у события `failed` сбоя, который записал runtime, `model: null` (KD-8) |
| 1.7 | 2026-12-24 | По `append-only-context`: блок хода — раздел начала запроса, пояс времён по порядку записей (KD-1); сжатие на уровне беседы и возврат рассуждений (KD-3); согласование разделом `mode:plan` и отказом вызова, `propose_steps` всегда в списке (KD-4) |
| 1.8 | 2026-12-24 | `retryable` — `false` и при отказе модели отвечать (`model_refused`) |
| 1.9 | 2026-12-26 | По коду: агента отдают дерево беседы и история агента |
| 1.10 | 2026-12-30 | Режим согласования держится и при открытой карточке `propose_steps` корня (KD-4, Flow 2, инвариант 1; personal-assistant design-core) |
| 1.11 | 2026-12-31 | По коду: время шага — системное (Building-block Inventory) |
