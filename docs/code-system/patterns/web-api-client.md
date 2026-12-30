# Клиент API

## Problem

Код Web или окна Desktop зовёт API: читает список, сохраняет форму, удаляет запись. Признак: любое место в `apps/web`, в окне `apps/desktop` или в общем коде клиентов, которому нужен ответ сервера. Если каждый такой кусок пишет свой `fetch`, обход обработчика 401, потеря кода ошибки и неразобранные ответы появляются по одному на модуль.

## Shape

- **Ядро запроса `apiRequest`** — функция пакета `@overture-os/client`. API вызывают только через неё, а байты файла — через функции рядом с ней; другого `fetch` к API в Web и в окне Desktop нет. Ядро зовёт путь `/api/...` без адреса, то есть на адресе самой страницы. Кто пересылает запрос дальше, зависит от приложения:
  - в Web — сервер Next, а сеанс несёт cookie браузера ([design-web-image.md](../../features/web-image/design-web-image.md), KD-1, KD-2);
  - в Desktop — главный процесс: он отправляет запрос на сервер компании со своей сессией, а cookie в окно не отдаёт ([ADR-0029](../../adr/ADR-0029-desktop-window-server-origin.md)).

  Ядро шлёт методы `GET`, `POST`, `PUT`, `PATCH`, `DELETE` и тело JSON или форму `FormData` как есть — с границей частей от браузера, когда ход отправки не нужен; разбирает ответ zod-схемой, которую передал вызывающий, и бросает `ApiRequestError`. Поток событий и переходы вкладки тоже берут путь без адреса.
- **`ApiRequestError`** — вид (`not_found`, `http`, `invalid_response`, `network`), статус, `code` из `errorCode` тела, `reason` и `message` тела (`bodyMessage`). Тело ошибки разбирается `ApiErrorSchema` из `@overture-os/contracts`. Ответ без `bodyMessage` дал не API, а, например, прокси перед ним.
- **Повтор потерянного запроса** — ядро запросы не повторяет. Функция, которой повтор нужен и у операции которой есть ключ, выбранный клиентом, повторяет сама и только запрос без ответа сервера: сбой сети или 5xx без `bodyMessage`. Ответ API с `message`, и 500 тоже, — отказ. Так `pressPluginAction` шлёт нажатие с тем же `callId`, пока сервер не ответил.
- **Общая реакция на отказ** — одна на приложение, вызывающий её не повторяет. На ответ 401 и на ответ 403 `ADMIN_REQUIRED` ядро зовёт обработчик, который поставила оболочка. Оболочка Web по 401 уходит на вход ([design-identity.md](../../features/enterprise-access/design-identity.md), C3 · web), а по 403 сбрасывает `isAdmin` в значении `CurrentUser`. В Desktop ответ 401 первым видит главный процесс: он завершает сессию и сообщает об этом окну, и окно показывает вход.
- **Модули области** — наборы функций поверх ядра, как `threadsApiClient` и `adminApi`. Функция описывает одну операцию API с путём, методом, входом и схемой ответа из `@overture-os/contracts`. Сегменты пути из данных (имя, id с `/`) кодируются `encodeURIComponent`. Модуль, который нужен и Web, и Desktop, лежит в `@overture-os/client`: операции чата оба берут из одного `threadsApiClient`. Внутри оболочки чата API бесед берут через `services.apiClient` из `useShellServices`. Сам `threadsApiClient` импортирует `createShellServices` и код вне оболочки, у которого её сервисов нет. Там же лежат API самого сотрудника, которые нужны общей оболочке: профиль (`userApi`), память (`memoryApi`) и подключения MCP (`mcpApi`).
- **Байты файла** — три функции рядом с ядром в `@overture-os/client`: загрузка с ходом отправки, чтение байтов и скачивание. Загрузка шлёт `multipart/form-data` через `XMLHttpRequest`, потому что в браузере только он сообщает ход отправки тела, и принимает сигнал отмены. Окно Desktop видит лишь путь файла до главного процесса. Поэтому окно помечает загрузку заголовком `x-upload-id`, а главный процесс снимает его, сам считает отправленное на сервер и сообщает долю событием моста `onUploadProgress`. Чтение байтов — единственный `fetch` байтов файла: читает тело ответа целиком или до предела в байтах и отменяет остальное. Скачивание берёт байты чтением и отдаёт браузеру файл под именем, которое знает вызывающий, чтобы сбой дошёл до экрана. Все три разбирают ошибку тем же разбором тела, бросают `ApiRequestError` и зовут общие обработчики; поле тела ошибки, нужное экрану (`limitMb` у 413), становится полем `ApiRequestError`, как `model`.
- **Без ядра** — превью картинки беседы: тег `<img>` с адресом скачивания.
- **Переход вместо запроса** — операция, которая отвечает 302 к чужому серверу (подключение аккаунта OAuth), не вызывается `fetch`. В Web модуль отдаёт адрес, и вкладка уходит на него. В Desktop операция моста открывает подключение в системном браузере.
- **Лог** пишет то место, где ошибка окончательно обработана, через логгер приложения и `describeApiError`: метод, путь, статус, код, причина. Тела запросов и ответов в лог не попадают ([logging.md](./logging.md)).

