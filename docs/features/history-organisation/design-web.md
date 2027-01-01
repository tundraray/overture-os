# История бесед: закрепление, разделы, архив, переходы — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть строит в браузере всё, что сотрудник видит из фичи: список бесед с закреплёнными и разделами, архив, выгрузку и загрузку беседы, палитру команд, горячие клавиши, ссылки на сообщения и оглавление беседы. Порядок списка веб берёт из первой страницы `GET /api/threads` и держит в сторе оболочки, а строки бесед держит список assistant-ui. Архивную беседу список прячет; открытая архивная беседа показывает строку «В архиве» над полем ввода, а экран `/chat/archive` листает и ищет архив. Палитра и клавиши зовут те же действия, что кнопки и меню. Ссылка на сообщение, строка оглавления и беседа из палитры открывают сообщение тем же путём, каким поиск открывает найденное место.

- **Не меняется**: группы по датам, поиск в сайдбаре, окно удаления беседы, сочетания Ctrl/⌘+Shift+O и Ctrl/⌘+B.
- **Главный риск**: браузер может не отдать странице Ctrl/⌘+K (PRD, Assumptions and Risks); это решает первая проверка части в браузере ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Место беседы в списке держит стор оболочки, который адаптер списка заполняет из первой страницы; строки всех трёх групп остаются в списке assistant-ui

Ответ, который адаптер отдаёт библиотеке, несёт только строки бесед и курсор (`RemoteThreadListResponse` в `@assistant-ui/core` 0.3.40). Названиям разделов, их порядку, пустым разделам и порядку закреплённых в нём места нет. Поэтому адаптер на ответ без курсора кладёт в стор мест оболочки id закреплённых по порядку и разделы с названиями и id их бесед, а библиотеке отдаёт строки всех трёх групп. Переименование, ответвление, удаление и переход к беседе работают для закреплённых и разложенных бесед так же, как для остальных.

Список собирает группы одной чистой функцией из строк библиотеки и стора мест: закреплённые в порядке стора, разделы в порядке стора с беседами по времени активности, затем группы по датам из остальных строк. Ту же функцию зовёт переход Alt+↑/↓ (KD-4), поэтому порядок клавиш совпадает с порядком на экране. Своё изменение — закрепление, перенос, раздел, порядок разделов — стор применяет после ответа сервера; при ошибке список не меняется, и показывается уведомление MC-6. Чужие изменения приходят перечитыванием первой страницы на живое `summary` (design-server KD-4).

Перечитывание первой страницы сбрасывает страницы 2+, поэтому адаптер отмечает в сторе мест, загружалась ли страница по курсору после последнего чтения первой; счёт строк для этого не годится, потому что закреплённые и разложенные строки его ломают. Поле `custom` строки не подошло: в нём нет данных уровня списка — названий, порядка и пустых разделов. Стор состояния оболочки не подошёл тоже: он держит загрузку списка и активность бесед, а не устройство списка.

#### KD-2: Библиотечный архив не используется: архивирует обновление `custom` строки, а возврат идёт отдельным запросом и перечитыванием первой страницы

В `@assistant-ui/core` 0.3.40 `archive()` сначала уводит открытую беседу на новую (проверено в коде библиотеки), а это против AC-06.2. Если у адаптера есть `unarchive`, переход к архивной беседе сам возвращает её из архива, а это против AC-08.2. Поэтому `archive` адаптера отказывает, `unarchive` у него нет, а `fetch` отдаёт любую беседу как обычную. Отметка архива строки — `archivedAt` её сводки в `custom`, и список прячет строки с отметкой.

«Архивировать» — это `updateCustom` строки с новым `archivedAt`. Библиотека сразу прячет строку, `updateCustom` адаптера шлёт `PUT /api/threads/:threadId/archived`, а при отказе библиотека сама возвращает строку, и показывается уведомление MC-5. Других полей `custom` этот путь не пишет. «Вернуть» из уведомления, из строки «В архиве», с экрана архива и из палитры шлёт `PUT` с `archived: false` функцией клиента API и перечитывает первую страницу, даже если загружены следующие. Только сервер знает место, куда беседа вернулась, а беседы с экрана архива в списке библиотеки нет совсем.

Отдельный набор спрятанных id в сторе мест отвергнут. Беседа, открытая с экрана архива, попадает в список библиотеки через `fetch` со своим `archivedAt`, и тогда у одной отметки было бы два источника.

#### KD-3: Сообщение на экране — одна цель ленты для поиска, палитры, архива, ссылки и оглавления; адрес сообщения — `/chat/{threadId}?m={seq}`

Цель ленты задают открытие совпадения, ссылка на сообщение и строка оглавления, а палитра и экран архива ищут в своих экземплярах стора поиска (KD-5). Поэтому цель живёт в своём сторе оболочки (`feed-target-store.ts`) и состоит из беседы, `seq` или `callId` и источника открытия. Лента берёт её через `useFeedSearchMark`: дочитывает историю вокруг старого `seq`, прокручивает сообщение в верхнюю треть, отмечает его и ставит фокус. Открытие совпадения в любом экземпляре стора поиска задаёт ту же цель.

В адресе сообщения стоит `seq` записи истории, потому что лента рисует каждую запись отдельным сообщением с этим номером, а строка оглавления несёт тот же `seq` (design-server, «Строка оглавления»). Оболочка читает `m` один раз из адреса при открытии беседы и убирает его из адреса, как это уже делает возврат из подключения аккаунта. `useSearchParams` не подошёл: под `cacheComponents` он требует `Suspense` вокруг оболочки. Сегмент пути вида `/chat/{id}/m/{seq}` отвергнут: новый вид маршрута, страница и правка синхронизации адреса ради одного числа. Номер, которого в беседе нет, открывает беседу как обычно, без отметки и без ошибки.

#### KD-4: Горячие клавиши — одна таблица сочетаний и один обработчик окна в фазе захвата; модальное окно блокирует всё, а палитра закрывает себя сама

