---
feature: attention-push
part: web
design: design-web.md
temporary: true
---

# Work Plan: Агент ждёт вас: Web Push и точка на вкладке — web

## Snapshot

**Overview.** План строит часть `web` по `design-web.md` (DD) в четыре фазы, вертикальными срезами; каждая фаза кончается проверкой в настоящем браузере. Фаза 1 начинается со спайка DD (вторая ссылка на значок в Chrome, Edge и Firefox; lint скрипта service worker). Затем она строит service worker, подключение устройства в сторе `notifications` и оболочке и клик по push, который открывает беседу. Фаза 2 — секция «Уведомления» (AP-01–AP-03), тестовая кнопка, фокус после клика по тестовому уведомлению и выход с `pushEndpoint`. Фаза 3 — один стор числа ждущих решений, число в заголовке, значок вкладки и точка внимания. Фаза 4 — манифест, значки приложения и строка Dockerfile с проверкой на собранном образе. Порядок задают зависимости. Подключение фазы 1 даёт секции и выходу состояние и endpoint. Спайк фазы 1 выбирает механизм точки для фазы 3. Фаза 4 идёт последней: образ проверяет файлы `public/` фаз 1, 3 и 4 разом.

Ветка — `feat/agent-essentials`. План начинается, когда часть `server` (`server/20261202-feature-attention-push-server.md`) завершена и базы пересозданы. Маршруты `/api/push/*`, тело выхода, `PushPayloadSchema`, `PUSH_SERVICE_HOSTS` и `levelAllows` в `contracts` уже есть, а хук уведомлений вкладки уже берёт `levelAllows` оттуда (server, фаза 1). Фазам 3 и 4 сервер не нужен.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, переменных `NEXT_PUBLIC_*` и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (Notes, «Входы для тестов»). Фаза, которая меняет поведение, в той же фазе правит утверждения существующих тестов о старом поведении (они названы в фазе).
- **Конец фазы (исполнитель).** `pnpm --filter web typecheck`, `pnpm --filter web lint` и `pnpm --filter web exec vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз.
- **Проверка в браузере (оркестратор, после фазы).** Skill `browser-check`: chrome-devtools MCP в изолированном контексте, база разработки `overture_os` после пересоздания. Ширины ≥1280, ~900 и 360 с касанием, светлый и тёмный режим — для экранов фазы 2. Скриншоты — `D:\git\github\ai\overture-os-ui-check\attention-push\<экран>-<ширина>-<режим>.png`. Ни одной команды `vitest` во время проверки. Разрешение на уведомления автоматика выдать не может: что проверяется подменой и что — только владельцем, сказано в Notes, «Проверка в браузере».
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после проверки фазы в браузере явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD, UXRD или спецификации DS — через их владельца с точным текстом.
- **Тексты и журнал.** Все тексты — в каталогах `en` и `ru` (`docs/code-system/patterns/interface-text.md`), тесты утверждают английский. Endpoint и ключи браузера не идут ни в лог, ни в состояние, которое рендерят компоненты (DD Invariant 4).

- **Does not change**: уровни уведомлений, радиогруппа уровня и подменю беседы; вид предложения в сайдбаре; уведомление во вкладке через `new Notification`; тексты push — их собирает сервер (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: браузер не переключается на вторую ссылку на значок, и точка внимания не видна (DD §Risks, первый пункт). Спайк фазы 1 отвечает на это до фазы 3. Второй — скрипт `public/sw.js` не проходит lint или ломается только в браузере (DD §Risks, второй пункт): фаза 1, пункт 2, и её проверка в браузере.
- **Open questions**: нет.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Доставку на Android и iPhone и установку на iPhone (AC-08.1, AC-08.2) проверяет владелец, когда Overture OS доступна по HTTPS: с телефона `localhost` недоступен (Notes).

## Implementation Phases

### Phase 1: Спайк, service worker и подключение устройства
**Purpose**: браузер с разрешёнными уведомлениями подключается сам при каждом открытии оболочки, service worker показывает пришедший push, а клик по нему открывает беседу.

#### Target Files
- `apps/web/public/sw.js` (новый), `apps/web/eslint.config.mjs` (глобалы service worker только для этого файла)
- `apps/web/src/features/shell/notifications/notifications-store.ts` и новый `notifications-store.test.ts`; новый файл функций push рядом со стором
- новый компонент подключения в `apps/web/src/features/shell/notifications/`, монтирование в `apps/web/src/features/shell/chat-shell.tsx` рядом с `AttentionNotifications`
- `apps/web/src/features/shell/notifications/use-attention-notifications.ts` — сообщения service worker, закрытие его уведомления

#### Patterns
- `docs/code-system/patterns/service-worker.md` — скрипт и подключение (new, DD KD-1)
- `docs/code-system/patterns/shell-store.md` — состояние подключения в сторе `notifications` (extended)
- `docs/code-system/patterns/web-api-client.md` — функции push над `apiRequest` (new)
- `docs/code-system/patterns/shell-route.md` — адреса беседы и «Мой доступ» в скрипте строятся по тем же правилам

#### Contracts
- DD KD-1, KD-2, KD-3; Flow 1, Flow 3 и абзацы под ними; §State Transitions and Invariants (схема, Invariants 1, 2, 4); §Contract Definitions `/sw.js` — implements
- `design-server.md` §Contract Definitions: `GET /api/push/key`, `PUT /api/push/subscription` (с `language`), `PushPayload` — consumes, reproduce exactly: имена полей, `kind`
- `uxrd.md` Flow 2, AP-04 — reproduce exactly: тег уведомления, куда ведёт клик
- `apps/storybook/src/shell/app-icon.stories.tsx` — размеры значка уведомления и значка строки состояния (файлы появятся в фазе 4)
- `docs/adr/ADR-0012-closed-api-and-server-issued-employee-id.md`, `docs/adr/ADR-0020-next-intl-client-layer.md`

#### Work Items
- [ ] 1. (оркестратор, в начале фазы; работа фазы его не ждёт) Спайк второй ссылки на значок. Оркестратор проверяет в Chrome DOM: ссылка встаёт в `<head>` после ссылки Next. Владелец смотрит значок вкладки в Chrome, Edge и Firefox по рецепту Notes. Итог — в Investigation Notes: он выбирает механизм точки фазы 3 (DD §Risks, первый пункт) — covers DD §Risks «вторая ссылка на значок»
- [x] 2. `/sw.js` по паттерну. На push он показывает уведомление с `title` и `body`, тегом `threadId` у `attention` и постоянным тегом у `test`, значками из app-icon.stories.tsx. На клик выводит вперёд окно Overture OS и передаёт ему вид и `threadId`. Если окна нет, открывает новое: адрес беседы — для `attention`, «Мой доступ» с `#notifications` — для `test`. Обработчика `fetch` нет, новая версия берёт управление сразу, импортов нет. `pnpm --filter web lint` проверяет файл с глобалами service worker, объявленными только для него — covers KD-1, Flow 3, §Contract Definitions `/sw.js`, AC-01.5, AC-04.1
- [x] 3. Функции push рядом со стором — ключ, запись подписки, тестовая отправка — идут через `apiRequest` со схемами из `contracts` — covers DD Building-block «функции push»
- [x] 4. Стор `notifications` ведёт подключение по схеме DD. Подключение регистрирует `/sw.js` и берёт ключ сервера. Подписку без ключа или с другим ключом оно отписывает и подписывает браузер заново, затем записывает подписку с языком. Ошибка любого шага — «не подключено» и запись в лог с шагом и исходом, без endpoint и ключей. При возврате на вкладку стор вместе с разрешением проверяет подписку браузера: её нет — «не подключено», есть при «не подключено» — подключение снова. Endpoint стор берёт у браузера в момент запроса. Без `navigator.serviceWorker` и `PushManager`, в том числе на сервере, стор ничего не делает — covers KD-2, Flow 1, Invariants 1, 4, DC-1, DC-2, DC-3
- [x] 5. Компонент подключения в оболочке запускает подключение, когда разрешение `granted` и браузер умеет push. Это происходит при открытии оболочки, при переходе разрешения в `granted` и при смене языка интерфейса (`useLocale`). Поэтому три входа «Включить уведомления» подключают устройство без своих правок — covers KD-2, AC-03.1, AC-03.2, DC-1, DC-5
- [x] 6. Вкладка принимает сообщение о клике только от `navigator.serviceWorker` своего сайта. `attention` ведёт тем же путём, что клик по уведомлению во вкладке: вопрос об уходе, беседа, фокус в поле сообщения. Открытие беседы закрывает и её уведомление, показанное service worker — covers KD-3, AC-05.1, AC-05.2, DC-9

