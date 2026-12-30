# Приложение `apps/api`

HTTP API платформы на NestJS и точка сборки бэкенда. `AppModule` собирает модули пакетов (`DbModule`, `RuntimeModule`, `AgentsModule`) и модули приложения, читает окружение и держит то, что знает о сотрудниках и людях: вход и сеансы, права и квоты, библиотеку записей, аудит и чат.

```mermaid
---
title: "api · путь запроса на чтение"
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
    @keyframes litr_api{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ запрос /api/..."])
    guard["1 · SessionGuard<br/>сотрудник в req.user"]
    ctrl["2 · контроллер<br/>владелец из req.user"]
    svc["3 · сервис модуля<br/>правила"]
    repo["4 · репозиторий<br/>packages/db"]
    pg[("Postgres")]
    entry --> guard
    guard e1@-->|"запрос"| ctrl
    ctrl e2@-->|"операция"| svc
    svc e3@-->|"чтение"| repo
    repo e4@-->|"запрос"| pg
    pg e5@-->|"строки"| repo
    repo e6@-->|"строки"| svc
    svc e7@-->|"объект домена"| ctrl
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_api 8.4s linear 7.2s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class guard,ctrl,svc,repo,pg unchanged
```

`SessionGuard` стоит на всём API ([auth-boundary.md](../patterns/auth-boundary.md)). Контроллер берёт владельца из `req.user` и зовёт сервис своего модуля или сервис пакета `agents`. Сервис проверяет правила и читает строки через репозитории `packages/db`; несколько записей вместе он оборачивает в `db.transaction` ([repository-over-transaction.md](../patterns/repository-over-transaction.md)). Отказ с кодом строит `httpError`: статус и текст каждого кода задаёт одна карта `API_ERRORS` в `common/api-error.ts`. Символ U+0000 в теле, параметре запроса или параметре пути отклоняет с 400 `VALIDATION_FAILED` один глобальный `NoNulPipe` (`common/no-nul.pipe.ts`), поэтому схемы и сервисы маршрутов его не проверяют.

## Модули

Модуль приложения держит одну область. Порты пакета `agents` привязывает `AgentsPortsModule`; модуль, который реализует порт для `AgentsModule` и при этом зовёт его сервисы из своих маршрутов, делится на два — [port-module-split.md](../patterns/port-module-split.md).

## Правила областей