Таблица `matchShortcut` держит сочетания с Alt — ↑, ↓, Enter, [, ] — и Ctrl/⌘+K, Ctrl/⌘+/. Клавиша узнаётся по `event.code`, поэтому сочетание работает в любой раскладке. Обработчик `useGlobalShortcuts` слушает окно в фазе захвата и после совпадения останавливает событие. Без этого Alt+Enter отправил бы сообщение: поле ввода assistant-ui 0.15.40 отправляет по Enter с любым модификатором, кроме Shift (проверено в коде библиотеки), а AC-11.2 требует, чтобы текст в поле не менялся.

Правило блокировки не меняется: пока открыто модальное окно, меню или нижний лист, сочетания этой фичи ничего не делают (AC-10.2, AC-11.5). Модальное окно правило узнаёт по `aria-modal`, а `Dialog.Popup` Base UI его не ставит, поэтому общий `DialogPopup` оболочки ставит `aria-modal="true"` сам — для палитры, окна клавиш и любого другого диалога. Окна подтверждения правило узнаёт по роли `alertdialog`. Закрытие палитры по Ctrl/⌘+K — собственная клавиша окна палитры, то есть «то, что делает само окно», и исключения в правиле не требует. Ctrl/⌘+B остаётся в `SidebarProvider`.

- **Alt+↑ / Alt+↓** — на экранах раздела «Чаты» (беседа, новый чат, архив). Соседняя беседа берётся из той же функции групп (KD-1). На последней загруженной строке Alt+↓ подгружает страницу и открывает её первую беседу; из беседы вне списка открывает первую беседу списка. Фокус — в поле ввода.
- **Alt+[ / Alt+]** — соседняя вкладка панели по кругу через стор панели; скрытую панель сочетание показывает на выбранной вкладке. Объявление MC-16.
- **Alt+Enter** — фокус в поле ввода беседы или нового чата.

#### KD-5: Палитра — `Combobox` Base UI в режиме `inline` внутри диалога; команды — действия существующих кнопок и меню; беседы — свой экземпляр стора поиска

`Combobox` Base UI уже есть в коде (поля агента в библиотеке), и в 1.9.0 у него есть список без своего всплывающего окна (`inline`), группы, отбор и фокус в поле с `aria-activedescendant`. Этого хватает спецификации [палитры](../../../apps/storybook/src/shell/command-palette.stories.tsx). `cmdk`, на котором стоит `command` shadcn, не установлен и был бы вторым движком списка. Окно «Мои промпты» есть только спецификацией, компонента нет. Окно палитры стоит вверху и уже 768 px не становится нижним листом, как требует спецификация, поэтому палитра задаёт своё место окна, а не берёт вид `Dialog` оболочки.

Список команд строит одна функция по положению: маршрут, открытая беседа с её местом и архивом, права администратора, сайдбар и панель. Каждая команда зовёт то же действие, что её кнопка или пункт меню, и операций на сервере палитра не добавляет (PRD, Constraints). Команды отбираются по вхождению текста без учёта регистра и разницы «е» и «ё». Второй шаг — выбор раздела или ввод названия — живёт в состоянии палитры.

Стор поиска получает отбор «только архив» и становится тремя экземплярами из одной фабрики: сайдбар, палитра и экран архива. Палитра и экран архива создают свой экземпляр при первом чтении, как другие ленивые сторы оболочки. Иначе запрос палитры заменил бы поиск в сайдбаре. Палитра показывает только первую страницу совпадений и очищает запрос при закрытии. Открыта ли палитра и окно «Горячие клавиши», держат действия оболочки: их открывают обработчик клавиш, меню пользователя и сама палитра.

#### KD-6: Перетаскивание — общий хук веба на событиях указателя, без библиотеки; список бесед задаёт свои источники и приёмники

[Спецификация группы истории](../../../apps/storybook/src/shell/history-group.stories.tsx) требует начала после заданного сдвига, только мыши или тачпада, отмены по Esc и приёма на весь раздел. HTML5 drag-and-drop отвергнут: порог сдвига у него свой у браузера, мобильные браузеры начинают его под пальцем, а строки списка — ссылки, и браузер тащил бы адрес. `@dnd-kit` даёт порог, Esc и датчик только мыши. Но ради двух видов перетаскивания в одном списке он приносит контекст, датчики и свои объявления с текстом, который пришлось бы переводить или выключать.

Перетаскивание — общий хук `usePointerDrag` по паттерну [pointer-drag.md](../../code-system/patterns/pointer-drag.md), а не код внутри списка. Хук слушает указатель только с `pointerType` мыши — тачпад приходит так же — и начинает перетаскивание после сдвига из спецификации. Он захватывает указатель на исходном элементе и ищет приёмник по элементу под указателем; нажатие на кнопку или поле внутри источника перетаскивания не начинает. Источники и приёмники отмечает список: беседа ложится на раздел целиком, раздел — в промежуток между разделами. Esc отменяет, клик после перетаскивания гасится, чтобы ссылка не открылась. Отпускание зовёт то же действие, что пункт меню (KD-1). Автопрокрутки у краёв нет: список прокручивается колесом во время перетаскивания.

#### KD-7: Выгрузка идёт через `downloadFile` с именем, которое строит веб; загрузка — через `apiRequest` с телом `FormData`; загруженная беседа узнаётся по `forkedFrom.threadId` без значения

Маршрут выгрузки отдаёт файл без имени (design-server, Contract Definitions), а имя по MC-10 строит веб. `downloadFile` берёт имя и доводит сбой до экрана, поэтому отказ `EXPORT_TOO_LARGE` показывает уведомление MC-10 с пределом из ответа. Загрузке UXRD не даёт ни процента, ни отмены, а только статус с индикатором. Ход отправки и отмена — единственные причины, по которым `uploadFile` идёт через `XMLHttpRequest`. Поэтому `apiRequest` учится отправлять тело `FormData` как есть, с границей частей от браузера, а `uploadFile` остаётся загрузкой файла беседы.

Обобщённый `uploadFile` с путём, полями и схемой отвергнут: ход отправки и отмена стали бы параметрами одного вызывающего. Третья функция байтов рядом с ядром повторила бы `apiRequest` целиком. Перед отправкой веб сверяет размер файла с `MAX_FILE_MB_MAX` из contracts: больший файл не доходит до API через пересылку Next целым (design-server KD-5), и сервер не смог бы ответить 413. Так же поле ввода сверяет файл с пределом файла беседы.