#### Proof Obligations
- DC-1, DC-2, DC-3, переходы схемы DD: `unit`, таблица над стором с подставленными `navigator.serviceWorker` и `PushManager` и MSW на `/api/push/key` и `PUT /api/push/subscription`. Строки:
  - `granted` → «подключено», тело записи несёт endpoint и язык;
  - запись отвечает 400 → «не подключено»;
  - ключ подписки браузера другой → записан endpoint новой подписки;
  - возврат на вкладку без подписки у браузера → «не подключено»;
  - «не подключено» и подписка у браузера есть → «подключено»;
  - смена языка → вторая запись с новым языком.

  Красный, если отказ записи оставляет «подключено», старая подписка записывается под новым ключом или смена языка не перезаписывает подписку.
- AC-01.5, AC-04.1, AC-05.1, AC-05.2 (скрипт, показ и клик) — проверка в браузере владельцем (Notes); в jsdom service worker не исполняется.

#### Operational Verification
- Оркестратор, chrome-devtools, оболочка на ≥1280. (A) `/sw.js` отвечает 200 с типом JavaScript; `navigator.serviceWorker.getRegistration()` — активная регистрация со scope `/`; в консоли нет ошибок. (B) С подменой разрешения и подписки (Notes) открытие оболочки шлёт `PUT /api/push/subscription` → 204, в строке `push_subscriptions` язык интерфейса. Смена языка в «Мой доступ» — вторая запись с новым языком (DC-1). (C) Подмена отписывает подписку, затем вкладка скрывается и показывается снова — стор в «не подключено». (D) Лог вкладки: шаги подключения без endpoint и ключей.
- Владелец, свой Chrome на `localhost` (рецепт Notes). DevTools → Application → Service workers → Push с JSON `PushPayload` `attention` — системное уведомление с заголовком и текстом. Второе с тем же `threadId` заменяет первое (AC-01.5). Клик при открытой вкладке — она впереди, на беседе, фокус в поле. Клик без вкладок — новое окно на беседе (AC-05.1). Настоящий push: закрыть все вкладки, `pg_notify` события — уведомление пришло (server AC-01.1, AC-02.3). С открытой вкладкой — только уведомление вкладки (AC-02.1).

