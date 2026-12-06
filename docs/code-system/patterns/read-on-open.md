# Чтение при открытии

## Problem

Экран читает свои данные с сервера, когда его открыли, и показывает загрузку, ошибку с «Повторить» и, у списка, «Показать ещё». Живого обновления нет: после своего изменения экран читает данные заново. Признак: данные нужны одной странице и не нужны оболочке, когда человек с неё ушёл.

## Shape

- **`useResource(load, key)`** — общий хук веба: зовёт `load` при монтировании и при смене `key`, отдаёт `status` (`loading`, `ready`, `error`), `data`, `error` и `reload()`. Ответ на прежний `key` и ответ после ухода со страницы отбрасываются через `AbortController`.
- **`usePagedResource(loadPage, key)`** — то же для курсорного списка: `items`, `nextCursor`, `loadMore()` со своим состоянием ошибки подгрузки; при ошибке подгрузки загруженные строки остаются.
- **`load`** — функция модуля области клиента API ([web-api-client.md](./web-api-client.md)); ответ уже разобран схемой.
- **Изменение** — вызов функции модуля области из обработчика события, затем `reload()` каждого ресурса, который изменение затронуло. Ответ изменения со старыми данными экран не склеивает.
- **Ожидающее значение** — когда выбор сотрудника должен стоять на экране до ответа (статус, поле, колонка карточки), экран держит в своём состоянии выбранное значение и `data`, поверх которого оно сделано. Пока `data` хука — тот же объект, экран показывает данные с наложенным значением; новое чтение приходит новым объектом и само заменяет выбор сохранённым значением, поэтому отказ возвращает прежнее без отката. Экрану, где за одно сохранение успевают выбрать ещё раз, нужен и счёт идущих сохранений: значение держится, пока идёт хоть одно, следующий выбор строится на нём, а отказ снимает только свои поля. Правила наложения — чистые функции ([pure-decision.md](./pure-decision.md)).
- **Ошибку чтения** хук пишет в лог один раз через `describeApiError`; экран показывает её состоянием таблицы или страницы.
- **Состояния на экране** — `status` хука переходит в состояния [data-table](../../design-system/components/data-table.md): Loading, Error, Empty, Partial.

## Reference

- `useResource` и `usePagedResource` в `apps/web` ([design-admin.md](../../features/enterprise-access/design-admin.md), KD-4)
- ожидающее значение: `apps/web/src/features/tracker/pending-edit.ts` — правка экрана задачи с идущими сохранениями; `PendingMove` в `apps/web/src/features/tracker/board-columns.ts` — статус карточки доски до следующего ответа списка ([tracker-extras/design-web.md](../../features/tracker-extras/design-web.md), KD-3, KD-5)

## Not For

| Looks like | Use instead |
|---|---|
| список, который обновляет поток событий и видит вся оболочка | [shell-store.md](./shell-store.md) |
| значение, которое читают один раз на загрузку страницы несколько компонентов | общее значение модуля или значение `CurrentUser` |
| кэш между страницами, фоновое обновление | не нужен: данные читаются при открытии; библиотека кэша — отдельное решение |

## Used In

- [design-admin.md](../../features/enterprise-access/design-admin.md) — KD-4: таблицы и страницы записей панели
- [design-web.md](../../features/custom-agents/design-web.md) — страницы библиотеки и раздел панели «Агенты»
- [design-training-web.md](../../features/self-learning/design-training-web.md) — состояние обучения на карточке и экран результата обучения
- [design-notepad.md](../../features/self-learning/design-notepad.md) — документ в карточке отчёта и вкладка «Документы» панели беседы; перечитываются по `live.onChange` с видами `entries`, `state` и `documents`, как список задач (KD-7)
- [design-schedules.md](../../features/schedules-search-memory/design-schedules.md) — страницы расписаний перечитываются хуком `useReloadOnAnyChange` по изменениям `state`, `summary` и `deleted` потока событий
- [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md) — диалог истории записи; таблица памяти перечитывается после возврата
- [turn-context/design-web.md](../../features/turn-context/design-web.md) — список моделей выбора модели перечитывается при открытии меню; форма предела работающих агентов (KD-1, KD-6)
- [composer-context/design-web.md](../../features/composer-context/design-web.md) — варианты списка после `@` по введённому тексту и страницы окна «Мои промпты» (KD-2, KD-7)
- [document-coediting/design-web.md](../../features/document-coediting/design-web.md) — вкладка документа перечитывается на каждое изменение беседы, включая `documents`, и показывает ответ операции до следующего чтения; виды «Версии» и «Версия» (KD-3, KD-4)
- [tracker-extras/design-web.md](../../features/tracker-extras/design-web.md) — ключ «Задач» из вида, статуса, метки и порядка (KD-1); ожидающий статус карточки доски (KD-3) и ожидающая правка экрана задачи (KD-5)
- [mcp-source-notes/design-core.md](../../features/mcp-source-notes/design-core.md) — блок заметки на странице сервера панели (KD-5)
