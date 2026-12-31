# База данных

Это полная карта таблиц схемы `app` в Postgres: по разделу на каждую область, в разделе схема связей и описание каждой таблицы. Колонки, связи, правила уникальности, проверки и схемы между парными маркерами-комментариями создаёт команда `pnpm db:docs` из снимка последней миграции и комментариев `packages/db/src/schema`. Внутри маркеров руками ничего не правят, а текст вокруг них пишут руками. Пометки в блоках на английском, потому что взяты из кода.

Как читать блок таблицы:

- `PK` — колонка входит в первичный ключ.
- `null` в типе — колонка может быть пустой.
- `=` — значение по умолчанию.
- Колонка `Reference, on delete` показывает, на что ссылается значение и что происходит со строкой при удалении того, на что она ссылается: `cascade` — строка удаляется вместе с ним, `set null` — ссылка очищается, `restrict` и `no action` — база не даёт удалить то, на что ещё ссылаются (`no action` проверяется в конце оператора, поэтому не мешает, когда обе строки уходят одним каскадом).
- `Unique` и `Check` под таблицей — правила, которые держит сама база. Обычные индексы в блоках не показаны.

Как читать схему: линия — это связь, «вилка» на конце линии значит «много», конец без «вилки» — «не больше одного», подпись на линии — колонка, которая ссылается. Кружок у стороны «один» значит, что ссылка может быть пустой. На схеме раздела есть и таблицы других разделов, если таблицы раздела ссылаются на них.

## Области

