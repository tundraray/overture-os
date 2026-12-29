# Экран в оболочке по адресу

## Problem

Нужен новый экран, который живёт внутри оболочки чата: с её сайдбаром, шапкой, блоком пользователя, строкой связи и уведомлениями. Признак: у экрана свой адрес, но он не должен перезапускать список бесед и поток событий, когда человек уходит на него из чата и возвращается.

## Shape

- **Оболочка** — `ChatShell` из `packages/ui/src/features/shell/`; каждое приложение монтирует её один раз. В Web это делает раскладка группы `(chat)`: файлы страниц под ней пусты и только занимают адрес. Динамический сегмент или целый раздел занимает одна пустая страница (для раздела — необязательный catch-all), и `params` она не читает: при `cacheComponents` чтение `params` потребовало бы `Suspense`. В Desktop оболочку монтирует `apps/desktop/src/renderer/desktop-shell.tsx`; маршрутом там служит адрес активной вкладки (`window-tabs.ts`), страниц нет.
- **Адрес даёт приложение** через `AppPlatform` ([app-platform.md](./app-platform.md)): общий код читает путь хуком `useAppPath`, параметры — полем `useSearch`, а переходит через `navigate`, `leaveTo` и `AppLink`. Параметры читает только экран раздела: чтение в самой оболочке при `cacheComponents` потребовало бы `Suspense` у каждой страницы Web.
- **`parseShellRoute`** (`packages/client/src/shell-route.ts`) — единственное место, где адрес превращается в вид маршрута `ShellRoute`. Ключ записи из адреса раскодируется там же; неизвестный адрес даёт вид по умолчанию. Адреса строят только функции того же модуля (`threadPath`, `recordPath` и т. п.), кроме адреса расписания. Его строит и API для уведомлений, поэтому `schedulePath` и её префикс лежат в `packages/contracts`: ссылки зовут функцию прямо оттуда, а `parseShellRoute` разбирает адрес по тому же префиксу.
- **Экран по виду** — `MainView` сам ставит беседу, архив и центр уведомлений, а любой другой путь отдаёт `SectionScreen` приложения. Экраны разделов обоих приложений выбирает одна карта в `packages/ui/src/features/shell/section-screens.tsx`: раздел добавляется строкой `lazyScreen`, свой ленивый чанк, и веткой `case` по виду маршрута. Экран записи получает ключ записи, поэтому диалоги и черновики одной не переходят к другой. Desktop отдаёт оболочке эту карту, а Web добавляет к ней панель администратора в `apps/web/src/features/shell/section-screens.tsx`.
- **Правило вкладки Desktop** — по той же ветке отвечает `hasSectionScreen`, а по нему `opensInTab` в `window-tabs.ts`, оно же `opensHere` приложения. Поэтому раздел из карты сразу открывается вкладкой, спрашивает о правке и переживает истёкшую сессию без отдельных правок. Адрес без экрана открывает системный браузер.
- **Имя и значок раздела** — в `packages/ui/src/features/shell/section-list.ts`: их берут полоса навигации, меню аккаунта и вкладка окна. Имя самого экрана сообщают вкладке `PageHeader` и экран «не найдено» (`useScreenTitle`); пока запись читается, шапке передают `loading`, и на вкладке остаётся прежнее имя.
- **Потребители вида** — `MainView` и карта экранов (экран), `AppSidebar` (что стоит в сайдбаре и что выбрано), `ChatHeader` (заголовок `h1`, слоты заголовка и действий, кнопка рабочей области), `DocumentTitle` (вкладка браузера), `sectionOf` (раздел вида), `ChatRuntimeProvider` (какую беседу открыть). Новый вид обрабатывает каждый из них.
- **Удалённая запись** — её экран уходит к списку переходом `navigate` с `replace`: в Web список заменяет страницу записи в истории, в Desktop вкладка становится списком или закрывается, когда список открыт в другой.
- **Охрана по праву** — экран, которому нужно право, оборачивается компонентом-охраной там, где его ставят (`AdminGate` в разделах Web), а сайдбар читает то же право хуком `useAdminRight`. Право берётся из общего значения `CurrentUser`, и пока оно не подтверждено, экран не читает данные.
- **Фокус после перехода** — на `h1` экрана: `focusShellTarget` с целью `page-title`. Открывшийся экран не забирает фокус у выбранной вкладки окна; команда, которая ведёт к цели на уже открытом экране, передаёт `byCommand: true`.

## Reference

- `packages/ui/src/features/shell/section-screens.tsx` — карта «адрес → экран раздела»
- `apps/web/src/app/(chat)/layout.tsx` — раскладка Web, которая монтирует оболочку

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
- [design-sections.md](../../features/hybrid-workspace/design-sections.md) — KD-1: одна карта экранов разделов для Web и Desktop
