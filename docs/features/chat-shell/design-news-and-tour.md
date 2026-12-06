# Оболочка чата: «Что нового» и тур первого входа — дизайн части `news-and-tour`

**Status:** Draft · **Date:** 2026-12-06 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-web-shell.md#contract-definitions](./design-web-shell.md#contract-definitions)

## Snapshot

**Overview.** Часть знакомит сотрудника с Overture OS двумя способами. Кнопка «Что нового» в полосе иконок открывает окно с записями о новых возможностях, а точка на ней говорит, что среди записей есть такая, которую сотрудник ещё не видел. Новый сотрудник при первом входе проходит тур: экран затемняется, и подсказка по очереди объясняет пять настоящих элементов оболочки. Записи и шаги тура — данные в коде веба, их тексты лежат в каталогах сообщений. Сервер хранит только две отметки сотрудника в его строке `identity_users`, отдаёт их в существующем ответе `GET /api/auth/me` и записывает двумя новыми маршрутами — так же, как сегодня записывает язык и тему.

- **Не меняется**: стор уведомлений и подключение устройства к push, палитра команд кроме одной команды, остальные поля `CurrentUser` и маршруты `/api/auth/me/*`.
- **Главный риск**: колокольчика, у которого стоит шаг 5, в коде ещё нет — его строит часть `notification-centre` фичи attention-push. До неё тур пропускает шаг 5 по общему правилу «элемента нет на экране» ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Отметки — два столбца `identity_users`; читает их `GET /api/auth/me`, а пишут два маршрута `PUT /api/auth/me/news-seen` и `PUT /api/auth/me/tour-done`

Где хранить отметки, решил PRD (Constraints): `news_seen_id` — id самой новой записи, которую сотрудник видел, и `tour_done_at` — когда он прошёл или пропустил тур. Оболочка уже читает при загрузке ответ `GET /api/auth/me`, поэтому отметки приходят в нём, без второго запроса. Запись идёт по образцу соседних настроек сотрудника: один `PUT` на одно значение, ответ 204, меняется только строка сотрудника из сессии. Общий `PATCH` профиля отвергнут: в API его нет, и он был бы вторым способом менять те же поля.

Сбрасывать отметку тура маршрут не умеет. Повторный тур из палитры отметку не трогает (`uxrd.md` TO-01, «Тур заново»), а другого места, где сотрудник сбрасывает тур, в UXRD нет.

#### KD-2: Кто «старше» записи или тура, решает сравнение с датой создания сотрудника `CurrentUser.createdAt`; миграция данных не пишет

Сотрудник, заведённый до выхода тура, тура не видит (AC-26.4), а запись, вышедшая до появления сотрудника, у него не новая (AC-25.5). Оба правила сравнивают одну дату — когда сотрудника завели в Overture OS. Поэтому ответ `GET /api/auth/me` получает поле `createdAt`, а веб держит дату выхода тура постоянной рядом со списком шагов. Тур открывается сам, когда тур не пройден и сотрудника завели не раньше этой даты.

Проставить `tour_done_at` существующим строкам в миграции нельзя: миграция схемы генерируется заново при каждом изменении схемы, строки данных живут только в миграции встроенных записей, а существующие строки не мигрируют (`packages/db/CLAUDE.md`). Значение по умолчанию у столбца тоже не подходит: оно отметило бы и новых сотрудников. Сравнение дат переживает пересоздание базы с сохранёнными данными, потому что `created_at` восстанавливается вместе со строкой.

#### KD-3: Точку считает чистая функция над стором `currentUser`; отдельного стора у «Что нового» нет

Отметка уже лежит в `CurrentUser`, а стор `currentUser` — единственное место, где оболочка держит этот объект ([shell-store.md](../../code-system/patterns/shell-store.md)). Кнопка в полосе и кнопка «Меню» в шапке узкого экрана берут из стора пользователя и передают его функции, которая по списку записей возвращает невиданные. Открытие окна сразу ставит новую отметку в стор новым сеттером — так же, как `setLanguage` после смены языка, — и точка гаснет везде одновременно. Второй стор отвергнут: он держал бы вторую копию той же отметки и расходился бы с `CurrentUser` после перезагрузки.

