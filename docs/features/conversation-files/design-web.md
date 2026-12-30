# Файлы в беседе: вложения и результаты агента — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть показывает файлы беседы на экране и зовёт маршруты части `server`. Поле ввода главной беседы принимает файлы пунктом меню «+», вставкой из буфера и перетаскиванием на колонку беседы и сразу загружает каждый на сервер, показывая плитку с процентом. Сообщение уходит со ссылками на загруженные файлы; если загрузка ещё идёт, сообщение ждёт в лотке очереди и уходит, когда загрузился последний файл, а при сбое возвращается в поле. Лента показывает файлы на сообщении и файл агента сразу за вызовом, который его дал: картинку — копией элемента Image, другой файл — карточкой «Файл», вид «Файлы» правой панели перечисляет все файлы беседы, и любой файл скачивается нажатием. Администратор отмечает в диалоге модели «Видит картинки» и задаёт предел размера файла на странице «Модели».

- **Не меняется**: поле ввода вкладки сабагента — файлов в нём нет; путь отправки текстового сообщения без файлов.
- **Главный риск**: сообщение без файлов ждёт за сообщением, у которого файл ещё грузится ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Вложения поля ввода — своё состояние в `composerSeed` и `FeedStore`; механизм вложений assistant-ui не подключается

Поле ввода должно отправлять сообщение во время загрузки, держать его в лотке очереди и при сбое возвращать в поле текст с плитками (`uxrd.md` KD-3). Плитки поэтому лежат в `composerSeed` под целью поля ввода, рядом с чипом записи: каждая плитка — файл, ход загрузки и итог, сводка файла или ошибка. Отправка в момент нажатия забирает из `composerSeed` плитки, чип записи и режим плана, и поле пустеет. `FeedStore` ждёт загрузки и шлёт сообщение со списком `files`, а при сбое отдаёт текст и плитки обратно тем же путём, которым сегодня возвращает текст отклонённого сообщения.

Адаптер вложений assistant-ui 0.15.40 отвергнут. Отправку с незагруженным файлом он рисует строкой сообщения в ленте и запрещает следующую отправку, а UXRD ставит такое сообщение в лоток. Его вставка прикладывает файлы, даже если в буфере есть текст, вопреки «текст побеждает» (KD-2 UXRD). Размера у его вложения нет, а возврат вложений в поле требует бросить `MessageNotSentError` и тогда удваивает текст, который уже возвращает `useSendFailure`. Поэтому компонентов вложений assistant-ui в поле ввода нет, и лента не строит у сообщения сотрудника частей `file` и `image`: вложения лежат в данных сообщения, а их картинку рисует копия элемента Image ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-5).

#### KD-2: Файлы прикладывает только поле ввода с «+» — новый чат, беседа, ветка и беседа с тренером