#### Investigation Notes
- Пункт 1 (спайк значка) — за оркестратором и владельцем, не сделан; итог пишется сюда.
- Проверка в браузере (Operational Verification A–D и владелец) отложена по правилу «build first, verify later»: ни скрипт, ни подключение в браузере не запускались.
- Стор: состояние `device` (`idle`/`connecting`/`connected`/`failed`) и `pushSupported` в `NotificationsState`; `connect(language)` и `refresh()` (теперь `Promise`). Повторное подключение при возврате на вкладку берёт язык последнего `connect` — стор запоминает его в замыкании. Сравнение ключа: base64url без `=` от `options.applicationServerKey` против `publicKey` сервера. `subscribe` получает ключ строкой.
- Фабрика стора берёт `push: PushApi` параметром (`push-api.ts`: `key`, `saveSubscription`, `sendTest`); `sendTest` ждёт фазу 2. Endpoint для теста и выхода (фаза 2) — новая функция стора поверх `browserSubscription()`.
- Сообщение `/sw.js` вкладке: `{ kind, threadId }`. Хук принимает пока только `kind: 'attention'` (схема `PushClickSchema` в `use-attention-notifications.ts`); `test` добавляет фаза 2, пункт 5. `/sw.js` открывает новое окно на `/account#notifications` для `test` уже сейчас.
- Имена значков в `/sw.js`: `/icon-192.png` (значок уведомления) и `/badge-96.png` (строка состояния) — фаза 4 кладёт PNG под этими именами в `public/`. Тег тестового уведомления — `overture-os-test`.
- Lint `sw.js`: отдельный блок `eslint.config.mjs` — глобал `self` и `no-undef: error` (в конфиге Next `no-undef` выключен, без блока опечатка в скрипте не ловится). `knip.json`: `public/sw.js` — точка входа `apps/web`, иначе knip считает его неиспользуемым.
- Files changed: `apps/web/public/sw.js`, `apps/web/eslint.config.mjs`, `knip.json`, `apps/web/src/features/shell/notifications/{notifications-store.ts,notifications-store.test.ts,push-api.ts,push-connection.tsx,use-attention-notifications.ts}`, `apps/web/src/features/shell/{shell-services.ts,chat-shell.tsx}`

### Phase 2: Секция «Уведомления», тестовая кнопка и выход
**Purpose**: секция говорит, получает ли устройство уведомления при закрытой вкладке и почему нет, и проверяет его тестовым уведомлением. Выход удаляет подписку этого устройства на сервере.
**Depends on**: Phase 1 — состояние подключения и endpoint в сторе `notifications`

#### Target Files
- `apps/web/src/features/account/notifications-section.tsx` и `.test.tsx`, `apps/web/src/features/account/account-screen.tsx`, `apps/web/src/lib/focus.ts`
- `apps/web/src/features/shell/notifications/notifications-store.ts` и `notifications-store.test.ts` (тест), `use-attention-notifications.ts` (сообщение `test`)
- `apps/web/src/features/auth/auth-api.ts`, `apps/web/src/features/shell/shell-services.ts` (функция выхода)
- `apps/web/src/i18n/translations/{en,ru}/account.json`

#### Patterns
- `docs/code-system/patterns/shell-store.md`, `docs/code-system/patterns/web-api-client.md` — тест в сторе, тело `authApi.signOut` (extended)
- `docs/code-system/patterns/interface-text.md` — MC-1–MC-6, MC-10

#### Contracts
- DD KD-2, KD-7; Flow 2, Flow 4 и абзацы под ними; C3 «web — подключение устройства и тестовая отправка», абзац под схемой; Invariants 2, 3; «Как сотрудник видит ошибки» — implements
- `design-server.md` §Contract Definitions: `POST /api/push/test` (исходы), `POST /api/auth/sign-out` (`pushEndpoint`) — consumes
- `uxrd.md` Screen 1: AP-01 (схема и таблица состояний), AP-02 (таблица), AP-03; Accessibility; Responsive Behavior; MC-1–MC-6, MC-10 — reproduce exactly: состояния, тексты, роли объявлений, правила фокуса, ширина 640 px
- live-feed UXRD MC-6 — строки «не спрашивал», «запрещено», «нет https», «не умеет» остаются как есть
- shadcn `button` (`outline`, `sm`), значок `Share` из Lucide