Загруженную беседу сервер отдаёт с `forkedFrom.threadId: null` и оставляет её вид вебу. Строка списка показывает значок загрузки и отметку «Загружена из файла» вместо значка ветки, а разделитель над перенесёнными сообщениями — тот же значок и текст MC-17 без ссылки, со временем, как у ветки. Ветка, исходная беседа которой стёрта окончательно, тоже приходит с `threadId: null` и показывается загруженной. Отметку « (импорт)» веб шлёт полем `titleSuffix` на языке интерфейса, без ведущего пробела: пробел ставит сервер.

## Terms

- **Стор оболочки** — хранилище в памяти вкладки, которое видят все экраны оболочки чата ([shell-store.md](../../code-system/patterns/shell-store.md)).
- **Первая страница** — ответ `GET /api/threads` без курсора: первая страница групп по датам, все закреплённые и все разделы (design-server KD-3).
- **Живое событие `summary`** — сообщение сервера в открытом потоке событий о том, что сводка беседы изменилась: место, архив, название. На него веб перечитывает первую страницу списка и сводку открытой беседы (design-server KD-4).
- **Стор мест** — стор оболочки этой части: id закреплённых по порядку и разделы с названиями и id их бесед из первой страницы (KD-1).
- **Цель ленты** — сообщение, к которому лента должна прокрутиться и отметить его, как найденное место поиска: беседа, `seq` или `callId` и источник открытия (KD-3).
- **Функция групп** — чистая функция, которая из строк библиотеки и стора мест собирает группы списка и их порядок (KD-1).
- **Место беседы**, **раздел**, **архив**, **палитра команд**, **второй шаг палитры** — как в [PRD, Terms](./prd.md#terms) и [UXRD, Terms](./uxrd.md#terms).

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (текст интерфейса через клиентский слой next-intl)

**Out of scope**

- Маршруты, данные и правила места, архива, выгрузки, загрузки и оглавления — часть `server` ([design-server.md](./design-server.md)); веб их только зовёт.
- Поиск в сайдбаре меняется только меткой «В архиве» у совпадения архивной беседы.
- Вкладка «Беседа рядом» и вкладка сабагента не получают ни строки «В архиве», ни кнопки ссылки на сообщение.
- Экран архива не следит за изменениями с других устройств: он читает архив при открытии и после своего изменения.
- Ручной порядок бесед внутри раздела (PRD, Won't Have).
- Ручная отметка «прочитано» и выбор нескольких бесед — часть `read-marks` ([design-read-marks.md](./design-read-marks.md)).

**Constraints**

- **Палитра и клавиши без новых операций** (PRD, Constraints). Каждая команда и каждое сочетание зовёт действие, которое уже есть на кнопке или в меню; новые маршруты зовут только меню и экраны этой части.
- **Название раздела — по контракту сервера.** Поле названия раздела — то же поле переименования беседы, с пределом `THREAD_TITLE_MAX_LENGTH` из contracts, как требует design-server.
- **Клавиатура без перетаскивания** (NFR-04). Каждое перетаскивание повторяет пункт меню: «Переложить в раздел» у беседы, «Переместить выше» и «Переместить ниже» у раздела.
- **360 px** (NFR-05). Меню и окно клавиш уже 768 px — нижние листы оболочки, палитра — вверху во всю ширину (KD-5), строка «В архиве» — в одну строку.
- **Оглавление длинной беседы открывается в срок NFR-03.** Сервер отдаёт все строки одним лёгким ответом (design-server KD-7), а тело вкладки рисует их обычным списком без своих дочитываний.
- **Уведомление архива держится дольше обычного** (`uxrd.md` HO-05). Уведомление с «Вернуть» получает свою длительность из HO-05, и под указателем sonner его держит сам. Под фокусом клавиатуры sonner 2.0.8 срок не останавливает (проверено в коде библиотеки), и веб его не останавливает тоже: тот же возврат всегда есть на экране архива и в строке «В архиве».

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Вид маршрута `archive` и пустая страница `/chat/archive` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | `parseShellRoute` узнаёт адрес архива до сегмента беседы; синхронизация адреса сверяет вид маршрута, а не начало пути |
| Экран архива | [page-container.md](../../code-system/patterns/page-container.md), [read-on-open.md](../../code-system/patterns/read-on-open.md) | reused | колонка 1024 px; постраничное чтение `GET /api/archive` |
| Стор мест `places` | [shell-store.md](../../code-system/patterns/shell-store.md) | new | пробовали `custom` строки и стор состояния оболочки: в первом нет данных уровня списка, второй держит загрузку и активность (KD-1) |
| Стор цели ленты `feedTargets` | [shell-store.md](../../code-system/patterns/shell-store.md) | new | цель вынесена из стора поиска: её задают пять входов, а стор поиска стал тремя экземплярами (KD-3) |
| Стор поиска | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | отбор «только архив»; экземпляры палитры и экрана архива (KD-5) |
| Операции `threadsApiClient` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | место, архив, разделы, список архива, поиск с `archived`, выгрузка, загрузка, оглавление |
| `apiRequest` с телом `FormData` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | загрузка беседы без хода отправки (KD-7) |
| Вид беседы «Оглавление» | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | запись `PANEL_TABS`, вид в `TabSchema`, пункт меню «+» сразу после «Схемы» |
| Тексты фичи | [interface-text.md](../../code-system/patterns/interface-text.md) | reused | ключи en и ru в `shell`, `chat` и `announce` |
| Лог операций | [logging.md](../../code-system/patterns/logging.md) | reused | id беседы и раздела, исход, размер файла; без текста поиска и содержимого файлов |
| Палитра команд | — | new | окно «Мои промпты» есть только спецификацией, `cmdk` не установлен; взят `Combobox` Base UI из кода (KD-5). Выбор команды и второй шаг — `usePaletteChoice` |
| Перетаскивание: `usePointerDrag` и его вызов в списке `useListDrag` | [pointer-drag.md](../../code-system/patterns/pointer-drag.md) | new | перетаскивания строк в коде нет; HTML5 drag-and-drop и `@dnd-kit` отвергнуты (KD-6) |
| Окно «Горячие клавиши» и плашки клавиш | — | new | подсказка кнопки даёт сочетание только текстом из `shortcutLabel`; окно строится из той же таблицы сочетаний |
| Заголовок раздела с «⋯» | — | new | у `SidebarGroupLabel` нет места для действия, а `SidebarMenuAction` держится на строке беседы; поле названия — `ThreadTitleField`, окно удаления — `ConfirmDialog` под `useSectionDeletion` |

## Acceptance Criteria

Критерии DC-n — критерии этого дизайна; ключи текстов — `uxrd.md` MC-n.

### FR-05: Закреплённые и разделы в списке бесед

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-05.5, AC-05.6
- Когда сервер отказывает в закреплении, переносе или операции с разделом, список остаётся прежним, а уведомление называет действие (MC-6) (DC-1).
- Перетаскивание начинается после сдвига мыши, который задаёт спецификация группы истории; Esc и отпускание вне раздела ничего не меняют, а под пальцем перетаскивания нет (DC-2).
- «Переместить выше» и «Переместить ниже» оставляют фокус на «⋯» раздела и объявляют MC-3 «Раздел «{название}» перемещён» (DC-3).

### FR-06: Архивировать из меню и сразу вернуть

- From the PRD: AC-06.1, AC-06.2
- Когда сервер отказывает в архиве, строка возвращается в список, и показывается уведомление MC-5 (DC-4).

### FR-07: Экран архива

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4
- Беседа, возвращённая с экрана архива, стоит в списке на прежнем месте, даже когда в списке были загружены следующие страницы (DC-5).

### FR-08: Открытая архивная беседа

- From the PRD: AC-08.1, AC-08.2
- Строку «В архиве» показывает только экран беседы; боковой чат и вкладка сабагента её не показывают (DC-6).

### FR-09: Выгрузка и загрузка в интерфейсе

- From the PRD: AC-09.1, AC-09.2
- Имя файла выгрузки строится по правилам MC-10 на языке интерфейса, в том числе у беседы без названия (DC-7).
- Файл больше `MAX_FILE_MB_MAX` веб отклоняет до отправки уведомлением MC-11 с пределом (DC-8).
- Загруженная беседа отмечена значком строки и разделителем «Загружена из файла» (MC-17), а не отметками ветки (DC-9).

### FR-10: Палитра команд

- From the PRD: AC-10.1, AC-10.2, AC-10.3, AC-10.4, AC-10.5, AC-10.6
- Ctrl/⌘+K в открытой палитре закрывает её, и фокус возвращается туда, где был (DC-10).

### FR-11: Горячие клавиши

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-11.4, AC-11.5
- Alt+Enter в поле ввода ставит курсор в поле и не отправляет сообщение (DC-11).

### FR-12: Ссылка на беседу и на сообщение

- From the PRD: AC-12.1, AC-12.2, AC-12.3
- Ссылка на сообщение, которого в беседе нет, открывает беседу с последнего сообщения без отметки и без ошибки; после открытия в адресе нет `m` (DC-12).

### FR-13: Оглавление беседы

- From the PRD: AC-13.1, AC-13.2, AC-13.3, AC-13.4, AC-13.5
- Уже 768 px выбор строки оглавления закрывает панель, показывает сообщение в ленте и ставит на него фокус (DC-13).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web, история бесед"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes litr_howc2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник открывает<br/>список, архив, палитру"])
    subgraph product["Overture OS"]
        web["web<br/>список, архив, палитра"]
        next["сервер Next<br/>пересылает /api"]
        api["api<br/>место, архив, файлы"]
        ls[("localStorage<br/>вкладки панели")]
    end
    os(["браузер<br/>буфер обмена, загрузки"])
    entry --> web
    web e1@-->|"запросы /api"| next
    next e2@-->|"запросы"| api
    api e3@-->|"JSON и файл"| next
    next e4@-->|"ответы"| web
    web -->|"вкладка «Оглавление»"| ls
    web -->|"ссылка, файл выгрузки"| os
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc2 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc2 4.8s linear 3.6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class web changed
    class next,api,ls,os unchanged
    class product boundary
