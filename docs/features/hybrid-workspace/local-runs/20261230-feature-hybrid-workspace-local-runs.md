---
feature: hybrid-workspace
part: local-runs
design: design-local-runs.md
temporary: true
---

# Work Plan: Гибридное рабочее пространство — local-runs, «Папка проекта»

## Snapshot

**Overview.** План даёт агенту и кнопкам плагина «Папка проекта» работать с файлами и программами на компьютере сотрудника (FR-09, FR-10, FR-12). Подход смешанный: сначала общие контракты, данные и строка плагина (фаза 1), затем две группы независимых слоёв. В первой группе сервер узнаёт адрес сообщения и вызова (2), Desktop учится действиям над папкой (3), лента и карточка — новым состояниям (4). Во второй появляются канал между сервером и Desktop (5), правила согласия и одна запись аудита (6), вкладка плагина (7). Фаза 8 соединяет всё в работающий вызов. Фазы 1–8 закрывают статические проверки и свои unit-тесты. Настоящее окно Desktop и Web, затем интеграционные тесты и документы стоят в фазе 9.

«DD» — [design-local-runs.md](../design-local-runs.md), «UXRD» — [uxrd.md](../uxrd.md), разделы 3 и 5, критерии AC — в [PRD](../prd.md#functional-requirements), DC — в DD §Acceptance Criteria.

- **Группы фаз**: 1 → 2 ‖ 3 ‖ 4 → 5 ‖ 6 ‖ 7 → 8 → 9. Фазы 4 и 7 — frontend, 1, 2, 5, 6 и 8 — backend, 3 — главный процесс Desktop без React, 9 — проверка.
- **Начало**: часть `extensions` построена. Её проверка в браузере идёт в этом же дереве: фаза 1 начинается, когда исправления этой проверки закоммичены.
- **Open questions**:
  - Отметка MC-9 «История может быть неполной» стоит в разделе 5 UXRD, а требование о ней (AC-07.1) принадлежит части `capture`. Какие вызовы её вызывают и когда она уходит, не сказано нигде. Решает владелец, текст правит **ux-designer**. Пока ответа нет, отметку этот план не строит, остальное от неё не зависит.
- **Design items no phase covers**:
  - AC-09.3, AC-12.4, случай личного CLI в AC-12.2, абзац UXRD §5 «Личный CLI вызывает действие плагина», папка беседы вне проекта и свой вид команды CLI (DD KD-4, §Contract Definitions) — часть `cli`.
  - MC-9 — до ответа на вопрос выше.
  - Новые E2E-тесты — DD §Testing их не называет.

## Implementation Phases

### Phase 1: Контракты, данные и поставка плагина
**Purpose**: всё, что пересекает границы между сервером, Desktop и интерфейсом, названо один раз, база знает новые данные, а Desktop входит со своим номером установки. Следующие фазы берут контракты готовыми. Backend.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/auth-boundary.md — номер установки в сессии
- docs/code-system/patterns/builtin-record.md — строка плагина custom-миграцией
- docs/code-system/patterns/port-module-split.md — порт канала, который объявляет пакет агентов

#### Work Items
- [x] 1. В контрактах есть причины отказа, программа в `refusalDetail`, `timed_out`, команда в паре разрешения, `grantBy`, `otherDesktop`, `projectId` у списка действий и чтения экрана, `PROJECT_NOT_FOUND` — covers DD §Contract Definitions
- [x] 2. В контрактах есть протокол канала: события, оба вида команд с ответами, исходы, а также аргументы и значения шести действий. Один источник для сервера, Desktop и интерфейса — covers DD §Contract Definitions («Канал», «Доступность и чтение экрана»), §Действия плагина
- [x] 3. Пакет агентов объявляет порт с операциями «что доступно» и «выполнить» и вид записи аудита `plugin_action_call`, который пишется в транзакции вызывающего — covers DD §Contract Definitions («Порт для агентов»), §Data Model («Аудит действия плагина»)
- [x] 4. Миграция добавляет номер установки сессии с ограничением по источнику, удаляет сессии Desktop без номера и принимает новые причины у `code_calls` — covers DD §Data Model
- [x] 5. Desktop создаёт номер один раз, хранит его вне личных профилей и передаёт при обмене кода. Сервер кладёт его в сессию и знает у каждого запроса; клиенту он не отдаётся — covers DD KD-1, §Contract Definitions («Вход Desktop»), §Invariants 4
- [x] 6. Custom-миграция поставляет плагин `project_folder` с приложением, шестью локальными действиями, нужными им программами, версиями и выпуском. Экрана у приложения пока нет, его добавляет фаза 7 — covers DD §Data Model («Библиотека»), §Действия плагина, [design-extensions.md](../design-extensions.md) KD-7
- [x] 7. Тестовый плагин в тестовой базе заменяет строки настоящего, а после теста настоящие возвращаются — covers DD §Data Model
- [x] 8. Существующие тесты и тестовые данные, которые ломают обязательный номер при обмене, новая встроенная строка и новые формы, найдены поиском по всем папкам тестов и исправлены — covers DD §Testing

#### Proof Obligations
- Своего теста у фазы нет: строки поставки, номер в ответах и выгрузке проверяет фаза 9.

#### Investigation Notes
- Срок действия лежит в его объявлении: `timeoutSeconds` у локального действия, 600 у `run_program`, 30 у остальных. DD это поле не называет, а сервер не должен узнавать плагин по имени. `desktop-commands.ts` получает уже миллисекунды.
- Ошибка `run_program` (ненулевой код, вышедший срок) несёт в `tool_error.text` то же значение `{exitCode, output}` строкой JSON: лента разбирает оба исхода одной схемой из `project-folder.ts`.
- Команда приходит с любым `kind`: Desktop сначала читает событие, затем тело по `DesktopCommandSchema`; не разобралось — `refused`, `desktop_outdated`. Ответ на `availability` — `success`, в `value` лежит `DesktopAvailabilitySchema`. Web получает 403 `DESKTOP_SESSION_REQUIRED`.
- `detail` везде — имя недостающей программы, а не путь. В `tool_result` она становится `refusalDetail: {program}`.
- Миграции 0006 и 0007 на базе не запускались. `insertTestPlugin` помечает настоящий плагин удалённым и снимает с него ключ, `removeTestPlugin` возвращает: прерванный тест оставит базу с тестовым плагином.

Files changed:
- `packages/contracts/src`: `agents/agents.ts`, `access/identity.ts`, `conversations/{apps,chat,plugin-actions,desktop-commands,project-folder}.ts`, `index.ts`
- `packages/agents/src`: `apps/{local-actions.ts,action-check.spec.ts}`, `access-gate.ts`, `agents.tokens.ts`, `index.ts`, `testing.ts`, `session/{call-records,history-entries}.ts`, `tools/{tool,tool-execution}.ts`, `deep/procedures/procedure.ts`
- `packages/db`: `src/schema/identity-sessions.ts`, `src/repositories/identity-sessions.repository.ts`, `src/testing-plugin.ts`, `src/migrations/{0006_local_actions,0007_project_folder_plugin}.sql` и `meta/`, `test/data-model-agents.int.e2e-spec.ts`
- `apps/api`: `src/agents/agents-ports.module.ts`, `src/common/api-error.ts`, `src/identity/auth-user.ts`, `src/identity/session/{session.guard,session.store}.ts`, `src/identity/sign-in/sign-in.service.ts`, `test/enterprise-access-identity.int.e2e-spec.ts`
- `apps/desktop/src/main`: `installation.ts`, `json-file.ts`, `employee-projects.ts`, `browser-login.ts`, `desktop.ts`, `desktop.test.ts`

### Phase 2: Адрес сообщения и вызова
**Purpose**: сервер знает, с какого компьютера пришло последнее сообщение, и закрепляет этот адрес за вызовом. Номер установки не выходит за пределы сервера. Backend.
**Parallel with**: Phase 3, Phase 4
**Change Category**: state-change, boundary-change

#### Patterns
- docs/code-system/patterns/message-mark.md — номер установки у сообщения
- docs/code-system/patterns/pure-decision.md — выбор адреса (DD §Адрес вызова)

#### Work Items
- [x] 1. Каждое сообщение сотрудника, корню и субагенту, несёт номер установки или `null` на всём пути до истории: отправка, новая беседа, правка с ответвлением, очередь, расписание. У поручения от агента поля нет — covers DD KD-1, §Data Model
- [x] 2. Отложенное сообщение сохраняет компьютер, где его написали, даже если отправить его сейчас велели из другого клиента — covers AC-12.3, DD §Адрес вызова (таблица)
- [x] 3. «Повторить» адреса не меняет, а первая запись перезапущенного субагента получает адрес прежнего — covers AC-12.3, DD §Адрес вызова (таблица)
- [x] 4. Одно чистое правило выбирает адрес: для вызова агента — по всей цепочке до корневой беседы, для кнопки и экрана — по клиенту и корневой беседе, для карточки — по вызову. Отказы — `desktop_required` и `other_desktop` — covers DC-4, DC-5, AC-06.2, DD KD-1, §Адрес вызова
- [x] 5. Вызов локального действия хранит адрес с момента создания, у агента и у кнопки, и больше его не меняет — covers DC-6, DD KD-1, §Invariants 1 и 4
- [x] 6. Номер установки не попадает во вход модели, контекст функций, ответы API, выгрузку, копию истории при ответвлении и чтение истории агентом — covers DD §Invariants 4
- [x] 7. Существующие тесты отправки, доставки, ответвления и истории, которые ломает новое поле, найдены поиском и исправлены — covers DD §Testing

#### Proof Obligations
- DC-4, DC-5, DC-6 — `unit`, одна таблица «кто вызывает — откуда последнее сообщение каждому в цепочке», вместе со вложенным субагентом, расписанием, кнопкой и ответом на карточку — turns red when Web или второй компьютер получает доступ к исходному

#### Investigation Notes
- Адрес агента выбирает `readStepRequest`, когда шаг собирает инструменты, и отдаёт его в `StepRequest.installationId`; фаза 8 берёт его оттуда для доступности. Сообщение, которое шаг только доставляет, считается последним, хотя в истории его ещё нет.
- Правило в `apps/call-address.ts` уже знает карточку, но зовут его пока агент и кнопка: ответ на карточку подключает фаза 6, список действий и чтение экрана — фаза 8. До неё `checkAction` и с адресом отвечает `desktop_required`.
- Нажатие с чужого клиента закрывается отказом в ленте сразу, минуя очередь, и для меняющего действия тоже. Перезапуск берёт адрес прежнего агента на момент его окончания: позднее сообщение из Web его не сбивает.
- Комментарий к документу и к задаче, поручение из трекера, отправленные из интерфейса, несут компьютер сотрудника; те же действия, вызванные агентом, — `null`.
- Миграция 0008 и новые запросы (`lastSentFrom`, `copy`) на базе не запускались. Файлы выгрузки, сделанные до поля, больше не импортируются: поле у `user_message` обязательно. Тестовая обёртка `agentsHarness` сама ставит `installationId: null`.

Files changed:
- `packages/agents/src`: `apps/{call-address,call-address.spec,action-check}.ts`, `agent/step/{deliver,step-request,model-step}.ts`, `operations/{agent-sessions,action-operations,control-operations,conversation-operations,start-operations}.ts`, `session/{history-entries,sessions,export-file,import-file}.ts`, `tools/tool-registry.ts` и спеки с новым полем
- `packages/agents/test/support/agentsHarness.ts`
- `packages/db/src`: `repositories/messages.repository.ts`, `schema/delayed-messages.ts`, `migrations/0008_message_installation.sql` и `meta/`
- `apps/api/src`: `chat/threads/{conversations.service,threads.controller,conversation-view}.ts`, `chat/{agent-control.service,agents.controller}.ts`, `chat/delayed/{delayed-message,delayed-messages.service,delayed-messages.controller}.ts`, `chat/documents/document-comments.{service,controller}.ts`, `tracker/{tracker.service,tracker.controller,tracker-chat-tools}.ts`, `schedules/schedule-triggers.service.ts`, `apps/plugin-actions.{service,controller}.ts`, спеки `chat/threads/message-tools`, `chat/mentions/mention-rules`
- `apps/api/test/live-feed-server.int.e2e-spec.ts`

### Phase 3: Действия над папкой в Desktop
**Purpose**: главный процесс умеет всё, что плагин делает на компьютере, ещё без связи с сервером: функции получают готовую папку и возвращают исход из контрактов. Главный процесс Desktop, без React.
**Parallel with**: Phase 2, Phase 4

#### Patterns
- docs/code-system/patterns/pure-decision.md — границы папки
- docs/code-system/patterns/app-platform.md — выбор файла через мост
- docs/code-system/patterns/binary-route.md — загрузка файла существующим маршрутом

#### Work Items
- [x] 1. Одно правило границ стоит перед каждой операцией с файлами и закрывает `..`, абсолютный путь, ссылку и junction, для нового файла тоже — covers DC-1, AC-10.2, DD §Действия плагина («Границы папки»)
- [x] 2. Поиск и чтение работают с пределами, пропусками каталогов и отметкой о неполном списке — covers AC-10.2, DD §Действия плагина (`find_files`, `read_file`)
- [x] 3. Запись меняет ровно один найденный фрагмент или создаёт новый файл и никогда не затирает существующий — covers DC-2, AC-10.2, DD KD-9, §Действия плагина (`write_file`)
- [x] 4. Программа запускается одной строкой в папке проекта. По сроку и по отмене останавливается всё дерево процессов, исход несёт код завершения, вывод и отметку срока, кириллица из консоли Windows читается — covers DC-7, DC-12, AC-12.2, DD §Действия плагина (`run_program`), §Flow 2 («Остановка программы»)
- [x] 5. Список изменений отдаёт состояния файлов внутри папки и число оставшихся сверх предела. Чтение git не запускает ничего из чужой папки и не выходит в сеть — covers AC-10.4, DD §Flow 3 («Список»), §Security Considerations («git»)
- [x] 6. Файл загружается в беседу существующим маршрутом, отказ маршрута о размере становится ошибкой действия — covers AC-10.3, DD §Flow 3 («Файл»)
- [x] 7. Для каждого действия Desktop отвечает, доступно ли оно: папка не выбрана, не открывается, нет программы с её именем. Без git недоступен только список изменений. Пути в ответах нет — covers AC-05.1, DC-3, DD §Доступность действия, §Invariants 5
- [x] 8. Мост окна открывает системный диалог в папке проекта и отдаёт относительный путь, «отменено» или «не из этой папки» — covers AC-10.3, DD §Contract Definitions («Мост Desktop»)

#### Proof Obligations
- DC-1 — `unit` на настоящих файлах, ссылке и junction — turns red when файл снаружи папки прочитан, записан или найден
- DC-2 — `unit` — turns red when затёрт существующий файл или заменено не то место
- DC-7, DC-12 — `unit` с настоящей программой — turns red when после остановки осталась дочерняя программа или потерян вывод до срока
- DD §Security Considerations («git») — `unit` на настоящих репозиториях — turns red when чтение списка запустило `git.exe` из папки, `core.fsmonitor`, фильтр репозитория или догрузку, сорвалось на обязательном фильтре либо исказило путь с кириллицей

#### Investigation Notes
- Вход для фазы 5 — `project-folder/actions.ts`: `actionsAvailability` и `runFolderAction`. Проверку доступности перед запуском делает вызывающий. `runFolderAction` отклоняется, только когда сработал `signal` (дерево программы к этому моменту остановлено) или в самом Desktop дефект. Загрузку файла вызывающий передаёт функцией `send`: `session.fetch` в Electron отправляет `FormData` с именем на кириллице верно.
- Консоль с кодовой страницей 437 (она стоит на компьютере владельца) сама заменяет кириллицу на «?»: `dir` и `echo` в `cmd` теряют её до того, как Desktop прочтёт вывод. На страницах 866 и 1251 и у программ, которые печатают UTF-8, текст цел.
- `glob` из Node не находит по `*` и `**` файлы и папки с точкой в начале имени. Маска, где точка названа явно (`.github/**`), их находит.
- Создание файла с флагом `wx` на Windows проходит по ссылке, цели которой ещё нет, и создаёт файл снаружи. Поэтому правило границ отклоняет такую ссылку.
- `cmd` молча выполняет только первую строку многострочной команды, поэтому такая команда заканчивается ошибкой до запуска.

Files changed:
- `apps/desktop/src/main/project-folder/`: новая папка с действиями и `project-folder.test.ts`
- `apps/desktop/src`: `main/{bridge,desktop}.ts`, `preload/index.ts`, `shared/desktop.ts`
- `apps/desktop/vitest.config.ts`: тесты главного процесса идут в среде Node, тесты окна — в jsdom

### Phase 4: Строка, карточка и разрешения для действий на компьютере
**Purpose**: сотрудник понимает из ленты, чем закончилось действие на компьютере, а на карточке видит, что именно изменится и где ответить. Frontend.
**Parallel with**: Phase 2, Phase 3

#### Patterns
- docs/code-system/patterns/interface-text.md — тексты причин, переводы действий по ключу плагина
- docs/code-system/patterns/app-platform.md — путь к папке только в окне Desktop

#### Work Items
- [x] 1. Шесть действий названы на двух языках, а причины недоступности имеют тексты MC-2 в одном наборе. Строка называет недостающую программу и после перезагрузки, пути к папке в ленте нет — covers AC-05.1, UXRD MC-2, DD §Доступность действия
- [x] 2. Остановленная программа, истёкший срок и неизвестный исход видны в свёрнутой строке с пометками MC-4 — covers AC-12.2, UXRD §3 («Строка действия в ленте»), [спецификация вызова](../../../../apps/storybook/src/feed/tool-call.stories.tsx)
- [x] 3. Детали строки показывают найденные файлы, прочитанный текст, правку сравнением, вывод и код завершения, при ошибке программы тоже — covers AC-10.2, UXRD §3 («Строка действия в ленте»)
- [x] 4. Карточка записи показывает путь и сравнение, карточка программы — команду целиком, папку и пометку о разрешении. Папка есть только в Desktop — covers AC-12.1, UXRD PF-1, PF-2, MC-8, [спецификация карточки](../../../../apps/storybook/src/decisions/decision-card.stories.tsx), вариант «Действие плагина»
- [x] 5. Карточка с `otherDesktop` читается целиком, кнопки недоступны с причиной MC-8 — covers AC-12.3, DD KD-8, UXRD §5 («Web и другой компьютер»)
- [x] 6. Список разрешений беседы показывает команду, на которую дано разрешение, и отзывает именно её — covers AC-12.1, DD KD-9
- [x] 7. Существующие тесты ленты, карточек и разрешений, которые ломает изменение, найдены поиском и исправлены — covers DD §Testing

#### Investigation Notes
- Текст причины «Папка проекта недоступна» — без пути. Путь в Desktop добавляет фаза 7: до неё причина с папкой нигде, кроме ленты, не появляется, а в ленте пути нет.
- Сервер обрезает длинный текст ошибки с конца (`cutText`), и `{exitCode, output}` перестаёт быть целым JSON: в деталях тогда стоит сырой обрезок без последних строк вывода. Фазе 8 стоит укорачивать `output` с начала, до упаковки в JSON.
- Успешный длинный результат приходит обёрткой `[stored result]`, как у MCP, и показан текстом как пришёл.
- Правка, которую алгоритм сравнения не осилил (новый файл длиннее 5000 строк), на карточке показана целиком строками «−» и «+», а не фразой «слишком большие»: на карточке соглашаются с тем, что прочитали.
- Своих текстов нет в UXRD у трёх подписей: «Код завершения», «Вывод программы», «Список неполный». Строка «Папка» на карточке автотестом не покрыта, её проверяет фаза 9.

Files changed:
- `packages/client/src`: `api-request.ts`, `feed-store.ts`, `feed-store.test.ts`, `to-feed.ts`
- `packages/ui/src`: `project-folder-call.ts`, `folder-result-view.tsx`, `tool-progress-row.tsx`, `tool-reason.tsx`, `value-rows.tsx`, `value-row-format.ts`, `approval-card.tsx`, `granted-tools.tsx`, `documents/{line-diff.ts,line-diff.test.ts,text-diff.tsx}`, `plugin-action.test.tsx`, `conversation-overview.test.tsx`, `translations/{en,ru}/{agents,chat,errors,tools}.json`
- `packages/ui/src/features`: `chat/cards/decision/{decision-card,folder-action-details}.tsx`, `apps/plugin-calls.ts`, `library/plugin-action-list.tsx`, `shell/workspace/granted-tools-widget.tsx`

### Phase 5: Канал команд
**Purpose**: сервер отдаёт команду одной установке и узнаёт её исход или обрыв, Desktop исполняет команду действиями фазы 3. Обе стороны протокола делает один исполнитель. Backend и главный процесс Desktop, без React.
**Depends on**: Phase 3
**Parallel with**: Phase 6, Phase 7
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/port-module-split.md — канал реализует порт пакета агентов (DD KD-4)
- docs/code-system/patterns/auth-boundary.md — маршруты только для сессии Desktop
- docs/code-system/patterns/logging.md — запись о каждой команде без путей, текста и строки программы

#### Work Items
- [x] 1. Сервер держит один канал на сотрудника и установку, новое подключение закрывает прежнее вместе с его командами. Web получает 403 — covers DD §Contract Definitions («Канал»), §Invariants 1
- [x] 2. Команда записывается в канал не больше одного раза и закрывается ответом, обрывом, отменой или сроком с запасом. Поздний, чужой и повторный ответ получает 404 — covers AC-12.2, DD KD-6, §State Transitions and Invariants, §Flow 2
- [x] 3. Порт отвечает на «что доступно» всегда, без канала и без ответа — «нет связи», а «выполнить» возвращает успех, ошибку, отказ или потерю связи — covers DD §Contract Definitions («Порт для агентов»), KD-5
- [x] 4. Главный процесс открывает канал после входа, раздаёт команды действиям папки и отвечает. Перед исполнением он повторяет проверку доступности, незнакомое действие или вид — `desktop_outdated` — covers DD §Architecture, §Доступность действия, §Security Considerations («Граница исполнения»)
- [x] 5. При закрытии канала, выходе, смене сотрудника и закрытии приложения Desktop останавливает начатое и после подключения не повторяет ничего. Неудача обычного запроса окна программу не трогает — covers AC-12.2, DD KD-6, §Flow 2 («Когда связь считается потерянной»)
- [x] 6. Слишком большой ответ заканчивает короткой ошибкой только свою команду — covers DD §Flow 2
- [x] 7. Страница окна не может ни открыть канал, ни ответить на команду; на одной установке работает одна копия приложения — covers DD §Architecture, §Contract Definitions («Канал»), §Invariants 6

#### Proof Obligations
- DD KD-6, §Invariants 2 — `unit`, канал на сервере — turns red when обрыв не закрыл ожидание, принят поздний или чужой ответ либо команда записана дважды
- AC-12.2 — `unit`, приём команд в Desktop — turns red when после подключения команда выполнена снова или обрыв канала оставил программу работать

#### Operational Verification
- Команда, отправленная через порт, доходит до действия папки, и её исход возвращается; обрыв канала даёт потерю связи сразу, без ожидания срока.

#### Investigation Notes
- Порт `LOCAL_ACTIONS` привязан в `AgentsPortsModule`, реализует его `DesktopActions`. `run` на обрыв, отмену и вышедший срок отвечает одинаково, `connection_lost`; во что его превратить, решает вызывающий (фаза 8). Неверное значение доступности читается как `desktop_offline`.
- Новый вид команды — вариант в `DesktopCommandSchema`, ветка в `run-command.ts` и свой вызывающий у `DesktopChannels.send`. `signal` команды значит «ответа больше не ждут»: останавливать ли работу, решает исполнитель вида.
- Любой отказ 4xx на ответ, кроме 404, Desktop заменяет короткой ошибкой той же команды; 5xx и сеть закрывают канал. Нулевые символы (программы Windows, которые печатают UTF-16) вырезаны из вывода: сервер отклонил бы с ними весь ответ.
- Канал шлёт запросы мимо `send` в `desktop.ts`, чтобы его неудача не показывала экран «Переподключаемся…»; 401 на нём заканчивает сеанс, как у запроса окна.
- Electron сам завершается с кодом 127, если в его командной строке есть адрес `http://…`: сценарию проверки адрес передают через окружение.

Files changed:
- `apps/api/src`: новая папка `desktop/`, `agents/agents-ports.module.ts`
- `apps/desktop/src/main`: `command-channel.ts` и тест, `command-events.ts`, `run-command.ts`, `desktop.ts` и тест, `index.ts`, `project-folder/{action-run,actions,program-output}.ts` и `project-folder.test.ts`

### Phase 6: Решение, разрешение и одна запись аудита
**Purpose**: на карточку отвечает только исходный компьютер, разрешение на программу касается одной строки, а каждый закрытый вызов оставляет ровно одну запись аудита. Правила действуют и для серверных действий плагинов. Backend.
**Depends on**: Phase 2
**Parallel with**: Phase 5, Phase 7
**Change Category**: state-change, boundary-change

#### Patterns
- docs/code-system/patterns/pure-decision.md — разрешение в беседе
- docs/code-system/patterns/step-handler.md — закрытие вызовов при конце задачи
- docs/code-system/patterns/logging.md — запись аудита и маскировка параметров

#### Work Items
- [x] 1. Решение по локальному действию принимается только с компьютера, записанного у вызова. Другой клиент получает 409, карточка остаётся открытой, а при чтении несёт `otherDesktop` везде, где клиент её получает — covers DC-6, AC-12.3, DD KD-8, §Contract Definitions («Карточка»), §Flow 4
- [x] 2. Разрешение на действие с `grantBy` действует и отзывается только для той же строки, у остальных действий остаётся пара — covers DC-11, AC-12.1, DD KD-9
- [x] 3. Закрытие вызова действия плагина пишет одну запись аудита в той же транзакции, с исходом, причиной, местом, параметрами без секретов и основанием. `app_function_call` и `tool_call_refused` для действий плагинов больше не пишутся, у личных приложений и MCP остаются — covers DC-10, AC-09.2, NFR-03, DD KD-11, §Data Model («Аудит действия плагина»)
- [x] 4. Остановка и ошибка агента, в том числе субагента, закрывают все его открытые вызовы действий плагинов, модели и кнопок, до сигнала шагу. Остановка даёт `interrupted`, у уже отправленного локального вызова — с `stopped`, ошибка — `unknown` — covers DC-7, DC-10, DD §Кто закрывает вызов и пишет аудит
- [x] 5. Нажатие, прерванное в очереди, закрывает та же операция. Отказ до начала вызова и чтение экрана оставляют свою запись, а отклонённое чужое решение — никакой — covers DC-10, AC-09.2, DD §Кто закрывает вызов и пишет аудит
- [x] 6. Существующие тесты закрытия вызовов, разрешений и аудита, которые ломает изменение, найдены поиском и исправлены — covers DD §Testing

#### Proof Obligations
- DC-11 — `unit`, разрешение в беседе: та же строка, лишний пробел, другая команда, запись файла — turns red when другая команда проходит без карточки
- DC-6 и DC-10 доказывают интеграционные тесты фазы 9.

#### Investigation Notes
- Нажатие, прерванное в очереди, теперь открывает и закрывает прелюдия шага, поэтому в истории оно стоит до события `interrupted`, а не после него.
- `CallRecords` получает `ACCESS_AUDIT` и маску секретов. Закрытие действия пишет аудит само, поэтому второй записи рядом с вызовом `close` быть не должно.
- Адрес компьютера лежит в данных вопроса карточки, и клиенту он не отдаётся: клиент видит только `otherDesktop`.
- Разрешение ищется в `granted_tools` точным равенством пары. Проверка вхождением `@>` приняла бы пару без `command` за любую пару с ним.
- Порт аудита в `agents-ports.module.ts` при неудачной вставке пишет в журнал всю запись вместе с `args`, то есть может записать туда строку программы. Файл держит фаза 5, здесь он не менялся.

Files changed:
- `packages/agents/src`: `access-gate.ts`, `session/{call-records,call-state}.ts`, `agent/rules/call-rule.ts`, `agent/step/{deliver,prelude,tool-step}.ts`, `deep/{deep-agent,task-delegation}.ts`
- `packages/agents/src`: `apps/{action-check,app-functions,plugin-action-tools}.ts`, `operations/{action-operations,agent-sessions,control-operations,operation-support,view-operations}.ts`, `tools/{call-check,plugin-action,tool-runner}.ts`
- `packages/db/src/repositories/conversations.repository.ts`
- `apps/api/src/chat`: `{agent-control.service,agents.controller,decisions.controller}.ts`, `threads/{conversations.service,threads.controller}.ts`
- Тесты: `action-check`, `app-functions`, `deliver`, `view-operations`, `access-gate`, `tool-gate` (`.spec.ts`), `packages/agents/test/support/agentsHarness.ts`, `apps/api/test/plugin-actions.int.e2e-spec.ts`

### Phase 7: Вкладка «Папка проекта»
**Purpose**: сотрудник видит незакоммиченные изменения папки и одной кнопкой добавляет файл в беседу, а в остальных случаях понимает, почему списка нет. Frontend.
**Depends on**: Phase 3, Phase 4
**Parallel with**: Phase 5, Phase 6

#### Patterns
- docs/code-system/patterns/app-platform.md — выбор файла и папки, путь из профиля
- docs/code-system/patterns/read-on-open.md — перечитывание списка
- docs/code-system/patterns/web-api-client.md — чтение списка и нажатие с проектом нового чата

#### Work Items
- [x] 1. Набор компонентов приложения знает `FolderChanges`, и оболочка его рисует. В подсказку сборщика мини-приложений он не входит. Строка поставки получает экран с этим компонентом, и у плагина появляется вкладка — covers DD KD-10, §Contract Definitions («Компонент `FolderChanges`»)
- [x] 2. Список показывает файлы, их состояния и число оставшихся — covers AC-10.4, UXRD PF-3, PF-4, MC-6, [файл беседы](../../../../apps/storybook/src/conversation/conversation-file.stories.tsx), вариант «Строка изменений»
- [x] 3. «В беседу» запускает то же действие, что и агент: ход, «В беседе» до следующего обновления и причина под строкой; у удалённого файла кнопки нет — covers AC-04.2, AC-10.3, UXRD PF-4
- [x] 4. «Добавить другой файл…» открывает диалог в папке проекта, файл из другого места отклоняется с MC-7 до обращения к серверу — covers AC-10.3, UXRD PF-5, MC-7
- [x] 5. Все состояния из таблицы UXRD: чтение, пусто, без git, ошибка с повтором, новый чат, нет проекта, папка не выбрана или недоступна, Web, другой компьютер. Причину называет сервер, путь подставляет окно Desktop, отдельного признака Desktop у вкладки нет — covers DC-3, AC-05.1, AC-06.2, AC-12.3, UXRD §5 («Состояние вкладки»), DD §Flow 3
- [x] 6. Вкладка нового чата передаёт его проект и читает папку до первого сообщения — covers DD §Адрес вызова (таблица), §Contract Definitions («Доступность и чтение экрана»)
- [x] 7. Список перечитан при открытии, по «Обновить», после выбора папки и после записи файла или запуска программы в ленте, но не после добавления файла — covers UXRD PF-3, DD §Flow 3 («Список»)
- [x] 8. Имена кнопок, причина как описание, фокус в строке и однократные объявления — covers UXRD §5 (абзац после MC-9)
- [x] 9. Существующие тесты приложений и панели, которые ломает изменение, найдены поиском и исправлены — covers DD §Testing

#### Investigation Notes
- `FolderChanges` лежит не в `APP_COMPONENTS`, а в соседнем `PLUGIN_APP_COMPONENTS`. Рисует оба набора только оболочка: сервер компонента не знает, поэтому его нет в подсказке сборщика, а личное приложение с ним не сохранится. Проверке строки поставки в фазе 9 нужен разбор с обоими наборами.
- Состояние вкладки берётся из ответа на чтение `list_changes`, доступность кнопок — из `add_file` в списке действий. Пока фаза 8 не готова, чтение отвечает `desktop_required`, и вкладка показывает «Файлы папки видны в Desktop» и в окне Desktop.
- Запись файла, которую сделал субагент, список сама не перечитывает: его вызовов в ленте беседы нет, остаётся «Обновить».
- Файл, выбранный через «Добавить другой файл…» и не стоящий в списке, показан под кнопкой с отметкой «В беседе»; UXRD это место не описывает.
- Тип `ProjectFileChoice` теперь есть и в `packages/ui/src/app-platform.tsx`; копию в `apps/desktop/src/shared/desktop.ts` надо заменить импортом из `ui`, когда освободится фаза 5.

Files changed:
- `packages/contracts/src/conversations/apps.ts`, `packages/db/src/migrations/0007_project_folder_plugin.sql`
- `packages/client/src`: `apps-api.ts`, `plugin-actions-api.ts`
- `packages/ui/src`: `app-platform.tsx`, `folder-row.tsx`, `project-folder-call.ts`, `lib/shell/use-plugin-actions.ts`, `translations/{en,ru}/apps.json`
- `packages/ui/src/features`: `apps/{folder-changes.tsx,folder-changes.test.tsx,app-block.tsx,app-components.tsx,app-library.ts,app-tab.tsx,app-view.test.tsx,call-outcome.ts,plugin-calls.ts}`, `library/plugin-action-list.tsx`, `projects/project-folder.tsx`, `schedules/chat-scheduling.test.tsx`, `shell/{chat-shell.tsx,workspace/panel-tabs.tsx}`
- `apps/desktop/src/renderer/app-platform.tsx`

### Phase 8: Локальный вызов от начала до конца
**Purpose**: агент, кнопка и экран выполняют действие на компьютере сотрудника под общей проверкой, а обрыв, остановка, срок и перезапуск дают исход из DD. Backend.
**Depends on**: Phase 2, Phase 5, Phase 6
**Change Category**: boundary-change, state-change

#### Patterns
- docs/code-system/patterns/tool-declaration.md — запуск действия с `executor: local`
- docs/code-system/patterns/pure-decision.md — порядок причин доступности
- docs/code-system/patterns/step-handler.md — ожидание без места шага
- docs/code-system/patterns/step-prompt-block.md — строка агенту о Desktop

#### Work Items
- [x] 1. Доступность складывается из адреса, канала, проекта и ответа Desktop в порядке MC-2, по каждому действию отдельно. Её берут шаг агента, список действий и чтение экрана, и нигде она не хранится — covers AC-05.1, DC-3, DC-5, DD KD-5, §Доступность действия
- [x] 2. Список действий и чтение экрана понимают `projectId`, закрытый проект — 404. Запрос без беседы и проекта не говорит о папке — covers DD §Contract Definitions («Доступность и чтение экрана»)
- [x] 3. Агент получает только доступные локальные действия, а при `desktop_required` узнаёт из состояния шага, что они есть в Desktop. Субагенты работают с той же папкой — covers DC-4, DC-5, AC-06.2, DD §Доступность действия («Что знает агент без компьютера»)
- [x] 4. Локальное действие модели, кнопки и экрана уходит через порт по адресу вызова, после повторного чтения плагина. Результат замаскирован и сохранён, как у серверного — covers AC-10.1, AC-10.2, AC-04.2, DD KD-2, §Flow 1
- [x] 5. Добавленный файл стоит в результате вызова как файл беседы, только если он принадлежит этому сотруднику — covers AC-10.3, DD §Flow 3 («Файл»)
- [x] 6. Ожидание Desktop освобождает место шага, а срок команды не длиннее остатка шага за вычетом запаса — covers DC-9, DD KD-7, §Flow 2 («Срок»)
- [x] 7. Потеря связи закрывает меняющий вызов `unknown`, читающий — `desktop_offline`. Вышедший срок — ошибка с `timed_out` и выводом. Остановка шлёт Desktop `stop` и поздний ответ не ждёт. Тексты для модели велят проверить папку — covers DC-7, DC-12, AC-12.2, DD §Flow 2, §Contract Definitions («Почему действие оборвалось»)
- [x] 8. После перезапуска сервера отправленный меняющий вызов закрыт `unknown` и не уходит снова, читающий выполняется заново, открытая карточка ждёт тот же компьютер — covers DC-6, DC-8, DD §Flow 2 (таблица исходов), §Invariants 2 и 3
- [x] 9. Временный ответ «локальное действие всегда `desktop_required`» удалён; тесты проверки действия и шага, которые ломает изменение, найдены поиском и исправлены — covers DD §Building-block Inventory («Доступность действия»), §Testing

#### Proof Obligations
- AC-05.1, AC-12.2 — `unit`, строки в существующих таблицах проверки действия и закрытия вызова: порядок причин; потеря связи у меняющего и читающего — turns red when названа не первая причина или потерянный меняющий вызов закрыт не как `unknown`

#### Operational Verification
- Агент в Desktop находит, читает и после согласия меняет файл; та же просьба из Web получает ответ, что действия доступны в Desktop.

#### Investigation Notes
- Вживую фаза не проверена: ей нужна база с миграцией, это сценарии фазы 9. Проверены unit-тесты, статика и запуск собранного `api` до обращения к базе: все зависимости модулей разрешаются.
- Проверка и запуск вызова берут компьютер самого вызова, а не последнего сообщения. Если сообщение пришло с другого компьютера, доступность для старого вызова спрашивается отдельно.
- Чтение экрана без беседы и проекта получает `folder_not_chosen`, а список действий в том же месте о папке молчит.
- Вывод упавшей программы сокращается с начала до порога хранения и остаётся целым JSON. О вышедшем сроке модель узнаёт из строки перед текстом (`provider-messages.ts`), в сам JSON она не попадает.
- `ProjectsService.seen` открыт для `AppsModule`: закрытый проект даёт 404 `PROJECT_NOT_FOUND` той же проверкой, что и страница проекта.

Files changed:
- `packages/agents/src/apps`: `{action-check,local-actions,local-action-runs,local-failure-text,plugin-action-tools}.ts`
- `packages/agents/src/agent`: `base-agent.ts`, `step/{mode-sections,model-step,step-request,tool-step,turn-tools}.ts`
- `packages/agents/src/tools`: `{tool,tool-execution,tool-runner}.ts`, `results/{large-result,value-result}.ts`
- `packages/agents/src`: `agents.module.ts`, `index.ts`, `model/provider-messages.ts`, `operations/action-operations.ts`, `session/call-records.ts`
- `apps/api/src`: `apps/{apps.controller,apps.module,apps.service,plugin-actions.controller,plugin-actions.service}.ts`, `projects/{projects.module,projects.service}.ts`, `desktop/desktop-actions.ts`
- Тесты: `action-check`, `local-action-runs`, `call-records`, `tool-declaration`, `read-agent-history`, `tool-gate`, `load-tools`, `read-skill`, `background-runs`, `run-code`, `apps.service` (`.spec.ts`), `packages/agents/test/support/runtimeContext.ts`

### Phase 9: Проверка в Desktop и Web, интеграционные тесты и документы
**Purpose**: часть принята на настоящей папке, дорогие дефекты закрыты тестами, документы описывают построенное.

#### Work Items
- [x] 1. Сценарии из Operational Verification пройдены в окне Desktop и рядом в Web на свежей отдельной базе, найденные дефекты исправлены в этой же фазе — covers DD §Testing, PRD §Local Runs Verification, AC-05.1, AC-06.2, AC-09.2, AC-10.1 – AC-10.4, AC-12.1 – AC-12.3
- [x] 2. После проверки написаны четыре интеграционных теста из Proof Obligations, а существующий тест встроенных строк на новой базе разбирает и поставку «Папки проекта». Локально они не запускаются — covers DD §Testing, [design-extensions.md](../design-extensions.md) §Testing («Проверка строк поставки»)
- [x] 3. Кода без потребителя после части не осталось — covers DD §Building-block Inventory
- [x] 4. **technical-designer** вносит в code system канал команд, исполнитель действий в главном процессе Desktop, номер установки среди меток сообщения и одну запись аудита при закрытии вызова, сверяет DD с построенным — covers DD §Building-block Inventory, ADR-0032
- [x] 5. **ux-designer** сверяет UXRD и спецификации компонентов с построенным и правит их, только где постройка отошла от текста — covers UXRD §3, §5

#### Proof Obligations
- Тест 1, API. DC-6 — `integration` — turns red when решение с другого компьютера принято или закрыло карточку
- Тест 2, API. DC-10 — `integration`, строки: выполненный, отказанный, остановленный вызов и вызов остановленного субагента — turns red when у вызова две записи аудита или ни одной
- Тест 3, API. DD §Invariants 4 — `integration` — turns red when номер установки попал в ответ API, выгрузку или копию истории
- Тест 4, перезапуск сервера. DC-8 — `integration` — turns red when меняющая команда отправлена второй раз

#### Operational Verification
- **Сквозной путь**: версия документа выбрана в Web, в Desktop агент обработал её программой в папке проекта, добавил полученный файл в беседу, файл открылся в Web.
- **Запись и программа**: подтверждение, отклонение с прежним файлом, разрешение в беседе; та же команда идёт без карточки, отличие в пробел снова спрашивает; отзыв возвращает карточку.
- **Границы**: `..`, путь к другому диску и junction наружу дают ошибку, содержимое не уходит.
- **Недоступность**: без git пропадает только список изменений; папка не выбрана, удалена, нет проекта — своя причина во вкладке, на странице плагина и под кнопкой.
- **Клиенты**: в Web и во втором Desktop карточка читается без кнопок; сообщение из Web не даёт агенту действий; сообщение со второго компьютера ведёт агента туда; открытая карточка остаётся на первом. Отложенное сообщение из Desktop сохраняет компьютер.
- **Субагент**: работает в той же папке; после сообщения ему из Web локальных действий у него нет, у остальных есть.
- **Обрыв**: выключение сети, выход, закрытие приложения и перезапуск сервера во время программы дают «исход неизвестен», дерево процессов остановлено, команда не повторяется. Карточка переживает обрыв и новый вход на том же компьютере.
- **Остановка и срок**: остановленная программа читается как прерванная, программа дольше десяти минут — как ошибка с выводом. Пока она идёт, агент другого сотрудника отвечает.
- **Вкладка**: изменённый, новый, удалённый, переименованный файл и имя с кириллицей; «В беседу», пока агент отвечает; другой файл из папки и снаружи.
- **Выключение плагина**: вкладки и действий нет, строки ленты читаются.
- **Аудит**: у каждого вызова, чтения экрана и отказа ровно одна запись, в параметрах, отказах и журналах нет пути к папке.
- **Вид**: лента, карточка и вкладка при 1280, 900 и 360 px, в обеих темах и на двух языках, с клавиатуры.
- **Прежнее поведение**: личное приложение, инструмент MCP с карточкой и разрешением, вход в Web работают как раньше.

## Notes

### Ход работ

- Фазу делает один исполнитель. После фазы — один прогон статических проверок с затронутыми unit-тестами и один локальный коммит со списком своих путей: в дереве лежат чужие незакоммиченные документы `local-agents`. Тяжёлая команда всегда одна: в группе проверки идут, когда готовы все её фазы, коммитов три.
- E2E, интеграционные и verify-наборы локально не запускаются, их гоняет CI. Их конфигурация мигрирует базу из `DATABASE_URL`, как только загрузится.
- 2 ‖ 3 ‖ 4: фаза 2 держит `packages/agents`, `packages/db` и `apps/api`, фаза 3 — главный процесс, мост и `preload` в `apps/desktop`, фаза 4 — `packages/ui`, `packages/client` и тесты `apps/web`.
- 5 ‖ 6 ‖ 7: фаза 5 держит главный процесс Desktop, новый модуль канала и связывание портов в `apps/api`, фаза 6 — `packages/agents`, `packages/db/src/repositories` и беседы в `apps/api`, фаза 7 — `packages/ui`, `packages/client`, страницу окна Desktop, набор компонентов в `packages/contracts`, подсказку сборщика в `apps/api` и строку поставки в миграции фазы 1.
- Контракты фазы 1 параллельные фазы не меняют; исключение одно — компонент `FolderChanges` в фазе 7.

### База для проверки

Миграция с настоящим плагином останавливается на базе, где под ключом `project_folder` стоит тестовый плагин части `extensions`. Проверке нужна новая отдельная база, не база разработки и не база проверки `extensions`. Фаза 7 меняет строку уже написанной миграции: база, на которую легла миграция фазы 1, после этого создаётся заново. После фазы 9 база проверки удаляется.

### Ловушки

- В главном процессе Desktop общий сигнал жизни сессии сегодня обрывается при сетевой неудаче любого запроса окна. Канал и программы к нему привязывать нельзя: их заканчивает только сам канал, выход или смена сотрудника (DD KD-6).
- После фазы 1 сотрудник входит в Desktop заново, и старая сборка Desktop войти не сможет: номер установки обязателен.
- Между фазами 1 и 8 плагин виден в Библиотеке, а его действия отвечают `desktop_required`. Это ожидаемо.
- Клиент не знает исполнителя действия. Подсказка MC-4 у неизвестного исхода стоит у любого действия плагина, как в таблице UXRD: серверных действий у поставляемых плагинов нет.
- Системный диалог выбора файла через инструменты браузера не нажать: сценарии PF-5 и выбора папки требуют управления рабочим столом или рук владельца.
- Второй компьютер для проверки — второй запуск Desktop со своей папкой данных: у него свой номер установки. Запрет второй копии (DD §Invariants 6) должен относиться к папке данных, иначе такой запуск закроется.
