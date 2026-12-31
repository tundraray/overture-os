# Просмотр файла беседы во вкладке панели — дизайн части `web`

**Status:** Утверждён · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Правая панель показывает вкладку файла: нажатие на плитку текстового файла на сообщении, на карточку файла агента или на строку вида «Файлы» открывает файл рядом с лентой. Картинку в ленте нажатие увеличивает на всё окно (UXRD KD-8), а её вкладку открывает строка вида «Файлы». Вкладка читает список файлов беседы ради строки о файле, затем показывает картинку по адресу скачивания или первые 200 КБ текста, Markdown — тем же оформлением, что ответы агента. PDF в панели не показывается: политика безопасности страницы запрещает браузеру встраивать документ, поэтому PDF открывается в новой вкладке браузера из байтов, которые прочитала страница. Сервер и политика безопасности не меняются.

- **Не меняется**: сервер и маршрут выдачи файла; политика безопасности страницы; скачивание файла другого вида.
- **Главный риск**: заголовок новой вкладки браузера с PDF — случайная часть blob-адреса, а не имя файла (KD-2).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: PDF всегда открывается в новой вкладке браузера; в панели вкладки PDF нет

Политика безопасности страницы (CSP — заголовок, которым сервер Next говорит браузеру, что странице можно загружать) содержит `frame-src https://*.scf.auiusercontent.com`: в рамку пускается только оболочка рамки MCP App, а `blob:` в списке нет. `object-src` и `default-src` в политике нет. Этого достаточно, чтобы браузер не встроил PDF из blob-адреса. Проверка запуском шла на странице с `frame-src 'none'`, который не пускает в рамку ничего, в том числе `blob:`. Эта страница читала PDF через `fetch`, делала из байтов blob-адрес и вставляла его в `<object>`, `<embed>` и для сравнения в `<iframe>`. В Chrome 158 и Edge 158 все три вставки отклонены событием `securitypolicyviolation` с директивой `frame-src`: браузер на движке Chromium грузит встроенный PDF как вложенный документ и проверяет его по `frame-src`. На месте `<embed>` остался значок сломанного документа, `<object>` показал запасное содержимое. Тот же blob-адрес, открытый в новой вкладке браузера, показал PDF во встроенном просмотрщике в обоих браузерах. Firefox и Safari не проверялись: на машине проверки их нет.

Поэтому PDF открывается так, как требует PRD (AC-03.1), в каждом браузере: нажатие на PDF откуда угодно открывает его в новой вкладке браузера, и вкладка панели не появляется (UXRD FP-06). Определять браузер не нужно, и `navigator.pdfViewerEnabled` здесь не помогает: в Chrome он равен `true`, а встроить PDF политика всё равно не даёт.

Отвергнуты:

- добавить `blob:` в `frame-src`. Это запрещает NFR-01, а тот же `frame-src` держит рамку визуализации ([theming/design-inline-vis.md](../theming/design-inline-vis.md), KD-3);
- рисовать страницы библиотекой в `<canvas>`. Это новая зависимость и своя навигация по страницам, а такую навигацию PRD относит к Won't Have; ограничение PRD требует встроенный просмотрщик браузера;
- открыть в новой вкладке адрес скачивания. Сервер отдаёт файл с `Content-Disposition: attachment`, и браузер его скачает, а сервер не меняется.

#### KD-2: Пустая вкладка браузера открывается в момент нажатия, PDF приходит в неё после чтения байтов

Браузер открывает новую вкладку только сразу после нажатия: блокировщик всплывающих окон отклоняет `window.open`, вызванный позже. Проверка запуском с включённым блокировщиком в Chrome 158 это подтвердила: `window.open` с blob-адресом после ответа, пришедшего через 6 с, вернул `null`, и вкладка не открылась. Вариант, где пустая вкладка открывается в обработчике нажатия, а после чтения байтов страница рвёт её ссылку на открывшее окно и переводит её на blob-адрес, показал PDF. Отзыв blob-адреса сразу после перехода PDF не убирает, поэтому адрес отзывается сразу и не держит байты в памяти страницы.

Если байты не пришли, страница закрывает пустую вкладку и показывает уведомление с текстом ошибки вкладки файла (`uxrd.md` MC-6, AC-03.2). Читать байты до нажатия отвергнуто: страница скачивала бы каждый PDF, мимо которого прокрутил сотрудник.

#### KD-3: Начало текста читается потоком ответа с отменой после 204 800 байт, а не запросом диапазона