```

Веб зовёт новые маршруты части `server` тем же путём `/api` через пересылку Next. Ссылки веб кладёт в буфер обмена браузера, а файл выгрузки отдаёт загрузкам браузера; своего хранилища у фичи нет. Сохранённая панель беседы в `localStorage` получает ещё один вид вкладки — «Оглавление».

#### C3 · Components: web

**web — список читает место беседы**

```mermaid
---
title: "C3 · Components — web, список читает место беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes litr_howc3a{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сайдбар открыт<br/>или пришло summary"])
    subgraph web["web"]
        list["1 · ThreadHistoryList<br/>группы и строки"]
        lib["2 · список assistant-ui<br/>первая страница"]
        adapter["3 · адаптер списка<br/>строки и место"]
        client["4 · threadsApiClient"]
        places["стор мест<br/>закреплённые, разделы"]
        group["5 · функция групп<br/>закреплённые, разделы, даты"]
    end
    api["api"]
    entry --> list
    list e1@-->|"перечитать"| lib
    lib e2@-->|"страница без курсора"| adapter
    adapter e3@-->|"GET /api/threads"| client
    client e4@-->|"запрос"| api
    api e5@-->|"threads, pinned, sections"| client
    client e6@-->|"ответ"| adapter
    adapter e7@-->|"строки трёх групп"| lib
    adapter -->|"pinned, sections"| places
    lib e8@-->|"строки"| group
    places -->|"порядок"| group
    group e9@-->|"группы"| list
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3a 10.8s linear 9.6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class list,adapter,client,group changed
    class places new
    class lib,api unchanged
    class web boundary
