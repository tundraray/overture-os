# Конструктор приложений — дизайн части `api`

**Status:** Approved · **Date:** 2026-12-13 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Часть `api` даёт главному чату инструменты сборки `create_app` и `edit_app`, а открытому приложению — вызовы данных без модели (PRD FR-01–FR-07, FR-12, FR-13, FR-16, FR-17). Приложение — запись библиотеки нового вида `app`: версия хранит программу на OpenUI Lang и функции приложения, а сохранение, выдача и удаление идут путями библиотеки. Перед сохранением сервер разбирает программу по набору компонентов из `contracts` и возвращает модели каждую ошибку со строкой. Затем он один раз пробует вызовы данных новой программы: правка, в которой он нашёл ошибку самого приложения, не сохраняется, и открытой остаётся прежняя версия. Владелец возвращает приложение на версию назад тем же маршрутом, которым откатывают плагин. Открытое приложение зовёт `/api/apps/{appId}/...`: сервер проверяет, что смотрящий видит приложение, и выполняет операцию хранилища, функцию в песочнице или читающий MCP-инструмент с правами смотрящего; каждый вызов пишется в аудит. Функцию и инструмент MCP чужого приложения сервер выполняет только после согласия смотрящего на текущую версию приложения: согласие хранится по смотрящему, приложению и версии, а новая версия требует его заново. Аргументы программы идут в ленту тем же потоком, что текст ответа.

- **Does not change**: визуальный отчёт `present` и его схема `PresentArgsSchema`; инструмент `run_code` агента со всеми его пределами; карточки подтверждения инструментов записей `create_record`, `edit_record`, `delete_record`.
- **Biggest risk**: модель класса Haiku пишет программу, которая проходит разбор, но рисует пустой экран из-за неверных имён полей в данных (PRD, Assumptions and Risks); разбор ловит только ошибки формы, а пробный запуск — только вызовы с начальными значениями переменных.
- **Open questions**: none.

### Key Decisions

#### KD-1: Приложение — запись библиотеки вида `app`, а сохраняют её инструменты сборки без карточки

PRD требует, чтобы у приложения были версии, удаление, выдача и аудит записей библиотеки (PRD Constraints). Поэтому приложение — строка `agents` с `kind = app`, а версия `agent_versions` хранит программу и функции ([library-record.md](../../code-system/patterns/library-record.md)). Создание и правка идут через `LibrarySave`, как у остальных видов, и проверка программы — правило сохранения вида `app`: маршруты `/api/library` и инструменты сборки проходят одну проверку. Вид `app` не запускается, поэтому `StartableKindSchema` его исключает, и в старт, расписание, память, обучение и каталог чата приложение не попадает.

Своя таблица повторила бы версии, выдачу и удаление библиотеки. `create_record` ждёт карточку подтверждения ([deep-agents design-agent-types.md](../deep-agents/design-agent-types.md), KD-3), а AC-01.1 требует готового приложения без шага Ани. Поэтому сборку делают два своих инструмента. `edit_app` проверяет владение правилом личной записи, тем же, что у `LibrarySave`, и не применяет отказ `shared` из `chatScope`: владелец правит и приложение, выданное коллегам (AC-02.4, AC-12.1). Отказы обоих инструментов — причины инструментов записей (см. Contract Definitions). Чтение и поиск приложения по имени остаются у `list_records` и `read_record`.

Удаляют приложение со страницы приложения или из меню его карточки в Space (`uxrd.md` AB-04, «Удаление») маршрутом библиотеки. Инструменты записей чата `edit_record` и `delete_record` считают приложение отсутствующей записью, а их карточки подтверждения не меняются.

#### KD-2: Инструменты сборки — отложенные инструменты главного чата за `load_tools`

AC-01.3 требует, чтобы описания инструментов сборки и набора компонентов не уходили в запрос, пока сотрудник не просит приложение. При этом просьба звучит обычными словами (AC-01.1, AC-12.1). `load_tools` откладывает инструменты MCP: строка каталога в разделе начала запроса, полная схема со следующего шага после загрузки, загруженное хранит результат вызова ([deferred-tools/design-agents.md](../deferred-tools/design-agents.md), KD-2–KD-5). Механизм расширен на инструменты, помеченные при регистрации отложенными: так помечены `create_app` и `edit_app`, их строки стоят в разделе `tools`, а `load_tools` есть у агента с отложенным инструментом.

Метка сообщения из составителя ([message-mark.md](../../code-system/patterns/message-mark.md)) требует от Ани выбрать пункт меню и не срабатывает на обычную просьбу. Скилл через `read_skill` оставил бы инструменты сборки в каждом запросе, что нарушает AC-01.3.

#### KD-3: Набор компонентов описан один раз в `contracts`, а сервер разбирает программу им через `@openuidev/lang-core`

Программу читают две стороны: сервер — для описаний инструментов сборки и проверки при сохранении, веб — для отрисовки. Поэтому набор компонентов лежит в `@overture-os/contracts` как упорядоченный список: имя компонента, описание для модели и zod-схема свойств, порядок которых — порядок позиционных аргументов в программе. Корень программы — компонент `App`. Сервер строит из списка схему библиотеки для парсера `@openuidev/lang-core` и текст набора компонентов для описаний `create_app` и `edit_app`, веб строит из того же списка библиотеку `@openuidev/react-lang` со своими React-компонентами. Компоненты отображения — обёртки блоков `present` со свойствами его блоков ([generative-ui design.md](../generative-ui/design.md), KD-2), а поля ввода — обёртки полей формы `ask_user` ([chat-forms design.md](../chat-forms/design.md), KD-3).

Сгенерированный файл спецификации из библиотеки веба был бы вторым источником, отстающим от кода. Отдельный пакет компонентов поменял бы правило «веб зависит только от `contracts` и `common`» ([README](../../code-system/README.md), Layer Map). `contracts` остаётся на zod; от `lang-core` зависят `apps/api` и `apps/web`.

#### KD-4: Вызовы открытого приложения идут одним путём `/api/apps/{appId}/...` с правами смотрящего

Открытое приложение не зовёт модель, а у вызова нет задачи агента. Каждый маршрут приложения сначала находит приложение, видимое смотрящему, тем же условием видимости, что библиотека ([ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md)); невидимое, удалённое или не приложение отвечает как отсутствующая запись (AC-06.2, AC-03.6). Затем маршрут зовёт одну из трёх операций пакета `agents`: хранилище приложения, функцию в песочнице или `McpApps` — тот же мост, которым виджет MCP App читает свой сервер ([chat-forms design.md](../chat-forms/design.md), KD-6). `McpApps` проверяет право смотрящего через `AccessGate` и отказывает изменяющему инструменту и инструменту без пометки на каждом вызове. Источник вызова (`McpApps`) становится данными: виджет беседы или приложение, и от источника зависит только запись аудита.

