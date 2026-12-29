# Пакет `db`

Одна база процесса: пул `pg`, клиент Drizzle, `Db` — вход в базу с транзакциями, модель схемы `app` всех таблиц, миграции и репозитории всех таблиц. Других мест с запросами к таблицам в коде нет ([ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md)); выбор Drizzle и схемы `app` — [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md).

```mermaid
---
title: "db · что отдаёт DbModule"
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
flowchart LR
    root["AppModule<br/>или сборка теста"]
    module["DbModule<br/>forRootAsync"]
    conn["DATABASE_CONNECTION<br/>пул и клиент"]
    dbin["Db<br/>client и транзакции"]
    repos["репозитории<br/>по таблицам"]
    users["сервисы<br/>runtime, agents, apps/api"]
    pg[("Postgres")]
    root -->|"настройки пула"| module
    module --> conn
    module --> dbin
    module --> repos
    conn --> pg
    users -->|"db.transaction"| dbin
    users -->|"зовут"| repos
    repos -->|"db.client"| dbin
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class root,module,conn,dbin,repos,users,pg unchanged
```

`DbModule` глобальный: его провайдеры видит каждый модуль без импорта. Настройки пула приходят из фабрики `forRootAsync`. Ошибки клиентов пула модуль пишет через `LOGGER`, а пул закрывает в `onApplicationShutdown`, после остановки воркеров ([composition-root.md](../patterns/composition-root.md)).

`Db` помнит транзакцию, открытую в текущем асинхронном контексте. Репозиторий шлёт запрос через `db.client` и поэтому сам входит в транзакцию, которую открыл любой сервис выше по вызову ([repository-over-transaction.md](../patterns/repository-over-transaction.md)).

## Правила

- **Новая таблица** — файл в `src/schema/`, миграция генерируется здесь же, запросы к ней — в репозитории `src/repositories/`. Схему `app` создаёт мигратор, а не модель: генератор не пишет `CREATE SCHEMA`.
- **Изменение схемы** добавляет миграцию (`pnpm db:generate --name <what_changes>`). Миграцию, которая есть на `main`, не правят, не генерируют заново и не перенумеровывают, как и её снимок и запись журнала. Миграцию своей ветки до слияния можно сгенерировать заново. Миграция проходит на базе со строками: сгенерированный оператор, который на ней не проходит, до слияния правят руками, наименьшей правкой, и схема остаётся равна `src/schema`. Что генератор не выражает, лежит в своей custom-миграции (`--custom`), которую пишут руками. Так же существующие строки получают новое обязательное поле сохранённого jsonb. Где лежат встроенные строки, говорит [builtin-record.md](../patterns/builtin-record.md).
- **Имя** таблицы говорит, что в ней лежит (`conversations`, `agent_versions`); файл схемы, символ таблицы, файл и класс репозитория и типы строк называются по таблице (`ConversationsRepository`, `ConversationRow`). Репозиторий может держать группу таблиц, которые читаются вместе.
- **Настройки** платформы — одна таблица `settings`, строка на ключ, и `SettingsRepository` ([keyed-settings.md](../patterns/keyed-settings.md)).
- **Репозиторий** — класс, который получает `Db` в конструкторе; в нём только запросы и типы строк, без параметра транзакции и без блокировок строк ([repository-over-transaction.md](../patterns/repository-over-transaction.md)). Новый класс добавляется в `REPOSITORIES`.
- **Полнотекстовые индексы** — GIN-индексы над выражениями на `conversations`, `messages` и `tool_results`. Выражение текста и вектора (`searchedText`, `searchVector`, `SEARCH_CONFIG`) определено один раз: его берут и индекс, и запрос `ConversationSearchRepository`, иначе планировщик не возьмёт индекс ([design-conversation-search.md](../../features/schedules-search-memory/design-conversation-search.md), KD-1 – KD-3).
- **Расписания** — таблицы `schedules` и `schedule_runs` и один `SchedulesRepository`. Не больше одной строки истории на срок расписания, не считая ручных запусков, держит частичный уникальный индекс, а не чтение перед вставкой ([design-schedules.md](../../features/schedules-search-memory/design-schedules.md), KD-1).
- **Версии памяти** — `memory_versions` рядом с `memories`, запросы обеих в `MemoriesRepository`. У репозитория нет правки и удаления версий: версии только вставляются и уходят каскадом при стирании записи ([design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md), KD-1). Условие видимости записей запуску — одно: из него строятся запрос оглавления и запрос поиска.
- **Векторы памяти** — `memory_vectors`: строка на запись с версией и моделью, для которых посчитан вектор, вектор в колонке `real[]`. Строка уходит каскадом вместе с записью и вместе с моделью. Свой репозиторий отвечает на три вопроса поиска по id записей; близость считает запрос, расширений Postgres нет ([derived-vector-index.md](../patterns/derived-vector-index.md)).
- **Версии документов** — `document_versions` рядом с `documents`, запросы обеих в `DocumentsRepository`, по тому же правилу: версии только вставляются, текст документа лежит только в них, а предложение агента — поля строки `documents` ([document-coediting/design-server.md](../../features/document-coediting/design-server.md), KD-1, KD-3).
- **Файлы беседы** — таблица `files` и `FilesRepository`; байты — колонка `bytea`, драйвер отдаёт их как `Buffer`. Тип колонки объявлен в схеме один раз. У репозитория нет правки и удаления строк, а байты он читает только по id вместе с владельцем ([conversation-files/design-server.md](../../features/conversation-files/design-server.md), KD-1).
- **Типы строк** (`RuntimeTaskRow` и подобные) экспортирует `@overture-os/db`, и пакеты выше работают с ними, а не объявляют свои.
- **Миграции** применяет команда миграций `apps/api`. Сервер при старте только проверяет, что неприменённых миграций нет (`assertNoPendingMigrations`), и сам их не применяет.