Маршрут выдачи файла не обрабатывает заголовок `Range` и всегда отвечает 200 целым телом ([conversation-files/design-server.md](../conversation-files/design-server.md#contract-definitions)). Сервер не меняется, поэтому запрос диапазона вернул бы весь файл. Сверх того сервер Next может сжать пересылаемый ответ, и диапазон байтов потерял бы смысл. Чтение потока не зависит ни от того, ни от другого. Страница берёт куски тела, пока не наберёт 204 800 байт, и отменяет остальное. Проверка в Chrome 158 и Edge 158 показала, что отмена останавливает передачу: из тела в 1,2 МБ сервер успел отправить около 208 КБ. `TextDecoder` в потоковом режиме не выдаёт обрезанный последний символ: при границе внутри двухбайтовой буквы текст кончился целой буквой без знака замены (AC-04.2).

Чтение живёт новой функцией байтов файла рядом с `uploadFile` и `downloadFile` в `lib/api` ([web-api-client.md](../../code-system/patterns/web-api-client.md)). Функция читает тело целиком или до предела и разбирает ошибку так же, как они. `downloadFile` переходит на неё, поэтому `fetch` байтов файла остаётся в одном месте. Брать для этого `downloadFile` целиком отвергнуто: она отдаёт файл браузеру на сохранение и байтов не возвращает.

#### KD-4: Вкладка файла — новый вид `file` реестра вкладок; одна вкладка на id файла

Вкладка стоит в `PANEL_TABS` рядом с документом и отчётом и хранится в сохранённом наборе вкладок беседы тем же механизмом ([feed-widget.md](../../code-system/patterns/feed-widget.md)). Её параметры — id файла, беседа, из которой файл выдаётся, и имя для таблетки; содержимого в них нет. Ключ вкладки — только id файла. Один файл виден из ленты беседы, из вкладки сабагента и из вида «Файлы» с разными беседами выдачи, а вкладка у него одна (AC-01.5). Id файла уникален, поэтому ключ без беседы не сливает разные файлы.

Тело читает список файлов беседы `GET /api/threads/:threadId/files` той функцией клиента, которой его читает вид «Файлы». Из списка тело берёт вид, размер, кто добавил и когда, а для строки о файле и примечания об обрезке этого и достаточно. Файл, которого в списке нет, — сбой (KD-6). Затем тело показывает содержимое по виду: картинку тегом `<img>` с адресом скачивания, как картинка в ленте, а текст — чтением из KD-3. Вкладка документа блокнота отвергнута ограничением PRD: у неё версии и правка, а файл не меняется. Положить сводку файла в параметры отвергнуто: строке о файле всё равно нужны автор и время из списка.

#### KD-5: Плитка, строка и карточка открывают файл одним действием по его виду

Одно действие открытия файла берёт беседу выдачи и сводку файла и решает по виду из сводки. Картинка и текст открывают вкладку файла тем же открытием вкладки из ленты, что и «Открыть» карточки, а оно знает, куда вести. В беседе, в том числе в унаследованной части ветки, вкладка открывается в панели беседы на экране (AC-01.6). Из вкладки сабагента вкладка файла встаёт в ту же панель. PDF идёт по KD-1 и KD-2, файл другого вида скачивается (AC-01.4).

Файл агента — нативная часть `file` сообщения хода ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-5): картинку рисует копия элемента Image, файл другого вида — `CompactCard` вида «Файл» на копии элемента File. Записи реестра `FEED_WIDGETS` у файла нет, и карточка зовёт это действие сама: реестр открывает только вкладку, а у файла два исхода без вкладки — PDF и скачивание. `CompactCard` принимает «Открыть» вместе с иконочной «Скачать» (UXRD KD-3, FP-02); у файла другого вида — одна «Скачать». Картинку в ленте — на сообщении и под вызовом — нажатие увеличивает (UXRD KD-8), а это действие она не зовёт.

#### KD-6: Любой сбой вкладки — текст MC-6 и «Закрыть вкладку», без «Повторить»

Так требуют PRD (AC-06.2) и UXRD (KD-7). Сбоем считаются ошибка списка, отсутствие файла в списке, ошибка чтения байтов и ошибка загрузки картинки. Общее состояние вкладки предмета не подходит целиком: у его ошибки есть «Повторить», а у его состояния «Больше нет» другой текст. Поэтому вкладка файла берёт общую загрузку вкладки, а блок сбоя по центру тела делит с состоянием «Больше нет»: тот же блок, свой текст и «Закрыть вкладку».

#### KD-7: Markdown — тот же `MarkdownText`, что у документа блокнота; остальной текст — простой текстовый узел

Файл с именем на `.md` показывается обёрткой документа блокнота: `MarkdownText` с картинками только запасной ссылкой и с теми же языками блоков кода. Поэтому ссылки открываются как в ответе, а картинки по внешним адресам не грузятся (AC-04.3). Вставки HTML видны текстом без своей работы (AC-04.5): `react-markdown` 10.1.0 превращает узел сырого HTML в текст, `@assistant-ui/react-markdown` 0.14.27 не добавляет `rehype-raw`, а `MarkdownText` передаёт только плагины таблиц GFM и формул KaTeX ([chat-shell design-web-shell.md](../chat-shell/design-web-shell.md), «Недоверенный markdown»). Остальной текст, включая HTML и SVG, стоит одним текстовым узлом в блоке с сохранёнными переносами, поэтому React экранирует его целиком (AC-04.4).

## Terms

- **Вкладка файла** — вкладка правой панели, которая показывает один файл беседы (PRD, Terms).
- **Открываемый файл** — картинка или текст: действие открытия файла открывает его вкладку. PDF открывается в новой вкладке браузера (KD-1), файл другого вида скачивается.
- **Беседа выдачи** — беседа, через которую страница читает список и байты файла: беседа ленты, где стоит плитка или карточка, или беседа вида «Файлы».
- **blob-адрес** — адрес вида `blob:`, который страница выдаёт байтам у себя в памяти; по нему байты открываются как документ.
- **CSP** — политика безопасности страницы: заголовок `Content-Security-Policy`, который задаёт сервер Next в `next.config.ts`.

## Part

- **Prerequisite ADRs**: нет.

**Out of scope**

- Сервер: маршруты списка и выдачи файла, их заголовки и права не меняются.
- Политика безопасности страницы в `next.config.ts` не меняется.
- Плитки поля ввода до отправки, вид плиток, карточки и строки списка.
- Рамка визуализации и её собственная политика.

**Constraints**

- Сервер не меняется. Вкладка читает файл из той же выдачи, что и скачивание, поэтому открыть файл может только тот, кто может его скачать.
- `frame-src` не ослабляется (NFR-01). Поэтому PDF идёт мимо панели (KD-1), а HTML и SVG показываются исходным текстом (KD-7).
- Markdown показывается обёрткой ответов агента, а набор вкладок хранит существующий стор панели; своего отображения и своего хранения у части нет (KD-4, KD-7).
- Запись журнала об открытии несёт id файла, беседу выдачи, вид и размер, но не содержимое (NFR-02).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `PANEL_TABS`, схема вкладок и `tabKey` стора панели | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Вид `file`: параметры, ключ по id файла, значок вида файла на таблетке (KD-4) |
| тело вкладки файла | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали `DocumentTab` и `FilesTab`: первая читает документ блокнота с версиями, вторая показывает список; тело читает `useResource` (KD-4) |
| чтение байтов файла в `lib/api` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Третья функция байтов: тело целиком или до предела; `downloadFile` читает через неё (KD-3) |
| действие открытия файла | — | new | Пробовали `FileDownloadLink` и открытие вкладки реестра `FEED_WIDGETS`: первая только скачивает, второе строит только вкладку; действие по виду зовёт `useOpenTab`, открытие PDF или `useFileDownload` (KD-5) |
| `CompactCard` вида «Файл» | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | «Открыть» вместе с иконочной «Скачать» у файла агента, который не картинка (KD-5; design-timeline KD-5) |
| `useOpenTab` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | reused | Вкладка в панели беседы на экране |
| `TabLoading`, блок «Больше нет» `TabState` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Блок сбоя с текстом и «Закрыть вкладку» общий для `TabState` и вкладки файла (KD-6) |
| `useFileDownload` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | reused | «Скачать» во вкладке и на карточке |

## Acceptance Criteria

### FR-01: Открыть файл во вкладке

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6 — для картинки и текста.
- PDF с плитки, строки и карточки открывается в новой вкладке браузера, вкладка панели не появляется, и фокус остаётся на нажатом элементе (DC-1, KD-1).
- Тот же файл, открытый из вкладки сабагента и из вида «Файлы» беседы, выбирает одну и ту же вкладку (DC-2, KD-4).

### FR-02: Картинка

- From the PRD: AC-02.1.

### FR-03: PDF

- From the PRD: AC-03.1 — в каждом браузере (KD-1).
- Если байты PDF не пришли, новая вкладка браузера закрывается, и страница показывает уведомление с текстом MC-6 (DC-3, KD-2, AC-03.2).

### FR-04: Текст

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5.
- Текст больше 200 КБ показывается без загрузки остатка файла: страница отменяет чтение после 204 800 байт (DC-4, KD-3).

### FR-05: Скачать из вкладки

- From the PRD: AC-05.1 — для вкладок картинки и текста; у PDF вкладки панели нет (KD-1).

### FR-06: Вкладка остаётся с беседой

- From the PRD: AC-06.1.
- From the PRD: AC-06.2 — сбой показывает текст MC-6 и «Закрыть вкладку», без «Повторить» (KD-6).

## Design

### Architecture (C1–C4)

Часть меняет только компоненты внутри `apps/web`. Контейнеры и связи между ними те же: браузер зовёт `apps/api` через пересылку сервера Next, набор вкладок лежит в `localStorage`. Поэтому C1 и C2 не рисуются.

#### C3 · Components: web

**web — открыть файл.** Нажатие решает по виду файла: картинка и текст открывают вкладку, PDF уходит в новую вкладку браузера, файл другого вида скачивается.

```mermaid
---
title: "C3 · Components — web, открыть файл"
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
    @keyframes lit_fpw1{0%,30%{stroke:#991b1b;stroke-width:6px}33.33%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник нажимает на файл"])
    subgraph web["web"]
        src["1 · плитка, строка<br/>или карточка файла"]
        open["2 · действие открытия<br/>по виду файла"]
        panel["3 · стор панели<br/>вкладка file"]
        read["чтение байтов<br/>lib/api"]
        dl["скачивание"]
    end
    ls[("localStorage<br/>набор вкладок")]
    api(["api"])
    win(["новая вкладка<br/>браузера"])
    entry --> src
    src e1@-->|"нажатие"| open
    open e2@-->|"картинка, текст"| panel
    panel e3@-->|"набор вкладок"| ls
    open -.->|"PDF"| read
    open -.->|"другой вид"| dl
    read -.->|"байты файла"| api
    read -.->|"blob-адрес"| win
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_fpw1 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_fpw1 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_fpw1 3.6s linear 2.4s infinite
    class entry entry
    class src,panel,read changed
    class open new
    class dl,ls,api,win unchanged
    class e1 w1
    class e2 w2
    class e3 w3
```

- **Действие открытия файла** получает беседу выдачи и сводку файла. Картинку и текст оно отдаёт `useOpenTab`, а тот кладёт вкладку в панель беседы на экране (KD-5).
- **Стор панели** не меняет поведения: две вкладки с одним ключом не открываются, а набор вкладок пишется в `localStorage` беседы после каждого изменения. Новое в нём — вид вкладки `file` в схеме и его ключ по id файла (KD-4).
- **Чтение байтов** в `lib/api` читает PDF целиком; пустая вкладка браузера к этому моменту уже открыта (KD-2).

**web — вкладка файла показывает файл.** Тело читает список файлов беседы, затем байты текста или адрес картинки.

```mermaid
---
title: "C3 · Components — web, вкладка файла"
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
    @keyframes litr_fpw2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ вкладка файла выбрана"])
    subgraph web["web"]
        tabs["1 · PANEL_TABS<br/>вид file"]
        body["2 · тело вкладки файла"]
        client["3 · клиент API<br/>список и чтение байтов"]
        md["4 · MarkdownText<br/>или текст"]
    end
    api(["api"])
    entry --> tabs
    tabs e1@-->|"параметры вкладки"| body
    body e2@-->|"список, затем байты"| client
    client e3@-->|"два GET"| api
    api e4@-->|"files, поток байтов"| client
    client e5@-->|"сводка и текст"| body
    body e6@-->|"показать"| md
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_fpw2 7.2s linear 6s infinite
    class entry entry
    class tabs,client changed
    class body new
    class md,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

- **Клиент API** здесь — две функции: чтение списка файлов в `threadsApiClient`, как у вида «Файлы», и новое чтение байтов в `lib/api`, которое для текста берёт первые 204 800 байт и отменяет остальное (KD-3).

- **Тело вкладки файла** — одно чтение `useResource` по беседе выдачи и id файла. Чтение берёт список, находит в нём файл и для текста читает начало байтов. Картинке байты не нужны: тело ставит `<img>` с адресом скачивания, и до события загрузки картинки вкладка показывает загрузку. Над содержимым стоят имя, строка о файле, как у строки вида «Файлы», и «Скачать» через `useFileDownload` ([файл беседы](../../../apps/storybook/src/conversation/conversation-file.stories.tsx), «Вкладка файла»).
- **Обрезка.** Текст считается обрезанным, если размер файла из списка больше 204 800 байт. Тогда примечание MC-4 стоит над текстом и после него (UXRD KD-5).
- **Текст** имени на `.md` без учёта регистра идёт в обёртку Markdown документа блокнота, остальной — в блок моноширинного текста с переносом по ширине (KD-7, UXRD KD-4).
- **Журнал.** Тело пишет одну запись об открытии и одну о сбое: id файла, беседа выдачи, вид, размер, для сбоя — `describeApiError` (NFR-02).

### Runtime Flows

#### Flow 1: текстовый файл во вкладке

**Starts when:** сотрудник нажимает на плитку, строку или карточку текстового файла, for AC-01.1, AC-01.2, AC-01.3, AC-04.1, AC-04.2, AC-06.1, AC-06.2

```mermaid
---
title: "Flow 1 · Текстовый файл во вкладке панели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_fpwf1{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_fpwf1 12s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_fpwf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_fpwf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_fpwf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_fpwf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_fpwf1 12s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_fpwf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_fpwf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_fpwf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_fpwf1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Src as плитка, строка или карточка
        participant Panel as стор панели
        participant Tab as вкладка файла
    end
    participant API as api
    E->>Src: нажатие на текстовый файл
    Src->>Panel: открыть вкладку file
    Note over Panel: набор вкладок записан в localStorage беседы
    Panel->>Tab: вкладка выбрана
    Tab->>API: GET /api/threads/:threadId/files
    alt файл в списке
        API-->>Tab: files
        Tab->>API: GET /api/files/:fileId/content
        API-->>Tab: поток байтов, после 204 800 байт отменён
        Tab->>E: текст и примечание MC-4, если обрезан
    else ошибка, файла нет в списке или байты не пришли
        API-->>Tab: ошибка или список без файла
        Tab->>E: MC-6 и «Закрыть вкладку»
    end
```

После перезагрузки или возврата в беседу стор панели читает набор вкладок из `localStorage`, и выбранная вкладка файла проходит тот же путь с шага «вкладка выбрана» (AC-06.1). Картинка идёт так же, но вместо чтения байтов тело ставит `<img>` с адресом файла, а ошибка загрузки картинки ведёт в ту же ветку сбоя.

#### Flow 2: PDF в новой вкладке браузера

**Starts when:** сотрудник нажимает на плитку, строку или «Открыть» карточки PDF, for AC-03.1, AC-03.2

```mermaid
---
title: "Flow 2 · PDF в новой вкладке браузера"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_fpwf2{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_fpwf2 10.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_fpwf2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_fpwf2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_fpwf2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_fpwf2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_fpwf2 10.8s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_fpwf2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_fpwf2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_fpwf2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Src as плитка, строка или карточка
    end
    participant Win as новая вкладка браузера
    participant API as api
    E->>Src: нажатие на PDF
    Src->>Win: открыть пустую вкладку
    Src->>API: GET /api/files/:fileId/content
    alt байты пришли
        API-->>Src: байты PDF
        Src->>Win: blob-адрес, ссылка на страницу снята
        Win->>E: PDF во встроенном просмотрщике
    else 404 или сбой сети
        API-->>Src: ошибка
        Src->>Win: закрыть
        Src->>E: уведомление MC-6
    end
```

Панель и беседа не меняются, фокус остаётся на нажатом элементе (UXRD FP-06). Blob-адрес отзывается сразу после перехода вкладки.

### Contract Definitions

Маршруты, которые часть зовёт, определены в [conversation-files/design-server.md](../conversation-files/design-server.md#contract-definitions) и не меняются. Здесь записано, что часть даёт другим областям веба.

**Клиент API: чтение байтов файла** ([web-api-client.md](../../code-system/patterns/web-api-client.md))

- **Чтение байтов файла** — принимает путь файла и необязательный предел в байтах. Без предела читает тело целиком, с пределом читает тело, пока не наберёт предел, и отменяет остальное. Возвращает прочитанные байты. Ошибки — `ApiRequestError`, как у `downloadFile`; 401 и 403 проходят через общие обработчики.
- **Скачивание файла** — путь и имя; файл уходит браузеру на сохранение. Байты оно читает через чтение байтов файла.

**Вид вкладки `file`** (`PANEL_TABS` и схема сохранённого набора вкладок)

- `fileId` — id файла беседы; ключ вкладки — `file:` и этот id.
- `threadId` — беседа выдачи, через которую тело читает список и байты.
- `name` — имя файла для таблетки; таблетка ничего не читает и остаётся с именем при сбое.

Сохранённый набор вкладок без вида `file` читается, как прежде.

**Действие открытия файла** — принимает беседу выдачи, сводку файла и нажатый элемент. Картинка и текст открывают или выбирают вкладку `file`; PDF открывается в новой вкладке браузера (KD-2); файл другого вида скачивается. Плитка файла на сообщении, строка вида «Файлы» и карточка файла агента зовут только его; картинку в ленте нажатие увеличивает (UXRD KD-8).

**`CompactCard`** — действие «Скачать» с файлом и беседой выдачи принимается вместе с «Открыть»: тогда «Скачать» — иконочная кнопка перед «Открыть» ([compact-card.stories.tsx](../../../apps/storybook/src/cards/compact-card.stories.tsx), «Файл»). Одна «Скачать» без «Открыть» — обычная кнопка карточки.

**Error handling**

- `THREAD_NOT_FOUND`, `FILE_NOT_FOUND`, файл, которого нет в списке, сбой сети и ошибка загрузки картинки во вкладке — текст MC-6 и «Закрыть вкладку»; таблетка остаётся с именем файла (KD-6).
- Те же ошибки при открытии PDF — новая вкладка браузера закрывается, уведомление с текстом MC-6 (KD-2).
- Сбой «Скачать» во вкладке и на карточке — уведомление conversation-files MC-5.

## Security Considerations

- **Authentication & Authorization**: новых входов нет. Вкладка и открытие PDF читают те же маршруты, что и скачивание, с cookie сеанса; список файлов удалённой или чужой беседы и байты удалённого или закрытого файла отвечают 404, и вкладка показывает сбой.
- **Input Validation**: содержимое файла — недоверенный ввод. Текст и HTML стоят текстовым узлом, который React экранирует. Markdown проходит `MarkdownText` без сырого HTML и с политикой ссылок и картинок ответа (KD-7). PDF открывается в отдельной вкладке браузера, у которой снята ссылка на страницу беседы (KD-2). `frame-src` не меняется.
- **Sensitive Data Handling**: журнал пишет id файла, беседу, вид и размер, но не содержимое файла (NFR-02).

## Risks and Mitigation

- **Заголовок новой вкладки браузера — случайная часть blob-адреса, а не имя файла** — сотрудник видит в ряду вкладок браузера строку вместо имени, и сохранение из просмотрщика предлагает такое же имя. Скачать PDF с правильным именем можно значком скачивания строки вида «Файлы» или иконочной «Скачать» карточки (UXRD FP-02, FP-03).
- **Firefox и Safari не проверены** — если какой-то из них встраивает PDF при этой политике, он всё равно идёт по общему пути новой вкладки. Сломаться может только открытие новой вкладки; проверка в браузере при сборке это покажет.
- **Чтение списка ради одной строки** — вкладка делает два запроса вместо одного. Список уже читает вид «Файлы», он короткий, и второй запрос заметен только на медленной сети.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Initial version |
| 1.1 | 2026-12-05 | По PRD 1.1: открытие PDF в новой вкладке — AC-03.1, сбой открытия — AC-03.2; утверждён |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-12 | Фича chat-library: `@assistant-ui/react-markdown` 0.14.27, плагин формул в `MarkdownText` |
| 1.4 | 2026-12-12 | Фича chat-aui-model: файл агента — часть `file` сообщения хода, картинку рисует копия Image, нажатие на картинку в ленте увеличивает её (design-timeline KD-5; Overview, KD-4, KD-5, Contract Definitions) |
| 1.5 | 2026-12-13 | По chat-aui-model 1.2: файл сабагента открывается со страницы агента (KD-4, KD-5, Building-block Inventory, FR-01) |
| 1.6 | 2026-12-22 | `frame-src` политики страницы пускает только оболочку рамки MCP App, `blob:` в нём нет (KD-1) |
| 1.7 | 2026-12-26 | По коду: файл из вкладки сабагента открывается вкладкой в той же панели (KD-4, KD-5, Building-block Inventory, DC, Contract Definitions) |
| 1.8 | 2026-12-26 | По коду: байты файла — по адресу `/api/files/:fileId/content` (Flow, Security Considerations) |
