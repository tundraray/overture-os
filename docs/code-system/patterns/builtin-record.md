# Встроенная запись

## Problem

Платформа поставляет строки, без которых система не работает: роль «Супер-администратор», строки ключей настроек, агентов по умолчанию и агента `deep-research`. Администратор может часть из них править. Признак: строка нужна в каждой базе с постоянным id или ключом.

## Shape

- **Где лежат** — в миграциях пакета `db`. Исходные встроенные строки — в custom-миграции `0001_builtin_rows`. Новую или изменённую строку приносит добавленная custom-миграция (`drizzle-kit generate --custom`), которую пишут руками. Миграцию, которая есть на `main`, не правят.
- **Агенты по умолчанию** — по одному на тип задачи: `builtin_key` равен `chat`, `assistant`, `agent`, `deep_agent`, `trainer` или `judge`. У каждого агента постоянный id и версия 1 без автора ([immutable-versions.md](./immutable-versions.md)). Записи с ключами `chat`, `assistant`, `trainer` и `judge` по имени и чипом не запускаются: главный чат и ассистент — сами корни своих бесед, а тренера и судью начинает только обучение. `deep-research` лежит там же без ключа, с долей «всем», и дальше это обычный системный агент.
- **Новое содержимое** — приходит добавленной миграцией. Существующая база получает его командой `pnpm db:migrate`, без пересоздания. Новое определение агента — следующая версия; указатель переходит на неё, только если стоит на прежней встроенной версии, поэтому правка администратора остаётся активной.
- **Проверка** — тест на новой базе разбирает строки агентов схемой их вида. Сломанная строка ломает тест в CI, а не запуск сервера.
- **Имя на языке страницы** — имя агента по умолчанию и роли, равное заданному в `BUILTIN_NAMES` из `contracts`, показывается на языке страницы из каталога (`seededBuiltinKey`); имя, которое дал администратор, — как есть ([interface-text.md](./interface-text.md)).

## Reference

- `packages/db/src/migrations/0001_builtin_rows.sql` — встроенные строки

## Not For

| Looks like | Use instead |
|---|---|
| агент сотрудника или системный агент, которого создал администратор | маршруты через `LibraryService` и `LibraryPanelService`, инструменты записей через `LibraryChatService` |
| значение, которое администратор настраивает для всей платформы | [keyed-settings.md](./keyed-settings.md); строку ключа по умолчанию создаёт миграция, как любую встроенную строку |
| новое поле содержимого со значением по умолчанию | значение по умолчанию в схеме вида; строки не переписываются |

## Used In

- [design-agent-types.md](../../features/deep-agents/design-agent-types.md) — промпт встроенного `chat` называет `start_deep_agent` и инструменты записей (KD-2)
- [design-schema.md](../../features/data-model/design-schema.md) — встроенные строки лежат в custom-миграциях, изменения добавляют новую (KD-7)
- [design-agents.md](../../features/data-model/design-agents.md) — агенты по умолчанию и `deep-research` в исходной миграции встроенных строк (KD-4)
- [design-training.md](../../features/self-learning/design-training.md) — встроенный тренер с ключом `trainer` и права обучать у роли «Супер-администратор» (KD-1, KD-8)
- [judge-agent design-server.md](../../features/judge-agent/design-server.md) — встроенный судья с ключом `judge`, ребёнок тренера (KD-1)
- [personal-assistant design-core.md](../../features/personal-assistant/design-core.md) — встроенный ассистент с ключом `assistant`, корень вечного разговора (KD-1)
- [personal-assistant design-overview.md](../../features/personal-assistant/design-overview.md) — версия 2 встроенного ассистента приходит миграцией (KD-6)
- [personal-assistant design-sources.md](../../features/personal-assistant/design-sources.md) — следующие версии ассистента и трёх записей исследователей одной миграцией (KD-7, KD-8)
