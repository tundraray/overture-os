# Экран в оболочке по адресу

## Problem

Нужен новый экран, который живёт внутри оболочки чата: с её сайдбаром, шапкой, блоком пользователя, строкой связи и уведомлениями. Признак: у экрана свой адрес, но он не должен перезапускать список бесед и поток событий, когда человек уходит на него из чата и возвращается.

## Shape

- **Оболочка** — `ChatShell` из `packages/ui/src/features/shell/`; каждое приложение монтирует её один раз. В Web это делает раскладка группы `(chat)`: файлы страниц под ней пусты и только занимают адрес. Динамический сегмент или целый раздел занимает одна пустая страница (для раздела — необязательный catch-all), и `params` она не читает: при `cacheComponents` чтение `params` потребовало бы `Suspense`. В Desktop оболочку монтирует `apps/desktop/src/renderer/desktop-shell.tsx`; маршрутом там служит адрес активной вкладки (`window-tabs.ts`), страниц нет.
- **Адрес даёт приложение** через `AppPlatform` ([app-platform.md](./app-platform.md)): общий код читает путь хуком `useAppPath`, а переходит через `navigate` и `AppLink`.
- **`parseShellRoute`** (`packages/client/src/shell-route.ts`) — единственное место, где адрес превращается в вид маршрута `ShellRoute`. Ключ записи из адреса раскодируется там же; неизвестный адрес даёт вид по умолчанию. Адреса строят только функции того же модуля (`threadPath`, `recordPath` и т. п.), кроме адреса расписания. Его строит и API для уведомлений, поэтому `schedulePath` и её префикс лежат в `packages/contracts`: ссылки зовут функцию прямо оттуда, а `parseShellRoute` разбирает адрес по тому же префиксу.
- **Экран по виду** — `MainView` сам ставит беседу, архив и центр уведомлений, а любой другой путь отдаёт `SectionScreen` приложения. В Web разделы выбирает `apps/web/src/features/shell/section-screens.tsx`, и каждый экран — свой ленивый чанк. В Desktop разделов нет: `opensInTab` в `window-tabs.ts` решает, какие пути открываются вкладкой, остальные открывает системный браузер. Новый экран обоих приложений получает ветку в `MainView` и путь в `opensInTab`, экран одного Web — ветку в `section-screens.tsx`.
- **Потребители вида** — `MainView` и разделы Web (экран), `AppSidebar` (что стоит в сайдбаре и что выбрано), `ChatHeader` (заголовок `h1`, слоты заголовка и действий, кнопка рабочей области), `DocumentTitle` (вкладка), `ChatRuntimeProvider` (какую беседу открыть). Новый вид обрабатывает каждый из них.
- **Охрана по праву** — экран, которому нужно право, оборачивается компонентом-охраной там, где его ставят (`AdminGate` в разделах Web), а сайдбар читает то же право хуком `useAdminRight`. Право берётся из общего значения `CurrentUser`, и пока оно не подтверждено, экран не читает данные.
- **Фокус после перехода** — на `h1` экрана: `focusShellTarget` с целью `page-title`.

## Reference

- `apps/web/src/app/(chat)/layout.tsx` — раскладка, которая монтирует оболочку

## Not For

| Looks like | Use instead |
|---|---|
| страница без сайдбара и шапки, например вход | своя страница вне группы `(chat)` ([design-identity.md](../../features/enterprise-access/design-identity.md), C3 · web) |
| окно поверх текущего экрана | диалог в состоянии компонента; адрес не меняется |
| проверка права ради безопасности | проверка в API ([auth-boundary.md](./auth-boundary.md)); охрана в интерфейсе только не показывает экран |

## Used In

- [design-admin.md](../../features/enterprise-access/design-admin.md) — KD-1, KD-2: вид `admin` и `AdminGate`
- [design-web.md](../../features/custom-agents/design-web.md) — KD-1: вид `library` и раздел панели `library`
- [design-schedules.md](../../features/schedules-search-memory/design-schedules.md) — виды списка расписаний и одного расписания, адреса `/schedules` и `/schedules/:id`
- [history-organisation/design-web.md](../../features/history-organisation/design-web.md) — вид `archive` по адресу `/chat/archive`, который разбор узнаёт раньше сегмента беседы
- [attention-push/design-notification-centre.md](../../features/attention-push/design-notification-centre.md) — KD-5: вид `notifications` по адресу `/notifications`, экран новой области `notification-centre`