#### Work Items
- [x] 1. Строка AP-01 выбирается по таблице UXRD:
  - вкладка браузера на iPhone или iPad — подсказка AP-03 при любом разрешении; iPad узнаётся по `Macintosh` вместе с сенсорным экраном;
  - установленное приложение — обычная строка;
  - `granted` без push — MC-4;
  - `granted` с push — MC-2, MC-1 или MC-3 с «Подключить снова»;
  - остальные состояния — строки live-feed как сегодня.

  Строка меняется во всех вкладках этого браузера при возврате на них — covers AC-03.3, DC-4, Invariants 2, 3
- [x] 2. Тестовая кнопка AP-02 видна всегда и доступна только на подключённом устройстве. Пока идёт отправка — «Отправляем…» и `aria-disabled`, кнопка остаётся в порядке Tab. Итог:
  - `sent` — MC-6 «отправлено» в `role="status"`;
  - `gone` — MC-6 «устройство отключено» в `alert`; стор отписывает подписку браузера, AP-01 сразу «Не подключено»;
  - `unreachable` или ошибка запроса — MC-6 «нет связи» в `alert`, AP-01 не меняется.

  Строка итога живёт до следующего нажатия или ухода со страницы — covers AC-04.1–AC-04.4, DC-6, DC-7
- [x] 3. Подсказка AP-03 — нумерованный список из трёх шагов, значок «Поделиться» 16 px скрыт от скринридера, скрыть подсказку нельзя — covers AC-08.1, UXRD KD-4
- [x] 4. Фокус и объявления по UXRD Accessibility. После разрешения из секции и после «Подключить снова» фокус — на тестовой кнопке, а если подключение не вышло — на «Подключить снова». Смена AP-01 объявляется вежливо только после действия сотрудника. Подпись «Подключаем…» мерцает, но не при reduced motion. Ниже 640 px кнопки — на ширину колонки — covers UXRD Accessibility, Responsive Behavior
- [x] 5. Клик по тестовому уведомлению — и сообщением service worker, и новым окном на `#notifications` — открывает «Мой доступ» с фокусом на заголовке секции «Уведомления» — covers DC-8
- [x] 6. Функция выхода, которую оболочка передаёт стору `currentUser`, сначала берёт у стора endpoint и шлёт его полем `pushEndpoint`. Нет service worker или подписки — тела нет. Ошибка браузера — выход без тела и запись в лог. Подписка браузера после выхода остаётся — covers KD-7, Flow 4, server AC-06.1
- [x] 7. Тексты MC-1–MC-6 и MC-10 — в `account` обоих языков. Строка `browser.granted` удалена, если её больше никто не читает — covers DD Building-block «тексты секции»

#### Proof Obligations
- AC-03.3, DC-4: `unit`, таблица правила выбора строки AP-01. Вход: разрешение, умеет ли браузер push, вкладка на iPhone или iPad, установленное приложение, состояние подключения. Выход: строка или подсказка. Красный, если вкладка iPad, похожая на Mac, показывает «не умеет», `granted` без push показывает «разрешено» или установленное приложение на iPhone показывает подсказку.
- DC-6, DC-7: строки в таблице стора фазы 1: тест `gone` → «не подключено» и подписки браузера нет; `unreachable` → «подключено»; ошибка запроса → итог «нет связи» и «подключено». Красный, если `unreachable` отключает устройство или `gone` оставляет «подключено».
- Существующий `notifications-section.test.tsx` утверждает строку `granted` — её утверждения меняются на новые состояния (новых тестов в файле нет).
- Тело выхода, AC-04.x в секции — `integration`, шаг тестов.

#### Operational Verification
- Оркестратор, chrome-devtools, «Мой доступ» на трёх ширинах, светлый и тёмный режим, скриншоты.
  - Без подмены — «не спрашивал», тестовая кнопка недоступна.
  - С подменой (Notes) — «Подключаем…», затем MC-1, кнопка доступна.
  - Подмена с отказом записи — MC-3, фокус на «Подключить снова» после нажатия.
  - Подмена без `PushManager` — MC-4.
  - `emulate` с user agent iPad (`Macintosh`) и касанием — AP-03.
  - Тест на поддельную подписку — итог по ответу FCM (`gone` или «нет связи»): скриншот и записать, какой вышел.
  - Выход — тело запроса несёт `pushEndpoint`, строки в `push_subscriptions` нет (`select`).
- Владелец, свой Chrome: тестовая кнопка — системное уведомление MC-7 и итог «отправлено». Клик по нему — «Мой доступ» с фокусом на заголовке секции.

