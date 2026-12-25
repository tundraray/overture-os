# Полнотекстовое чтение истории

## Problem

Экран ищет слова в текстах бесед сотрудника в любой форме и без учёта регистра. Признак: запрос сотрудника по словам к записям истории, названиям или сохранённым результатам.

## Shape

- **Выражение индекса** — `searchVector` из схемы `db` над текстом записи (`messageText`); один и тот же вызов строит и частичный GIN-индекс `messages_text_search_idx`, и условие запроса, поэтому планировщик берёт индекс. Условие видов запроса — `SEARCHED_MESSAGE_KINDS` или его часть.
- **Слова** — CTE `words` в `ConversationSearchRepository`: слова запроса по конфигурации `russian`, каждое префиксом своей основы. Нестрогий запрос добавляет укороченную основу; служба повторяет первую пустую страницу нестрого.
- **Владелец и живая беседа** — соединение записи с беседой и её задачей с владельцем из сеанса и без пометки удаления, в том же запросе.
- **Страница** — порядок по времени и ключу с непрозрачным курсором; запрос отдаёт на строку больше страницы, чтобы знать, есть ли следующая.
- **Где живёт** — новый запрос по словам кладётся в `ConversationSearchRepository` рядом с поиском по беседам и берёт оттуда построитель слов; правила отбора и порядка задаёт его служба.

## Reference

- `packages/db/src/repositories/conversation-search.repository.ts` — поиск по беседам

## Not For

| Looks like | Use instead |
|---|---|
| выбор по подстроке названия в коротком списке, как варианты упоминания | обычное условие без учёта регистра в репозитории своей таблицы |
| поиск по смыслу | [derived-vector-index.md](./derived-vector-index.md) |
| текст, который агент читает частями | [paged-text-read.md](./paged-text-read.md) |

## Used In

- [schedules-search-memory/design-conversation-search.md](../../features/schedules-search-memory/design-conversation-search.md) — поиск по беседам (KD-1)
- [composer-context/design-server.md](../../features/composer-context/design-server.md) — история отправленного (KD-5)
- [history-organisation/design-server.md](../../features/history-organisation/design-server.md) — фильтр «только архив» на корне найденного места (KD-3)
- [chat-elements/design-api.md](../../features/chat-elements/design-api.md) — отбор мест одной беседы (KD-6)
