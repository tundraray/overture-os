# Агент ждёт вас: Web Push и точка на вкладке — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть учит браузер сотрудника получать уведомления Overture OS при закрытых вкладках и показывает на самой вкладке, что агент ждёт ответа. Когда уведомления разрешены, каждая открытая страница оболочки регистрирует service worker — скрипт сайта, который браузер запускает сам, даже без вкладок, — подписывает браузер на push и записывает подписку на сервер вместе с языком интерфейса. Service worker показывает пришедшее уведомление, а клик по нему выводит вкладку Overture OS на передний план с беседой или открывает новое окно. Число ждущих решений оболочка читает один раз и показывает в заголовке вкладки и точкой на её значке. Манифест и значки делают Overture OS устанавливаемым приложением: без него на iPhone и iPad push не приходит.

- **Остаётся за live-feed**: уровни уведомлений, их радиогруппа, подменю беседы и уведомление во вкладке; тексты push собирает сервер.
- **Главный риск**: точку внимания показывает вторая ссылка на значок в `<head>`; переключаются ли на неё браузеры, проверяет первая фаза ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Service worker — простой скрипт `apps/web/public/sw.js`, который образ кладёт рядом с сервером Next; он только показывает уведомление и передаёт клик вкладке

Push принимает только service worker, и его скрипт должен лежать в корне сайта, чтобы управлять всеми адресами Overture OS (scope `/`). Файл из `public/` сервер Next отдаёт по адресу `/sw.js`. Сборка `output: 'standalone'` папку `public` в образ не кладёт, поэтому `apps/web/Dockerfile` копирует `apps/web/public` рядом с `.next/static`. Обработчика `fetch` у скрипта нет: запросы страниц, API и потока событий идут мимо него.

Скрипт ничего не импортирует из приложения. Заголовок и текст приходят готовыми с сервера ([design-server.md](./design-server.md), KD-6), а два адреса — беседы и секции «Мой доступ» — скрипт строит сам, по тем же правилам, что `threadPath` и `ACCOUNT_PATH` в `lib/shell-route.ts`. Адрес страницы `notice` — уведомления не о беседе — приходит готовым в поле `path` ([design-server.md](./design-server.md), KD-8). Лога в скрипте нет: обёртка логгера в отдельный скрипт не попадает, а `console` правила репозитория запрещают. Подключение, тест и их ошибки пишет в лог вкладка, а service worker делает два шага без ветвлений, которые видны в инструментах браузера. Порядок такого скрипта записан паттерном [service-worker.md](../../code-system/patterns/service-worker.md).

Сборка скрипта через `new URL(..., import.meta.url)` отвергнута: Turbopack кладёт файл под `/_next/static/`, а scope `/` оттуда требует заголовка `Service-Worker-Allowed`, и вся цепочка не проверена. Маршрут `app/sw.js/route.ts`, отдающий скрипт строкой, обходит копирование в Dockerfile, но держит код в строке без lint.

#### KD-2: Состояние подключения устройства держит существующий стор `notifications`; подключает устройство один компонент оболочки, как только разрешение есть

Строка AP-01 продолжает строку о разрешении браузера, которую уже держит стор `notifications` и обновляет при возврате на вкладку. Второй стор об одном разрешении расходился бы с первым. Компонент подключения смонтирован в оболочке рядом с уведомлениями во вкладке. Он подключает устройство, когда разрешение `granted` и браузер умеет push: при каждом открытии оболочки, при переходе разрешения в `granted` и при смене языка интерфейса.

