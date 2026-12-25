# Настройки по ключу

## Problem

Модулю нужна группа значений, которые администратор меняет одной формой в панели и которые действуют на всю платформу: сроки сеанса, лимит ходов нового агента, пороги больших результатов, модели по умолчанию. Признак: значение — не секрет, его правят без рестарта, а переменная окружения запрещена (настройки — в базе и в панели).

## Shape

- **Таблица** `settings` в `packages/db`: строка на ключ. `key` — первичный ключ, CHECK `settings_key_check` пускает только ключи реестра; `value` — JSON группы; `updated_at` и `updated_by` (FK на `identity_users`, обнуление) пусты, пока стоят значения по умолчанию.
- **Ключ** — группа, которую администратор меняет одной формой. Имя ключа — и объект её записи аудита (`sign_in_settings`, `library_settings`, `tool_result_settings`, `model_defaults`).
- **Реестр ключей** — в `contracts`: перечисление ключей и zod-схема значения каждого ключа. Правила между полями группы проверяет та же схема. Разбирает значение `parseSettingsValue`; значение вне схемы — сбой, а не значение по умолчанию.
- **Строки по умолчанию** создаёт миграция встроенных строк ([builtin-record.md](./builtin-record.md)). Строка ключа есть всегда, её отсутствие — сбой.
- **Репозиторий** `SettingsRepository` — чтение строки ключа, запись администратора со временем и автором, условная замена ([repository-over-transaction.md](./repository-over-transaction.md)).
- **Один писатель** — `SettingsService` в `apps/api`. `read` отдаёт разобранное значение, время и автора. `write` проверяет значение схемой ключа, заменяет строку и пишет одну `admin_change` с «было» и «стало» в транзакции вызывающего. `replaceIf` записывает значение, только если строка не изменилась с прочтения, без аудита и без смены времени и автора; это служебные записи вроде первого сохранения публичного адреса.
- **Сервис группы** — в модуле, который владеет значениями (`LibrarySettingsService`, модели по умолчанию в `AccessAdminService`). Он читает и пишет через `SettingsService`, а правило поверх схемы проверяет до записи в той же транзакции. Группу без такого правила контроллер панели читает и пишет через `SettingsService` сам (вход — `AdminSettingsController`). Маршруты `GET` и `PUT` стоят под `@AdminOnly()` ([auth-boundary.md](./auth-boundary.md)); ответ — значение с `updatedAt`.
- **Чтение** — там, где значение нужно, каждый раз заново, без кэша в памяти: правка действует со следующего чтения. Код вне `apps/api` читает строку через `SettingsRepository` и разбирает её схемой ключа (`readToolResultSettings` в `agents`); проверка сеанса получает значение ключа соединением в своём запросе (`IdentitySessionsRepository.findByTokenHash`).
- **Новый ключ** — схема в реестре и строка по умолчанию в миграции встроенных строк.
- **Секрет, который создаёт сама платформа** (ключи VAPID), тоже лежит в ключе: строка по умолчанию пустая, первый, кому он нужен, создаёт его и пишет через `replaceIf`. Поле секрета называется именем из списка секретных имён логгера, код, прочитавший его, зовёт `rememberSecret`, а маршрута `GET` у такой группы нет.
- **Секрет чужой системы, у которой нет своей таблицы** (ключ Qdrant), лежит полем своего ключа настроек, отдельного от несекретных значений формы. Его пишет и отдаёт сервис группы по [write-only-secret.md](./write-only-secret.md): тело без поля оставляет сохранённый секрет, ответ несёт признак «задан» вместо значения. Общий ответ «значение с `updatedAt`» для такого ключа не используется.

## Reference

- `packages/contracts/src/settings.ts` — реестр ключей и `parseSettingsValue`

## Not For

| Looks like | Use instead |
|---|---|
| секрет или адрес, который нужен до подключения к базе | переменная окружения, которую `apps/api` передаёт в `forRootAsync` модуля ([composition-root.md](./composition-root.md)) |
| секрет чужой системы, у которой есть своя таблица | столбец этой таблицы ([write-only-secret.md](./write-only-secret.md)) |
| значение одной строки, которое правит её владелец | колонка этой строки или поле в версии агента |

## Used In

- [design-schema.md](../../features/data-model/design-schema.md) — таблица `settings`, реестр ключей и один писатель (KD-3)
- [design-agents.md](../../features/data-model/design-agents.md) — системная модель беседы — поле `chatModel` ключа `model_defaults` (KD-3)
- [design-memory.md](../../features/self-learning/design-memory.md) — размер оглавления памяти в ключе `self_learning_settings` (KD-6); хранилище векторов, адрес и ключ Qdrant в ключе `vector_store_settings`, одна форма и один маршрут на оба ключа (KD-13)
- [agent-guidance/design-server.md](../../features/agent-guidance/design-server.md) — инструкция организации в ключе `organisation_instructions` (KD-4)
- [turn-context/design-server.md](../../features/turn-context/design-server.md) — лимит запущенных агентов в ключе `running_agents_settings`, его читает транзакция захвата шага (KD-7)
- [conversation-files/design-server.md](../../features/conversation-files/design-server.md) — предел размера файла в ключе `file_settings`; его читают маршрут загрузки и `save_file` на каждую запись, сотрудник видит его в `GET /api/auth/me` (KD-3)
- [attention-push/design-server.md](../../features/attention-push/design-server.md) — ключи VAPID в ключе `web_push_keys`, созданные при первой нужде; закрытый ключ в поле `privateKey` (KD-4)
- [daily-learning/design-core.md](../../features/daily-learning/design-core.md) — переключатель `nightlyReview` ключа `self_learning_settings`; отметка прошлого разбора в ключе `nightly_review_state`, который пишет только служба через `hold` и `replaceIf` (KD-1)