#### Investigation Notes
- Проверка в браузере (Operational Verification оркестратора и владельца) отложена по правилу «build first, verify later»: секция, фокус, объявления, ширина 640 px, AP-03 и клик по тестовому уведомлению в браузере не открывались.
- Правило AP-01 — чистая функция `deviceLine` (`features/account/device-line.ts`, тест-таблица рядом). `idle` при `granted` и push читается как «Подключаем»: компонент подключения вот-вот начнёт. iPad — `Macintosh` и `maxTouchPoints > 1`; установленное приложение — `(display-mode: standalone)`. Признаки браузера секция читает через `useSyncExternalStore` (на сервере — пустые).
- Стор: `sendTest()` возвращает `PushOutcome`; ошибка запроса (и ошибка браузера) — лог и `unreachable`; `gone` — `device: 'failed'`, затем отписка браузера. Нет подписки у браузера в момент теста — `failed` и `gone`. `endpoint()` — endpoint подписки или null, ошибку браузера бросает.
- Выход: `shell-services.ts` строит `notifications` раньше `currentUser`; `signOutBody` ловит ошибку браузера, пишет лог и выходит без тела. `authApi.signOut(body?: SignOutBody)`.
- Тестовая кнопка: `disabled` + `focusableWhenDisabled` (base-ui ставит `aria-disabled`, кнопка в порядке Tab). Строка AP-01 — `aria-live="polite"` только после действия сотрудника (флаг до ухода со страницы). Фокус после «Подключить снова» и разрешения из секции — на тестовую кнопку; провал подключения — на «Подключить снова». «Подключаем…» — `animate-pulse`, reduced motion гасит глобальное правило `globals.css`.
- DC-8: `FocusTarget` `notifications-heading` (у `h2` секции `tabIndex -1`). `AccountScreen` ведёт фокус по якорю `#notifications` на заголовок секции — так же теперь ведёт и ссылка подменю беседы LF-05. Хук принимает `kind: 'test'` и ведёт на `/account#notifications` через `leaveThenGo`.
- Подсказка AP-03: значок `Share` вставлен в текст шага через `t.rich` (тег `<icon>` в обоих каталогах). `browser.granted` удалён из `account` обоих языков.
- Files changed: `apps/web/src/features/account/{notifications-section.tsx,notifications-section.test.tsx,device-line.ts,device-line.test.ts,account-screen.tsx}`, `apps/web/src/features/shell/notifications/{notifications-store.ts,notifications-store.test.ts,use-attention-notifications.ts}`, `apps/web/src/features/shell/shell-services.ts`, `apps/web/src/features/auth/auth-api.ts`, `apps/web/src/lib/focus.ts`, `apps/web/src/i18n/translations/{en,ru}/account.json`

### Phase 3: Число ждущих решений и точка на вкладке
**Purpose**: каждая открытая вкладка оболочки показывает число ждущих решений в заголовке и точку на значке — то же число, что у пункта «Агенты».
**Depends on**: Phase 1 — итог спайка (механизм точки)

#### Target Files
- `apps/web/src/features/agents/awaiting-count.ts` (хук удаляется, стор — в `apps/web/src/features/shell/shell-services.ts`), `apps/web/src/features/shell/nav-rail.tsx`
- `apps/web/src/hooks/use-document-title.ts`
- новый компонент точки, монтирование в `apps/web/src/features/shell/chat-shell.tsx`
- `apps/web/src/app/icon.svg` (новый), SVG значка с точкой в `apps/web/public/` (новый), `apps/web/src/app/favicon.ico` (удаляется)

#### Patterns
- `docs/code-system/patterns/shell-store.md` — стор `awaitingCount` (new)

#### Contracts
- DD KD-4, KD-5, KD-6 (значок вкладки и точка); C3 «web — число ждущих решений и точка внимания» и абзац под схемой — implements
- DD FR-07: DC-10, DC-11
- `uxrd.md` AP-05, AP-06, MC-8 — reproduce exactly: формат префикса, `99+`, появление без анимации
- `apps/storybook/src/shell/app-icon.stories.tsx` — reproduce exactly: геометрия, цвета «Графит», цвет точки по `prefers-color-scheme`, размеры значка вкладки
- `agent-platform` UXRD NV-01 — счётчик у пункта «Агенты»

#### Work Items
- [x] 1. Стор `awaitingCount` создаётся при первом чтении и перечитывает число при готовности потока и при смене состояния или удалении беседы, не чаще раза в секунду. При ошибке чтения он оставляет прежнее число. `NavRail` читает его, хук `useAwaitingCount` удалён — covers KD-4, DC-10
- [x] 2. `useDocumentTitle` пишет и сравнивает заголовок вместе с префиксом `({N}) ` из стора оболочки, если оболочка есть; вне оболочки префикса нет. Правило `99+` — одно на заголовок и бейдж. Пока название страницы неизвестно, хук меняет только префикс текущего заголовка. Шесть мест, которые задают заголовок, не меняются — covers KD-5, AC-07.1–AC-07.3, DC-11
- [x] 3. Значок вкладки — `app/icon.svg` по app-icon.stories.tsx, значок фреймворка удалён. Значок с точкой — второй SVG, цвет точки выбирает `prefers-color-scheme`. Компонент оболочки рендерит вторую ссылку на значок, пока число больше нуля. Если спайк фазы 1 показал, что браузер её не берёт, компонент меняет адрес единственной ссылки (DD §Risks). Итог спайка ещё не пришёл — строится вторая ссылка, и владелец проверяет её в конце части — covers KD-6, AC-07.1, AC-07.3, AC-07.4

