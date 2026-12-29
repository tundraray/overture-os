---
feature: hybrid-workspace
part: sections
design: design-sections.md
temporary: true
---

# Work Plan: Гибридное рабочее пространство — sections

## Snapshot

**Overview.** План открывает в окне Desktop «Задачи», «Библиотеку», Space, «Расписания», «Мой доступ» и страницу приложения тем же кодом, что в Web (FR-35 – FR-40). Порядок следует [«Порядку постройки»](../design-sections.md#порядок-постройки) DD, а независимые куски вынуты вперёд, чтобы больше фаз шло одновременно. Сначала две независимые основы: оболочка с уходом от правки и общие части Библиотеки (1, 2). Затем карта экранов с «Расписаниями» как первым целым разделом, а рядом — вход MCP с секцией подключений и поля записи с плагинами (3–5). После них остальные разделы одновременно (6–8) и одна общая сверка (9). Подход смешанный: основа идёт слоем, разделы — вертикальными срезами.

«DD» — [design-sections.md](../design-sections.md), «DD desktop» — [design-desktop.md](../design-desktop.md), «UXRD» — [uxrd-sections.md](../uxrd-sections.md), критерии AC — в [PRD](../prd.md#functional-requirements), DC — в DD §Acceptance Criteria.

| Группа | Фазы одновременно | Ждёт |
|---|---|---|
| I | 1, 2 | коммит части `desktop`: она построена, осталась только проверка установщика Windows |
| II | 3, 4, 5 | 1, 2 |
| III | 6, 7, 8 | 3, 4, 5 |
| IV | 9 | все |

- **Решения владельца о ходе работ**: тесты любого вида во время фаз не запускаются, они идут один раз после последней фазы части и до её коммита; между группами — статические проверки, сборки и короткий запуск; полное сравнение Web и Desktop — один раз, в фазе 9; часть уходит одним коммитом с push, в фазах коммитов нет, pull request один в конце фичи. Подробности — в [Notes](#notes).
- **Отличие от схемы DD**: общие части Библиотеки не читают ничего из основы, поэтому стоят рядом с ней, а не после. Подключения готовы раньше остального «Моего доступа», поэтому строку `/account` в карту экранов добавляет фаза 8.
- **Design items no phase covers**:
  - Прогон тестов из DD §Testing — прогон части перед коммитом и CI. Здесь тесты только переезжают и пишутся.
  - Новые интеграционные и E2E тесты — проект пишет их после постройки фичи, DD их не называет.

## Implementation Phases

### Phase 1: Уход с правкой в Web и оболочка для разделов
**Purpose**: «Уйти без сохранения» в Web всегда выполняет переход, а общая оболочка и окно Desktop умеют всё, что нужно любому разделу.
**Parallel with**: Phase 2
**Change Category**: bug-fix, state-change, boundary-change

#### Patterns
- docs/code-system/patterns/shell-store.md — страж правки, его контракт не меняется
- docs/code-system/patterns/app-platform.md — новое поле `useSearch`, переход Web
- docs/code-system/patterns/read-on-open.md — чтение после возврата связи

#### Work Items
- [x] 1. Дефект воспроизведён в живом браузере до любой правки кода: новая запись Библиотеки с введённым текстом и ссылка на другой раздел; сохранённая запись; беседа с несохранённой правкой документа и ссылка на другую беседу. Записано, что происходит с историей и адресом после «Уйти без сохранения». Проверена вероятная причина: уборка запасной записи (`dropGuard`) вызывает `history.back()` и отменяет начатый Next.js переход. Если причина другая или дефект не повторяется, исполнитель пункты 2 – 4 не делает и сообщает: KD-4 тогда меняет её автор — covers DD KD-4
- [x] 2. После «Уйти» новый экран занимает запасную запись истории, шага назад при переходе нет. Правило одно для ссылки на раздел и на другую беседу, палитры, «Нового чата», уведомления и удаления записи с правкой — covers DD KD-4, DD §Flow 2, DC-6 (Web)
- [x] 3. Сохранение и отмена правки без перехода по-прежнему убирают запасную запись; «Остаться», «Назад» с правкой и вопрос браузера о закрытии вкладки работают как раньше — covers DD KD-4, DD §Flow 2
- [x] 4. **technical-designer-frontend** обновляет KD-4 в `docs/features/custom-agents/design-web.md`, а в KD-4 DD заменяет слова «причина только вероятна» на установленную причину — covers DD KD-4
- [x] 5. Экран читает параметры своего адреса и перерисовывается при их смене в обоих клиентах — covers DD §Возможности приложения, DD §Contract Definitions (`useSearch`)
- [x] 6. Когда приложение передало ряд вкладок, шапка страницы стоит отдельной строкой под ним, у «Моего доступа» — его название. У беседы, архива и центра уведомлений второй строки нет. Web не меняется — covers DD §Возможности приложения («Шапка страницы»), UXRD KD-2, SC-02, SC-03
- [x] 7. Начальный фокус экрана не забирает фокус у ряда вкладок после закрытия вкладки и выбора клавишей Enter — covers DC-7, DD §Flow 1 («Фокус»)
- [x] 8. Есть одно общее чтение после возврата связи для экранов разделов: по открытию потока, без подписки на изменения бесед, не трогает список с открытой следующей порцией и запись с правкой. Его берут фазы 5 – 8 — covers DD §Данные после разрыва связи

#### Proof Obligations
- DC-6 (Web) — `unit`, строки: новая запись, сохранённая запись, правка в беседе и ссылка на другую беседу, переход с заменой после удаления — turns red when после «Уйти» адрес возвращается к прежнему экрану либо запасная запись остаётся в истории
- Риск потери правки в Desktop — `unit`, строки: выбор другой вкладки, закрытие своей, нажатие уведомления, ссылка из текста — turns red when правка пропадает без вопроса или «Уйти» не выполняет действие

#### Operational Verification
- **Живой браузер**, новая и сохранённая запись: «Уйти» по ссылке, команде палитры и «Новому чату» открывает экран с первого раза; «Назад» с новой записи ведёт на пустую форму; «Остаться» сохраняет введённое; «Назад» с правкой задаёт вопрос и после «Уйти» уходит на прежний экран.
- **Живой браузер**, беседа с правкой документа: «Уйти» по ссылке на другую беседу открывает её с первого раза.
- Удаление записи с несохранённой правкой: открыт список, «Назад» показывает «не найдено».
- **Desktop**: у беседы, архива и центра уведомлений одна строка шапки. **Web**: шапка раздела — как до фазы.

#### Investigation Notes
- Причина ухода подтверждена на прежней сборке: `history.back()` из `dropGuard` отменяет начатый Next.js переход, адрес остаётся прежним. Без этого шага назад переход проходит с первого раза. Next получает `popstate` раньше стража: Chrome вызывает слушателей `window` в порядке подписки.
- Переход Web снимает метку с запасной записи и заменяет её новым экраном. Поэтому экраны разделов переходят через `navigate` / `leaveTo`, а не через `useRouter`: прямой `router.push` это правило обходит.
- `focusShellTarget` не забирает фокус у выбранной вкладки окна. Команда, которая работает на уже открытом экране, передаёт `byCommand: true`.
- `useReloadOnReconnect` срабатывает и при первом открытии потока, как у расписаний. Форме с правкой нужен `{ edited: true }`, списку — `loadedMore`. Первый потребитель — страница файла Space.
- Вторая строка шапки и `useSearch` в Desktop проверены во временной сборке с пробным экраном: настоящих экранов разделов там ещё нет. Уже 768 px линия стоит только под второй строкой.

Files changed: `packages/ui/src/{app-platform.tsx,focus.ts,index.ts}`, `packages/ui/src/testing/app-platform.tsx`, `packages/ui/src/lib/shell/use-reload-on-reconnect.ts`, `packages/ui/src/documents/document-view.tsx`, `packages/ui/src/features/shell/{chat-header.tsx,use-global-shortcuts.ts}`, `packages/ui/src/features/shell/notifications/use-open-path.ts`, `packages/ui/src/features/shell/palette/palette-choice.ts`; `apps/web/src/features/shell/{use-leave-guard-history.ts,use-leave-guard-history.test.tsx,web-app-platform.tsx}`, `apps/web/src/features/space/{file-page,item-header}.tsx`, `apps/web/src/features/library/record-editor.tsx`, `apps/web/src/test/int/{custom-agents-web,document-coediting-web}.int.test.tsx`; `apps/desktop/src/renderer/{app-platform.tsx,tab-row.test.tsx}`.

### Phase 2: Общие части Библиотеки
**Purpose**: то, что из Библиотеки берут приложение, Space и панель администратора, живёт в общих пакетах.
**Parallel with**: Phase 1

#### Patterns
- docs/code-system/patterns/web-api-client.md — запросы аудитории записи в `client`
- docs/code-system/patterns/interface-text.md — каталог Библиотеки в `ui`

#### Work Items
- [x] 1. Запросы аудитории записи (`audience-api.ts`) живут в `client`; остальные запросы Библиотеки уже там — covers DD KD-1, DD §Порядок постройки (шаг 2)
- [x] 2. Меню и карточка записи, группа записей и её загрузка, диалоги копии, доступа и возврата версии живут в `ui`; Библиотека, приложение, Space и панель администратора Web берут их оттуда — covers DD §Порядок постройки (шаг 2), DD §Building-block Inventory
- [x] 3. Оставшаяся в Web часть каталога текстов Библиотеки лежит в `ui`, поэтому фазы 5 и 6 сборку каталогов не трогают — covers DD KD-1, DD §Building-block Inventory («Тексты разделов»)

#### Operational Verification
- **Web**: список Библиотеки, меню карточки, каждый из диалогов на записи и на приложении, список системных записей в панели администратора — тексты на обоих языках на месте.

#### Investigation Notes
- «Меню и карточка записи» — это `record-card.tsx` (`MenuTrigger`, `GridCard`, `RecordCard`, `CardGrid`). `library-card.tsx` берёт только список, он остаётся в Web вместе с диалогами плагина и `PluginSwitch` до фаз 5 и 6.
- `useLocale()` в `ui` отдаёт `string`: язык получают через `LanguageSchema.parse(useLocale())`.
- Весь каталог `library` теперь в `ui`, в `apps/web/src/i18n/catalog.ts` его нет; собранный каталог Web на обоих языках совпал с прежним по всем 3547 ключам.
- Проверено в Web на заглушке: список, меню, копия, удаление, доступ (агент, плагин, приложение, Space), возврат версии, системные записи и роли. Сеть 404 настроек панели — от заглушки.

Files changed: `packages/client/src/{audience-api,index}.ts`; `packages/ui/src/index.ts`, `packages/ui/src/features/library/{record-card,record-group,share-dialog,rollback-record-dialog,copy-record}.tsx`, `packages/ui/src/translations/{en,ru}/library.json`; `apps/web/src/i18n/catalog.ts` (и удалены `translations/{en,ru}/library.json`); в `apps/web/src/features/` — импорты в `admin/` (library-section, role-list, role-name-dialog, server-access-tab, user-list, user-page), `apps/` (app-page, app-owner-actions), `space/` (item-header, item-share-dialog, space-card, space-screen), `library/` (library-screen, library-card, deep-agent-card, editor-header, record-editor, record-page, plugins/plugin-page).

### Phase 3: Карта экранов и «Расписания»
**Purpose**: первый раздел целиком работает во вкладке Desktop и доказывает путь для остальных.
**Depends on**: Phase 1
**Parallel with**: Phase 4, Phase 5
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/shell-route.md — общая карта «адрес → экран»
- docs/code-system/patterns/app-platform.md — поле `useScreenTitle`
- docs/code-system/patterns/page-container.md, docs/code-system/patterns/read-on-open.md — страницы расписаний

#### Work Items
- [x] 1. Карта экранов живёт в `ui`: рисует экран по пути со скелетоном, ошибкой загрузки с повтором и своим ключом у каждой записи и отвечает, есть ли экран. Повтор перезагружает страницу: Web открывает тот же экран, окно Desktop — новый чат. Web берёт общий экран или свой ещё не перенесённый, панель администратора остаётся его экраном — covers DD KD-1, DD §Contract Definitions («Карта экранов»), UXRD S-1, S-2
- [x] 2. Правило вкладок Desktop (`opensInTab`) отвечает и по карте экранов: беседа, ровно `/`, архив, центр уведомлений и перенесённые разделы — во вкладке, панель и неизвестный адрес — в браузере. `opensHere`, ссылка из текста и возврат после истёкшей сессии берут это же правило и отдельной правки не требуют. Каждая следующая строка карты включает раздел сразу в обоих клиентах — covers DD §Flow 1 («Правило адреса»), AC-40.1, AC-40.2, AC-40.3
- [x] 3. Вкладка раздела показывает значок и имя раздела из одного списка с полосой и меню аккаунта, затем имя, которое сообщил экран, в том числе заголовок «не найдено»; уже открывавшаяся вкладка сохраняет прежнее имя до ответа — covers DD §Возможности приложения («Название»), DD §Contract Definitions (`useScreenTitle`), UXRD SC-01, SC-04, S-3
- [x] 4. Порядок областей в линтере `ui` знает область `space`: она берёт из `apps`, `library` и `chat`, а всем областям, кроме `shell`, импорт из `space` запрещён — covers DD §Architecture («Порядок областей»)
- [x] 5. Список и страница расписания (`schedules-screen.tsx`, `schedule-screen.tsx`) живут в `ui` и открываются вкладкой Desktop со всеми действиями; запросы, тексты и карточки уже общие; список и страница по-прежнему перечитываются после возврата связи — covers AC-37.1, DD §Порядок постройки (шаг 1), DD §Данные после разрыва связи
- [x] 6. После удаления расписания Web заменяет его страницу списком в истории, Desktop закрывает вкладку или делает её списком — covers DD §Возможности приложения («Удаление записи»), UXRD «Вкладки и возврат»
- [x] 7. Нажатие на уведомление Windows о расписании выводит окно вперёд с его страницей — covers AC-40.4

#### Proof Obligations
- Правило адреса, AC-40.1 – AC-40.3 — `unit`, строки к таблице вкладок окна: раздел, `/admin`, неизвестный адрес, второй фильтр, якорь, замена адреса при открытом и не открытом пути — turns red when раздел уходит в браузер, панель или неизвестный адрес открываются вкладкой, фильтр или якорь создаёт вторую вкладку либо замена теряет вкладку

#### Operational Verification
- **Desktop**: «Расписания» из полосы и палитры, страница расписания из списка, из карточки и из уведомления Windows; изменить, приостановить, запустить, удалить — Web показывает то же состояние, запуск есть в истории. Шапка страницы второй строкой. После закрытия вкладки с клавиатуры фокус остаётся на новой выбранной вкладке, когда экран загрузился (DC-7).
- **Desktop**: остальные разделы по-прежнему открывают браузер. Полная ссылка на страницу расписания из ответа открывает вкладку, при правке документа — после вопроса; ссылка из ответа на панель администратора открывает браузер без вопроса, правка на месте (DC-5). **Web**: «Расписания» и один непереехавший раздел открываются.

#### Investigation Notes
- Раздел включает ветка `case` в `screenOf` (`packages/ui/src/features/shell/section-screens.tsx`) и `lazyScreen` над ней. По этой ветке `hasSectionScreen` отвечает и вкладкам Desktop, и Web. В `apps/web/src/features/shell/section-screens.tsx` остаётся только убрать свою загрузку и ветку. У маршрута `library` одна ветка на все страницы.
- Имя вкладки сообщают `PageHeader` и экран «не найдено», экраны `useScreenTitle` сами не зовут. Пока запись читается, шапке передают `loading`: на вкладке остаётся прежнее имя. Имя хранится у вкладки и сбрасывается, когда у неё меняется путь.
- Значки и имена разделов — в `packages/ui/src/features/shell/section-list.ts`, их берут полоса, меню аккаунта и вкладка.
- «Открыть беседу» в уведомлении о запуске идёт через `leaveTo`: уведомление переживает страницу, и на экране уже может быть правка.
- Тест одного Web не может импортировать общий экран по пути файла: `schedules-search-memory-schedules.int.test.tsx` открывает страницу один раз до подмены часов.

Files changed: `packages/ui/src/features/shell/{section-screens.tsx,section-list.ts,nav-rail.tsx,user-menu.tsx}`, `packages/ui/src/features/schedules/{schedule-screen,schedules-screen}.tsx` (из `apps/web/src/features/schedules/`), `packages/ui/src/{app-platform,page-header,thread-notice}.tsx`, `packages/ui/src/{index.ts,testing/app-platform.tsx}`, `packages/ui/.oxlintrc.json`, `packages/client/src/shell-route.ts`; `apps/desktop/src/renderer/{app-platform.tsx,tab-row.tsx,window-tabs.ts,window-tabs.test.ts}`; `apps/web/src/features/shell/{section-screens.tsx,web-app-platform.tsx,use-leave-guard-history.ts}`, `apps/web/src/features/space/item-page-loading.tsx`, `apps/web/src/features/apps/app-page.tsx`, `apps/web/src/test/int/schedules-search-memory-schedules.int.test.tsx`.

### Phase 4: Вход MCP и секция подключений
**Purpose**: путь входа через браузер принимает и карточку беседы, и сервер без беседы; секция подключений общая для клиентов, а ожидание и исход переживают закрытие страницы.
**Depends on**: Phase 1
**Parallel with**: Phase 3, Phase 5
**Change Category**: state-change, boundary-change

#### Patterns
- docs/code-system/patterns/app-platform.md — `useMcpSignIn` с двумя видами цели
- docs/code-system/patterns/shell-store.md — состояние входа по серверам в сторе подключений

#### Work Items
- [x] 1. Цель входа имеет два вида, отмена принимает цель вместо решения; мост, главный процесс и карточка в обоих клиентах перешли на новую форму, старой не осталось — covers DD KD-7, DD desktop §Вход MCP без беседы
- [x] 2. Главный процесс различает ожидания карточек по решению, а «Моего доступа» — по серверу, и сам добавляет сотрудника открытого профиля. Отмена, обрыв связи и конец сессии закрывают ожидание с исходом `cancelled` — covers DD §Flow 3, DD desktop §Вход MCP без беседы («Ожидание», «Адрес `/desktop/connect`»)
- [x] 3. Закрытие вкладки беседы отменяет только вход её карточки. Вход из «Моего доступа» переживает закрытие и смену вкладок — covers UXRD «Подключение аккаунта MCP» п. 5, DD KD-6
- [x] 4. Страница Web `/desktop/connect` для цели «сервер» сверяет сотрудника и только затем начинает подключение без решения; без сессии ведёт на вход и продолжает после него; фрагмент адреса проверяется схемой — covers DC-3, DD §Security Considerations, DD desktop §Вход MCP без беседы
- [x] 5. Страница Web `/account` передаёт исход начатого в Desktop входа на локальный адрес и у себя его не показывает; отказ без имени сервера передаётся для обеих целей. Передача стоит в Web вне секции подключений, поэтому секция переезжает без неё — covers DD §Contract Definitions («Отказ без имени сервера»), DD desktop §Вход MCP без беседы
- [x] 6. Стор подключений хранит для каждого сервера ожидание и непоказанный исход; чтение списка их не меняет, конец сессии и новый вход убирают, удачный вход из карточки снимает прежний отказ того же сервера — covers DD KD-6, DD §Contract Definitions («Стор подключений MCP»), DC-2
- [x] 7. Секция подключений и её тексты из каталога «Моего доступа» живут в `ui`; запросы и сам стор уже в `client`. Web показывает исход из адреса, Desktop — из стора, одинаково: уведомление или ошибка под строкой, фокус на строке; показанная ошибка лежит в секции — covers DD KD-6, DD §Flow 3, DD §Contract Definitions («Показанная ошибка»)
- [x] 8. В Desktop строка ждёт с «Отмена» и её доступным именем, остальные строки доступны; отмена возвращает прежнее состояние и фокус на кнопку подключения — covers AC-39.1, UXRD SC-05, S-8, MC-3
- [x] 9. Исход выводит окно вперёд и ведёт в «Мой доступ» через вопрос о правке; после «Остаться» секция показывает исход, когда её откроют. Адрес с сервером ведёт фокус в его строку — covers DC-4, AC-40.4, DD §Flow 3 («Правка на другом экране»), DD §Flow 1 («Тот же экран»), UXRD «Подключение аккаунта MCP»

#### Proof Obligations
- DC-3 — `unit` — turns red when при другом сотруднике в браузере открывается адрес подключения вместо исхода `failed`
- Передача исхода — `unit`, строки: удачный и неудачный вход сервера, отказ без имени сервера для карточки и для сервера, чужой сервер — turns red when исход из `/account` не уходит в Desktop или уходит исход другого входа
- DC-2, DC-4 — `unit`, строки: два ожидания и исход одного, отказ и чтение списка, отказ и удачный вход из карточки, конец сессии — turns red when исход одного сервера снимает ожидание другого или ошибка пропадает после чтения списка

#### Operational Verification
- **Desktop**: вход из карточки беседы проходит до конца и отменяется, как до фазы; закрытие вкладки беседы снимает ожидание карточки. Секцию в Desktop проверяет фаза 8: до неё `/account` открывается в браузере.
- **Web**: вход из карточки; «Мой доступ» — вход удачный и неудачный, отказ без имени сервера над списком, личный токен, отключение, адрес с сервером.

#### Investigation Notes
- Передача исхода в Desktop стоит в `WebAppPlatform` (`useDesktopConnectReturn`), одна на беседу и `/account`: она снимает исход с адреса раньше экранов. Если карточка успела закрыться, API возвращает её вход на `/account` с именем сервера, и страница отдаёт Desktop и такой исход.
- Фазе 8: в Desktop сервер из адреса и исход из стора секция разбирает сама, отдельного кода не нужно. `ConnectionsSection` уйдёт из входа `ui` вместе со страницей; `focusShellTarget` ставит фокус на заголовок, а секция кадром позже — на строку.
- Исправлен `focusShellTarget`: после смены экрана он забирал фокус у строки, если беседу выбрали меньше пяти секунд назад. Теперь новый фокус останавливает поиск цели.
- Секция в Desktop проверена во временной сборке, где путь `/account` показывает одну секцию: два ожидания, отказ, отмена, закрытые вкладки, другой сотрудник, вход без сессии, «Остаться», обрыв связи, конец сессии. Фаза 8 повторяет проверку на настоящей странице.

Files changed: `packages/client/src/{mcp-connect,mcp-connections,mcp-connections.test,mcp-api}.ts`; `packages/ui/src/{app-platform.tsx,connect-card.tsx,focus.ts,index.ts}`, `packages/ui/src/features/account/connections-section{,.test}.tsx`, `packages/ui/src/features/chat/cards/connect-card.tsx`, `packages/ui/src/translations/{en,ru}/account.json`; `apps/web/src/app/desktop/connect/page.tsx`, `apps/web/src/features/account/{account-screen.tsx,connect-return.ts,desktop-connect.ts,desktop-connect.test.ts}`, `apps/web/src/features/shell/{web-app-platform,web-mcp-connect}.tsx`, `apps/web/src/i18n/{catalog.ts,translations/{en,ru}/account.json}`, удалён `apps/web/src/test/shell-services.tsx`; `apps/desktop/src/main/{bridge,desktop,mcp-connect}.ts`, `apps/desktop/src/preload/index.ts`, `apps/desktop/src/shared/desktop.ts`, `apps/desktop/src/renderer/{app-platform.tsx,mcp-connect.ts}`.

### Phase 5: Библиотека — поля, форма записи и плагины
**Purpose**: самые большие куски Библиотеки, на которых стоит страница записи, лежат в `ui` до переноса самих страниц (около 5 тысяч строк).
**Depends on**: Phase 1, Phase 2
**Parallel with**: Phase 3, Phase 4

#### Patterns
- docs/code-system/patterns/library-record.md — запись Библиотеки
- docs/code-system/patterns/read-on-open.md — страница плагина

#### Work Items
- [x] 1. Поля агента и скилла, скрипт агента и причина отказа его схемы, панель сохранения, форма записи, диалоги и страница плагина живут в `ui`; Библиотека и панель администратора Web берут их оттуда. Поле выбора агента, действия записи и скелетон записи уже общие. Переходы, которые могут увести от правки, идут через `leaveTo` — covers DD KD-1, DD KD-5, DD §Building-block Inventory («Экраны разделов»)
- [x] 2. Страница плагина перечитывается после возврата связи, правка на ней остаётся — covers DD §Данные после разрыва связи, UXRD S-5
- [x] 3. Удаление плагина с его страницы заменяет её списком — covers DD §Возможности приложения («Удаление записи»)

#### Operational Verification
- **Web**: форма агента и скилла со всеми полями, скрипт, страница плагина с созданием, правкой и возвратом версии, системная запись в панели администратора.

#### Investigation Notes
- «Отмена» новой системной записи теперь идёт через `leaveTo`: с введённым текстом она задаёт вопрос о правке, раньше уходила молча.
- Замена записи истории после удаления сделана в общем `DeleteRecordDialog`, поэтому действует для всех записей и приложений: фазам 6 и 7 повторять не нужно.
- Перечитывание после возврата связи стоит внутри `PluginPage`; фаза 6 на уровне страницы записи второго для плагина не добавляет.
- Фаза 6 убирает из входа `ui` экспорты, нужные только `deep-agent-card`, `record-page`, `library-card` и списку. Для неё же: в тестах `ui` вместо `recordDetail` из Web — `recordSummary` и `RecordDetailSchema`.
- Проверено в Web на заглушке (en, ru): формы агента и скилла, скрипт, плагин (создание, выпуск, откат, удаление и «Назад», перечитывание), системные записи. knip называет лишним `apps/web/src/test/shell-services.tsx` — его потребитель переехал в фазе 4.

Files changed: `apps/web/src/features/library/{agent-fields,agent-script,save-panel,record-editor,use-record-form,use-held-record,editor-header,script-schema-reason}` и `plugins/{plugin-dialogs,plugin-page}` → `packages/ui/src/features/library/` (с тестами); `packages/ui/src/features/library/delete-record-dialog.tsx`, `packages/ui/src/index.ts`; `apps/web/src/features/library/{deep-agent-card,record-page,library-card,library-screen}.tsx`, `apps/web/src/features/admin/library/{system-record-page,library-section}.tsx`, `apps/web/src/test/intl.tsx`, `apps/web/src/test/int/custom-agents-web.int.test.tsx`.

### Phase 6: Библиотека в Desktop
**Purpose**: сотрудник работает с агентами, скиллами, плагинами, памятью и обучением агента в окне Desktop.
**Depends on**: Phase 3, Phase 5
**Parallel with**: Phase 7, Phase 8

#### Patterns
- docs/code-system/patterns/page-container.md, docs/code-system/patterns/read-on-open.md — список, страница записи, память
- docs/code-system/patterns/library-record.md — запись Библиотеки

#### Work Items
- [x] 1. Список, страница записи, страница новой записи, карточка глубокого агента и память агента живут в `ui`, их строки стоят в карте экранов; панель администратора берёт нужное оттуда. Переходы, которые могут увести от правки, идут через `leaveTo` — covers AC-35.1, DD KD-1, DD KD-5
- [x] 2. Блок обучения на странице агента показывает ход, результат и память одинаково в обоих клиентах. Блок и переключатель самообучения страница берёт из слотов оболочки `ShellServices.slots`: импорт обучения Библиотеке запрещён — covers AC-35.2, DD §Architecture («Порядок областей»)
- [x] 3. Сохранённая новая запись меняет адрес вкладки на месте, переименование меняет имя вкладки, удаление закрывает вкладку или делает её списком — covers UXRD «Вкладки и возврат», DD §Возможности приложения («Удаление записи»)
- [x] 4. После возврата связи список, запись с блоком обучения и память перечитываются. При правке запись не перечитывается, введённое и версия прежние, сохранение поверх чужого изменения даёт обычный конфликт — covers DD §Данные после разрыва связи, AC-01.3, UXRD S-5, S-6
- [x] 5. Правка записи в Desktop удерживает переход, вкладку, выход и закрытие окна; «Уйти» сразу выполняет действие и на новой записи — covers DC-6 (Desktop), DD §Flow 1, UXRD «Уход с несохранённой правкой», SC-07, SC-08

#### Proof Obligations
- AC-01.3, правка при возврате связи — `unit`, строки: с правкой, без правки — turns red when чтение записи стирает правку или меняет версию, с которой она сохраняется

#### Operational Verification
- **Desktop**: создать, изменить, скопировать, открыть коллеге, вернуть версию и удалить запись — Web показывает то же; запустить обучение; «Уйти» с новой записи; закрытие окна с правкой; «Открыть в панели» с правкой открывает браузер без вопроса (DC-5).
- **Web**: список, запись, новая запись, системная запись в панели администратора открываются.

#### Investigation Notes
- Перечитывание записи после возврата связи теперь одно, в `RecordPage`: для всех видов и для экрана ошибки чтения. Из `PluginPage` оно убрано.
- Форма записи принимает перечитанную запись действием `reread` в `use-record-form.ts`. С правкой, при сохранении и в конфликте она его пропускает, ответ старше последнего сохранения — тоже. Карточка глубокого агента и открытый скрипт или окно скиллов ждут закрытия окна.
- `RecordPlaceholder` переехал из `apps/web/src/components/admin-header.tsx` в `packages/ui/src/record-placeholder.tsx`: его берёт страница памяти в панели. `docs/features/enterprise-access/design-admin.md` называет прежний путь.
- `BLANK_SKILL` и `blankAgent` остались во входе `ui`: их берёт системная запись в панели администратора.
- Уведомление «создано» внизу справа несколько секунд закрывает кнопку «Сохранить», в Web и раньше. Не исправлялось.

Files changed: `apps/web/src/features/library/{library-screen,library-card,record-page,deep-agent-card,memory/memory-page}.tsx` → `packages/ui/src/features/library/`, `apps/web/src/components/admin-header.tsx` → `packages/ui/src/record-placeholder.tsx`; `packages/ui/src/features/library/{use-library-list-read.ts,use-record-form.ts,use-record-form.test.ts,record-editor.tsx,plugin-page.tsx,agent-fields.tsx}`, `packages/ui/src/features/training/training-block.tsx`, `packages/ui/src/features/shell/section-screens.tsx`, `packages/ui/src/index.ts`; `apps/web/src/features/shell/section-screens.tsx`, `apps/web/src/features/admin/{library/library-section,library/system-record-page,roles/role-page,servers/server-page,sign-in/provider-page,users/user-page}.tsx`, `apps/web/src/test/int/memory-hygiene-web.int.test.tsx`.

### Phase 7: Приложение, Space и «Задачи» в Desktop
**Purpose**: сотрудник находит и открывает в Desktop документы, файлы, картинки и приложения и ведёт свои задачи списком, на доске и на экране задачи.
**Depends on**: Phase 1, Phase 2, Phase 3
**Parallel with**: Phase 6, Phase 8

#### Patterns
- docs/code-system/patterns/page-container.md, docs/code-system/patterns/read-on-open.md — списки, доска и страницы элементов
- docs/code-system/patterns/pointer-drag.md — перетаскивание на доске

#### Work Items
- [x] 1. Страница приложения и действия владельца (`app-page.tsx`, `app-owner-actions.tsx`) живут в `ui` и открываются вкладкой; запросы, тексты и само приложение уже общие. Страница берёт `AppView` прямо, поэтому экспортов `AppRead`, `AppRecord` и `LazyAppView` у пакета больше нет. «Исправить в чате» ставит сообщение об ошибке в поле новой беседы Desktop — covers AC-36.2, DD §Порядок постройки
- [x] 2. Список Space, страницы документа и файла, доступ и удаление, их запросы и тексты живут в общих пакетах и открываются вкладкой; «Открыть страницу» у документа беседы ведёт туда же. Переход со страницы документа с правкой идёт через `leaveTo` — covers AC-36.1, AC-40.1, DD KD-5
- [x] 3. Фильтр Space лежит в адресе вкладки: переживает уход на другую вкладку и вход после истёкшей сессии — covers DD KD-3, DC-1, AC-26.4
- [x] 4. После возврата связи перечитываются список, страница файла, документ без беседы и страница приложения; список с открытой следующей порцией не перечитывается — covers DD §Данные после разрыва связи
- [x] 5. «Скачать» и PDF в Desktop работают через системный диалог и отдельное окно, удалённый элемент уступает вкладку списку, закрытый показывает «не найдено» — covers UXRD «Файлы», S-3, DD §Возможности приложения («Удаление записи»)
- [x] 6. Список, доска с колонками и перетаскиванием и экран задачи живут в `ui` вместе с тестами и открываются вкладкой; запросы, тексты, карточки и формы задачи уже общие. Поручение агенту открывает беседу во вкладке Desktop — covers AC-38.1
- [x] 7. Метка из адреса применяется и к уже открытому списку, затем убирается заменой адреса; второй вкладки «Задач» не появляется — covers DD §Возможности приложения («Метка „Задач“»), DD KD-3
- [x] 8. Список и экран задачи по-прежнему перечитываются после возврата связи; удалённая подзадача ведёт к родительской, задача — к списку — covers DD §Данные после разрыва связи, UXRD «Вкладки и возврат»

#### Operational Verification
- **Desktop**: каждый вид элемента из Space, фильтр после смены вкладки, поделиться, скачать, удалить; данные и возврат версии приложения совпадают с Web; «Исправить в чате».
- **Desktop**: сессия завершена на сервере на Space с фильтром — вход того же сотрудника открывает одну вкладку с тем же фильтром (DC-1), вход другого — чат.
- **Desktop**: создать задачу, сменить статус на доске, поручить агенту — Web показывает тот же статус, беседа открыта вкладкой; метка с экрана задачи при открытом списке; подзадача, срок, комментарий.
- **Web**: Space, документ, файл, приложение, список задач, доска и экран задачи открываются.

#### Investigation Notes
- Документ без беседы перечитывается после возврата связи и под несохранённой правкой, как документ живой беседы. Правка и её версия остаются, а сохранение поверх чужого изменения предлагает обычный выбор текста.
- Удаление элемента и задачи ведёт к списку заменой адреса. В Web страница удалённого больше не остаётся в истории, в Desktop её вкладка не показывает «не найдено».
- У `DocumentPlatform` нет `leave`: уход задаёт страница через `onLeave`. `shellDocument` вторым аргументом принимает логгер. Это важно части `workspace`.
- «Открыть беседу» в уведомлении о поручении идёт через `leaveTo`: уведомление переживает экран задачи, а на новом может быть правка. Такая же кнопка «Открыть» в `schedule-dialog.tsx` пока вызывает `navigate` без вопроса о правке.
- Проверено на подставном сервере: данные Desktop и Web сравнивались через него, системный диалог сохранения и вход в браузере перехвачены.

Files changed: `apps/web/src/features/apps/{app-page,app-owner-actions}.tsx` → `packages/ui/src/features/apps/`; `apps/web/src/features/space/*.tsx` → `packages/ui/src/features/space/`, `space-api.ts` → `packages/client/src/`; `apps/web/src/features/tracker/{board-columns,board-columns.test,use-board-drag}.ts` и `{task-board,task-list,task-screen,tasks-screen}.tsx` → `packages/ui/src/features/tracker/`; `apps/web/src/hooks/use-space-filter.ts` → `packages/ui/src/lib/shell/`; `apps/web/src/i18n/translations/{en,ru}/space.json` → `packages/ui/src/translations/{en,ru}/`; `packages/client/src/index.ts`; `packages/ui/src/{index,translations}.ts`, `packages/ui/src/documents/{conversation-documents,document-platform,document-versions,document-view}.tsx`, `packages/ui/src/features/chat/comments/use-comments.ts`, `packages/ui/src/features/shell/{section-screens,shell-document}.tsx`, `packages/ui/src/features/tracker/delegate-dialog.tsx`; `apps/web/src/features/shell/{section-screens,web-app-platform}.tsx`, `apps/web/src/i18n/catalog.ts`; `apps/desktop/src/renderer/app-platform.tsx`.

### Phase 8: «Мой доступ» в Desktop
**Purpose**: сотрудник управляет в Desktop подключениями, памятью, паролем, темой, языком и уведомлениями.
**Depends on**: Phase 3, Phase 4
**Parallel with**: Phase 6, Phase 7
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/web-api-client.md — запросы учётной записи в `client`
- docs/code-system/patterns/read-on-open.md — модели и память
- docs/code-system/patterns/app-platform.md — поля `applyLanguage` и `applyTheme`

#### Work Items
- [x] 1. Страница с моделями и квотами, личной памятью, паролем, темой, языком и уведомлениями, их запросы и тексты живут в общих пакетах; строка `/account` стоит в карте экранов. Якорь ведёт фокус в секцию и на уже открытой странице — covers AC-39.3, DD KD-1, DD §Flow 1 («Тот же экран»), UXRD «Откуда открываются разделы»
- [x] 2. Выбор темы красит экран сразу и возвращает прежнюю тему при отказе, выбор языка меняет тексты всего окна без перезапуска; в Web оба работают как раньше. В Desktop тему применяет `chooseTheme` из `window-storage.ts`, а обе возможности обновляют и сотрудника, которого держит окно (`workspace.user` в `main.tsx`), иначе следующая перерисовка вернёт прежнее — covers AC-39.2, DD §Возможности приложения («Язык и тема»), DD §Contract Definitions (`applyLanguage`, `applyTheme`), UXRD S-12
- [x] 3. В Desktop секция «Уведомления» показывает только выбор уровня и тест. Тест идёт одним путём — через показ уведомления приложением; ничего не отправляющая заглушка теста в сторе уведомлений Desktop удалена. Нажатие ведёт в секцию «Уведомления» — covers AC-39.4, DD §Flow 4, UXRD SC-06, S-9 – S-11, MC-2
- [x] 4. Модели и личная память перечитываются после возврата связи — covers DD §Данные после разрыва связи
- [x] 5. Нажатие на уведомление Windows о подключении и «Подключения» в меню поля открывают «Мой доступ» во вкладке — covers AC-40.1, AC-40.4

#### Proof Obligations
- AC-39.4 — `unit` — turns red when отклонённый показ уведомления выглядит как успех

#### Operational Verification
- **Desktop, вход MCP**: два сервера сразу — исход одного не трогает другой (DC-2); в браузере другой сотрудник — страница поставщика не открылась, под строкой ошибка (DC-3); отказ при правке на другом экране, «Остаться», затем «Мой доступ» — ошибка под строкой остаётся после чтения (DC-4); отмена; закрытие вкладки «Мой доступ» не прерывает вход.
- **Desktop**: тема, язык, уровень, пароль, удалённая запись памяти — Web показывает то же; тестовое уведомление и нажатие на него, проверять в установленной сборке.
- **Web**: каждая секция, смена языка и темы, Web Push и его тест; оформление в панели администратора.

#### Investigation Notes
- Тест уведомления: `sendTest` в сторе уведомлений стал необязательным. Стор Web шлёт через Web Push, у стора Desktop метода нет, и секция показывает уведомление через `notifications.show` приложения.
- `applyTheme` в Desktop меняет только сотрудника окна; красит `chooseTheme` из эффекта в `main.tsx`. Перекраску без анимации цвета (`paintTheme` в `ui`) теперь делят Web и Desktop.
- После возврата связи Desktop обновляет и стор сотрудника: иначе язык, выбранный в Web, менял тексты окна, а отмеченным в «Моём доступе» оставался прежний.
- Повторный выбор «Тема: …» в меню аккаунта на открытой странице сам ставит фокус на карточку темы. Это правка меню, а не страницы, поэтому работает в обоих клиентах.
- Настоящее уведомление Windows и нажатие на него не проверены: в пробном запуске показ перехвачен. Это остаётся проверке установленной сборки (AC-39.4).

Files changed: `packages/client/src/user-api.ts`; `packages/contracts/src/testing.ts`; `packages/ui/src/{app-platform,password-field,theme-picker,test-support}.tsx`, `packages/ui/src/{index,theme-change}.ts`, `packages/ui/src/testing/app-platform.tsx`, `packages/ui/src/lib/shell/notifications.ts`, `packages/ui/src/features/account/{account-screen,language-section,models-section,notifications-section,password-section,theme-section,my-memory-table}.tsx` (с тестами пяти секций), `packages/ui/src/features/shell/{section-screens,user-menu}.tsx`, `packages/ui/src/translations/{en,ru}/account.json`; `apps/web/eslint.config.mjs`, `apps/web/src/components/secret-field.tsx`, `apps/web/src/features/admin/{appearance-section,users/account-dialog,users/reset-password-dialog}.tsx`, `apps/web/src/features/auth/{auth-api.ts,login-form.tsx}`, `apps/web/src/features/shell/{section-screens,web-app-platform}.tsx`, `apps/web/src/i18n/catalog.ts` (и удалены `translations/{en,ru}/account.json`), `apps/web/src/lib/theme.ts`, `apps/web/src/lib/shell/notifications-store{,.test}.ts`, `apps/web/src/test/fixtures.ts`, `apps/web/src/test/int/model-providers-web.int.test.tsx`; `apps/desktop/src/renderer/{app-platform.tsx,app-platform.test.tsx,desktop-shell.tsx,main.tsx,notifications.ts,tab-row.test.tsx,window-storage.ts,workspace.ts}`.

### Phase 9: Quality Assurance
**Purpose**: доказано, что разделы в двух клиентах одинаковы, а лишнего кода и устаревших описаний не осталось.
**Depends on**: Phase 6, Phase 7, Phase 8

#### Work Items
- [x] 1. Каждый экран из [таблицы UXRD](../uxrd-sections.md) открыт рядом в двух клиентах с одинаковыми действиями при 1280, 900 и 360 px, в обеих темах и на обоих языках. Найдены только отличия из списка NFR-04, остальные исправлены — covers NFR-04, DD §Порядок постройки (шаг 4), UXRD §Accessibility, §Responsive Behavior
- [x] 2. Все переходы FR-40 пройдены в Desktop: полоса, меню аккаунта, палитра, меню поля, карточки, шапка и панель беседы, «Что нового», ссылки из текста, уведомления — covers AC-40.1 – AC-40.4, DD §Flow 1
- [x] 3. В Web нет кода, текстов и правил линтера без потребителя, у пакета `ui` нет экспортов, которых не берёт ни одно приложение, а `CLAUDE.md` Web описывает новое место экранов — covers DD §Порядок постройки (шаг 4)
- [x] 4. **technical-designer** обновляет в code system `packages/web.md`, `shell-route.md`, `interface-text.md`, `app-platform.md` и `read-on-open.md` (чтение после возврата связи), а в DD desktop приводит к построенному строку `opensHere` таблицы возможностей, описание `SectionScreen`, «Границу с частью `sections`» и каждое место, где разделы открываются в браузере — covers DD §Порядок постройки (шаг 4)

#### Operational Verification
- Записан результат по каждому экрану: ширина, тема, найденные отличия и их исход.
- Руками в обоих клиентах: фокус после закрытия вкладки, «Назад» с правкой, удаление записи с правкой и «Назад», щелчок колесом и Ctrl+щелчок, смена языка и темы, обрыв и возврат связи с правкой на экране.
- Истёкшая сессия на странице записи и на Space: тот же сотрудник возвращается на неё, в том числе после перезапуска Desktop, другой видит чат (AC-26.4, AC-26.5).

#### Investigation Notes
- 33 экрана сверены скриптом на подставном сервере: 1280, 900 и 360 px, две темы, два языка, всего 396 пар. Остались отличия из NFR-04: строка вкладок над страницей при 360 px, «Подключить» кнопкой вместо ссылки и блок уведомлений в «Моём доступе». Сравнивать нужно при одном масштабе экрана, иначе размеры расходятся на 1 px.
- Поздний ответ на создание или удаление больше не уводит с экрана, на который сотрудник уже перешёл: переход идёт через `useFollowUp`. В чате так же ведёт себя `useOpenBranch` после ответа о ветке, он не менялся.
- Исход входа MCP из карточки и из «Моего доступа» уходит в Desktop, только если в браузере вошёл тот же сотрудник. Иначе его показывает страница, а ожидание в Desktop сотрудник отменяет сам.
- Адрес возврата после истёкшей сессии Chromium пишет на диск с задержкой: обычное закрытие окна его сохраняет, принудительное завершение процесса — нет.
- В `ui` остались экспорты, которые берут только тесты приложений (например, `Thread`, `UserMenu`, `ShellActions`). Они были до этой части.

Files changed: `apps/desktop/src/main/{desktop,mcp-connect}.ts`; `apps/desktop/src/renderer/{main.tsx,mcp-connect.ts,window-tabs.test.ts}`; `apps/web/{CLAUDE.md,eslint.config.mjs}`; `apps/web/src/app/desktop/connect/page.tsx`; `apps/web/src/instrumentation-client.ts`; `apps/web/src/features/account/desktop-connect.ts` (с тестом); `apps/web/src/features/shell/{section-screens,web-app-platform,web-mcp-connect,use-leave-guard-history.test}.tsx`; `apps/web/src/test/int/custom-agents-web.int.test.tsx`; `packages/client/src/mcp-connect.ts`; `packages/ui/package.json`; `packages/ui/src/{index.ts,toaster.tsx}`; `packages/ui/src/documents/{document-platform,document-view}.tsx`; `packages/ui/src/features/account/connections-section.tsx`; `packages/ui/src/features/chat/comments/use-comments.ts`; `packages/ui/src/features/library/{agent-script,deep-agent-card,delete-record-dialog,plugin-dialogs,record-editor}.tsx`, `use-record-form.test.ts`; `packages/ui/src/features/schedules/{schedule-dialog,schedule-screen}.tsx`; `packages/ui/src/features/space/file-page.tsx`; `packages/ui/src/features/tracker/task-screen.tsx`; `packages/ui/src/features/training/training-block.tsx`; `packages/ui/src/lib/shell/{use-follow-up,use-reload-on-reconnect}.ts`

## Notes

### Перед фазой 1

Часть `desktop` построена, открыта только проверка установщика Windows. Поэтому уже верно:

- карточки, формы и тела расписания, задачи, приложения и обучения лежат в `ui`, запросы Библиотеки, задач, расписаний, приложений и подключений — в `client`. В `ui` есть и части Библиотеки: поле выбора агента, действия записи, скелетон записи, диалог удаления, правила записи и тексты ошибок. Второй раз их не переносят;
- об уходе с правкой спрашивает `leaveTo` после ответа `opensHere`, а полная ссылка из текста в Desktop идёт через `openLink` в его `app-platform.tsx`;
- вход после 401 открывает вкладку по сохранённому полному адресу, если правило вкладок его знает;
- тему окна Desktop держит `window-storage.ts`, режим вида — `next-themes`;
- контекст возможностей описан в [app-platform.md](../../../code-system/patterns/app-platform.md).

### Общие файлы параллельных фаз

Параллельные фазы этой части идут в одном дереве. Правки в общих файлах — независимые строки. Исполнитель меняет только свои строки и перечитывает файл перед правкой.

| Группа | Файл | Фазы |
|---|---|---|
| I | `packages/ui/src/index.ts` | 1, 2 |
| II | `packages/ui/src/index.ts` | 3, 4, 5 |
| II | `apps/desktop/src/renderer/app-platform.tsx` | 3 (карта, имя вкладки), 4 (исход входа) |
| III | карта экранов в `ui` и её пара `apps/web/src/features/shell/section-screens.tsx` | 6, 7, 8 |
| III | `packages/ui/src/index.ts` | 6, 7, 8 |
| III | `packages/client/src/index.ts` | 7, 8 |
| III | `apps/web/src/i18n/catalog.ts` | 7 (Space), 8 («Мой доступ») |

`catalog.ts` меняют ещё фазы 2 и 4, каждая в своей группе одна. Новую область в `packages/ui/src/translations.ts` заводит только фаза 7 — для Space. Правила областей в `apps/web/eslint.config.mjs` и `apps/web/CLAUDE.md` чистит только фаза 9: пустая область линтеру не мешает.

### Рядом с частью `workspace`

Части строятся одновременно, каждая в своём дереве git (worktree). Файлы одной не видны другой до коммита, поэтому порядок такой:

- оба дерева создаются от коммита части `desktop`. Этого плана в git нет: исполнитель читает и отмечает его в основном дереве, по полному пути;
- `sections` коммитится первой и ничего от `workspace` не ждёт. Клиентские фазы `workspace` начинаются с её коммита и берут из него оболочку, карту экранов, правило вкладок и форму доступа;
- `sections` работает на своей копии базы разработки: фаза 1 [плана `workspace`](../workspace/20261229-feature-workspace-projects.md#phase-1-данные-проекта-и-общие-контракты) пересоздаёт схему основной, а сервер с прежними миграциями на такой базе не запускается;
- серверы двух деревьев не занимают одни и те же порты.

### Проверки

- **В конце группы, один раз на всю группу**: проверка типов и линтер затронутых пакетов, сборка Web и Desktop, короткий запуск по Operational Verification её фаз. Исполнитель фазы тяжёлых команд сам не запускает, пока соседние фазы пишут код.
- **Одна тяжёлая команда за раз** на компьютере, оба дерева вместе.
- Фаза 1 воспроизводит дефект на сборке Web, сделанной до начала группы I, чтобы фаза 2 её не ломала.
- Проверка «Web» в фазах — короткое открытие названных экранов. Сравнения до и после нет, полная сверка — фаза 9.
- **Тесты во время фаз не запускаются.** Модульные тесты переезжают вместе с кодом, новые пишутся в своей фазе, все они проходят проверку типов. Интеграционные тесты и verify остаются в `apps/web`; фаза, которая ломает их импорт или ожидание, находит их поиском и правит у себя.
- **После фазы 9**: один прогон тестов части, исправления, затем один коммит части и push. Интеграционные наборы, E2E и verify локально не идут, их запускает CI. Pull request один, в конце фичи.

### Правила переноса

- Файлы переезжают через `git mv` без изменения вида. Меняются импорты, переход, параметры адреса и хуки текста. Поведение меняют только пункты, которые это называют.
- Переход перенесённого экрана, который может увести от несохранённой правки, идёт через `leaveTo`. Остальные берут `navigate` из возможностей приложения.
- Вход пакета `ui` отдаёт только то, что импортирует приложение. Экспорт, которым пользовалась одна переехавшая страница, фаза убирает.
- После фазы в Web нет ни копии, ни файла, который только пересылает импорт в пакет. Обёртки, которые нужны одной панели администратора, остаются.
- Проверка типов `ui` не замечает отсутствующий ключ перевода. После переноса каталога собранный каталог Web на обоих языках совпадает с прежним, иначе экран покажет ключ вместо слова.
- Параметры адреса читает только экран раздела. Чтение в самой оболочке при `cacheComponents` потребовало бы `Suspense` у каждой страницы Web.

### Запуск и сборка

Команды — в [плане 1 части `desktop`](../desktop/20261227-feature-desktop-app.md#запуск-и-поставка).