Маршрут виджета `POST /api/agents/:agentId/mcp-apps` привязан к задаче агента, которой у приложения нет. Вызов через агента тратил бы токены, что PRD исключает (Won't Have). Второй мост к MCP дал бы два места проверки прав, где смотрящий может получить больше выданного (PRD Assumptions and Risks).

#### KD-5: Функция приложения идёт в той же песочнице через свой исполнитель, ограниченная только временем и памятью

Функцию запускает приложение, а не модель, поэтому путь `run_code` с его `ToolCaller`, шагом и записью `code_calls` ей не подходит. Пакет `agents` запускает функцию своим исполнителем `createCodeRunner`, без предела одновременных запусков. Память запуска берётся из настроек песочницы `code-execution` (PRD Constraints), а срок — своя константа, 30 секунд: ответа функции ждёт открытый экран. Предел размера итога и все байтовые бюджеты протокола исполнителя — кадры, аргументы вызовов, данные скрипту — для запуска приложения равны пределу памяти. Поэтому `RunLimits` несёт эти бюджеты на каждый запуск, а не константы; `run_code` передаёт прежние значения. Вызовы инструментов изнутри функции не считаются, а предел на сотрудника у этого пути отсутствует (AC-05.5).

Снять пределы для всех запусков значило бы поменять `code-execution` без требования; отдельный исполнитель без песочницы нарушил бы PRD Constraints.

#### KD-6: Хранилище приложения — таблица `app_records`, одна строка на запись коллекции

Запись хранилища — объект JSON в строке с id приложения и именем коллекции. Коллекции не объявляются: первая запись создаёт коллекцию. Все смотрящие читают и пишут одни и те же строки (PRD Terms, «Хранилище приложения»). Удалённое приложение скрывает свои записи отметкой удаления строки `agents`, а внешний ключ с каскадом оставлен для будущей очистки. Правка программы записи не трогает (AC-02.2, PRD Won't Have).

#### KD-7: Аргументы вызова инструмента идут в ленту живыми частями `tool_args`

AC-08.1 требует рисовать экран, пока модель пишет программу, а программа — аргумент вызова. Клиент модели уже получает части аргументов и сейчас только отмечает время. Теперь он передаёт их тому же получателю, что части текста, и `DeltaPublisher` публикует их событием `delta` вида `tool_args` с id вызова и именем инструмента. Части идут для каждого вызова любого инструмента: веб сам выбирает, какие рисовать, и флажка «показывать аргументы» у инструмента нет. Части живут только в потоке; после записи ответа модели веб читает аргументы из истории, как сейчас.

Отдельный вид события SSE дублировал бы окно склейки, деление по 7900 байтам и восстановление по истории; разбор неполного JSON на сервере повторил бы то, что веб и так делает при сборке частей.

#### KD-8: Согласие смотрящего на чужое приложение — строка `app_consents` по смотрящему, приложению и версии, проверка в `AppsService`

PRD требует, чтобы сервер не выполнял вызовы чужого приложения с правами смотрящего без согласия на текущую версию (FR-13). Согласие — строка таблицы `app_consents` с ключом из id смотрящего, id приложения и номера версии. Новая версия — новый ключ, поэтому согласие на версию 3 версию 4 не покрывает (AC-13.3). Проверка стоит в `AppsService`, в `callFunction` и `callTool`, после того как приложение найдено среди видимых смотрящему. Это единственные вызовы, которые идут с правами смотрящего; владелец приложения проходит без строки (AC-13.4). Маршруты коллекций согласия не требуют: хранилище не берёт прав смотрящего, а предупреждение о записи в общее хранилище показывает экран согласия (FR-14). Без согласия вызов отвечает 403 `APP_CONSENT_REQUIRED` и пишет одну запись аудита `access_denied` с причиной `no_consent` (AC-13.1). Новый код ошибки, а не причина `MCP_APP_REFUSED`: отказ функции не называет инструмента, а веб показывает экран согласия по этому коду отдельно от отказа прав.

Согласие даёт `POST /api/apps/:appId/consent` с версией, которую смотрящий видел. Версия, не совпавшая с действующей, отвечает 409 `RECORD_VERSION_CONFLICT`: смотрящий не соглашается на версию, которой не читал. Состояние согласия веб читает маршрутом `GET /api/apps/:appId/consent`, а не полем чтения библиотеки: деталь записи общая для всех видов и ответов записи, а согласие относится к смотрящему и только к приложениям.

Искали готовое хранилище согласия. Столбец `granted_tools` беседы ключуется корнем беседы и парой инструмента и не знает приложения и версии; `access_grants` — права администратора на сервер, инструмент и модель, а не выбор смотрящего. Ни одно не подходит, поэтому таблица новая.

#### KD-9: Правку останавливает только ошибка самого приложения, найденная до сохранения

PRD требует, чтобы сломанная правка не заменяла рабочую версию (FR-16). Пробный запуск идёт в подготовке вызова инструмента, до коммита шага. Если он нашёл ошибку приложения, `edit_app` отвечает отказом и `LibrarySave` не зовёт: версии нет, имя и описание прежние. `create_app` сохраняет приложение при любом итоге пробного запуска (AC-16.8), потому что рабочей версии, которую надо беречь, ещё нет.

Каждая причина отказа попадает в один из трёх классов: ошибка приложения, внешняя причина или неясная причина. Правку останавливает только первый. Решает это одна чистая функция, а факты дают те, кто их знает: `McpApps` — чем кончился вызов инструмента, запуск функции — чем кончился скрипт и что ему помешало (таблица — Flow 5). Прямой запрос программы к MCP пробуется через `McpApps.callTool`, тот же мост, которым его зовёт открытое приложение, поэтому изменяющий инструмент отклоняется до сервера.

Отказ использует причину `invalid_arguments`, как ошибка программы: по ней карточка ленты уже показывает исправление и несохранённую правку. Своя причина дала бы вебу вторую ветку с тем же поведением. Сохранять сломанную правку неактивной версией значило бы завести отметку, которую обязан понимать возврат (KD-10); модель вместо этого присылает правку заново. Пробный запуск внутри `LibrarySave` держал бы транзакцию открытой на время внешних вызовов.

#### KD-10: Возврат приложения — откат плагина, открытый владельцу личного приложения

`POST /api/library/:id/rollback` уже делает то, что нужно FR-17: переводит указатель на версию с наибольшим номером ниже действующей, сверяет версию, которую видел человек, и пишет `library_rollback` ([design-plugins.md](../plugins/design-plugins.md), KD-4). От вида записи зависит только, кто её возвращает: плагин — ведущий, приложение — владелец. Проверка прав та же, что у удаления записи. Личный агент и скилл своего возврата не получают: для них ответ 404.

Веб узнаёт о прежней версии без нового поля. Номера версий приложения идут без пропусков: версию создаёт только сохранение и сразу делает её действующей, неудавшееся сохранение версии не оставляет, а версии не удаляются. Поэтому возврат есть при `version` больше 1 и открывает `version - 1`.

Возврат не пробует вызовы и не трогает согласия. Согласие хранится по номеру версии (KD-8): кто соглашался на версию 2, открывает её после возврата сразу, остальные видят экран согласия.

## Part

- **Prerequisite ADRs**: [ADR-0011](../../adr/ADR-0011-code-runner-quickjs-process.md), [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md), [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md), [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md)

**Constraints**

- Часть `web` строится только по `contracts` и Contract Definitions ниже.
- Установка не запускает телеметрию `@openuidev/lang-core`: pnpm 10 не выполняет его скрипт установки, а пакет вносится в `ignoredBuiltDependencies` рядом с `sharp`.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Вид записи `app` и его содержимое | [library-record.md](../../code-system/patterns/library-record.md) | extended | новое значение `RecordKindSchema`, схема содержимого, правило сохранения |
| Версии приложения | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | reused | сохранение — `createVersion` и `activateVersion` в `LibrarySave`, возврат — `activateVersion` прежней версии |
| `LibraryService.rollback` | [library-record.md](../../code-system/patterns/library-record.md) | extended | принимает и личное приложение владельца; цель — та же `rollbackTarget` (KD-10) |
| `create_app`, `edit_app` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | внешние инструменты `apps/api`, регистрация в `onModuleInit`; `create_record` не подходит — ждёт карточку (KD-1) |
| `load_tools` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | каталог и загрузка отложенных инструментов не только MCP (KD-2) |
| Проверка программы | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | чистая функция над программой и набором компонентов; искали среди правил сохранения библиотеки — разбора программы там нет |
| Пробный запуск | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | пробует функции и прямые запросы к MCP; выбор вызовов, класс причины и текст для модели — чистые функции, вызовы — `AppFunctions.trial` и `McpApps.callTool` (KD-9) |
| Модуль маршрутов приложений в `apps/api` | [port-module-split.md](../../code-system/patterns/port-module-split.md), [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | new | модуль маршрутов: импортирует `AgentsModule` и `LibraryModule`, портов не даёт |
| Запуск функции (`agents`, папка `apps/`) | — | new | искали `run_code` (`RunCodeTool.codeRun`): он требует `ToolCaller`, шаг и ключ `code_calls`, которых у вызова приложения нет (KD-5) |
| Хранилище приложения (`agents`, папка `apps/`) | — | new | искали память агента, блокнот, версии записей: ни одно не даёт общих изменяемых записей (KD-6) |
| `AppRecordsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | одна таблица — один репозиторий в `REPOSITORIES` |
| Согласие смотрящего, `AppConsentsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | искали `conversations.granted_tools` (ключ — корень беседы и пара инструмента) и `access_grants` (права администратора на сервер, инструмент, модель): ни одно не хранит выбор смотрящего по приложению и версии (KD-8); один репозиторий в `REPOSITORIES` |
| Проверка согласия и маршрут `/consent` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | `AppsService` и `AppsController`: проверка в `callFunction` и `callTool` после поиска видимого приложения, свой код ошибки в `API_ERRORS` (KD-8) |
| Набор компонентов в `contracts` | — | new | искали `PresentArgsSchema` и схему формы: они остаются формой свойств компонентов, но не дают имён, описаний и порядка аргументов (KD-3) |
| Ответ `McpApps` → HTTP | — | extended | одна функция в `apps/api` для маршрута виджета и маршрутов приложения (`mcpAppToolResult`) |
| Логи всех вызовов | [logging.md](../../code-system/patterns/logging.md) | reused | — |

## Acceptance Criteria

### FR-01: Сборка в беседе

- До первого `load_tools` с `create_app` или `edit_app` в беседе запрос к модели несёт из инструментов сборки только строки раздела `tools` для `create_app` и `edit_app`, каждая с именем инструмента и первой строкой его описания; описание набора компонентов идёт только в описаниях `create_app` и `edit_app`, чтобы правка из другой беседы знала имена компонентов и порядок аргументов (DC-1).
- Программа с ошибкой не сохраняется: вызов заканчивается отказом `invalid_arguments`, а текст результата называет каждую ошибку — имя строки программы, код ошибки и сообщение. Ошибки разбора, оставшиеся неразрешёнными ссылки, отсутствие `App` в корне и имя вызова, которое не является операцией хранилища, функцией этой версии или именем инструмента MCP, — все ошибки (AC-01.2, DC-2).
- Успешный вызов возвращает в результате id приложения и номер версии в поле `app` (DC-3).
- `create_app` требует непустое описание приложения: оно становится описанием записи библиотеки, которое показывает список (`uxrd.md` AB-03, DC-4).

### FR-02: Правка в беседе

- `edit_app` сливает изменённые строки программы с действующей версией по именам строк; строка `имя = null` удаляет строку, а строки, до которых корень больше не дотягивается, отбрасываются. Функция с тем же именем заменяет прежнюю, а названные в списке удаления удаляются (AC-02.1, DC-5).
- `edit_app` сотрудника, который видит приложение, но не владеет им, заканчивается отказом `read_only` без пробного запуска, и версия не создаётся; владелец правит и приложение, выданное коллегам (AC-02.4, DC-6).

### FR-03: Хранилище приложения

- Список коллекции отбирает записи по равенству полей и сортирует по одному полю в заданном направлении; без сортировки записи идут по времени создания (AC-03.2, DC-7).
- Поля `id`, `createdAt` и `updatedAt` в данных записи задаёт сервер; запись, которая их передаёт, отклоняется (DC-8).
- Вызов хранилища не несёт id приложения: оно берётся из адреса маршрута или из запуска функции. Поэтому приложение Б не называет коллекцию дашборда Ани: одноимённая коллекция — своя, а аргумент вне схемы вызова отклоняется 400 `VALIDATION_FAILED` (AC-03.5, AC-05.3, DC-9).

### FR-04: Данные внешних систем по правам смотрящего

- Отказ правами или изменяющему инструменту отвечает 409 `MCP_APP_REFUSED` с причиной `no_access` или `not_read_only` и именем инструмента — так блок отличает отказ от пустых данных и называет инструмент (AC-04.2, AC-04.3, DC-10).

### FR-05: Функции приложения

- Функция получает аргументы вызова `args` из тела запроса глобальной переменной `input`; типы значений те же, что в JSON тела (DC-11).
- Остановка по времени или памяти и ошибка скрипта отвечают 422 `APP_FUNCTION_FAILED` с причиной, текстом ошибки скрипта и пределом времени запуска в секундах (AC-05.4, DC-12).
- Функция, которая упала после отказа своему вызову MCP, отвечает так же, как прямой запрос к этому инструменту: 409 `MCP_APP_REFUSED` с причиной и именем первого отклонённого инструмента. Функция, которая обработала отказ и вернула значение, отвечает своим значением (AC-05.2, DC-13).

### FR-06: Общий доступ

- Каждый маршрут `/api/apps/{appId}/...` отвечает 404 `RECORD_NOT_FOUND` и пишет запись аудита `access_denied`, если смотрящий не видит приложение, оно удалено или id принадлежит записи другого вида (AC-06.2, AC-06.3, AC-03.6, DC-14).

### FR-13: Согласие на чужое приложение

- Вызов функции и вызов инструмента MCP приложения, которым владеет не смотрящий, без согласия на действующую версию отвечает 403 `APP_CONSENT_REQUIRED`: функция и инструмент не выполнены, запись аудита `access_denied` с причиной `no_consent` одна на вызов (AC-13.1, AC-13.5, DC-15).
- Согласие на версию 3 не покрывает версию 4: после сохранения новой версии вызовы отвечают так же, пока смотрящий не даст согласие на неё (AC-13.3, DC-15).
- Владелец вызывает функцию и инструмент без согласия; смотрящий с согласием на действующую версию — по правилам FR-04 и FR-05 без повторного запроса (AC-13.2, AC-13.4, DC-15).
- Согласие на версию, которая не действующая, не сохраняется: ответ 409 `RECORD_VERSION_CONFLICT` (DC-16).

### FR-16: Сломанная правка не заменяет рабочую версию

- Правка с ошибкой приложения заканчивается отказом `invalid_arguments` без поля `app`; текст отказа называет каждый упавший вызов, открытую версию и то, что правку надо прислать целиком (AC-16.1, AC-16.2, DC-17).
- Вызов — это имя и аргументы запроса, а у функции ещё и её код. Правка пробует вызов, которого в таком виде нет в действующей версии; одинаковые вызовы нескольких запросов пробуются один раз (AC-16.3, DC-18).
- Ошибка сервера MCP и вызов изменяющего инструмента внутри функции останавливают правку и тогда, когда код функции их перехватил и вернул значение (AC-16.4 г, д, DC-19).

### FR-17: Возврат к предыдущей версии

- Возврат записи, которая не плагин и не приложение, отвечает её владельцу 404 `RECORD_NOT_FOUND` (DC-20).
- После возврата на версию 2 смотрящий с согласием на версию 2 вызывает функции без нового согласия, а смотрящий с согласием только на версию 3 получает 403 `APP_CONSENT_REQUIRED` (DC-21).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — приложение открыто"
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
    @keyframes litr_c2app{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ Борис открывает дашборд"])
    subgraph os["Overture OS"]
        web["1 · apps/web<br/>приложение во вкладке"]
        api["2 · apps/api<br/>вызовы приложения и сборка"]
        exec["3 · исполнитель кода<br/>QuickJS на запуск"]
        pg[("Postgres<br/>записи, версии, хранилище, согласия")]
    end
    mcp(["MCP логов"])
    llm(["провайдер модели"])
    entry --> web
    web e1@-->|"вызов приложения"| api
    api e2@-->|"функция"| exec
    exec e3@-->|"callTool"| api
    api e4@-->|"читающий вызов"| mcp
    mcp e5@-->|"результат"| api
    api e6@-->|"данные"| web
    api -->|"версия, записи, аудит"| pg
    api -->|"сборка в ходе чата"| llm
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2app 7.2s linear 6s infinite
    class entry entry
    class api,exec,pg changed
    class web,mcp,llm unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

Исполнитель кода меняется только бюджетами запуска (KD-5); в Postgres появляются вид `app` и таблицы `app_records` и `app_consents`.

#### C3 · Components: api

**api — сборка приложения**

```mermaid
---
title: "C3 · Components — api, сборка приложения"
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
    @keyframes lit_c3build{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3build{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ Аня просит дашборд"])
    subgraph apiBox["apps/api и packages/agents"]
        chat["1 · ChatAgent<br/>шаг модели"]
        load["load_tools<br/>открывает отложенные"]
        build["2 · create_app, edit_app<br/>инструменты сборки"]
        check["3 · проверка программы<br/>lang-core"]
        trial["4 · пробный запуск<br/>вызовы программы"]
        fns["AppFunctions<br/>проба функции"]
        mcpApps["McpApps<br/>права владельца"]
        save["5 · LibrarySave<br/>версия записи"]
        delta["DeltaPublisher<br/>части tool_args"]
    end
    spec["набор компонентов<br/>contracts"]
    pg[("Postgres<br/>agents, agent_versions")]
    entry --> chat
    chat e1@-->|"вызов"| build
    build e2@-->|"программа"| check
    check e3@-->|"верная программа"| trial
    trial e4@-->|"можно сохранить"| save
    save e5@-->|"запись и версия"| pg
    build e6@-->|"итог или ошибки"| chat
    trial -->|"функция"| fns
    trial -->|"прямой запрос MCP"| mcpApps
    fns -->|"callTool"| mcpApps
    chat -.->|"загрузка"| load
    chat -->|"поток аргументов"| delta
    spec --> check
    spec -->|"описание"| build
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3build 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3build 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3build 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3build 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3build 7.2s linear 4.8s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 7.2s linear 6s infinite
    class entry entry
    class chat,load,save,delta,pg,mcpApps changed
    class build,check,trial,fns,spec new
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r1
```

`ChatAgent` называет `create_app` и `edit_app` в объявлении; модуль приложений `apps/api` регистрирует их отложенными, и схемы доходят до модели после `load_tools` (KD-2). Инструменты работают в коммите шага (`in_commit`), как инструменты записей чата: `LibrarySave` пишет запись, версию и аудит `library_*` в точке сохранения внутри транзакции коммита. Пробный запуск вызовов программы идёт раньше, в подготовке вызова (KD-9, Flow 5).

**api — вызов открытого приложения**

```mermaid
---
title: "C3 · Components — api, вызов приложения"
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
    @keyframes litr_c3call{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ запрос /api/apps/appId/..."])
    subgraph apiBox["apps/api и packages/agents"]
        ctrl["1 · маршруты приложений<br/>защита и сигнал ухода"]
        svc["2 · сервис приложений<br/>видимое приложение, вызовы"]
        lib["LibraryRecords<br/>условие видимости"]
        calls["3 · запуск функции<br/>мост callTool"]
        store["хранилище приложения<br/>операции и аудит"]
        mcpApps["4 · McpApps<br/>права смотрящего"]
    end
    exec["исполнитель кода"]
    pg[("Postgres<br/>app_records, app_consents, audit_events")]
    mcp(["MCP логов"])
    entry --> ctrl
    ctrl e1@-->|"вызов"| svc
    svc e2@-->|"функция и input"| calls
    calls e3@-->|"скрипт"| exec
    exec e4@-->|"callTool"| calls
    calls e5@-->|"имя mcp__"| mcpApps
    mcpApps e6@-->|"читающий вызов"| mcp
    mcp e7@-->|"результат"| mcpApps
    mcpApps e8@-->|"результат"| calls
    calls e9@-->|"итог функции"| svc
    svc -->|"видит ли"| lib
    calls -->|"имя store_"| store
    ctrl -->|"коллекции"| store
    svc -->|"прямой вызов mcp__"| mcpApps
    store --> pg
    mcpApps -->|"аудит"| pg
    calls -->|"аудит функции"| pg
    svc -->|"согласие, аудит отказа"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3call 10.8s linear 9.6s infinite
    class entry entry
    class ctrl,svc,calls,store new
    class mcpApps,exec,pg changed
    class lib,mcp unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
```

`AppsService` в `apps/api` находит приложение через `LibraryRecords`, читает действующую версию один раз, у чужого приложения проверяет согласие смотрящего на эту версию (KD-8) и исполняет вызов функции или инструмента MCP: возвращает значение или бросает HTTP-ошибку. Контроллер только отклоняет межсайтовый запрос, строит сигнал ухода клиента и зовёт сервис; маршруты коллекций берут приложение из `AppsService.personalApp` (видимое смотрящему и не из плагина поставки) и зовут `AppStore` сами. Пакет `agents` получает id приложения, смотрящего и функцию и прав на приложение не проверяет. Хранилище и запуск функции живут в папке `apps/` пакета `agents`: только он зависит от исполнителя кода ([README](../../code-system/README.md), Module Boundaries).

### Runtime Flows

#### Flow 1: Сборка приложения

**Starts when:** Аня просит в беседе дашборд, а модель уже загрузила `create_app` через `load_tools`, for AC-01.1, AC-01.2, AC-08.1

```mermaid
---
title: "Сборка приложения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f1 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f1 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f1 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f1 8.4s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f1 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant Web as apps/web
    box Overture OS
        participant Chat as ChatAgent
        participant Build as create_app
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Chat: просьба о дашборде
    Chat-->>Web: части tool_args, программа по мере написания
    Chat->>Build: create_app, программа и функции
    alt программа с ошибками
        Build-->>Chat: отказ invalid_arguments, ошибки по строкам
    else программа верна
        Build->>DB: запись app и версия 1
        Note over Build,DB: agents, agent_versions, audit library_create
        Build-->>Chat: success, app с id и версией
    end
    Chat-->>Web: ответ и карточка приложения
```

После отказа модель исправляет программу и зовёт `create_app` снова в следующем шаге того же хода. Если верная программа так и не сохранена, приложения нет (при правке действующей остаётся прежняя версия, AC-02.3), а итог отказа виден в ленте как результат вызова. `edit_app` идёт тем же путём; перед проверкой он сливает строки с действующей версией, а не владельцу отвечает `read_only` до проверки программы и пробного запуска (DC-6). Верную правку останавливает ещё и ошибка приложения в пробном запуске (Flow 5).

#### Flow 2: Функция приложения с вызовом MCP

**Starts when:** открытое приложение Бориса выполняет запрос данных к функции, for AC-05.1, AC-05.2, AC-04.2, AC-07.1, AC-07.2

```mermaid
---
title: "Функция приложения с вызовом MCP"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f2{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f2 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f2 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f2 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f2 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f2 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f2 14.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f2 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f2 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f2 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f2 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_f2 14.4s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_f2 14.4s linear 13.2s infinite}
---
sequenceDiagram
    participant Web as apps/web
    box Overture OS
        participant Api as apps/api
        participant Run as исполнитель кода
        participant DB@{ "type": "database" } as Postgres
    end
    participant Mcp as MCP логов
    Web->>Api: POST /api/apps/appId/code/errorsByService с args
    Api->>Run: функция и input
    Run->>Api: callTool mcp__logs__search
    alt нет права или инструмент изменяющий
        Api->>DB: access_denied
        Api-->>Run: ошибка refused
    else право есть
        Api->>Mcp: вызов с аккаунтом Бориса
        Mcp-->>Api: записи лога
        Api->>DB: app_tool_call
        Api-->>Run: результат
    end
    Run-->>Api: итог функции
    Api->>DB: app_function_call
    Api-->>Web: value
```

Отказ внутри функции приходит в скрипт отвергнутым `callTool`; ответ маршрута после него — по DC-13. Прямой запрос к инструменту MCP идёт той же веткой `alt` без песочницы.

#### Flow 3: Запись в хранилище из формы

**Starts when:** Аня отправляет форму «Разбор», и программа выполняет изменение `store_create`, for AC-03.1, AC-03.4, AC-06.2

```mermaid
---
title: "Запись в хранилище из формы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f3{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f3 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f3 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f3 6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_f3 6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f3 6s linear 4.8s infinite}
---
sequenceDiagram
    participant Web as apps/web
    box Overture OS
        participant Api as apps/api
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Api: POST /api/apps/appId/collections/reviews
    alt смотрящий не видит приложение
        Api->>DB: access_denied
        Api-->>Web: 404 RECORD_NOT_FOUND
    else видит
        Api->>DB: строка app_records
        Note over Api,DB: audit app_store_call
        Api-->>Web: запись с id и временем
    end
```

Запись видна всем смотрящим при следующем чтении коллекции; для не видящего приложение отсутствует, как в библиотеке.

#### Flow 4: Согласие на чужое приложение

**Starts when:** Борис открывает дашборд Ани, for AC-13.1, AC-13.2, AC-13.3, AC-14.1, AC-14.2

```mermaid
---
title: "Согласие на чужое приложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f4{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f4{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f4 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f4 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f4 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f4 12s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f4 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f4 12s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f4 12s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f4 12s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f4 12s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_f4 12s linear 10.8s infinite}
---
sequenceDiagram
    participant Web as apps/web
    box Overture OS
        participant Api as apps/api
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Api: GET /api/apps/appId/consent
    Api->>DB: согласие Бориса на версию
    Api-->>Web: consented false
    Note over Web: экран согласия вместо дашборда
    Web->>Api: POST /api/apps/appId/consent с version
    alt версия не действующая
        Api-->>Web: 409 RECORD_VERSION_CONFLICT
    else версия действующая
        Api->>DB: строка app_consents
        Api-->>Web: consented true
    end
    Web->>Api: POST /api/apps/appId/code/errorsByService с args
    Api->>DB: согласие Бориса на версию
    Api-->>Web: значение функции
```

Без строки согласия тот же вызов функции или инструмента кончается 403 `APP_CONSENT_REQUIRED` и записью аудита `access_denied`; функция и сервер MCP его не получают (DC-15). Прямой запрос в обход экрана согласия отвечает так же (AC-13.5).

#### Flow 5: Исходы правки

**Starts when:** модель зовёт `edit_app` для приложения Ани, действует версия 3, for AC-16.1–AC-16.7

```mermaid
---
title: "Исходы правки приложения"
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
---
flowchart TB
    entry(["▶ edit_app"])
    check{"программа верна?"}
    trial["пробный запуск<br/>новые и изменённые вызовы"]
    own{"есть ошибка<br/>приложения?"}
    refused["отказ invalid_arguments<br/>открыта версия 3"]
    other{"есть другая<br/>причина отказа?"}
    warned["версия 4<br/>и причины для модели"]
    saved["версия 4<br/>и формы значений"]
    entry --> check
    check -->|"да"| trial
    check -->|"нет"| refused
    trial --> own
    own -->|"да"| refused
    own -->|"нет"| other
    other -->|"внешняя, неясная"| warned
    other -->|"нет"| saved
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class check,saved unchanged
    class trial,refused,warned changed
    class own,other new
```

Прочие отказы сохранения — занятое имя, изменившаяся версия — приходят от сохранения, то есть после пробного запуска. `create_app` проходит тот же путь, но ошибка приложения не отменяет сохранение: модель получает версию 1 и те же причины.

| Причина | Где известна | Класс |
|---|---|---|
| сервер MCP ответил своей ошибкой (`isError`) | ответ `McpApps` | ошибка приложения |
| инструмент изменяющий или без пометки (`not_read_only`) | отказ `McpApps` | ошибка приложения |
| нет входа (`auth_required`) | ответ `McpApps` | внешняя |
| сервер недоступен, молчит или отклонил вызов ошибкой протокола (`transport_failure`) | ответ `McpApps`, где эти три случая неразличимы | внешняя |
| нет права или нет такого инструмента (`no_access`) | отказ `McpApps` | внешняя, с предупреждением об имени |
| функцию остановил предел времени, пока она ждала ответа MCP | запуск функции: вызов без ответа | неясная |
| функция упала с исключением после отклонённой записи в хранилище | запуск функции: он сам отклонил запись | неясная |
| сбой песочницы (`crashed`) | причина исполнителя | неясная |
| функция остановилась иначе: `exception`, `syntax`, `result_not_json`, `timeout`, `memory` | причина исполнителя | ошибка приложения |

Причины функции проверяются в порядке строк, и первая подошедшая решает. Поэтому функция, которая упала из-за недоступного сервера, — внешняя причина, а не ошибка кода. Запрос, который читает результат другого запроса, не пробуется, и модель это видит.

Ответ с `isError` скрипт функции получает значением и в открытом приложении, и в пробном запуске. Пробный запуск сверх этого запоминает инструмент и текст сервера.

### Contract Definitions

Все схемы ниже лежат в `@overture-os/contracts`, в новом файле `conversations/apps.ts`; API и веб их не повторяют.

**Маршруты открытого приложения.** Все стоят под `SessionGuard`, отвечают 401 без сессии вошедшего сотрудника (AC-05.6), 403 `ORIGIN_REJECTED` на межсайтовый запрос (у `POST`, `PATCH` и `DELETE` — и на запрос, чей `Origin` не равен адресу веба) и 404 `RECORD_NOT_FOUND` с записью аудита `access_denied`, если смотрящий не видит приложение (DC-14).
- **`GET /api/apps/:appId/consent`** — состояние согласия смотрящего на действующую версию. Возвращает `AppConsentState`: у владельца и у смотрящего с согласием `consented` равно `true`.
- **`POST /api/apps/:appId/consent`** — сохраняет согласие смотрящего на версию из тела `{ version }`, то есть на ту, которую он видел. Возвращает `AppConsentState`. Повторное согласие на ту же версию — тот же ответ. Версия не действующая — 409 `RECORD_VERSION_CONFLICT` (DC-16). Владелец согласия не хранит и получает `consented` равное `true`.
- **`POST /api/apps/:appId/code/:functionName`** — выполняет функцию действующей версии приложения. Тело — `{ args }` по `AppCallBodySchema`, объект `args` становится `input` функции (DC-11). Отвечает 200 с `AppFunctionResult`; тело не по схеме — 400 `VALIDATION_FAILED`. Чужое приложение без согласия смотрящего на действующую версию — 403 `APP_CONSENT_REQUIRED`, проверка идёт раньше поиска функции (DC-15). Нет функции с таким именем — 404 `APP_FUNCTION_NOT_FOUND`; функция остановлена или упала — 422 `AppFunctionFailedError`; упала после отказа своему вызову MCP — 409 `AppToolRefusedError` (DC-13).
- **`POST /api/apps/:appId/tools/:tool`** — вызывает инструмент MCP с правами смотрящего; `tool` — имя вида `mcp__<сервер>__<инструмент>`, аргументы — `args` из тела `{ args }`. Отвечает 200 с `McpAppToolResult` с замаскированными секретами. Ответ инструмента с `isError` приходит тем же результатом, и его текст — причина для блока. Чужое приложение без согласия — 403 `APP_CONSENT_REQUIRED`, проверка идёт раньше разбора имени (DC-15). Имя другого вида — 400 `VALIDATION_FAILED`; отказ правами или изменяющему инструменту — 409 `AppToolRefusedError`; сервер не ответил или у смотрящего нет аккаунта сервера — 502 `MCP_APP_FAILED` с `reason` `transport_failure` или `auth_required`.
- **`GET /api/apps/:appId/collections/:collection`** — читает записи коллекции. Параметры адреса: `where` — текст JSON-объекта «поле — значение» для отбора по равенству, `orderBy` — поле сортировки, `order` — `asc` или `desc`, по умолчанию `asc`. Возвращает массив `AppStoreRecord`; пустая или несуществующая коллекция — пустой массив. Неверные параметры — 400 `VALIDATION_FAILED`.
- **`POST /api/apps/:appId/collections/:collection`** — создаёт запись из тела `{ data }`, где `data` — объект JSON. Возвращает созданный `AppStoreRecord`. Данные с полями сервера — 400 `VALIDATION_FAILED` (DC-8).
- **`PATCH /api/apps/:appId/collections/:collection/:recordId`** — меняет поля записи: поля тела `{ data }` заменяют одноимённые, остальные остаются. Возвращает запись после изменения. Записи нет в этой коллекции этого приложения — 404 `APP_RECORD_NOT_FOUND`.
- **`DELETE /api/apps/:appId/collections/:collection/:recordId`** — удаляет запись, отвечает 204. Записи нет — 404 `APP_RECORD_NOT_FOUND`.

**Маршруты библиотеки для приложения.** Действующие версии приложений для веба, чтение приложения со страницы и вкладки, выдача, удаление и возврат — существующие маршруты библиотеки без новых полей: `GET /api/library` (записи вида `app` среди остальных, с автором), `GET /api/library/:id` (действующая версия с `AppContent`), `PUT /api/library/:id/audience`, `DELETE /api/library/:id`, `POST /api/library/:id/rollback`. `POST` и `PUT /api/library` для вида `app` проверяют программу так же, как инструменты сборки, но вызовы не пробуют, и отвечают 422 `RECORD_REJECTED` с `reason` `program_invalid`. `POST /api/library/:id/copy` для приложения отвечает 404 `RECORD_NOT_FOUND`, как для плагина.

- **`POST /api/library/:id/rollback`** — возвращает приложение к предыдущей версии. Тело — `{ version }`, действующая версия, которую видел владелец. Ответ — `RecordDetail` приложения с новой действующей версией; имя, описание, выдача и записи хранилища прежние. Отказы: 404 `RECORD_NOT_FOUND` — действует версия 1 или сотрудник приложения не видит; 403 `RECORD_READ_ONLY` — видит, но не владеет; 409 `RECORD_VERSION_CONFLICT` — `version` уже не действует. Веб показывает возврат при `version` больше 1 и называет в окне `version - 1` (KD-10).

**Инструменты сборки.** Имена — `CREATE_APP_TOOL` (`create_app`) и `EDIT_APP_TOOL` (`edit_app`), схемы аргументов — в `contracts`, потому что веб читает аргументы из потока и истории. Описание каждого из двух инструментов несёт набор компонентов из `APP_COMPONENTS`: имена, описания и порядок аргументов (DC-1).

- **`create_app`** — создаёт приложение Ани: аргументы `name`, `description` (обязательное непустое, DC-4), `program` и `functions`. Успех возвращает в `tool_result.app` id и версию, в том числе когда пробный запуск нашёл ошибку (AC-16.8). Отказы: `invalid_arguments` со списком ошибок программы; `name_taken`, если у Ани уже есть запись с этим именем.
- **`edit_app`** — меняет приложение по `appId`: аргументы `patch` (только изменённые строки программы), `functions` (новые или заменяемые по имени), `removeFunctions` (имена), необязательные `name` и `description`. Успех — `tool_result.app` с новой версией. Отказы: `record_unavailable` для приложения, которого сотрудник не видит, и для id записи другого вида; `read_only` для не владельца — по правилу личной записи (`isPersonalOf`), раньше проверки программы и пробного запуска; `name_taken` для занятого имени, в том числе системного (`system_name`); `version_conflict`, если приложение изменилось, пока модель правила его; `invalid_arguments` для ошибок программы и для ошибки приложения в пробном запуске.

**Пробный запуск в ответе модели.** Успех обоих инструментов и отказ `edit_app` несут строку на каждый пробный вызов: имя строки программы, имя функции или инструмента и итог — форму значения или причину. Текст ошибки сервера или скрипта обрезан до того же предела, что и форма значения. Когда вызов упал с ошибкой приложения, а начальные значения переменных оставили его аргумент пустым (`null`, `""` или пустой список), причина называет этот аргумент и переменную, если аргумент — она сама. После строк идёт по одному указанию на каждый встретившийся класс:

- ошибка приложения — исправить названные вызовы. В отказе `edit_app` сказано ещё, что правка не сохранена, какая версия открыта и что правку надо прислать целиком, а не только исправление; после `create_app` — исправить через `edit_app`;
- внешняя причина — приложение ради этого вызова не менять, а сотруднику назвать вызов и причину. При `no_access` — сверить имя инструмента: оно может быть неверным, или у сотрудника нет права;
- неясная причина — виновато ли приложение, неизвестно: проверить вызов и исправить, если ошибка в нём видна;
- отказов нет — если формы значений верны, закончить правки.

Ошибка приложения вместе с внешней причиной даёт отказ с обоими указаниями: исправить первый вызов и не трогать второй (AC-16.7).

Правила в описаниях инструментов говорят модели то же заранее: сохранение по разу выполняет новые и изменённые запросы к функциям и инструментам MCP с начальными значениями переменных, поэтому эти значения должны годиться для вызова; правка с ошибкой приложения отклоняется целиком; изменяющий инструмент в приложении не работает.

**Имена вызовов программы и функции.** Одни и те же имена принимают `Query` и `Mutation` в программе и `callTool` в функции:

- `store_list` с аргументами `collection`, `where`, `orderBy`, `order` — как маршрут чтения коллекции;
- `store_create` (`collection`, `data`), `store_update` (`collection`, `id`, `data`), `store_delete` (`collection`, `id`);
- имя функции этой версии приложения — только в программе; функция не зовёт другие функции;
- `mcp__<сервер>__<инструмент>` — читающий инструмент MCP, то же имя, под которым его знает главный чат.

**Событие `delta` вида `tool_args`.** `DeltaKindSchema` получает значение `tool_args`, а данные события `delta` становятся объединением по `kind`. Для `text` и `reasoning` всё остаётся как есть. Для `tool_args` событие несёт ещё `callId` и `tool`, а `offset` считается от начала текста аргументов этого вызова. Текст — сырые части JSON аргументов; веб собирает их и читает программу из неполного JSON.

**`AppContent`** — содержимое версии вида `app`.

- `program` — текст программы на OpenUI Lang, корень — компонент `App`.
- `functions` — список функций; у каждой `name` (форма имени скрипта глубокого агента, уникально в версии), `description` (что функция принимает и возвращает) и `code` (форма кода скрипта).

**`AppStoreRecord`** — запись хранилища, как её получают программа и функция.

- `id`, `createdAt`, `updatedAt` — поля сервера;
- остальные поля — данные записи как есть.

**`AppConsentBody`** — тело `POST /api/apps/:appId/consent`: `version` — номер версии, которую видел смотрящий.

**`AppConsentState`** — ответ маршрутов согласия: `consented` — есть ли у смотрящего согласие на действующую версию приложения (у владельца всегда `true`).

**`AppFunctionResult`** — `value`: значение, которое вернула функция, или `null`.

**`tool_result.app`** — у записи результата вызова `create_app` и `edit_app` с успехом: `appId` и `version`; у других вызовов поля нет. Веб по нему открывает действующую версию приложения (AC-08.3).

**Набор компонентов.** `APP_COMPONENTS` — упорядоченный список компонентов: имя, описание для модели и схема свойств; `APP_ROOT_COMPONENT` — `App`. Имена: `App` и `Section` — контейнеры с заголовком и детьми; `Text`, `Metrics`, `StatusList`, `Progress`, `Table`, `Chart`, `Timeline`, `Heatmap`, `Diagram` — блоки `present` со свойствами одноимённых блоков его схемы, в их порядке и без пределов статичного отчёта; `TextField`, `NumberField`, `DateField`, `Select`, `Checkbox` — поля формы `ask_user` со значением, связанным с переменной программы; `Form` — группа полей с кнопкой; `Button` — кнопка с действием; `RecordList` — список записей коллекции (ниже). Действие кнопки — шаги OpenUI: изменение, запуск запроса, смена переменной или сообщение в беседу (FR-10).

`RecordList` — список записей коллекции (`uxrd.md` AB-07; [блок приложения](../../../apps/storybook/src/apps-space/app-block.stories.tsx), «Строка записи»). Свойства по порядку: `collection` — коллекция строк и записей контролов строки; `rows` — записи `AppStoreRecord`, обычно запрос `store_list`; `columns` — поля в порядке колонок, первое — имя строки; необязательное `check` — логическое поле отметки, переключение — `store_update` этого поля; необязательные `actions` — кнопки строки с подписью и действием `store_update` или `store_delete` (веб спрашивает подтверждение, `uxrd.md` MC-13). Id записи действию даёт строка, а не программа.

**Error handling**

- `RECORD_NOT_FOUND` — 404: приложение не видно смотрящему, удалено или id не приложения.
- `APP_FUNCTION_NOT_FOUND` — 404: в действующей версии нет функции с этим именем.
- `APP_FUNCTION_FAILED` — 422, тело `AppFunctionFailedError`: функция не вернула значение. `reason` — `timeout`, `memory`, `syntax`, `exception`, `result_not_json` или `crashed`; `text` — сообщение скрипта или `null`; `timeoutSeconds` — предел времени запуска. Остальные причины исполнителя кода маршрут сводит к этим: `result_too_large` отвечает `memory`, потому что предел итога равен пределу памяти (KD-5); `protocol`, `handler_failed`, `call_limit` и `busy` отвечают `crashed`: у запуска приложения нет счётчика вызовов и предела одновременных запусков. Запуск с причиной `aborted` — клиент ушёл — ответа не отправляет.
- `APP_CONSENT_REQUIRED` — 403: смотрящий не давал согласия на действующую версию чужого приложения; тело — общее тело ошибки без полей. Веб показывает по нему экран согласия, а не отказ прав (KD-8).
- `APP_RECORD_NOT_FOUND` — 404: записи с этим id нет в коллекции приложения.
- `MCP_APP_REFUSED` — 409, тело `AppToolRefusedError`: `reason` `no_access` или `not_read_only` и `tool` — имя вызова `mcp__<сервер>__<инструмент>`.
- `MCP_APP_FAILED` — 502: сервер MCP не ответил; `reason` — `transport_failure` или `auth_required`.

Маршрут виджета `POST /api/agents/:agentId/mcp-apps` и маршруты приложения превращают ответ `McpApps` в HTTP одной функцией: отказ называет инструмент, 502 несёт причину в обоих.
- `RECORD_REJECTED` с `reason` `program_invalid` — 422: программа не прошла проверку. Список ошибок получает только модель, в результате инструмента сборки.

Блок приложения различает состояния по ответам: отказ — `MCP_APP_REFUSED`, предел — `APP_FUNCTION_FAILED` с `timeout` или `memory`, ошибка — остальные коды, пусто — успешный пустой ответ. Отказа «другое приложение» нет: по DC-9 запрос не называет коллекцию другого приложения.

**Записи аудита.** Новые члены `AuditRecord` пакета `agents`; таблица `audit_events` не меняется.

- `app_store_call` — `objectType` `app`, `objectId` `<appId>/<операция>`, `outcome` `success` или `failed`.
- `app_function_call` — `objectType` `app`, `objectId` `<appId>/<функция>`, `outcome` `success` или `failed`, `reason` — причина остановки исполнителя; у функции, вернувшей значение, поля нет, а у значения не в JSON — `protocol`.
- `app_tool_call` — `objectType` `app`, `objectId` `<appId>/<сервер>/<инструмент>`, `outcome` как у `mcp_app_tool_call`, `after` — аргументы вызова, замаскированные `MASK_SECRETS`.
- `access_denied` от приложения — `objectType` `app`, `outcome` `rejected`. На отказ вызову MCP: `objectId` `<appId>/<сервер>/<инструмент>`, `reason` `no_access` или `not_read_only`, `after` — аргументы под `MASK_SECRETS`. На каждый ответ 404 `RECORD_NOT_FOUND`: `objectId` `<appId>`, `reason` `not_found`. На каждый ответ 403 `APP_CONSENT_REQUIRED`: `objectId` `<appId>`, `reason` `no_consent`.

Пробный запуск пишет те же `app_function_call`, `app_tool_call` и `access_denied`, что открытое приложение, и для несохранённой правки тоже; у нового приложения `appId` в них — временный. Возврат пишет `library_rollback` библиотеки.

### Data Model

```mermaid
---
title: "Хранение приложения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
erDiagram
    agents ||--o{ agent_versions : "версии"
    agents ||--o{ agent_shares : "держатели"
    agents ||--o{ app_records : "хранилище"
    agents ||--o{ app_consents : "согласия"
    identity_users ||--o{ app_consents : "смотрящий"
```

- **`agents`** — строка приложения с `kind = app`; проверка вида в базе строится из `RecordKindSchema` и получает значение `app`.
- **`agent_versions`** — неизменные версии с `AppContent`; смотрящий открывает активную.
- **`app_records`** — запись хранилища: id, ссылка на приложение (внешний ключ с каскадом), имя коллекции, данные JSON, время создания и изменения. Индекс по приложению и коллекции держит чтение коллекции в бюджете NFR-03.

- **`app_consents`** — согласие смотрящего: ключ из id смотрящего, id приложения и номера версии, время создания. Внешние ключи на смотрящего и на приложение с каскадом (ADR-0024); отдельного id и индекса нет, ключ покрывает проверку. Строки только добавляются: согласие не отзывается и не истекает.

Схема меняется одной перегенерацией `0000_schema.sql`.

## Security Considerations

- **Authentication & Authorization**: каждый маршрут приложения — под `SessionGuard`, смотрящий берётся только из `req.user`, межсайтовый запрос отклоняет `refuseCrossSite`, а у `POST`, `PATCH` и `DELETE` `SessionGuard` ещё сверяет заголовок `Origin` с адресом веба. Видимость приложения решает одно условие библиотеки, право на инструмент MCP — `AccessGate` в `McpApps` на каждом вызове, в том числе изнутри функции. Изменяющий инструмент и инструмент без пометки отклоняются до запроса к серверу. Менять приложение может только владелец: правило личной записи в `LibrarySave` и в возврате версии. Пробный запуск идёт с правами владельца, зовёт только читающие инструменты и в хранилище не пишет. Функция и инструмент MCP чужого приложения не выполняются без согласия смотрящего на действующую версию: проверка стоит на сервере, а не в вебе, поэтому прямой запрос в обход экрана согласия отклоняется так же (KD-8). Согласие даёт только сам смотрящий из своей сессии, и оно не передаётся другому.
- **Input Validation**: тела и параметры проверяются схемами `contracts`, программа — разбором по набору компонентов. Функция выполняется только в песочнице без сети и файлов ([ADR-0011](../../adr/ADR-0011-code-runner-quickjs-process.md)); она видит только `input` и `callTool`.
- **Sensitive Data Handling**: результаты MCP маскируются так же, как у виджета. В лог и аудит идут id приложения, смотрящего и вызова, имена функции, коллекции, операции и инструмента, исход и длительность. Данные записей, результаты и код функции в лог и аудит не идут. Код функций виден каждому, кому выдано приложение, как содержимое любой выданной записи.

## Risks and Mitigation

- **Разбор пропускает программу, которая рисует пустой экран** — средний, вероятный для модели класса Haiku. Модель видит реальный вывод инструментов в том же ходе до записи программы, проверка имён вызовов ловит опечатку в имени, а пробный запуск показывает модели форму каждого значения; качество проверяет ручной прогон PRD Success Criteria.
- **Запрос ждёт ввода и отвечает ошибкой на пустое начальное значение** — средний. Такая правка отклоняется, хотя после ввода запрос работал бы. Открытое приложение выполняет тот же запрос при открытии и показывает ту же ошибку, поэтому правило в описании инструментов требует рабочих начальных значений.
- **Изменение свойств компонента ломает сохранённые программы** — высокий, если свойства переставить. Инвариант: свойства компонента только добавляются в конец, а новое обязательное свойство получает значение по умолчанию.
- **Предположения о `lang-core`** — средний. Разбор по схеме библиотеки, список ошибок с кодом и строкой и слияние строк подтверждены документацией пакета ([lang-core README](https://github.com/thesysdev/openui/blob/main/packages/lang-core/README.md), [system prompts](https://github.com/thesysdev/openui/blob/main/docs/content/docs/openui-lang/system-prompts.mdx)). Сборка схемы библиотеки из `contracts` без React и разбор детей и действий проверяются на установленной версии; без нейтральной сборки API строит схему экспортом JSON Schema из тех же zod-схем.
- **Имя инструмента в частях аргументов** — низкий. KD-7 предполагает, что поток Mastra называет инструмент вместе с частями аргументов; проверяется на установленной версии.
- **Описание набора компонентов стоит в запросе дважды** — низкий: оно есть в описаниях обоих инструментов, и при двух загруженных набор входит в запрос дважды.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-13 | Initial version |
| 1.1 | 2026-12-13 | Отказы `create_app` и `edit_app` — причины инструментов записей; владелец правит выданное приложение; аргументы вызовов MCP в аудите; `access_denied` на невидимое приложение; причины исполнителя в `APP_FUNCTION_FAILED`; компонент `RecordList`; рёбра C3 |
| 1.2 | 2026-12-13 | Набор компонентов в описаниях `create_app` и `edit_app`; действия `RecordList` — `store_update` и `store_delete`; рёбра аудита функции и отказа в C3; форматирование Contract Definitions; статус approved |
| 1.3 | 2026-12-13 | Приведён к построенному: удаление приложения — маршрутом библиотеки, `edit_record` и `delete_record` не видят приложение; отказы `edit_app` `version_conflict` и `name_taken` для системного имени; `call_limit` и `busy` в `crashed`; `reason` аудита функции; общий ответ MCP → HTTP для виджета и приложения; логика маршрутов в `AppsService` |
| 1.4 | 2026-12-13 | Согласие смотрящего на чужое приложение по версии (PRD FR-13): KD-8, таблица `app_consents`, маршруты `/consent`, код `APP_CONSENT_REQUIRED`, причина аудита `no_consent`, Flow 4 |
| 1.5 | 2026-12-21 | Функции и инструменты MCP вызываются `POST` с телом `{ args }`; `edit_app` проверяет владельца до пробного запуска функций |
| 1.6 | 2026-12-23 | Правка с ошибкой приложения в пробном запуске отклоняется, прямые запросы к MCP пробуются вместе с функциями (PRD FR-16, KD-9, Flow 5); возврат личного приложения к предыдущей версии маршрутом отката плагина (PRD FR-17, KD-10) |
| 1.7 | 2026-12-23 | Пробный запуск и его вызовы на диаграмме C3 сборки приложения; причина для модели называет пустой аргумент и переменную |
| 1.8 | 2026-12-23 | Срок функции — своя константа 30 секунд |
| 1.9 | 2026-12-24 | Строки `create_app` и `edit_app` — в разделе `tools`, загруженное хранит результат `load_tools` (KD-2) |
| 1.10 | 2026-12-24 | Сверка с кодом: тело 422 `program_invalid` маршрутов библиотеки несёт только `reason` |
| 1.11 | 2026-12-26 | По коду: приложения на экране стоят в разделе Space (KD-1, Contract Definitions) |
| 1.12 | 2026-12-30 | По коду: запуск кода — метод `RunCodeTool.codeRun` |
| 1.13 | 2026-12-31 | По коду: маршруты коллекций берут приложение из `AppsService.personalApp` |
| 1.14 | 2026-12-31 | По коду: поля `AppConsentState` |