#### Proof Obligations
- AC-07.1–AC-07.4, DC-10, DC-11 — проверка в браузере (ниже) и `integration`, шаг тестов. Unit-теста нет: совпадение чисел даёт один стор по построению, а борьбу наблюдателей заголовка jsdom не воспроизводит.

#### Operational Verification
- Оркестратор, chrome-devtools. Подмена `GET /api/agents/awaiting` через `initScript` отдаёт 2:
  - заголовок `(2) …` на «Новом чате», «Мой доступ» и странице агентов; бейдж «Агенты» — 2;
  - в `<head>` ссылка на значок с точкой (или адрес единственной ссылки сменился).

  Подмена отдаёт 120, `pg_notify` события `change` вида `state` по беседе сотрудника: заголовок `(99+) …` без перезагрузки (AC-07.2). Подмена отдаёт 0: заголовок без префикса, ссылки с точкой нет (AC-07.3). Страница входа — без префикса.
- Владелец: точка на значке вкладки в Chrome, Edge и Firefox, в светлой и тёмной схеме системы.

#### Investigation Notes
- Спайк фазы 1 (вторая ссылка на значок) ещё не сделан; построен основной механизм DD KD-6 — вторая ссылка `<link rel="icon" href="/icon-attention.svg">`, которую React поднимает в `<head>` после ссылки Next на `app/icon.svg`. Если спайк покажет, что браузер её не берёт (DD §Risks), меняется только `features/shell/attention-icon.tsx`: вместо условной ссылки — эффект, который при числе > 0 ставит `href` единственной ссылки Next (`link[rel=icon]`) на `/icon-attention.svg` и возвращает прежний при нуле; стор, SVG и заголовок не меняются.
- Проверка в браузере (Operational Verification оркестратора и владельца) отложена по правилу «build first, verify later»: заголовок `(N) `, `(99+)`, ссылка в `<head>` и вид обоих SVG не открывались.
- Стор `awaitingCount` — фабрика `createAwaitingCountStore` в `features/agents/awaiting-count.ts` (на месте удалённого хука), владелец — ленивый геттер в `shell-services.ts`. Чтение и подписка на поток не начинаются при создании (сервисы строятся и при SSR): их запускает `follow()`, который вызывает один компонент оболочки `AttentionIcon` в эффекте. Правило `99+` — `awaitingLabel` там же, его берут бейдж и заголовок.
- `useDocumentTitle` берёт число через `useContext(ShellServicesContext)?.awaitingCount` и `useSyncExternalStore` (вне оболочки — 0). Префикс распознаётся как `^\(\d+\+?\) `. При `undefined` хук теперь тоже держит наблюдатель: он только снимает и ставит префикс текущего заголовка, поэтому с хуком страницы (`PageHeader`) не спорит.
- SVG: S = 100, цвета — литералы `oklch` из `globals.css` («Графит»: `--foreground`/`--background` светлого, `--approval` светлого и тёмного по `prefers-color-scheme`). Разрыв кольца — дуга радиуса 21 от −20° до −70°, точка r 22 в центре (78, 22), вырез — маска r 28.
- Files changed: `apps/web/src/features/agents/awaiting-count.ts`, `apps/web/src/features/shell/{attention-icon.tsx,nav-rail.tsx,chat-shell.tsx,shell-services.ts}`, `apps/web/src/hooks/use-document-title.ts`, `apps/web/src/app/icon.svg` (новый), `apps/web/public/icon-attention.svg` (новый), `apps/web/src/app/favicon.ico` (удалён)

### Phase 4: Манифест, значки приложения и образ
**Purpose**: Overture OS устанавливается как приложение со своим названием и значком, а образ отдаёт `/sw.js`, манифест и значки.

#### Target Files
- `apps/web/src/app/manifest.webmanifest`, `apps/web/src/app/apple-icon.png` (новые); PNG установленного приложения и значка строки состояния в `apps/web/public/` (новые)
- `apps/web/Dockerfile` — копирование `apps/web/public` рядом с `.next/static`

#### Contracts
- DD KD-1 (Dockerfile), KD-6 (манифест и значки); §Contract Definitions `/manifest.webmanifest`, «Значки»; DC-12 — implements
- `uxrd.md` AP-07, MC-9 — reproduce exactly: название, окно, запуск, фон заставки
- `apps/storybook/src/shell/app-icon.stories.tsx` — reproduce exactly: варианты и размеры 180, 192, 512, 96, квадратная плитка установленных вариантов, значок строки состояния одним цветом
- соглашения Next 16: `apps/web/node_modules/next/dist/docs` (`app-icons.md`, `manifest.md`, `public-folder.md`, `output.md`)