- [Сотрудники и вход](#сотрудники-и-вход)
- [Права, модели и серверы](#права-модели-и-серверы)
- [Каталог агентов](#каталог-агентов)
- [Движок задач](#движок-задач)
- [Беседы и история](#беседы-и-история)
- [Проекты и секции](#проекты-и-секции)
- [Документы и файлы](#документы-и-файлы)
- [Память и обучение](#память-и-обучение)
- [Задачи](#задачи)
- [Приложения](#приложения)
- [Настройки, аудит и уведомления](#настройки-аудит-и-уведомления)

## Сотрудники и вход

Здесь лежат учётные записи сотрудников, роли и всё, что нужно для входа. Пользователь входит по локальному паролю или через внешнего провайдера, и после входа для него создаётся сессия. Роли собирают пользователей в группы, которым выдают права и открывают доступ к записям. Почти все таблицы остальных разделов ссылаются на `identity_users`.

<!-- diagram -->

```mermaid
erDiagram
    identity_providers |o--o{ identity_login_requests : "provider_id"
    identity_users |o--o{ identity_login_requests : "user_id"
    identity_users ||--o{ identity_sessions : "user_id"
    identity_roles ||--o{ identity_role_members : "role_id"
    identity_users ||--o{ identity_role_members : "user_id"
```

<!-- /diagram -->

### `identity_users`

Одна строка — один пользователь платформы с его паролем (если учётная запись локальная) и личными настройками: языком, темой, уведомлениями, инструкцией, именем ассистента. Код строки не удаляет: учётную запись отключают через `status`.

<!-- table: identity_users -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  | Issued by the server, never taken from a provider. |
| `email` | `text` |  |  |
| `name` | `text = ''` |  | Empty string when there is no name. |
| `login` | `text null` |  | Login of a local account; null for provider-only accounts. |
| `password_hash` | `text null` |  | argon2id hash with its parameters; null for provider-only accounts. |
| `status` | `text = 'active'` |  |  |
| `is_admin` | `boolean = false` |  | Personal admin right, besides admin roles. |
| `last_sign_in_at` | `timestamp with time zone null` |  |  |
| `language` | `text null` |  | The chosen interface language; null while the user has not chosen one. |
| `theme` | `text null` |  | The user's own colour theme; null — as in the organisation. |
| `notification_level` | `text = 'all'` |  | The user's default notification level. |
| `instructions` | `text = ''` |  | The user's personal instruction, read by every step of their tasks; empty — none. |
| `time_zone` | `text null` |  | The browser's IANA time zone; null until the web reports it. |
| `news_seen_id` | `text null` |  | Id of the newest "What's new" entry the user has seen; null until the window was opened. |
| `tour_done_at` | `timestamp with time zone null` |  | When the user finished or skipped the first-run tour; null — not yet. |
| `assistant_thread_id` | `uuid = gen_random_uuid()` |  | Id of the user's permanent assistant conversation. |
| `assistant_name` | `text null` |  | The name the user gave the assistant; null — the default one in the language of the interface. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(email)`
- `(login)`
- `(assistant_thread_id)`

Check:

- `status in ('active', 'disabled')`
- `language in ('en', 'ru')`
- `theme in ('graphite', 'petrol', 'nord')`
- `notification_level in ('all', 'decisions_and_failures', 'off')`

<!-- /table -->

### `identity_providers`

Одна строка — внешний провайдер входа с его настройками; секрет клиента хранится в них как есть. Провайдера включают и выключают, код его не удаляет.

<!-- table: identity_providers -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `type` | `text` |  | Never changes after creation. |
| `name` | `text` |  |  |
| `enabled` | `boolean = false` |  |  |
| `version` | `integer = 1` |  | Grows with every change of the provider. |
| `options` | `jsonb = '{}'::jsonb` |  | Settings of the type, the client secret included as is. |
| `created_at` | `timestamp with time zone = now()` |  | Orders the providers. |

Check:

- `type in ('google', 'oidc')`

<!-- /table -->

### `identity_login_requests`

Одна строка — начатый и ещё не законченный вход: ожидание ответа провайдера или одноразовый код для Desktop. Строка удаляется, когда вход её использует. Просроченные строки удаляются при создании следующего запроса.

<!-- table: identity_login_requests -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `state` | `text null` |  |  |
| `provider_id` | `uuid null` | `identity_providers.id`, cascade |  |
| `nonce` | `text null` |  |  |
| `code_verifier` | `text null` |  |  |
| `next` | `text null` |  |  |
| `code_hash` | `text null` |  |  |
| `user_id` | `uuid null` | `identity_users.id`, cascade |  |
| `redirect_uri` | `text null` |  |  |
| `challenge` | `text null` |  |  |
| `expires_at` | `timestamp with time zone` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(state)`
- `(code_hash)`

Check:

- `(row(state, provider_id, nonce, code_verifier, next) is not null and row(code_hash, user_id, redirect_uri, challenge) is null) or (row(state, provider_id, nonce, code_verifier, next) is null and row(code_hash, user_id, redirect_uri, challenge) is not null)`

<!-- /table -->

### `identity_sessions`

Одна строка — сессия пользователя в Web или в Desktop; вместо токена хранится его хеш. Выход удаляет строку, сброс пароля удаляет все сессии пользователя, а слишком старые уходят при его следующем входе. При блокировке учётной записи строки остаются и получают причину в `ended_reason`.

<!-- table: identity_sessions -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `source` | `text` |  |  |
| `installation_id` | `uuid null` |  | The installation of the desktop app that opened the session; null for a session of the web. |
| `token_hash` | `text` |  | SHA-256 of the session token; the token itself is never stored. |
| `user_id` | `uuid` | `identity_users.id`, cascade |  |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `last_seen_at` | `timestamp with time zone = now()` |  |  |
| `ended_reason` | `text null` |  | Why the session was ended; null while it is live. |

Unique:

- `(token_hash)`

Check:

- `source in ('web', 'desktop')`
- `(installation_id is not null) = (source = 'desktop')`

<!-- /table -->

### `identity_roles`

Одна строка — роль с административными правами и правами на обучение и плагины. Две роли встроенные, их создаёт миграция и удалить их нельзя. Остальные удаляет администратор, и вместе с ролью уходят участие в ней, выданные ей права и открытый ей доступ.

<!-- table: identity_roles -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `name` | `text` |  |  |
| `is_admin` | `boolean = false` |  |  |
| `train_own` | `boolean = false` |  |  |
| `train_any` | `boolean = false` |  |  |
| `manage_plugins` | `boolean = false` |  | The right to lead plugins. |
| `builtin_kind` | `text null` |  | Kind of a built-in role, created by the migration; null for any other role. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(lower("name"))`
- `(builtin_kind) where builtin_kind is not null`

Check:

- `builtin_kind in ('super_admin', 'everyone')`

<!-- /table -->

### `identity_role_members`

Одна строка — участие пользователя в роли. Строка удаляется, когда роль снимают, и вместе с ролью или пользователем.

<!-- table: identity_role_members -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `role_id` PK | `uuid` | `identity_roles.id`, cascade |  |
| `user_id` PK | `uuid` | `identity_users.id`, cascade |  |

<!-- /table -->

## Права, модели и серверы

Администратор регистрирует провайдеров моделей и их модели, а также внешние MCP-серверы с инструментами. Таблица прав говорит, какой роли или пользователю доступны какая модель, сервер или инструмент. Личное подключение пользователя к серверу хранится отдельно от самого сервера.

<!-- diagram -->

```mermaid
erDiagram
    identity_roles |o--o{ access_grants : "role_id"
    identity_users |o--o{ access_grants : "user_id"
    mcp_servers |o--o{ access_grants : "server"
    models |o--o{ access_grants : "model"
    model_providers ||--o{ models : "provider"
    identity_users ||--o{ mcp_accounts : "owner_id"
    mcp_servers ||--o{ mcp_accounts : "server"
```

<!-- /diagram -->

### `access_grants`

Одна строка — разрешение или запрет для роли или пользователя на сервер, на его читающие инструменты, на один инструмент или на модель; у разрешения на модель может быть месячная квота в долларах. Строку удаляет администратор, а каскадом она уходит вместе с ролью, пользователем, сервером или моделью.

<!-- table: access_grants -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `role_id` | `uuid null` | `identity_roles.id`, cascade |  |
| `user_id` | `uuid null` | `identity_users.id`, cascade |  |
| `effect` | `text` |  |  |
| `target_kind` | `text` |  |  |
| `server` | `text null` | `mcp_servers.name`, cascade | Removing the server removes its grants and the grants on its tools. |
| `tool` | `text null` |  | No FK: a tool is an item of its server's list, not a row. |
| `model` | `text null` | `models.id`, cascade |  |
| `quota_usd` | `numeric(12, 2) null` |  | Monthly quota of a model allow; null — no quota. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(role_id, user_id, effect, target_kind, server, tool, model)`

Check:

- `effect in ('allow', 'deny')`
- `target_kind in ('server', 'server_read', 'tool', 'model')`
- `num_nonnulls(role_id, user_id) = 1`
- `((target_kind = 'server' or target_kind = 'server_read') and server is not null and tool is null and model is null) or (target_kind = 'tool' and server is not null and tool is not null and model is null) or (target_kind = 'model' and server is null and tool is null and model is not null)`
- `effect = 'allow' or user_id is not null`
- `quota_usd is null or (effect = 'allow' and target_kind = 'model')`

<!-- /table -->

### `model_providers`

Одна строка — подключённый провайдер моделей с адресом и ключом, который хранится как есть. Провайдера удаляет администратор; пока в каталоге есть его модели, база этого не даёт.

<!-- table: model_providers -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `name` PK | `text` |  | Never changes: model ids carry it as their first part. |
| `kind` | `text` |  | Never changes after registration. |
| `base_url` | `text null` |  | Null — the kind's default address. |
| `api_key` | `text null` |  | Null — no key set. |
| `enabled` | `boolean = true` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

Check:

- `kind in ('anthropic', 'gemini', 'openai_compatible')`

<!-- /table -->

### `models`

Одна строка — модель каталога: чат или embeddings, с ценами, возможностями и флагом, можно ли её вызывать. Платформа вызывает только модели из этой таблицы. Модель удаляет администратор, вместе с ней уходят права на неё и посчитанные ею векторы памяти, а беседы и журнал расходов хранят её id обычным текстом.

<!-- table: models -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `text` |  | Model ID as the provider knows it. |
| `provider` | `text` | `model_providers.name`, restrict | The provider of the model: the first part of its id, which the CHECK keeps equal. |
| `name` | `text` |  |  |
| `input_usd_per_mtok` | `numeric(18, 9)` |  |  |
| `output_usd_per_mtok` | `numeric(18, 9)` |  |  |
| `cache_write_usd_per_mtok` | `numeric(18, 9)` |  |  |
| `cache_read_usd_per_mtok` | `numeric(18, 9)` |  |  |
| `long_context_above_input_tokens` | `integer null` |  | Long-context prices apply when the whole input of a call is above this; null — one price. |
| `long_context_input_usd_per_mtok` | `numeric(18, 9) null` |  |  |
| `long_context_output_usd_per_mtok` | `numeric(18, 9) null` |  |  |
| `long_context_cache_write_usd_per_mtok` | `numeric(18, 9) null` |  |  |
| `long_context_cache_read_usd_per_mtok` | `numeric(18, 9) null` |  |  |
| `purpose` | `text = 'chat'` |  | Never changes after the model is added. |
| `reasoning_levels` | `text[] = '{}'::text[]` |  | The reasoning levels the chat model supports, ascending; empty — it does not reason. |
| `vision` | `boolean = false` |  | The chat model sees images: image bytes go into its calls. |
| `context_window_tokens` | `integer null` |  | Context window of a chat model in tokens; null — not set. |
| `max_output_tokens` | `integer null` |  | The longest answer of a chat model in tokens; null — not set. |
| `tool_calling` | `boolean = true` |  | The chat model can call tools. |
| `pdf_input` | `boolean = false` |  | The chat model reads PDF files. |
| `description` | `text null` |  | The model's description for a user; null — none. |
| `enabled` | `boolean = true` |  | The model may be called. |
| `main` | `boolean = false` |  | A main chat model. |
| `dimensions` | `integer null` |  | Vector length of an embedding model; null for a chat model. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

Check:

- `provider = split_part(id, '/', 1)`
- `input_usd_per_mtok >= 0 and output_usd_per_mtok >= 0 and cache_write_usd_per_mtok >= 0 and cache_read_usd_per_mtok >= 0 and long_context_input_usd_per_mtok >= 0 and long_context_output_usd_per_mtok >= 0 and long_context_cache_write_usd_per_mtok >= 0 and long_context_cache_read_usd_per_mtok >= 0`
- `long_context_above_input_tokens > 0`
- `num_nulls(long_context_above_input_tokens, long_context_input_usd_per_mtok, long_context_output_usd_per_mtok, long_context_cache_write_usd_per_mtok, long_context_cache_read_usd_per_mtok) = 0 or num_nulls(long_context_above_input_tokens, long_context_input_usd_per_mtok, long_context_output_usd_per_mtok, long_context_cache_write_usd_per_mtok, long_context_cache_read_usd_per_mtok) = 5`
- `context_window_tokens > 0`
- `max_output_tokens > 0`
- `reasoning_levels <@ array['minimal', 'low', 'medium', 'high', 'xhigh', 'max']::text[]`
- `not main or purpose = 'chat'`
- `purpose in ('chat', 'embedding')`
- `(purpose = 'embedding' and dimensions is not null and dimensions between 1 and 4096 and long_context_above_input_tokens is null) or (purpose = 'chat' and dimensions is null)`

<!-- /table -->

### `mcp_servers`

Одна строка — зарегистрированный MCP-сервер: адрес, способ авторизации, список инструментов и настройки администратора по ним. Отдельной таблицы инструментов нет: они лежат в этой строке. Сервер удаляет администратор, вместе с ним уходят подключения пользователей и права на него.

<!-- table: mcp_servers -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `name` PK | `text` |  | Never changes after registration: tool names and call history carry it. |
| `url` | `text` |  |  |
| `mode` | `text` |  |  |
| `enabled` | `boolean = false` |  |  |
| `tools` | `jsonb null` |  | Tools as the tool set is built from them without network; null until first listed. |
| `tool_settings` | `jsonb = '{}'::jsonb` |  | Administrator's settings by tool name: optional `enabled: false` and `readOnly`. |
| `new_tools` | `text[] = '{}'::text[]` |  | Names of the tools not reviewed: refreshes added them or found their server mark turned to "reads" since the administrator last pressed "Mark as reviewed"; empty after registration. |
| `shared_token` | `text null` |  | Set exactly for mode `shared`. |
| `oauth_server` | `jsonb null` |  | Authorization server metadata found at registration (issuer and endpoints). |
| `oauth_client_id` | `text null` |  |  |
| `oauth_client_secret` | `text null` |  | Null when the authorization server issued no secret. |
| `note` | `text = ''` |  | The administrator's note on the server as a source; empty when there is none. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

Check:

- `mode in ('shared', 'oauth', 'token')`
- `(mode = 'shared') = (shared_token is not null)`
- `not enabled or tools is not null`
- `mode <> 'oauth' or oauth_client_id is not null`

<!-- /table -->

### `mcp_accounts`

Одна строка — подключение одного пользователя к одному серверу с его токенами, которые хранятся как есть. Отключение удаляет строку. Подключение, которое закончилось само, остаётся строкой без токенов.

<!-- table: mcp_accounts -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `owner_id` PK | `uuid` | `identity_users.id`, cascade |  |
| `server` PK | `text` | `mcp_servers.name`, cascade |  |
| `access_token` | `text null` |  |  |
| `refresh_token` | `text null` |  |  |
| `expires_at` | `timestamp with time zone null` |  |  |
| `expiry_warning` | `text null` |  | Null when there is nothing to warn about: no known end, or a short connection. |

Check:

- `expiry_warning in ('planned', 'passed')`

<!-- /table -->

## Каталог агентов

Агенты, глубокие агенты, skills, плагины и приложения — записи одной таблицы `agents`, различает их `kind`. Определение записи лежит в неизменяемых версиях, а сама запись указывает на активную. Таблица `agent_shares` открывает другим не только записи каталога, но и документы, файлы и проекты.

<!-- diagram -->

```mermaid
erDiagram
    identity_users |o--o{ agents : "owner_id"
    agents |o--o{ agents : "plugin_id"
    agent_versions |o--o{ agents : "id, active_version_id"
    agents ||--o{ agent_versions : "agent_id"
    identity_users |o--o{ agent_versions : "author_id"
    trainings |o--o{ agent_versions : "training_id"
    agents |o--o{ agent_shares : "agent_id"
    documents |o--o{ agent_shares : "document_id"
    files |o--o{ agent_shares : "file_id"
    projects |o--o{ agent_shares : "project_id"
    identity_roles |o--o{ agent_shares : "role_id"
    identity_users |o--o{ agent_shares : "user_id"
    identity_users ||--o{ plugin_enablements : "user_id"
    agents ||--o{ plugin_enablements : "plugin_id"
```

<!-- /diagram -->

### `agents`

Одна строка — запись каталога: личная запись пользователя, запись плагина или встроенная запись платформы без владельца. Удаление ставит `deleted_at`: строка, версии, доступы и память остаются, а для чтения записи будто нет.

<!-- table: agents -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` | `agent_versions.agent_id`, restrict |  |
| `kind` | `text` |  | `agent`, `deep_agent`, `skill`, `plugin` or `app`; never changes. |
| `owner_id` | `uuid null` | `identity_users.id`, cascade | Null — a system agent, a shipped plugin or a record of one. |
| `name` | `text` |  |  |
| `description` | `text` |  |  |
| `offer_in_chat` | `boolean = false` |  |  |
| `builtin_key` | `text null` |  | Key of a default agent (`chat`, `agent`, `deep_agent`) or of a shipped plugin; null for every other record. |
| `plugin_id` | `uuid null` | `agents.id`, cascade | The plugin the record belongs to; null — not a record of a plugin. |
| `deleted_at` | `timestamp with time zone null` |  | The deletion mark; a deleted agent answers as a missing one in every read. |
| `active_version_id` | `uuid null` | `agent_versions.id`, restrict | Null inside the transaction that inserts the agent and its first version, and on a draft skill a training wrote until it is activated. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(owner_id, lower("name")) where owner_id is not null and plugin_id is null and kind <> 'plugin' and deleted_at is null and active_version_id is not null`
- `(plugin_id, lower("name")) where plugin_id is not null and deleted_at is null`
- `(lower("name")) where kind = 'plugin' and deleted_at is null`
- `(lower("name")) where owner_id is null and plugin_id is null and deleted_at is null`
- `(builtin_key)`

Check:

- `kind in ('agent', 'deep_agent', 'skill', 'plugin', 'app')`
- `builtin_key is null or (owner_id is null and case when kind = 'plugin' then builtin_key in ('project_folder', 'codex', 'claude_code') else builtin_key in ('chat', 'assistant', 'agent', 'deep_agent', 'trainer', 'judge') end)`
- `plugin_id is null or (builtin_key is null and kind <> 'plugin')`
- `deleted_at is null or builtin_key is null`

<!-- /table -->

### `agent_versions`

Одна строка — неизменяемая версия определения одной записи каталога: промпт, инструменты, серверы и прочее содержимое по виду записи. Код версии не меняет и не удаляет, каскад убрал бы их только вместе с самой записью.

<!-- table: agent_versions -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `agent_id` | `uuid` | `agents.id`, cascade |  |
| `number` | `integer` |  | Next after the greatest number of the agent's versions. |
| `content` | `jsonb` |  |  |
| `author_id` | `uuid null` | `identity_users.id`, set null | The user who saved it; null — not a person (the built-in rows migration). |
| `training_id` | `uuid null` | `trainings.id`, set null | The training or test run that proposed it; a test run proposes one version per fix round. |
| `hypothesis` | `jsonb null` |  | Why its training or test run proposed it; null for other versions. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(agent_id, number)`
- `(agent_id, id)`

<!-- /table -->

### `agent_shares`

Одна строка — доступ к одному предмету (записи каталога, документу, файлу или проекту) для одной роли, одного пользователя или для всех. Строки предмета переписываются, когда меняют круг доступа, и уходят каскадом вместе с предметом, ролью или пользователем.

<!-- table: agent_shares -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `agent_id` | `uuid null` | `agents.id`, cascade |  |
| `document_id` | `integer null` | `documents.id`, cascade |  |
| `file_id` | `uuid null` | `files.id`, cascade |  |
| `project_id` | `uuid null` | `projects.id`, cascade |  |
| `role_id` | `uuid null` | `identity_roles.id`, cascade |  |
| `user_id` | `uuid null` | `identity_users.id`, cascade |  |
| `everyone` | `boolean = false` |  |  |
| `level` | `text = 'view'` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(agent_id, document_id, file_id, project_id, role_id, user_id, everyone)`

Check:

- `num_nonnulls(agent_id, document_id, file_id, project_id) = 1`
- `num_nonnulls(role_id, user_id, nullif(everyone, false)) = 1`
- `level in ('view', 'comment', 'edit') and (level = 'view' or document_id is not null)`

<!-- /table -->

### `plugin_enablements`

Одна строка — плагин, который пользователь включил себе. Выключение удаляет строку.

<!-- table: plugin_enablements -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `user_id` PK | `uuid` | `identity_users.id`, cascade |  |
| `plugin_id` PK | `uuid` | `agents.id`, cascade | A record of kind `plugin`; the kind is kept by the service. |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

## Движок задач

Каждый запуск агента — это задача, которую runtime выполняет шагами, а задачи одного запуска с его дочерними образуют дерево. У задачи есть очередь входящих сообщений, а каждый вызов модели записывается в журнал расходов. Беседа из следующего раздела имеет тот же id, что и её задача.

<!-- diagram -->

```mermaid
erDiagram
    identity_users |o--o{ runtime_tasks : "owner_id"
    runtime_tasks |o--o{ runtime_tasks : "parent_id"
    runtime_tasks ||--o{ runtime_tasks : "root_id"
    runtime_tasks ||--o{ runtime_inbox : "recipient_id"
    identity_users |o--o{ runtime_model_calls : "owner_id"
    runtime_tasks |o--o{ runtime_model_calls : "task_id"
```

<!-- /diagram -->

### `runtime_tasks`

Одна строка — задача: её состояние, входные данные, результат и место в дереве. Удаление беседы останавливает дерево и ставит `deleted_at` на все его задачи; строки остаются.

<!-- table: runtime_tasks -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `task_id` PK | `uuid` |  |  |
| `type` | `text` |  |  |
| `owner_id` | `uuid null` | `identity_users.id`, cascade | The user the tree runs for; null for the platform's own work without an owner, which nobody sees. |
| `parent_id` | `uuid null` | `runtime_tasks.task_id`, cascade |  |
| `root_id` | `uuid` | `runtime_tasks.task_id`, cascade | The root of the tree; a root task references itself. |
| `depth` | `integer` |  | The root has depth 0. |
| `input` | `jsonb` |  |  |
| `status` | `text = 'queued'` |  |  |
| `wait_reason` | `text null` |  | Set exactly while the task is `waiting`. |
| `step_no` | `integer = 0` |  | Committed steps of the task. |
| `attempt` | `integer = 0` |  | Number of the current claim; fences a step that is no longer current. |
| `recoveries` | `integer = 0` |  | Losses of the current step found by the sweeper; 0 after its outcome, an interrupt and a requeue on shutdown. |
| `result` | `jsonb null` |  |  |
| `failure` | `jsonb null` |  | `{ reason, message }` of a `failed` task. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `created_seq` | `bigint` |  | Insertion order only: orders tasks created in one transaction, which share `created_at`. |
| `updated_at` | `timestamp with time zone = now()` |  |  |
| `finished_at` | `timestamp with time zone null` |  |  |
| `deleted_at` | `timestamp with time zone null` |  | Set on every task of a deleted tree, which answers as a missing one; null otherwise. |
| `awaited_step` | `integer null` |  | The parent's `step_no` after the commit that created this child, set once when the parent waits for it; null for a background child. |
| `exclusive_key` | `text null` |  | An opaque string of the creator: one unfinished task of a type holds it at a time; null — none. |

Unique:

- `(type, exclusive_key) where exclusive_key is not null and status in ('queued', 'running', 'waiting')`

Check:

- `status in ('queued', 'running', 'waiting', 'completed', 'failed', 'stopped')`
- `wait_reason in ('messages', 'children', 'human')`
- `(status = 'waiting') = (wait_reason is not null)`

<!-- /table -->

### `runtime_inbox`

Одна строка — сообщение, отправленное задаче: оно ждёт, пока очередной шаг его получит, и после этого помечается доставленным. Строка остаётся и уходит только каскадом вместе с задачей.

<!-- table: runtime_inbox -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `message_id` PK | `uuid` |  |  |
| `recipient_id` | `uuid` | `runtime_tasks.task_id`, cascade |  |
| `seq` | `bigint` |  | Insertion order over the whole table; orders a recipient's messages. |
| `kind` | `text` |  |  |
| `payload` | `jsonb` |  |  |
| `revive` | `boolean = false` |  | Queue a finished recipient again. |
| `delivered_at` | `timestamp with time zone null` |  | When a committed step received the message; null while it waits. |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `runtime_model_calls`

Одна строка — один вызов модели с токенами и стоимостью; по этим строкам считают месячный расход пользователя. Журнал переживает задачу: при её удалении ссылка на неё очищается. Вызовы самой платформы идут без владельца.

<!-- table: runtime_model_calls -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `call_id` PK | `uuid` |  |  |
| `owner_id` | `uuid null` | `identity_users.id`, cascade | The user whose spend it is; null for the platform's own calls, which no user's month counts. |
| `task_id` | `uuid null` | `runtime_tasks.task_id`, set null | Task that made the call; null for a call outside a task or after its tree was deleted. |
| `model` | `text` |  |  |
| `input_tokens` | `integer` |  |  |
| `output_tokens` | `integer` |  |  |
| `cache_read_tokens` | `integer` |  |  |
| `cache_write_tokens` | `integer` |  |  |
| `cost_usd` | `numeric(18, 9)` |  |  |
| `purpose` | `text = 'turn'` |  | What the call was spent on. |
| `called_at` | `timestamp with time zone = now()` |  | Time of the record; the month of a call is counted by UTC. |

Check:

- `purpose in ('turn', 'compaction', 'task_run')`

<!-- /table -->

## Беседы и история

Беседа — это то, что пользователь видит как чат, и то, что ведёт любой запущенный из него агент; дочерние беседы ссылаются на родительскую. История беседы только дописывается, а большие результаты инструментов, список задач сессии, звёзды и отложенные сообщения лежат рядом. Удалённую беседу помечают на задачах движка, поэтому каскады этого раздела при таком удалении не срабатывают и строки остаются.

<!-- diagram -->

```mermaid
erDiagram
    runtime_tasks ||--o| conversations : "id"
    conversations |o--o{ conversations : "parent_id"
    identity_users ||--o{ conversations : "owner_id"
    agent_versions ||--o{ conversations : "agent_version_id"
    conversations |o--o{ conversations : "forked_from_id"
    conversation_sections |o--o{ conversations : "section_id"
    projects |o--o{ conversations : "project_id"
    conversations ||--o{ messages : "conversation_id"
    conversations ||--o{ tool_results : "conversation_id"
    conversations ||--o{ code_calls : "conversation_id"
    conversations ||--o{ conversation_tasks : "conversation_id"
    messages ||--o| message_stars : "conversation_id, seq"
    conversations ||--o{ delayed_messages : "conversation_id"
    identity_users ||--o{ delayed_messages : "owner_id"
    identity_users ||--o{ send_keys : "user_id"
```

<!-- /diagram -->

### `conversations`

Одна строка — беседа одного агента: корневая (с заголовком и местом в списке владельца) или дочерняя. Она принадлежит пользователю и закреплена за версией агента, с которой началась. Физически код её не удаляет.

<!-- table: conversations -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid` | `runtime_tasks.task_id`, cascade |  |
| `parent_id` | `uuid null` | `conversations.id`, cascade | The conversation of the agent that started this one; null on a root — the only mark of a root. |
| `owner_id` | `uuid` | `identity_users.id`, cascade | The user the whole tree runs for; an unchanging copy of the task's owner. |
| `start_call_id` | `text null` |  | The tool call in the parent's conversation that started this one; set exactly when `parent_id` is. |
| `title` | `text null` |  | Set only on a root, which the owner sees as a conversation: its title (empty until one is written) and its last change, the key of the owner's list. |
| `title_set_by_hand` | `boolean = false` |  | The owner set the root's title by hand (a rename): no generated title replaces it (read-marks, owner's decision). |
| `updated_at` | `timestamp with time zone null` |  |  |
| `agent_version_id` | `uuid` | `agent_versions.id`, restrict | The version the conversation started on: the one copy of its definition. |
| `name` | `text` |  | Name of the run: the agent's, the team member's or the one a call gave a temporary agent. |
| `description` | `text` |  |  |
| `model` | `text` |  | The model the turn runs on: the start's choice, then each choice a turn's first step adopted; the executor's name in a conversation with a CLI. |
| `cli` | `jsonb null` |  | Set only in a conversation with a CLI; null — with a model. |
| `reasoning` | `text = 'off'` |  | The reasoning level the turn runs on: the root's start writes the chosen one, every other start `off`. |
| `next_model` | `text null` |  | Set only on a root: the user's choice for the next turn, empty while there is none. |
| `next_reasoning` | `text null` |  |  |
| `subagent` | `text null` |  | The team member of a deep agent's version a subagent run is; null otherwise. |
| `first_run` | `boolean = false` |  | The owner had no earlier conversation on a version of the same agent. |
| `forked_through_seq` | `integer null` |  | Entries up to this one are inherited: a subagent reads them from its parent, a forked root holds a copy of its source's. |
| `forked_from_id` | `uuid null` | `conversations.id`, set null | The conversation a forked root was copied from; set only on a root, together with `forked_through_seq`. |
| `turns` | `integer = 0` |  |  |
| `interrupted` | `boolean = false` |  |  |
| `closed` | `boolean = false` |  | Set when the agent itself finished (`complete` or `fail`). |
| `last_input_tokens` | `integer null` |  | Input tokens of the last model call; drives compaction. |
| `request_start` | `jsonb null` |  | The start every request of the conversation repeats word for word: the constant prompt, the texts of the state sections, the time zone and the last history entry it was built on; null until it is built and after a compaction. |
| `overflowed` | `boolean = false` |  | The last provider overflow has not ended in a model answer yet: the compaction shows tool results by their start, and another overflow fails the agent. |
| `last_task_number` | `integer = 0` |  | The last number given to a task of the session's list; never goes back, so a deleted task's number is not given again. |
| `granted_tools` | `jsonb = '[]'::jsonb` |  | Set on a root: the MCP tools the owner allowed this conversation to call without a card. |
| `seen_through_seq` | `integer = 0` |  | Set on a root: the seq of the last entry of its history the owner has seen. |
| `notification_level` | `text null` |  | Written only on a root: the conversation's own notification level; null — the owner's default. |
| `pinned_at` | `timestamp with time zone null` |  | Set only on a root: the conversation's place in the owner's list — pinned (the time, last pinned first) or in the owner's section; neither — in the dates groups. |
| `section_id` | `uuid null` | `conversation_sections.id`, set null |  |
| `project_id` | `uuid null` | `projects.id`, restrict | Set only on a root, when it is created: the project the conversation belongs to; null — outside projects. |
| `followed_by_assistant` | `boolean = false` |  | Has a meaning only on a root: it tells the owner's assistant how its work ends and when it waits for the owner. |
| `archived_at` | `timestamp with time zone null` |  | Set only on a root: when the owner archived it; the place stays, so a return puts it back. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Check:

- `(start_call_id is not null) = (parent_id is not null)`
- `(title is not null) = (parent_id is null) and (updated_at is not null) = (parent_id is null) and (parent_id is null or (pinned_at is null and section_id is null and archived_at is null and project_id is null))`
- `pinned_at is null or section_id is null`
- `forked_from_id is null or (parent_id is null and forked_through_seq is not null)`
- `reasoning in ('off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')`
- `next_reasoning in ('off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')`
- `(next_model is null) = (next_reasoning is null) and (next_model is null or parent_id is null)`
- `notification_level in ('all', 'decisions_and_failures', 'off')`

<!-- /table -->

### `messages`

Одна строка — запись истории беседы: сообщение, ответ модели, результат инструмента или событие вызова. Записи не меняются и удаляются только каскадом вместе с беседой.

<!-- table: messages -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `conversation_id` PK | `uuid` | `conversations.id`, cascade |  |
| `seq` PK | `integer` |  |  |
| `kind` | `text` |  |  |
| `content` | `jsonb` |  |  |
| `call_id` | `text null` |  | The call a call record is about (`CALL_RECORD_KINDS`); null for every other kind. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(conversation_id, call_id, kind) where kind in ('procedure_operation', 'action_call', 'tool_confirmation', 'tool_decision', 'tool_sent', 'tool_result')`

Check:

- `kind in ('task', 'user_message', 'agent_message', 'child_report', 'model_answer', 'procedure_operation', 'action_call', 'tool_confirmation', 'tool_decision', 'tool_sent', 'tool_result', 'notice', 'event', 'compaction', 'platform_message')`
- `(call_id is not null) = (kind in ('procedure_operation', 'action_call', 'tool_confirmation', 'tool_decision', 'tool_sent', 'tool_result'))`

<!-- /table -->

### `tool_results`

Одна строка — полный результат одного вызова инструмента с замаскированными секретами, из которого агент читает большие ответы по частям. Строка уходит только вместе с беседой.

<!-- table: tool_results -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `conversation_id` PK | `uuid` | `conversations.id`, cascade |  |
| `call_id` PK | `text` |  |  |
| `value` | `jsonb` |  | The value a script reads with `readResult`. |
| `text` | `text` |  | The full text the reading tools page through and search. |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `code_calls`

Одна строка — вызов инструмента, который сделал скрипт `run_code`: что вызвано, с какими аргументами и чем кончилось. Это аудит, строка уходит только вместе с беседой.

<!-- table: code_calls -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `conversation_id` PK | `uuid` | `conversations.id`, cascade |  |
| `run_call_id` PK | `text` |  | `callId` of the `run_code` call in the session's history. |
| `seq` PK | `integer` |  | Number of the call within its run. |
| `tool` | `text` |  |  |
| `server` | `text null` |  | MCP server id; null for built-in and registered tools. |
| `args` | `jsonb` |  |  |
| `outcome` | `text null` |  |  |
| `refusal_reason` | `text null` |  |  |
| `finished_at` | `timestamp with time zone null` |  |  |

Check:

- `outcome in ('success', 'empty', 'tool_error', 'transport_failure', 'refused', 'rejected', 'interrupted', 'unknown', 'auth_required', 'recorded')`
- `refusal_reason in ('tool_not_in_definition', 'no_access', 'tool_disabled', 'not_allowed', 'depth_limit', 'model_not_connected', 'model_not_allowed', 'model_not_configured', 'model_disabled', 'tools_not_supported', 'provider_missing', 'provider_disabled', 'provider_key_missing', 'unknown_agent', 'invalid_arguments', 'not_callable_from_code', 'changing_in_read_run', 'not_in_confirmed_script', 'code_run_limit', 'record_unavailable', 'run_limit', 'read_only', 'shared', 'admin_only', 'builtin', 'name_taken', 'system_name', 'server_not_allowed', 'all_servers_not_allowed', 'agent_not_visible', 'version_conflict', 'looks_like_secret', 'looks_like_instruction', 'memory_changed', 'unattended', 'plan_not_approved', 'unread_message', 'plugin_off', 'desktop_required', 'other_desktop', 'desktop_offline', 'folder_not_chosen')`

<!-- /table -->

### `conversation_tasks`

Одна строка — пункт списка задач, который агент ведёт внутри своей сессии; это не задачи пользователя из раздела [Задачи](#задачи). Пункт удаляется, когда агент убирает его из списка, и вместе с беседой.

<!-- table: conversation_tasks -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `conversation_id` PK | `uuid` | `conversations.id`, cascade |  |
| `number` PK | `integer` |  |  |
| `subject` | `text` |  |  |
| `description` | `text` |  |  |
| `progress_label` | `text null` |  |  |
| `status` | `text = 'pending'` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

Check:

- `status in ('pending', 'in_progress', 'completed')`

<!-- /table -->

### `message_stars`

Одна строка — звезда на сообщении пользователя в его беседе. Снятие звезды удаляет звёзды со всех его сообщений с тем же текстом.

<!-- table: message_stars -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `conversation_id` PK | `uuid` | `messages.conversation_id`, cascade |  |
| `seq` PK | `integer` | `messages.seq`, cascade |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `delayed_messages`

Одна строка — сообщение, которое пользователь отложил на заданное время. Строка удаляется, когда сообщение отправлено или пользователь его отменил; если отправка отклонена, строка остаётся с причиной.

<!-- table: delayed_messages -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `conversation_id` | `uuid` | `conversations.id`, cascade |  |
| `owner_id` | `uuid` | `identity_users.id`, cascade |  |
| `send_at` | `timestamp with time zone` |  |  |
| `message` | `jsonb` |  |  |
| `refusal` | `text null` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

Check:

- `refusal in ('agent_unavailable', 'conversation_closed', 'model_unavailable', 'not_accepted', 'interrupted')`

<!-- /table -->

### `send_keys`

Одна строка — ключ уже принятой отправки, чтобы повтор с тем же ключом ничего не создал. Строки не устаревают и уходят только каскадом вместе с пользователем.

<!-- table: send_keys -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `user_id` PK | `uuid` | `identity_users.id`, cascade |  |
| `send_key` PK | `uuid` |  |  |

<!-- /table -->

## Проекты и секции

Проект объединяет корневые беседы под общим именем, и владелец может открыть его другим через `agent_shares`. Секция — личная папка в списке бесед одного пользователя. Беседа может лежать в проекте и в секции: ссылки на них хранит `conversations`.

<!-- diagram -->

```mermaid
erDiagram
    identity_users ||--o{ projects : "owner_id"
    identity_users ||--o{ project_preferences : "user_id"
    projects ||--o{ project_preferences : "project_id"
    identity_users ||--o{ conversation_sections : "owner_id"
```

<!-- /diagram -->

### `projects`

Одна строка — проект со своим владельцем. Проект переименовывают и открывают другим, но не удаляют: в коде такого действия нет.

<!-- table: projects -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `owner_id` | `uuid` | `identity_users.id`, restrict |  |
| `name` | `text` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `project_preferences`

Одна строка — настройки одного пользователя в одном проекте, общие для всех его компьютеров. Если пользователь убрал все настройки, строка удаляется.

<!-- table: project_preferences -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `user_id` PK | `uuid` | `identity_users.id`, cascade |  |
| `project_id` PK | `uuid` | `projects.id`, cascade |  |
| `sidebar_open` | `boolean null` |  |  |
| `sidebar_width` | `integer null` |  | In pixels. |

Check:

- `sidebar_width between 240 and 460`

<!-- /table -->

### `conversation_sections`

Одна строка — секция списка бесед с именем и местом в порядке владельца. Владелец может удалить секцию: беседы остаются и теряют только ссылку на неё.

<!-- table: conversation_sections -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `owner_id` | `uuid` | `identity_users.id`, cascade |  |
| `name` | `text` |  |  |
| `position` | `integer` |  | The place in the owner's order; the order route rewrites every section of the owner. |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

## Документы и файлы

Документ создаётся в беседе, и его текст правят и люди, и агенты: каждая сохранённая правка — новая версия, а к тексту можно оставлять комментарии. Файл — это неизменяемые байты: загрузка пользователя или то, что сохранил агент. Доступ другим к документу или файлу открывают через `agent_shares`.

<!-- diagram -->

```mermaid
erDiagram
    conversations ||--o{ documents : "conversation_id"
    conversations |o--o{ documents : "proposal_author_id"
    document_versions |o--o{ documents : "id, current_version"
    documents ||--o{ document_versions : "document_id"
    conversations |o--o{ document_versions : "author_id"
    identity_users |o--o{ document_versions : "user_id"
    documents ||--o{ document_comments : "document_id"
    document_comments |o--o{ document_comments : "parent_id"
    identity_users ||--o{ document_comments : "author_id"
    identity_users ||--o{ files : "owner_id"
    conversations |o--o{ files : "added_by"
```

<!-- /diagram -->

### `documents`

Одна строка — документ беседы: название, указатель на текущую версию и не более одного предложения агента, которое ждёт решения человека. Владелец может удалить документ насовсем вместе с версиями, комментариями и доступами.

<!-- table: documents -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `integer` | `document_versions.document_id`, no action |  |
| `conversation_id` | `uuid` | `conversations.id`, cascade |  |
| `title` | `text` |  |  |
| `description` | `text` |  |  |
| `report` | `boolean` |  |  |
| `current_version` | `integer null` | `document_versions.version`, no action | Null only inside the transaction that inserts the document and its version 1. |
| `proposal_text` | `text null` |  |  |
| `proposal_author_id` | `uuid null` | `conversations.id`, no action | The conversation of the agent that changed the proposal last. |
| `proposal_at` | `timestamp (3) with time zone null` |  |  |
| `proposal_base` | `integer null` |  |  |
| `created_at` | `timestamp (3) with time zone = now()` |  |  |
| `updated_at` | `timestamp (3) with time zone = now()` |  |  |

Check:

- `num_nulls(proposal_text, proposal_author_id, proposal_at, proposal_base) in (0, 4)`

<!-- /table -->

### `document_versions`

Одна строка — неизменяемый текст документа в одной версии с отметкой, кто его написал. Удаляется только вместе с документом.

<!-- table: document_versions -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `document_id` PK | `integer` | `documents.id`, cascade |  |
| `version` PK | `integer` |  |  |
| `kind` | `text` |  |  |
| `text` | `text` |  |  |
| `created_at` | `timestamp (3) with time zone = now()` |  |  |
| `author_id` | `uuid null` | `conversations.id`, no action | The conversation of the agent that wrote the text; null — a person wrote it. |
| `user_id` | `uuid null` | `identity_users.id`, no action | The person who saved, reverted or accepted the version; null — the agent wrote it itself. |
| `reverted_from` | `integer null` |  | The version a `reverted` one brought back; null for every other kind. |

Check:

- `kind in ('created', 'changed', 'accepted', 'reverted')`
- `(reverted_from is null) = (kind <> 'reverted')`

<!-- /table -->

### `document_comments`

Одна строка — комментарий человека к фрагменту документа или ответ на комментарий. Удалённый комментарий с ответами теряет только текст; без ответов он удаляется строкой, а последний удалённый ответ забирает с собой и такой пустой комментарий.

<!-- table: document_comments -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `document_id` | `integer` | `documents.id`, cascade |  |
| `parent_id` | `uuid null` | `document_comments.id`, cascade |  |
| `author_id` | `uuid` | `identity_users.id`, no action |  |
| `text` | `text null` |  | Null — the comment is deleted, its replies stay. |
| `quote` | `text null` |  |  |
| `before` | `text null` |  |  |
| `after` | `text null` |  |  |
| `position` | `integer null` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `resolved_at` | `timestamp with time zone null` |  |  |
| `handed_at` | `timestamp with time zone null` |  | When the document's owner handed the comment to the agent; once at most. |

Check:

- `case when parent_id is null then num_nulls(quote, before, after, position) = 0 else num_nonnulls(quote, before, after, position, resolved_at, handed_at) = 0 and text is not null end`

<!-- /table -->

### `files`

Одна строка — файл пользователя вместе с его содержимым в колонке `bytes`. Строка не меняется. Владелец может удалить файл, который сохранил агент; каскадом файл уходит вместе с пользователем или с беседой, где его сохранили.

<!-- table: files -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `owner_id` | `uuid` | `identity_users.id`, cascade |  |
| `added_by` | `uuid null` | `conversations.id`, cascade | The conversation of the agent that saved the file; null for a user's upload. |
| `open_document` | `boolean = false` |  | It holds the snapshot of the document the user had open: only the agent reads it. |
| `mentioned_root_id` | `uuid null` |  | It holds the snapshot of a mention of this root conversation or of its document: seen while that conversation's project is not closed to the file's owner. |
| `name` | `text` |  |  |
| `media_type` | `text` |  |  |
| `kind` | `text` |  |  |
| `size` | `integer` |  | Bytes of `bytes`. |
| `bytes` | `bytea` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

Check:

- `kind in ('image', 'pdf', 'text', 'other')`

<!-- /table -->

## Память и обучение

Память — это записи, которые агент помнит сам или о пользователе; как у документов, текст лежит в версиях, а для поиска по смыслу есть векторы. Обучение — это отдельная беседа тренера, которая изучает агента и предлагает ему новые версии. Обе области ссылаются на каталог агентов.

<!-- diagram -->

```mermaid
erDiagram
    agents |o--o{ memories : "agent_id"
    identity_users |o--o{ memories : "user_id"
    memory_versions |o--o{ memories : "id, current_version"
    memories ||--o{ memory_versions : "memory_id"
    identity_users |o--o{ memory_versions : "author_id"
    models ||--o{ memory_vectors : "model"
    memory_versions ||--o{ memory_vectors : "memory_id, version"
    conversations ||--o| trainings : "id"
    agents |o--o{ trainings : "agent_id"
    agent_versions |o--o{ trainings : "base_version_id"
    identity_users |o--o{ trainings : "activated_by"
    agents |o--o{ trainings : "taken_agent_id"
```

<!-- /diagram -->

### `memories`

Одна строка — запись памяти, принадлежащая ровно одному агенту или одному пользователю. Когда агент забывает запись, появляется версия `deleted`, а строка остаётся. Когда запись удаляет человек, она стирается вместе с версиями и вектором.

<!-- table: memories -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` | `memory_versions.memory_id`, no action |  |
| `agent_id` | `uuid null` | `agents.id`, cascade |  |
| `user_id` | `uuid null` | `identity_users.id`, cascade |  |
| `description` | `text` |  |  |
| `current_version` | `integer null` | `memory_versions.version`, no action | Null only inside the transaction that inserts the record and its version 1. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Unique:

- `(agent_id, description)`
- `(user_id, description)`

Check:

- `num_nonnulls(agent_id, user_id) = 1`

<!-- /table -->

### `memory_versions`

Одна строка — неизменяемая версия записи памяти; автор указан, только если изменение сделал человек. Удаляется только вместе с записью.

<!-- table: memory_versions -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `memory_id` PK | `uuid` | `memories.id`, cascade |  |
| `version` PK | `integer` |  |  |
| `kind` | `text` |  |  |
| `text` | `text null` |  | Null only for `deleted`. |
| `changed_at` | `timestamp with time zone = now()` |  |  |
| `author_id` | `uuid null` | `identity_users.id`, set null | The person who made it (a revert); null — the agent made it. |

Check:

- `kind in ('created', 'changed', 'deleted', 'reverted')`
- `(text is null) = (kind = 'deleted')`

<!-- /table -->

### `memory_vectors`

Одна строка — вектор одной записи памяти, посчитанный embedding-моделью по одной её версии, когда векторы хранятся в Postgres. Это производные данные: их записывает поиск, и они уходят вместе с записью или моделью.

<!-- table: memory_vectors -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `memory_id` PK | `uuid` | `memory_versions.memory_id`, cascade |  |
| `version` | `integer` | `memory_versions.version`, cascade | The version of the record the vector was computed for. |
| `model` | `text` | `models.id`, cascade |  |
| `embedding` | `real[]` |  | As long as the model's dimension; the embeddings service gives unit vectors. |

<!-- /table -->

### `trainings`

Одна строка — одно обучение агента или пробный запуск из чата: бюджет, раунды, попытки и тесты. Её id — это id беседы тренера. Код строку не удаляет, она уходит только каскадом вместе с беседой, агентом или базовой версией.

<!-- table: trainings -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid` | `conversations.id`, cascade |  |
| `agent_id` | `uuid null` | `agents.id`, cascade | Empty only in a test run before its agent is created. |
| `base_version_id` | `uuid null` | `agent_versions.id`, cascade |  |
| `cap_usd` | `numeric(18, 9)` |  |  |
| `capped_at` | `timestamp with time zone null` |  | When the budget stopped the training at its cap; null — it did not. |
| `round` | `integer = 1` |  | The number of a training's latest round, from 1; `retrain` adds one, a test run never changes it. |
| `round_started_at` | `timestamp with time zone = now()` |  | The start of the latest round: the row's insert, then the commit of each `retrain`. |
| `goal` | `text null` |  | The user's goal of the latest round; null — none was given. |
| `base_replays` | `jsonb = '[]'::jsonb` |  | The tasks of the latest round in order with the base's replays; each round writes it anew. |
| `attempts` | `jsonb = '[]'::jsonb` |  | The attempts of every round in order; only the trainer's steps and the proposal write them. |
| `round_ends` | `jsonb = '[]'::jsonb` |  | How each round ended, round k at position k − 1; null while the round has no end. |
| `activated_at` | `timestamp with time zone null` |  | The latest activation of a test run's version; a training writes it into the attempt instead. |
| `activated_by` | `uuid null` | `identity_users.id`, set null |  |
| `description` | `text null` |  | What the chat asked the trainer for; set — the row is a test run. |
| `tests` | `jsonb = '[]'::jsonb` |  | A test run's tests, up to 5 in order; a training's list is empty. |
| `plan` | `jsonb null` |  | The plan of a test run the user confirmed; null before it. |
| `taken_agent_id` | `uuid null` | `agents.id`, set null | The existing agent the user took instead of a new one; set — the test run is over. |

Check:

- `(agent_id is null) = (base_version_id is null)`

<!-- /table -->

## Задачи

Задача — это то, что пользователь поручил агенту: название и инструкция, а по желанию ещё время, разовое или с повторами. В той же таблице лежат активности ассистента — цели, над которыми он работает для пользователя; активности тоже можно задать время. Каждая отправка инструкции оставляет строку запуска, а у активности есть ещё лента записей о ходе работы. Это не задачи движка из `runtime_tasks`: там лежит каждый запуск агента.

<!-- diagram -->

```mermaid
erDiagram
    identity_users ||--o{ tracker_tasks : "owner_id"
    agents |o--o{ tracker_tasks : "agent_id"
    conversations |o--o{ tracker_tasks : "conversation_id"
    tracker_tasks ||--o{ tracker_task_runs : "task_id"
    conversations |o--o{ tracker_task_runs : "conversation_id"
    messages |o--o{ tracker_task_runs : "conversation_id, answer_seq"
    tracker_tasks ||--o{ tracker_task_events : "task_id"
```

<!-- /diagram -->

### `tracker_tasks`

Одна строка — задача пользователя или активность ассистента, их различает `led_by`. В строке лежат инструкция (у активности это цель), агент, правило повторения с часовым поясом, ближайший срок, пауза и беседа для запусков. Состояние задачи пользователя не хранится: его считают при каждом чтении по времени задачи, последнему запуску и беседе этого запуска. У активности есть хранимый статус. Владелец может удалить строку насовсем вместе с запусками и лентой; беседы остаются.

<!-- table: tracker_tasks -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `owner_id` | `uuid` | `identity_users.id`, cascade |  |
| `led_by` | `text = 'user'` |  | Whose work the row is: a task of the user or an activity of the assistant. |
| `title` | `text` |  |  |
| `status` | `text null` |  | Of an activity; null for a task of the user, whose state is computed. |
| `instruction` | `text` |  | What a run sends to the agent; the goal of an activity. |
| `agent_id` | `uuid null` | `agents.id`, cascade | The library agent of the chip; null — the chat agent. |
| `rule` | `jsonb null` |  | When it runs, in local time of `time_zone`; null for a task without a time. |
| `time_zone` | `text null` |  |  |
| `rule_set_at` | `timestamp with time zone null` |  | The moment the rule was saved, which `every_hours` terms count from. |
| `ends_on` | `date null` |  | The last day of the repeats, inclusive, as the string `YYYY-MM-DD`; null — no end. |
| `next_run_at` | `timestamp with time zone null` |  | The term the pass waits for; null while paused and when no run is ahead. |
| `paused` | `boolean = false` |  |  |
| `conversation_id` | `uuid null` | `conversations.id`, no action | The conversation the runs answer in; null until the first run opens it and with `new_chat_per_run`. |
| `new_chat_per_run` | `boolean = false` |  |  |
| `access` | `text = 'read'` |  | What a run does without a person. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  | The last change: an edit, a run, an answer or an entry of an activity. |

Check:

- `status in ('in_progress', 'needs_decision', 'done', 'failed', 'cancelled')`
- `access in ('read', 'full')`
- `num_nulls(rule, time_zone, rule_set_at) in (0, 3)`
- `next_run_at is null or (rule is not null and not paused)`
- `not new_chat_per_run or conversation_id is null`

<!-- /table -->

### `tracker_task_runs`

Одна строка — одна отправка инструкции задачи или активности: беседа, куда ушла инструкция, или причина отказа. Задача без времени отправляет инструкцию сразу при создании; если эта отправка отклонена, не создаётся ни задача, ни запуск. Ссылка на сообщение с ответом сначала пустая и заполняется, когда работа закончена. Строка удаляется только вместе с задачей.

<!-- table: tracker_task_runs -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `task_id` | `uuid` | `tracker_tasks.id`, cascade |  |
| `conversation_id` | `uuid null` | `conversations.id`, no action; `messages.conversation_id`, no action | The conversation the instruction went to; null when the send was refused. |
| `opened` | `boolean = false` |  | The run opened its conversation. |
| `answer_seq` | `integer null` | `messages.seq`, no action | The message of the conversation that answers the run; null until the work ends. |
| `refusal` | `text null` |  | Why the send was refused; null when it was sent. |
| `created_at` | `timestamp (3) with time zone = now()` |  | In whole milliseconds, the precision a page of runs continues from. |

Unique:

- `(conversation_id) where opened`

Check:

- `refusal in ('agent_unavailable', 'conversation_closed', 'model_unavailable', 'not_accepted', 'interrupted')`
- `(conversation_id is null) = (refusal is not null) and (conversation_id is not null or (not opened and answer_seq is null))`

<!-- /table -->

### `tracker_task_events`

Одна строка — запись о ходе работы в ленте активности ассистента: текст, новый статус, если запись его меняет, и ссылки на то, о чём она. У задач пользователя таких записей нет. Запись не меняется и удаляется вместе с активностью.

<!-- table: tracker_task_events -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `task_id` | `uuid` | `tracker_tasks.id`, cascade |  |
| `text` | `text` |  |  |
| `status` | `text null` |  | The status the entry changed the activity to; null when it changed none. |
| `links` | `text[] = '{}'::text[]` |  | The addresses of the records the entry is about. |
| `created_at` | `timestamp with time zone = now()` |  |  |

Check:

- `status in ('in_progress', 'needs_decision', 'done', 'failed', 'cancelled')`

<!-- /table -->

## Приложения

Приложение — это запись каталога вида `app`, отдельной таблицы самих приложений нет. Здесь лежат данные, которые приложения хранят, и согласия пользователей на запуск чужих приложений.

<!-- diagram -->

```mermaid
erDiagram
    agents ||--o{ app_records : "app_id"
    identity_users ||--o{ app_consents : "viewer_id"
    agents ||--o{ app_consents : "app_id"
```

<!-- /diagram -->

### `app_records`

Одна строка — JSON-объект в именованной коллекции приложения, общий для всех, кто это приложение открывает. Запись удаляется по запросу приложения; удалённое приложение скрывает свои записи пометкой на нём самом.

<!-- table: app_records -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `app_id` | `uuid` | `agents.id`, cascade |  |
| `collection` | `text` |  |  |
| `data` | `jsonb` |  | The record's data without the server's fields. |
| `created_at` | `timestamp with time zone = now()` |  |  |
| `updated_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `app_consents`

Одна строка — согласие пользователя запускать чужое приложение в конкретной версии; для новой версии нужно новое согласие. Строки только добавляются и уходят каскадом вместе с пользователем или приложением.

<!-- table: app_consents -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `viewer_id` PK | `uuid` | `identity_users.id`, cascade |  |
| `app_id` PK | `uuid` | `agents.id`, cascade |  |
| `version` PK | `integer` |  |  |
| `created_at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

## Настройки, аудит и уведомления

Настройки платформы, журнал значимых действий и адреса браузеров для push-уведомлений. Друг с другом эти таблицы не связаны.

<!-- diagram -->

```mermaid
erDiagram
    identity_users |o--o{ settings : "updated_by"
    identity_users ||--o{ push_subscriptions : "user_id"
    audit_events
```

<!-- /diagram -->

### `settings`

Одна строка — одна группа настроек платформы под своим ключом. Строки для всех ключей создают миграции, код их только обновляет.

<!-- table: settings -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `key` PK | `text` |  |  |
| `value` | `jsonb` |  |  |
| `updated_at` | `timestamp with time zone null` |  | Null while the defaults of the migration stand. |
| `updated_by` | `uuid null` | `identity_users.id`, set null | The administrator of the last change; null while the defaults stand. |

Check:

- `key in ('sign_in_settings', 'library_settings', 'tool_result_settings', 'model_defaults', 'self_learning_settings', 'organisation_instructions', 'appearance_settings', 'running_agents_settings', 'file_settings', 'web_push_keys', 'nightly_review_state', 'vector_store_settings')`

<!-- /table -->

### `audit_events`

Одна строка — событие аудита: кто, что и с каким объектом сделал, состояние до и после и исход; секреты замаскированы. Внешних ключей нет, и код строки не удаляет.

<!-- table: audit_events -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `kind` | `text` |  |  |
| `actor` | `text` |  | User id or `system`. |
| `object_type` | `text null` |  |  |
| `object_id` | `text null` |  |  |
| `before` | `jsonb null` |  | Secrets and passwords are already masked by `AuditLog`. |
| `after` | `jsonb null` |  |  |
| `outcome` | `text` |  |  |
| `reason` | `text null` |  |  |
| `at` | `timestamp with time zone = now()` |  |  |

<!-- /table -->

### `push_subscriptions`

Одна строка — подписка одного браузера пользователя на push-уведомления. Строка удаляется при выходе на этом устройстве, при отключении учётной записи и когда push-сервис отвечает, что подписки больше нет.

<!-- table: push_subscriptions -->

| Column | Type | Reference, on delete | Note |
|---|---|---|---|
| `id` PK | `uuid = gen_random_uuid()` |  |  |
| `user_id` | `uuid` | `identity_users.id`, cascade |  |
| `endpoint` | `text` |  | The push service's address of this browser; whoever knows it and the keys can send to it. |
| `p256dh` | `text` |  | The browser's encryption keys of `PushSubscription.toJSON()`. |
| `auth` | `text` |  |  |
| `language` | `text` |  | The interface language of the tab that last wrote the subscription; the language of the push texts. |
| `written_at` | `timestamp with time zone = now()` |  | The time of the last write. |

Unique:

- `(endpoint)`

Check:

- `language in ('en', 'ru')`

<!-- /table -->