- **Вход.** Пакеты о сеансе не знают и получают только строку владельца. Чужой объект отвечает так же, как отсутствующий ([design-identity.md](../../features/enterprise-access/design-identity.md)).
- **Права и квоты** ([ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md)). Пакеты спрашивают только порт `AccessGate`: включён ли сотрудник, разрешены ли инструмент и вызов модели, с ценой и квотой. `AccessService` — только шлюз: ответы пакетам и чтения сотрудника по чистым правилам `effectiveAccess` и `modelVerdict`. Каталог моделей, модели по умолчанию и выдачи прав — `AccessAdminService`; оба сервиса даёт `AccessModule`, а маршруты панели и «Мой доступ» живут в `AccessAdminModule` ([port-module-split.md](../patterns/port-module-split.md)).
- **Реестр MCP и провайдеры моделей.** Маршруты панели тонкие: проверки и аудит после записи пакета `agents` делают `McpAdminService` и `ModelProvidersAdminService`. GET-маршруты подключения меняют состояние, поэтому сначала зовут `refuseCrossSite` — функцию в `identity/session/session.guard.ts`, рядом с `SessionGuard`.
- **Библиотека** ([ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md)). Записи читают и пишут три сервиса над двумя общими: `LibraryRecords` — чтения по условиям видимости, удаление, событие аудита; `LibrarySave` — единственный путь сохранения. Три сервиса: `LibraryService` — маршруты сотрудника `/api/library` и порт `RecordLibrary` для старта; `LibraryPanelService` — маршруты панели `/api/admin/library`; `LibraryChatService` — права и правила пяти инструментов записей главного чата; сами инструменты регистрирует в реестре `agents` класс `RecordTools`. Чтения сотрудника и старта идут через одно условие видимости, чтения панели — через условие панели, которое не находит личных записей. Доступ к памяти агента проверяет `LibraryService.memoryTarget`. Поставляемый плагин и его состав никто из них не меняет — 403 `RECORD_READ_ONLY` (правило `isShipped`).
- **Сохранение из чата.** Инструмент записи исполняется в коммите шага (`mode: 'in_commit'`) и транзакции не получает: он зовёт `LibraryChatService`, а `LibrarySave` пишет запись и её аудит в точке сохранения (`db.savepoint`) внутри открытой транзакции коммита. Поэтому одобренная карточка сохраняет запись не больше одного раза и одним коммитом с результатом вызова ([design-agent-types.md](../../features/deep-agents/design-agent-types.md), KD-3).
- **Работа через беседу.** Модуль, который пишет в беседу сотрудника не по его сообщению (срабатывание расписания, поручение и комментарий трекера), импортирует `ChatModule` и отправляет через `ConversationsService.sendWithoutKey`; `ChatModule` такие модули не импортирует ([platform-send.md](../patterns/platform-send.md)). Отложенное сообщение отправляет проход самого `ChatModule` ([due-row-pass.md](../patterns/due-row-pass.md)). Строку обучения беседы `ChatModule` читает из `TrainingsRepository`, а правила обучения — приём сообщения и повтора, причину закрытия, вид обучения — берёт у `TrainingService` (он импортирует `TrainingApiModule`). Трекер он читает репозиториями, потому что `TrackerModule` импортирует `ChatModule`: текст задачи для снимка упоминания собирает чистая функция чата, на которой трекер строит стартовое сообщение беседы задачи ([composer-context/design-server.md](../../features/composer-context/design-server.md), KD-2).
- **Инструменты приложения.** Один файл инструментов — один `@Injectable`-класс, который регистрирует свои инструменты в реестре `agents` в своём `onModuleInit`, до того как реестр закроется: так устроены инструменты записей главного чата, инструменты сборки приложений и отчёт трекера. Инструменты тестового прогона — класс `TestRunTools` модуля `TrainingApiModule` (`training/test-run-tools.ts`), и пишут они через `TestRunService`.
- **Приложения** ([app-builder/design-api.md](../../features/app-builder/design-api.md), KD-1, KD-2, KD-4). Приложение — запись библиотеки вида `app` ([library-record.md](../patterns/library-record.md)), и всё его в `apps/api` держит модуль `AppsModule`. Он импортирует `AgentsModule` и `LibraryModule` и портов не даёт. В реестре `agents` модуль регистрирует инструменты сборки главного чата `create_app` и `edit_app` с отметкой `deferred` ([tool-declaration.md](../patterns/tool-declaration.md)). До коммита шага они пробуют вызовы программы, и правка с ошибкой самого приложения отклоняется (KD-9). Исполняются они в коммите шага без карточки: программу проверяет и версию с событием аудита пишет `LibrarySave`, как при сохранении из чата. Ещё модуль отдаёт маршруты открытого приложения `/api/apps/{appId}/...` под сеансом смотрящего, с отказом межсайтовому запросу. Каждый маршрут сначала находит приложение среди видимых смотрящему по условию видимости библиотеки и читает его активную версию один раз; невидимое, удалённое и не приложение отвечают как отсутствующая запись. Потом маршрут зовёт службу пакета `agents`: хранилище, функцию или мост MCP ([packages/agents.md](./agents.md), Приложения). Приложение поставляемого плагина отличается ([design-extensions.md](../../features/hybrid-workspace/design-extensions.md), Contract Definitions): согласия оно не спрашивает, хранилище и мост MCP отвечают на него как на отсутствующее, а маршрут функции запускает только читающие действия, выключенному плагину отвечая `PLUGIN_OFF`. Список действий и нажатия отдаёт `PluginActionsController`: `PluginActionsService` проверяет беседу (`ownedRoot`), берёт плагины у `LibraryService.shippedPlugins` и зовёт `ActionOperations`.
- **Компьютер сотрудника** ([design-local-runs.md](../../features/hybrid-workspace/design-local-runs.md), KD-4). `DesktopModule` держит канал команд к Desktop и реализует порт `LocalActions` пакета `agents` ([desktop-command.md](../patterns/desktop-command.md)). Каналы и ждущие команды лежат в памяти процесса, поэтому процесс API один.
- **Обучение.** Право обучать агента решает одно правило `canTrain`: автор с правом обучать своих или владелец права обучать любых у агента панели.
- **Беседа.** Своих таблиц у чата нет: беседа сотрудника — строка `conversations` агента `chat` без родителя (`parent_id` пуст), её id — id корневой задачи, и появляется она с первым сообщением. `apps/api` начинает беседу операцией `StartOperations.start` с id беседы, читает, переименовывает и удаляет — `ConversationOperations` (`root`, `renameRoot`, `titleRootIfEmpty`, `deleteRoot`), ответвляет и строит из файла выгрузки — `ConversationCopies` (`fork`, `importConversation`). Списки и простые поля корня `apps/api` берёт и пишет в `ConversationsRepository` напрямую: поля меняет один метод `updateRoot` с условием владельца и неудалённой беседы. `deleteRoot` в одной транзакции зовёт `TaskControl.deleteTree(rootId, ownerId)`, который останавливает дерево и ставит `deleted_at` каждой его задаче. Отметка удаления — у задачи: запросы бесед соединяют беседу с её задачей и отбрасывают удалённые. Строки не стираются. Место беседы в списке сотрудника (закрепление, раздел) и время архивации — колонки корня `conversations`; их читают только запросы списка, архива и поиска, а проверка владельца, отправка и чтения агентов архива не видят ([history-organisation/design-server.md](../../features/history-organisation/design-server.md), KD-1, KD-3). Как беседа из файла получает историю — [root-from-history.md](../patterns/root-from-history.md).
- **Блокнот** ([design-notepad.md](../../features/self-learning/design-notepad.md), [document-coediting/design-server.md](../../features/document-coediting/design-server.md)). Перечень документов беседы отдаёт `ThreadDocumentsController` под `GET /api/threads/:threadId/documents`: `ConversationDocumentsService` проверяет беседу так же, как остальные маршруты бесед (`ownedRoot`). Один документ, его версии и правку человека отдают маршруты `DocumentsController` под `/api/documents/:documentId`, а комментарии — `DocumentCommentsController` под `/api/documents/:documentId/comments` ([space/design-comments.md](../../features/space/design-comments.md)). `DocumentsService` берёт документ только из `ItemAccess`; правка в беседе обучения — 409 `DOCUMENT_READ_ONLY`. Пишут документы инструменты пакета `agents` и эти маршруты, и те и другие через одну службу пакета `agents`; `DocumentsService` зовёт её в своей транзакции и там же пишет сигнал `documents` (`signalConversation`).
- **Файлы беседы** ([conversation-files/design-server.md](../../features/conversation-files/design-server.md)). Загрузку принимает `POST /api/files` без беседы: файл принадлежит сотруднику, пока сообщение не назовёт его id. Список файлов беседы отдаёт `ThreadFilesController`: `ThreadFilesService` проверяет беседу (`ownedRoot`) и берёт файлы по ссылкам записей дерева беседы. Сведения и байты одного файла отдаёт `FilesController` под `/api/files/:fileId` через `ItemAccess`. Запись, вид и текст файла, а также его видимость агенту решает одна служба пакета `agents`, `ConversationFiles`; маршруты с байтами устроены по [binary-route.md](../patterns/binary-route.md).
- **Space** ([space/design-sharing.md](../../features/space/design-sharing.md)). Модуль `SpaceModule` держит `ItemAccess` — единственный путь маршрута к документу или файлу по номеру: владелец, держатель с уровнем или никто — и `SpaceService` с маршрутами `/api/space`: список своих и открытых элементов, держатели и удаление документа и файла. `ChatModule` берёт из него `ItemAccess`, а сам `SpaceModule` из чата ничего не импортирует. Держателей записей библиотеки, документов и файлов читает и меняет одна служба `Audiences` модуля `LibraryModule`, решает о них `decideAudience`.
- **Push-уведомления** ([attention-push/design-server.md](../../features/attention-push/design-server.md)). Открытые вкладки знает только `LiveHub`, в памяти процесса, поэтому процесс API один. Событие внимания владельца без потоков `LiveHub` отдаёт `PushService` модуля `PushModule` и не ждёт отправки. Модуль, которому нужно уведомить сотрудника не о беседе, шлёт через `signalConversation` свой подвид события `notice` и `PushModule` не импортирует ([Notice contract](../../features/attention-push/design-server.md#notice-contract)). `ChatModule` импортирует `PushModule`; выход и отключение в `identity` удаляют подписки через `PushSubscriptionsRepository`, без импорта `PushModule`. Запрос к сервису push делает только `PushSender` ([outbound-call.md](../patterns/outbound-call.md)).
- **Настройки.** Каждая группа настроек — ключ таблицы `settings`. Сервис группы (`LibrarySettingsService`, модели по умолчанию в `AccessAdminService`) или её контроллер (вход — `AdminSettingsController`, большие результаты — `AdminToolResultsController`, самообучение — `AdminSelfLearningSettingsController`) читает и пишет через `SettingsService`, а тот пишет `admin_change` в транзакции записи ([keyed-settings.md](../patterns/keyed-settings.md)).
