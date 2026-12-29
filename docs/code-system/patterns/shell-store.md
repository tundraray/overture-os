# Стор оболочки

## Problem

Данные или намерение нужны нескольким экранам оболочки чата и должны пережить переход между ними без перезагрузки вкладки: кто вошёл, число ждущих решений, живые данные записей библиотеки, чип для поля сообщения, несохранённая правка, о которой надо спросить перед уходом. Признак: значение кладёт один экран, а читает другой или несколько экранов сразу, и его не нужно хранить ни в адресе, ни на сервере.

## Shape

- **Стор** — хранилище zustand (vanilla) с фабрикой `create…Store`. Общий для Web и Desktop лежит в `@overture-os/client`, а тот, что служит только интерфейсу (`createAnnouncerStore`), — в `@overture-os/ui`. Стор, который у приложений разный, как стор уведомлений, пишет каждое приложение, а оболочка получает его параметром. Зависимости — клиент API, поток событий, логгер — фабрика получает параметрами.
- **Владелец** — `createShellServices` (`packages/ui/src/features/shell/create-shell-services.ts`): создаёт сторы и кладёт полями в `ShellServices`. Web зовёт её один раз на монтирование оболочки, Desktop — на каждый вход сотрудника (`openWorkspace` в `apps/desktop/src/renderer/workspace.ts`), и с концом сеанса объект отпускается целиком. Стор, который нужен не каждому визиту, создаётся при первом чтении (ленивый геттер, как `libraryIndex`).
- **Чтение** — компоненты берут сервисы хуком `useShellServices` из `packages/ui/src/lib/shell/shell-services.ts` и подписываются на стор селектором; экран не создаёт свой экземпляр.
- **Не переменная модуля** — значение, которое видят несколько экранов или которое должно сброситься вместе с оболочкой, — стор или поле `ShellServices`, никогда не переменная уровня модуля.
- **Один ответ на общий вопрос** — если несколько мест решают по стору одно и то же, решение пишут одной экспортируемой функцией рядом со стором, а не своим условием в каждом месте: так `isConversationShown` рядом с `ShellStatusStore` отвечает, показывать ли тред, и так же отвечают за проект и строку списка `isProjectShown` и `isRowShown` ([design-workspace.md](../../features/hybrid-workspace/design-workspace.md), KD-5).
- **Сервер** — стор, который держит данные API, читает их через модуль области клиента API ([web-api-client.md](./web-api-client.md)), перечитывает по событию (вход на экран, своё изменение, событие потока). Просьбы перечитать идут через `createCoalescedRunner`: просьба во время чтения получает ровно одно чтение после него, и все просьбы за время одного чтения делят это одно. Поэтому экран, который только что изменил запись, не получит список, прочитанный до своего изменения. Ошибку чтения стор пишет в лог один раз и прежние данные не стирает.
- **Перенос через перемонтирование** — то, что экран должен передать следующему экрану, который смонтируется на новом адресе, кладут в перенос страницы, а не в новый стор уровня модуля. Перенос строит фабрика `createHandoff`: так живёт `createdHandoff` (страница только что созданной записи). Перенос знает адрес страницы, для которой он положен; эта страница забирает его при монтировании через `take(page)`, а перенос, положенный для другой страницы, при этом стирается.
- **Жизнь** — только память вкладки или окна: ни адреса, ни `localStorage`. Перезагрузка вкладки или перезапуск Desktop начинает стор заново, поэтому в стор не кладут то, что должно их пережить.
- **Исключение — состояние после перезагрузки.** Стор, чьё состояние должно пережить перезагрузку в этом браузере или перезапуск Desktop и не нужно до первого кадра, пишет его целиком в ключ `localStorage` того, к чему оно относится, после каждого изменения и читает при монтировании или смене этого. Значение разбирается схемой; неразобранное читается как пустое. Личное состояние сотрудника пишется под ключом, в котором есть `CurrentUser.id`, и не читается, пока сотрудник не известен: так другой сотрудник в том же браузере его не видит. В Desktop `localStorage` лежит на диске (раздел `persist:desktop-window`), а при входе другого сотрудника `enterStorage` (`apps/desktop/src/renderer/window-storage.ts`) стирает всё, кроме черновиков с ключами `aos_composer:`. Так живут стор панели беседы с ключом по сотруднику и беседе ([design-web.md](../../features/feed-widgets/design-web.md), KD-3) и черновик поля сообщения в `composerSeed` ([composer-context/design-web.md](../../features/composer-context/design-web.md), KD-1). Экран, которому такое состояние нужно только самому, пишет и читает ключ по тем же правилам без стора: так живёт вид «Задач» ([tracker-extras/design-web.md](../../features/tracker-extras/design-web.md), KD-2).

