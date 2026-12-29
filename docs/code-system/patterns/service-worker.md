# Service worker

## Problem

Браузер должен сделать что-то, когда ни одной вкладки Overture OS нет: принять push, показать системное уведомление, обработать клик по нему. Такой код исполняет только service worker — скрипт сайта, который браузер запускает в фоне сам. Признак: событие приходит в браузер не через страницу, а через сервис производителя браузера или систему устройства.

## Shape

- **Скрипт** — один простой файл `apps/web/public/sw.js` в корне сайта, scope `/`. Он ничего не импортирует из приложения и не проходит сборку Next: ни логгера, ни каталога переводов, ни клиента API в нём нет. Поэтому текст, который он показывает, приходит готовым в данных события, и адрес страницы — тоже: у `notice` это поле `path`. Сам скрипт строит только адреса беседы и «Мой доступ», по тем же правилам, что `packages/client/src/shell-route.ts`; новый вид уведомления своего адреса в скрипт не добавляет.
- **Только события браузера** — `push` и `notificationclick`. Обработчика `fetch` нет: страницы, API и поток событий идут мимо скрипта. Новая версия скрипта берёт управление сразу.
- **Работу делает вкладка.** Регистрирует скрипт, подписывает браузер, зовёт API и пишет лог вкладка: стор оболочки `notifications` ([shell-store.md](./shell-store.md)) через функции области ([web-api-client.md](./web-api-client.md)). Скрипт передаёт вкладке событие сообщением, а вкладка выполняет его своим обычным путём — с вопросом об уходе и фокусом.
- **Доставка в образ** — сборка `output: 'standalone'` не кладёт `public/` в образ, поэтому `apps/web/Dockerfile` копирует `apps/web/public` рядом с `.next/static`.
- **Тесты** — в jsdom нет `navigator.serviceWorker` и `PushManager`. Код вкладки начинает работу с service worker, только когда они есть, поэтому тесты оболочки его не задевают; тест, которому он нужен, подставляет эти объекты сам. Сам скрипт проверяется в браузере.

## Reference

- `apps/web/public/sw.js` и подключение в сторе `apps/web/src/lib/shell/notifications-store.ts`

## Not For

| Looks like | Use instead |
|---|---|
| уведомление, пока вкладка открыта | `useAttentionNotifications` из `@overture-os/ui`; вкладка показывает его через `new Notification` |
| кэш страниц и работа без сети | не строится (attention-push PRD, Won't Have) |
| значение, которое нужно странице с первого кадра | cookie ([pre-paint-preference.md](./pre-paint-preference.md)) |

## Used In

- [attention-push/design-web.md](../../features/attention-push/design-web.md) — KD-1, KD-3: показ push и клик по нему
- [attention-push/design-server.md](../../features/attention-push/design-server.md#notice-contract) — Notice contract: уведомление не о беседе с готовым адресом страницы