#### Work Items
- [x] 1. Манифест задаёт название MC-9, окно `standalone`, запуск и область `/`, фон заставки — значение `--background` темы «Графит», светлый режим, и значки 192 и 512 — covers KD-6, AC-08.1, DC-12
- [x] 2. PNG по геометрии app-icon.stories.tsx: 180 для iPhone и iPad, 192 и 512 для приложения и уведомлений, 96 для строки состояния. Их растеризует одноразовый скрипт вне репозитория (`sharp` лежит в `node_modules/.pnpm`), сам скрипт не коммитится. Пути в `/sw.js` указывают на эти файлы — covers KD-6, AP-04 (значки)
- [x] 3. Образ из `apps/web/Dockerfile` отдаёт `/sw.js`, манифест и все значки; установленное приложение открывается на «Новом чате» — covers KD-1, DC-12

#### Proof Obligations
- DC-12, AC-08.1 — проверка образа и установки (ниже); тестов нет.

#### Operational Verification
- Оркестратор: `docker build -f apps/web/Dockerfile -t overture-os-web:local .` (одна тяжёлая команда), контейнер на свободном порту. `curl` на `/sw.js`, `/manifest.webmanifest`, `/icon.svg`, `/apple-icon.png`, значок с точкой и PNG — 200 и верные типы. Контейнер остановить и удалить.
- Оркестратор, chrome-devtools на сервере разработки: `link[rel=manifest]` в `<head>`, манифест разбирается, значки грузятся (Network, 200).
- Владелец, Chrome на компьютере: «Установить» — своё окно без адресной строки, название и значок Overture OS, открывается «Новый чат».

#### Investigation Notes
- Фон заставки в манифесте — `#f6f6f6`: это `oklch(0.972 0 0)` (`--background` «Графит», светлый) в sRGB; плитка PNG — `#262626` (`oklch(0.27 0 0)`). Hex, потому что манифест и растеризатор `sharp` не гарантируют разбор `oklch`.
- PNG «Приложение» (180, 192, 512) — та же геометрия, что `app/icon.svg`, но квадрат без скругления; кольцо (56 % S) внутри безопасной зоны maskable (80 %), поэтому значки в манифесте с `purpose: "any maskable"`. Значок строки состояния `badge-96.png` — одно кольцо, белое на прозрачном: Android берёт только альфу. Имена совпадают с путями в `/sw.js`, его не меняли.
- Растеризовал одноразовый скрипт в scratchpad (`sharp` из `node_modules/.pnpm`), в репозиторий не попал.
- Отложено (build first, verify later): `docker build` и `curl` по образу, `link[rel=manifest]` и загрузка значков в chrome-devtools, установка владельцем.
- Files changed: `apps/web/src/app/manifest.webmanifest`, `apps/web/src/app/apple-icon.png`, `apps/web/public/icon-192.png`, `apps/web/public/icon-512.png`, `apps/web/public/badge-96.png`, `apps/web/Dockerfile`.
- **Fix round (post-verification).** Клик по уведомлению в `sw.js` берёт окно, чей `pathname` не `/login`; если такого нет, открывает новое окно на адрес беседы или `/account#notifications`, и вход возвращает на него через `next` (AC-05.2). «Подключить снова» сбрасывает результат прошлой тестовой отправки: строка «Не доставлено…» под строкой «подключено» больше не остаётся. Unit-строки нет: таблицы секции результат теста не покрывают. Проверено: lint, typecheck и тест секции web.
- Files changed: `apps/web/public/sw.js`, `apps/web/src/features/account/notifications-section.tsx`.

## Notes

**Перед фазой 1 (оркестратор).** Часть `server` завершена, базы пересозданы. Проверить `git status` целевых файлов фаз: в `apps/web/**` лежат чужие незакоммиченные правки. Фаза начинается, когда хозяин правок их закоммитил или подтвердил, что их можно взять. Если целевой файл фазы всё ещё несёт чужие правки, исполнитель останавливается и сообщает.

