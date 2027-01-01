# Корпоративный вход и управление доступом — Design Document — personal-token

**Status:** Утверждён · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) — MA-04, AD-08–AD-10, Screen 11, Flow 4, KD-13, KD-14 · **Depends on:** [design-mcp-connect.md](./design-mcp-connect.md#contract-definitions), [design-access.md](./design-access.md#contract-definitions), [design-admin.md](./design-admin.md#contract-definitions), [design-access-levels.md](./design-access-levels.md#contract-definitions)

## Snapshot

**Overview.** Некоторые системы пускают по личному токену доступа, а не через вход OAuth. Эта часть добавляет MCP-серверу третий режим, `token`: каждый сотрудник создаёт токен в профиле той системы и вставляет его в Overture OS — на странице «Мой доступ» или в карточке, которую агент показывает в беседе. Токен ложится в ту же строку аккаунта сотрудника, где лежат токены личного OAuth, и уходит на сервер заголовком `Authorization: Bearer`, как они. Если сервер отклонил токен, платформа стирает его, и подключение заканчивается так же, как подключение OAuth. Агент узнаёт о серверах, к которым у сотрудника есть право, но нет подключения, из раздела `connect` состояния беседы и просит подключение инструментом `connect_server`. Вызов этого инструмента ставит над полем ввода карточку подключения: поле токена для режима `token`, вход в той системе для личного OAuth. Ту же карточку платформа ставит сама, когда вызов MCP-инструмента не прошёл из-за входа: вызов ждёт сотрудника и после входа повторяется один раз. Карточка закрывается, как только сервер подключён любым путём — с неё самой или из «Мой доступ». Токен проходит от поля карточки до строки аккаунта мимо истории агента: модель узнаёт только «подключено» или «отказ».

- **Does not change**: каталог инструментов для загрузки и правило прав в нём (`deferred-tools` FR-05), протокол OAuth, таблицы — новой таблицы и колонки нет.
- **Biggest risk**: токен попадает в лог, Sentry, историю или запрос к модели. Защита — токен отделяется от решения до записи вопроса, перечень мест маскировки и тест с известными значениями ([Security Considerations](#security-considerations)).
- **Open questions**: нет.

### Key Decisions

#### KD-1: Режим `token` — третье значение режима сервера; токен сотрудника лежит в его строке `mcp_accounts` в колонке токена доступа, как есть

Строка `mcp_accounts` уже хранит личные учётные данные пары «сотрудник — сервер», её читает вызов инструмента, её удаляют отключение и каскад при удалении сервера (AC-13.6). Токен режима `token` — тот же токен доступа без refresh-токена и без срока, поэтому новая таблица или колонка ничего бы не добавили, а второе место для личных учётных данных разошлось бы с первым. Токен хранится так же, как токены личного OAuth: как есть, без шифрования (PRD, Constraints и Won't Have). Тип токена отдельно не хранится: его задаёт режим сервера. В схеме меняется только CHECK режима: `shared`, `oauth`, `token`.

#### KD-2: Агент просит подключение собственным инструментом `connect_server`: инструмент постоянный, а серверы называет раздел `connect`

Сервер без подключения не даёт агенту ни одного инструмента (FR-14), поэтому модели нужно другое место, где она видит такие серверы. Это раздел `connect` состояния беседы. Он перечисляет подключаемые серверы: серверы из объявления агента, включённые в реестре, в режиме `oauth` или `token`, где порт `AccessGate.tools` разрешает сотруднику хотя бы один включённый инструмент и где у сотрудника нет действующего подключения. Сам `connect_server` стоит в списке инструментов каждого агента, объявившего серверы, с постоянным описанием, а аргумент `server` — строка, имя из раздела. Подключаемых серверов нет — раздела нет. Список даёт `ToolRegistry.toolsFor` из тех же двух чтений, которыми он уже собирает набор (серверы и аккаунты владельца): строки, которые фильтр аккаунтов сейчас отбрасывает, он отдаёт отдельным списком.

Поле на `load_tools` проще не выходит. `load_tools` только читает и карточки не имеет, а называют ему инструменты, а не серверы. Карточка на части вызовов `load_tools` потянула бы правила `cardByArgs` и `withoutCard` для расписания и режима плана. `ask_user` тоже не подходит: ответы его карточки идут модели текстом, а токен не должен дойти до модели. Поэтому `deferred-tools` FR-05 не меняется: каталог `load_tools` по-прежнему видит только разрешённые MCP-инструменты подключённых серверов.

#### KD-3: Карточка подключения — новый вид решения `agents.connect` на готовом пути подтверждения; токен идёт полем `token` тела решения и попадает в `mcp_accounts` в той же транзакции, что закрывает вопрос, а результат вопроса — только `approve`

Карточки подтверждения, вопроса и брифа уже ждут сотрудника одним механизмом: вызов становится вопросом `runtime.question`, агент ждёт, вопрос переживает рестарт, а `POST /api/decisions/:decisionId` его закрывает ([agent-guidance design-server.md](../agent-guidance/design-server.md), KD-1). Карточка подключения — ещё один вид на этом пути. `connect_server` объявляет подтверждение вида `agents.connect`. Содержимое карточки — имя, адрес и режим сервера, всё из реестра.

Токен — новое поле `token` тела решения. `ControlOperations.resolveConfirmation` отделяет его от решения до записи вопроса и отдаёт в ту же запись токена, что и маршрут списка «Мой доступ». Любая запись аккаунта пары «сотрудник — сервер» — токен из карточки или из списка, возврат входа OAuth — одной транзакцией пишет строку аккаунта, запись аудита и ответ `{ approve: true }` каждой открытой карточке `agents.connect` этого сотрудника для этого сервера. Так карточка уходит из стопки, как только сервер подключён любым путём (`uxrd.md` KD-13). В результате вопроса, в сообщении `child_finished`, в `resolution` карточки и в истории агента токена нет, а карточка закрыта «подключено» тогда и только тогда, когда аккаунт записан. Отдельный маршрут токена для карточки дал бы второй путь закрытия вопроса. «Не сейчас» — обычное `approve: false`: вызов `connect_server` закрывается исходом `rejected`, и строка ленты показывает «отклонено», а прямой вызов, который поставил эту карточку или присоединился к ней, кончается `auth_required` (KD-8). Аккаунт не меняется (AC-42.5).

Открытые карточки пары запись находит новым чтением открытых вопросов сотрудника в `runtime_tasks`. Их у сотрудника единицы, поэтому вид карточки и сервер сверяются в коде. Без этого чтения карточка ждала бы ответа, который сотрудник уже дал в «Мой доступ».

Где ответить некому, карточки нет (AC-42.7). В ходе расписания `connect_server` остаётся в списке инструментов, потому что список не меняется посреди беседы, а вызов кончается отказом `unattended` правила карточек расписания (`callRule`): вид `agents.connect` отвечает только человек. В дереве обучения инструмента в списке нет: отбор кандидатов (`candidateTools`) не даёт агенту, за которым никто не наблюдает, карточек, на которые отвечает только человек. Вызов, который модель всё же сделала, исполняется без решения, и инструмент сам возвращает отказ `unattended`: признак обучения он не читает, ему достаточно того, что решения нет. Строка ленты в обоих случаях показывает «отказано» с причиной «Ответить некому» (`uxrd.md` CC-03).

#### KD-4: Карточка сервера с личным OAuth ведёт в той же вкладке на готовый переход подключения с параметром `decision`; по нему возврат приводит браузер обратно в беседу

Вход OAuth уже есть: `GET /api/mcp/connections/:server/connect` уводит браузер к серверу авторизации, возврат сохраняет аккаунт ([design-mcp-connect.md](./design-mcp-connect.md), KD-6). Карточка даёт ссылку на этот маршрут с `decision=<id карточки>`, и переход идёт в той же вкладке (`uxrd.md` CC-01). Запрос подключения в памяти запоминает id беседы этой карточки. Успешный возврат сохраняет аккаунт и закрывает открытые карточки пары по KD-3, а браузер приходит на страницу беседы с `connected=<имя>` (AC-42.4). Неуспех ведёт туда же с `error=connect_failed`, а карточка остаётся открытой. Если `decision` не называет открытую карточку `agents.connect` этого сотрудника для этого сервера, подключение идёт как из списка и возвращает на «Мой доступ». Desktop использует тот же серверный OAuth через страницу `/desktop/connect` в системном браузере. После возврата от сервера Web передаёт локальному слушателю Desktop исход подключения для той же пары «беседа — сервер». Подробности описаны в [действиях беседы Desktop](../hybrid-workspace/design-desktop.md#действия-в-беседе).

#### KD-5: Отклонённый токен заканчивает подключение тем же путём, что у личного OAuth; каждое сохранение, замену и удаление токена в аудит пишет `McpAccounts` через хук `ACCESS_AUDIT`

401 сервера в режиме `token` даёт исход `auth_required`, как в режиме `oauth`. Токен стирается, а строка аккаунта остаётся со временем конца и статусом `ended` ([design-sign-in-expiry.md](./design-sign-in-expiry.md), KD-1, KD-2). Вызов в ходе, где сотрудник может ответить, ждёт входа на карточке (KD-8), и вход записывает новый токен в ту же строку. Если входа не случилось, агент работает без сервера, и со следующего шага его инструментов в наборе нет (AC-41.4; [design-mcp-connect.md](./design-mcp-connect.md), KD-5). Обновлять нечего: refresh-токена у режима нет, поэтому `onUnauthorized` не нужен.

Токен меняется на трёх путях: сотрудник сохраняет его в списке или в карточке, сотрудник отключает сервер, сервер отклоняет токен при вызове. Два последних пути проходят внутри пакета `agents` без контроллера. Поэтому запись аудита `mcp_token_changed` пишет сам `McpAccounts` через хук `ACCESS_AUDIT`, который `apps/api` уже привязал к `AuditLog.record` ([design-access.md](./design-access.md), KD-6). Внутри открытой транзакции запись входит в неё. Поле `token` в «было» и «стало» `AuditLog` заменяет на `secret_changed` (AC-41.6). Конец после отказа сервера записан от `system`. Отключение закончившегося подключения записи не даёт: токена уже нет.

#### KD-6: Регистрация в режиме `token` проверяет сервер токеном администратора и сохраняет этот токен как аккаунт администратора

Список инструментов сервера платформа читает чьим-то токеном. Администратор вводит свой токен при регистрации, платформа проверяет сервер и читает список этим токеном — так же, как общим токеном режима `shared` (DC-6 из mcp-connect). Затем одна транзакция сохраняет сервер включённым со списком и аккаунт администратора с этим токеном. После регистрации это обычный аккаунт администратора: при праве на инструменты сервера — у супер-администратора оно есть всегда — он стоит в его «Мой доступ», и там же администратор его заменяет (`uxrd.md` AD-09, AD-10). Администратор без права на инструменты сервера даёт его себе через роли, как для любого сервера; отдельного пути для администратора нет. «Обновить список» читает список аккаунтом текущего администратора, как у личного OAuth: без аккаунта — 409 `MCP_ACCOUNT_REQUIRED`, и страница сервера отправляет в «Мой доступ» (MC-43). Поэтому своего маршрута замены токена в панели нет. Состояния «ждёт аккаунта администратора» у режима `token` тоже нет, потому что токен приходит вместе с регистрацией (AC-41.5).

#### KD-7: Sentry в `apps/api` и `apps/web` не собирает тела HTTP-запросов и ответов и заголовки исходящих запросов

Sentry SDK 11.16 по умолчанию прикладывает к событию тело входящего запроса, тела исходящих запросов и их заголовки (`dataCollection`, значения по умолчанию `httpBodies` и `httpHeaders`). Тогда ошибка на `PUT .../token` унесла бы токен телом запроса, а сбой вызова MCP — заголовком `Authorization`. Маска `beforeSend` чистит только тексты исключений. Логгер обёртки пишет в Sentry свои записи сам, поэтому сбор тел и заголовков ничего не добавляет к логам, которые нужны. `Sentry.init` обоих приложений выключает этот сбор. Это закрывает ту же дыру и для общих токенов серверов, ключей провайдеров и токенов OAuth.

#### KD-8: Вызов, которому не хватило входа, ждёт карточку подключения внутри своего шага и после входа повторяется один раз

Вход кончается посреди работы, когда модель уже выбрала инструмент и аргументы, а сотрудник мог подтвердить вызов. Поэтому прямой вызов с исходом `auth_required` там, где сотрудник может ответить, сам ставит карточку `agents.connect`, ждёт входа и уходит на сервер ещё раз. Повтор стоит в коде исходящего вызова, ниже подтверждения и записи намерения: второго подтверждения нет, а модель видит один вызов с одним результатом (AC-42.8, AC-42.10). Перед повтором платформа заново читает права сотрудника (`McpAccounts.usableTools`). Если вызванный инструмент больше не разрешён или выключен, вызов не уходит и кончается `auth_required` с причиной «нет доступа».

В разговоре ассистента такой вызов внутри шага не ждёт: он отложен на своей карточке подключения ([personal-assistant design-core.md](../personal-assistant/design-core.md), KD-12). В остальных случаях вызов не ждёт итогом шага, как ждёт `connect_server`. Он ждёт так же, как вызов ждёт ответа на запрос данных MCP-сервера: вопрос задан посреди шага, слот runtime свободен ([chat-forms/design.md](../chat-forms/design.md), KD-4). Предел ожидания — лимит шага (15 минут) минус время на повтор (таймаут вызова MCP, 1 минута), то есть до 14 минут (AC-42.13). Общая часть двух ожиданий одна: дождаться конца вопроса, предела или обрыва шага и снять свой вопрос, если он ещё открыт. Она же шлёт событие беседы `attention` `decision`, по которому отсутствующий сотрудник узнаёт о карточке, поэтому о запросе данных он узнаёт так же.

Повтор безопасен для изменяющего вызова, потому что повторяется только вызов, который сервер не начал исполнять: он не ушёл без годного входа или сервер ответил 401 на сам запрос — открытие сеанса или `tools/call`. 401 посреди начатого вызова — на ответ клиента серверу или на повторное открытие потока с результатом — исхода `auth_required` не даёт: вызов дожидается таймаута и кончается `unknown`. Так ведёт себя клиент MCP SDK 2.4.0 в версии протокола, с которой он работает по умолчанию, где один вызов — один запрос `tools/call`. Версия протокола, в которой клиент досылает `tools/call` после промежуточного ответа, этого не гарантирует, поэтому включать её можно, только пересмотрев это решение.

Прямые вызовы ставят не больше одной открытой карточки на сервер в беседе и присоединяются к любой открытой, в том числе к карточке `connect_server`: вызовы агента и его сабагентов ждут один вопрос, и ответ на него действует на всех (AC-42.11). `connect_server` всегда ставит свою карточку, даже когда открытая уже есть. Вход закрывает все эти карточки (DC-2), а «Не сейчас» — только ту, на которой нажато. Проверка «есть ли уже карточка» и постановка новой идут по очереди в памяти процесса: API — один процесс, и `McpAccounts` так же сводит в одно одновременные обновления токена.

## Terms

- **Личный токен** — токен доступа, который сотрудник сам создал в профиле другой системы. Режим сервера `token` значит, что каждый сотрудник подключается своим личным токеном (PRD, FR-41).
- **Аккаунт** — строка `mcp_accounts` пары «сотрудник — сервер». Есть токен — «подключено», строка без токена — «подключение закончилось», строки нет — «нужна аутентификация» ([design-mcp-connect.md](./design-mcp-connect.md), Terms).
- **Подключаемый сервер** — сервер из объявления агента, который включён, работает в режиме `oauth` или `token` и разрешён сотруднику хотя бы одним инструментом, но сотрудник к нему ещё не подключён или подключение закончилось.
- **Карточка подключения** — карточка ожидания вида `agents.connect` над полем ввода беседы. Её ставит вызов `connect_server` или прямой вызов, которому не хватило входа (KD-8).
- **Прямой вызов** — вызов MCP-инструмента, который сделала модель, а не скрипт `run_code` и не виджет MCP App.
- **Вопрос** — дочерняя задача агента типа `runtime.question`: так живёт любая карточка ожидания, пока сотрудник не ответил. Ответ пишется в её результат.
- **`auth_required`** — исход вызова инструмента: серверу нужен личный доступ сотрудника, а годного аккаунта нет ([design-mcp-connect.md](./design-mcp-connect.md), KD-5).
- **DC-n** — критерий приёмки этого дизайна сверх PRD. Каждый сформулирован одним пунктом раздела [Acceptance Criteria](#acceptance-criteria), номер стоит в конце пункта:
  - DC-1 — какие серверы перечисляет `connect_server` и где его нет;
  - DC-2 — запись аккаунта закрывает все открытые карточки пары в той же транзакции;
  - DC-3 — какие решения принимает карточка подключения;
  - DC-4 — карточка сервера с личным OAuth;
  - DC-5 — аудит каждого изменения токена;
  - DC-6 — регистрация администратором в режиме `token`;
  - DC-7 — кто снимает карточку, которую ждут несколько вызовов.

## Part

- **Part**: `personal-token`
- **Covers**: FR-41, FR-42; NFR-02 для личных токенов
- **Depends on**: [design-mcp-connect.md#contract-definitions](./design-mcp-connect.md#contract-definitions) — реестр, аккаунты, исход `auth_required`, маршруты подключения; [design-access.md#contract-definitions](./design-access.md#contract-definitions) — порт `AccessGate.tools`, хук `ACCESS_AUDIT`; [design-access-levels.md#contract-definitions](./design-access-levels.md#contract-definitions) — включённые инструменты сервера и `McpToolView`; [design-admin.md#contract-definitions](./design-admin.md#contract-definitions) — `adminApi` и формы панели
- **Prerequisite ADRs**: [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md) (сотрудник — только из сеанса), [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md) (реестр и аккаунты в пакете `agents`), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (вопрос живёт задачей, шаги исполняет один процесс)

**Out of scope**

- Проверка токена при сохранении: токен, который сервер отклонит, стирается при первом вызове (PRD, Won't Have; AC-41.4).
- Замена токена администратора из панели: администратор заменяет свой токен в «Мой доступ», как любой сотрудник (`uxrd.md` AD-10, MC-43).
- Подсказка «где взять токен» и проверка обычных сообщений на секреты (PRD, Won't Have и Risks).
- Протокол OAuth, обновление его токенов и правила запроса подключения — как в mcp-connect; эта часть только добавляет к запросу id карточки.

**Constraints**

- Токены хранятся как есть, без шифрования, одной строкой на пару «сотрудник — сервер» (PRD, Constraints) — KD-1.
- Один механизм ожидания человека: карточка подключения — вид решения на пути `POST /api/decisions/:decisionId` (KD-3).
- Права на сервер даёт только `AccessGate.tools`; список подключаемых серверов, проверка перед карточкой, запись токена и проверка перед повтором спрашивают его (AC-42.6).
- Экраны, состояния и тексты описывает `uxrd.md`: строка «Мой доступ» — MA-04, панель — AD-08–AD-10, карточка и строка ленты — Screen 11 (CC-01–CC-03), тексты — MC-42–MC-45, поле токена — KD-14. Дизайн задаёт контракты, которые эти экраны требуют, и не повторяет их.
- Настроек окружения часть не добавляет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `McpServerModeSchema` и CHECK `mcp_servers_mode_check` | — | extended | Значение `token` (KD-1) |
| `McpAccounts` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | Запись токена, учётные данные режима `token`, `decision` в запросе подключения, аудит через `ACCESS_AUDIT` (KD-3, KD-4, KD-5) |
| `McpAccountsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | reused | `upsert`, `find`, `delete` и условная запись конца ([design-sign-in-expiry.md](./design-sign-in-expiry.md), KD-2) |
| `RuntimeTasksRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | Чтение открытых вопросов сотрудника: карточки пары, которые закрывает запись аккаунта (KD-3) |
| `McpRegistry` | — | extended | Регистрация в режиме `token` (KD-6) |
| `mcpFailureReason` | — | extended | 401 даёт `auth_required` в обоих личных режимах (KD-5) |
| `ToolRegistry.toolsFor` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | Отдаёт ещё подключаемые серверы (KD-2) |
| Инструмент `connect_server` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | Собственный инструмент с постоянным описанием. Проверены `ask_user` (ответы идут модели) и `load_tools` (только читает, без карточки): не подходят (KD-2) |
| `candidateTools`, `callRule` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Вид `agents.connect` — карточка, на которую отвечает только человек (KD-3) |
| `ControlOperations.resolveConfirmation`, `DecisionRequestSchema`, `ConfirmationKindSchema` | — | extended | Поле `token`, вид `agents.connect` (KD-3) |
| `McpConnectionsController`, `AdminMcpServersController` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | `PUT .../token`, `decision` в подключении, поле `token` администратора |
| `AuditLog` через хук `ACCESS_AUDIT` | [design-access.md](./design-access.md), KD-6 | reused | Вид записи `mcp_token_changed` (KD-5) |
| Логгер `packages/common` | [logging.md](../../code-system/patterns/logging.md) | reused | Поле `token` уже маскируется по имени; `rememberSecret` |
| `Sentry.init` в `apps/api` и `apps/web` | [logging.md](../../code-system/patterns/logging.md) | extended | Без тел и заголовков HTTP (KD-7) |
| Карточка ожидания `agents.connect` в `FEED_WIDGETS` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | new | `uxrd.md` CC-01: поле токена или вход, «Не сейчас» |
| Страница `/account`, секция «Подключения»; форма и страница сервера панели | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | `uxrd.md` MA-04, AD-08–AD-10 |
| Ожидание входа для вызова MCP (провайдер в `packages/agents/src/mcp/`) | [step-handler.md](../../code-system/patterns/step-handler.md) | new | Карточка вызова, который кончился `auth_required`. Проверены `connect_server` (ждёт итогом шага, а у вызова одно подтверждение) и `McpElicitations` (отвечает серверу внутри открытого вызова, а здесь вызов уже отклонён): не подходят (KD-8) |
| `McpElicitations` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | Ожидание вопроса посреди шага вынесено в общую часть с событием `attention` (KD-8) |
| Прямой вызов MCP: `ToolRunner`, `McpCalls` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | Один повтор после входа (KD-8) |
| Шаг инструментов (`tool-step`) | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | Помнит до конца шага серверы, чей вызов кончился `auth_required` (Flow 5) |
| Тексты исхода (`mcp/calls/mcp-outcome`) | — | extended | Текст `auth_required` по причине (Contract Definitions) |
| `signalConversation` | — | reused | Событие `attention` `decision` |
| Исход строки вызова в вебе (`tool-call-outcome`) | — | extended | Снятая карточка не заслоняет исход завершённого вызова |
| `packages/mcp-fixture` | — | extended | Источник с личными токенами: ручки `/_control/*` выдают и отзывают токен аккаунта |

## Acceptance Criteria

### FR-41: Режим личного токена

- From the PRD: AC-41.1, AC-41.2, AC-41.3, AC-41.4, AC-41.5, AC-41.6
- Сохранение, замена и удаление токена — из списка, из карточки, отключением и после отказа сервера — пишут запись аудита `mcp_token_changed` с сотрудником (`system` после отказа сервера), сервером и `secret_changed` вместо значения (DC-5).
- Регистрация сервера в режиме `token` проверяет сервер токеном администратора. Неуспех — 422 `MCP_SERVER_CHECK_FAILED`, и ничего не сохраняется. Успех — сервер включён со списком, а у администратора на нём аккаунт. «Обновить список» без аккаунта администратора — 409 `MCP_ACCOUNT_REQUIRED` (DC-6).

### FR-42: Карточка подключения в беседе

- From the PRD: AC-42.1, AC-42.2, AC-42.3, AC-42.4, AC-42.5, AC-42.6, AC-42.7, AC-42.8, AC-42.9, AC-42.10, AC-42.11, AC-42.12, AC-42.13, AC-42.14; из FR-14 — продолжение AC-14.5 карточкой
- `connect_server` стоит в списке инструментов агента, объявившего серверы, а раздел `connect` называет только подключаемые серверы. Вызов с сервером вне раздела — выключенным, удалённым, в режиме `shared`, не разрешённым сотруднику ни одним инструментом или уже подключённым — получает отказ `no_access` до карточки, и вопроса нет. Сервер, подключение которого окончилось, снова стоит в разделе. Вызов с сервером из раздела в ходе расписания и в дереве обучения получает отказ `unattended` без карточки (DC-1).
- Запись аккаунта пары — токен из карточки, токен из списка, успешный возврат OAuth — в одной транзакции пишет строку, запись аудита и ответ `{ approve: true }` каждой открытой карточке `agents.connect` этого сотрудника для этого сервера. Ни результат вопроса, ни `resolution` карточки, ни история агента не несут токена. Решение с `token` на карточке, которую уже закрыли, сохраняет токен и отвечает `already_resolved` (DC-2).
- Карточка `agents.connect` принимает `approve: false` всегда и `approve: true` только вместе с `token` на сервере режима `token`. Иное — 400 `VALIDATION_FAILED` с причиной `connect_mismatch`, и карточка остаётся открытой. `token` на карточке другого вида — та же ошибка. Если право на сервер снято или сервер выключен, пока карточка ждала, ответ — 404 `MCP_SERVER_NOT_FOUND`: токен не сохранён, карточка открыта (DC-3).
- Подключение OAuth с `decision` открытой карточки после успеха ведёт браузер на страницу беседы с `connected=<имя>`, а карточка уже закрыта по DC-2. Неуспех ведёт туда же с `error=connect_failed&server=<имя>`, карточка остаётся открытой (DC-4).
- Карточку, которую ждут несколько вызовов, снимает только тот, кто её поставил, когда кончается его ожидание. Другой вызов, увидев, что карточку сняли без ответа, начинает заново — с проверки входа и новой карточки, — пока не кончилось его собственное время (DC-7).

## Design

### Architecture (C1–C4)

C1 не меняется: участники и внешние системы те же, что в [design-mcp-connect.md](./design-mcp-connect.md#c1--context).

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — личный токен от поля до вызова"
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
    @keyframes lit_pt2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pt2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник вставляет токен"])
    subgraph aos["Overture OS"]
        web["1 · web<br/>карточка, «Мой доступ»"]
        api["2 · api<br/>аккаунты, шаг агента"]
        db[("Postgres<br/>mcp_accounts")]
    end
    mcp(["3 · MCP-сервер<br/>с личными токенами"])
    model(["провайдер модели"])
    entry --> web
    web e1@-->|"токен"| api
    api e2@-->|"аккаунт"| db
    api e3@-->|"вызов с токеном"| mcp
    mcp e4@-->|"результат"| api
    api -.->|"только «подключено»"| model
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt2 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt2 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt2 4.8s linear 3.6s infinite
    class entry entry
    class web,api changed
    class db,mcp,model unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
    style aos fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- `web` получает поле токена в карточке подключения и в строке «Мой доступ», а форма регистрации сервера — режим «Личный токен».
- `api` пишет токен в `mcp_accounts`, строит `connect_server` и читает токен для вызова. Таблицы не меняются: меняется только CHECK режима сервера (Data Model).

#### C3 · Components: api

**api — как агент получает `connect_server`.** Реестр читается в начале каждого шага без открытого вызова, поэтому сервер, подключённый на прошлом шаге, уходит из раздела `connect`, а его инструменты появляются среди тех, что можно загрузить.

```mermaid
---
title: "C3 · Components — api, как агент получает connect_server"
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
    @keyframes litr_pt3a{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента"])
    subgraph api["api"]
        step["1 · начало шага<br/>объявление агента"]
        reg["2 · ToolRegistry<br/>набор и подключаемые"]
        tool["3 · раздел connect<br/>называет серверы"]
        offer["4 · connect_server<br/>постоянный инструмент"]
    end
    model(["модель"])
    db[("Postgres<br/>серверы, аккаунты")]
    entry --> step
    step e1@-->|"владелец, объявление"| reg
    reg e2@-->|"набор, подключаемые"| step
    step e3@-->|"список серверов"| tool
    tool e4@-->|"имена серверов"| model
    offer e5@-->|"инструмент в списке"| model
    reg -.->|"два чтения"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3a 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3a 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3a 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3a 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3a 6s linear 4.8s infinite
    class entry entry
    class step,reg,offer changed
    class tool new
    class model,db unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
```

- `ToolRegistry.toolsFor` читает включённые серверы объявления и аккаунты владельца. Серверы `oauth` и `token` без действующего подключения (строки аккаунта нет или в ней нет токена), где `AccessGate.tools` разрешает хотя бы один включённый инструмент, он отдаёт списком подключаемых (`connectableServers`). Новых запросов к базе нет.
- Раздел `connect` называет каждый сервер из этого списка, его адрес и заметку администратора. Пустой список — раздела нет. `connect_server` есть у агента, объявившего серверы, что бы сотрудник ни мог сейчас.
- Где некому ответить, карточки нет (KD-3).
- Проверка перед карточкой (`review` подтверждения) сверяет имя с тем же списком, что и раздел, а затем спрашивает `McpAccounts`: сервер включён, его режим `oauth` или `token`, и `AccessGate.tools` разрешает сотруднику хотя бы один его инструмент. Иначе вызов закрывается отказом `no_access`, и вопроса нет (AC-42.6). Поэтому уже подключённый сервер тоже получает `no_access`. Содержимое карточки — имя, адрес и режим сервера.
- После решения инструмент возвращает модели текст: сервер подключён, его инструменты со следующего шага — среди тех, что можно загрузить через `load_tools`. Без решения (дерево обучения) он возвращает отказ `unattended`: подключить сервер в этом ходе некому, и работать нужно без него.

**api — ответ на карточку с токеном.** Токен уходит из решения до записи вопроса; одна транзакция пишет аккаунт, аудит и ответ.

```mermaid
---
title: "C3 · Components — api, ответ на карточку с токеном"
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
    @keyframes lit_pt3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pt3b{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST решения с токеном"])
    subgraph api["api"]
        ctl["1 · DecisionsController<br/>сотрудник из сеанса"]
        ops["2 · ControlOperations<br/>карточка agents.connect"]
        acc["3 · McpAccounts<br/>право, запись токена"]
        tasks["4 · TaskControl<br/>ответ вопроса"]
        gate["AccessGate.tools"]
    end
    db[("Postgres<br/>аккаунт, аудит, вопрос")]
    entry --> ctl
    ctl e1@-->|"решение и токен"| ops
    ops e2@-->|"сервер, токен"| acc
    acc e3@-->|"аккаунт, аудит"| db
    acc e4@-->|"approve карточкам пары"| tasks
    tasks e5@-->|"вопрос закрыт"| db
    tasks e6@-->|"resolved"| ops
    ops e7@-->|"resolved"| ctl
    acc -.->|"право"| gate
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3b 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3b 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3b 8.4s linear 4.8s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3b 8.4s linear 6s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3b 8.4s linear 7.2s infinite
    class entry entry
    class ctl,ops,acc changed
    class tasks,gate,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r1
    class e7 r2
```

- `ControlOperations.resolveConfirmation` читает вопрос, как уже читает его для `args` и `answers`. Для открытой карточки `agents.connect` он сверяет решение с режимом сервера из её содержимого (DC-3) и отдаёт имя сервера и токен в `McpAccounts`. В вопрос токен не идёт: его закрывает сама запись токена.
- `McpAccounts.saveToken` сначала, вне транзакции, проверяет право через `AccessGate.tools`, режим `token` и включённость сервера. Затем одна транзакция пишет строку аккаунта (`access_token` — токен, без refresh-токена и срока), запись `mcp_token_changed` через `ACCESS_AUDIT` и ответ `{ approve: true }` каждой открытой карточке `agents.connect` сотрудника для этого сервера. `tasks.answer` входит в открытую транзакцию сам. Решение возвращает `resolved`, если среди закрытых была его карточка, иначе `already_resolved`.
- Маршрут списка `PUT /api/mcp/connections/:server/token` зовёт тот же `saveToken`, и успешный возврат OAuth закрывает карточки пары тем же шагом. Поэтому карточка уходит из стопки при подключении любым путём.
- `McpAccounts.credentialsFor` для сервера `token` читает строку аккаунта и отдаёт токен без обновления. Без строки или без токена в ней — `auth_required`, сервер не получает запроса (DC-3 из mcp-connect). При 401 `rejected()` стирает токен, если в строке всё ещё отправленный, и пишет `mcp_token_changed` от `system` (KD-5).

#### C3 · Components: web

**web — ответ на карточку.** Значение токена живёт в состоянии поля, пока запрос не ушёл; стор и адрес его не видят.

```mermaid
---
title: "C3 · Components — web, ответ на карточку подключения"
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
    @keyframes lit_pt3w{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pt3w{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ агент ждёт подключения"])
    subgraph web["web"]
        card["1 · карточка agents.connect<br/>поле токена, «Не сейчас»"]
        client["2 · клиент API<br/>решение, токен"]
        page["страница /account<br/>поле токена в строке"]
    end
    api["api"]
    entry --> card
    card e1@-->|"approve и токен"| client
    client e2@-->|"POST решения"| api
    api e3@-->|"resolved"| client
    client e4@-->|"карточка закрыта"| card
    page -.->|"PUT токена"| client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3w 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pt3w 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3w 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_pt3w 4.8s linear 3.6s infinite
    class entry entry
    class card new
    class client,page changed
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
```

- Карточка `agents.connect` — запись `FEED_WIDGETS` для вида решения ([feed-widget.md](../../code-system/patterns/feed-widget.md)), вид и состояния — `uxrd.md` CC-01. «Подключить» шлёт решение с `token`, «Войти в {сервер}» в Web открывает `/api/mcp/connections/<имя>/connect?decision=<id>` в той же вкладке, а в Desktop запускает страницу подключения в системном браузере, «Не сейчас» шлёт `approve: false`. Поле токена — поле секрета `uxrd.md` KD-14; значение живёт только в состоянии поля и очищается в момент отправки.
- Строка ленты `connect_server` — вызов инструмента по `uxrd.md` CC-02 и CC-03: исходы `success`, `rejected`, `refused` и `interrupted` веб показывает словами «подключено», «отклонено», «отказано» с причиной и «прервано».
- Строка «Мой доступ» сервера режима `token` — `uxrd.md` MA-04: «Сохранить» шлёт `PUT .../token`, «Отключить» — готовый `DELETE`. Строка режима `oauth` не меняется.
- Страница беседы, куда вернул переход OAuth, показывает уведомление по `connected` и строку ошибки на карточке по `error=connect_failed` (CC-01).
- Исход `auth_required` у сервера режима `token` веб подписывает строкой MC-45, у `oauth` — MC-10. Режим сервера он берёт из стора `mcpConnections`, где уже лежит список подключений, поэтому в запись истории режим не добавляется.
- Строка вызова, который ждёт входа, показывает «ждёт подтверждения», как любой вызов со своей открытой карточкой, а после входа — «выполняется» и обычный исход. Снятая карточка не заслоняет исход завершённого вызова: строка показывает его собственный исход — `auth_required` («нужен вход в аккаунт», AC-42.13), `unknown`, отказ или успех. «Без ответа» остаётся у вызова без исхода и у прерванного (`interrupted`). Вызов, который ждёт карточку другого агента, показывает «выполняется»: сама карточка стоит в стопке этой же беседы.
- Форма регистрации сервера получает режим «Личный токен» с полем «Ваш токен» (`uxrd.md` AD-09).

### Runtime Flows

#### Flow 1: Агент просит подключение, сотрудник вставляет токен

**Starts when:** модель агента Ани вызывает `connect_server` для трекера, for AC-42.1, AC-42.2, AC-42.3, AC-41.2, DC-1, DC-2

```mermaid
---
title: "Flow 1 · Карточка подключения с токеном"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_pf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_pf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_pf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_pf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_pf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_pf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_pf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_pf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor U as Аня в браузере
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant L as Модель
    participant M as MCP-сервер трекера
    A->>L: шаг, раздел connect называет трекер
    L-->>A: вызов connect_server, сервер tracker
    Note over A,DB: вопрос agents.connect, агент ждёт
    A->>U: карточка: трекер, адрес, поле токена
    U->>A: решение approve и token
    Note over A,DB: аккаунт Ани с токеном, аудит, карточки трекера закрыты approve — одна транзакция
    A-->>U: resolved, карточка уходит из стопки
    A->>L: результат «tracker connected» без токена
    L-->>A: вызов инструмента трекера
    A->>M: tools/call, Bearer токен Ани
    M-->>A: результат
```

Вопрос хранит в содержимом только имя, адрес и режим сервера, а его результат — только `{ approve: true }`. Отсюда токена нет ни в истории агента, ни в запросах к модели. Список «Мой доступ» показывает трекер «подключено» потому, что читает ту же строку аккаунта (AC-42.3). Сохранение из списка (AC-41.2) — тот же `saveToken`: `PUT .../token` отвечает 204, закрывает ждущую карточку трекера, если она есть, и следующий шаг агента видит инструменты трекера.

#### Flow 2: Карточка сервера с личным OAuth

**Starts when:** Аня жмёт вход в карточке подключения `backoffice`, for AC-42.4, DC-4

```mermaid
---
title: "Flow 2 · Карточка подключения с входом OAuth"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf2{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf2{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_pf2 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_pf2 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_pf2 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_pf2 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_pf2 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_pf2 9.6s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_pf2 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_pf2 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor U as Аня в браузере
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant S as Сервер авторизации
    U->>A: GET подключения backoffice с decision
    Note over A: запрос подключения в памяти, с id карточки
    A-->>U: 302 к серверу авторизации
    U->>S: вход и согласие
    S-->>U: возврат с кодом и state
    U->>A: возврат, code и state
    A->>S: обмен кода, PKCE
    S-->>A: токены
    Note over A,DB: аккаунт Ани, карточки backoffice закрыты approve — одна транзакция
    A-->>U: 302 в беседу с connected, карточки нет
```

Проверки возврата — те же, что у подключения из списка ([design-mcp-connect.md](./design-mcp-connect.md), DC-5). Отказ на любом из них ведёт браузер на страницу беседы с `error=connect_failed`, а вопрос остаётся открытым: Аня может войти ещё раз или выбрать «Не сейчас».

#### Flow 3: Сервер отклонил токен, ответить некому

**Starts when:** в ходе по расписанию модель агента Ани вызывает инструмент трекера, а трекер не принимает её токен, for AC-41.4, AC-42.12, DC-5

```mermaid
---
title: "Flow 3 · Сервер отклонил личный токен"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf3{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_pf3 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf3 6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_pf3 6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_pf3 6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_pf3 6s linear 4.8s infinite}
---
sequenceDiagram
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant L as Модель
    participant M as MCP-сервер трекера
    A->>L: шаг агента Ани
    L-->>A: вызов инструмента трекера
    A->>M: tools/call, Bearer токен Ани
    M-->>A: 401
    Note over A,DB: токен в строке Ани стёрт, аудит mcp_token_changed от system
    A->>L: исход auth_required, работать без трекера
```

Там, где Аня может ответить, после отказа вызов ждёт её входа (Flow 5). Токен стирается, только если в строке всё ещё тот, с которым ушёл вызов: токен, который Аня успела заменить, остаётся. Время конца и уведомление Ане — [design-sign-in-expiry.md](./design-sign-in-expiry.md), Flow 1. Сбой связи без ответа 401 аккаунт не трогает и даёт `transport_failure`, как в mcp-connect.

#### Flow 4: Регистрация сервера в режиме личного токена

**Starts when:** администратор регистрирует сервер с режимом `token` и своим токеном, for AC-41.5, DC-6

```mermaid
---
title: "Flow 4 · Регистрация сервера с личным токеном"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf4{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf4{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_pf4 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf4 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_pf4 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_pf4 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor U as Администратор в браузере
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant M as MCP-сервер трекера
    U->>A: регистрация, режим token и свой токен
    A->>M: initialize и tools/list, Bearer токен администратора
    M-->>A: список инструментов
    Note over A,DB: сервер включён со списком, аккаунт администратора, admin_change и mcp_token_changed
    A-->>U: 201, сервер включён
```

Если сервер не ответил или отверг токен, ответ — 422 `MCP_SERVER_CHECK_FAILED` с причиной из списка mcp-connect, и ничего не сохраняется.

#### Flow 5: Вызову не хватило входа, сотрудник входит, вызов повторяется

**Starts when:** в беседе с Аней её агент напрямую вызывает инструмент трекера, а трекер отвечает 401 или годного входа нет, for AC-42.8, AC-42.9, AC-42.10, AC-42.11, AC-42.13, AC-42.14, AC-14.5, DC-7

```mermaid
---
title: "Flow 5 · Карточка вызова и один повтор"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf5{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf5{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_pf5 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf5 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_pf5 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_pf5 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_pf5 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_pf5 14.4s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_pf5 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_pf5 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_pf5 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_pf5 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_pf5 14.4s linear 12s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:litr_pf5 14.4s linear 13.2s infinite}
---
sequenceDiagram
    actor U as Аня в браузере
    box Overture OS
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    participant L as Модель
    participant M as MCP-сервер трекера
    A->>L: шаг агента Ани
    L-->>A: вызов инструмента трекера, если нужно — подтверждён
    A->>M: tools/call с токеном Ани
    M-->>A: 401, вызов не исполнен
    Note over A: Аня ещё не вошла, открытой карточки трекера в беседе нет
    Note over A,DB: вопрос agents.connect посреди шага
    A->>U: карточка трекера и сигнал «ждёт решения»
    alt Аня вошла с карточки или в «Мой доступ»
        U->>A: токен или возврат входа OAuth
        Note over A,DB: аккаунт записан, карточка закрыта approve
        A->>M: повтор tools/call с новым токеном, если инструмент разрешён
        M-->>A: результат
        A->>L: обычный результат вызова
    else «Не сейчас»
        U->>A: approve false
        A->>L: auth_required, Аня отказалась входить
    else прошло 14 минут
        Note over A,DB: api снимает карточку
        A->>L: auth_required, ответа не было
    end
```

- **До карточки** платформа заново спрашивает годный вход пары «сотрудник — сервер». Если он уже есть, карточки нет, и вызов сразу повторяется. Затем она ищет открытую карточку этого сервера во всём дереве беседы и присоединяется к ней. Если такой нет, карточку прямо спрашивает у `McpAccounts.connectCard`, которая проверяет доступ так же, как для `connect_server`; раздел `connect` здесь не читается, потому что вход окончился посреди шага. Нет доступа — нет карточки, и вызов кончается `auth_required`.
- **Перед повтором** платформа заново читает права сотрудника (`McpAccounts.usableTools`). Если инструмент больше не разрешён или выключен, вызов не уходит и кончается `auth_required` с причиной «нет доступа» (KD-8).
- **Повтор один.** Если трекер отказал и после входа, вызов кончается `auth_required` без второй карточки.
- **В том же шаге** следующий вызов к трекеру уходит на сервер как обычно, но карточки больше не ставит: шаг инструментов помнит серверы, чей прямой вызов кончился `auth_required`, и передаёт их каждому следующему вызову. Вызовы одного шага идут по очереди, поэтому долгие вызовы до карточки сокращают её время, а если времени на повтор уже не осталось, карточки нет.
- **Стоп агента и плановый перезапуск** обрывают шаг, и поставивший карточку вызов снимает её. Плановый перезапуск отдаёт шаг без записи: взятые шагом сообщения остаются недоставленными, и после перезапуска шаг начинается заново с ними. У изменяющего вызова в истории есть намерение без результата, и он кончается исходом `unknown`. Читающий вызов сверяется с набором нового шага: набор строит `ToolRegistry.toolsFor`, и инструментов сервера без входа сотрудника в нём нет, поэтому `checkCall` отвечает отказом `tool_not_in_definition`, как на любой недоступный инструмент. Сервер при этом перечислен в `connect_server` (AC-42.14). Если Аня успела войти до нового шага, инструмент в наборе есть, и читающий вызов исполняется как обычный.
- **Шаг, начатый после конца подключения или отключения.** Карточку делят только вызовы, которые уже ушли на сервер или отправляются из шага, начатого при действующем подключении. Вызов, чей шаг начался позже, — у параллельного агента или подтверждённый потом — тот же `checkCall` отклоняет с `tool_not_in_definition`: карточки он не ждёт и на сервер не уходит.

### Contract Definitions

Все маршруты — под префиксом `/api` и закрыты сеансом; маршруты `/api/admin/...` помечены `@AdminOnly()`. Сотрудник — только `req.user.id` (ADR-0012): ни один маршрут не принимает id другого сотрудника, поэтому прочитать или записать чужой аккаунт нечем (AC-41.3). Тело ошибки — `ApiErrorSchema`. Токен в любом теле — строка от 1 до 4096 знаков, как общий токен.

#### Подключения сотрудника — для веба

- **`GET /api/mcp/connections`** — включённые серверы обоих личных режимов, `oauth` и `token`, на которых `AccessGate.tools` разрешает сотруднику хотя бы один инструмент. Остальное — как в [design-mcp-connect.md](./design-mcp-connect.md#contract-definitions).
- **`PUT /api/mcp/connections/:server/token`** — сохраняет или заменяет токен сотрудника на сервере режима `token` по телу `{ token }` и закрывает его открытые карточки подключения этого сервера (DC-2). Токен не проверяется. Returns 204. 404 `MCP_SERVER_NOT_FOUND` — сервера нет, он выключен, его режим не `token` или у сотрудника нет права ни на один его инструмент; ответ одинаков во всех четырёх случаях. Пишет `mcp_token_changed` (DC-5).
- **`DELETE /api/mcp/connections/:server`** — без изменений контракта. Для сервера режима `token` удаление строки, в которой есть токен, ещё пишет `mcp_token_changed`.
- **`GET /api/mcp/connections/:server/connect`** — принимает необязательный параметр `decision`, id открытой карточки `agents.connect` этого сотрудника для этого сервера. С ним возврат ведёт на страницу беседы карточки: успех — `/chat/<id беседы>?connected=<имя>`, отказ — `/chat/<id беседы>?error=connect_failed&server=<имя>` (DC-4). Если `decision` не называет такую карточку, параметр не действует. Успешный возврат с параметром и без него закрывает открытые карточки пары (DC-2). Остальное — как в mcp-connect.

**McpConnection** — поля из mcp-connect и ещё:

- `mode` — `oauth` или `token`; по нему веб выбирает вход или поле токена.

#### Решение по карточке — для веба

- **`POST /api/decisions/:decisionId`** — тело получает необязательное поле `token`. Карточка `agents.connect` принимает `approve: false` — тогда вызов `connect_server` закрывается исходом `rejected`, а прямой вызов, который поставил карточку или присоединился к ней, кончается `auth_required` (KD-8), — либо `approve: true` с `token`, если сервер карточки работает в режиме `token` (DC-2). Returns `{ outcome }`: `resolved` или `already_resolved`. 400 `VALIDATION_FAILED` с причиной `connect_mismatch` — `token` на карточке другого вида или на карточке сервера `oauth`, или `approve: true` без `token`; карточка остаётся открытой (DC-3). 404 `MCP_SERVER_NOT_FOUND` — сервер карточки удалён, выключен, сменил режим или сотрудник потерял право; токен не сохранён, карточка открыта. Остальные виды карточек работают как раньше.

**Карточка `agents.connect`** — `Confirmation` вида `agents.connect`. Её форма одна, кто бы её ни поставил.

- `tool`, `server`, `callId`, `args` — вызов, который ждёт карточку. У `connect_server`, встроенного инструмента, `server` — `null`. У прямого вызова (KD-8) это MCP-инструмент, его сервер и его аргументы.
- `content` — `{ server, url, mode }`: имя, адрес и режим сервера (`oauth` или `token`) на момент вызова. Какой сервер просит карточка, говорит это поле.
- `resolution` — только `approve`; поля `token` в нём нет.

#### Реестр — для `admin`

- **`POST /api/admin/mcp-servers`** — `mode` принимает `token`. Тогда тело несёт `token` — токен самого администратора — и не несёт `sharedToken`. Сервер проверяется этим токеном. Returns 201 и `McpServerView` включённого сервера со списком; у администратора на сервере аккаунт (DC-6). 422 `MCP_SERVER_CHECK_FAILED`: `unreachable`, `timeout`, `not_mcp`, `unauthorized`, `insecure_url`. 400 `VALIDATION_FAILED` — `token` при другом режиме или `sharedToken` при `token`.
- **`PATCH /api/admin/mcp-servers/:name`** — без изменений: `sharedToken` для сервера режима `token` — 400 `VALIDATION_FAILED`, как для `oauth`.
- **`POST /api/admin/mcp-servers/:name/tools/refresh`** — для сервера `token` читает список аккаунтом текущего администратора: без аккаунта — 409 `MCP_ACCOUNT_REQUIRED`, и веб отправляет в «Мой доступ» (MC-43). Отказ сервера заканчивает подключение администратора (KD-5).
- **`McpServerSummary.mode`** — `shared`, `oauth` или `token`. `status` сервера `token` — `enabled` или `disabled`.

#### Пакет `agents` — для модели и `apps/api`

- **`connect_server`** — собственный инструмент агента. Есть в списке инструментов агента, объявившего серверы, кроме дерева обучения (DC-1). Аргумент `{ server }` — имя из раздела `connect`. Исход после подключения любым путём — `success` с текстом, что сервер подключён и его инструменты со следующего шага можно загрузить через `load_tools`; после «Не сейчас» — `rejected`; отказ проверки перед карточкой — `refused` с причиной `no_access`; вызов в ходе расписания или в дереве обучения — `refused` с причиной `unattended`. Тексты для модели — на английском.
- **`ToolOutcomeSchema`** — без изменений: вызов, которому не хватило входа, кончается `auth_required` при любой причине. Причину и следующее действие модель читает в тексте исхода. Он называет сервер, говорит, что вызов не выполнен, и велит работать без сервера, а дальше зависит от причины:
  - «Не сейчас» — сотрудник отказался входить; снова просить его, в том числе через `connect_server`, не нужно, пока он сам об этом не скажет (AC-42.9);
  - ответа не было до предела или времени на карточку не осталось — сказать сотруднику, что в сервер нужно войти, и не просить подключение снова сразу (AC-42.13);
  - карточка этого сервера на этом шаге уже была — новой не будет, просить снова не нужно (AC-42.9);
  - у сотрудника нет доступа к серверу или к этому инструменту — подключением он его не получит;
  - сервер отказал и после входа — сказать об этом сотруднику и не просить войти ещё раз (AC-42.10);
  - ответить некому — расписание, дерево обучения, ночной разбор памяти, и прямой вызов, и скрипт — только работать без сервера, без совета просить сотрудника (AC-42.12);
  - вызов из скрипта `run_code` там, где сотрудник может ответить, — модель может попросить подключение через `connect_server` (PRD, Won't Have).
- **`ConfirmationKindSchema`** — новое значение `agents.connect`.
- **Запись аудита `mcp_token_changed`** — `actor` — сотрудник или `system`, `objectType` `mcp_server`, `objectId` — имя сервера. «Было» и «стало» несут поле `token`, которое `AuditLog` пишет как `secret_changed`, или `null`, когда токена не было или его не стало. `outcome` — `saved` или `removed`.

**Error handling** — коды из [design-mcp-connect.md](./design-mcp-connect.md#contract-definitions), новых кодов нет. Новая причина `VALIDATION_FAILED` — `connect_mismatch`.

### Data Model

Новых таблиц и колонок режим `token` не добавляет.

- **`mcp_servers`** — CHECK `mcp_servers_mode_check` строится из `McpServerModeSchema` и пускает `shared`, `oauth` и `token`. У сервера `token` нет ни общего токена, ни клиента OAuth; прежние CHECK это уже держат: общий токен есть ровно у `shared`, `oauth_client_id` обязателен только у `oauth`.
- **`mcp_accounts`** — у сервера `token` строка пары «сотрудник — сервер» несёт токен в `access_token`, а `refresh_token` и `expires_at` пусты. Строка закончившегося подключения — [design-sign-in-expiry.md](./design-sign-in-expiry.md#data-model). Каскад при удалении сервера и сотрудника тот же.
- **Миграция** — схемная миграция пакета `db` пересоздаётся генератором (`pnpm db:generate`): меняется одно выражение CHECK. Строки не переносятся, базы пересоздаются по правилу пакета `db`.

### State Transitions and Invariants

Сервер режима `token` проходит те же состояния, что сервер `shared`, на схеме из [design-mcp-connect.md](./design-mcp-connect.md#state-transitions-and-invariants): регистрация сразу даёт «включён».

**Invariants**

1. Личный токен сотрудника лежит только в строке `mcp_accounts` его пары и уходит только заголовком `Authorization` на адрес своего сервера в вызове, который сделан для этого сотрудника.
2. Карточка `agents.connect` закрыта с `approve: true` только транзакцией, которая записала аккаунт этого сотрудника на этом сервере, и каждая такая транзакция закрывает все его открытые карточки этого сервера.
3. Содержимое, аргументы, результат и `resolution` карточки подключения не несут токена.
4. Там, где сотрудник не может ответить, карточку не ставит ни вызов `connect_server`, ни прямой вызов.
5. Прямой вызов уходит на сервер повторно не более одного раза и только после `auth_required`, то есть когда сервер его не исполнял.
6. Вызовы, которым не хватило входа, ставят не больше одной открытой карточки на сервер в беседе.

## Test Strategy

Тесты идут на процессе фикстуры по HTTP, как в mcp-connect. Фикстура получает источник с личными токенами: `/_control/*` выдаёт токен на имя аккаунта и отзывает его, а журнал вызовов пишет у каждого вызова аккаунт токена. Вход — `POST /api/auth/password`, права — через `AccessGate` части `access`. Ответ модели даёт тестовый двойник модели, который пишет каждый запрос. Новые e2e по ходу сборки не пишутся: e2e-сценарии ниже пишут после того, как фича проверена в браузере.

### Main Use Cases

- **UC-1: Токен из списка и вызовы двух сотрудников** — covers AC-41.1, AC-41.2, AC-41.3, AC-41.6, DC-5. **Для ревью тестов: изоляция.**
  - Given: сервер `tracker-personal` в режиме `token`; Ане и Борису дано право на его инструменты; фикстура выдала токены аккаунтам Ани и Бориса
  - When: Аня читает список; Аня и Борис сохраняют свои токены; агенты обоих вызывают инструмент; Борис шлёт `PUT .../token` со своим сеансом и токеном Ани, затем Аня заменяет токен
  - Then: у Ани до сохранения `needs_auth` и `mode: token`, после — `connected` без значения; журнал фикстуры — вызов Ани с аккаунтом Ани, вызов Бориса с аккаунтом Бориса; запрос Бориса записал токен только Борису, а вызов Ани по-прежнему идёт с аккаунтом Ани; в аудите по записи `mcp_token_changed` на каждое из четырёх сохранений и замен, все с `secret_changed`, значений токенов нет
- **UC-2: Карточка с токеном и «Не сейчас»** — covers AC-42.1, AC-42.2, AC-42.3, AC-42.5, DC-1, DC-2, DC-3
  - Given: агент Ани называет `tracker-personal` и `logs` (общий токен); токена у Ани нет
  - When: модель вызывает `connect_server` для `tracker-personal`; Аня шлёт решение без `token`, затем с ним; модель вызывает инструмент; Аня отключает сервер, два агента Ани просят подключение, и она сохраняет токен через `PUT .../token`; затем третий агент просит снова, и Аня жмёт «Не сейчас»
  - Then: раздел `connect` называет только `tracker-personal`; решение без `token` — 400 `connect_mismatch`, карточка открыта; с `token` — `resolved`, инструмент в каталоге следующего шага, вызов ушёл с аккаунтом Ани, список показывает `connected`; `PUT` закрыл обе ждущие карточки исходом `success`; после «Не сейчас» исход `rejected`, аккаунт не изменился
- **UC-3: Карточка OAuth** — covers AC-42.4, DC-4
  - Given: `backoffice` с личным OAuth разрешён Ане, аккаунта нет; агент Ани ждёт на карточке
  - When: тест идёт по ссылке карточки с `decision` и возвращается с ошибкой сервера авторизации; затем идёт снова и возвращается с кодом
  - Then: первый возврат — `/chat/<id беседы>?error=connect_failed&server=backoffice`, карточка открыта; второй ведёт на `/chat/<id беседы>?connected=backoffice`, карточка `resolved`, аккаунт есть, агент продолжает
- **UC-4: Сервер отклонил токен, «Не сейчас»** — covers AC-41.4, AC-42.9, DC-5
  - Given: Аня подключила `tracker-personal`
  - When: фикстура отзывает токен Ани, агент в беседе с ней вызывает инструмент дважды в одном ответе, и Аня отвечает на карточку «Не сейчас»
  - Then: карточка была одна, оба вызова кончились без повтора; исход `auth_required`, в строке аккаунта нет токена, статус `ended`, в аудите `mcp_token_changed` от `system`, на следующем шаге инструменты сервера вызвать нельзя, а сервер стоит в разделе `connect`
- **UC-5: Регистрация администратором** — covers AC-41.5, DC-6
  - Given: администратор с правом на серверы фикстуры
  - When: он регистрирует `tracker-personal` с неверным токеном, затем с верным; обновляет список; отключает свой аккаунт в «Мой доступ» и обновляет снова; сохраняет токен через `PUT .../token` и обновляет ещё раз
  - Then: 422 `unauthorized` и пустой реестр; затем 201, сервер включён со списком, в списке подключений администратора — `connected`; обновление проходит; без аккаунта — 409 `MCP_ACCOUNT_REQUIRED`; после `PUT` обновление снова проходит
- **UC-6: Вход с карточки вызова и один повтор** — covers AC-42.8, AC-42.10, AC-42.11, AC-14.5. **Для ревью тестов: изменяющее действие не исполняется дважды.**
  - Given: `backoffice` в режиме `token` подключён Аней; её агент и его сабагент в одной беседе просят изменяющий инструмент, фикстура отзывает её токен, и после этого Аня подтверждает оба вызова; свой ответ 401 фикстура держит, пока не придут оба вызова
  - When: оба вызова получают 401, Аня вставляет новый токен в карточку; затем фикстура отзывает и его, агент вызывает инструмент снова, а Аня вставляет в карточку неверный токен
  - Then: открытая карточка одна; после входа журнал фикстуры — ровно по одному исполнению на вызов, оба исхода `success`, второго подтверждения нет; в последнем случае исход `auth_required`, исполнения нет, второй карточки нет

### Error and Edge Use Cases

- **UC-E1: Без права нет ни карточки, ни токена** — covers AC-42.6, AC-41.3, DC-1, DC-3. **Для ревью тестов: проверка права.**
  - Given: у Глеба нет права на `tracker-personal`; у Ани есть, и её карточка ждёт
  - When: агент Глеба делает шаг, затем модель всё же вызывает `connect_server` для `tracker-personal`; Глеб шлёт `PUT .../token`; у Ани снимают право, и она отвечает на карточку с `token`
  - Then: раздел `connect` у Глеба не называет `tracker-personal`; вызов — `refused` с `no_access`, вопроса нет; `PUT` — 404 `MCP_SERVER_NOT_FOUND`; ответ Ани — 404, аккаунта нет, карточка открыта
- **UC-E2: Некому ответить** — covers AC-42.7, DC-1
  - Строки таблицы существующих тестов отбора кандидатов и `callRule`: вид `agents.connect` не попадает в список дерева обучения, а вызов в ходе расписания любого уровня получает отказ `unattended`. Модульный тест `connect_server`: исполнение без решения даёт `refused` с `unattended` и не трогает аккаунт. Отдельного e2e нет: путь карточки в этих ходах уже проверен для `agents.question`.
- **UC-E3: Токена нет нигде** — covers NFR-02. **Для ревью тестов: никогда не в логах.**
  - Given: известные значения токенов Ани и администратора; администратор зарегистрировал сервер своим токеном; Аня сохранила токен из списка, второй — из карточки; сервер отклонил один из них; один запрос `PUT .../token` упал на проверке схемы
  - When: тест ищет значения в логе процесса, в аудите, в ответах API (список подключений, представление беседы и решений, история), в истории агента (записи вызовов, результат вопроса, сообщения `child_finished`) и в запросах тестового двойника модели
  - Then: ни одного совпадения; в аудите — `secret_changed`
- **UC-E4: Предел ожидания, снятая карточка и ход без сотрудника** — covers AC-42.11, AC-42.12, AC-42.13, DC-7
  - Модульные тесты без e2e: четырнадцать минут настоящего времени тест не ждёт. Ожидание входа с укороченным пределом: карточка снята, повтора нет, причина — «ответа не было»; вход уже есть — карточки нет, вызов повторён; чужая карточка снята без ответа — вызов ставит новую. Строки таблицы текстов: ход без сотрудника даёт текст без `connect_server` и без вопроса.

Веб: один тест карточки — «Подключить» шлёт `token` только в теле решения и очищает поле при любом исходе, «Не сейчас» шлёт `approve: false`. Строки таблицы исходов вызова: снятая карточка не заслоняет исход завершённого вызова, а у вызова без исхода и у прерванного даёт «без ответа».

## Security Considerations

- **Authentication & Authorization**: открытых маршрутов нет. Все маршруты подключения берут сотрудника только из сеанса, поэтому ни сотрудник, ни администратор не адресуют чужой аккаунт (AC-41.3). Право на сервер проверяет `AccessGate.tools` в пяти местах: в списке подключаемых серверов, в проверке перед карточкой, перед повтором после входа, при записи токена из списка и из карточки, при каждом вызове (AC-42.6). Ответить на карточку может только владелец беседы: решение проверяет владельца вопроса, как для любой карточки.
- **Input Validation**: токен — строка от 1 до 4096 знаков, его содержимое платформа не проверяет и не разбирает. Имя сервера в `connect_server` — строка, и перед карточкой она сверяется со списком раздела `connect`.
- **Sensitive Data Handling**: токены лежат в базе как есть (PRD, Constraints). NFR-02 держится в следующих местах:
  1. **Тело запроса и лог маршрута** — `PUT /api/mcp/connections/:server/token`, `POST /api/decisions/:decisionId`, `POST /api/admin/mcp-servers`. Запись маршрута (`RouteLoggingInterceptor`) несёт поля `@RouteRequest` — id, флаги и `withToken`, — но не тело. Ошибка схемы (`parseOrValidationFailed`) называет путь поля и правило, а не значение.
  2. **Логгер `packages/common`** — поле `token` маскируется по имени (`SECRET_FIELD_NAMES`). `McpAccounts` регистрирует значение через `rememberSecret` при записи и при чтении строки для вызова, поэтому оно маскируется и в тексте ошибки запроса к базе. Логи `McpAccounts` и `ControlOperations.resolveConfirmation` несут сервер, сотрудника, id вопроса, источник и исход.
  3. **Sentry** — `Sentry.init` в `apps/api/src/instrument.ts`, `apps/web/src/instrumentation-client.ts` и `apps/web/src/instrumentation.ts` не собирает тела HTTP и заголовки исходящих запросов (KD-7).
  4. **Аудит** — `mcp_token_changed` и `admin_change` несут поле `token`, которое `AuditLog` заменяет на `secret_changed`.
  5. **Ответы API** — `McpConnection`, `McpServerView`, `Confirmation` (`content`, `args`, `resolution`), `DecisionResponse`, история беседы и поток `/events` не имеют поля для токена.
  6. **История агента и runtime** — содержимое вопроса — `{ server, url, mode }`, его результат и сообщение `child_finished` — `{ approve: true }`, аргументы вызова — `{ server }`, результат — текст «подключено». `resolveConfirmation` отделяет `token` до `tasks.answer` (KD-3).
  7. **Запросы к модели** — модель получает только историю агента, описание `connect_server` и раздел `connect` с именами и адресами серверов, поэтому токена в запросе нет. Токен, который сотрудник сам вставил в обычное сообщение, уходит в модель: это принятый риск PRD.
  8. **Исходящий вызов MCP** — токен идёт только заголовком `Authorization: Bearer` на адрес своего сервера; процесс `run_code` его не получает, как в mcp-connect.
  9. **Веб** — значение живёт в состоянии поля секрета до отправки и очищается в момент отправки при любом исходе (`uxrd.md` KD-14). В адрес, стор, локальное хранилище, черновик поля ввода, ленту, уведомления и объявления оно не попадает.

## Risks and Mitigation

- **Токен попадает в лог, Sentry или модель** — высокое влияние, низкая вероятность. Перечень мест выше, KD-7 и тест UC-E3.
- **Токен короче 8 знаков не маскируется по значению** — низкое влияние: память секретов логгера хранит значения от 8 знаков. Маскировка по имени поля и вырезание параметров запроса к базе действуют и для такого токена, а настоящие токены систем длиннее.
- **Токен одного сотрудника уходит в вызов другого** — высокое влияние, низкая вероятность. Токен читается по паре «сервер — владелец задачи» тем же путём, что токен OAuth, а UC-1 проверяет это журналом фикстуры на двух сотрудниках.
- **Изменяющее действие исполняется дважды из-за повтора** — высокое влияние, низкая вероятность. Повторяется только вызов, который сервер отклонил до исполнения, и не более одного раза (KD-8); проверяет UC-6.
- **После сбоя процесса карточка вызова остаётся в стопке** — низкое влияние. Снять её некому: вызов, который её поставил, потерян вместе с процессом. Ответ на неё по-прежнему подключает сервер, а «Не сейчас» её закрывает; так же ведёт себя карточка запроса данных ([chat-forms/design.md](../chat-forms/design.md)).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-06 | Чистка от устаревших описаний |
| 1.2 | 2026-12-23 | Прямой вызов MCP без входа сам ставит карточку подключения, ждёт внутри шага и повторяется один раз (KD-8, Flow 5, AC-42.8–AC-42.14, DC-7); тексты `auth_required` по причине; исправлены поля карточки у `connect_server` |
| 1.3 | 2026-12-23 | Перед повтором после входа права читаются заново (KD-8, Flow 5, Security Considerations); плановый перезапуск отдаёт шаг без записи; снятая карточка не заслоняет исход завершённого вызова |
| 1.4 | 2026-12-23 | Отклонённый токен стирается, а строка аккаунта остаётся со статусом `ended` (часть `sign-in-expiry`) |
| 1.5 | 2026-12-24 | По `append-only-tools`: `connect_server` постоянный, серверы называет раздел `connect`; сервер вне раздела получает `no_access` (KD-2, KD-3, DC-1) |
| 1.6 | 2026-12-30 | В разговоре ассистента вызов без входа отложен на своей карточке подключения (KD-8; personal-assistant design-core, KD-12) |
| 1.7 | 2026-12-30 | Прямой вызов MCP — служба `McpCalls` |
