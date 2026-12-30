---
feature: hybrid-workspace
part: extensions
design: design-extensions.md
temporary: true
---

# Work Plan: Гибридное рабочее пространство — extensions, действия плагина

## Snapshot

**Overview.** План даёт поставляемому плагину действия, которые одинаково вызывают агент и кнопка вкладки (FR-04 – FR-06). Подход смешанный: общие данные и контракты идут первым слоем (фаза 1), дальше — срезы по тому, кто вызывает действие. Сначала агент: на нём строится единая проверка (2). Потом меняющая кнопка через очередь (3) и рядом с ней лента (4), затем маршруты и запуск сразу (5), страница плагина и вкладка (6). Фазы 1–6 закрывают статические проверки и свои unit-тесты. Живой браузер, а после него интеграционные тесты стоят в фазе 7.

«DD» — [design-extensions.md](../design-extensions.md), «UXRD» — [uxrd.md](../uxrd.md), раздел 3, критерии AC — в [PRD](../prd.md#functional-requirements), DC — в DD §Acceptance Criteria.

- **Группы фаз**: 1 → 2 → 3 ‖ 4 → 5 → 6 → 7. Фазы 4 и 6 — frontend, 1, 2, 3 и 5 — backend, 7 — проверка.
- **Начало**: части `desktop`, `workspace` и `sections` построены и лежат в `main`.
- **Design items no phase covers**:
  - «Проверка строк поставки» из DD §Testing и перевод названий по ключу `project_folder` — `local-runs`, вместе с первой строкой поставки. Здесь поставляемых плагинов с действиями нет, и проверять нечего. Занятое имя при поставке (DD §Risks and Mitigation) — там же.
  - Исполнение действий с `executor: local`, факты о компьютере, папке и программах, AC-06.2 и случай «не хватает программы» из AC-05.1, остальные причины MC-2 и подсказка MC-4 — `local-runs`. Здесь локальное действие отвечает `desktop_required`.
  - Источник `cli`, запуск из хода CLI (DD §Flow 4), столбец CLI в KD-4, часть AC-04.2 о личном CLI, беседа с агентом плагина (AC-04.8, MC-5) — `cli`.
  - Новые E2E-тесты — DD §Testing их не называет.

## Implementation Phases

### Phase 1: Данные, контракты и поставляемый плагин
**Purpose**: база и контракты знают действия, запись `action_call` и плагин без владельца. Сотрудник включает поставляемый плагин и видит его состав, изменить плагин не может никто. Следующие фазы схему и контракты не меняют. Backend.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/immutable-versions.md — действия в содержимом приложения, старые версии читаются без переписывания
- docs/code-system/patterns/builtin-record.md — поставляемый плагин
- docs/code-system/patterns/library-record.md — состав плагина без владельца

#### Work Items
- [x] 1. Приложение объявляет действия и может не иметь экрана. Уже сохранённые версии читаются, сохранение личного приложения с действиями или без программы отклоняется — covers DD KD-1, §Contract Definitions («Содержимое приложения», «PluginAction»)
- [x] 2. В контрактах есть всё, что пересекает границу: `action_call`, `action` у вызова и карточки, `PluginActions`, `ActionCallView`, тела и ошибки маршрутов, причины `plugin_off` и `desktop_required`, причина `retry` у `continued`. Где код разбирает каждый вид записи истории, `action_call` принят, и дерево проходит typecheck; поведение читателей завершают фазы 3 и 4 — covers DD §Contract Definitions
- [x] 3. Одна добавленная миграция меняет ограничения `agents`, `messages` и `code_calls`; новых таблиц и колонок нет — covers DD §Data Model, §Building-block Inventory («Плагин в базе»)
- [x] 4. Сотрудник видит поставляемый плагин и включает его для себя. Скиллы и агенты из состава появляются только у включившего, по обычным правилам — covers AC-04.7, DD KD-7, §Data Model («Состав плагина виден»)
- [x] 5. Правка, выпуск, откат, копия, доступ, восстановление и удаление плагина и его состава отклоняются для всех, в чате и в панели администратора тоже; обучить агента из состава нельзя — covers DD KD-7, §Invariants 6
- [x] 6. Ни одно чтение записи не отдаёт код функций приложения из поставляемого плагина — covers AC-06.1, DC-7, DD §Contract Definitions («Код функций»)
- [x] 7. Список записей сотрудника несёт ключ, имя плагина и действия приложений включённых поставляемых плагинов, без кода функций и без ещё одного чтения базы — covers DD KD-2, §Как действия становятся инструментами
- [x] 8. Вспомогательный модуль тестов ставит в базу и убирает из неё тестовый плагин, описанный в DD; в миграции и поставку он не входит — covers DD §Testing («Чем проверяют до «Папки проекта»»)
- [x] 9. Тесты и тестовые данные, которые ломает новая форма содержимого, записи истории и ограничений, найдены поиском по всем папкам тестов и исправлены — covers DD §Testing

#### Proof Obligations
- Видимость состава, запрет правки и скрытый код доказывают интеграционные тесты фазы 7. Своего теста у фазы нет.

#### Investigation Notes
- Поставляемую запись узнают по отсутствию владельца вместе с тем, что она плагин или состоит в нём (`isShipped`), а не по ключу: правило держится и для плагина, снятого с поставки.
- `action_call` остаётся в `HIDDEN_KINDS` страниц истории, `foldCalls` его не сворачивает, а `entriesOf` в `deliver.ts` бросает ошибку на такое сообщение из очереди: это завершает фаза 3. Лента клиента вид принимает, но ничего не рисует до фазы 4.
- `POST /api/apps/:appId/code/:functionName` пока берёт прежнее тело и не знает правил действий; `AppFunctionCallBodySchema` с `threadId` подключает фаза 5.
- Своих текстов у причин `plugin_off` и `desktop_required` в `packages/ui` нет: до их добавления показывается общий текст отказа.
- Миграция `0005_plugin_actions` и `insertTestPlugin` / `removeTestPlugin` (`@overture-os/db/testing`) на базе не запускались. Ключ `project_folder` уникален: в одной базе живёт один тестовый плагин, параллельные наборы его не поделят.

Files changed: `packages/contracts/src/agents/{agents,library,typed-fields}.ts`, `packages/contracts/src/conversations/{apps,chat,plugin-actions,tracker}.ts`, `packages/contracts/src/index.ts`, `packages/db/src/schema/agents.ts`, `packages/db/src/migrations/0005_plugin_actions.sql`, `packages/db/src/migrations/meta/{0005_snapshot,_journal}.json`, `packages/db/src/repositories/agents.repository.ts`, `packages/db/src/{testing,testing-plugin}.ts`, `packages/agents/src/model/provider-messages.ts`, `packages/agents/src/session/{history-entries,import-file}.ts`, `packages/agents/src/start/record-library.ts`, `packages/agents/src/tools/agents/read-agent-history.ts`, `apps/api/src/apps/{app-build-rules,app-build-rules.spec,app-trial,app-trial.spec,apps.service.spec,build-tools}.ts`, `apps/api/src/chat/threads/conversation-view.ts`, `apps/api/src/common/api-error.ts`, `apps/api/src/library/{library-panel.service,library.service,library.types}.ts`, `apps/api/src/library/records/{library-records,library-save,plugin-rules,record-listing,record-view,stored-records}.ts`, `apps/api/src/library/tools/library-chat.service.ts`, `apps/api/test/agent-platform-chat.int.e2e-spec.ts`, `packages/client/src/to-feed.ts`, `packages/ui/src/features/apps/app-view.test.tsx`

### Phase 2: Действие вызывает агент
**Purpose**: агент находит действие включённого плагина, вызывает его под общей проверкой и получает результат, отказ или решение сотрудника. Backend.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/tool-declaration.md — инструменты из записей шага
- docs/code-system/patterns/pure-decision.md — новое правило доступности действия (DD KD-3)
- docs/code-system/patterns/logging.md — аудит и запись отказа

#### Work Items
- [x] 1. Одна проверка отвечает «исполнить», «спросить» или «отказать с причиной» по доступности, аргументам, согласию и источнику вызова. Причину доступности из неё же берут список действий и экран. Правила источника — столбец агента в таблице KD-4 — covers AC-04.2, AC-05.1, AC-05.3, DD KD-3, KD-4, §Contract Definitions («Проверка действия», «Причины отказа»)
- [x] 2. Действия включённых плагинов входят в набор вызовов шага, а модели предлагаются только доступные. Их получают главный чат, субагенты и глубокие агенты; обучение с пробными запусками и ночной разбор памяти — нет — covers AC-05.2, DD KD-2, §Как действия становятся инструментами
- [x] 3. Каждый агент, которому положены действия, держит `load_tools` и без включённых плагинов: переключение плагина не меняет список инструментов в запросе — covers DD KD-2
- [x] 4. Меняющее действие ждёт карточку согласия или идёт по разрешению беседы на эту пару. Разрешение дают и отзывают там же, где разрешения MCP; название берётся из записи и у выключенного плагина, а пара снятого с поставки ничего не разрешает и не показывается — covers AC-04.2, AC-04.4, DD §Contract Definitions («История, карточки и разрешения»), §Invariants 2
- [x] 5. Перед запуском приложение прочитано ещё раз от имени сотрудника. Плагин, выключенный под открытой карточкой, даёт отказ, и ход агента продолжается; отправленный вызов доходит до конца. Вызов по старому описанию закрывается причиной `plugin_off` — covers AC-05.2, AC-05.3, DC-5, DC-6, DD KD-8, §Flow 3
- [x] 6. Серверная функция получает аргументы и контекст последнего сообщения сотрудника, обращается к MCP с его правами, полное значение сохранено. Функция читающего действия записать данные не может — covers AC-06.1, DC-4, DD §Contract Definitions («PluginAction»), §Data Model («Где лежит значение»)
- [x] 7. Вызов и карточка хранят ключ и имя плагина и название действия — covers AC-04.4, AC-04.5, DD KD-5
- [x] 8. Запуск оставляет одну запись аудита, отказ до запуска — одну запись отказа с плагином и действием; известные секреты вырезаны из текста результата — covers AC-04.3, DD §Security Considerations

#### Proof Obligations
- AC-04.2, AC-05.2, AC-05.3, DC-5 — `unit`, одна таблица проверки действия, строки агента: читающее, меняющее без разрешения и с ним, полный доступ расписания, неверные аргументы, закрытый проект, локальное, плагин выключен до вызова и под открытой карточкой — turns red when меняющее действие начинается без решения или действие запускается после выключения плагина

#### Investigation Notes
- Пару разрешения и аудита (`plugin:<key>` и действие) выводит из имени инструмента `pluginActionPair`: в истории у вызова действия `server` пуст.
- `checkAction` получает правила вызова модели полем `model` (повтор и режим плана): для кнопки фаза 3 делает его необязательным.
- `load_tools` теперь стоит последним в списке каждого агента, которому положены действия. Операция процедуры «только чтение» действий не получает, как и обучение.
- Действие, выключенное между началом шага и запуском, закрывается отказом `plugin_off` уже после отметки об отправке: запись отказа пишет сам запуск (`PluginActionTools`), а не шаг.
- Общий разбор вызова в `tool-step.ts` разнесён на функции для действий и прочих инструментов; интеграционные тесты этого пути и правка `custom-agents-runtime.int.e2e-spec.ts` не запускались.

Files changed: `packages/contracts/src/agents/agents.ts`, `packages/agents/src/{access-gate,agents.module}.ts`, `packages/agents/src/agent/{base-agent,tool-declaration.spec}.ts`, `packages/agents/src/agent/step/{tool-step,turn-tools}.ts`, `packages/agents/src/apps/{action-check,action-check.spec,app-functions,app-functions.spec,plugin-action-tools}.ts`, `packages/agents/src/deep/procedures/procedure.ts`, `packages/agents/src/operations/{control-operations,operation-support,view-operations}.ts`, `packages/agents/src/tools/{call-check,plugin-action,tool-registry,tool-runner}.ts`, `packages/agents/src/tools/results/value-result.ts`, `packages/agents/src/tools/run-code/{run-code,typed-fields}.ts`, `packages/agents/src/training/trainer.ts`, `packages/agents/test/custom-agents-runtime.int.e2e-spec.ts`, `apps/api/src/library/library.service.ts`, `apps/api/src/chat/threads/conversations.service.ts`

### Phase 3: Меняющая кнопка через очередь беседы
**Purpose**: нажатие становится записью истории, исполняется шагом инструментов под той же проверкой и не будит модель. Каждый серверный читатель истории понимает новую запись. Backend.
**Parallel with**: Phase 4
**Change Category**: state-change, boundary-change

#### Patterns
- docs/code-system/patterns/step-handler.md — новая запись `action_call` и сообщение очереди (DD KD-3, [ADR-0031](../../../adr/ADR-0031-employee-action-in-history.md))
- docs/code-system/patterns/pure-decision.md — правило покоя

#### Work Items
- [x] 1. Шаг записывает нажатие из очереди вызовом и исполняет его тем же путём, что вызов модели. Карточка согласия и ожидание переживают перезапуск сервера, а запуск, оборванный перезапуском, закрывается неизвестным исходом и не повторяется — covers AC-04.2, AC-04.4, DD §Flow 1, §Data Model (`messages`)
- [x] 2. Проверка действия знает источник «кнопка» со столбцом правил из KD-4: счёт одинаковых вызовов и согласование шагов на нажатие не действуют, а карточка в ходе расписания ждёт сотрудника — covers AC-04.2, DC-2, DD KD-4
- [x] 3. Когда нажатие закрыто, правило покоя решает, нужна ли модель. Беседа в покое не вызывает её и не шлёт «агент ответил». «Повторить», сообщение, отчёт и `notice` рядом с нажатием ответ получают. Нажатие после ошибки агента продолжает беседу, и «Повторить» больше не предлагается — covers DC-1, DD §Как решает правило покоя, §Risks and Mitigation
- [x] 4. Правила хода, которые ищут последнее сказанное или считают вызовы хода, нажатия пропускают — covers DC-2, DD §Как решает правило покоя
- [x] 5. Модель узнаёт о закрытом нажатии из заметки платформы, обёрнутой как данные, на месте из DD. Результат нажатия не уходит провайдеру результатом инструмента, незакрытый вызов в запрос не попадает, начало запроса не меняется — covers DC-1, DC-8, DD §Порядок записей и что видит модель, §Invariants 5, §Security Considerations
- [x] 6. Остановка и ошибка беседы записывают каждое нажатие из очереди прерванным и снимают его: следующее сообщение его не запускает — covers DC-9, DD §Flow 1 («Остановка»), §Invariants 4
- [x] 7. Форк, выгрузка и загрузка истории, поиск по беседам, чтение истории агентом, сжатие и обучение читают `action_call` вместе с результатом — covers AC-04.5, DD §Snapshot («Biggest risk»)
- [x] 8. Существующие тесты правил хода, запроса к провайдеру и истории, которые ломает новая запись, найдены поиском и исправлены — covers DD §Testing

#### Proof Obligations
- DC-1 — `unit`, таблица историй правила покоя: одно нажатие; нажатие рядом с сообщением, `notice`, отчётом субагента и «Повторить»; сводка сжатия и служебные записи — turns red when кнопка будит модель или ждущий ответа остаётся без него
- DC-8, DD §Invariants 5 — `unit`, запрос к провайдеру: нажатие между ходами и посреди открытых вызовов модели — turns red when результат нажатия уходит как результат инструмента или встаёт между вызовом модели и его результатом
- DC-2 — `unit`, строки кнопки в таблице фазы 2: третий одинаковый вызов, режим согласования шагов, ход расписания — turns red when нажатие отклонено правилом для модели или сотрудника не спросили

#### Investigation Notes
- Фаза 5 кладёт в очередь сообщение `action_call` с `{call, resume?}` и `revive: true`. В `call` лежат `callId`, полное имя `plugin__<ключ>__<действие>`, `server: null`, `args` и обязательный `action`: без него шаг сообщение не разберёт.
- Функция узнаёт о кнопке по признаку `pressed` во входе инструмента и тогда получает контекст самой беседы. Читающей кнопке фазы 5 нужен тот же признак, иначе в контекст уйдёт последнее сообщение.
- «Повторить» теперь всегда пишет `continued` с причиной `retry`, и после ошибки самого runtime тоже: раньше там события не было.
- Нажатие до прерывания закрывается прерванным, нажатие после него в той же очереди выполняется. При остановке и ошибке очередь снимает хук конца задачи (`writeDelivered`), до него runtime ещё не решил, будить ли беседу снова.
- Форк, который кончается сообщением без ответа, после первого нажатия получит ответ модели: по правилу покоя ответа там ждут. Интеграционные тесты не запускались, путь через базу проверяет фаза 7.

Files changed: `packages/agents/src/agents-registration.ts`, `packages/agents/src/agent/base-agent.ts`, `packages/agents/src/agent/step/{deliver,deliver.spec,prelude,press-step,tool-step}.ts`, `packages/agents/src/agent/rules/{compaction-rules,refused-turn,tail-boundary,tail-boundary.spec,turn-rules,turn-rules.spec}.ts`, `packages/agents/src/apps/{action-check,action-check.spec,plugin-action-tools}.ts`, `packages/agents/src/model/{provider-messages,provider-messages.spec}.ts`, `packages/agents/src/operations/{agent-sessions,view-operations}.ts`, `packages/agents/src/session/{call-records,call-records.spec,call-state,call-state.spec,history,history-entries}.ts`, `packages/agents/src/tools/{tool,tool-runner}.ts`, `packages/agents/src/training/past-run.ts`, `packages/agents/test/support/agentsHarness.ts`, `packages/db/src/repositories/runtime-inbox.repository.ts`

### Phase 4: Строка действия, карточка и разрешения в ленте
**Purpose**: действие плагина выглядит в беседе одинаково, кто бы его ни вызвал, и читается после выключения плагина. Frontend.
**Parallel with**: Phase 3

#### Patterns
- docs/code-system/patterns/interface-text.md — тексты и перевод названия по ключу

#### Work Items
- [x] 1. Лента собирает `action_call` с результатом и вызов модели в одну и ту же строку: название действия, имя плагина, исход, время — covers AC-04.4, UXRD PA-5
- [x] 2. Состояния строки — по таблице UXRD и [спецификации вызова](../../../design-system/components/tool-call.md), вариант «Действие плагина»; причина отказа видна в свёрнутом виде, в деталях стоят аргументы, решение сотрудника и результат — covers AC-04.4, AC-05.3, UXRD §3 («Строка действия в ленте»)
- [x] 3. Название показано на языке интерфейса по ключу, а без перевода — записанное в вызове; строка выключенного и удалённого плагина прежняя, детали открываются — covers AC-04.5, DD KD-5
- [x] 4. Карточка согласия называет действие и плагин и держит те же три решения, что у инструмента MCP — covers AC-04.4, [спецификация карточки](../../../design-system/components/decision-card.md), вариант «Действие плагина»
- [x] 5. Разрешение на действие стоит в списке разрешений беседы под именами плагина и действия и отзывается оттуда — covers DD §Contract Definitions («История, карточки и разрешения»)
- [x] 6. Причины `plugin_off`, `desktop_required` и `no_access` имеют один набор текстов на двух языках, фаза 6 берёт его же — covers UXRD MC-2, MC-3
- [x] 7. Существующие тесты ленты и карточек, которые ломает новая форма, найдены поиском и исправлены — covers DD §Testing

#### Investigation Notes
- Нажатие, пока агент работает, — шаг его хода. Нажатие в покое — отдельное сообщение ленты: внутри прошлого хода оно спрятало бы его окончательный ответ среди шагов.
- Перевод действия `local-runs` кладёт в `tools.json` под полным именем `plugin__<ключ>__<действие>`: оттуда берут название строка, карточка, разрешения и объявления. Имя плагина лежит в `common.builtinNames`. Имя «Папка проекта» добавлено уже здесь: в паре разрешения имени плагина нет, и список показал бы ключ.
- Тексты причин для фазы 6 даёт `actionReasonText` (`packages/ui/src/tool-reason.tsx`), имена — `packages/ui/src/plugin-action.ts`.
- В шапке карточки, которую поставила кнопка, стоит «Чат хочет выполнить»: в карточке нет источника вызова, а документы другого текста не дают.
- В браузере строка и карточка не проверены: это фаза 7.

Files changed: `packages/client/src/{to-feed,to-feed.test,tool-progress,waiting-title}.ts`, `packages/ui/src/{announcer-store,plugin-action,tool-labels,tool-outcome,use-waiting-title}.ts`, `packages/ui/src/{announcer,conversation-overview.test,granted-tools,plugin-action.test,tool-progress-row,tool-reason}.tsx`, `packages/ui/src/features/chat/cards/decision/decision-card.tsx`, `packages/ui/src/translations/{en,ru}/{chat,common,errors}.json`

### Phase 5: Маршруты и запуск сразу
**Purpose**: клиент получает список действий, нажимает кнопку, узнаёт исход и читает данные экрана. Читающее действие не ждёт агента. Backend.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/web-api-client.md — список действий, запуск читающей кнопки, нажатие и его исход (DD KD-3, KD-6)

#### Work Items
- [x] 1. Список действий отдаёт все поставляемые плагины с доступностью каждого действия и причиной, в беседе и без неё — covers AC-05.1, DD §Contract Definitions («Маршруты», «PluginActions»)
- [x] 2. Нажатие меняющего действия вместе с `callId` встаёт в очередь одной транзакцией, повтор запроса получает состояние того же нажатия — covers AC-04.2, DC-3, DD §Flow 1, §Data Model («Где лежит значение»)
- [x] 3. Нажатие читающего действия исполняется сразу, пока модель пишет или открыта карточка, и беседу не будит. `callId`, вызов и результат записаны вместе под блокировкой беседы. Повтор присоединяется к идущему запуску; уход клиента запуск не обрывает — covers AC-04.2, DC-3, DC-8, DD §Flow 2, §Порядок записей и что видит модель
- [x] 4. Исход нажатия читается по `callId`: очередь, открытый вызов, отказ, остановка, полное значение — covers AC-04.2, DD §Contract Definitions («ActionCallView»)
- [x] 5. Экран читает данные только читающими действиями включённого плагина, без согласия на приложение, без права записи и без строки в ленте; личные приложения работают как раньше — covers AC-04.3, DC-4, DD KD-6, §Contract Definitions («Маршруты»)
- [x] 6. Функция, запущенная из вкладки, получает контекст беседы, который ставит сервер; в новом чате контекста нет — covers AC-04.1, DD §Contract Definitions («PluginAction»)
- [x] 7. Каждый маршрут находит только беседы сотрудника из сессии и отвечает кодами из DD; запуск и отказ оставляют по одной записи аудита — covers AC-04.3, AC-05.2, DD §Security Considerations

#### Proof Obligations
- Повтор, чужую беседу и запрет записи доказывают интеграционные тесты фазы 7. Правила проверки уже доказаны в фазах 2 и 3, здесь они не повторяются.

#### Investigation Notes
- Нажатия и чтение экрана ведёт `ActionOperations` в `packages/agents`. Код нажатия — 200 у закрытого вызова и 202 у стоящего в очереди или открытого, повтор тоже: клиент смотрит на `result`, а не на код.
- Повтор ищется раньше проверки плагина, поэтому после выключения он получает прежний исход, а не 409. `callId`, занятый тем же сотрудником в другой беседе, отвечает 404 `ACTION_NOT_FOUND`.
- `no_access` маршруты не отдают: беседа с закрытым проектом для них 404 `THREAD_NOT_FOUND`. Причина остаётся у вызова, который уже стоит в очереди.
- Маршруты `collections` и `tools` у приложения поставляемого плагина отвечают 404 `RECORD_NOT_FOUND`: иначе экран писал бы в хранилище мимо действий. `value` приходит и у исхода `empty`.
- Строку беседы читающее нажатие держит пустым `updateGuarded` из `RuntimeTasksRepository`: `Tasks.hold` пакет `runtime` наружу не отдаёт. Маршруты запросами не проверены, на базе их проходит фаза 7.

Files changed: `packages/contracts/src/conversations/plugin-actions.ts`, `packages/ui/src/plugin-action.ts`, `packages/agents/src/{agents.module,index}.ts`, `packages/agents/src/agent/step/{deliver,tool-step}.ts`, `packages/agents/src/apps/{action-check,plugin-action-tools}.ts`, `packages/agents/src/operations/{action-operations,agent-sessions,view-operations}.ts`, `packages/agents/src/session/history-entries.ts`, `packages/agents/src/tools/plugin-action.ts`, `apps/api/src/apps/{apps.controller,apps.module,apps.service,apps.service.spec,plugin-actions.controller,plugin-actions.service}.ts`, `apps/api/src/library/{library.service,library.types}.ts`

### Phase 6: Страница плагина и вкладка с кнопками
**Purpose**: сотрудник включает поставляемый плагин, видит его действия с причинами недоступности и работает с кнопками вкладки в обоих клиентах. Frontend.

#### Patterns
- docs/code-system/patterns/app-platform.md — вкладка плагина
- docs/code-system/patterns/web-api-client.md — список действий, нажатие и исход
- docs/code-system/patterns/read-on-open.md — чтение с беседой и после возврата связи

#### Work Items
- [x] 1. Карточка и страница поставляемого плагина — с меткой «встроенная», переключателем и пояснением, без выпуска, версий и «Поделиться», у администратора тоже — covers UXRD PA-1, MC-1, DD KD-7
- [x] 2. На странице стоят действия плагина, пометка «меняет» и видимая причина под недоступным, остальные действия остаются доступными — covers AC-05.1, UXRD PA-2, MC-1, MC-2
- [x] 3. Вкладка плагина открывается из «+» панели, если у плагина есть экран, и не спрашивает согласия на приложение — covers AC-04.1, UXRD PA-3, DD KD-1
- [x] 4. Страница, строка «+» и кнопки берут всё из одного списка; он перечитан вместе с беседой, после переключения плагина и после возврата связи — covers AC-05.2, DD §Что делает клиент
- [x] 5. `Mutation` программы плагина запускает действие, `Query` читает данные экрана; у личных приложений оба работают как раньше — covers AC-04.2, AC-04.3, DD §Flow 2
- [x] 6. Кнопка показывает «Ждёт очереди», ход, исход, причину отказа и «Остановлено» у себя. Нажатие перечитывается на событие беседы и после возврата связи, а повтор потерянного запроса идёт с тем же `callId` — covers AC-04.2, DC-3, DC-9, UXRD §3 («Кнопки вкладки плагина», «Кнопка, пока агент занят»), MC-3
- [x] 7. Недоступная кнопка стоит на месте с причиной под ней; в новом чате причина — «Сначала начните беседу» — covers AC-05.1, UXRD §3 («Недоступное действие»), MC-2
- [x] 8. Выключение закрывает вкладку и убирает действия сразу, а окно, которое о нём не знает, показывает под кнопкой, что плагин выключен — covers AC-05.2, UXRD §3 («Выключение»), MC-3
- [x] 9. Клавиатура, описание недоступной кнопки и однократные объявления — covers UXRD §3 (абзац после MC-5), [контролы приложения](../../../design-system/components/app-control.md)
- [x] 10. Существующие тесты Библиотеки, приложений и панели, которые ломает изменение, найдены поиском и исправлены — covers DD §Testing

#### Investigation Notes
- Библиотека экрана вызывает `Query` и `Mutation` одинаково. Нажатие узнают по тому, что кнопка забирает начатый ею вызов (`claim` в `call-log.ts`) до конца той же задачи; всё, что никто не забрал, — чтение экрана.
- Потерянный запрос повторяется через 3 секунды и при возврате связи: до первого ответа сервера это тот же POST с тем же `callId`, после него — чтение состояния.
- Своей страницы у приложения поставляемого плагина нет: `/apps/<id>` отвечает «не найдено», стрелка вкладки ведёт на страницу плагина в Библиотеке.
- Шапка карточки согласия узнаёт нажатие по записи `action_call` с тем же `callId` и пишет «Вы запускаете действие:». Этого текста и объявления «Выполнено» нет в UXRD и `decision-card.md`: их вносит ux-designer.
- Метка записи внутри плагина («плагин Project folder») остаётся по-английски: в `RecordSummary.plugin` нет ключа плагина.

Files changed: `packages/client/src/{apps-api,index,plugin-actions-api,plugin-actions-api.test}.ts`, `packages/ui/src/{builtin-name,waiting-title}.ts`, `packages/ui/src/{conversation-overview,tool-reason,waiting-stack,workspace-tabs}.tsx`, `packages/ui/src/features/apps/{app-block,app-controls,app-fix,app-page,app-preview,app-read,app-tab,app-view,app-view.test,record-list}.tsx`, `packages/ui/src/features/apps/{app-call-client,app-screen-context,call-log,call-outcome,failure-reason,plugin-calls}.ts`, `packages/ui/src/features/chat/cards/waiting-stack.tsx`, `packages/ui/src/features/library/{definition-view,plugin-action-list,plugin-page,record-card,record-label}.tsx`, `packages/ui/src/features/schedules/chat-scheduling.test.tsx`, `packages/ui/src/features/shell/chat-shell.tsx`, `packages/ui/src/features/shell/workspace/{overview-tab,panel-tabs}.tsx`, `packages/ui/src/lib/shell/use-plugin-actions.ts`, `packages/ui/src/testing/shell-handlers.ts`, `packages/ui/src/translations/{en,ru}/{agents,apps,library}.json`, `apps/web/src/features/admin/library/library-section.tsx`

### Phase 7: Проверка в браузере и интеграционные тесты
**Purpose**: часть работает на тестовом плагине в Web и Desktop, дорогие дефекты закрыты тестами, документы описывают построенное.

#### Work Items
- [x] 1. Сценарии из Operational Verification пройдены на тестовом плагине, найденные дефекты исправлены в этой же фазе — covers DD §Testing («Проверка в браузере»), AC-04.1 – AC-04.5, AC-04.7, AC-05.1 – AC-05.3, AC-06.1
- [ ] 2. После браузера написаны пять интеграционных тестов из Proof Obligations; локально они не запускаются — covers DD §Testing
- [x] 3. Кода без потребителя после части не осталось — covers DD §Building-block Inventory
- [ ] 4. **technical-designer** и **ux-designer** сверяют DD, паттерны code system и спецификации компонентов с построенным и правят их, только где постройка отошла от текста — covers DD §Building-block Inventory, UXRD §3

#### Proof Obligations
- Тест 1, `packages/db`. AC-04.7, AC-05.2 — `integration` — turns red when состав поставляемого плагина виден тому, кто его не включил
- Тест 2, API. AC-04.2, DC-3 — `integration`, строки: меняющее и читающее нажатие, чужая беседа — turns red when повтор запроса запускает действие второй раз, оставляет вторую строку или чужая беседа отвечает не 404
- Тест 3, API. DC-9 — `integration` — turns red when остановленное нажатие выполняется после следующего сообщения
- Тест 4, API. DC-7, DD §Invariants 6 — `integration` — turns red when администратор меняет или удаляет поставляемый плагин либо чтение записи отдаёт код функции
- Тест 5, API. AC-04.3, DC-4 — `integration` — turns red when функция читающего действия записывает данные

#### Operational Verification
- **Включение**: у второго сотрудника плагин выключен, пока он не включил его сам; действия, причина у локального и скилл видны на странице и в агенте.
- **Агент**: в новом ходе сам загружает и вызывает читающее и меняющее действия; подтверждение, «Разрешить в этой беседе», отзыв и отклонение дают нужные строки.
- **Кнопки**: меняющая в покое не вызывает модель, а следующее сообщение получает ответ, который о действии знает. Во время ответа читающая выполняется сразу, меняющая ждёт очереди. Повторное открытие вкладки читает данные без строки в ленте.
- **Остановка и перезапуск**: остановленное нажатие не выполняется и после нового сообщения; карточка кнопки переживает перезапуск сервера и после ответа выполняет действие один раз.
- **Выключение**: в соседнем окне, под открытой карточкой и во время долгого действия (DC-6); строки ленты после выключения читаются.
- **Доступ**: после закрытия проекта беседы действие отказано с причиной; агент и администратор кода функций не видят.
- **Клиенты**: вкладка с теми же кнопками открыта рядом в Web и Desktop, экраны части проверены при 1280, 900 и 360 px в обеих темах и на двух языках, без горизонтальной прокрутки страницы, с клавиатуры.
- **Прежнее поведение**: личное приложение с формой и чтением, плагин сотрудника и подтверждение инструмента MCP работают как раньше.
- **Аудит**: у каждого запуска, чтения экрана и отказа ровно одна запись.

#### Investigation Notes
- Пока API недоступен, прокси Next отвечает 500 простым текстом, а сам API при любой ошибке — JSON с `message`. По `message` клиент и решает: ответ без него запрашивает снова, ошибку сервера показывает и не повторяет.
- Хранилище приложения общее для всех, кто его видит. У поставляемого плагина это все сотрудники: заметки тестового плагина одного сотрудника видит другой. Если плагину нужны личные данные, это надо решить до него.
- Открытая вкладка перечитывает данные после своей кнопки; изменения агента и другого окна появляются после повторного открытия.
- Проверочная база оставлена. Приложение тестового плагина в ней расширено медленными и падающими действиями, модель по умолчанию — Haiku.

Files changed: `packages/client/src/{api-request,plugin-actions-api,plugin-actions-api.test}.ts`, `packages/agents/src/apps/plugin-action-tools.ts`, `packages/ui/src/features/apps/app-controls.tsx`

## Notes

### Ход работ

- Фазу делает один исполнитель. После фазы — один прогон статических проверок с затронутыми unit-тестами и один локальный коммит. Тяжёлая команда всегда одна, в группе 3 ‖ 4 тоже: проверка идёт, когда готовы обе фазы, коммитов два.
- E2E, интеграционные и verify-наборы локально не запускаются, их гоняет CI. Их конфигурация мигрирует базу из `DATABASE_URL`, как только загрузится.
- 3 ‖ 4: фаза 3 держит `packages/agents`, `packages/db` и `apps/api`, фаза 4 — `packages/client`, `packages/ui` и тесты `apps/web`. Контракты обе берут из фазы 1 и не меняют.

### База для проверки

Тестовый плагин ставится в отдельную базу, не в базу разработки. Он занимает ключ `project_folder`, и миграция `local-runs` с настоящим плагином на такой базе остановится. После фазы 7 база удаляется.

### Ловушки

- Пропущенный читатель истории не всегда виден компилятору: часть чтений выбирает виды записей условием в запросе к базе. В фазе 3 они ищутся по соседнему виду `procedure_operation`.
- Прямой вызов функции личного приложения и его согласие по версии остаются прежними: правила поставляемого плагина включаются по приложению, а не по маршруту.