Слово «Новое» держится до закрытия окна (`uxrd.md` D-21). Для этого окно запоминает при открытии, какие записи были невиданными, и рисует отметки по этому снимку, а не по стору.

#### KD-4: Невиданная запись — та, что стоит в списке выше записи `newsSeenId` и вышла не раньше дня, когда завели сотрудника

Список записей в коде веба упорядочен по дате, новые сверху. Сервер списка не знает и хранит только id, который прислал веб, — id самой новой записи на момент открытия окна. Сравнение по положению в списке не требует, чтобы id нёс дату, и не путает две записи одного дня. Если `newsSeenId` пуст или такой записи в списке уже нет, невиданными считаются все записи, вышедшие не раньше дня создания сотрудника. Этот же запасной путь включается, когда разработчик удалил запись, которую сотрудник видел последней: тогда точка загорится снова. Такой случай принят, потому что записи не удаляют.

#### KD-5: Тур находит элемент шага по атрибуту `data-tour` с именем шага; из элементов с этим именем он берёт тот, что виден на экране

Подсказка должна стоять у настоящего элемента, и на разных ширинах это разные элементы: «Новый чат» в сайдбаре или в шапке, «Агенты» в полосе или кнопка «Меню» (`uxrd.md` TO-01, D-23). Каждый такой элемент получает атрибут с именем шага, и тур берёт элемент, у которого есть рамка внутри окна браузера. Так правило ширины задаёт сама раскладка, а тур не повторяет её брейкпоинты. Нет видимого элемента — шаг пропускается (AC-26.5). Имена шагов — тип в `src/lib/shell/`, поэтому область `chat` помечает кнопку «+» композера, не импортируя `shell`.

Существующий атрибут `data-shell-focus` не подошёл: стопка ожидания в композере переводит фокус на первый `[data-shell-focus]` рядом с собой, и помеченная кнопка «+» перехватила бы этот фокус. Поиск по `aria-label` отвергнут: подпись зависит от языка интерфейса.

#### KD-6: Тур — ещё одно значение `ShellDialog` (`tour`); палитра открывает его через `ShellActions.openTour`

Оболочка уже держит одно открытое окно оболочки — палитру или список сочетаний — в `ShellDialog`. Тур становится третьим значением, поэтому команда «Пройти тур заново» закрывает палитру тем же переключением, а тур начинается с первого шага (AC-26.7). Сам тур открывается при загрузке оболочки, только пока `ShellDialog` пуст; если сотрудник успел открыть палитру, тур откроется, когда она закроется (`uxrd.md` TO-01, «Когда открывается»). Отдельное состояние тура отвергнуто: два окна оболочки могли бы оказаться открыты одновременно.

#### KD-7: Шаг 5 зовёт `notifications.ask()` стора уведомлений напрямую, а строку под текстом берёт у функции `deviceLine` секции «Мой доступ»

Включение в подсказке должно работать так же, как в профиле (AC-26.6). Профиль спрашивает браузер действием `ask()` стора `notifications`, а устройство после разрешения подключает компонент оболочки ([attention-push design-web.md](../attention-push/design-web.md), KD-2). Тур зовёт то же действие, поэтому подключение идёт тем же путём. Хук `useEnableNotifications` поверх `ask()` добавляет всплывающее сообщение об отказе, а подсказка тура показывает итог строкой и всплывающего сообщения не показывает (`uxrd.md` TO-02). Строку состояния устройства считает существующая чистая функция `deviceLine` области `account`, которую рисует секция «Мой доступ»; оболочка импортирует область `account` по разрешённому направлению.

## Terms

- **Запись «Что нового»** — элемент списка в коде веба: id, дата выхода, ключи заголовка и текста в каталоге сообщений, необязательный адрес для «Попробовать».
- **Невиданная запись** — запись, которой сотрудник ещё не видел по правилу KD-4; она зажигает точку и в окне отмечена словом «Новое».
- **Шаг тура** — имя элемента, ключи заголовка и текста и, у шага 5, действие; порядок шагов задаёт `uxrd.md` TO-01.
- **Якорь шага** — атрибут `data-tour` с именем шага на элементе оболочки, у которого тур ставит вырез.
- **Вырез** — незатемнённая рамка вокруг элемента шага ([подсказка тура](../../design-system/components/tour-hint.md)).