## Reference

- стор `awaitingCount`: фабрика `createAwaitingCountStore` в `@overture-os/client`, создание — в `createShellServices`
- сторы `mcpConnections` (подключения MCP сотрудника) и `spend` (расход за месяц) — значения нескольких экранов, которые сбрасываются вместе с оболочкой

Сторы живых данных, мест истории, центра уведомлений и числа ждущих решений `createShellServices` строит фабриками из `@overture-os/client`. Стор уведомлений устройства отдаёт приложение: `apps/web/src/lib/shell/notifications-store.ts` в Web, `apps/desktop/src/renderer/notifications.ts` в Desktop. Экран центра уведомлений берёт строки и счётчики из общего стора. Колокольчик показывает сумму этих счётчиков. [Устройство Desktop](../../features/hybrid-workspace/design-desktop.md)

## Not For

| Looks like | Use instead |
|---|---|
| данные одного экрана, не нужные после ухода с него | `useResource` ([read-on-open.md](./read-on-open.md)) |
| то, что должно открыться ссылкой или перейти на другое устройство | адрес ([shell-route.md](./shell-route.md)) или сервер |
| то, что нужно с первого кадра страницы | cookie ([pre-paint-preference.md](./pre-paint-preference.md)) |
| лента одной беседы | `FeedStore` из `feeds.forThread` |

## Used In

- [hybrid-workspace/design-workspace.md](../../features/hybrid-workspace/design-workspace.md) — KD-5: `ShellStatusStore` держит, что закрыто, и один ответ, показан ли тред, проект или строка

- [design-web-shell.md](../../features/chat-shell/design-web-shell.md) — `ShellServices`, статус оболочки и поток событий
- [design-web.md](../../features/custom-agents/design-web.md) — KD-2, KD-4, KD-5, KD-6: `libraryIndex`, `leaveGuard`, `composerSeed`, `createdHandoff`
- [design-conversation-search.md](../../features/schedules-search-memory/design-conversation-search.md) — KD-7: стор поиска держит совпадения и цель открытого совпадения для ленты
- [feed-widgets/design-web.md](../../features/feed-widgets/design-web.md) — KD-2, KD-3: стор панели с вкладками бесед в `localStorage`
- [feed-widgets/design-beside.md](../../features/feed-widgets/design-beside.md) — KD-3: второй экземпляр стора живых данных следит за беседой рядом или за сабагентом открытой вкладки
- [feed-widgets/design-overview.md](../../features/feed-widgets/design-overview.md) — KD-1, KD-4: «Обзор» — `selected: null` стора панели; стор цели ленты несёт цель вида `decision` для стопки ожидания
- [turn-context/design-web.md](../../features/turn-context/design-web.md) — KD-1, KD-2: `composerSeed` держит отметку согласования по цели и выбор модели новой беседы
- [composer-context/design-web.md](../../features/composer-context/design-web.md) — KD-1, KD-2: `composerSeed` держит пилюли по цели и пишет содержимое поля в `localStorage` под ключом сотрудника и цели
- [history-organisation/design-web.md](../../features/history-organisation/design-web.md) — KD-1, KD-3, KD-5: стор мест списка из первой страницы; стор цели ленты, вынесенный из стора поиска; стор поиска тремя экземплярами — сайдбар, палитра, экран архива
- [attention-push/design-web.md](../../features/attention-push/design-web.md) — KD-2, KD-4: `notifications` держит подключение устройства к push; `awaitingCount` — одно число ждущих решений для заголовка и значка вкладки браузера
- [tracker-extras/design-web.md](../../features/tracker-extras/design-web.md) — KD-2: вид «Задач» в `localStorage` под ключом сотрудника, без стора
- [document-coediting/design-web.md](../../features/document-coediting/design-web.md) — KD-1, KD-2: стор черновиков держит живой редактор документа по ключу вкладки панели, только память вкладки; `leaveGuard` держит правки по ключу и спрашивает о закрытии вкладки
- [attention-push/design-notification-centre.md](../../features/attention-push/design-notification-centre.md) — KD-4: стор центра уведомлений — строки и `counts` одного чтения для колокольчика и экрана
- [chat-elements/design-web.md](../../features/chat-elements/design-web.md) — KD-5: четвёртый экземпляр стора поиска `conversationFind` с беседой поиска, которая же говорит, открыта ли строка поиска в беседе