Поэтому три входа «Включить уведомления» — предложение в сайдбаре, секция, подменю беседы — остаются как есть: они спрашивают разрешение, а подключение следует за ним (UXRD KD-1, AC-03.2). Подключение регистрирует `/sw.js`, берёт ключ сервера, сравнивает его с ключом подписки браузера и при расхождении подписывает браузер заново, затем записывает подписку с языком из `useLocale`. «Подключить снова» зовёт то же действие. При возврате на вкладку стор вместе с разрешением проверяет, есть ли у браузера подписка; так другие вкладки узнают об отключении, а при подписке у браузера подключаются снова ([State Transitions](#state-transitions-and-invariants)).

Подключать внутри `ask()` отвергнуто: так подключение пропустило бы AC-03.2 и разрешение из настроек сайта, а языка интерфейса у стора нет. Отдельный стор push отвергнут: он держал бы второе мнение о том же разрешении.

#### KD-3: Клик по push ведёт тем же путём, что клик по уведомлению во вкладке: service worker выводит окно Overture OS вперёд и передаёт ему беседу сообщением

Вкладка на переднем плане должна вести себя как при клике по уведомлению во вкладке и сначала спросить об уходе, если на ней несохранённые изменения (AC-05.1, UXRD Flow 2). Этот путь уже есть в хуке `useAttentionNotifications`: вопрос об уходе через `leaveThenGo`, переход на беседу, фокус в поле сообщения. Хук слушает сообщения service worker и зовёт тот же путь. Окно со страницей входа клик не принимает: на ней нет оболочки и слушателя сообщений. Если другого окна Overture OS нет, service worker открывает новое на адресе беседы. Истёкший вход уводит его на страницу входа и обратно существующим параметром `next` (AC-05.2). Клик по `notice` идёт тем же путём, но на `path` из уведомления ([Notice contract](./design-server.md#notice-contract)).

`WindowClient.navigate` отвергнут: он перезагружает страницу мимо вопроса об уходе, и несохранённая правка пропадает.

#### KD-4: Число ждущих решений читает один стор оболочки `awaitingCount`; заголовок и значок вкладки берут число из него

Заголовок и точка на значке должны показывать одно число, поэтому его держит один стор `awaitingCount` по [shell-store.md](../../code-system/patterns/shell-store.md): он создаётся при первом обращении в сервисах оболочки, а читать число начинает только по вызову `follow()`. Его зовёт один компонент — точка внимания `AttentionIcon`, — поэтому чтения не удваиваются и не идут при рендере на сервере. Стор перечитывает число по событиям потока с тем же интервалом и при ошибке чтения оставляет прежнее значение. Бейдж и заголовок показывают число больше 99 как `99+` одним правилом.

#### KD-5: Префикс числа ставит сам `useDocumentTitle` — единственный механизм заголовка держит и название страницы, и число

Шесть мест задают заголовок через `useDocumentTitle`, и его наблюдатель возвращает заголовок, как только тот отличается от заданного. Префикс, записанный другим кодом, наблюдатели стёрли бы. Поэтому хук пишет и сравнивает заголовок вместе с префиксом (`uxrd.md` MC-8). Число хук берёт из контекста оболочки, если он есть, как `shell-link.tsx` берёт `leaveGuard`. Вне оболочки — на странице входа и «Не найдено» — префикса нет: сеанса и числа там нет.

Пока название страницы ещё не известно, хук меняет только префикс текущего заголовка, поэтому число меняется и в эти мгновения (AC-07.2). Отдельный компонент, который пишет `document.title`, отвергнут: наблюдатели переписали бы его обратно. Тег `<title>` в разметке React 19 даёт ту же борьбу.

#### KD-6: Значки и манифест — статические файлы по соглашениям Next; точку внимания показывает вторая ссылка на значок, которую оболочка рендерит, пока число больше нуля

Значок вкладки — `app/icon.svg` по [app-icon.stories.tsx](../../../apps/storybook/src/shell/app-icon.stories.tsx) (UXRD KD-7). Значок с точкой — второй SVG в `public/`; цвет точки в нём выбирает медиазапрос `prefers-color-scheme`, поэтому точка следует схеме системы, а не теме интерфейса. Для iPhone и iPad есть `app/apple-icon.png`, для установленного приложения и уведомлений — PNG размеров из app-icon.stories.tsx в `public/`. Манифест `app/manifest.webmanifest` задаёт название MC-9, своё окно, запуск с `/` и фон заставки — `--background` темы «Графит», светлый режим. В манифесте и PNG цвета токенов записаны в hex: манифест и растеризатор не гарантируют разбор `oklch`. Полосу окна красит существующий `<meta name="theme-color">` из скрипта темы в `app/layout.tsx`.

React 19 поднимает `<link>` из любого компонента в `<head>`, поэтому компонент точки — одна условная ссылка без кода DOM. Генерация значков через `icon.tsx` и `ImageResponse` и рисование на canvas отвергнуты: это код для неподвижной картинки. `app/manifest.ts` отвергнут: он кодом повторяет неизменные значения, а его поведение под `cacheComponents` не проверено.

#### KD-7: Выход берёт endpoint подписки браузера до запроса и шлёт его полем `pushEndpoint`; подписку браузера выход не отписывает

Подписку на сервере можно удалить только по endpoint, а его знает только браузер ([design-server.md](./design-server.md), KD-3). Выход (`signOutBody` в `features/shell/create-shell-services.ts`) сначала спрашивает стор уведомлений об endpoint и передаёт его в `authApi.signOut`. Нет service worker или подписки — тела нет. Если браузер ответил ошибкой, выход идёт без тела и пишет ошибку в лог: выйти важнее, чем удалить подписку. Подписка браузера остаётся: следующий сотрудник, вошедший в этом браузере, при открытии записывает её на себя, а до того сервер по ней ничего не шлёт.

## Terms

- **Service worker** — скрипт сайта, который браузер запускает в фоне сам, даже когда вкладок сайта нет. Только он принимает push и показывает уведомление при закрытой вкладке.
- **Подписка браузера** — объект `PushSubscription`, который браузер выдаёт под открытый ключ сервера: endpoint и ключи шифрования. Сервер хранит её копию как подписку устройства (PRD, Terms).
- **Подключение устройства** — регистрация service worker, подписка браузера и её запись на сервер; итог показывает строка AP-01.
- **Окно Overture OS** — вкладка или окно установленного приложения в этом браузере, которыми управляет service worker.
- **Значок вкладки** — картинка, которую браузер рисует на вкладке рядом с заголовком.

## Part

- **Prerequisite ADRs**: [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md) (браузер ходит к API только через `/api`), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (язык интерфейса вкладки — `useLocale`).

**Out of scope**

- Решение «push или вкладка», хранение подписок, ключи и тексты push — часть `server`.
- Уведомление во вкладке создаёт `new Notification`; хук берёт правило уровня из стора уведомлений, а открытие беседы закрывает и уведомление service worker.
- Офлайн и кэш страниц: у service worker нет обработчика `fetch` (PRD, Won't Have).
- Событие `pushsubscriptionchange`: подписку, которую браузер сменил без открытых вкладок, вкладка запишет при следующем открытии.
- Уровни, радиогруппа уровня, подменю беседы и вид предложения в сайдбаре (UXRD, «Не меняется»).

**Constraints**

- **Сначала `server`.** Маршруты `/api/push/*`, тело выхода, `PushPayloadSchema` и `levelAllows` в `contracts` строит часть `server`; веб начинает с них.
- **Без новых переменных окружения.** Открытый ключ приходит из `GET /api/push/key`, а не из `NEXT_PUBLIC_*`.
- **HTTPS или `localhost`.** На другом адресе секция показывает строку «нет https».
- **Образ.** Файлы `public/` попадают в образ строкой Dockerfile (KD-1). `proxy.ts` совпадает и с `/sw.js`, манифестом и значками и ставит им cookie DSN Sentry; совпадение остаётся, потому что ничего не закрывает.
- **Тесты оболочки.** Подключение начинается только там, где есть `navigator.serviceWorker` и `PushManager`. В jsdom их нет, поэтому тесты оболочки запросов `/api/push/*` не делают и обработчиков MSW по умолчанию не требуют; тесты секции подставляют эти объекты сами. Без подписки выход шлёт запрос без тела, и тесты выхода не меняются.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| service worker `/sw.js` | [service-worker.md](../../code-system/patterns/service-worker.md) | new | новый паттерн: в коде и каталоге нет кода вне сборки Next (KD-1) |
| стор `notifications` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | состояние устройства, подключение, тест, endpoint для выхода (KD-2) |
| функции push у стора уведомлений: ключ, запись подписки, тест | [web-api-client.md](../../code-system/patterns/web-api-client.md) | new | ни один модуль области не зовёт `/api/push`; функции лежат рядом со стором уведомлений |
| `authApi.signOut` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | необязательное тело `pushEndpoint` (KD-7) |
| стор `awaitingCount` | [shell-store.md](../../code-system/patterns/shell-store.md) | new | одно число для заголовка и точки; хук со своим состоянием на каждый вызов удвоил бы чтения (KD-4) |
| `useAttentionNotifications` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | `levelAllows` из `contracts`, копия и её табличный тест в вебе удаляются; общий переход для клика по push (KD-3); показ `notice` и клик по нему |
| `LiveStore.onNotice`, `useReloadOnAnyChange` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | подписка на `notice`; по нему перечитываются открытые экраны ([Notice contract](./design-server.md#notice-contract)) |
| компонент точки внимания `AttentionIcon` | — | new | ничто в коде не меняет значок вкладки; ссылка в `<head>` по KD-6, запуск чтения числа (KD-4) |
| правило строки AP-01 `deviceLine` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | чистая функция рядом с секцией: состояние стора и признаки браузера дают строку AP-01 или подсказку AP-03 |
| значки и манифест | — | new | Next берёт значок, `apple-icon` и манифест по именам файлов в `app/`; другого источника значков в `apps/web` нет (KD-6) |
| тексты секции | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | MC-1–MC-6 и MC-10 в каталогах `account` обоих языков |

## Acceptance Criteria

### FR-03: Подписка устройства

- From the PRD: AC-03.1, AC-03.2, AC-03.3
- Когда сотрудник открывает страницу оболочки в браузере с разрешёнными уведомлениями и push, вкладка записывает подписку браузера с текущим языком интерфейса. После смены языка она записывает подписку снова, без перезагрузки (DC-1).
- Если подписка браузера сделана под другой ключ, чем отдаёт `GET /api/push/key`, вкладка отписывает её и подписывает браузер заново перед записью (DC-2).
- Если любой шаг подключения не вышел, строка AP-01 показывает «Не подключено» и «Подключить снова» (`uxrd.md` MC-3), а уведомления во вкладке работают дальше (DC-3).
- В браузере без push при разрешении `granted` строка показывает MC-4. Во вкладке браузера на iPhone и iPad вместо строки стоит подсказка AP-03 при любом разрешении (DC-4).
- «Включить уведомления» в сайдбаре, в секции и в подменю беседы подключает устройство одинаково (DC-5).

### FR-04: Тестовое уведомление

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4
- Ответ `gone` сразу переводит строку этой вкладки в «Не подключено» и отписывает подписку браузера. Другие вкладки этого браузера показывают «Не подключено», когда сотрудник на них вернётся (DC-6).
- Если запрос тестовой отправки не дошёл до API или API ответил ошибкой, строка итога — «нет связи» (MC-6), а строка AP-01 не меняется (DC-7).

### FR-05: Клик открывает беседу

- From the PRD: AC-05.1, AC-05.2, AC-05.3
- Клик по тестовому уведомлению открывает «Мой доступ» с фокусом на заголовке секции «Уведомления» (DC-8).
- Открытие беседы на устройстве закрывает её уведомление, которое показал service worker, как и уведомление во вкладке (DC-9).

### FR-07: Точка на значке и число в заголовке

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4
- Число в заголовке и точка на значке берутся из одного чтения и в любой момент совпадают (DC-10).
- Больше 99 ждущих решений заголовок показывает как `(99+)` (DC-11).

### FR-08: Установка на экран «Домой»

- From the PRD: AC-08.1, AC-08.2
- Образ, собранный из `apps/web/Dockerfile`, отдаёт `/sw.js`, манифест и значки; установленное приложение открывается на «Новом чате» (DC-12).

## Design

### Architecture (C1–C4)

#### C1 · Context

```mermaid
---
title: "C1 · Context — уведомление при закрытой вкладке"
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
    @keyframes lit_awc1{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник включает<br/>уведомления"])
    os["1 · Overture OS<br/>подписка и показ"]
    svc(["2 · сервис push<br/>производителя браузера"])
    dev(["3 · система устройства"])
    entry e1@--> os
    os e2@-->|"зашифрованный push"| svc
    svc e3@-->|"доставка"| dev
    dev e4@-->|"клик открывает беседу"| os
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc1 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc1 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc1 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc1 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class os changed
    class svc new
    class dev unchanged
```

Сервис push — та же внешняя система, что в [design-server.md](./design-server.md#c1--context). Система устройства рисует уведомление и передаёт клик обратно в Overture OS.

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — подписка, push и клик"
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
    @keyframes lit_awc2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ вкладка открыта,<br/>уведомления разрешены"])
    subgraph platform["Overture OS"]
        tab["1 · web<br/>вкладка"]
        next["сервер Next<br/>/sw.js, манифест, значки"]
        api["2 · api<br/>подписки и отправка"]
        sw["4 · web<br/>service worker"]
    end
    svc(["3 · сервис push"])
    entry --> tab
    tab -->|"скрипт и значки"| next
    tab e1@-->|"ключ и подписка"| api
    api e2@-->|"push"| svc
    svc e3@-->|"доставка"| sw
    sw e4@-->|"клик: беседа"| tab
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc2 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc2 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc2 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class tab,next changed
    class sw new
    class api,svc unchanged
    style platform fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
```

Сервер Next отдаёт скрипт service worker, манифест и значки как статические файлы; данных он не читает. Api здесь — одна чёрная коробка: её строит часть `server`. Service worker работает в том же браузере, что вкладка, но живёт без неё.

#### C3 · Components: web

**web — подключение устройства и тестовая отправка**

```mermaid
---
title: "C3 · Components — web, подключение устройства"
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
    @keyframes lit_awc3a{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ оболочка открыта,<br/>разрешение granted"])
    subgraph web["web"]
        connect["1 · подключение в оболочке<br/>разрешение и язык"]
        section["NotificationsSection<br/>AP-01–AP-03, тест"]
        store["2 · notifications<br/>состояние устройства"]
        pushfn["3 · функции push<br/>ключ, подписка, тест"]
        core["4 · apiRequest"]
    end
    browser(["браузер<br/>service worker и подписка"])
    api(["5 · api"])
    entry e1@--> connect
    connect e2@-->|"подключить"| store
    store e3@-->|"ключ, подписка"| pushfn
    pushfn e4@--> core
    core e5@-->|"/api/push"| api
    section -->|"строка, тест"| store
    store -->|"регистрация, подписка"| browser
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc3a 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc3a 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc3a 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc3a 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_awc3a 6s linear 4.8s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class connect,pushfn new
    class section,store changed
    class core,browser,api unchanged
```

Компонент подключения смонтирован в `chat-shell.tsx` рядом с `AttentionNotifications` и знает только две вещи: разрешено ли и какой сейчас язык. Стор `notifications` выполняет подключение, хранит его итог и по просьбе отдаёт endpoint — для тестовой отправки и для выхода (KD-7). `NotificationsSection` рисует строку AP-01, тестовую кнопку AP-02 и подсказку AP-03 по состоянию стора, ведёт фокус по UXRD Accessibility и зовёт «Подключить снова» и тест у стора. Кнопки — `Button` `outline` `sm`, значок «Поделиться» в подсказке — `Share` из Lucide.

**web — число ждущих решений и точка внимания**

```mermaid
---
title: "C3 · Components — web, число и точка на вкладке"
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
    @keyframes litr_awc3b{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ событие потока<br/>или открытие оболочки"])
    subgraph web["web"]
        live["1 · live<br/>поток или канал вкладок"]
        count["2 · awaitingCount<br/>одно число на оболочку"]
        title["4 · useDocumentTitle<br/>префикс заголовка"]
        icon["точка внимания<br/>ссылка на значок"]
    end
    api(["3 · api"])
    entry --> live
    live e1@-->|"перечитать"| count
    count e2@-->|"GET /api/agents/awaiting"| api
    api e3@-->|"число"| count
    count e4@-->|"число"| title
    count --> icon
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_awc3b 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_awc3b 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_awc3b 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_awc3b 4.8s linear 3.6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class count,icon new
    class title,rail changed
    class live,api unchanged
```

События получает любая открытая страница оболочки — из своего потока или по каналу вкладок ([agent-platform design-web.md](../agent-platform/design-web.md#key-decisions), KD-2), — поэтому число и точка живут везде, где есть сеанс (AC-07.1). Без Web Locks вкладка, скрытая дольше пяти секунд, беседа которой не отвечает, событий не получает, и её число и точка обновляются, когда вкладку открывают. Стор перечитывает число при готовности потока и при смене состояния или удалении беседы, не чаще раза в секунду. Число не зависит от разрешения на уведомления и от уровней (AC-07.4). Компонент точки `AttentionIcon` смонтирован в оболочке, запускает чтение числа (KD-4) и рендерит ссылку на значок с точкой, пока число больше нуля; без неё браузер показывает обычный значок (AC-07.3).

### Runtime Flows

#### Flow 1: подключение устройства

**Starts when:** оболочка открылась с разрешёнными уведомлениями, разрешение стало `granted`, сменился язык интерфейса, вкладка при возврате нашла подписку браузера в состоянии «Не подключено» или сотрудник нажал «Подключить снова», for AC-03.1, AC-03.2, AC-03.3, AC-08.2

```mermaid
---
title: "Flow 1 · подключение устройства"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_awf1{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_awf1{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_awf1 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_awf1 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_awf1 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_awf1 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_awf1 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_awf1 14.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_awf1 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_awf1 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_awf1 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_awf1 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_awf1 14.4s linear 12s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:lit_awf1 14.4s linear 13.2s infinite}
---
sequenceDiagram
    box web
        participant Tab as вкладка
        participant Br as браузер
    end
    participant Api as api
    participant Svc as сервис push
    Tab->>Br: регистрирует /sw.js
    Tab->>Api: GET /api/push/key
    Api-->>Tab: publicKey
    Tab->>Br: подписка браузера
    Br-->>Tab: подписка с её ключом или ничего
    alt подписки нет или ключ другой
        Tab->>Br: отписывает старую, subscribe с publicKey
        Br->>Svc: новая подписка
        Svc-->>Br: endpoint
        Br-->>Tab: новая подписка
    end
    Tab->>Api: PUT /api/push/subscription с языком
    alt 204
        Api-->>Tab: 204
        Note over Tab: строка «Подключено»
    else отказ
        Api-->>Tab: ошибка
        Note over Tab: строка «Не подключено», запись в лог
    end
```

Ошибка любого шага, а не только записи, ведёт в «Не подключено» и пишется в лог с шагом и исходом, без endpoint и ключей. Несколько вкладок, открытых одновременно, записывают одну и ту же подписку несколько раз; сервер принимает повтор как обычную запись. Подключение, которое началось само при открытии, не объявляется скринридеру (UXRD Accessibility).

#### Flow 2: тестовая отправка

**Starts when:** сотрудник нажимает тестовую кнопку в секции «Уведомления», for AC-04.1, AC-04.3, AC-04.4

```mermaid
---
title: "Flow 2 · тестовая отправка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_awf2{0%,12.85%{stroke:#991b1b;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_awf2{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_awf2 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_awf2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_awf2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_awf2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_awf2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_awf2 8.4s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_awf2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    box web
        participant Tab as вкладка
        participant Br as браузер
    end
    participant Api as api
    Tab->>Br: endpoint подписки
    Br-->>Tab: endpoint
    Tab->>Api: POST /api/push/test с endpoint
    alt sent
        Api-->>Tab: sent
        Note over Tab: строка итога «отправлено»
    else gone
        Api-->>Tab: gone
        Tab->>Br: отписывает подписку браузера
        Note over Tab: «Не подключено» и итог «устройство отключено»
    else unreachable или запрос не дошёл
        Api-->>Tab: unreachable
        Note over Tab: «Подключено» и итог «нет связи»
    end
```

Пока запрос идёт, кнопка показывает «Отправляем…» и объявлена недоступной, но остаётся в порядке Tab (UXRD AP-02, Accessibility). Отписка при `gone` нужна, чтобы проверка подписки при возврате на другие вкладки увидела отключение (DC-6). «Подключить снова» стирает строку итога прошлого теста: она говорила о прежнем подключении. Принятое уведомление приходит путём Flow 3.

#### Flow 3: push приходит, сотрудник кликает

**Starts when:** сервис push доставил уведомление в браузер, for AC-05.1, AC-05.2, AC-05.3, AC-04.1

```mermaid
---
title: "Flow 3 · push и клик"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_awf3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_awf3 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_awf3 6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_awf3 6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_awf3 6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_awf3 6s linear 4.8s infinite}
---
sequenceDiagram
    participant Svc as сервис push
    box web
        participant SW as service worker
        participant Tab as окно Overture OS
    end
    participant Sys as система устройства
    Svc->>SW: push с PushPayload
    SW->>Sys: уведомление с title и body, тег беседы или страницы
    Sys->>SW: клик по уведомлению
    alt окно Overture OS не на странице входа
        SW->>Tab: фокус и сообщение с беседой или path
        Note over Tab: вопрос об уходе, переход, фокус
    else такого окна нет
        SW->>Tab: новое окно на адресе беседы или страницы
        Note over Tab: вход истёк - страница входа, после входа тот же адрес
    end
```

Service worker показывает каждое пришедшее уведомление: решать, нужно ли оно, — дело сервера, а тестовое должно появиться и при открытой вкладке (AC-04.1). Тег уведомления — `threadId` у `attention`, `path` у `notice` и один постоянный тег у `test`, поэтому новое уведомление беседы или страницы заменяет прежнее (AC-01.5). Сообщение несёт вид уведомления и `threadId` или `path`; вкладка ведёт `attention` на беседу с фокусом в поле сообщения, `notice` — на `path` с фокусом на заголовке (AC-05.3), а `test` — на «Мой доступ» с фокусом на заголовке секции (DC-8). Если окон несколько, service worker выводит вперёд первое, которое не на странице входа.

#### Flow 4: выход на устройстве

**Starts when:** сотрудник выбирает «Выйти» в меню пользователя, for AC-06.1 части `server` (сторона веба)

```mermaid
---
title: "Flow 4 · выход с endpoint подписки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_awf4{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_awf4{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_awf4 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_awf4 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_awf4 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_awf4 4.8s linear 3.6s infinite}
---
sequenceDiagram
    box web
        participant Tab as вкладка
        participant Br as браузер
    end
    participant Api as api
    Tab->>Br: endpoint подписки
    Br-->>Tab: endpoint или ничего
    Tab->>Api: POST /api/auth/sign-out с pushEndpoint
    Api-->>Tab: 204
    Note over Tab: переход на страницу входа
```

Без подписки тело не уходит. Отказ выхода показывает сообщение об ошибке выхода и возвращает удержание несохранённой правки; подписка браузера после выхода остаётся (KD-7).

### Contract Definitions

Маршруты `/api/push/*`, необязательное поле `pushEndpoint` выхода, `PushPayload` и `levelAllows` часть берёт из [design-server.md, Contract Definitions](./design-server.md#contract-definitions), а событие `notice`, его показ и клик — из [Notice contract](./design-server.md#notice-contract). Сама часть отдаёт браузеру и системе устройства три вещи.

- **`/sw.js`** — скрипт service worker в корне сайта, scope `/`, доступен без сеанса. На push он показывает уведомление с `title` и `body` из `PushPayload`, тегом из Flow 3, картинкой — значком уведомления `/icon-192.png` и значком строки состояния `/badge-96.png` из [app-icon.stories.tsx](../../../apps/storybook/src/shell/app-icon.stories.tsx). На клик выводит вперёд окно Overture OS не со страницей входа и передаёт ему вид уведомления и `threadId` или `path` либо, если такого окна нет, открывает новое: адрес беседы для `attention`, `path` для `notice`, «Мой доступ» с якорем `#notifications` для `test`. Новая версия скрипта берёт управление сразу, без закрытия вкладок.
- **`/manifest.webmanifest`** — манифест установленного приложения: название `uxrd.md` MC-9, окно `standalone`, запуск и область — `/`, фон заставки и значки по KD-6.
- **Значки** — значок вкладки, его вариант с точкой внимания, значок для iPhone и iPad и значки установленного приложения размеров из [app-icon.stories.tsx](../../../apps/storybook/src/shell/app-icon.stories.tsx).

**Как сотрудник видит ошибки**

- Подключение не вышло — строка «Не подключено» и «Подключить снова» (MC-3); ошибка в логе вкладки.
- Тестовая отправка — строка итога по исходу `sent`, `gone` или `unreachable` (MC-6). Ошибка самого запроса показывает итог «нет связи» и пишется в лог.
- Браузер отказал в разрешении — всплывающее сообщение и строка «запрещено».

### State Transitions and Invariants

Схема показывает состояние подключения устройства в сторе `notifications`. Оно есть только там, где браузер умеет push и разрешение `granted`.

```mermaid
---
title: "Состояние подключения устройства"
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
    direction LR
    state "не начато" as idle
    state "подключаем" as connecting
    state "подключено" as connected
    state "не подключено" as failed
    [*] --> idle
    idle --> connecting: разрешение granted
    connecting --> connected: сервер принял подписку
    connecting --> failed: шаг не вышел
    connected --> failed: тест ответил gone
    connected --> failed: у браузера нет подписки
    connected --> connecting: сменился язык интерфейса
    failed --> connecting: «Подключить снова»
    failed --> connecting: у браузера есть подписка
```

Переходы «у браузера нет подписки» и «есть подписка» случаются при возврате на вкладку, когда стор вместе с разрешением проверяет подписку браузера. Так вкладка узнаёт, что другая вкладка этого браузера отключила устройство, а при подписке у браузера подключается снова: «Подключено» появляется только после записи на сервер.

**Invariants**

1. Строка «Подключено» значит, что сервер принял запись подписки из этой вкладки, и при последней проверке подписка у браузера была.
2. Без поддержки push или без разрешения `granted` строку AP-01 решают разрешение и возможности браузера; браузер без push при `granted` показывает MC-4.
3. Во вкладке браузера на iPhone и iPad секция показывает подсказку AP-03 при любом разрешении, а в установленном приложении — строку AP-01.
4. Endpoint и ключи браузера не попадают ни в лог, ни в состояние, которое рендерят компоненты: стор берёт endpoint у браузера в момент запроса.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов веб не открывает. `/sw.js`, манифест и значки — статические файлы без сеанса; данных в них нет.
- **Input Validation**: payload приходит от сервера Overture OS зашифрованным для этого браузера. Service worker берёт из него только текст, `threadId` и `path`; `threadId` он кодирует в адресе, как `threadPath`, а `path` — готовый путь на своём сайте. Сообщения о клике вкладка принимает только из `navigator.serviceWorker` своего сайта.
- **Sensitive Data Handling**: лог вкладки пишет шаги подключения и тестовой отправки с исходом, без endpoint и ключей; поля `p256dh` и `auth` скрывает и маска логгера ([design-server.md](./design-server.md), Security Considerations). Endpoint уходит только в запросах к своему API: в записи подписки, в тестовой отправке и при выходе.

## Risks and Mitigation

- **Браузер может не переключиться на вторую ссылку на значок** — тогда точка внимания не видна, а число в заголовке видно. Первая фаза проверяет переключение в Chrome, Edge и Firefox; если оно не работает, компонент меняет адрес единственной ссылки на значок.
- **`public/sw.js` не проходит typecheck** — ошибку типов в скрипте видно только в браузере. Lint проверяет скрипт отдельным блоком конфигурации с глобалом `self` и правилом `no-undef`, а сам скрипт проверяется в браузере вместе с Flow 3.
- **Строку Dockerfile забыли или сломали** — регистрация `/sw.js` в образе падает, и секция показывает «Не подключено». Проверка части в браузере идёт на собранном образе (DC-12).
- **iPadOS выдаёт себя за Mac** — вкладку на iPad узнают по `Macintosh` вместе с сенсорным экраном. Ошибка признака покажет строку «не умеет» вместо подсказки AP-03; риск низкий.
- **Chrome на Android не создаёт уведомление вкладки через `new Notification`** — пока там открыта вкладка, сервер push не шлёт, а вкладка уведомление не показывает. Push при закрытых вкладках на Android работает.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | По построенному коду: клик по push обходит окно со страницей входа; чтение числа запускает `AttentionIcon`; имена значков в `/sw.js`; hex-цвета в манифесте и PNG; правило `deviceLine`; «Подключить снова» стирает итог теста |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-23 | Уведомление не о беседе: `sw.js` и вкладка показывают `notice` и по клику открывают его `path` (AC-05.3) |
| 1.4 | 2026-12-24 | Вкладки браузера делят потоки событий: скрытая вкладка получает события по каналу вкладок, а без Web Locks обновляет число, когда её открывают (C3, число и точка). Constraints, «Образ»: у `proxy.ts` есть и другая работа, кроме cookie DSN |
| 1.5 | 2026-12-26 | По коду: число ждущих решений стоит в заголовке вкладки и точкой на значке, пункта «Агенты» в полосе разделов нет (Snapshot, KD-4, Building-block Inventory, Acceptance Criteria, C3) |