## Reference

- `packages/client/src/api-request.ts` — ядро `apiRequest` и байты файла; `threadsApiClient` — модуль поверх ядра

## Not For

| Looks like | Use instead |
|---|---|
| живые обновления: статусы агентов, лента | поток событий `GET /api/events` и стор живых данных |
| запрос из сервера Next | его нет: сервер Next только пересылает `/api` из браузера в API и сам данных у API не запрашивает; данные читает браузер |
| обращение окна Desktop к компьютеру: вход, уведомление, системный браузер | именованная операция через `preload` ([ADR-0029](../../adr/ADR-0029-desktop-window-server-origin.md)) |
| текст ошибки для человека | функция `@overture-os/ui`, которая переводит `code` и `reason` в текст UXRD, например `sendRefusalText` или `describeRefusal` |

## Used In

- [design-admin.md](../../features/enterprise-access/design-admin.md) — KD-3: ядро `apiRequest`, `adminApi`
- [design-web.md](../../features/custom-agents/design-web.md) — `libraryApi`, `systemLibraryApi`, `describeLibraryError`
- [design-web-image.md](../../features/web-image/design-web-image.md) — KD-2: путь `/api` без адреса, пересылка сервером Next
- [design-web.md](../../features/i18n/design-web.md) — функции областей берут текст отказа из каталога по коду и причине ([Отказы сервера](../../features/i18n/design-web.md#отказы-сервера))
- [design-schedules.md](../../features/schedules-search-memory/design-schedules.md) — `schedulesApi` и `describeSchedulesError`
- [design-conversation-search.md](../../features/schedules-search-memory/design-conversation-search.md) — функция поиска в `threadsApiClient`
- [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md) — история и возврат записи памяти в `libraryApi` и `memoryApi`
- [turn-context/design-web.md](../../features/turn-context/design-web.md) — выбор модели и повтор в `threadsApiClient`, пояс в `userApi`, предел в `adminApi`; текст отказа `MODEL_REFUSED` функцией `ui`
- [conversation-files/design-web.md](../../features/conversation-files/design-web.md) — KD-4: загрузка с ходом отправки и скачивание байтов файла, `limitMb` у `ApiRequestError`
- [composer-context/design-web.md](../../features/composer-context/design-web.md) — упоминания, промпты, звёздочка и отложенные сообщения в `threadsApiClient`; текст причины отказа отложенного сообщения функцией области
- [attention-push/design-web.md](../../features/attention-push/design-web.md) — функции `/api/push` рядом со стором уведомлений; тело `pushEndpoint` в `authApi.signOut` (KD-7)
- [history-organisation/design-web.md](../../features/history-organisation/design-web.md) — KD-7: загрузка беседы формой `FormData` через `apiRequest`, выгрузка через скачивание с именем от веба; `fileName` у `ApiRequestError`
- [document-coediting/design-web.md](../../features/document-coediting/design-web.md) — сохранение, версии, возврат, принятие и отклонение документа в `threadsApiClient`
- [mcp-source-notes/design-core.md](../../features/mcp-source-notes/design-core.md) — поле заметки в форме регистрации сервера, предел по константе `contracts`
- [file-preview/design-web.md](../../features/file-preview/design-web.md) — KD-3: чтение байтов файла с пределом, скачивание через него
- [hybrid-workspace/design-desktop.md](../../features/hybrid-workspace/design-desktop.md) — KD-4: общий клиент в окне Desktop, пересылка главным процессом, доля загрузки через мост
- [hybrid-workspace/design-extensions.md](../../features/hybrid-workspace/design-extensions.md) — `pluginActionsApi`, нажатие с повтором потерянного запроса (KD-3, «Что делает клиент»)