```

- `ThreadHistoryList` перечитывает первую страницу на живые `state`, `summary`, `deleted`, возврат на вкладку и уход из беседы, пока стор мест говорит, что страниц по курсору после неё не грузили (KD-1). Строки с `archivedAt` список не показывает (KD-2).
- Адаптер списка кладёт в `custom` строки ещё `archivedAt`, а строка получает происхождение `origin`: `import` при `forkedFrom.threadId: null`, `fork` при непустом `threadId`, иначе пусто (KD-7). На страницу по курсору стор мест не меняется, кроме отметки, что такая страница была.
- Функция групп `groupThreads` даёт группы трёх видов: закреплённые, раздел и дата. Подпись группы по датам переводится ключом MC-5 chat-shell, подпись закреплённых — ключом MC-1, а у раздела подписью служит его название. Беседа, id которой стор мест держит, но строки которой в библиотеке нет (удалена), в группу не попадает.
- Заголовок раздела — новый компонент: название `h2`, кнопка «⋯» с меню раздела и видимостью «⋯» строки беседы. Переименование и новый раздел используют поле `ThreadTitleField`, удаление — `ConfirmDialog` с текстами MC-4. Пустой раздел показывает строку MC-1.

**web — место беседы меняется**

```mermaid
---
title: "C3 · Components — web, место беседы меняется"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes lit_howc3b{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_howc3b{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ пункт меню, перенос<br/>мышью или палитра"])
    subgraph web["web"]
        menu["1 · меню строки и раздела<br/>перенос, палитра"]
        places["2 · стор мест<br/>действия места и разделов"]
        client["3 · threadsApiClient"]
        list["4 · ThreadHistoryList<br/>фокус на ссылке"]
        toast["уведомление<br/>MC-6 при отказе"]
    end
    api["api"]
    entry --> menu
    menu e1@-->|"закрепить, раздел, порядок"| places
    places e2@-->|"place или sections"| client
    client e3@-->|"PUT, POST, PATCH, DELETE"| api
    api e4@-->|"204 или раздел"| client
    client e5@-->|"ответ"| places
    places e6@-->|"новое место"| list
    places -.->|"отказ"| toast
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3b 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3b 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3b 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3b 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3b 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3b 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class menu,client,list changed
    class places new
    class toast,api unchanged
    class web boundary
```

- Стор мест держит действия места и разделов и зовёт их одинаково из меню, перетаскивания и палитры. Закрепление ставит беседу первой среди закреплённых и убирает из раздела, перенос в раздел снимает закрепление, «Убрать из раздела» и «Открепить» оставляют её группам по датам (AC-01.2). Перестановка разделов получает раздел и номер его нового места: меню сдвигает раздел на одно место, перетаскивание ставит его на место линии. Стор шлёт весь список id в новом порядке одним `PUT /api/sections/order` ([owner-ordered-list.md](../../code-system/patterns/owner-ordered-list.md)), а объявление MC-3 звучит после меню и после перетаскивания.
- «Новый раздел» — два запроса: создать раздел, затем положить в него беседу. Раздел, созданный перед отказом переноса, остаётся пустым, а уведомление MC-6 говорит, что беседу переложить не удалось.
- Фокус после действия меню ставит список, когда строка уже нарисована на новом месте: ссылка беседы после переноса и нового раздела, ссылка первой беседы удалённого раздела, «⋯» раздела после перестановки (`uxrd.md`, Accessibility). Отпускание беседы мышью фокус не переносит. Строки и остановки списка в DOM ищет одна функция, общая для списка и удаления раздела.
- Меню беседы получает пункты в порядке UXRD HO-03. Подменю «Переложить в раздел» — `DropdownMenuSub` с разделами как пунктами выбора одного, где текущий раздел отмечен, затем «Новый раздел» и «Убрать из раздела». «Скопировать ссылку» кладёт в буфер полный адрес беседы и показывает уведомление MC-14. «Выгрузить в файл» скачивает файл выгрузки под именем MC-10 (KD-7).

**web — архив**

```mermaid
---
title: "C3 · Components — web, архив и возврат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes lit_howc3c{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_howc3c{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Архивировать»<br/>в меню или палитре"])
    subgraph web["web"]
        menu["1 · меню строки, палитра"]
        lib["2 · список assistant-ui<br/>updateCustom строки"]
        adapter["3 · адаптер списка<br/>updateCustom"]
        client["4 · threadsApiClient<br/>PUT archived"]
        feed["5 · FeedStore<br/>сводка беседы"]
        tray["6 · строка «В архиве»<br/>слот над полем ввода"]
        screen["экран архива<br/>/chat/archive"]
    end
    api["api"]
    entry --> menu
    menu e1@-->|"archivedAt"| lib
    lib e2@-->|"custom строки"| adapter
    adapter e3@-->|"archived true"| client
    client e4@-->|"PUT"| api
    api e5@-->|"живое summary"| feed
    feed e6@-->|"archivedAt"| tray
    tray -->|"«Вернуть»: archived false"| client
    screen -->|"GET /api/archive, «Вернуть»"| client
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3c 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3c 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3c 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_howc3c 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3c 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3c 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class menu,adapter,client changed
    class tray,screen new
    class lib,feed,api unchanged
    class web boundary
