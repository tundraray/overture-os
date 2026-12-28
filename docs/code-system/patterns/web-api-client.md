# Клиент API веба

## Problem

Код веба зовёт API: читает список, сохраняет форму, удаляет запись. Признак: любое место в `apps/web`, которому нужен ответ сервера. Если каждый такой кусок пишет свой `fetch`, обход обработчика 401, потеря кода ошибки и неразобранные ответы появляются по одному на модуль.

## Shape

- **Ядро запроса `apiRequest`** — единственное место, где веб вызывает `fetch` к API. Оно зовёт путь `/api/...` без адреса, то есть на адресе самого веба, а сервер Next пересылает такие запросы в API ([design-web-image.md](../../features/web-image/design-web-image.md), KD-1, KD-2). Ядро шлёт cookie сеанса, методы `GET`, `POST`, `PUT`, `PATCH`, `DELETE` и тело JSON или форму `FormData` как есть — с границей частей от браузера, когда ход отправки не нужен; разбирает ответ zod-схемой, которую передал вызывающий, и бросает `ApiRequestError`. Поток событий и переходы вкладки тоже берут путь без адреса.
- **`ApiRequestError`** — вид (`not_found`, `http`, `invalid_response`, `network`), статус, `code` из `errorCode` тела, `reason` и `message` тела. Тело ошибки разбирается `ApiErrorSchema` из `@overture-os/contracts`.
- **Общие обработчики** в ядре: ответ 401 — переход на вход ([design-identity.md](../../features/enterprise-access/design-identity.md), C3 · web); ответ 403 `ADMIN_REQUIRED` — сброс `isAdmin` в значении `CurrentUser`. Вызывающий их не повторяет.
- **Модули области** — наборы функций поверх ядра, как `threadsApiClient` и `adminApi`. Функция описывает одну операцию API с путём, методом, входом и схемой ответа из `@overture-os/contracts`. Общие операции чата обе оболочки получают из `createChatApi` пакета `@overture-os/client`, передавая ему свою функцию запроса. Сегменты пути из данных (имя, id с `/`) кодируются `encodeURIComponent`. API бесед код берёт только через `services.apiClient` из `useShellServices`; синглтон `threadsApiClient` импортирует один `createShellServices`. API сотрудника — модели, память, подключения MCP — модули области `features/account/`.
- **Байты файла** — три функции рядом с ядром в `lib/api`: загрузка с ходом отправки, чтение байтов и скачивание. Загрузка шлёт `multipart/form-data` через `XMLHttpRequest`, потому что только он сообщает ход отправки тела, и принимает сигнал отмены. Чтение байтов — единственный `fetch` байтов файла: читает тело ответа целиком или до предела в байтах и отменяет остальное. Скачивание берёт байты чтением и отдаёт браузеру файл под именем, которое знает вызывающий, чтобы сбой дошёл до экрана. Все три разбирают ошибку тем же разбором тела, бросают `ApiRequestError` и зовут общие обработчики; поле тела ошибки, нужное экрану (`limitMb` у 413), становится полем `ApiRequestError`, как `model`.
- **Не запрос к API** — байты картинки, которые компонент картинки копирует в буфер обмена, он читает обычным `fetch` по адресу картинки, без ядра. Превью файла беседы — тег `<img>` с адресом скачивания, тоже без ядра.
- **Переход вместо запроса** — операция, которая отвечает 302 к чужому серверу (подключение аккаунта OAuth), не вызывается `fetch`: модуль отдаёт адрес, и вкладка уходит на него.
- **Лог** пишет то место, где ошибка окончательно обработана, через логгер веба и `describeApiError`: метод, путь, статус, код, причина. Тела запросов и ответов в лог не попадают ([logging.md](./logging.md)).

## Reference

- `apiRequest` — ядро; `threadsApiClient` — модуль области; загрузка и скачивание файла беседы — байты рядом с ядром

## Not For

| Looks like | Use instead |
|---|---|
| живые обновления: статусы агентов, лента | поток событий `GET /api/events` и стор живых данных |
| запрос из сервера Next | его нет: сервер Next только пересылает `/api` из браузера в API и сам данных у API не запрашивает; данные читает браузер |
| текст ошибки для человека | функция области, которая переводит `code` и `reason` в текст UXRD, например `describeAdminError` |

## Used In

- [design-admin.md](../../features/enterprise-access/design-admin.md) — KD-3: ядро `apiRequest`, `adminApi`
- [design-web.md](../../features/custom-agents/design-web.md) — `libraryApi`, `systemLibraryApi`, `describeLibraryError`
- [design-web-image.md](../../features/web-image/design-web-image.md) — KD-2: путь `/api` без адреса, пересылка сервером Next
- [design-web.md](../../features/i18n/design-web.md) — функции областей берут текст отказа из каталога по коду и причине ([Отказы сервера](../../features/i18n/design-web.md#отказы-сервера))
- [design-schedules.md](../../features/schedules-search-memory/design-schedules.md) — `schedulesApi` и `describeSchedulesError`
- [design-conversation-search.md](../../features/schedules-search-memory/design-conversation-search.md) — функция поиска в `threadsApiClient`
- [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md) — история и возврат записи памяти в `libraryApi` и `accessApi`
- [turn-context/design-web.md](../../features/turn-context/design-web.md) — выбор модели и повтор в `threadsApiClient`, пояс в `authApi`, предел в `adminApi`; текст отказа `MODEL_REFUSED` функцией области доступа
- [conversation-files/design-web.md](../../features/conversation-files/design-web.md) — KD-4: загрузка с ходом отправки и скачивание байтов файла, `limitMb` у `ApiRequestError`
- [composer-context/design-web.md](../../features/composer-context/design-web.md) — упоминания, промпты, звёздочка и отложенные сообщения в `threadsApiClient`; текст причины отказа отложенного сообщения функцией области
- [attention-push/design-web.md](../../features/attention-push/design-web.md) — функции `/api/push` рядом со стором уведомлений; тело `pushEndpoint` в `authApi.signOut` (KD-7)
- [history-organisation/design-web.md](../../features/history-organisation/design-web.md) — KD-7: загрузка беседы формой `FormData` через `apiRequest`, выгрузка через скачивание с именем от веба; `fileName` у `ApiRequestError`
- [document-coediting/design-web.md](../../features/document-coediting/design-web.md) — сохранение, версии, возврат, принятие и отклонение документа в `threadsApiClient`
- [mcp-source-notes/design-core.md](../../features/mcp-source-notes/design-core.md) — поле заметки в форме регистрации сервера, предел по константе `contracts`
- [file-preview/design-web.md](../../features/file-preview/design-web.md) — KD-3: чтение байтов файла с пределом, скачивание через него
