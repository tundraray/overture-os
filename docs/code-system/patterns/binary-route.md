# Маршрут с файлом

## Problem

Маршрут `apps/api` принимает от браузера файл или отдаёт его на скачивание. Контроллеры приложения работают с JSON, а общий разборщик тела принимает JSON не больше 2 МБ. Признак: тело или ответ маршрута — байты, а не объект контракта.

## Shape

- **Приём** — тело `multipart/form-data` с одной частью файла, которую разбирает multer из `@nestjs/platform-express`, в памяти. Имя части разбирается как UTF-8 (`defParamCharset`), иначе кириллица искажается. Общий разборщик JSON в `configureApp` не трогают и глобального разборщика сырого тела не добавляют.
- **Предел** — из ключа настроек, прочитанного на каждый запрос, а не из параметра, заданного при старте: правка администратора действует со следующего запроса. Приём обрывается, как только тело больше предела, и маршрут отвечает 413 со своим кодом и пределом в теле.
- **Логика** — контроллер отдаёт байты, имя и тип сервису и возвращает JSON-ответ через `loggedRoute`, как любой маршрут. Решения о содержимом (вид, проверка предела для других писателей) живут в сервисе, а не в контроллере.
- **Отдача** — контроллер возвращает `StreamableFile` с типом содержимого, `Content-Disposition: attachment` с именем в UTF-8 и `X-Content-Type-Options: nosniff`. Ответ-вложение не даёт загруженному HTML открыться страницей адреса продукта; тег `<img>` такой ответ всё равно показывает.
- **Права** — маршрут стоит под `SessionGuard` ([auth-boundary.md](./auth-boundary.md)); отдача находит файл через объект, к которому сотрудник имеет доступ, и отвечает 404 одинаково на чужой и на несуществующий.
- **Лог** — id, размер, тип и имя; байты и текст файла в лог не идут ([logging.md](./logging.md)).

## Reference

- `apps/api/src/chat/files.controller.ts` — загрузка файла беседы
- `apps/api/src/chat/threads/threads.controller.ts` — скачивание файла беседы

## Not For

| Looks like | Use instead |
|---|---|
| большой JSON-объект | общий разборщик JSON; предел поднимают в `configureApp` |
| текст, который читает агент | инструмент чтения ([paged-text-read.md](./paged-text-read.md)) |
| переход по адресу с редиректом | `@Res()` маршрутов входа и подключения MCP |

## Used In

- [conversation-files/design-server.md](../../features/conversation-files/design-server.md) — `POST /api/files` и `GET /api/threads/:threadId/files/:fileId` (KD-3)
- [history-organisation/design-server.md](../../features/history-organisation/design-server.md) — `GET /api/threads/:threadId/export` и `POST /api/threads/import` с одним полем отметки (KD-5)