**Проверка в браузере.** Старт, вход как `ui-check` и правила — skill `browser-check`.
- **Что не может автоматика.** chrome-devtools не выдаёт разрешение на уведомления и не видит полосу вкладок. Поэтому показ уведомления, клик по нему, настоящий push и значок вкладки проверяет владелец.
- **Подмена для оркестратора** (`initScript` в `navigate_page`). `Notification.permission` отдаёт `granted`. `PushManager.prototype.getSubscription` и `subscribe` возвращают поддельную подписку: endpoint `https://fcm.googleapis.com/fcm/send/ui-check-<случайное>`, `options.applicationServerKey` — ключ из вызова `subscribe`, `toJSON()` с `p256dh` из `crypto.subtle.generateKey` ECDH P-256 (raw, base64url) и 16 случайными байтами `auth`, `unsubscribe()` её забывает. Регистрация `/sw.js` настоящая. Варианты: отказ записи — `fetch` на `PUT /api/push/subscription` отвечает 500; «без push» — `PushManager` удалён.
- **Настоящее событие внимания без модели** — `pg_notify` из Notes части `server` с id сотрудника и его беседы. `pg_notify` пишет только уведомление и строк не меняет. Событие изменения для фазы 3: `"event":{"type":"change","data":{"threadId":"<id>","kind":"state"}}`.
- **Владелец, свой Chrome на `localhost:3000`**: «Мой доступ» → «Включить уведомления» → разрешить. Затем по фазам: push из DevTools и клики (фаза 1), тестовая кнопка и её клик (фаза 2), точка на значке (фаза 3), установка (фаза 4). Затем Edge и Firefox: подключение, тест и `pg_notify` при закрытых вкладках.
- **Спайк фазы 1 (владелец).** В консоли страницы Overture OS добавить ссылку на значок с красным кругом: `const l=document.createElement('link');l.rel='icon';l.href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='8' fill='red'/></svg>";document.head.append(l)`. Значок вкладки стал красным? После `l.remove()` вернулся прежний? Ответ по каждому браузеру — в Investigation Notes фазы 1.
- **После развёртывания по HTTPS (владелец).** Android: push при закрытых вкладках и в установленном приложении. iPhone: подсказка AP-03 во вкладке Safari, «На экран „Домой“», уведомления в установленном приложении (AC-08.1, AC-08.2). Safari: принимает ли Apple `subject` на `.invalid` (server DD §Risks).

**Гейт после фазы 4.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`. Полные наборы и int/e2e локально не запускаются: их гоняет CI на PR. Затем оркестратор говорит владельцу, что часть готова к его проверке; шаг тестов — после неё.

**Факты для исполнителя.**
- **Стор `notifications`** (`notifications-store.ts`) строится и при SSR, поэтому чтение API браузера идёт под `typeof window`. Сегодня `refresh()` вызывается только на `visibilitychange` в `use-attention-notifications.ts`; там же стор проверяет и подписку. `use-enable-notifications.ts` — общий вход трёх кнопок: сайдбар (`app-sidebar.tsx`, свой фокус на меню пользователя), секция, подменю беседы (`thread-history-list.tsx`).
- **jsdom** не знает `navigator.serviceWorker` и `PushManager`, поэтому тесты оболочки подключение не запускают, и обработчиков MSW по умолчанию для `/api/push/*` не нужно. Тест стора и тест секции подставляют эти объекты сами. Полифил `matchMedia` отвечает `false` на `(display-mode: standalone)`, пока тест не задаст запрос через `setTestMedia`.
- **Клик во вкладке.** `useAttentionNotifications` держит `shown` — только свои `new Notification`. Уведомление service worker закрывается через `registration.getNotifications({ tag })`. Путь клика — `open`: `window.focus()`, `leaveThenGo`, `threadPath`, `focusShellTarget('composer')`.
- **Фокус на секции.** `NOTIFICATIONS_SECTION_ID = 'notifications'`. `AccountScreen` обрабатывает только `#theme`; у `FocusTarget` (`lib/focus.ts`) нет цели «заголовок секции», у `h2` секции нет `tabIndex`.
- **Выход.** `shell-services.ts` передаёт `endSession: authApi.signOut` стору `currentUser`. Неудачный выход уже показывает сообщение и возвращает удержание правки (`user-menu.tsx`).
- **Заголовок.** `useDocumentTitle` ставит `MutationObserver` на `document.head` и возвращает свой заголовок при любом расхождении. Вне оболочки (вход, «Не найдено») `useShellServices()` бросает. Необязательное чтение контекста делает `components/shell-link.tsx`: `useContext(ShellServicesContext)?.leaveGuard`.
- **Число.** `useAwaitingCount` сегодня читает один `NavRail`; MSW по умолчанию отдаёт `GET /api/agents/awaiting` → `{ count: 0 }`. `AwaitingBadge` печатает `99+` у себя в коде.
- **Файлы `public/`.** `proxy.ts` совпадает с `/sw.js`, манифестом и значками и только ставит cookie DSN Sentry — это не меняется. `tsconfig` не включает `.js`, поэтому `sw.js` не проходит typecheck: его проверяют lint и браузер. Цвета «Графит» — `apps/web/src/app/globals.css`.
- До фазы 4 образ `/sw.js` не отдаёт, а значки уведомлений отвечают 404; проверки фаз 1–3 идут на `next dev`.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; английский):
- AC-03.1, AC-03.2, DC-5: «Включить уведомления» из сайдбара, секции и подменю подключает устройство; при уже разрешённых уведомлениях — без действия.
- AC-04.1–AC-04.4, DC-6, DC-7: тест — три исхода и ошибка запроса: строки, роли объявлений, фокус, AP-01.
- Выход: тело `pushEndpoint` с подпиской и без тела без неё.
- DC-8: сообщение `test` — «Мой доступ», фокус на заголовке секции; `attention` — беседа.
- AC-07.1–AC-07.4, DC-10, DC-11: заголовок и бейдж из одного числа, `(99+)`, без префикса при нуле и вне оболочки, перечитывание по событию потока.