## Part

- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md) — схема и миграции Drizzle; [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) — одна база и модули NestJS.

**Out of scope**

- Колокольчик в полосе и в шапке узкого экрана строит часть `notification-centre` фичи attention-push ([design-notification-centre.md](../attention-push/design-notification-centre.md)); колокольчик несёт якорь `data-tour="notifications"` (см. design-notification-centre, KD-5).
- Секция «Уведомления» на «Мой доступ», хук `useEnableNotifications` и его три вызова остаются как есть.
- Записи «Что нового» не приходят с сервера и не редактируются в панели администратора (PRD, Won't Have).
- Сброс отметки тура не строится (KD-1).

**Constraints**

- Направление областей веба сохраняется: всё новое лежит в области `shell`, а область `chat` получает только атрибут на кнопке «+» с именем из `src/lib/shell/`. Правило `no-restricted-imports` не меняется.
- Записи и шаги — данные в коде веба, их тексты — в каталогах `en` и `ru` (PRD, Constraints); новая запись входит в то же слияние, что и возможность.
- Сотрудник, заведённый до выхода тура, тура сам не видит (KD-2).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Стор `currentUser` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Два сеттера отметок, как `setLanguage` (KD-3) |
| `authApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Две функции для двух `PUT` |
| `AuthController`, маршруты `me/*` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | Два `PUT`, сотрудник только из `req.user` |
| `IdentityUsersRepository` и чтение сессии | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | Два сеттера; выборка сессии добавляет три столбца сотрудника |
| Тексты записей, окна, тура и команды | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Ключи в `shell.json` обоих языков |
| Список записей и список шагов | — | new | Искали: [builtin-record.md](../../code-system/patterns/builtin-record.md) — строки в базе, а записи выходят со сборкой веба; [keyed-settings.md](../../code-system/patterns/keyed-settings.md) — их пишет администратор. PRD закрепил данные в коде веба |
| Окно «Что нового» | — | new | Строится на существующем `components/ui/popover.tsx`, который ниже 768 px уже становится нижним листом; кнопка в полосе — как `UserMenu`, с классом `RAIL_BUTTON` |
| Подсказка тура | — | new | Искали в `components/ui/` и оболочке: ни затемнения с вырезом, ни подсказки у элемента нет. Карточка — модальный диалог Base UI, который даёт ловушку фокуса и Esc; затемнение с вырезом и положение карточки — своё |

## Acceptance Criteria

### FR-25: «Что нового»

- From the PRD: AC-25.1, AC-25.2, AC-25.3, AC-25.4, AC-25.5, AC-25.6.
- Если сервер не сохранил отметку «Что нового», точка в этой вкладке остаётся погашенной, ошибка пишется в лог, а после следующей загрузки оболочки точка горит снова (DC-1).
- Запись без адреса показывается без ссылки «Попробовать»; ссылка с адресом открывает экран в той же вкладке через переход оболочки, с вопросом об уходе при несохранённой правке (DC-2).

### FR-26: Тур первого входа

- From the PRD: AC-26.1, AC-26.2, AC-26.3, AC-26.4, AC-26.5, AC-26.6, AC-26.7, AC-26.8.
- Тур из палитры при закрытии не шлёт запрос и отметку не меняет, даже если её нет (DC-3).
- Если сервер не сохранил отметку тура, тур в этой вкладке больше сам не открывается, ошибка пишется в лог, а после перезагрузки тур откроется снова (DC-4).
- Отметки одного сотрудника не меняют ответ `GET /api/auth/me` другого: после того как Аня открыла «Что нового» и прошла тур, у Бориса `newsSeenId` и `tourDone` прежние (DC-5). **Для ревью тестов: изоляция.**

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — отметки сотрудника"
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
    @keyframes lit_c2nt{0%,12.85%{stroke:#991b1b;stroke-width:6px}14.28%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2nt{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник открывает Overture OS"])
    subgraph os["Overture OS"]
        web["web<br/>оболочка, окно и тур"]
        api["api<br/>маршруты me"]
        db[("Postgres<br/>identity_users")]
    end
    entry --> web
    web e1@-->|"PUT отметки"| api
    api e2@-->|"записать отметку"| db
    api e3@-->|"204"| web
    web e4@-->|"GET me"| api
    api e5@-->|"прочитать сессию"| db
    db e6@-->|"строка сотрудника"| api
    api e7@-->|"CurrentUser"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2nt 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2nt 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2nt 8.4s linear 2.4s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2nt 8.4s linear 3.6s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2nt 8.4s linear 4.8s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2nt 8.4s linear 6s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2nt 8.4s linear 7.2s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r1
    class e5 r2
    class e6 r3
    class e7 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    class entry entry
    class web,api,db changed
```

Записи и шаги в базу не попадают: в ней только id последней увиденной записи и время прохождения тура. Ответ `GET /api/auth/me` строится из сотрудника сессии, которого `SessionStore` читает одним запросом; этот запрос добавляет три столбца — `created_at` и обе отметки.

#### C3 · Components: web

**web — точка «Что нового»**

```mermaid
---
title: "C3 · Components — web, точка «Что нового»"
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
    @keyframes litr_c3dot{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ оболочка загрузилась"])
    subgraph web["web"]
        user["1 · стор currentUser<br/>CurrentUser с отметками"]
        rule["2 · невиданные записи<br/>чистая функция KD-4"]
        entries["список записей<br/>данные в коде"]
        btn["3 · кнопка «Что нового»<br/>точка в полосе"]
        menu["4 · «Меню» в шапке<br/>точка на узком экране"]
        pop["5 · окно «Что нового»<br/>снимок невиданных"]
    end
    api["api"]
    entry --> user
    user e1@-->|"GET me"| api
    api e2@-->|"CurrentUser"| user
    user e3@-->|"отметки"| rule
    entries --> rule
    rule e4@-->|"есть новое"| btn
    rule e5@-->|"есть новое"| menu
    btn e6@-->|"клик"| pop
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3dot 7.2s linear 6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class user,menu changed
    class rule,entries,btn,pop new
    class api unchanged
```

Стор `currentUser` читает сотрудника один раз на загрузку оболочки, как сегодня. Кнопка «Что нового» стоит в `NavRail` над аватаром, поэтому на узком экране она оказывается в полосе полки вместе со всей полосой. Кнопка «Меню» в `ChatHeader` показывает точку по той же функции. Окно — поповер у кнопки; «Попробовать» — ссылка оболочки `ShellLink`, и на узком экране выбор в полосе закрывает полку тем же путём, что выбор раздела. Как открытие окна сохраняет отметку — [Flow 1](#flow-1-сотрудник-открывает-что-нового).

**web — тур**

```mermaid
---
title: "C3 · Components — web, тур"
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
    @keyframes lit_c3tour{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ оболочка загрузилась"])
    palette(["▶ «Пройти тур заново»"])
    subgraph web["web"]
        start["1 · запуск тура<br/>тур не пройден, сотрудник новее тура"]
        dialog["2 · ShellDialog<br/>значение tour"]
        tour["3 · подсказка тура<br/>шаги по data-tour"]
        anchors["элементы оболочки<br/>с атрибутом data-tour"]
        notif["стор notifications<br/>ask и deviceLine"]
        user["4 · стор currentUser<br/>тур пройден"]
        authApi["5 · authApi<br/>PUT tour-done"]
    end
    api["api"]
    entry --> start
    palette --> dialog
    start e1@-->|"открыть"| dialog
    dialog e2@-->|"tour"| tour
    tour -.->|"ищет элемент"| anchors
    tour -.->|"шаг 5"| notif
    tour e3@-->|"первое закрытие"| user
    user e4@-->|"отметка"| authApi
    authApi e5@-->|"PUT"| api
    api e6@-->|"204"| authApi
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3tour 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry,palette entry
    class dialog,anchors,user,authApi changed
    class start,tour new
    class notif,api unchanged
```

Запуск тура — компонент оболочки, который ждёт, пока стор `currentUser` получит сотрудника, и один раз за загрузку открывает тур по правилу KD-2. Подсказка при открытии собирает шаги, чьи элементы видны на экране: из них складывается счётчик «{n} из {всего}» (`uxrd.md` D-23). Перед показом каждого шага она ищет его элемент заново, как `focusShellTarget` ждёт свою цель несколько кадров, и пропускает шаг, если элемент так и не появился или пропал во время шага. Атрибуты получают пять элементов: «Новый чат» в сайдбаре (`AppSidebar`) и в шапке, кнопка «+» композера, кнопка панели в `ChatHeader`, «Агенты» в `NavRail` и кнопка «Меню» в шапке — с именем шага «Агенты». Палитра добавляет команду в группу «Общие» по существующей схеме: член `PaletteCommand`, подпись и иконка в `command-palette.tsx`, действие в `palette-choice.ts`.

### Runtime Flows

#### Flow 1: сотрудник открывает «Что нового»

**Starts when:** сотрудник нажимает «Что нового», пока горит точка, for AC-25.3, AC-25.4, DC-1

```mermaid
---
title: "Flow 1 · Открытие «Что нового»"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1nt{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f1nt 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f1nt 6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f1nt 6s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f1nt 6s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f1nt 6s linear 4.8s infinite}
---
sequenceDiagram
    autonumber
    box web
        participant UI as окно «Что нового»
        participant User as стор currentUser
    end
    participant API as api
    participant DB@{ "type": "database" } as Postgres
    UI->>User: новейшая запись увидена, точка гаснет
    UI->>API: PUT /api/auth/me/news-seen
    alt сервер сохранил
        API->>DB: news_seen_id сотрудника сессии
        Note over API,DB: строка сотрудника хранит id новейшей записи
        API-->>UI: 204
    else сбой сети или ответ 5xx
        API-->>UI: ошибка
        Note over UI: лог, точка погашена до перезагрузки
    end
```

Окно шлёт запрос только тогда, когда при открытии была невиданная запись; без неё отметка уже верна. Запрос идёт один раз и не повторяется: следующая загрузка оболочки покажет точку снова, и сотрудник откроет окно ещё раз.

#### Flow 2: сотрудник закрывает тур в первый раз

**Starts when:** сотрудник нажимает «Пропустить», «Готово» или Esc в туре, который открылся сам, for AC-26.3, DC-3, DC-4

```mermaid
---
title: "Flow 2 · Первое закрытие тура"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2nt{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f2nt 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f2nt 6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f2nt 6s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f2nt 6s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f2nt 6s linear 4.8s infinite}
---
sequenceDiagram
    autonumber
    box web
        participant UI as подсказка тура
        participant User as стор currentUser
    end
    participant API as api
    participant DB@{ "type": "database" } as Postgres
    UI->>User: тур пройден, сам больше не откроется
    UI->>API: PUT /api/auth/me/tour-done
    alt сервер сохранил
        API->>DB: tour_done_at сотрудника сессии
        Note over API,DB: строка сотрудника хранит время прохождения
        API-->>UI: 204
    else сбой сети или ответ 5xx
        API-->>UI: ошибка
        Note over UI: лог, тур откроется после перезагрузки
    end
```

Запрос шлёт только тур, который открылся сам. Тур из палитры закрывается без запроса, даже если отметки нет (DC-3).

### Contract Definitions

Часть потребляет поток загрузки оболочки и стор `currentUser` из [design-web-shell.md](./design-web-shell.md#contract-definitions) и стор уведомлений из [attention-push design-web.md](../attention-push/design-web.md#contract-definitions). Сама она добавляет три поля в ответ `GET /api/auth/me` и два маршрута; схемы лежат в `packages/contracts` рядом со схемами соседних маршрутов `me/*`.

- **`GET /api/auth/me`** — отвечает, как сегодня, и добавляет в `CurrentUser` поля `createdAt`, `newsSeenId` и `tourDone`. Ошибки прежние.
- **`PUT /api/auth/me/news-seen`** — записывает сотруднику сессии id самой новой записи, которую он увидел; тело `NewsSeenBody`. Возвращает 204 без тела. Тело не по схеме — 400 `VALIDATION_FAILED`; без сессии — 401, как у любого маршрута за `SessionGuard`.
- **`PUT /api/auth/me/tour-done`** — отмечает сотруднику сессии, что тур пройден или пропущен, временем запроса; тела нет. Возвращает 204. Повторный вызов переписывает время и ничем не мешает. Без сессии — 401.

**`CurrentUser` (новые поля)**

- `createdAt` — когда сотрудника завели в Overture OS, ISO 8601 UTC. Веб сравнивает с ним дату выхода тура и даты записей (KD-2).
- `newsSeenId` — id самой новой записи «Что нового», которую сотрудник видел; `null`, пока он не открывал окно.
- `tourDone` — `true`, когда у сотрудника стоит отметка тура. Время отметки веб не показывает, поэтому в ответе только признак.

**`NewsSeenBody`**

- `newsSeenId` — непустая строка до 100 знаков. Сервер не сверяет её со списком записей: список живёт в вебе.

### Data Model

В таблице `identity_users` два новых столбца, оба допускают `null` и не имеют значения по умолчанию. `news_seen_id` — текст, id записи из кода веба; `tour_done_at` — момент с часовым поясом. Новых таблиц, индексов и ограничений нет.

**Migration note.** Миграция схемы `0000_schema.sql` генерируется заново командой `pnpm db:generate`; миграция встроенных записей не меняется. Данных миграция не пишет (KD-2). База разработки пересоздаётся с сохранением данных по процедуре `packages/db/CLAUDE.md`: строки сотрудников возвращаются со своими `created_at` и пустыми отметками. Поэтому сотрудники, заведённые до выхода тура, тура не видят, а точка «Что нового» горит у них, если есть записи новее дня их создания.

### State Transitions and Invariants

```mermaid
---
title: "Тур: состояния"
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
    [*] --> Closed
    Closed --> Step: загрузка оболочки по KD-2 или команда палитры
    Step --> Step: «Дальше» к следующему шагу с видимым элементом
    Step --> Action: «Включить уведомления» на шаге 5
    Action --> Step: браузер ответил
    Step --> Closed: «Пропустить», «Готово», Esc или шагов не осталось
```

**Invariants**

1. Пока тур открыт, `ShellDialog` равен `tour`, и другое окно оболочки не открыто.
2. Тур открывается сам не больше одного раза за загрузку оболочки и только у сотрудника без отметки тура, которого завели не раньше выхода тура.
3. Закрытие тура, который открылся сам, ставит отметку в стор сразу, до ответа сервера; тур из палитры отметку не меняет.
4. Пока идёт действие шага 5, кнопки «Пропустить» и основная недоступны.
5. Точка «Что нового» горит, только когда функция KD-4 находит невиданную запись среди последних двадцати.

## Security Considerations

- **Authentication & Authorization**: оба маршрута стоят за `SessionGuard` и меняют только строку сотрудника из `req.user`. Id сотрудника не приходит ни в пути, ни в теле, поэтому чужую отметку поставить нельзя (DC-5).
- **Input Validation**: тело `PUT /api/auth/me/news-seen` разбирает zod-схема из `packages/contracts`; у `PUT /api/auth/me/tour-done` тела нет. Веб показывает записи только из своего кода, поэтому записанный `newsSeenId` ничего не выводит на экран.
- **Sensitive Data Handling**: секретов часть не касается. Лог маршрутов пишет id сотрудника, id сессии и `newsSeenId`, как лог смены языка; лог веба пишет несохранённую отметку с ошибкой API.

## Risks and Mitigation

- **Колокольчика для шага 5 ещё нет** — без него тур на любом экране показывает четыре шага, и включить уведомления из тура нельзя; вероятно до выхода части `notification-centre`. Шаг 5 опирается на якорь `notifications`, который колокольчик в `NavRail` и в `ChatHeader` несёт по [design-notification-centre.md](../attention-push/design-notification-centre.md); пока колокольчика нет, тур пропускает шаг по правилу AC-26.5.
- **Элемент шага не там, где его ждёт тур**: свёрнутый сайдбар уводит «Новый чат» за край окна, а скрытая полка — «Агентов» — шаг встал бы над пустым местом; вероятно на каждой ширине. Тур считает элемент видимым, только когда его рамка лежит внутри окна браузера и не нулевая (KD-5), поэтому берёт кнопку шапки или «Меню».
- **Дата выхода тура в коде расходится с днём выхода**: сотрудники, заведённые между датой в коде и выходом, тура не увидят или увидят лишний раз; низкое влияние. Дату ставит разработчик в том же слиянии, что и тур, днём слияния.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-06 | Initial version |