```

- Архивирование из меню строки ставит фокус по правилу удаления строки — на следующую ссылку, предыдущую или «Новый чат», а если беседа открыта — в поле ввода. Уведомление MC-5 с действием «Вернуть» держится время из HO-05.
- Возврат из любого места шлёт `PUT` с `archived: false` и перечитывает первую страницу списка, даже если загружены следующие (KD-2). «Вернуть» в уведомлении затем ставит фокус на ссылку вернувшейся строки, а если её место не попало на первую страницу — на первую ссылку списка. «Вернуть» в строке «В архиве» ставит фокус в поле ввода.
- Строка «В архиве» — новый слот `ThreadComponents` над областью лотка; его заполняет только экран беседы `MainView`. Строка читает `archivedAt` сводки беседы в виде ленты, который живое `summary` уже перечитывает, поэтому она появляется и уходит и после действия на другом устройстве. Тексты и имена — MC-8.
- Экран архива — новый вид маршрута `archive`: `parseShellRoute` узнаёт `/chat/archive` раньше сегмента беседы, пустая страница занимает адрес, а `MainView`, `AppSidebar`, `ChatHeader`, `DocumentTitle` и полоса разбирают новый вид ([shell-route.md](../../code-system/patterns/shell-route.md)). Синхронизация адреса с беседой сверяет вид маршрута, а не начало пути `/chat/`, поэтому не переписывает адрес архива. Строка «Архив» в сайдбаре выбрана на этом экране, полоса отмечает «Чаты».
- Экран читает `GET /api/archive` постранично, как список, и ищет экземпляром стора поиска с отбором архива. Строки — [строка архива](../../../apps/storybook/src/shell/archive-row.stories.tsx) с датой в формате списка. Возврат и удаление перечитывают экран с первой страницы ([read-on-open.md](../../code-system/patterns/read-on-open.md)). Удаление идёт через окно удаления беседы и то же удаление адаптера списка, что и у строки сайдбара. Меню строки — «Скопировать ссылку», «Выгрузить в файл» и «Удалить».
- Совпадение архивной беседы в поиске сайдбара и в палитре показывает «В архиве · » перед датой по `archivedAt` совпадения.

**web — сообщение на экране: ссылка, оглавление, палитра**

```mermaid
---
title: "C3 · Components — web, сообщение по ссылке и из оглавления"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes litr_howc3d{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ адрес с m, строка оглавления,<br/>совпадение палитры или архива"])
    subgraph web["web"]
        src["1 · оболочка, оглавление<br/>стор поиска"]
        target["2 · стор цели ленты<br/>беседа и seq"]
        mark["3 · useFeedSearchMark<br/>цель своей ленты"]
        feed["4 · FeedStore<br/>окно вокруг seq"]
        msg["5 · сообщение ленты<br/>отметка и фокус"]
    end
    api["api"]
    entry --> src
    src e1@-->|"цель"| target
    target e2@-->|"цель"| mark
    mark e3@-->|"seq старше ленты"| feed
    feed e4@-->|"окно истории"| api
    api e5@-->|"записи вокруг seq"| feed
    feed e6@-->|"лента"| mark
    mark e7@-->|"прокрутка, отметка"| msg
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3d 8.4s linear 7.2s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class src,mark changed
    class target new
    class feed,msg,api unchanged
    class web boundary
```

- `useFeedSearchMark` берёт цель из стора цели ленты; он дочитывает старую историю через `openAt`, отмечает сообщение, ставит фокус, держит его в верхней трети и пишет в лог источник открытия. Цель задают: открытие совпадения в любом экземпляре стора поиска, адрес с `m`, строка оглавления. Совпадение в беседе сабагента открывает его вкладку в правой панели, и фокус на сообщении ставит лента вкладки.
- Кнопка «Ссылка на сообщение» — новый слот `ThreadComponents` сразу после «Копировать» в action bar и сообщения сотрудника, и ответа агента; его заполняет только `MainView`. Кнопка есть у сообщения с `seq` записи истории, кладёт в буфер полный адрес сообщения, меняет значок на галочку, как «Копировать», и объявляет MC-14 без уведомления.
- Оглавление — вид беседы `outline` по [feed-widget.md](../../code-system/patterns/feed-widget.md): запись `PANEL_TABS`, вид в `TabSchema`, пункт меню «+» сразу после «Схемы». Тело читает `GET /api/threads/:threadId/outline` при открытии вкладки и перечитывает его на живые изменения беседы, как вид «Документы»; отбор «Все, Мои, Агента» — состояние тела. Вид и состояния — [спецификация оглавления](../../../apps/storybook/src/shell/conversation-outline.stories.tsx).

**web — клавиши и палитра**

```mermaid
---
title: "C3 · Components — web, сочетание клавиш и палитра"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes litr_howc3e{0%,30%{stroke:#1d4ed8;stroke-width:6px}33.33%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ keydown в окне,<br/>фаза захвата"])
    subgraph web["web"]
        match["1 · matchShortcut<br/>сочетание по event.code"]
        hook["2 · useGlobalShortcuts<br/>проверка модального окна"]
        group["3 · функция групп<br/>соседняя беседа"]
        actions["4 · ShellActions<br/>переход, палитра, окно клавиш"]
        panel["стор панели<br/>соседняя вкладка"]
        palette["палитра<br/>Combobox в диалоге"]
        search["стор поиска палитры"]
    end
    api["api"]
    entry --> match
    match e1@-->|"сочетание"| hook
    hook e2@-->|"Alt+↑ или Alt+↓"| group
    group e3@-->|"id беседы"| actions
    hook -->|"Alt+[ или Alt+]"| panel
    actions -->|"Ctrl/⌘+K"| palette
    palette -->|"запрос от двух знаков"| search
    search -->|"GET /api/search"| api
    palette -->|"команда"| actions
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3e 3.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3e 3.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_howc3e 3.6s linear 2.4s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class match,hook,group,actions,panel,search changed
    class palette new
    class api unchanged
    class web boundary
```

- `ShellActions` получают открытие и закрытие палитры и окна «Горячие клавиши». Окно клавиш — диалог по [спецификации сочетаний клавиш](../../../apps/storybook/src/controls/shortcut-keys.stories.tsx), строки которого строятся из таблицы сочетаний; его открывают Ctrl/⌘+/, команда палитры и пункт меню пользователя над «Выйти». `shortcutLabel` даёт подсказкам и плашкам знак своей системы: ⌘ и ⌥ на macOS.
- Стор панели получает выбор соседней вкладки по кругу. Объявление вкладки несёт её видимое имя.
- Палитра строит команды по KD-5 и выполняет их сразу после выбора: окно закрывается, итог и ошибку показывает само действие. Группа «Открыть вид беседы» берёт виды из того же списка, что меню «+» ряда вкладок, группа «Перейти» — пункты полосы, «Мой доступ» и, у администратора, разделы панели администратора. Шаг «Название беседы» переименовывает беседу тем же путём, что поле в списке.
- Кнопка загрузки беседы стоит справа в строке «Нового чата», а строка «Архив» — под ней. Загрузка — Flow 4.

### Runtime Flows

#### Flow 1: беседа ложится в новый раздел из меню

**Starts when:** сотрудник выбирает в меню беседы «Переложить в раздел», затем «Новый раздел», for AC-05.5, AC-05.6, AC-01.2

```mermaid
---
title: "Flow 1 · Новый раздел с беседой"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_howf1{0%,6.92%{stroke:#991b1b;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_howf1{0%,6.92%{stroke:#1d4ed8;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_howf1 15.6s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_howf1 15.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_howf1 15.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_howf1 15.6s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_howf1 15.6s linear 4.8s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_howf1 15.6s linear 6.0s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_howf1 15.6s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_howf1 15.6s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_howf1 15.6s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_howf1 15.6s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_howf1 15.6s linear 12.0s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_howf1 15.6s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_howf1 15.6s linear 14.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Menu as меню беседы
        participant List as список бесед
        participant Places as стор мест
    end
    participant API as api
    E->>Menu: «Переложить в раздел», затем «Новый раздел»
    Menu->>List: поле нового раздела в конце блока
    E->>List: название и Enter
    List->>Places: создать раздел с этой беседой
    Places->>API: POST /api/sections
    API-->>Places: 201, раздел
    Places->>API: PUT /api/threads/:threadId/place, раздел
    alt перенос принят
        API-->>Places: 204
        Places-->>List: раздел с беседой
        List-->>E: фокус на ссылке беседы в разделе
    else перенос отклонён
        API-->>Places: ошибка
        Places-->>List: пустой раздел, беседа на прежнем месте
        List-->>E: уведомление MC-6
    end
```

Esc в поле нового раздела ничего не создаёт и запросов не шлёт. Отказ на создание раздела оставляет список прежним и показывает MC-6 «Не удалось сохранить раздел».

#### Flow 2: архив из меню и «Вернуть» в уведомлении

**Starts when:** сотрудник выбирает «Архивировать» в меню беседы, for AC-06.1, AC-06.2, AC-02.1

```mermaid
---
title: "Flow 2 · Беседа уходит в архив и сразу возвращается"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_howf2{0%,5.29%{stroke:#991b1b;stroke-width:6px}5.88%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_howf2{0%,5.29%{stroke:#1d4ed8;stroke-width:6px}5.88%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_howf2 20.4s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_howf2 20.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_howf2 20.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_howf2 20.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_howf2 20.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_howf2 20.4s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_howf2 20.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_howf2 20.4s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_howf2 20.4s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_howf2 20.4s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_howf2 20.4s linear 12.0s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_howf2 20.4s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_howf2 20.4s linear 14.4s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_howf2 20.4s linear 15.6s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:litr_howf2 20.4s linear 16.8s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:litr_howf2 20.4s linear 18.0s infinite}
    .messageLine0[data-id='i19'],.messageLine1[data-id='i19']{animation:litr_howf2 20.4s linear 19.2s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant UI as меню и уведомление
        participant Lib as список assistant-ui
    end
    participant API as api
    E->>UI: «Архивировать»
    UI->>Lib: updateCustom строки с archivedAt
    Note over Lib: строка спрятана, фокус на соседней ссылке
    Lib->>API: PUT /api/threads/:threadId/archived, archived true
    alt архив принят
        API-->>Lib: 204
        Lib-->>UI: архив сохранён
        UI-->>E: уведомление MC-5 с «Вернуть»
        E->>UI: «Вернуть»
        UI->>API: PUT /api/threads/:threadId/archived, archived false
        API-->>UI: 204
        UI->>Lib: перечитать первую страницу
        Lib->>API: GET /api/threads
        API-->>Lib: беседа на прежнем месте
        Lib-->>UI: строка снова в списке
        UI-->>E: фокус на ссылке вернувшейся строки
    else архив отклонён
        API-->>Lib: ошибка
        Lib-->>UI: строка снова видна
        UI-->>E: уведомление MC-5 об ошибке
    end
```

Если архивировали открытую беседу, она остаётся на экране, а строка «В архиве» появляется, когда живое `summary` перечитало сводку беседы. Отказ возврата оставляет беседу в архиве и показывает MC-5 «Не удалось вернуть беседу». Беседа, чьё место в группах по датам не попало на первую страницу, в списке после возврата не видна, пока список не подгрузит её страницу; фокус тогда встаёт на первую ссылку списка.

#### Flow 3: ссылка на сообщение

**Starts when:** сотрудник открывает адрес сообщения в новой вкладке или на другом устройстве, for AC-12.1, AC-12.3

```mermaid
---
title: "Flow 3 · Ссылка открывает беседу на сообщении"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_howf3{0%,6.92%{stroke:#991b1b;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_howf3{0%,6.92%{stroke:#1d4ed8;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_howf3 15.6s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_howf3 15.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_howf3 15.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_howf3 15.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_howf3 15.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_howf3 15.6s linear 6.0s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_howf3 15.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_howf3 15.6s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_howf3 15.6s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_howf3 15.6s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_howf3 15.6s linear 12.0s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_howf3 15.6s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_howf3 15.6s linear 14.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Shell as оболочка
        participant Target as стор цели ленты
        participant Feed as лента беседы
    end
    participant API as api
    E->>Shell: открывает /chat/:threadId?m=seq
    Shell->>Target: цель, беседа и seq
    Note over Shell: m убран из адреса
    Shell->>Feed: открыть беседу
    Feed->>API: окно истории беседы
    API-->>Feed: последние записи
    Feed->>Target: взять цель своей ленты
    Target-->>Feed: беседа и seq
    alt seq старше загруженной ленты
        Feed->>API: окно вокруг seq
        API-->>Feed: записи вокруг seq
        Feed-->>Shell: сообщение отмечено, фокус на нём
        Shell-->>E: беседа на этом сообщении
    else seq в ленте или его нет в беседе
        Feed-->>Shell: отметка, если сообщение есть
        Shell-->>E: беседа открыта без ошибки
    end
```

Чужая, удалённая и несуществующая беседа отвечает 404, и ссылка ведёт на экран «Беседа не найдена», как любой адрес такой беседы (AC-12.2). Архивная беседа открывается со строкой «В архиве» (AC-12.3).

#### Flow 4: загрузка беседы из файла

**Starts when:** сотрудник нажимает кнопку загрузки у «Нового чата» и выбирает файл, for AC-09.2, AC-04.7, AC-04.8, AC-04.9

```mermaid
---
title: "Flow 4 · Файл выгрузки становится новой беседой"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_howf4{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_howf4{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_howf4 9.6s linear 0.0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_howf4 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_howf4 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_howf4 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_howf4 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_howf4 9.6s linear 6.0s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_howf4 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_howf4 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Side as сайдбар и apiRequest
    end
    participant API as api
    E->>Side: кнопка загрузки, выбран файл
    alt файл больше MAX_FILE_MB_MAX
        Side-->>E: уведомление MC-11 с пределом, запрос не ушёл
    else файл принят
        Side->>API: POST /api/threads/import, файл и отметка
        API-->>Side: 201, сводка беседы
        Side-->>E: открыта новая беседа
    else файл отклонён
        Side->>API: POST /api/threads/import, файл и отметка
        API-->>Side: 400 IMPORT_INVALID или 413
        Side-->>E: уведомление MC-11 с причиной
    end
```

Пока сервер принимает файл, внизу стоит уведомление-статус MC-11 с индикатором. Новую беседу веб открывает переходом по её адресу через защиту ухода, как беседу из списка; в «Сегодня» она встаёт по живому `state` новой беседы. Отказ `START_REFUSED` и любой другой сбой показывают общий текст MC-11.

### Contract Definitions

Часть потребляет контракт части `server` ([design-server.md](./design-server.md#contract-definitions)) и не меняет его. Она предлагает:

- **Адрес сообщения `/chat/{threadId}?m={seq}`** — ссылка, которую сотрудник копирует и вставляет куда угодно. `seq` — номер записи истории беседы. Веб читает `m` один раз при открытии беседы, убирает его из адреса и показывает сообщение как найденное место поиска. Номер, которого в беседе нет, открывает беседу без отметки и без ошибки.
- **Адрес экрана архива `/chat/archive`** — экран раздела «Чаты»; беседы с id `archive` не бывает, потому что сервер даёт беседам uuid.
- **Цель ленты** — экран, который открывает беседу на сообщении, передаёт стору цели беседу, `seq` или `callId` и источник открытия до перехода. Лента этой беседы берёт цель, когда нарисовала историю. Источник попадает в лог открытия.
- **Слоты `ThreadComponents`** — два новых необязательных слота: кнопка после «Копировать» в action bar и строка над областью лотка. Экран, который их не передаёт, выглядит как прежде.

**Ошибки на экране**

- `SECTION_NOT_FOUND`, `THREAD_NOT_FOUND` и любой сбой места или раздела — уведомление MC-6 по действию; список прежний.
- Сбой архива или возврата — уведомление MC-5; строка возвращается.
- `EXPORT_TOO_LARGE` — уведомление MC-10 с пределом из `limitMb` ответа; другой сбой выгрузки — общий текст MC-10.
- `FILE_TOO_LARGE` — MC-11 с пределом из `limitMb`; `IMPORT_INVALID` — MC-11 «не файл выгрузки»; `IMPORT_FILE_TOO_LARGE` — MC-11 с `fileName` и `limitMb`, которые `ApiRequestError` получает из тела ответа, как уже получает `limitMb`; остальное — общий текст MC-11.
- Сбой копирования в буфер — уведомление MC-14 «Не удалось скопировать ссылку».
- Сбой чтения экрана архива и оглавления — текст и «Повторить» (MC-9, MC-15); сбой поиска в палитре — строка ошибки и «Повторить» в группе «Беседы» (MC-12).

## Security Considerations

- **Authentication & Authorization**: новых входов у веба нет. Каждый запрос идёт через `apiRequest` или `downloadFile` с cookie сеанса, а права проверяет сервер; чужая беседа по ссылке открывается экраном «Беседа не найдена» (AC-12.2).
- **Input Validation**: файл загрузки веб не разбирает: он только сверяет размер с `MAX_FILE_MB_MAX` и отдаёт файл серверу, который проверяет его схемой (design-server, Security Considerations). Значение `m` из адреса берётся, только если это целое положительное число.
- **Sensitive Data Handling**: текст запроса поиска не пишется в лог ни в сайдбаре, ни в палитре, ни на экране архива. Лог операций несёт id беседы и раздела, размер файла загрузки и исход через `describeApiError`; имя файла, название беседы и раздела в лог не идут. В буфер обмена попадает только адрес беседы или сообщения.

## Risks and Mitigation

- **Браузер не отдаёт странице Ctrl/⌘+K** (PRD, Assumptions and Risks) — средняя вероятность в Firefox и Safari. Первая проверка части в браузере смотрит Chrome, Edge, Firefox и Safari; в любом браузере палитра остаётся одним сочетанием, а её команды есть на кнопках и в меню.
- **Возврат из архива сбрасывает загруженные страницы списка** — низкое влияние. Список перечитывает первую страницу и снова подгружает следующие при прокрутке к концу.
- **Оглавление длинной беседы рисуется дольше срока NFR-03** — низкая вероятность: строка лёгкая, а данные приходят одним ответом. Первая проверка в браузере меряет беседу на 1 000 сообщений; если NFR-03 не выполняется, список получает отрисовку видимой части.
- **Изменения разделов с другого устройства видны не сразу** — низкое влияние; новый, переименованный и переставленный раздел появляется при следующем чтении первой страницы (design-server KD-4).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-03 | Приведён к построенному коду: перетаскивание — общий хук `usePointerDrag`, перестановка раздела по номеру места; `aria-modal` ставит `DialogPopup`; происхождение строки `origin` и значок разделителя загруженной беседы; фокус экрана агента при ждущей цели; имена сторов и хуков в Building-block Inventory |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-12 | Фича chat-library: поведение библиотеки сверено с `@assistant-ui/react` 0.15.40 и `@assistant-ui/core` 0.3.40 |
| 1.4 | 2026-12-13 | По chat-aui-model: беседы сабагента в ленте нет (Part) |
| 1.5 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели, а не страница |
| 1.6 | 2026-12-26 | По коду: совпадение в беседе сабагента открывает вкладку правой панели |
| 1.7 | 2026-12-30 | По коду: вид «Оглавление» объявлен в `TabSchema` и `PANEL_TABS` |
