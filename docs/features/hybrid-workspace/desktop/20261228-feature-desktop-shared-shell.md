---
feature: hybrid-workspace
part: desktop
design: design-desktop.md
plan: 3 of 3
depends-on: 20261228-feature-desktop-chat.md
temporary: true
---

# Work Plan: Гибридное рабочее пространство — desktop, общая оболочка чата

## Snapshot

**Overview.** План даёт сотруднику в Desktop весь чат Web (FR-28 – FR-34) и заканчивает часть. Порядок фаз повторяет [«Порядок постройки»](../design-desktop.md#порядок-постройки) DD. Сначала уведомления Windows (фаза 1), затем адрес сервера и пересылка API (2–4). Перенос оболочки разрезан снизу вверх по зависимостям кода: каждая фаза оставляет оба клиента рабочими, Web первым переходит на перенесённое (5–10), и только потом Desktop одним шагом меняет свой чат на общий (11–12). После этого идут отчёты и приложения MCP (13), карточки разделов (14–16), первый запуск и личные настройки (17), общая проверка (18). Подход смешанный: перенос идёт слоями, остальное — вертикальными срезами.

«DD» — [design-desktop.md](../design-desktop.md), критерии AC — в [PRD](../prd.md#functional-requirements), DC — в DD §Acceptance Criteria.

- **Двух чатов в Desktop нет ни в одной фазе**: общая оболочка подключается и собственный чат удаляется в одной фазе 11. До неё окно работает на нынешнем чате.
- **Проверки в работающих приложениях**: фазы 1, 4, 11 – 18 заканчиваются проверкой в Desktop, а изменённые экраны сравнивают с Web рядом. Фазы 2 и 5–10 заканчиваются проверкой, что Web не изменился, а Desktop запускается и отвечает. Фаза 3 меняет только Desktop. Темп (решение владельца 2026-12-29): в фазах 11 – 17 проверка, что Web не изменился, — короткий запуск затронутых экранов без сравнения до и после. Полное сравнение Web до и после переноса делается один раз в конце фазы 10 и покрывает фазы 5–10, сравнение двух клиентов рядом целиком — в фазе 18. Проверки «Рядом в двух клиентах» новых функций Desktop остаются в своих фазах: они доказывают, что функции работают.
- **Design items no phase covers**:
  - DD §Подключение следующих частей, `installationId` и данные плагина из §Data Model, проверки расширений из §Testing — следующие части фичи.
  - Состояние и ширина меню проекта в личном профиле (DD §Data Model) — часть `workspace`.
  - Экраны разделов внутри окна (DD §Граница с частью `sections`) — часть `sections`. До неё переходы к разделам открывают браузер.
  - DD §Вход MCP без беседы (из «Моего доступа») — часть `sections`; здесь вход MCP идёт только из карточки в беседе.
  - DD §Вход через системный браузер, маршруты входа и таблицы входа, AC-25.1 – AC-27.3, кроме AC-26.4 и AC-26.5 (фаза 12), — построены планом 1; фаза 18 проверяет их снова на новом окне.

## Implementation Phases

### Phase 1: Уведомления Windows и отметка внимания
**Purpose**: пока Desktop открыт, сотрудник узнаёт о событиях бесед, расписаний и подключений MCP от Windows и одним нажатием попадает к ним.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/service-worker.md — service worker и Web Push остаются в Web
- DD KD-6 и Building-block Inventory («Возможности приложения», новый блок) — контекст появляется здесь с возможностями, которые нужны уведомлениям

#### Work Items
- [x] 1. Решение «показывать ли» и тексты — общий код, одна копия. Показать уведомление, закрыть его по ключу, узнать о нажатии и о разрешении он просит у возможностей приложения; Web делает это через `Notification` страницы с прежним поведением, service worker и Web Push остаются в Web — covers DD KD-6, DD §Что где лежит, DD §Building-block Inventory
- [x] 2. Признак «беседа на виду» решает только показ уведомления: в Web видимая вкладка браузера, в Desktop фокус окна. Отметка о прочтении от него не зависит и работает в обоих клиентах, как в Web до этой фазы — covers DD §Уведомления Windows, DC-4
- [x] 3. Главный процесс Desktop показывает и закрывает уведомления Windows по ключу через мост: одно на беседу, если его разрешает уровень; новое событие заменяет прежнее, открытие беседы закрывает его — covers AC-33.1, DC-5, DD §Contract Definitions (`showNotification`, `closeNotification`)
- [x] 4. Отказ расписания и конец подключения MCP дают уведомление с текстом Web; нажатие открывает страницу в системном браузере — covers AC-33.4, DD §Contract Definitions (`openInBrowser`, `onNotificationClick`), DC-6
- [x] 5. Нажатие приходит окну событием с ключом; окно разворачивается и открывает вкладку этой беседы с фокусом в поле — covers AC-33.2, DD §Contract Definitions (`onNotificationClick`, `focusWindow`)
- [x] 6. Число ожидающих стоит в заголовке окна, точка — на значке в панели задач; при выходе точка убирается — covers AC-33.3, DD §Contract Definitions (`setAttention`)
- [x] 7. Windows связывает уведомление с ярлыком приложения; разрешение на уведомления у страницы закрыто, в том числе для главного фрейма — covers DD §Уведомления Windows, DD §Security Considerations («Разрешения»)
- [x] 8. Конец сессии, смена сотрудника и закрытие приложения закрывают все показанные уведомления; показ без действующей сессии отклоняется; освобождённая оболочка уведомлений не показывает — covers DD §Уведомления Windows («Конец сессии»), DD §State Transitions and Invariants, DD §Risks and Mitigation

#### Proof Obligations
- AC-33.1, DC-4 — `unit` — turns red when беседа на виду даёт уведомление либо окно без фокуса его не даёт; тест наблюдает возможность показа, а не подменённый `Notification` страницы
- DC-6 — `unit` — turns red when `openInBrowser` открывает адрес с недопустимой схемой
- DD §Уведомления Windows, конец сессии — `unit` — turns red when после выхода, 401, смены сотрудника или закрытия приложения показанное уведомление остаётся либо `showNotification` без сессии показывает уведомление

#### Operational Verification
- **Установленная сборка Windows** (на `start` уведомления не показательны): агент закончил, ждёт решения и упал при свёрнутом, закрытом другим и активном окне. Показано одно уведомление или ни одного по правилам AC-33.1; нажатие разворачивает окно с этой беседой; значок и заголовок меняются вместе с числом ожидающих. Нажатие мышью на всплывающее уведомление и на ушедшее в центр уведомлений открывает беседу; второе событие беседы заменяет уведомление в центре уведомлений; открытие беседы убирает его оттуда; выход убирает все; после закрытия Desktop его уведомлений в центре уведомлений нет.
- **Desktop**: ответ в беседе активной вкладки при окне без фокуса даёт уведомление и считается прочитанным.
- **Рядом с Web**: одно событие при открытых обоих клиентах — каждый показывает своё, тексты одинаковы.
- **Web не изменился**: уведомление вкладки, push без вкладок, нажатие на оба, отметка на значке сайта. Открытая беседа в скрытой вкладке отмечает новый ответ прочитанным, как до фазы.

#### Investigation Notes
- `Notification` страницы на Windows теряет уведомление после замены или ухода в центр уведомлений, поэтому Desktop показывает его из главного процесса (DD KD-6). Уведомления страницы в Desktop запрещены.
- Проверено в запущенном Desktop с заглушкой сервера, состав уведомлений прочитан у самой Windows: показ по фокусу, замена на экране и в центре уведомлений, закрытие при открытии беседы, выходе, 401, смене сотрудника и закрытии приложения.
- Если процесс Desktop снят принудительно, показанные уведомления остаются в центре уведомлений.
- Проверено в Chrome с заглушкой: уведомления вкладки, замена, нажатие, заголовок и значок сайта. Не проверено: Web Push и вкладка, скрытая на самом деле.
- Для установленной сборки остались: нажатие мышью на экране и в центре уведомлений, вид уведомления, точка на значке, связь с ярлыком.

**Files changed:**
- `packages/client/src/`: `awaiting-count.ts`, `chat-api.ts`, `index.ts`
- `packages/ui/src/`: `app-platform.ts`, `page-title.ts`, `use-attention-notifications.ts`, `index.ts`, `translations/{en,ru}/schedules.json`
- `apps/desktop/src/main/`: `attention-dot.ts`, `desktop.ts`, `desktop.test.ts`, `bridge.ts`, `index.ts`
- `apps/desktop/src/`: `preload/index.ts`, `shared/desktop.ts`, `test-user.ts`
- `apps/desktop/src/renderer/`: `attention.tsx`, `app-platform.ts`, `app-platform.test.tsx`, `use-history.ts`, `workspace.tsx`
- `apps/web/src/features/shell/`: `chat-shell.tsx`, `create-shell-services.ts`, `document-title.tsx`, `web-app-platform.tsx`, `notifications/tab-notifications.ts`, `notifications/use-push-notifications.ts`, `notifications/use-attention-notifications.ts` (удалён), `notifications/use-attention-notifications.test.tsx`
- `apps/web/src/features/`: `agents/awaiting-count.ts` (удалён), `admin/admin-gate.tsx`, `auth/login-layout.tsx`, `chat/threads-api-client.ts`
- `apps/web/src/`: `lib/agent-format.ts`, `lib/shell/shell-services.ts`, `hooks/use-document-title.ts`, `app/not-found.tsx`, `components/page-header.tsx`, `components/thread-notice.tsx`, `i18n/translations/{en,ru}/schedules.json`

### Phase 2: Общий клиент API и живые события
**Purpose**: оба клиента смогут посылать запросы одним кодом с одинаковыми подробностями отказа; на него переходит Web.
**Depends on**: Phase 1
**Parallel with**: Phase 3

#### Patterns
- docs/code-system/patterns/web-api-client.md — ядро запросов, байты файла, разбор отказа

#### Work Items
- [x] 1. `client` запускает свои тесты без браузерного окружения, и CI их выполняет — covers DD §Testing
- [x] 2. Ядро запросов с подробностями отказа, загрузка с ходом отправки, чтение и скачивание файла, живые события со связью между вкладками живут в `client`; Web пользуется только ими — covers DD §Что где лежит, DD §Building-block Inventory («Клиент API»)
- [x] 3. Тесты этого кода и тесты Web на код, который уже лежал в `client`, стоят рядом с ним — covers DD §Testing
- [x] 4. То, что Desktop сейчас берёт из `client`, сохраняет вид: фаза не меняет ни одного файла `apps/desktop` — covers DD §Risks and Mitigation («Перенос ломает чат Web»)

#### Operational Verification
- **Web не изменился**: отправка и потоковый ответ, отказ с причиной, загрузка файла с долей, скачивание, скрытая вкладка дольше пяти секунд и возврат, истёкшая сессия ведёт на вход.

#### Investigation Notes
- `threadsApiClient` переехал в `client` вместе с ядром: на нём стоят чтение и скачивание файлов беседы. Диктор оболочки (`announcer-store`) остался в Web, стор событий просит у него только две фразы о связи.
- Тестовый источник событий отдаёт вход `client/testing`; фикстуры `conversationView` и `threadSummary` переехали в `contracts/testing`.
- Тесты сторов поиска и мест идут через обёртки Web и остались с ними до фазы 7.
- Проверено в Chromium с заглушкой сервера, сборки до и после фазы рядом: результаты одинаковы. Скрытая вкладка имитирована подменой `visibilityState`; интеграционные тесты не запускались.

**Files changed:**
- `packages/client/`: `package.json`, `vitest.config.ts`
- `packages/client/src/`: `api-request.ts`, `threads-api-client.ts`, `live-store.ts`, `tab-relay.ts` (все из Web), `index.ts`, `testing.ts`, `test-setup.ts`
- `packages/client/src/*.test.ts`: `api-request`, `threads-api-client`, `live-store`, `live-store.kinds`, `tab-relay`, `href`, `panel-store`, `thread-transfer`, `feed`, `draft`, `history-groups`, `history-selection`, `model-choice`, `quote`
- `packages/contracts/src/testing.ts`, `pnpm-lock.yaml`, `apps/web/CLAUDE.md`
- `apps/web/src/`: импорты клиента и фикстур в модулях и тестах, `test/fixtures.ts`, `test/live-source.ts`; из `to-feed.test.ts`, `group-threads.test.ts`, `model-choice.test.ts`, `quote.test.ts` ушли тесты кода `client`

### Phase 3: Адрес сервера и пересылка API
**Purpose**: окно Desktop живёт по адресу сервера компании и обращается к API через главный процесс, не получая сессию.
**Depends on**: Phase 1
**Parallel with**: Phase 2
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/auth-boundary.md — фиксированный `Origin` и сессия Desktop
- DD KD-4, ADR-0029 — новый блок «Адрес окна и пересылка API»

#### Work Items
- [x] 1. Окно открывает адрес сервера, а страницу и файлы сборки получает из поставки; остальные пути страницы дают 404 — covers DD KD-4, DD §Граница процессов
- [x] 2. Запрос окна к `/api` уходит на сервер с сессией Desktop; тело, код ответа и поток событий возвращаются как есть, cookie в окно не попадает — covers DD §Граница процессов, DD §Security Considerations («Пересылка на сервер», «Сессия»)
- [x] 3. Запрос вложенной рамки к API, запрос окна к маршрутам главного процесса или к другому узлу и перенаправление сервера отклоняются — covers DD §Security Considerations («Пересылка на сервер», «Вложенные рамки»)
- [x] 4. Политику содержимого, разрешения, переходы и новые окна задаёт главный процесс; внешние рамки остаются закрытыми до фазы 13 — covers DD §Security Considerations, AC-27.1
- [x] 5. Нынешний чат, вход, мост и рамка визуализации работают на новом адресе; потеря связи прерывает запросы окна — covers DD §State Transitions and Invariants

#### Proof Obligations
- DD §Security Considerations, сессия — `unit` — turns red when запрос главного фрейма уходит без cookie Desktop или `Set-Cookie` доходит до окна
- DD §Security Considerations, граница — `unit`, случаи строками таблицы — turns red when проходит запрос рамки к `/api`, окна к `/api/desktop`, `/api/auth/desktop` или другому узлу либо перенаправление
- DC-6 — `unit`, строки к тесту фазы 1 — turns red when `target="_blank"` или `window.open` создают окно либо открывают недопустимую схему

#### Operational Verification
- Desktop на `http://localhost` и на HTTPS-адресе: вход, две вкладки с потоковым ответом, визуализация в ответе, картинка из вложения, обрыв и возврат связи.
- Из консоли окна: запрос к `/api/auth/me` отвечает, `document.cookie` не содержит сессию, запросы к `/api/desktop/…` и к чужому адресу отклонены.

#### Investigation Notes
- Пока вложенная рамка не загрузила свою страницу, Electron называет отправителем её запроса главный фрейм. Поэтому фильтр сверяет ещё и `initiatorOrigin`. Фазе 13 эта проверка нужна для рамок MCP App. Пустую рамку с адресом самого окна он не отличает: в ней работает только код окна.
- Отмену запроса страницей до ответа сервера Electron главному процессу не сообщает: `request.signal` молчит, отменённая загрузка файла доходит до сервера. Фазе 4 подойдёт `webRequest.onErrorOccurred` с `net::ERR_ABORTED`. Начатый поток событий при отмене закрывается.
- Сценарии разрешены только из `/assets/`: иначе файл, который отдаёт API, исполнился бы как код окна.
- После 401 остальные запросы окна прерываются, а новые без сессии получают ошибку сети. Порядок из «Завершения входа» (довести начатые, на новые отвечать 401) строит фаза 12.
- Проверено на заглушке сервера: HTTP, HTTPS с самоподписанным сертификатом и сборка в архиве `asar`. С настоящим API и установщиком не проверено.

**Files changed:**
- `apps/desktop/src/main/`: `window-access.ts`, `desktop.ts`, `index.ts`, `desktop.test.ts`
- `apps/desktop/src/renderer/index.html`

### Phase 4: Нынешний чат Desktop на общем клиенте
**Purpose**: Desktop показывает ту же причину отказа, что Web, а мост держит только операции компьютера.
**Depends on**: Phase 2, Phase 3
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/web-api-client.md — общий клиент в окне Desktop

#### Work Items
- [x] 1. Запросы и события нынешнего чата идут общим клиентом; операции и потоки чата, включая временное чтение ожидающих из фазы 1, удалены из моста и главного процесса вместе с тестами — covers DD KD-4, DD §Contract Definitions («Мост»)
- [x] 2. Отклонённая отправка показывает причину сервера, текст остаётся в поле — covers AC-32.3
- [x] 3. Файлы выбирают и сохраняют системные диалоги, загрузка показывает долю отправленного — covers DD §Файлы и ссылки, DD §Contract Definitions (`onUploadProgress`)
- [x] 4. Окно само разбирает ссылку: беседа открывает вкладку, остальное уходит в `openInBrowser`; скопированная ссылка содержит адрес Web — covers DD §Файлы и ссылки
- [x] 5. **technical-designer** обновляет в code system `README.md` (правило об операциях `preload`, роль `client`) и `web-api-client.md` — covers DD KD-4, DD §Порядок постройки (этап 2)

#### Operational Verification
- **Рядом в двух клиентах**: отказ по размеру файла, по модели и по исчерпанной квоте — одинаковый текст причины, набранное на месте.
- Desktop: история, поиск, архив, правка документа, подагент, загрузка и сохранение файла, экспорт и импорт беседы, конец сессии на обычном запросе.

#### Investigation Notes
- Обработчик `protocol.handle` не узнаёт об отмене. Запрос находят по методу и адресу среди тех, что пропустил фильтр: порядок обработки совпадает с порядком `onBeforeRequest` (проверено на 12 одновременных). Отмену сообщает `onErrorOccurred`.
- Ход загрузки страница не видит: `upload.onprogress` через `protocol.handle` не срабатывает. Долю отправленного считает главный процесс по номеру из заголовка `x-upload-id`, до сервера заголовок не доходит.
- Свёрнутое окно Electron называет скрытым, поэтому потоки Desktop не зависят от видимости: иначе уведомления пропали бы.
- В начатой беседе отказ `MODEL_REFUSED` показывает общую строку: так решает общее с Web правило `sendRefusalText`. Причину называют первое сообщение и выбор модели.
- Три теста Web (`agent-platform-web.int`: AC-24.1 и DC-3; `shell.new-chat.int`: UC-9) ломала эта ветка, они исправлены. Web рядом с Desktop не запускали; системные окна выбора и сохранения файла вручную не открывали.

**Files changed:**
- `apps/desktop/src/main/`: `desktop.ts`, `upload.ts`, `window-access.ts`, `bridge.ts`, `desktop.test.ts`; удалены `chat-stream.ts` и его тест
- `apps/desktop/src/shared/desktop.ts`, `apps/desktop/src/preload/index.ts`, `apps/desktop/package.json`, `pnpm-lock.yaml`; удалён `apps/desktop/src/test-user.ts`
- `apps/desktop/src/renderer/`: новые `live.ts`, `library.ts`, `copy-link.ts`; файлы нынешнего чата переведены на общий клиент; `apps/desktop/src/test-live-source.ts`
- `packages/ui/src/`: `send-refusal.ts`, `quota-failure.tsx`, `server-text.tsx`, `formats.ts`, `reply-failure.ts`, `reply-error.tsx`, `conversation-file.tsx`, `translations/`, `index.ts`
- `packages/client/src/`: `api-request.ts`, `composer-files.ts`, `api-error.ts`; `packages/contracts/src/testing.ts`
- `apps/web/src/`: `features/library/library-errors.ts`, `features/account/access-texts.ts`, `features/chat/cards/event-line.tsx`, `features/chat/thread/model-picker.tsx`, `i18n/formats.ts`, `test/fixtures.ts` и импорты
- `docs/code-system/`: `README.md`, `packages/web.md`, `patterns/{web-api-client,service-worker,shell-store}.md`

### Phase 5: Возможности приложения вместо Next.js
**Purpose**: код чата Web больше не зависит от Next.js, поэтому дальше его можно переносить без правок поведения.
**Depends on**: Phase 4

#### Patterns
- docs/code-system/patterns/shell-route.md — путь экрана приходит от приложения
- docs/code-system/patterns/interface-text.md — те же хуки текста, каталоги и провайдер Web прежние (ADR-0020)

#### Work Items
- [x] 1. Контекст возможностей держит все отличия клиентов из таблицы DD, в него входит нынешний `DocumentContext`; Web заполняет его прежним поведением — covers DD §Что где лежит, DD §Building-block Inventory
- [x] 2. Чат, оболочка и модули, которые они делят с разделами, берут путь, переход, ссылку и внешний адрес из контекста, отложенную загрузку — из React — covers DD KD-2, ADR-0028
- [x] 3. Тексты переносимого кода берутся хуками `use-intl` — covers DD §Part (ADR-0020)

#### Operational Verification
- **Web не изменился**: переходы по полосе, меню, ссылкам и «Назад»; вопрос о несохранённых изменениях; новая вкладка браузера по Ctrl+клик; первая загрузка каждого раздела; обновление страницы беседы и ссылки на сообщение; оба языка.

#### Investigation Notes
- На Next.js в оболочке остались только файлы Web: `web-app-platform.tsx`, `section-screens.tsx`, `i18n/locale-sync.tsx`, экраны разделов и `next-themes` в меню пользователя. При переносе эти файлы остаются в `apps/web`.
- `AppPlatformContext` стоит выше `ChatRuntimeProvider`, поэтому `ShellServices` создаёт `ChatShell`. `replaceAddress` в Web пишет состояние `null`: с чужим состоянием маршрутизатор Next.js вернёт старый адрес.
- Ошибка Web, которая была и до этой фазы: в новой записи библиотеки с правками кнопка «Leave without saving» после ссылки или палитры закрывает вопрос, но переход не происходит. После «Назад» уход работает. Не исправлена, чтобы Web не менялся.
- Desktop заполняет весь контекст, но `SectionScreen`, `replaceAddress` и `onSessionEnd` там пустые до фазы 11.
- Web до и после сравнили в браузере с поддельным сервером, различий нет. Не проверяли: тур, правку документа, выбор модели, приложения MCP, настоящий Web Push и тесты `*.int`.

**Files changed:**
- `packages/ui/src/`: `app-platform.tsx` (был `.ts`), `documents/document-platform.tsx`, `connect-card.tsx`, `use-attention-notifications.ts`; `packages/client/src/message-path.ts`
- `apps/web/src/features/shell/`: новые `section-screens.tsx`, `web-document.tsx`, `web-mcp-connect.tsx`, `notifications/use-open-path.ts`; `web-app-platform.tsx`, `chat-shell.tsx`, `chat-runtime-provider.tsx`, `main-view.tsx`, `url-sync.ts`, `create-shell-services.ts`, `attention-icon.tsx`, `tour.tsx`, `user-menu.tsx`; удалён `features/chat/cards/web-document-platform.tsx`
- `apps/web/src/`: `components/{lazy-screen,shell-link}.tsx`, `lib/{focus,shell-route}.ts`, `features/auth/current-user.ts`, `features/chat/cards/connect-card.tsx`, `features/chat/composer-files.ts`, `features/chat/content/address-confirm.tsx`; в остальных файлах чата и общих модулей заменены только импорты и хуки пути, перехода, ссылки и текстов
- `apps/web/src/test/`: новый `app-platform.tsx`, `render.tsx`; исправлены тесты затронутых файлов
- `apps/desktop/src/renderer/`: `app-platform.tsx` (был `.ts`), `workspace.tsx`, `conversation-documents.tsx`, `connect-card.tsx`, `attention.tsx`, `attachments.tsx` и тесты
- `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/CLAUDE.md`

### Phase 6: Перенос основы
**Purpose**: правила, подписи и малые компоненты, на которых стоит оболочка, лежат в общих пакетах (около 5 тысяч строк и 3 тысяч строк тестов).
**Depends on**: Phase 5

#### Patterns
- docs/code-system/patterns/chat-element.md — элементы assistant-ui
- docs/code-system/patterns/read-on-open.md — чтение при открытии

#### Work Items
- [x] 1. `ui` запускает свои тесты с jsdom и настройками Web, общие помощники тестов отдаёт вход `./testing` — covers DD §Testing
- [x] 2. Разбор адресов, правила форм и отказов, форматы, хуки и малые компоненты вместе с их текстами живут в `client` и `ui`; Web, включая разделы и панель администратора, берёт их оттуда — covers DD §Что где лежит
- [x] 3. Тесты Web на код, который уже лежал в `ui`, стоят рядом с ним — covers DD §Testing

#### Operational Verification
- **Web не изменился**: по одному экрану с формой, таблицей и ошибкой в чате, Библиотеке, расписаниях и панели администратора.

#### Investigation Notes
- Для фазы 10: `apps/web/src/features/admin/admin-sidebar-nav.tsx` использует `next/*`, а импортирует его `app-sidebar.tsx`. Панель администратора остаётся в Web, поэтому Web должен сам передать этот список переносимой боковой панели.
- Журнал общий код получает от приложения: компоненты берут его хуком `useLogger()` (поле `AppPlatform.logger`, из `DocumentPlatform` оно убрано), функции — параметром, например `focusShellTarget(target, logger)`. Компонент с `useLogger()` вне `AppPlatformContext` падает; страницы входа и `/desktop/*` стоят вне его.
- В Web остались обёртки с именами, занятыми в `ui`: `useResource`, `ConfirmDialog`, `TabState`. Остались и компоненты, которым нужны `ShellServices`: `thread-menu`, `delete-thread-dialog`, `instruction-field` и другие. Модуль в `ui` с хуками React начинается с `'use client'`: корневой `layout.tsx` Web импортирует вход пакета на сервере.
- `ui` хранит `announcer-store`, а `client` не зависит от `ui`, поэтому сторы фазы 7 принимают его структурным типом, как `live-store`.
- Проверено: Web до и после в браузере с поддельным сервером (три ширины, обе темы, оба языка) — одинаковы; Desktop открывает беседу, ответ, решение и документ. По решению владельца тесты не запускались, в том числе новый запуск тестов `ui`. Не проверены: возврат к прежней версии памяти, форма нового сервера, вход и `/desktop/*`.

**Files changed:**
- `packages/client/src/`: из Web `shell-route.ts` с тестом, `schedules-api.ts`, `timer.ts`; `index.ts`
- `packages/ui/src/`, из Web: `form-rules.ts`, `admin-errors.ts`, `agent-format.ts`, `focus.ts`, `no-subscription.ts`, `announcer-store.ts`, `model-options.ts`, `use-copy-to-clipboard.ts`, `use-keyboard-inset.ts`; `announcer.tsx`, `admin-form.tsx`, `data-table.tsx`, `lazy-screen.tsx`, `memory-table.tsx`, `memory-history-dialog.tsx`, `page-container.tsx`, `saving-switch.tsx`, `schedule-rule-field.tsx`, `plan.tsx`, `file-name.tsx`; `field.tsx`, `label.tsx`, `separator.tsx`, `switch.tsx`, `table.tsx`; их тесты и тесты Web на код, который уже лежал в `ui`
- `packages/ui/`: новые `src/translators.ts`, `src/read-errors.ts`, `src/testing.ts`, `src/testing/`, `src/test-setup.ts`, `src/test-support.tsx`, `vitest.config.ts`; `src/app-platform.tsx`, `src/formats.ts`, `src/index.ts`, `src/translations/{en,ru}/library.json`, `package.json`, `tsconfig.json`; в `src/documents/` заменён источник журнала
- `packages/contracts/src/testing.ts` — образцы данных, нужные тестам обоих пакетов
- `apps/web/src/`: `i18n/catalog.ts`, `i18n/translations/{en,ru}/library.json`, `hooks/use-resource.ts`, `components/tab-state.tsx`, `features/shell/{web-app-platform.tsx,web-document.tsx}`, `test/{setup.ts,intl.tsx,render.tsx,fixtures.ts}`; в остальных файлах и тестах заменены импорты и передан журнал
- `apps/desktop/src/renderer/{app-platform,conversation-documents}.tsx`; `apps/web/{package.json,eslint.config.mjs}`, `pnpm-lock.yaml`, `THIRD_PARTY_NOTICES.md`

### Phase 7: Перенос сторов и модели ленты
**Purpose**: состояние чата и сборка ленты живут в `client` и не знают React (около 6 тысяч строк и 8 тысяч строк тестов).
**Depends on**: Phase 6

#### Patterns
- docs/code-system/patterns/shell-store.md — сторы оболочки

#### Work Items
- [x] 1. Модель ленты и стор беседы, черновик поля, статус, места и список бесед, поиск, центр уведомлений, ожидающие, сотрудник, расход и подключения MCP живут в `client`; Web создаёт их экземпляры сам — covers DD §Что где лежит, DD §Building-block Inventory («Сторы оболочки»)
- [x] 2. Направление `ui → client → contracts` сохранено: ни один стор не ссылается на компонент или тип оболочки — covers DD §Что где лежит

#### Operational Verification
- **Web не изменился**: длинная беседа с подгрузкой вверх, потоковый ответ, черновик после перезагрузки страницы, закрепление и разделы, поиск, смена названия, счётчик центра уведомлений.

#### Investigation Notes
- `client` не импортирует assistant-ui (ADR-0028), поэтому у ленты свои типы `FeedMessage` и `FeedPart`, у списка бесед — свой тип адаптера. Совместимость с типами библиотеки проверяет typecheck там, где Web передаёт их в assistant-ui: `use-feed-runtime.ts` и `chat-runtime-provider.tsx`.
- Проект не решал, где лежат `waitingTitleOf`, `recordCardOf` и `openDecisions`: они нужны стору, поэтому перенесены из `ui` вниз, в `client`. Туда же перенесён тип `LibraryErrorContext`. `FeedStore.announcer` — структурный тип `FeedAnnouncer`; новую фразу ленты добавляют в его ключи.
- Для фазы 11: имена `createSearchStore` и `createNotificationCentreStore` в `client` заняты сторами, на которых стоит Desktop, поэтому обёртки Web называются `createShellSearchStore` и `createShellNotificationCentreStore`. В Web остались `notifications-store` (Web Push), `use-spend.ts` и `FeedToolData` в `feed-widgets.tsx`.
- В поддельном сервере id корневого агента должен совпадать с id беседы: иначе `createThreadFeed` молча отбрасывает части потокового ответа.
- Проверено: Web до и после в браузере с поддельным сервером (три ширины, обе темы, оба языка) — отличий, кроме моментов съёмки, нет; вложения проверены только после переноса; Desktop открывает беседу, ответ, решение и документ. Тесты не запускались по решению владельца. Не проверены: настоящий сервер, возврат к прежней версии памяти, форма нового сервера.

**Files changed:**
- `packages/client/src/`, из Web: `to-feed.ts`, `feed-store.ts`, `feed-target-store.ts`, `read-entry.ts`, `composer-seed.ts`, `composer-uploads.ts` (был `composer-files.ts`), `shell-status-store.ts`, `start-thread.ts`, `entry-activity.ts` (был `group-threads.ts`), `list-entries.ts`, `places-store.ts`, `thread-list-adapter.ts`, `title-poller.ts`, `shell-search.ts` (был `search-store.ts`), `shell-notification-centre.ts` (был `notification-centre-store.ts`), `mcp-api.ts`, `mcp-connections.ts`, `current-user.ts`, `library-index.ts`, `spend.ts` и их тесты
- `packages/client/src/`: новые `waiting-title.ts` (из `ui`) и `library-error-context.ts`; `index.ts`, `testing.ts`
- `packages/ui/src/`: `waiting-title.ts`, `use-waiting-title.ts`, `conversation-waiting-stack.tsx`, `decision-card.tsx`, `index.ts`; новый `agent-tree.test.ts` (проверки `orderAgents` из `to-feed.test.ts`)
- `packages/contracts/src/testing.ts`, `apps/web/src/test/fixtures.ts` — образцы данных для тестов `client`; удалён `apps/web/src/test/feed-messages.ts`
- `apps/web/src/`: новый `features/shell/use-spend.ts`; `features/shell/create-shell-services.ts`, `features/chat/feed/feed-widgets.tsx`, `features/chat/thread/{composer-file-row.tsx,use-thought.ts}`, `features/library/library-errors.ts`, `lib/shell/shell-services.ts`; в остальных файлах и тестах заменены импорты
- `apps/web/{CLAUDE.md,package.json}`, `pnpm-lock.yaml`, `apps/desktop/src/renderer/conversation-overview.tsx`, `apps/api/test/runtime-fixes-send.int.e2e-spec.ts` (путь в комментарии)

### Phase 8: Перенос ядра ленты и содержимого ответов
**Purpose**: реестр карточек, контексты оболочки, строки инструментов, Markdown, отчёты и схемы живут в `ui` (около 7 тысяч строк с тестами 8,5).
**Depends on**: Phase 7

#### Patterns
- docs/code-system/patterns/feed-widget.md — реестр карточек

#### Work Items
- [x] 1. Контексты оболочки и ленты, реестр, строки инструментов, текст ответа, отчёт, схема и встроенная визуализация живут в `ui`; вместе с ними — подписи и описания записей Библиотеки, которые показывает чат — covers DD KD-2, DD §Building-block Inventory
- [x] 2. Порядок между областями чата проверяет линтер `ui` — covers DD §Что где лежит

#### Operational Verification
- **Web не изменился**: ответ с отчётом, схемой, формулой и кодом; строки инструментов с отказом, процедурой и файлом; визуализация в ленте и в панели.

#### Investigation Notes
- Для фазы 11: имена `MarkdownText`, `CodeBlockHeader`, `DocumentMarkdown`, `AddressConfirmDialog` и `useReloadOnChange` в `ui` заняты тем, на чём стоит Desktop, поэтому перенесённое из Web называется `FeedMarkdownText`, `FeedCodeBlockHeader`, `FeedDocumentMarkdown`, `FollowAddressDialog` и `useReloadOnThreadChange`.
- `useThreadFeedRuntime` получает `logger` параметром: он работает внутри ресурсов assistant-ui, где нет контекста React. Предупреждение о незнакомом значении вызова даёт хук `useWarnUnknownToolValue`: его зовут строка вызова и сообщение ленты, а реестр карточек определяет исход вызова без предупреждения.
- Типы слотов обучения в `ShellSlots` — свойства компонентов, объявленные в `ui`: сами компоненты обучения остаются в Web до своей фазы. Туда же перенесены типы `NotificationsStore`, создание этого стора осталось в Web.
- Тесты, которым нужны `createShellServices` или `Thread`, остались в Web до фазы 10. Порядок областей линтер `ui` проверяет по папкам `src/features/<область>`: код следующих фаз кладут туда же. `feed-widget.md` и `shell-store.md` в `docs/code-system/patterns/` ещё называют старые пути в Web.
- Проверено: Web до и после в браузере с поддельным сервером (три ширины, обе темы, оба языка), отличий, кроме моментов съёмки и прокрутки, нет; Desktop открывает беседу, получает ответ и показывает визуализацию в ленте и в панели. Потоковый ответ на 1280 не сравнён: снимок «до» испорчен вторым прогоном. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/chat/`, из `apps/web/src/features/chat/`: `cards/{compact-card,launch-context,subagent-block}.tsx`, `content/{address-confirm,document-markdown,markdown-text}.tsx`, `content/source-link.ts`, `feed/{feed-context,feed-widgets,search-target}.tsx`, `feed/use-feed-runtime.ts`, `feed/assistant-ui-tap-react-shim.d.ts`, `inline-vis/{inline-visualization,visualization-tab}.tsx`, `presentation/*`, `thread/{call-file,procedure-progress,tool-call-outcome,tool-call-reason,tool-fallback.aui,turn-chain}.tsx`, `conversation-file.tsx`, `feed-image.tsx`, `file-compact.tsx`, `files-tab.tsx`, `open-file.tsx`, `quote.ts` и их тесты
- `packages/ui/src/features/library/`, из Web: `record-label.tsx`, `record-rules.ts`, `use-in-chat.ts`, `library-errors.ts` и их тесты
- `packages/ui/src/lib/shell/`, из Web: `shell-services.ts`, `shell-slots.ts`, `shell-actions.ts`, `beside-tab.ts`, `chat-tasks.ts` с тестом; новый `notifications.ts` (типы)
- `packages/ui/src/`, из `apps/web/src/components/`: `shell-link.tsx`, `session-task-list.tsx`; `tool-outcome.test.ts` (был `tool-call-outcome.test.ts` в Web); `index.ts`, `test-support.tsx`
- `packages/ui/{package.json,.oxlintrc.json}` — зависимости `mermaid` и `@assistant-ui/tap`, правила порядка областей; `pnpm-lock.yaml`
- `packages/contracts/src/testing.ts`, `apps/web/src/test/fixtures.ts` — `recordSummary` и `deepAgentContent`
- `apps/web/src/`: `lib/shell/notifications-store.ts`, `features/training/{trainer-footer,training-line,training-block,self-learning-field}.tsx`, `features/shell/{chat-runtime-provider.tsx,use-global-shortcuts.test.tsx}`, `features/chat/thread/message.aui.tsx`; в остальных файлах и тестах заменены импорты
- `apps/web/{CLAUDE.md,eslint.config.mjs,package.json}`

### Phase 9: Перенос ленты, поля и карточек чата
**Purpose**: беседа целиком — лента, поле, карточки решений, комментарии, подагенты, приложения MCP — живёт в `ui` (около 8 тысяч строк и 3 тысяч строк тестов).
**Depends on**: Phase 8

#### Patterns
- docs/code-system/patterns/feed-widget.md — карточки и вкладки
- docs/code-system/patterns/chat-element.md — элементы assistant-ui

#### Work Items
- [x] 1. Лента с событиями и разделителем, поле с вложениями и упоминаниями, очередь, карточки чата, документ с комментариями, беседа подагента и рамка MCP App живут в `ui` вместе с тестами — covers DD KD-2, DD §Что где лежит

#### Operational Verification
- **Web не изменился**: отправка, прерывание и «Продолжить», очередь, правка сообщения, цитата, файл броском, решение по вызову, вопрос с формой, комментарий к документу, подагент, приложение MCP, беседа тренера.

#### Investigation Notes
- Для фазы 11: простые имена в `ui` заняты тем, на чём стоит Desktop, поэтому перенесённое из Web называется `Feed…`: `FeedDecisionCard`, `FeedQuestionCard`, `FeedInstructionsCard`, `FeedDelayedTray`, `FeedMessageEditProvider`, `FeedEditMessageButton`, `FeedEditableUserMessage`, `FeedPlanToggle`, `FeedMyPromptsDialog`, `FeedSendLaterDialog`, `FeedFileView`, `FeedCommentedText`.
- Вместе с чатом в `ui` пришло то, от чего он зависит: `main-thread`, `main-view-state`, `resolve-main-view`, `copy-link`, `tour-step`, `use-announce-refusals` (все в `lib/shell/`), правила квоты `access-texts.ts` и хук `useDefinitionRecordLabel`. Запросы комментариев ушли в `client`. `copyLink` получает `logger` параметром.
- Модулю с хуками, который экспортирует `ui/src/index.ts`, нужна строка `'use client'`: `not-found.tsx` Web импортирует `ui` на сервере, и без неё падает только сборка Web, а проверка типов проходит.
- Тесты, которым нужны `createShellServices` или боковое меню Web, остались в `apps/web/src/features/chat/` до фазы 10, там же `use-announce-refusals.test.tsx`. Старые пути в Web ещё называют `docs/code-system/packages/web.md`, `patterns/chat-element.md`, `patterns/feed-widget.md`.
- Проверено: Web до и после в браузере с поддельным сервером (три ширины, обе темы, оба языка), включая поток на 1280, PDF, скачивание и просмотр картинки; отличия только в моменте съёмки и прокрутке. Desktop открывает беседу, получает ответ и открывает документ. Не проверены вход в MCP и остановка фонового скрипта. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/chat/`, из `apps/web/src/features/chat/`: `cards/*`, `comments/*`, `feed/{agent-feed-provider.tsx,use-seen-mark.ts}`, `mcp-app/*`, `thread/*`, `file-tab.tsx`, `file-view.tsx`, `model-choice.ts`, `my-prompts.tsx`, `send-later-dialog.tsx` и тесты `cards/guidance-cards`, `model-choice`, `thread/thought-of`
- `packages/ui/src/lib/shell/`, из Web: `main-thread.ts`, `main-view-state.ts`, `resolve-main-view.ts` с тестом, `copy-link.ts`, `tour-step.ts`, `use-announce-refusals.ts`
- `packages/ui/src/`: `access-texts.ts` с тестом и `documents/document-links.test.tsx` (из Web), `features/library/definition-record-label.tsx` (из `definition-view.tsx` Web), `index.ts`
- `packages/client/src/`: `comments-api.ts` (из Web), `index.ts`
- `apps/web/src/`: `components/thread-menu.tsx`, `features/library/definition-view.tsx`, `features/training/run-tab.test.tsx`, `lib/theme.ts`; в остальных файлах и тестах заменены импорты
- `apps/web/package.json`, `pnpm-lock.yaml` — `@assistant-ui/tap` больше не нужен Web

### Phase 10: Перенос каркаса оболочки
**Purpose**: меню, шапка, палитра, панель, тур и каркас чата живут в `ui`, а в Web остаются маршруты, вход, разделы и панель администратора (около 6 тысяч строк и 2,5 тысячи строк тестов).
**Depends on**: Phase 9

#### Patterns
- docs/code-system/patterns/shell-route.md — экран по пути
- docs/code-system/patterns/shell-store.md — сервисы оболочки
- docs/code-system/patterns/pre-paint-preference.md — тема и меню до первой отрисовки остаются в Web

#### Work Items
- [x] 1. Каркас чата, полоса, история, шапка, палитра, сочетания клавиш, панель с обзором, архив, центр уведомлений и тур живут в `ui`; Web подключает оболочку целиком — covers DD KD-2, DD §Что где лежит
- [x] 2. Части разделов оболочка получает от приложения: экран по пути, а до фаз 14–16 — их карточки, вкладки и виджеты; Web передаёт прежние — covers DD §Contract Definitions («Общая оболочка для других частей»)
- [x] 3. Карточки тренера и его предложений, которые в Desktop уже есть, входят в общий реестр, чтобы фаза 11 их не потеряла — covers DD §Building-block Inventory
- [x] 4. Правила `CLAUDE.md` Web о перенесённом коде и направление областей в линтере соответствуют новому месту кода — covers DD §Что где лежит

#### Operational Verification
- **Web не изменился**: одно полное сравнение на фазы 5–10, сборки до фазы 5 и после фазы 10 рядом, — проход чата по [списку в Notes](#проверка-что-web-не-изменился) и открытие каждого раздела, включая страницу записи Библиотеки с блоком обучения.

#### Investigation Notes
- Для фазы 11: приложение собирает оболочку так: `createShellServices({ sections, notifications, logger, … })` и `ChatShell` с полем `appWatches` для своих наблюдателей. `ShellSections` — что даёт приложение (экраны, карточки, вкладки, виджеты разделов), `createShellSlots` добавляет к ним общие карточки, включая `FeedTrainerPlanCard` и `FeedOfferCard`. Образец — `web-chat-shell.tsx` и `web-sections.ts` в `apps/web/src/features/shell/`. `SidebarProvider` и наблюдателей платформы ставит само приложение, как и список страниц панели администратора.
- Меню пользователя берёт тему из `next-themes`, теперь это зависимость `ui`: Desktop должен поставить `ThemeProvider`. Обёртки Web `ConfirmDialog`, `TabState` и `useResource` остались в Web.
- Проверка типов `ui` не замечает отсутствующий ключ перевода: у пакета нет типа каталога. Тексты перенесённого кода переехали в каталоги `ui`; собранный каталог Web до и после совпал полностью (en и ru). Тест `seeded-composer.aui.test.tsx` остался в Web: он монтирует оболочку Web.
- Проверено на заглушке при 1280, светлая тема, английский: беседа, история, поиск, палитра, панель, архив, центр уведомлений, меню пользователя, отправка, разделы и панель администратора. Снимки доступности совпали со сборкой HEAD, кроме одной подсказки, поймавшей момент съёмки. Ошибка в консоли одна и та же в обеих сборках: заглушка неверно отвечает на `/api/schedules`, поэтому «Расписания» с данными не проверены. Desktop открывает беседу, получает ответ и открывает документ.
- Полное сравнение фаз 5–10 идёт отдельно, на замороженных сборках. Сборка «до» — это HEAD, в ней нет и фаз 1–4. Тур и запись Библиотеки с обучением не открывали. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/`, из `apps/web/src/features/`: `shell/*` (каркас, полоса, история, шапка, палитра, панель, тур, меню пользователя), `agents/*`, `archive/*`, `notification-centre/*`, `search/conversation-search`, `training/{offer-card,plan-card}`, `account/{device-line,my-memory-table}`, `library/{definition-view,agent-script-change,script-view}` и тесты; тесты чата из `apps/web/src/features/chat/`
- `packages/ui/src/`: `lib/shell/` (действия с беседой, `use-admin-right`, `use-admin-titles`, `use-enable-notifications`, `use-restore-from-archive`, `message-accepted`, `shell-slots`, `notifications`), `page-header`, `thread-notice`, `use-document-title.ts`, `tracker-icon.ts`, `theme-change.ts`, `translations/*`, `testing/*`, `test-support.tsx`, `test-setup.ts`, `index.ts`
- `packages/client/src/`: `memory-api.ts` (из `account/access-api.ts` Web), `user-api.ts`, `index.ts`
- `apps/web/src/`: `features/shell/{web-chat-shell.tsx,create-web-shell-services.ts,web-sections.ts}`, `features/schedules/schedules-widget.tsx`, `features/tracker/task-widget.tsx`, `app/(chat)/layout.tsx`, `features/admin/admin-sidebar-nav.tsx`, `i18n/*`, `test/*`; в остальных файлах и тестах заменены импорты
- `packages/ui/{package.json,.oxlintrc.json}`, `apps/web/{CLAUDE.md,eslint.config.mjs}`, `pnpm-lock.yaml`

### Phase 11: Desktop на общей оболочке
**Purpose**: Desktop показывает тот же чат, что Web, а его собственный чат удалён.
**Depends on**: Phase 10
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/shell-route.md — путь из активной вкладки
- docs/code-system/patterns/feed-widget.md — общий реестр в Desktop

#### Work Items
- [x] 1. Вкладки окна хранят полный адрес (путь, параметры и якорь), различаются по пути и показывают общую оболочку: один путь — одна вкладка, новая беседа получает путь при первой отправке, уход спрашивает о несохранённых изменениях. Чтение адреса и его замена на месте действуют на активную вкладку, иначе номер сообщения `m` остаётся в адресе и лента при возврате снова прокручивается к нему — covers DD §Чат во вкладках, AC-26.2, AC-26.3
- [x] 2. Desktop заполняет контекст возможностей; переходы к разделам, палитра и «Открыть страницу» открывают системный браузер — covers DD §Что где лежит, DD §Граница с частью `sections`
- [x] 3. Собственные лента, поле, панель, меню и модель сообщений Desktop удалены с тестами, как и код `ui` и `client`, у которого не осталось другого потребителя — covers DD KD-2, DD §Testing
- [x] 4. Лента показывает события беседы, «Продолжить», ход и строки инструментов, фоновые скрипты, очередь с переходом, разделитель новых сообщений и переход к последнему — covers AC-30.1, AC-30.2, AC-30.4, AC-29.3
- [x] 5. Поле даёт цитату, файл броском, возврат последнего сообщения, перенос из беседы рядом, стартовые подсказки и предупреждение о квоте — covers AC-32.4, AC-32.5
- [x] 6. Панель показывает план, схему, память, ход и задачи агента, документы с комментариями; PDF открывается отдельным окном без моста; закрытие окна с несохранённым документом спрашивает — covers AC-29.1 (план), AC-29.2 (план, схема, память, агент), AC-31.1, DD §Панель беседы, DD §Файлы и ссылки
- [x] 7. Архивная беседа возвращается из своей строки, создание названия видно в ней — covers AC-34.4
- [x] 8. Подключение аккаунта MCP (только из карточки в беседе), выход и уведомления фазы 1 работают через контекст — covers DD §Файлы и ссылки, DD §Что где лежит

#### Operational Verification
- **Рядом в двух клиентах** (NFR-04), при 1280, 900 и 360 px в светлой и тёмной темах: пустая беседа, длинная лента, поле со всеми плашками, панель с каждой вкладкой чата, история, архив, центр уведомлений, палитра, меню аккаунта. Вид, тексты и сочетания клавиш совпадают.
- Комментарий из Web виден в Desktop у того же фрагмента, ответ из Desktop виден в Web.
- Первая отправка из двух пустых вкладок по очереди, переключение во время ответа, отказ первой отправки.
- Вызовы разделов до фаз 14–16 показаны обычной строкой инструмента, как до переноса.
- **Web не изменился**: короткий запуск экранов, затронутых чисткой `ui` и `client`.

#### Investigation Notes
- Для фазы 12: на 401 главный процесс сам закрывает сессию и показывает вход, `onSessionEnd` в Desktop пока только пишет в журнал. `DesktopShell` пересоздаётся по `user.id`, вкладки (`window-tabs.ts`) и сервисы живут в нём; полной остановки сервисов при выходе нет. Окна PDF остаются после выхода и закрытия главного окна.
- Для части `sections`: экраны подключаются через `sections.ts` и `SectionScreen`, а какие адреса открывает вкладка, решает `opensInTab` в `window-tabs.ts`; остальные уходят в браузер. Смонтирован только экран активной вкладки. До `sections` ссылка меню на раздел спрашивает о несохранённом, хотя открывает браузер. Вкладка «Ход и итог» в беседе обучения пуста до фазы 16.
- Для фазы 13: виджет MCP App в Desktop не открывается, его адрес запрещает политика страницы (`frame-src 'self'`), пользователь видит сообщение об ошибке.
- Окну PDF, кроме самого файла, нужны внутренние адреса просмотра Chromium (`chrome-extension://…`, `chrome://resources/`): без них окно белое. Они разрешены только ему, в `window-access.ts`.
- Проверено на заглушке рядом с Web при 1280, 900 и 360, две темы: снимки совпали, кроме вкладок, виджета MCP App и карточек разделов. Не проверены с живым сервером: перенос из беседы рядом, фоновые скрипты в ходе ответа, возврат к вкладке с `m`. `/api/schedules` заглушка отдаёт неверно. Тесты не запускались по решению владельца.

**Files changed:**
- `apps/desktop/src/renderer/`: новые `window-tabs.ts` с тестом, `tab-row.tsx`, `desktop-shell.tsx`, `sections.ts`, `notifications.ts`, `mcp-connect.ts`; переписаны `app-platform.tsx` с тестом и `main.tsx`; прежние лента, поле, панель, меню, модель сообщений и их тесты удалены, как и `src/test-live-source.ts`
- `apps/desktop/src/main/window-access.ts`, `apps/desktop/package.json`, `pnpm-lock.yaml`
- `packages/ui/src/`: `features/shell/` (`chat-shell`, `chat-header`, `create-shell-services`, `use-global-shortcuts`, новые `shell-document.tsx` и `use-thread-titles.ts`), `app-platform.tsx`, `features/**` и `documents/*` (пары слиты под обычными именами, лишнее удалено), `translations/*`, `index.ts`; тесты `features/chat/file-tab.test.tsx`, `features/training/training-cards.test.tsx`
- `packages/client/src/`: `createSearchStore`, `createNotificationCentreStore`; удалена `chatMessages` с тестами
- `apps/web/src/`: `components/ui/sidebar.tsx`, `hooks/use-resource.ts`, `features/shell/*`; удалены `web-document.tsx` и `components/ui/sonner.tsx`; в остальных файлах заменены импорты

### Phase 12: Черновики на диске и конец сессии
**Purpose**: перезапуск, потеря сессии и смена сотрудника не теряют набранное и не показывают его другому.
**Depends on**: Phase 11
**Change Category**: state-change

#### Patterns
- docs/code-system/patterns/shell-store.md — состояние, которое переживает перезагрузку

#### Work Items
- [x] 1. Черновики, вкладки панели, режим вида и меню переживают перезапуск Desktop — covers AC-32.1, DD KD-5, DD §Data Model
- [x] 2. Выход, 401 на любой запрос и 401 после переподключения завершают вход одним порядком: ответ на отправки, возврат непринятых сообщений в черновики их бесед, освобождение сторов, экран входа — covers DD §Завершение входа, DC-2, AC-32.3
- [x] 3. Тот же сотрудник после истёкшей сессии получает одну вкладку с той, на которой был, в том числе после перезапуска Desktop перед входом: при 401 полный адрес активной вкладки (путь, параметры и якорь) пишется в хранилище окна после возврата непринятых сообщений в черновики, вход открывает вкладку с этим адресом и удаляет запись. После «Выйти» или входа другого сотрудника открывается чат — covers AC-26.4, AC-26.5, DD §Завершение входа
- [x] 4. После входа другого сотрудника остаются только черновики под ключами своих сотрудников, вид и меню — по умолчанию — covers AC-32.2, AC-27.3, DC-3
- [x] 5. `Reconnecting…` закрывает оболочку, не разрушая её; потерянный ответ на отправку возвращает текст, повтор не задваивает сообщение — covers DD §State Transitions and Invariants
- [x] 6. **technical-designer** обновляет в code system `README.md` (роль `ui`), `packages/web.md`, `shell-route.md`, `shell-store.md`, `feed-widget.md`, `chat-element.md`, `interface-text.md`, `read-on-open.md`, путь к примеру в `page-container.md` и `service-worker.md` и добавляет паттерн контекста возможностей — covers DD KD-2, DD §Порядок постройки (этап 3)
- [x] 7. **ux-designer** исправляет в `docs/design-system/README.md` путь к элементам assistant-ui, которые переехали в `ui` — covers DD §Что где лежит

#### Proof Obligations
- DC-2, AC-32.3, AC-26.4, AC-26.5 — `unit`, строки: 401 на саму отправку, 401 на другой запрос во время отправки, беседа в неактивной вкладке, вход того же сотрудника после 401, в том числе после перезапуска, вход после «Выйти», вход другого сотрудника — turns red when непринятый текст не лежит под ключом своего сотрудника, тот же сотрудник после 401 не попадает на полный адрес активной вкладки (с параметрами и якорем) либо после «Выйти» или входа другого открывается не чат
- AC-32.2, DC-3 — `unit` — turns red when после входа другого сотрудника в хранилище осталось что-то, кроме черновиков

#### Operational Verification
- Desktop: черновик с цитатой, файлом и упоминанием после закрытия и запуска; сессия завершена на сервере во время отправки из одной вкладки, пока открыта другая; обрыв связи во время ответа с действующей и истёкшей сессией; два сотрудника по очереди на одном компьютере.
- Desktop, возврат на вкладку: сессия завершена на сервере при двух открытых беседах — вход того же сотрудника открывает одну вкладку с полным адресом той беседы, на которой он был (параметры и якорь на месте), и так же после перезапуска перед входом; то же на новой беседе с черновиком — открыта новая беседа, текст в поле; после «Выйти» и при входе другого сотрудника открывается чат.
- **Web не изменился**: истёкшая сессия во время отправки ведёт на `/login`, текст после входа в поле.

#### Investigation Notes
- Если сервер отказывал в создании беседы, первое сообщение терялось и в Web, и в Desktop: библиотека с `queue` ждёт создания до `onNew` и отбрасывает текст. У новой беседы `queue` теперь нет, текст возвращается в поле и черновик.
- `composerSeed.settled()` ждёт все отправки в пути, поэтому экран входа появляется после последнего ответа сервера. Новая отправка в общем коде обязана идти через `composerSeed.sending()`, иначе её текст потеряется при конце сессии.
- Всё, что хранилище окна держит кроме черновиков (`aos_composer:`), стирается при входе другого сотрудника; новым ключам `localStorage` отдельная очистка не нужна.
- Ключ отправки не переживает вход заново: если связь оборвалась до ответа, а потом истекла сессия, текст вернётся в поле, хотя сервер мог его принять. Повтор без нового входа не задваивает.
- Окна PDF закрываются в `closeProfile`; любое другое окно, кроме главного, закроется там же.

**Files changed:**
- `apps/desktop/src/renderer/`: новые `workspace.ts` с тестом и `window-storage.ts`; `main.tsx`, `desktop-shell.tsx`, `app-platform.tsx`, `window-tabs.ts` с тестом
- `apps/desktop/src/main/{desktop.ts,desktop.test.ts,index.ts}`, `apps/desktop/src/shared/desktop.ts`
- `packages/client/src/`: `composer-seed.ts` с тестом, `composer-uploads.ts`, `feed-store.ts`, `shell-status-store.ts`
- `packages/ui/src/`: `features/chat/feed/use-feed-runtime.ts`, `features/chat/thread/composer-field.ts`, `features/shell/create-shell-services.ts`, `shell.ts`, `shell.test.ts` (из `apps/web/src/lib/shell/sidebar-settings.test.ts`), `index.ts`
- `apps/web/src/`: `lib/shell/sidebar-settings.ts`, `app/(chat)/layout.tsx`, `test/int/shell.new-chat.int.test.tsx`

### Phase 13: Отчёты, схемы и приложения MCP
**Purpose**: сотрудник видит в Desktop каждый отчёт и схему и работает с приложением MCP, а рамка не получает доступа к серверу и компьютеру.
**Depends on**: Phase 11
**Change Category**: boundary-change

#### Work Items
- [x] 1. Политика содержимого и фильтр запросов пропускают узел рамок только во вложенную рамку; сервер, мост и разрешения рамке закрыты — covers DD KD-7, DD §Security Considerations, DC-1
- [x] 2. Приложение MCP работает в ленте и во вкладке панели теми же действиями, что в Web; недоступный узел даёт то же состояние, что в Web — covers AC-28.2, DD §Рамка MCP App
- [x] 3. Адрес из рамки открывается только после подтверждения и только с допустимой схемой — covers DC-6, DD §Security Considerations («Новые окна и внешние адреса»)
- [x] 4. Отчёт и схема нарисованы в ответе, документе и файле — covers AC-28.1
- [x] 5. Заглушка OpenUI лежит в `ui` и подставляется в обеих сборках — covers DD §Что где лежит

#### Proof Obligations
- DC-1 — `unit`, строки к таблице фазы 3 — turns red when узел рамок открывается в главном фрейме либо запрос рамки MCP App доходит до API

#### Operational Verification
- **Рядом в двух клиентах**: отчёт с графиком, таблицей и временной шкалой, шесть видов схем, приложение MCP с действием и ссылкой. Повторить в упакованной сборке: политика и отложенная загрузка схем там настоящие.
- Из рамки MCP App: запрос к `/api/auth/me` отменён, моста нет.
- **Web не изменился**: те же ответы и приложение.

#### Investigation Notes
- Запросы рамки грузит отдельная сессия `mcp-apps` без cookie (`mcp-app-frames.ts`). Причина: окно с адресом `https:` перехватывает весь HTTPS, и Chromium перестаёт спрашивать у чужого узла разрешение на чтение ответа (CORS). Без этой сессии приложение MCP прочло бы любой сайт, до которого достаёт компьютер, в том числе внутренний.
- Чем рамка отличается от Web на адресе `https:`: запрос `no-cors` получает ошибку вместо пустого ответа, вложенная страница работает без cookie, картинка с атрибутом `crossorigin` читается без разрешения её узла. Chromium в Web ещё закрывает рамке локальную сеть, в Desktop такой проверки для `https:` нет. Рамке разрешены и `wss:`, и страницы из `frameDomains` приложения, как в Web.
- Каждый разрешённый запрос окна теперь записан в `requests`, и обработчик берёт его через `take`. Фазе 12 это нужно при остановке запросов. Постоянному разделу окна сессия `mcp-apps` не мешает: она в памяти.
- `@openuidev/react-lang` в Desktop ещё нет, он придёт с фазой 15. Подмена проверена отдельной сборкой Vite в режиме разработки, а в Web — на `next dev`.
- Проверено на заглушке: Desktop на `https:`, на `http://localhost` и в упакованной сборке без установки, Web на собранной версии; светлая тема, английский. Недоступный узел рамок даёт одну и ту же ошибку с «Reload» в обоих клиентах. Запись в буфер из рамки, другие ширины, тёмная тема и живой сервер не проверены. Тесты не запускались по решению владельца.

**Files changed:**
- `apps/desktop/src/main/`: новый `mcp-app-frames.ts`, `window-access.ts`, `desktop.test.ts`
- `apps/desktop/build.ts`, `apps/web/next.config.ts`
- `packages/ui/src/no-openui-devtools.ts` (из `apps/web/src/lib/`)

### Phase 14: Расписания и задачи в беседе
**Purpose**: карточка и вкладка расписания и задачи работают из беседы Desktop со всеми действиями.
**Depends on**: Phase 11

#### Patterns
- docs/code-system/patterns/feed-widget.md — карточки и вкладки
- docs/code-system/patterns/read-on-open.md — тело задачи

#### Work Items
- [x] 1. Карточка, вкладка и форма расписания, карточка, вкладка и тело задачи живут в `ui`; страницы разделов Web берут их оттуда — covers DD §Граница с частью `sections`
- [x] 2. В Desktop карточки расписания и задачи открывают вкладки с содержимым и всеми действиями — covers AC-29.1
- [x] 3. «Обзор» показывает расписание и связанную задачу, шапка беседы задачи — саму задачу — covers AC-29.2, AC-29.4

#### Operational Verification
- **Рядом в двух клиентах**: изменить, приостановить и запустить расписание, сменить статус и поля задачи, поручить её агенту из вкладки. Второй клиент показывает то же состояние.
- **Web не изменился**: страницы «Расписания» и «Задачи», доска, форма расписания в Библиотеке.

#### Investigation Notes
- Для фаз 15 и 16: карточки, вкладки и виджеты расписания и задачи оболочка импортирует сама (`shell-slots.tsx`, `panel-tabs.tsx`, `overview-tab.tsx`), поэтому из `ShellSections` эти поля убраны. Приложение и обучение переносят так же, пока в `ShellSections` не останется только меню панели администратора.
- Для части `sections`: в Web остались страницы `schedules-screen`, `schedule-screen`, `tasks-screen`, `task-screen` (только рамка страницы), список и доска с `board-columns` и `use-board-drag`. Тело задачи — `task-body.tsx`. `useReloadOnAnyChange`, поле `AgentField`, запросы задач и оба каталога текстов уже в общих пакетах целиком. Из входа `ui` экспортировано только то, что берут эти страницы: после их переноса лишние экспорты удаляют.
- Расхождение с проверкой фазы: во вкладке расписания есть только форма, «Приостановить» и «Запустить сейчас» стоят на странице раздела, как и в Web. Поэтому в Desktop до части `sections` к ним ведёт «Подробнее» в браузере. Формы расписания в Библиотеке в коде нет, из Библиотеки взято только поле агента.
- Проверено на заглушке с исправленным `/api/schedules` при 1280, светлая тема, английский: 20 шагов в двух клиентах (правка расписания, полный доступ, статус, приоритет, метки, срок и описание задачи, подзадача, комментарий, поручение, удаление, «Обзор», шапка беседы задачи). Запросы совпали, снимки доступности отличаются только рядом вкладок и часовым поясом. Пауза, возобновление и запуск на странице Web, пауза сразу видна в «Обзоре» Desktop.
- Не проверены: нажатие «Подробнее» в Desktop, формы внутри Библиотеки (открыта только сама страница), удаление расписания на странице Web, другие ширины, тёмная тема, русский язык и живой сервер. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/schedules/`, из Web: `schedule-card`, `schedule-dialog`, `schedule-parts`, `schedules-errors`, `schedules-widget`, `chat-scheduling.test`
- `packages/ui/src/features/tracker/`, из Web: `task-card`, `task-widget`, новый `task-body` (из `task-screen`), `delegate-dialog`, `new-task-field`, `overdue`, `pending-edit`, `task-{conversations,description,feed,layout,properties,row-parts,subtasks,summary-name}`, `tracker-{errors,fields,labels,status}` и их тесты
- `packages/ui/src/`: `features/library/agent-field.tsx` и `lib/shell/use-reload-on-any-change.ts` (из Web), `lib/shell/shell-slots.ts`, `features/shell/shell-slots.tsx`, `features/shell/workspace/{panel-tabs,overview-tab}.tsx`, `translations/{en,ru}/{schedules,tracker}.json`, `index.ts`, `test-support.tsx`; `packages/ui/.oxlintrc.json`
- `packages/client/src/`: `tracker-api.ts` (из Web), `index.ts`
- `apps/web/src/`: `features/schedules/{schedule-screen,schedules-screen}.tsx`, `features/tracker/{task-board,task-list,task-screen,tasks-screen}.tsx`, `features/shell/web-sections.ts`, `features/library/agent-fields.tsx`, `i18n/catalog.ts`, `test/render.tsx`; удалены `i18n/translations/{en,ru}/{schedules,tracker}.json`; `apps/web/CLAUDE.md`
- `apps/desktop/src/renderer/sections.ts`

### Phase 15: Приложения в беседе
**Purpose**: собранное приложение открывается из беседы Desktop и работает со своими данными.
**Depends on**: Phase 13, Phase 14

#### Patterns
- docs/code-system/patterns/feed-widget.md — карточка и вкладка приложения

#### Work Items
- [x] 1. Карточка, вкладка и показ приложения живут в `ui`; страница приложения и Space в Web берут их оттуда — covers DD §Граница с частью `sections`
- [x] 2. В Desktop карточка приложения открывает вкладку с экраном, согласием, действиями и сообщением об ошибке для агента — covers AC-29.1

#### Operational Verification
- **Рядом в двух клиентах**: сборка приложения агентом, чтение и изменение данных, согласие, «Исправить в чате».
- **Web не изменился**: страница приложения и элементы Space.

#### Investigation Notes
- Для фазы 16: приложение оболочка импортирует сама, в `ShellSections` остались обучение и меню панели администратора, у `feedWidgets` больше нет поля `tools`.
- Для части `sections`: в Web остались `app-page.tsx` и `app-owner-actions.tsx`, их место — `ui/features/apps`. Запросы лежат в `client/apps-api.ts`, тексты перенесены целиком. Из входа `ui` взяты `AppRead`, `AppRecord` и `LazyAppView`; после переезда страницы эти экспорты удаляют, а страница импортирует `AppView` прямо.
- В Web страница приложения теперь берёт рисовальщик отдельным куском (`LazyAppView`): при первом открытии шапка появляется раньше блоков. Прямой экспорт `AppView` из входа `ui` втянул бы OpenUI в общий код обоих клиентов.
- Прежний дефект, не исправлен: пока агент пишет правку приложения, черновик карточки может запросить запись по недописанному `appId` и получить 404, затем читает верную. Причина в `previewOf` (`to-feed.ts`), одинаково в Web и Desktop.
- Проверено на заглушке при 1280, светлая тема, английский: Desktop на `https:` (все шаги) и на `http://localhost` (сборка и правка агентом), рядом Web; запросы совпали, снимки доступности отличаются только рядом вкладок и плашкой уведомлений. В Web — Space с меню карточки и страница приложения, она же по-русски. Не проверены: удаление, доступ и возврат версии в Web, другие ширины, тёмная тема, установщик и живой сервер. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/apps/`, из Web: всё, кроме страницы и действий владельца, с тестами; новые `lazy-app-view.tsx` и `app-call-client.ts` (из `apps-api.ts`)
- `packages/ui/src/`: `lib/shell/shell-slots.ts`, `features/shell/shell-slots.tsx`, `features/shell/workspace/panel-tabs.tsx`, `translations/{en,ru}/apps.json` (из Web), `translations.ts`, `translators.ts`, `styles.css`, `index.ts`, `test-support.tsx`; `packages/ui/.oxlintrc.json`, `packages/ui/package.json`
- `packages/client/src/`: `apps-api.ts` (из Web), `index.ts`
- `apps/web/`: `src/features/apps/app-page.tsx`, `src/features/shell/web-sections.ts`, `src/i18n/catalog.ts`, `src/app/globals.css`, `package.json`, `CLAUDE.md`; удалён `src/components/tab-state.tsx`
- `apps/desktop/src/renderer/sections.ts`, `apps/desktop/tsconfig.json` (`ES2024` ради `Promise.withResolvers`), `pnpm-lock.yaml`

### Phase 16: Прогон тестов и обучение в беседе
**Purpose**: сотрудник ведёт из Desktop беседу тренера и видит ход и итог прогона.
**Depends on**: Phase 15

#### Patterns
- docs/code-system/patterns/feed-widget.md — полный общий реестр

#### Work Items
- [x] 1. Карточки, строки раундов, вкладка прогона, подвал и строка тренера живут в `ui`; блок обучения Библиотеки Web берёт их оттуда — covers DD §Граница с частью `sections`
- [x] 2. Беседа тренера в Desktop показывает раунды и итог, продолжается по правилам тренера, закрытый тренер не принимает сообщений — covers AC-30.3, AC-29.1
- [x] 3. Шапка прогона ведёт к проверяемому агенту и к итогу — covers AC-29.4
- [x] 4. Реестр карточек и вкладок в `ui` полон: от приложения оболочка получает только экраны разделов — covers DD §Contract Definitions («Общая оболочка для других частей»)

#### Operational Verification
- **Рядом в двух клиентах**: прогон тестов и обучение от плана до итога, продолжение после остановки, переход к агенту.
- **Web не изменился**: блок обучения и память на странице агента в Библиотеке.

#### Investigation Notes
- Для части `sections`: `TrainingBlock` и `SelfLearningField` лежат в `ui/features/training`, страницы Библиотеки берут их слотом `ShellServices.slots`. Прямой импорт из `library` запрещён направлением областей, поэтому слоты остаются и после переезда страниц. Уже перенесены: запросы Библиотеки целиком с запросами панели администратора (`client/library-api.ts`), `useRecordAction` вместо `recordAction`, `DeleteRecordDialog`, `RecordSkeleton`. Память агента (`features/library/memory`) осталась в Web.
- Реестр карточек и вкладок полон. В `ShellSections` осталось одно поле `AdminSidebarNav`: меню панели администратора есть только в Web, в Desktop оно пустое.
- Прежний дефект, не исправлен: после «Сделать активной» у исправления в прогоне фокус падает на страницу. Код ищет `[data-run-tab]`, а этого атрибута нет в разметке и до переноса.
- Исправлен `deepAgentContent` в `contracts/testing.ts`: после переноса в фазе 8 образец получил неполный id модели и не проходил схему, то есть падал каждый тест с глубоким агентом.
- Проверено на заглушке при 1280, светлая тема, английский: 22 шага в Desktop на `https:` рядом с Web (прогон от плана до итога, включение исправления, удаление агента, «Стоп», продолжение, итог, включение попытки, удалённый агент, тренер прогона только для чтения); запросы совпали, снимки отличаются рядом вкладок и часовым поясом. «Открыть агента» в Desktop отдаёт адрес браузеру. В Web — блок обучения, запуск и память, блок и по-русски. Не проверены: другие ширины, тёмная тема, живой сервер. Тесты не запускались по решению владельца.

**Files changed:**
- `packages/ui/src/features/training/`, из Web: вся область с тестами
- `packages/ui/src/features/library/`: `delete-record-dialog.tsx`, `record-action.ts` (из Web), `record-skeleton.tsx` (из `record-page`)
- `packages/ui/src/`: `lib/shell/shell-slots.ts`, `features/shell/shell-slots.tsx`, `features/shell/workspace/panel-tabs.tsx`, `translations/{en,ru}/library.json`, `index.ts`, `test-support.tsx`
- `packages/client/src/`: `library-api.ts` (из Web), `index.ts`; `packages/contracts/src/testing.ts`
- `apps/web/`: `src/features/shell/web-sections.ts`, `src/i18n/catalog.ts`, `src/i18n/translations/{en,ru}/library.json`, `eslint.config.mjs`, `CLAUDE.md`; импорты в `src/features/{library,admin/library}` и `src/features/apps/app-owner-actions.tsx`
- `apps/desktop/src/renderer/sections.ts`

### Phase 17: Первый запуск и личные настройки
**Purpose**: новый сотрудник проходит тур в Desktop, а внешний вид и часовой пояс следуют его настройкам.
**Depends on**: Phase 12

#### Patterns
- docs/code-system/patterns/pre-paint-preference.md — режим вида с первого кадра

#### Work Items
- [x] 1. Тур начинается при первом входе через Desktop; шаг «Уведомления» — по UXRD, без включения — covers AC-34.1, AC-34.5, [UXRD](../uxrd.md) экран 1
- [x] 2. Тур и «Что нового», отмеченные в одном клиенте, в другом сами не открываются — covers AC-34.1
- [x] 3. Светлый, тёмный и системный режим меняет окно сразу и сохраняется после перезапуска; меню аккаунта показывает расход, тему и сочетания клавиш — covers AC-34.2
- [x] 4. Новый часовой пояс компьютера действует для агента и новых расписаний — covers AC-34.3

#### Operational Verification
- Новый сотрудник: тур в Desktop, затем вход в Web, и наоборот с другим сотрудником. Режим после перезапуска, без вспышки другого режима. Смена пояса Windows и сообщение агенту о времени.
- **Рядом в двух клиентах**: меню аккаунта и «Что нового». **Web не изменился**: тур с шагом включения уведомлений, режим с первого кадра.

#### Investigation Notes
- Тур, «Что нового», режим и меню уже работали через общую оболочку. Не хватало текста шага «Уведомления», режима в первом кадре и смены пояса в открытом окне: Web отправляет пояс один раз за загрузку страницы, а окно Desktop живёт днями.
- Режим до первого кадра ставит `first-mode.js` по ключу `theme`, который пишет next-themes. Окно создаётся скрытым и появляется по `ready-to-show`. Примерно один запуск из шести ждёт загрузки страницы около 5 секунд, и до этого окна не видно. Такая же задержка есть и без изменений фазы (проверено), причина не найдена.
- О смене пояса страница не узнаёт, поэтому Desktop перечитывает его при фокусе, нажатии клавиши и мыши. Пояс приходит в `IntlProvider`, `TimeZoneSync` берёт его оттуда. Цветовая тема, в отличие от режима, до ответа сервера — «Графит»: в Desktop она не хранится.
- Проверено на заглушке: тур и «Что нового» в обе стороны (один сотрудник, отметки сброшены между проходами), режимы с перезапуском, экраном входа и вторым сотрудником, 1280, шаг тура ещё при 900 и 360 и по-русски. Пояс при запуске — переменной `TZ`, в открытом окне — подменой через протокол отладки, системный режим — через `nativeTheme`. Не проверены: смена пояса и режима в самой Windows, живой сервер, ответ агента о времени, создание расписания. Тесты не запускались по решению владельца.
- Сверх пунктов, по просьбе координатора: правило `prefers-reduced-motion` переехало из Web в общие стили, в собранных стилях Web изменилось только место `.model-catalog`; в `THIRD_PARTY_NOTICES.md` исправлены пути. Список компонентов shadcn там неполон, а «Что нового» обещает пять подсказок тура при четырёх: так было и раньше, не исправлено.

**Files changed:**
- `packages/ui/src/`: `features/shell/tour.tsx`, `features/shell/time-zone-sync.tsx` с новым тестом, `translations/{en,ru}/shell.json`, `app-platform.tsx` (комментарий), `styles.css`
- `apps/desktop/src/`: новые `renderer/time-zone.ts` и `renderer/public/assets/first-mode.js`; `renderer/main.tsx`, `renderer/index.html`, `main/index.ts`
- `apps/web/src/app/globals.css`, `knip.json`, `THIRD_PARTY_NOTICES.md`

### Phase 18: Quality Assurance
**Purpose**: доказано, что чат в двух клиентах одинаков, а установленное приложение проходит критерии части.
**Depends on**: Phase 4, Phase 12, Phase 13, Phase 16, Phase 17

#### Work Items
- [x] 1. Каждый экран чата открыт рядом в двух клиентах при одинаковых ширине, теме и режиме; найдены только отличия из списка NFR-04, остальные исправлены — covers NFR-04, DD §Testing
- [🔄] 2. Два выпуска, поставленные поверх друг друга, с двумя сотрудниками и открытым Web проходят критерии установки, входа и границы окна, включая чужой `state`, вызов моста из рамки и смену сотрудника перед подтверждением — covers AC-25.1 – AC-27.3, DD §Testing («Проверка в Windows»)
- [x] 3. Кода без потребителя не осталось: `DocumentContext`, старые операции моста, повторные представления и тексты — covers DD §Порядок постройки
- [x] 4. **technical-designer** приводит таблицу состояния в Snapshot DD к построенному — covers DD §Snapshot

#### Operational Verification
- Записан результат по каждому экрану и критерию: что проверено, при какой ширине и теме, найденные отличия и их исход.
- Полный проход Web по [списку в Notes](#проверка-что-web-не-изменился) на последней сборке.

#### Investigation Notes
- **Пункт 2 открыт:** не проверен установщик Windows — установка, установка поверх старого выпуска и удаление. На компьютере уже есть профиль `%APPDATA%\desktop`, поэтому выпуски 0.1.0 и 0.1.1 запускали без установки, со своей папкой данных. Остальное в пункте прошло на заглушке вместо сервера; вход через провайдера, живой сервер и нажатие всплывающего уведомления (в центр уведомлений Windows оно попало) не проверялись.
- **Сессия** терялась при закрытии приложения: сервер отдаёт cookie без срока. Теперь главный процесс после входа сохраняет её на год (`keepSession`), срок сессии решает сервер. Как хранить, DD не говорит. Выбрано шифрование cookie средствами Windows (`electronFuses` в `package.json`), оно действует только в упакованной сборке.
- **Сертификаты:** без обработчика Electron отдал бы первый личный сертификат Windows сайту, к которому обратилась рамка MCP App. Теперь его может получить только сервер компании (`window-access.ts`). Чужой JSON через `import` рамка без согласия сайта не читает, правка не понадобилась.
- **Медленный запуск (5–8 секунд):** Chromium ищет прокси и проверяет IPv6, а Windows иногда держит этот вызов в сетевом процессе. Причина не в коде Desktop, не исправлено. Возможно, вызов держит антивирус (на компьютере Kaspersky), это не доказано.
- Второй запуск приложения открывает второе окно на том же профиле: защиты от этого нет, DD её не описывает.
- **Пункт 1, экраны рядом:** заглушка сервера, тёмная тема по-русски при 1280, 900 и 360, светлая по-русски при 900 и 360 для части сценариев. Исправлено: на узком окне тур в Desktop терял шаг «Новый чат», вопрос о несохранённых правках при переходе в раздел стирал черновик, цветовая тема до ответа сервера была «Графит». Web против сборки до части — три ширины в двух темах, отличий нет, кроме заданных правок.
- **Исправлено и проверено в запущенном Desktop:** «Повторить» на экране, код которого не загрузился, перезагружает окно: обработчик `will-frame-navigate` в `apps/desktop/src/main/window-access.ts` разрешает главной рамке перезагрузить только саму страницу окна, остальные её переходы отклоняет.
- **Было до части, не исправлено:** в Web после «Выйти без сохранения» по ссылке на другую беседу остаётся прежняя беседа. Похоже, шаг назад в `use-leave-guard-history.ts` отменяет переход: в сборке до части то же самое.

**Files changed:**
- `apps/desktop/src/main/`: `desktop.ts`, `window-access.ts`, `desktop.test.ts`
- `apps/desktop/package.json`
- `packages/ui/src/`: новые `lib/shell/leave-to.ts` и его тест; `index.ts`, `app-platform.tsx`, `testing/app-platform.tsx`, `shell-shortcuts.ts`, `conversation-overview.test.tsx`, `lib/shell/shell-actions.ts`, `translations/{en,ru}/shell.json`; в `features/`: `shell/{shell-actions-provider,chat-shell,chat-header,time-zone-sync,time-zone-sync.test}.tsx`, `shell/create-shell-services.ts`, `shell/notifications/use-open-path.ts`, `shell/workspace/schema-panel.tsx`, `agents/agent-header.tsx`, `apps/{app-preview,app-read}.tsx`, `training/run-tab.tsx`, `library/library-errors.ts`, `chat/file-tab.test.tsx`, `chat/cards/decision/decision-brief.tsx`
- `packages/client/src/`: удалён `library-reads.ts`; `library-api.ts`, `start-thread.ts`, `chat-api.ts`, `thread-list-adapter.ts`, `to-feed.ts`, `library-error-context.ts`, `index.ts` и тесты `to-feed`, `threads-api-client`, `panel-store`, `history-groups`
- `apps/desktop/src/`: `renderer/{main,app-platform}.tsx`, `renderer/{window-storage,workspace}.ts`, `renderer/public/assets/first-mode.js`, `shared/desktop.ts`
- `apps/web/`: `src/features/shell/web-app-platform.tsx`, `src/features/account/desktop-connect.test.ts`, `CLAUDE.md`; `apps/api/test/document-coediting-server.int.e2e-spec.ts` (комментарий)

## Notes

### Правила переноса (фазы 2, 6–10, 14–16)

- Файлы переезжают через `git mv`, меняются только импорты и вход пакета. Правка поведения идёт отдельным пунктом своей фазы. Если перенос её требует, исполнитель останавливается и сообщает об этом.
- После фазы в Web нет ни копии, ни файла, который только пересылает импорт в пакет.
- Имена, занятые в `ui` представлениями нынешнего Desktop, не дублируют: обёртка Web и общее представление сливаются, когда в фазе 11 исчезает второй потребитель.
- Типы и тексты едут с кодом. Каталоги Web собирают их из `ui`, как сейчас.

### Тесты

- Новые тесты — девять записей в Proof Obligations, все модульные. Они закрывают список DD §Testing. Скелетов нет, новых интеграционных и E2E план не добавляет: главный путь оболочки уже держат интеграционные тесты Web.
- Модульные тесты едут с кодом, тесты удалённого кода удаляются. Локально запускают только затронутые модульные.
- Интеграционные тесты и verify остаются в `apps/web` и идут только в CI. Фаза, которая ломает их импорт или ожидание, находит их поиском по папкам тестов и правит у себя.

### Одна тяжёлая команда за раз

Проверка типов и линтер по пакетам, сборка Web или Desktop, набор тестов и knip запускаются по одному, в том числе у параллельных фаз 2 и 3. Общих файлов у этих фаз нет: фаза 2 меняет пакеты, Web и файл зависимостей, фаза 3 — только `apps/desktop` и новых зависимостей не добавляет.

### Проверка, что Web не изменился

Два запуска Web рядом, до фазы 5 и после фазы 10, при 1280, 900 и 360 px в обеих темах: новая беседа и потоковый ответ; длинная беседа с подгрузкой; каждый вид карточки ленты и ожидания; поле с файлом, цитатой, упоминанием и командой; каждая вкладка панели; история с разделами, выделением и поиском; палитра и сочетания клавиш; уведомление; истёкшая сессия. Консоль без новых ошибок.

### Запуск и сборка

Команды — в [плане 1](./20261227-feature-desktop-app.md#запуск-и-поставка).