Меню «+» есть у `SeededComposer` и у `TrainerComposer` — поля ввода беседы с тренером. UXRD прикладывает файлы «в каждом поле ввода, где есть «+»», поэтому вложения получают оба поля. `TrainerComposer` собран из тех же частей, что `SeededComposer`: `ComposerActions`, ряд плиток `ComposerFileRow` и `ComposerFileLines`, хук `useAttachFiles` и плитки из `composerSeed` по цели поля беседы. Чипа и режима плана у него нет: его сообщение уходит тренеру. Поэтому «+» этого поля показывает только «Приложить файлы». Сообщение с файлами уходит тем же `POST /api/threads/:threadId/messages`, что в главной беседе. Зона перетаскивания и обработчик вставки стоят там же, где эти два поля. Поле вкладки сабагента меню «+» не получает, и вставка и перенос файла в нём ничего не добавляют: тогда в него пришлось бы переносить группы агентов и навыков, которых там нет. С чипом «Создать и проверить агента» поле принимает файлы теми же тремя путями: пунктом меню, вставкой и переносом. Старт пробного прогона несёт их тренеру вместе с описанием ([create-and-test design-chat-web.md, KD-2](../create-and-test/design-chat-web.md#kd-2-пока-стоит-чип-действия-отправка-поля-зовёт-старт-проверки-а-не-отправку-сообщения)). Старт не встаёт в лоток, поэтому загрузки не ждёт: пока хоть одна плитка грузится или упала, кнопка «Создать и проверить» недоступна, а Enter ничего не запускает.

Без этого чипа форма поля ввода с файлами отправляет сообщение сама, вызовом `thread.append` библиотеки. Иначе сообщение без текста не ушло бы: библиотека считает поле пустым, пока в нём нет её собственных вложений. «Отправить» становится своей кнопкой отправки формы. Она доступна, когда есть текст или хоть одна плитка, нет плитки с ошибкой и отправку не блокирует беседа.

#### KD-3: Сообщение с незагруженными файлами — запись `OptimisticEntry` «ждёт файлы» в лотке; сообщения уходят в порядке отправки

Лоток очереди уже показывает сообщения, которые сервер принял, а лента их ещё не нарисовала: это записи `OptimisticEntry` с местом `tray`. Ждущее сообщение — такая же запись с отметкой «ждёт файлы» и числом файлов. Перечитывание вида беседы её не снимает, а лоток показывает её как обычную запись сотрудника с числом файлов (MC-6). Когда загрузился последний файл, `FeedStore` отправляет сообщение, и принятое сообщение встаёт на место своей записи. Место — лента или лоток — `FeedStore` выбирает прямо перед запросом, по тому, занят ли агент в эту минуту. Отдельного хранилища и своей строки в ленте нет.

Сообщения одного поля ввода уходят цепочкой: каждое ждёт, пока сервер принял или отклонил запрос предыдущего, а перечитывания вида беседы не ждёт. Так ждёт и сообщение без файлов, иначе оно ушло бы первым, и агент получил бы сообщения не в том порядке. Запись «ждёт файлы» встаёт в лоток, когда у сообщения грузится файл или перед ним уже стоит ждущее сообщение. Если ждущее сообщение не ушло — упала загрузка или сервер его отклонил, — его текст, плитки, чип и режим плана возвращаются в поле, а сообщения, ждавшие за ним, уходят по очереди без него. Запрет «Отправить» на время ожидания отвергнут: UXRD такого состояния не описывает, и сотруднику пришлось бы гадать, почему кнопка недоступна. Перезагрузка вкладки теряет ждущие сообщения (CF-04 UXRD).

#### KD-4: Загрузка и скачивание — две функции рядом с `apiRequest` в `lib/api`: загрузка через `XMLHttpRequest`, скачивание через `fetch` в `Blob`

`apiRequest` шлёт только JSON, а у `fetch` нет хода отправки тела, который нужен проценту плитки. Загрузка поэтому идёт через `XMLHttpRequest` с событиями `upload.progress` и отменой крестиком. Скачивание читает байты `fetch` и сохраняет их под именем файла, чтобы сбой показал уведомление MC-5: обычная ссылка с `download` о сбое не сообщает. `apiRequest`, `uploadFile` и `downloadFile` строят ошибку одной функцией `failureOf`: она разбирает тело, зовёт общие обработчики 401 и 403 и возвращает `ApiRequestError`, поэтому новых путей мимо ядра нет.

У `ApiRequestError` появляется поле `limitMb` из тела 413 `FILE_TOO_LARGE`, как уже есть `model` и `testRun`. Предел из `GET /api/auth/me` читается один раз за загрузку страницы и мог устареть, а до чтения его нет вовсе, поэтому строка отказа после 413 называет предел из ответа. Превью картинки — тег `<img>` с адресом скачивания: это не запрос данных, а адрес картинки, как у копирования картинки в буфер ([web-api-client.md](../../code-system/patterns/web-api-client.md)).

#### KD-5: Файл агента — нативная часть `file` сообщения хода; файл не картинка — `CompactCard` вида «Файл» с действием «Скачать»

`settledFeed` ставит часть `file` в сообщение хода сразу за вызовом `save_file`, а файл другого вызова кладёт в данные вызова, и строка показывает его в раскрытом теле ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-5). Картинку рисует копия элемента Image по адресу файла беседы, файл другого вида — `CompactCard` вида «Файл» на копии элемента File. Полного вида у файла нет (`uxrd.md` KD-5), поэтому записи реестра `FEED_WIDGETS` у него нет. `CompactCard` получает действие «Скачать» с именем файла; «Открыть» карточки — действие открытия файла по его виду ([file-preview design-web.md](../file-preview/design-web.md), KD-5). Файл сабагента появляется в ленте его вкладки тем же путём, потому что ленту вкладки сабагента строят те же `settledFeed` и `liveTail` (AC-09.3).

#### KD-6: Вид «Файлы» — запись `files` в `PANEL_TABS` и в видах беседы; тело читает список хуком и перечитывает его при изменениях беседы

Вид беседы «Файлы» устроен как «Документы» (`uxrd.md` KD-6): запись реестра вкладок, вид в `TabSchema` и пункт меню «+» ряда вкладок, который `menuViews` ставит всегда и последним. Тело читает `GET /api/threads/:threadId/files` хуком `useResource` и перечитывает список по живым изменениям беседы, как `useThreadDocuments` через `useReloadOnThreadChange`. Поэтому новый файл встаёт первой строкой, пока вид открыт. Загрузку и ошибку тело показывает общими `TabLoading` (скелетон из шести строк) и `TabError` правой панели, как остальные вкладки. Сохранённая панель с видом `files` после перезагрузки восстанавливается без миграции.

#### KD-7: «Видит картинки» — поле диалога модели после «Умеет рассуждать»; предел — своя форма из одного поля внизу страницы «Модели»

Диалог модели получает в значениях формы поле `vision` рядом с `reasoning`, которое добавляет turn-context web, и это поле в телах создания и правки. Обе отметки рисует один компонент `CapabilityMark`, которому передают способность: рассуждение или `vision`. Смена назначения на «Эмбеддинги» сбрасывает `vision` тем же путём. Каталог пишет в колонке «Назначение» способности модели одной строкой MC-10.

Предел — новая форма `FileSettingsForm` последним блоком страницы «Модели» со своим чтением `adminApi.files`, как `ToolResultSettingsForm`: блок грузится и падает сам по себе (CF-10). Форма — поле и «Сохранить» в одном ряду по варианту «Сохранение на месте» [формы настроек](../../design-system/components/settings-form.md). `AdminForm` не подошёл: его действия стоят под формой, а третий вариант ради одного места заводить не стоит. Поле — `AdminTextField`, который получает необязательное свойство `action`: кнопку в ряду поля. Остальные поля панели его не передают и выглядят как раньше. Правило поля — целое число от 1 до 25 (`MAX_FILE_MB_MAX` из contracts), ключ ошибки MC-11. Верхняя граница идёт от пересылки `/api`: сервер Next пропускает тело не больше 30 МБ, а файлу нужен запас на обёртку `multipart/form-data`.

## Terms

- **Плитка** — файл в поле ввода до отправки или на отправленном сообщении ([файл беседы](../../design-system/components/conversation-file.md)).
- **Цель поля ввода** — ключ `composerSeed`: id беседы или цель новой беседы `NEW_THREAD_TARGET`. Под ней лежит то, что поле несёт до отправки: чип, плитки, строка отказа.
- **Сводка файла** — id, имя, тип, вид и размер файла из ответа сервера ([design-server.md](./design-server.md#contract-definitions)).
- **Ждущее сообщение** — отправленное сообщение, у которого ещё грузится хоть один файл; оно стоит в лотке очереди и на сервер ещё не ушло.
- **Строка отказа** — строка ошибки под полем ввода с именами файлов, которые больше предела (CF-05).
- **Вид беседы** — ответ `GET /api/threads/:threadId/history`, который держит `FeedStore`.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер и контракты: часть только читает и зовёт то, что определено в [design-server.md](./design-server.md#contract-definitions).
- Поле ввода вкладки сабагента: файлов в нём нет (KD-2). Карточки файлов и плитки в его ленте показываются и скачиваются, как везде.
- Просмотр файла внутри продукта: плитка, карточка и строка только скачивают файл (PRD, Won't Have).
- Карточка подтверждения `start_deep_agent`: переданные сабагенту файлы на ней не показаны.

**Constraints**

- Контракт части `server` не переопределяется. Тело ошибки маршрутов файлов веб читает по `ApiErrorSchema` (`errorCode`, `reason`), как у всех маршрутов; у 413 `FILE_TOO_LARGE` — ещё поле `limitMb`.
- Отметка «Видит картинки» стоит после отметки рассуждения, которую строит план turn-context web ([20261201-feature-turn-context-web.md](../turn-context/web/20261201-feature-turn-context-web.md)); эта часть собирается после него.
- Сервер Next пересылает тело запроса `/api` не больше 30 МБ (`proxyClientMaxBodySize` в `next.config.ts`), поэтому предел файла в панели не выше 25 МБ (KD-7).
- Тексты MC-1…MC-11 лежат в каталогах `en` и `ru` с одинаковыми ключами; код вне React отдаёт ключ со значениями ([interface-text.md](../../code-system/patterns/interface-text.md)).
- Вид, состояния и доступность плиток, зоны перетаскивания, карточки и строки списка — по спецификациям дизайн-системы, которые цитирует UXRD; дизайн их не повторяет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `lib/api`, `components/ui`, `features/chat`, `features/shell`, `features/admin`: загрузки файла, скачивания байтов, плитки файла и зоны перетаскивания в вебе нет; `attachment.aui.tsx` — стоковая плитка assistant-ui без размера, процента и скачивания.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `uploadFile`, `downloadFile` в `lib/api` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Пробовали `apiRequest`: тело только JSON, хода отправки нет; ошибку все три строят одной `failureOf` (KD-4) |
| `ApiRequestError` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Поле `limitMb` из 413 `FILE_TOO_LARGE` (KD-4) |
| `threadsApiClient`, `adminApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | `files` в отправке, список файлов, `vision`, предел |
| `composerSeed` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Плитки и строка отказа по цели поля ввода (KD-1) |
| `FeedStore`, `useThreadFeedRuntime` | — | extended | Ждущее сообщение, цепочка отправок, возврат плиток, чипа и режима плана (KD-1, KD-3) |
| `OptimisticEntry`, `trayEntries`, `QueueTray` | — | extended | Отметка «ждёт файлы», число файлов в записи лотка (KD-3) |
| `SeededComposer`, `Composer`, `ComposerActions` | — | extended | Ряд плиток, пункт «Приложить файлы», вставка, своя кнопка отправки; у `ComposerActions` в беседе с тренером только «Приложить файлы» (KD-2) |
| `TrainerComposer` | — | new | Пробовали `SeededComposer`: он несёт чип и режим плана, которых у сообщения тренеру нет; поле собрано из тех же `ComposerActions`, `ComposerFileRow`, `ComposerFileLines` и `useAttachFiles` (KD-2) |
| компонент файла беседы | — | new | Пробовали `attachment.aui.tsx`: нет размера, процента, скачивания и строки списка (conversation-file.md, Purpose); один компонент на три варианта спецификации и один хук `useMessageFiles`, которым файлы сообщения читают лента и поле правки |
| зона перетаскивания | — | new | Пробовали `ComposerPrimitive.AttachmentDropzone`: он принимает файлы только при подключённом адаптере вложений, а адаптер не подключается (KD-1) |
| `CompactCard`, `to-feed.ts` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Часть `file` за вызовом (design-timeline KD-5), действие «Скачать», файлы на сообщении и задании (KD-5) |
| строки вызовов `read_file`, `save_file` | — | extended | Подписи в `tools.json`, имя файла во второй части заголовка |
| вид «Файлы» | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали тело «Документов»: оно читает документы блокнота, а не файлы; новый вид устроен как оно, загрузка и ошибка — общие `TabLoading` и `TabError` (KD-6) |
| поле правки сообщения | — | extended | Плитки сообщения и отправка без текста (CF-11) |
| диалог и каталог моделей | — | extended | Отметка `vision` и подпись назначения; `CapabilityMark` — отметка рассуждения и `vision` (KD-7) |
| `AdminTextField` | — | extended | Свойство `action` — кнопка в ряду поля (KD-7) |
| `FileSettingsForm` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали `AdminForm`: действия под формой, а спецификация ставит «Сохранить» рядом с полем (KD-7) |
| `formats.fileSize` и форматер размера | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Форматер выходит из `content/file.tsx` в общий модуль форматов; килобайты целыми по Content Rules спецификации; мегабайт — `MEGABYTE` из contracts |

## Acceptance Criteria

### FR-08: Прикладывание файлов в композере

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4, AC-08.5, AC-08.6
- Когда сотрудник отправил сообщение, пока файл грузится, поле пустеет, а лоток показывает запись с текстом и числом файлов; в ленту сообщение встаёт только после загрузки всех его файлов (DC-1).
- Когда загрузка файла ждущего сообщения упала, запись уходит из лотка, а текст и все плитки возвращаются в поле; плитка с ошибкой — в своём состоянии, строка MC-4 стоит под полем, и «Отправить» недоступна, пока плитку не уберут (DC-2).
- Когда сотрудник отправил второе сообщение, пока первое ждёт файлы, агент получает их в порядке отправки; если первое не ушло, оно возвращается в поле, а второе уходит без него (DC-3).
- Когда предел ещё не известен или устарел и сервер ответил 413, плитка уходит из ряда, а строка отказа называет предел из ответа (DC-4).
- Когда в выборе несколько файлов больше предела, строка отказа называет их одним предложением, а остальные файлы встают плитками (DC-5).
- Когда сервер отклонил сообщение с файлами, текст и плитки остаются в поле, и следующая отправка несёт те же файлы (DC-6).
- В поле ввода вкладки сабагента вставка и перетаскивание файла ничего не добавляют (DC-7).
- Когда в поле стоит чип «Создать и проверить агента», файлы прикладываются как обычно, и старт уходит только со всеми загруженными; после успеха плитки уходят из поля, при отказе остаются с чипом и текстом (DC-15).

### FR-09: Файлы в ленте

- From the PRD: AC-09.1, AC-09.2, AC-09.3
- Когда скачивание не удалось, сотрудник видит уведомление MC-5, а плитка, карточка или строка не меняются (DC-8).
- Сообщение без текста показывает только плитки, без пузыря; файлы задания сабагента стоят плитками над текстом задания во вкладке сабагента (DC-9).
- Запись лотка ждущего в очереди сервера сообщения с файлами называет число файлов, а без текста — только число (DC-10).

### FR-10: Список файлов беседы в интерфейсе

- From the PRD: AC-10.1
- Пункт «Файлы» стоит в меню «+» ряда вкладок каждой беседы последним, а пустой вид показывает MC-9 (DC-11).
- Новый файл беседы встаёт первой строкой открытого вида без перезагрузки (DC-12).

### FR-11: Настройки файлов в панели администратора

- From the PRD: AC-11.1, AC-11.2
- У новой модели назначения «Чат» отметка «Видит картинки» снята, а смена назначения на «Эмбеддинги» убирает её из тела запроса (DC-13).
- Ноль, отрицательное, дробное число или число больше 25 правило поля отклоняет до запроса (DC-14).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web загружает, отправляет и скачивает файлы"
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
    @keyframes lit_cfwc2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cfwc2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник или администратор"])
    subgraph os["Overture OS"]
        web["web<br/>поле ввода, лента, панель"]
        next["сервер Next<br/>пересылает /api"]
        api["api<br/>часть server"]
    end
    entry --> web
    web e1@-->|"файл, сообщение"| next
    next e2@-->|"запрос с cookie"| api
    api e3@-->|"сводка, байты"| next
    next e4@-->|"ответ"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc2 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class web changed
    class next,api unchanged
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Новых контейнеров и хранилищ нет. Веб пишет файлы, сообщения с `files`, отметку модели и предел; читает сводки файлов, вид беседы с файлами, список файлов, байты файла и `maxFileMb` текущего пользователя. Тело загрузки идёт через ту же пересылку `/api` сервером Next, что и остальные запросы.

#### C3 · Components: web

**web — файл встаёт в поле ввода и загружается**

```mermaid
---
title: "C3 · Components — web, файл встаёт плиткой и загружается"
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
    @keyframes lit_cfwc3a{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cfwc3a{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Приложить файлы», вставка или перенос"])
    subgraph web["web"]
        field["1 · поле ввода с «+»<br/>SeededComposer, TrainerComposer"]
        seed["2 · composerSeed<br/>плитки по цели"]
        up["3 · загрузка файла<br/>lib/api, XMLHttpRequest"]
        user["currentUser<br/>maxFileMb"]
    end
    api["api"]
    entry --> field
    field e1@-->|"файлы в пределе"| seed
    seed e2@-->|"файл"| up
    up e3@-->|"POST /api/files"| api
    api e4@-->|"201 сводка или 413"| up
    up e5@-->|"процент, итог"| seed
    seed e6@-->|"плитки"| field
    field -->|"предел"| user
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3a 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3a 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3a 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3a 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3a 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3a 7.2s linear 6s infinite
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
    class field,seed,user changed
    class up new
    class api unchanged
    class web boundary
```

- Поле ввода с «+» (`SeededComposer`, `TrainerComposer`, KD-2) принимает файлы тремя путями, и все три зовут одно действие «приложить». Пункт «Приложить файлы» стоит первым в `ComposerActions` и открывает скрытый выбор файлов. Обработчик вставки поля прикладывает файлы, только если в буфере нет текста; `addAttachmentOnPaste` остаётся выключенным. Зона перетаскивания закрывает колонку беседы — ленту и поле ввода, но не правую панель — и реагирует только на перенос файлов (CF-03).
- Действие «приложить» сверяет размер каждого файла с `maxFileMb` текущего пользователя. Файлы больше предела не встают и попадают в строку отказа одним предложением; остальные встают плитками и начинают загрузку. Пока пользователь не прочитан, проверку делает сервер ответом 413 (CF-04, «Предел ещё не известен»).
- Плитка в `composerSeed` хранит файл, процент, итог и отмену загрузки. Крестик отменяет загрузку и убирает плитку. Строка отказа живёт под той же целью и уходит при следующем «приложить» или отправке. Превью картинки до отправки — адрес объекта из файла, который плитка освобождает при уходе.

**web — сообщение с файлами уходит из поля ввода**

```mermaid
---
title: "C3 · Components — web, сообщение ждёт файлы и уходит"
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
    @keyframes lit_cfwc3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cfwc3b{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Отправить» с плитками"])
    subgraph web["web"]
        field["1 · Composer<br/>thread.append"]
        rt["2 · useThreadFeedRuntime<br/>забирает плитки"]
        feed["3 · FeedStore<br/>ждёт файлы, шлёт"]
        client["4 · threadsApiClient"]
        tray["QueueTray<br/>запись с числом файлов"]
    end
    api["api"]
    entry --> field
    field e1@-->|"текст и плитки"| rt
    rt e2@-->|"текст и плитки"| feed
    feed e3@-->|"текст и files"| client
    client e4@-->|"POST messages"| api
    api e5@-->|"202"| client
    client e6@-->|"принято"| feed
    feed e7@-->|"вид беседы или сбой"| field
    feed -->|"ждёт файлы"| tray
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3b 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3b 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3b 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3b 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3b 8.4s linear 7.2s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class field,rt,feed,client,tray changed
    class api unchanged
    class web boundary
```

- `Composer` с плитками и без чипа «Создать и проверить агента» отменяет обычную отправку формы, очищает текст поля и зовёт `thread.append`; без плиток отправка идёт обычным путём формы (KD-2). Enter тоже приходит в отправку формы.
- `useThreadFeedRuntime` в момент нажатия забирает у цели плитки, чип и режим плана — до создания новой беседы. Поэтому файлы новой беседы уходят с её первым сообщением и переноса между целями не требуют, а сообщение, отправленное следом, не несёт тот же чип и режим плана второй раз. Если сообщение не ушло, режим плана возвращается в поле, а чип — если сервер не ответил 404 `RECORD_NOT_FOUND` и в поле за это время не поставили другой.
- `FeedStore.send` получает плитки и встаёт в цепочку отправок поля ввода (KD-3): сообщение уходит, когда загружены все его файлы и сервер принял или отклонил запрос предыдущего сообщения. Сообщение без файлов ждёт в цепочке так же. Если у сообщения грузится файл или перед ним стоит ждущее, в лотке встаёт запись «ждёт файлы». Место принятого сообщения — лента или лоток — выбирается прямо перед запросом. Сбой загрузки или отказ сервера кладёт в `sendFailure` текст и плитки, и `useSendFailure` возвращает в поле то и другое. После сбоя загрузки строки «Сообщение не отправилось» нет: под полем стоит строка MC-4 плитки с ошибкой.
- Ключ отправки `sendKey` повторяется следующей отправкой после отказа сервера. Возвращённые плитки уже загружены, поэтому повтор несёт те же файлы.
- Если для первого сообщения с файлами не удалось создать беседу, текст и плитки возвращаются в поле нового чата путём `sendFailure`; сообщение без файлов возвращает библиотека.
- Если беседа создана, а первое сообщение не ушло — отказ сервера или сбой загрузки, — строка пустой беседы убирается, а текст, плитки, чип и режим плана возвращаются в поле нового чата. После отказа сервера (4xx) или сбоя загрузки запроса на удаление нет. После потерянного ответа или 5xx сообщение могло сохраниться, и беседа удаляется на сервере без уведомления. Если в этой беседе ещё ждёт сообщение, отправленное следом, беседа остаётся, и сбой первого сообщения показывает её собственное поле ввода.

**web — лента, вид «Файлы» и скачивание**

```mermaid
---
title: "C3 · Components — web, файл в ленте и в панели скачивается"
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
    @keyframes litr_cfwc3c{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник нажимает на файл"])
    subgraph web["web"]
        feed["FeedStore<br/>вид беседы"]
        tofeed["settledFeed<br/>плитки и часть file"]
        file["1 · плитка, карточка «Файл»<br/>или строка вида «Файлы»"]
        dl["2 · скачивание файла<br/>lib/api, fetch"]
        save["3 · браузер сохраняет<br/>или уведомление MC-5"]
    end
    api["api"]
    feed --> tofeed
    tofeed --> file
    entry --> file
    file e1@-->|"нажатие"| dl
    dl e2@-->|"GET файла"| api
    api e3@-->|"байты или 404"| dl
    dl e4@-->|"Blob и имя"| save
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3c 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3c 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3c 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3c 4.8s linear 3.6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class tofeed changed
    class file,dl,save new
    class feed,api unchanged
    class web boundary
```

- `settledFeed` кладёт сводки `files` записей `user_message` и `task` в метаданные сообщения, рядом с чипом записи, и `UserMessage` рисует по ним ряд плиток над пузырём. Сообщение без текста пузыря не показывает: пустой пузырь уже скрыт. Оптимистическая запись ленты несёт сводки своих файлов, и `liveTail` кладёт их в её сообщение, поэтому плитки видны и до перечитывания.
- Строка лотка берёт число файлов из `files` ждущего на сервере сообщения или из ждущей записи `OptimisticEntry`; строка без текста — только число (MC-6).
- Часть `file` встаёт в сообщение хода сразу за вызовом `save_file`; файл другого вызова стоит в раскрытом теле его строки (KD-5). Строки вызовов берут подписи `read_file` и `save_file` из `tools.json`. Вторая часть заголовка — имя файла: у `save_file` из аргумента `name`, у `read_file` по `fileId` среди сводок, которые есть в виде беседы. Если сводки в виде нет, второй части у строки нет.
- Адрес файла — `GET /api/files/:fileId/content`, без беседы (`fileContentUrl`): один и тот же в ленте беседы и во вкладке сабагента. По нему же копия элемента Image рисует картинку на сообщении и у файла агента (design-timeline KD-5); картинка, которая не получена, показана состоянием «Картинка в ленте: не получена», а та, которой нет среди файлов беседы, — словами «Картинка удалена» ([файл беседы](../../design-system/components/conversation-file.md)).
- Нажатие на плитку, карточку или строку перехватывается: функция скачивания читает байты и сохраняет их под именем из сводки. Сбой — 404, сеть или любой другой — показывает уведомление MC-5, а ссылка остаётся ссылкой, поэтому её можно открыть в новой вкладке. Тело вида «Файлы» читает список и показывает строки по `addedBy`: `null` — «Вы», `chat: true` — «Чат», иначе имя агента.
- Лента и поле правки читают файлы сообщения одним хуком `useMessageFiles`. Поле правки сообщения (`MessageEditField`) показывает плитки правленого сообщения без крестика и принимает пустой текст, если у сообщения есть файлы. Запрос ответвления файлов не несёт: их переносит сервер.
- Карточка подтверждения `start_deep_agent` переданные файлы не показывает, а правленое задание отправляет исходный список `files` вызова без изменений, поэтому правка задания не теряет файлы сабагента.

**web — панель администратора**

```mermaid
---
title: "C3 · Components — web, отметка модели и предел файла"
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
    @keyframes lit_cfwc3d{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cfwc3d{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ администратор сохраняет"])
    subgraph web["web"]
        form["1 · ModelDialog или<br/>FileSettingsForm"]
        admin["2 · adminApi<br/>models и files"]
        catalog["каталог моделей<br/>колонка «Назначение»"]
    end
    api["api"]
    entry --> form
    form e1@-->|"vision или maxFileMb"| admin
    admin e2@-->|"PATCH, POST, PUT"| api
    api e3@-->|"новое значение"| admin
    admin e4@-->|"сохранено"| form
    form -->|"перечитать"| catalog
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3d 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfwc3d 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3d 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfwc3d 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class form,admin,catalog changed
    class api unchanged
    class web boundary
```

- `ModelDialog` держит отметку `vision` только у назначения «Чат», сразу после отметки рассуждения, и шлёт её в телах создания и правки. После сохранения экран моделей перечитывает каталог.
- `FileSettingsForm` читает `GET /api/admin/files` своим `useResource` и сохраняет `PUT /api/admin/files`. Ошибку загрузки с «Повторить» даёт `resourceTableState`; отказ сервера — ошибка формы «Не удалось сохранить: {причина}» (MC-11). Комментарий экрана моделей о трёх общих чтениях меняется: четвёртый блок читает сам.

### Runtime Flows

#### Flow 1: отправка, пока файл грузится

**Starts when:** сотрудник прикладывает файл и нажимает «Отправить» до конца загрузки, for AC-08.6, AC-01.3, AC-01.4

```mermaid
---
title: "Flow 1 · Сообщение ждёт файл в лотке"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cfwf1{0%,6.92%{stroke:#991b1b;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cfwf1{0%,6.92%{stroke:#1d4ed8;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cfwf1 15.6s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cfwf1 15.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cfwf1 15.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_cfwf1 15.6s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cfwf1 15.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_cfwf1 15.6s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_cfwf1 15.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_cfwf1 15.6s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_cfwf1 15.6s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_cfwf1 15.6s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_cfwf1 15.6s linear 12.0s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_cfwf1 15.6s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_cfwf1 15.6s linear 14.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Field as поле ввода
        participant Up as загрузка файла
        participant Feed as FeedStore
    end
    participant API as api
    E->>Field: прикладывает файл
    Field->>Up: файл плитки
    Up->>API: POST /api/files
    E->>Field: «Отправить» во время загрузки
    Field->>Feed: текст и плитки
    Note over Feed: запись «ждёт файлы» в лотке, поле пустое
    alt файл загрузился
        API-->>Up: 201 сводка файла
        Up->>Feed: загрузка готова
        Feed->>API: POST /api/threads/:threadId/messages с files
        API-->>Feed: 202
        Feed-->>Field: сообщение в ленте или в лотке сервера
    else загрузка упала или 413
        API-->>Up: ошибка
        Up->>Feed: загрузка не удалась
        Feed-->>Field: текст и плитки обратно, строка MC-4
    end
```

Ждущее сообщение живёт только в памяти вкладки и на сервер не пишется, пока не загрузился последний файл. Плитка, которой сервер ответил 413, в поле не возвращается: она уходит, а под полем встаёт строка отказа с пределом из ответа. Отказ сервера на само сообщение возвращает текст, плитки, чип и режим плана тем же путём со строкой «Сообщение не отправилось».

#### Flow 2: вид «Файлы» и скачивание

**Starts when:** сотрудник выбирает «Файлы» в меню «+» ряда вкладок и нажимает на строку, for AC-10.1, AC-06.1, AC-06.2

```mermaid
---
title: "Flow 2 · Список файлов беседы и скачивание"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cfwf2{0%,6.43%{stroke:#1d4ed8;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cfwf2 16.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cfwf2 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_cfwf2 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cfwf2 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cfwf2 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cfwf2 16.8s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cfwf2 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cfwf2 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_cfwf2 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_cfwf2 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_cfwf2 16.8s linear 12.0s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_cfwf2 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:litr_cfwf2 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:litr_cfwf2 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Tab as вид «Файлы»
        participant Dl as скачивание файла
    end
    participant API as api
    E->>Tab: «Файлы» в меню «+»
    Tab->>API: GET /api/threads/:threadId/files
    alt список прочитан
        API-->>Tab: files, новые сверху
        E->>Tab: строка файла
        Tab->>Dl: id и имя файла
        Dl->>API: GET /api/files/:fileId/content
        alt байты
            API-->>Dl: байты, attachment
            Dl-->>Tab: файл сохранён браузером
            Tab-->>E: файл в загрузках
        else 404 или сбой сети
            API-->>Dl: ошибка
            Dl-->>Tab: сбой
            Tab-->>E: уведомление MC-5
        end
    else ошибка чтения
        API-->>Tab: ошибка
        Tab-->>E: MC-9 и «Повторить»
    end
```

Плитка на сообщении и карточка «Файл» скачивают тем же путём. Удалённый или закрытый от сотрудника файл отвечает 404 `FILE_NOT_FOUND`, и он видит то же уведомление.

### Contract Definitions

Маршруты, поля и коды ошибок, которые часть зовёт и читает, определены в [design-server.md](./design-server.md#contract-definitions). Здесь записано, что часть даёт другим областям веба и как ошибки маршрутов доходят до сотрудника.

**Клиент API: загрузка и скачивание** ([web-api-client.md](../../code-system/patterns/web-api-client.md))

- **Загрузка файла** — принимает файл, сигнал отмены и обработчик процента; шлёт `POST /api/files` телом `multipart/form-data` с частью `file`. Возвращает сводку файла, разобранную схемой из contracts. Ошибки — `ApiRequestError`; у 413 `FILE_TOO_LARGE` поле `limitMb` несёт предел; отмена не считается ошибкой и не пишется в лог.
- **Скачивание файла** — принимает путь и имя; читает байты и отдаёт браузеру файл с этим именем. Ошибки — `ApiRequestError`, как у `apiRequest`; 401 и 403 проходят через общие обработчики.

**Компонент файла беседы** — один компонент на три варианта [файла беседы](../../design-system/components/conversation-file.md): «В поле ввода» получает плитку `composerSeed` и действие «убрать», «В сообщении» и «Строка списка» — сводку файла и беседу ленты. Вид значка он берёт из расширения имени, размер — из общего форматера размера.

**`CompactCard`** — кроме «Открыть» принимает действие «Скачать» со сводкой файла; у карточки одно действие из двух.

**Карточка «Файл»** — `CompactCard` на копии элемента File у файла агента, который не картинка (design-timeline KD-5): значок вида, имя файла, строка «{размер} · {РАСШИРЕНИЕ}» (MC-7), действие «Скачать».

**Записи реестров**

- `PANEL_TABS.files` — вид беседы «Файлы»: значок, имя «Файлы», тело со списком; параметр вкладки — только беседа.

**Error handling**

- `FILE_TOO_LARGE` от загрузки — плитка уходит, строка отказа MC-4 с пределом `limitMb`.
- Любой другой сбой загрузки — плитка в состоянии ошибки, строка MC-4 «не загрузился», «Отправить» недоступна; подсказка плитки — причина словами MC-4.
- `FILE_NOT_FOUND`, `VALIDATION_FAILED` и любой другой отказ отправки — строка «Сообщение не отправилось» (chat MC-27 по `describeLibraryError`), текст, плитки, чип и режим плана в поле.
- Сбой создания беседы для первого сообщения с файлами — тот же путь: текст и плитки в поле нового чата.
- Отказ старта пробного прогона, в том числе `FILE_NOT_FOUND`, — строка ошибки под полем (create-and-test MC-3); текст, плитки и чип остаются в поле.
- `FILE_NOT_FOUND` и сбой сети при скачивании — уведомление MC-5.
- Ошибка чтения списка файлов — MC-9 и «Повторить» в теле вида.
- `VALIDATION_FAILED` от предела — ошибка формы по [форме настроек](../../design-system/components/settings-form.md); правило поля ловит его раньше (MC-11).

### State Transitions and Invariants

Плитка в поле ввода:

```mermaid
---
title: "Состояния плитки в поле ввода"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
stateDiagram-v2
    [*] --> uploading: файл в пределе
    uploading --> uploaded: 201
    uploading --> failed: сбой загрузки
    uploading --> [*]: 413, крестик
    uploaded --> [*]: крестик или принятая отправка
    failed --> [*]: крестик
    uploading: процент, полоса загрузки
    uploaded: размер
    failed: ошибка, отправка недоступна
```

Отправка сообщения забирает плитки в любом из состояний `uploading` и `uploaded`, а старт пробного прогона идёт, только когда все плитки `uploaded`. Ждущее сообщение возвращает их в поле в том состоянии, в котором их застал сбой.

**Invariants**

1. Сообщение уходит на сервер, только когда каждый его файл загружен; файл, который был виден в поле, не пропадает молча — он уходит с сообщением, возвращается в поле или назван в строке отказа.
2. Сообщения одного поля ввода уходят на сервер в порядке отправки: каждое — после того, как сервер принял или отклонил предыдущее; сообщение, которое не ушло, возвращается в поле и порядок остальных не держит.
3. Пока в поле есть плитка с ошибкой, «Отправить» недоступна; «Создать и проверить» недоступна и пока плитка грузится.
4. Файлы принимают только поля ввода `SeededComposer`, с любым чипом и без него, и `TrainerComposer`.
5. Ждущее сообщение живёт только в памяти вкладки и после перезагрузки не появляется ни в лотке, ни в ленте.

## Security Considerations

- **Authentication & Authorization**: новых входов у веба нет. Загрузка и скачивание идут с cookie сеанса и проходят через общие обработчики 401 и 403; права на файл и беседу проверяет сервер. Отметка и предел стоят за `AdminGate` панели.
- **Input Validation**: размер файла веб сверяет с пределом только для подсказки; решает сервер. Число предела проверяет правило поля, остальное — сервер. Имя файла показывается как текст, а не как разметка.
- **Sensitive Data Handling**: лог веба пишет метод, путь, статус, код и причину отказа через `describeApiError`, а для файла — его id, имя, вид и размер. Содержимое файлов и текст сообщений в лог и Sentry не идут (NFR-01). Скачанный файл браузер сохраняет, а не открывает: превью — только тег `<img>`.

## Risks and Mitigation

- **`thread.append` с пустым текстом и своя кнопка отправки не проверены** — assistant-ui 0.15.40 может не передать адаптеру очереди сообщение без текста или не очистить поле. Вероятность средняя. Проверка в браузере: сообщение только с файлом, Enter и кнопка, поле пустеет, сообщение встаёт в ленту. Если `append` не годится, форма зовёт ту же функцию отправки, что адаптер очереди ([agent-platform design-web.md](../agent-platform/design-web.md), KD-1), через контекст рантайма.
- **Сообщение без файлов ждёт за сообщением, у которого файл ещё грузится** — при медленной загрузке ответ на короткий вопрос задерживается. Это цена порядка сообщений (KD-3); запись лотка показывает, что сообщение ждёт.
- **Предел устарел до перезагрузки страницы** — подсказки показывают старое число, пока администратор не поменял предел и сотрудник не перезагрузил страницу. Строка отказа после 413 называет актуальный предел, поэтому файл не теряется молча.
- **Превью картинки читает байты по полному адресу файла** — большая картинка грузится целиком ради превью. Для PoC это принято: размер ограничен пределом файла.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-01 | Первая версия |
| 1.1 | 2026-12-02 | По коду после раунда исправлений: чип и режим плана берутся при нажатии, цепочка отправок по принятию запроса, сбой создания новой беседы с файлами, общие состояния вида «Файлы», предел 1–25 МБ, файлы правленого задания сабагента, общие блоки в Building-block Inventory |
| 1.2 | 2026-12-04 | Файлы в поле ввода пробного прогона (`TestRunComposer`) |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-06 | Файлы в поле с чипом «Создать и проверить агента» (KD-2, DC-15, инварианты 3 и 4) |
| 1.5 | 2026-12-12 | Фича chat-library: assistant-ui 0.15.40, отправка через адаптер очереди |
| 1.6 | 2026-12-12 | Фича chat-aui-model: файл агента — часть `file` сообщения хода за любым вызовом с `file`, картинку рисует копия Image, файл другого вида — карточка «Файл» без записи реестра (design-timeline KD-5; Overview, KD-1, KD-5, C3, Contract Definitions) |
| 1.7 | 2026-12-13 | По chat-aui-model 1.2: файлы сабагента — в ленте его страницы (KD-5, FR-09, C3) |
| 1.8 | 2026-12-23 | По коду: сборка ленты — `settledFeed` и `liveTail`; часть `file` за вызовом только у `save_file` (KD-5, C3) |
| 1.9 | 2026-12-24 | Несохранённая первая отправка убирает строку без запроса на удаление; на сервере беседа удаляется после потерянного ответа или 5xx |
| 1.10 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели (Snapshot, KD-2, KD-5, Acceptance Criteria, Contract Definitions) |
| 1.11 | 2026-12-26 | По коду: байты файла — по адресу `/api/files/:fileId/content` без беседы (KD-5, C3, Flow 2, Contract Definitions) |
| 1.12 | 2026-12-30 | По коду: вид «Файлы» объявлен в `TabSchema`, перечитывание — `useReloadOnThreadChange` |
