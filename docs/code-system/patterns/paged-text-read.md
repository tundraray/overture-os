# Чтение текста страницами

## Problem

Агенту нужен текст, который больше разумной доли контекста модели: полный результат вызова инструмента, документ блокнота, текстовый файл беседы. Отдать его целиком нельзя, а резать по символам — значит терять строки на границе. Признак: инструмент чтения, который отдаёт модели сохранённый текст произвольной длины.

## Shape

- **Страница** — чистая функция `pageOf` пакета `agents` над строкой: смещение — номер строки от 1, необязательный `limit` строк и предел токенов страницы. Строка кончается на `\n` или через 2 000 символов, поэтому склеенные страницы дают исходный текст без потерь.
- **Предел** — `readMaxTokens` ключа `tool_result_settings`, который инструмент читает на каждый вызов ([keyed-settings.md](./keyed-settings.md)). Один предел на все инструменты чтения.
- **Ответ** — страница начинается заголовком с номерами строк и смещением следующей страницы, последняя говорит, что текст кончился. Смещение за концом — ошибка инструмента с числом строк.
- **Источник** — инструмент сам находит текст среди того, что видит вызывающий (`ToolCaller`), и отвечает одинаково на чужой и на несуществующий id. Двоичные данные он сначала декодирует в текст; страница работает только со строкой.
- **Аргументы** — id текста, `offset`, `limit`; одна форма у всех инструментов чтения.

## Reference

- `packages/agents/src/tools/results/large-result.ts` — `pageOf` и `linesOf`
- `packages/agents/src/tools/results/large-result.ts` — `PageArgsShape`, `readPage` и `pageAnswer`: одна форма аргументов и один ответ (страница или ошибка инструмента за концом) у всех инструментов чтения
- `packages/agents/src/tools/results/tool-result-tools.ts` — `read_tool_result`

## Not For

| Looks like | Use instead |
|---|---|
| текст, который модель должна видеть на каждом шаге | [step-prompt-block.md](./step-prompt-block.md) |
| поиск строк по слову внутри текста | `search_tool_result` |
| обработка всего текста кодом без контекста модели | `run_code` |

## Used In

- [design-notepad.md](../../features/self-learning/design-notepad.md) — `notepad_read` по документу блокнота
- [conversation-files/design-server.md](../../features/conversation-files/design-server.md) — `read_file` по тексту файла беседы (KD-5)
- [descendant-history/design-core.md](../../features/descendant-history/design-core.md) — `read_agent_history` по тексту истории потомка; `agentId` у `read_tool_result` и `search_tool_result` (KD-2, KD-3)
- [personal-assistant/design-recall.md](../../features/personal-assistant/design-recall.md) — `read_place`: одно место по ссылке вместо id и соседние записи на первой странице (KD-1, KD-8)
