---
feature: attention-push
part: server
design: design-server.md
temporary: true
---

# Work Plan: Агент ждёт вас: Web Push и точка на вкладке — server

## Snapshot

**Overview.** План строит часть `server` по `design-server.md` (DD) в две фазы, вертикальными срезами. Фаза 1 подключает и проверяет устройство: правило уровня и список сервисов push переезжают в `contracts`, появляются таблица `push_subscriptions`, ключи VAPID в настройках, `PushSender` над `web-push`, маршруты ключа, подписки и тестовой отправки. Подписку удаляют выход и отключение учётной записи. Фаза 2 шлёт push по событию внимания: `PushService` проверяет подписки, беседу и уровень, а `LiveHub` отдаёт ему событие владельца без потоков и не ждёт. `PushSender` и тестовая отправка стоят в фазе 1 по двум причинам. Ключи создаёт только он: библиотеку импортирует один провайдер (`outbound-call.md`). А тестовая отправка первой встречает главный риск. Фаза 2 читает подписки, ключи и `PushSender` фазы 1. Платных вызовов модели нет.

Ветка — `feat/agent-essentials`, поверх `turn-context`, `conversation-files` и `composer-context` (строится раньше этой фичи).

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости, новых переменных окружения и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (Notes, «Входы для тестов»). Существующие int/e2e-файлы правятся только так, чтобы пакет собирался и тест не утверждал устаревшее.
- **Конец фазы.** `typecheck` и `lint` тронутых пакетов и `vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз. Фаза 1 меняет `contracts`, `common` и хук в `apps/web`, поэтому запускает ещё `pnpm --filter web typecheck`, `pnpm --filter web lint` и `pnpm --filter web exec vitest run src/features/shell/notifications/use-attention-notifications.test.tsx`. Конфиги `vitest.config.e2e.ts` и `vitest.config.verify.ts` не запускаются.
- **Схема.** Схемная миграция пересоздаётся генератором по `packages/db/CLAUDE.md`; миграция встроенных строк получает строку `web_push_keys` руками. Базы пересоздаёт оркестратор один раз, в конце части (Notes). Поэтому Operational Verification обеих фаз выполняется одним проходом после пересоздания.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD или паттерна — через `technical-designer` с точным текстом.
- **Журнал.** Endpoint, `p256dh`, `auth` и закрытый ключ в лог не идут. Запись отправки несёт id подписки, адрес сервиса push без пути, код ответа и `durationMs` (DD §Security Considerations).

- **Does not change**: какие события внимания объявляются и кто их шлёт; хранение уровней и их маршруты; поток `GET /api/events` для вкладок; всё в браузере — часть `web` (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: сеть не пускает сервер к сервисам push, и push молча не доходит (DD §Risks, первый пункт). Первой его встречает тестовая отправка фазы 1 в проходе конца части. Второй по весу — `@types/web-push` описывает 3.6, а стоит 4.0.0 (DD §Risks, четвёртый пункт): фаза 1, пункт 5.
- **Open questions**: нет.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Доставку на настоящее устройство проверяет часть `web` в браузере.

## Implementation Phases

### Phase 1: Подписка устройства, ключи и тестовая отправка
**Purpose**: устройство получает открытый ключ, записывает подписку и проверяет себя тестовой отправкой. Выход и отключение учётной записи удаляют подписки.

#### Target Files
- `packages/contracts`: `levelAllows` рядом с `NotificationLevelSchema` (`src/access/identity.ts`) и его табличный тест; новый файл схем push рядом с ним (`PUSH_SERVICE_HOSTS`, тела, исход, `PushPayloadSchema`, тело выхода), экспорт из `src/index.ts`; `src/settings.ts` — ключ `web_push_keys`
- `apps/web/src/features/shell/notifications/use-attention-notifications.ts` и `.test.tsx` — импорт `levelAllows` из `contracts`, копия удаляется
- `packages/common/src/logger.ts` — имена секретных полей
- `packages/db`: `src/schema/push-subscriptions.ts`, `src/schema/index.ts`, `src/repositories/push-subscriptions.repository.ts`, `src/repositories/index.ts`, `src/migrations/*` и `meta`, `test/migrations.e2e-spec.ts` (`APP_TABLES`)
- `apps/api/package.json`, `pnpm-lock.yaml` — `web-push@4.0.0`, `@types/web-push` (dev)
- `apps/api/src/push/` (новая область): модуль, `PushController`, `PushService`, `PushSender`, таблица текстов; `apps/api/src/app.module.ts`
- `apps/api/src/identity/sign-in/auth.controller.ts` (выход), `apps/api/src/identity/users/users.service.ts` (`changeStatus`)

#### Patterns
- `docs/code-system/patterns/pure-decision.md` — `levelAllows` в `contracts` (extended)
- `docs/code-system/patterns/keyed-settings.md` — `web_push_keys`: заполнение пустой пары через `replaceIf`, как `IdentitySettings.publicUrlFor` (extended)
- `docs/code-system/patterns/outbound-call.md` — `PushSender` (new, DD KD-7)
- `docs/code-system/patterns/repository-over-transaction.md` — таблица и репозиторий (new)
- `docs/code-system/patterns/auth-boundary.md` — маршруты `/api/push/*` и выход `@Public()`
- `docs/code-system/patterns/logging.md` — секретные имена полей (extended)
- `docs/code-system/patterns/interface-text.md` — таблица текстов по языку (extended)

#### Contracts
- DD KD-2, KD-3, KD-4, KD-5, KD-7; Flow 2, Flow 3, Flow 4 и абзацы под ними; C3, последний абзац (модули) — implements
- DD §Contract Definitions: `GET /api/push/key`, `PUT /api/push/subscription`, `POST /api/push/test`, `POST /api/auth/sign-out`, `levelAllows`, `PushPayload` — reproduce exactly: имена полей, статусы и коды, список хостов `PUSH_SERVICE_HOSTS`, значения исхода и `kind`
- DD §Data Model; §Security Considerations — секретные имена полей, что пишется в лог
- `uxrd.md` MC-7 — reproduce exactly: заголовок и текст тестового уведомления, en и ru
- `docs/adr/ADR-0022-one-database-and-nestjs-modules.md`

#### Work Items
- [x] 1. `levelAllows` живёт в `contracts` с табличным тестом. Хук уведомлений вкладки импортирует его оттуда; копия в вебе и её строки в тесте веба удалены, строки `skipBeforeRead` остались — covers KD-5, AC-01.2
- [x] 2. В `contracts` есть `PUSH_SERVICE_HOSTS` и схемы: ответ ключа, тело записи подписки, тело и исход тестовой отправки, необязательное тело выхода, `PushPayloadSchema`. Тело подписки принимает только endpoint `https:` на хосте из списка и язык `en` или `ru`, остальные поля формы браузера не читает — covers DD §Contract Definitions, §Security Considerations «Input Validation»
- [x] 3. Логгер и аудит скрывают поля `privateKey`, `p256dh` и `auth` по имени — covers DD Building-block «список секретных имён», NFR-02, NFR-04
- [x] 4. Таблица `push_subscriptions` по DD §Data Model и её репозиторий. Ключ настроек `web_push_keys`: оба ключа пустые или оба заданы, строка по умолчанию — пустая пара. Схемная миграция пересоздана — covers KD-2, KD-4
- [x] 5. `web-push` 4.0.0 и `@types/web-push` объявлены в `apps/api`. `PushSender` — единственный, кто импортирует библиотеку. Он создаёт пару ключей и шлёт одно уведомление с таймаутом 5 секунд, постоянным `subject` и без `topic`. Ответ — исход `sent`, `gone` или `unreachable`; `PushSender` не бросает и не логирует запрос. Типы сверены с установленным 4.0.0: `generateVAPIDKeys`, параметры `sendNotification`, `WebPushError.statusCode`. Расхождение закрывает узкий локальный тип рядом с `PushSender`, итог — в Investigation Notes — covers KD-7, DD §Risks «Типы @types/web-push»
- [x] 6. `GET /api/push/key` при первом вызове создаёт пару через `PushSender` и пишет её `replaceIf` только поверх пустой пары. Проигравший гонку читает пару победителя. Прочитанный закрытый ключ попадает в память секретов процесса, ответ несёт только `publicKey`, без сеанса — 401 — covers KD-4, DC-4, AC-01.6, NFR-02
- [x] 7. `PUT /api/push/subscription` записывает подписку за сотрудником сеанса с ключами браузера и языком. Endpoint другого сотрудника переходит к этому, повтор — обычная запись, ответ 204 — covers KD-2, DC-8, AC-06.2
- [x] 8. `POST /api/push/test` ищет подписку сотрудника сеанса по endpoint: нет её — `gone`. Иначе шлёт `kind: test` с текстами MC-7 на языке подписки мимо потоков и уровней; `gone` удаляет строку. Каждый исход пишется в лог без endpoint — covers DD Flow 3, AC-04.1, AC-04.3, AC-04.4, DC-3
- [x] 9. Выход с `pushEndpoint` первым делом удаляет подписку этого endpoint, и без cookie и без сеанса тоже. Выход без тела подписок не трогает; ответ по-прежнему 204 — covers KD-3, Flow 4, DC-7, AC-06.1
- [x] 10. Отключение учётной записи удаляет все подписки сотрудника в своей транзакции; включение их не возвращает. Истечение входа, сброс пароля и чистка старых сеансов подписок не трогают — covers KD-3, DC-9, DC-10, AC-06.3, AC-06.4
- [x] 11. `PushModule` (`PushController`, `PushService`, `PushSender`) импортирует `SettingsModule` и `AgentsModule`, `AppModule` импортирует его. Выход и отключение удаляют строки через репозиторий и `PushModule` не импортируют — covers DD C3, последний абзац

#### Proof Obligations
- AC-01.2, KD-5: `unit`, табличный тест `levelAllows` в `contracts` (строки переехали из веба). Красный, если уровень беседы не перекрывает уровень сотрудника, `off` что-то пропускает или `decisions_and_failures` пропускает `answer` либо глушит `failure`.
- DD §Security «Input Validation»: `unit`, таблица над схемой тела подписки. Строки: по хосту каждого из четырёх сервисов принимаются (для Apple и Windows — поддомен), `http:` на разрешённом хосте, `fcm.googleapis.com.evil.example`, `evilpush.apple.com` (суффикс без точки), `localhost`, `10.0.0.5` отклоняются. Красный, если суффикс сверяется подстрокой или проходит `http:`.
- KD-7, DC-3: `unit`, таблица правила исхода «ответ или ошибка библиотеки → исход»: 201 → `sent`; 404 и 410 → `gone`; 400, 403, 429, 500 → `unreachable`; ошибка сети и таймаут сокета → `unreachable`. Красный, если 5xx или таймаут дают `gone`, то есть удаляют подписку.
- DC-4, DC-7–DC-10, AC-06.1–AC-06.4, NFR-02 — `integration`, шаг тестов (Notes).

#### Operational Verification
- В проходе конца части (Notes). (A) `GET /api/push/key` дважды — один и тот же `publicKey`; в строке настроек оба ключа. Значение закрытого ключа не встречается ни в выводе API, ни в ответах. (B) `PUT` с `https://evil.example/x` — 400 `VALIDATION_FAILED`; с хостом `fcm.googleapis.com` — 204, строка с языком. Тот же endpoint от второго сотрудника — строка перешла к нему. (C) Тест с незаписанным endpoint — `gone`. Тест с поддельным endpoint FCM и настоящими ключами (Notes) — записать исход и код ответа FCM; в логе id, хост и код, пути нет; при `gone` строки нет. `unreachable` с ошибкой сети — главный риск: отчёт оркестратору (DD §Risks), без правки плана. (D) Выход без cookie с `pushEndpoint` — 204, строки нет; выход без тела — строки на месте. (E) Отключение второго сотрудника — его строк нет; включение — их по-прежнему нет.

#### Investigation Notes
- `@types/web-push` 3.6.4 совпал с установленным 4.0.0 по всему, что зовёт `PushSender`: именованные `generateVAPIDKeys`, `sendNotification(subscription, payload, { timeout, vapidDetails })`, `WebPushError.statusCode`. Локальный тип не понадобился. Исход раскладывает `settledOutcome` (`apps/api/src/push/push-sender.ts`) с табличным тестом; `PushSender` добавляет к исходу код ответа и `code` сетевой ошибки (`ENOTFOUND` и т. п.) для лога.
- Подписку удаляют: выход — `UsersService.forgetPushDevice` (контроллер тонкий, тело выхода разбирает `SignOutBodySchema.optional()`, без тела — подписок не трогает); отключение — `PushSubscriptionsRepository.deleteByUser` в транзакции `changeStatus`. Запись аудита отключения не менялась (e2e сверяет её `after`).
- `PushService.keys()` — приватный: пару читает и создаёт он же; фаза 2 берёт ключи оттуда же. Тексты — `apps/api/src/push/push-texts.ts` (`PUSH_TEXTS`, пока только `test`); фаза 2 добавляет события и «Новая беседа».
- Колонка `push_subscriptions.language` типизирована `$type<Language>()`, CHECK по `LanguageSchema`; время записи — `written_at`, обновляется при каждой записи.
- Не проверено в этой фазе (проход конца части): Operational Verification A–E, сборка `pnpm --filter api build` (rspack с внешним `web-push`), отправка на поддельный endpoint FCM.
- Files changed: `packages/contracts/src/access/identity.ts`, `packages/contracts/src/access/identity.spec.ts`, `packages/contracts/src/access/push.ts`, `packages/contracts/src/access/push.spec.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/settings.ts`, `packages/common/src/logger.ts`, `packages/db/src/schema/push-subscriptions.ts`, `packages/db/src/schema/index.ts`, `packages/db/src/repositories/push-subscriptions.repository.ts`, `packages/db/src/repositories/index.ts`, `packages/db/src/migrations/0000_schema.sql`, `packages/db/src/migrations/0001_builtin_rows.sql`, `packages/db/src/migrations/meta/*`, `packages/db/test/migrations.e2e-spec.ts`, `apps/api/package.json`, `pnpm-lock.yaml`, `apps/api/src/push/*` (module, controller, service, sender, sender spec, texts), `apps/api/src/app.module.ts`, `apps/api/src/identity/sign-in/auth.controller.ts`, `apps/api/src/identity/users/users.service.ts`, `apps/web/src/features/shell/notifications/use-attention-notifications.ts`, `apps/web/src/features/shell/notifications/use-attention-notifications.test.tsx`

### Phase 2: Push по событию внимания
**Purpose**: событие внимания владельца, у которого нет открытых потоков, уходит push на все его устройства по уровню беседы и не задерживает живой поток.
**Depends on**: Phase 1 — подписки, ключи, `PushSender`, `PushService`, таблица текстов

#### Target Files
- `apps/api/src/chat/live/live-hub.ts`, `apps/api/src/chat/chat.module.ts` (импорт `PushModule`)
- `apps/api/src/push/` — рассылка по событию в `PushService`, тексты событий в таблице текстов

#### Patterns
- `docs/code-system/patterns/outbound-call.md` — лог исхода пишет вызывающий
- `docs/code-system/patterns/interface-text.md` — тексты событий по языку
- `docs/code-system/patterns/pure-decision.md` — `levelAllows` из `contracts`

#### Contracts
- DD KD-1, KD-6; Flow 1 и абзац под ним; C3 «api — событие внимания без открытых вкладок» и абзац под схемой (порядок решения) — implements
- DD §Contract Definitions `PushPayload` (`attention`), `levelAllows` — consumes
- `docs/features/live-feed/uxrd.md` MC-10 и «Новая беседа» (`apps/web/src/i18n/translations/{en,ru}/shell.json`, `thread.untitled`) — reproduce exactly: тексты событий и заголовок беседы без названия, en и ru
- `docs/features/live-feed/design-server.md` §Contract Definitions — событие `attention`

#### Work Items
- [x] 1. `PushService` рассылает событие в порядке DD C3 и останавливается на первом «нет». Подписок нет — ничего не читается. Беседа удалена или чужая — push нет. `levelAllows` по уровню беседы и сотрудника не пускает — push нет. Иначе payload `attention`: `threadId`; заголовок — название беседы или «Новая беседа»; текст события — на языке каждой подписки, без текста ответа. `PushSender` получает его для всех подписок сразу, `gone` удаляет строку, каждый исход идёт в лог. Ошибка рассылки пишется в лог целиком и наружу не выходит — covers KD-6, Flow 1, AC-01.1–AC-01.5, DC-1, DC-2, DC-3, NFR-01
- [x] 2. `LiveHub` разбирает сигнал `conversation_change` и без потоков. Событие `attention` владельца, у которого в этом процессе нет потоков, уходит в `PushService` без ожидания; при хотя бы одном потоке — как сегодня, push нет. Сигналы двух других каналов без потоков отбрасываются до разбора, как сегодня. `ChatModule` импортирует `PushModule` — covers KD-1, DC-5, DC-6, AC-02.1–AC-02.3
- [x] 3. Тексты трёх событий и «Новая беседа» в en и ru лежат в таблице текстов фазы 1 и совпадают с текстами вкладки — covers KD-6, DD §Risks «Тексты push и вкладки разойдутся»

#### Proof Obligations
- AC-01.1–AC-01.5, AC-02.1–AC-02.3, DC-1, DC-2, DC-5, DC-6 — `integration`, шаг тестов: двойник провайдера `PushSender`; для DC-6 — двойник, который не отвечает. Нового unit-теста нет: порядок решения виден только через двойник отправки, и integration проверяет его один раз.

#### Operational Verification
- В проходе конца части (Notes), с подпиской на поддельный endpoint FCM из фазы 1. (A) `pg_notify` события `attention` для сотрудника без открытого потока — запись рассылки с исходом по каждой подписке, не позже 5 с (NFR-01). (B) Открыть поток `curl -N` на `/api/events` с cookie и повторить — записи рассылки нет; закрыть поток и повторить — есть (DC-5). (C) Уровень беседы `off` — отправки нет; событие удалённой беседы — отправки нет (DC-2).

#### Investigation Notes
- Рассылка — `PushService.sendAttention(ownerId, { threadId, event })`: возвращает `void`, запускает приватный `deliverAttention` и ловит его ошибку (`push attention failed`, лог `error` с ownerId, threadId, event и ошибкой). Порядок: `PushSubscriptionsRepository.listByUser` → `ViewOperations.root` → `IdentityUsersRepository.findById` → `levelAllows`; каждый отказ — `push attention not sent` с `reason` `no_subscription`, `no_conversation`, `no_user` или `level`. Уровень сотрудника — колонка `text`, поэтому `NotificationLevelSchema.parse`, как в `session.store.ts`.
- Отправка и лог исхода общие с тестовой отправкой: приватный `deliver` (send → `gone` удаляет строку → лог с id подписки, хостом, кодом, `errorCode`, `durationMs`, `threadId` у `attention`). Сообщения лога: `push test sent` и `push attention sent`.
- `LiveHub.handle`: `conversation_change` разбирается всегда; `attention` владельца без целей `noteTargets` уходит в push, а при `streams.size === 0` остальное отбрасывается, как раньше. `LiveHub` берёт `PushService` по классу; `ChatModule` импортирует `PushModule`, цикла модулей нет (`PushModule` → `SettingsModule`, `AgentsModule`).
- `PUSH_TEXTS` теперь несёт `untitled` и `event` (MC-10) рядом с `test`; значения сверены с `apps/web/src/i18n/translations/{en,ru}/shell.json` (`thread.untitled`, `notifications.event.*`).
- Схема не менялась: миграция не пересоздавалась, backfill не нужен. Не проверено (проход конца части): Operational Verification A–C, сборка `pnpm --filter api build`.
- Files changed: `packages/db/src/repositories/push-subscriptions.repository.ts`, `apps/api/src/push/push.service.ts`, `apps/api/src/push/push-texts.ts`, `apps/api/src/chat/live/live-hub.ts`, `apps/api/src/chat/chat.module.ts`
- **Fix round (post-verification).** `PushSubscriptionBodySchema` ограничивает длины: `endpoint` ≤ 2048 (`PUSH_ENDPOINT_MAX`), `p256dh` ≤ 128 (`PUSH_P256DH_MAX`, ключ — 87 символов), `auth` ≤ 64 (`PUSH_AUTH_MAX`, секрет — 22 символа). `isPushServiceEndpoint` отклоняет явный порт (`url.port` должен быть пустым). Таблица `push.spec.ts` получила строки: порт 8443, длинный `endpoint`, длинные `p256dh` и `auth`. Проверено: тест, lint и typecheck contracts и api.
- Files changed: `packages/contracts/src/access/push.ts`, `packages/contracts/src/access/push.spec.ts`.

## Notes

**Перед фазой 1 (оркестратор).** Проверить `git status` целевых файлов фаз. В рабочем дереве лежат чужие незакоммиченные правки (`apps/api/src/chat/**`, `apps/web/**`). Коммит по списку путей унёс бы их с фазой. Фаза начинается, когда хозяин правок их закоммитил или подтвердил, что их можно взять. Если целевой файл фазы всё ещё несёт чужие правки, исполнитель останавливается и сообщает.

**До пересоздания баз** база разработки не знает ни строки `web_push_keys`, ни таблицы `push_subscriptions`. API на ней отвечает ошибкой на `GET /api/push/key`, выход с `pushEndpoint` и отключение учётной записи. Это не повод для правки кода: базы пересоздаются в конце части.

**Пересоздание баз и проход конца части (оркестратор, после фазы 2).** В тихой точке, без идущих исполнителей и тяжёлых команд:
1. `pg_dump` базы `overture_os` (контейнер `infra-postgres-1`, пользователь `agent`), drop и create, `pnpm --filter api build`, `pnpm --filter api db:migrate`.
2. Вернуть из дампа пользователей, провайдеров, модели и права; после restore только данных выставить каждую последовательность (`setval`) по максимуму колонки.
3. `overture_os_test` — drop, create и `db:migrate` с `DATABASE_URL` на неё, после проверки `select current_database()`.
4. API локально; войти как `ui-check` (skill `browser-check`, «Sign in») и как второй сотрудник. Каждый `curl` с cookie на меняющий маршрут шлёт `Origin: http://localhost:3000`. Operational Verification фаз 1 и 2 по порядку. Чтение строк — `docker exec infra-postgres-1 psql`, только `select`. `pg_notify` пишет только уведомление и строк не меняет: `select pg_notify('conversation_change', '{"ownerId":"<id>","event":{"type":"attention","data":{"threadId":"<id беседы>","event":"decision"}}}')`.
5. Поддельная подписка FCM: endpoint `https://fcm.googleapis.com/fcm/send/ui-check-<случайное>`, ключи — настоящие по форме, иначе `web-push` упадёт на шифровании: `node -e "const c=require('crypto');const e=c.createECDH('prime256v1');e.generateKeys();console.log(e.getPublicKey().toString('base64url'),c.randomBytes(16).toString('base64url'))"` (первое — `p256dh`, второе — `auth`).

**Гейт после фазы 2.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`, `drizzle-kit check`. Полные наборы и int/e2e/verify локально не запускаются: их гоняет CI на PR.

**Факты для исполнителя.**
- **`LiveHub`.** `handle` выходит до разбора, когда `this.streams.size === 0` (`live-hub.ts`, «Nobody to tell»). Для `conversation_change` этот выход убирается, для двух других каналов остаётся. Сигналы идут цепочкой `signals` по одному, поэтому рассылку нельзя ждать внутри `handle`. Число потоков владельца уже считает `send`: `noteTargets(ownerId, this.streams)`, ноль целей — «вкладок нет».
- **`levelAllows` сегодня** — `apps/web/src/features/shell/notifications/use-attention-notifications.ts:35`. Его тест — общая таблица с `skipBeforeRead` (`use-attention-notifications.test.tsx`, около строки 163): в вебе остаются только строки `skipBeforeRead`.
- **Порядок в фазе 1.** `replaceIf` пишет в лог «было» и «стало» на уровне info. Поэтому имя `privateKey` встаёт в список секретов (пункт 3) раньше первой записи ключа (пункт 6). Маска по значению после `rememberSecret` берёт значения от 8 символов.
- **Ключ настроек.** Ключ — это запись в `SettingsKeySchema`, схема в `SETTINGS_VALUE_SCHEMAS` (`satisfies Record<SettingsKey, ZodType>`) и строка в `0001_builtin_rows.sql`. CHECK `settings_key_check` генератор берёт из перечня, а `migrations.e2e-spec.ts` читает его из `SettingsKeySchema`. Без строки `SettingsRepository.read` бросает `settings row <key> is missing`. Маршрута администратора у ключа нет: групповой ответ настроек отдал бы закрытый ключ.
- **`web-push` 4.0.0.** ESM без своих типов, шлёт через `node:https`, а не `fetch`. Параметры: `timeout` (мс, по истечении — `Error('Socket timeout')`), `vapidDetails` (`subject`, `publicKey`, `privateKey`), `TTL` (по умолчанию четыре недели). `topic` не ставится: UUID длиннее 32 символов. Ответ не 2xx отвергается `WebPushError { statusCode, headers, body, endpoint }`. Объект ошибки целиком в лог не идёт: в нём endpoint. Библиотека пишет `console.warn` о части параметров. `subject` — `mailto:push@overture-os.invalid` (DD KD-7).
- **Зависимость.** Сторонние пакеты API остаются внешними при сборке rspack, поэтому пакет объявляется в `apps/api/package.json` в фазе, где его первый раз импортирует код. Лицензия MPL-2.0; объявленные зависимости в `THIRD_PARTY_NOTICES.md` не вносятся.
- **Выход.** Сегодня маршрут без cookie или без строки сеанса возвращается до всего, поэтому удаление подписки стоит первым. **Отключение** — `UsersService.changeStatus`: одна транзакция, `sessions.endLive(...)`.
- **Тексты.** Образец таблицы по языку с русскими строками в `apps/api` — `apps/api/src/tracker/start-message.ts`. Язык — `LanguageSchema` (`en | ru`) из `contracts`.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; двойник провайдера `PushSender` вместо сети; правила, доказанные unit-таблицами, не повторяются):
- DC-4: два одновременных первых `GET /api/push/key` — один ключ; в строке настроек тот же.
- DC-8, AC-06.2: endpoint A, записанный B, — событие A на него не уходит, событие B уходит.
- DC-7, DC-9, DC-10: выход с `pushEndpoint` без cookie, выход без тела, отключение и включение, истёкший вход и сброс пароля — подписки как в DD.
- Тестовая отправка: чужой endpoint — `gone`; двойник 410 — `gone` и строки нет; двойник «таймаут» — `unreachable` и строка на месте.
- DC-1, DC-2, AC-01.2, AC-01.3: payload — название или «Новая беседа», текст на языке подписки; удалённая беседа и уровни; ответ сабагента push не даёт.
- DC-5, DC-6: открытый поток глушит push, закрытие последнего возвращает; двойник, который не отвечает, не задерживает события потока.
- NFR-02: закрытого ключа нет ни в одном ответе.
