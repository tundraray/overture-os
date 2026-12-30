# Расписания через чат Design Document — web

**Status:** Draft · **Date:** 2026-11-28 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть `server` даёт агенту беседы инструмент `manage_schedule`, который сразу создаёт, меняет, ставит на паузу, возобновляет или удаляет расписание. Карточки подтверждения у него нет, а форма страницы остаётся. Эта часть показывает итог вызова и правит форму. Успешный вызов `manage_schedule` лента показывает не строкой вызова, а карточкой расписания: имя, строка правила с поясом и доступом и кнопка «Открыть». Карточка — вид вызова `manage_schedule` из записи реестра видов виджетов `FEED_WIDGETS` по имени инструмента. Она читает расписание тем же `GET /api/schedules/:id`, что страница, а «Открыть» открывает форму расписания вкладкой правой панели. Та же форма стоит в окне, которое открывает «Изменить» на странице. В форме — поле «Доступ» с отметкой согласия, без которой «Полный доступ» не сохранить, а под «Когда» — поле «Часовой пояс». Окно не открывается из поля сообщения: расписание заводят словами или командой «Запланировать» в списке `/` рядом со списком `@`. Строка списка «Расписания» — имя и одна строка, а под ними причина, если последнее срабатывание отказано; щелчок по строке ведёт в беседу расписания.

- **Не меняется**: блок вызова инструмента, карточка решения, «Изменить», пауза, «Запустить сейчас» и удаление на странице расписания, уведомления окна.
- **Главный риск**: форма сохранит «Полный доступ» без отметки, если проверка в ней ошибётся. Её проверяет тест окна, а сервер всё равно отвечает 400 на `full` без `consent: true` ([design-server.md](./design-server.md), KD-2).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Вызов `manage_schedule` — запись реестра видов по имени инструмента

Вызов `manage_schedule` доходит до ленты обычной частью вызова инструмента, а вид ему даёт запись реестра видов `FEED_WIDGETS` в `features/shell/shell-slots.tsx` с ключом `manage_schedule` по паттерну [виджет ленты](../../code-system/patterns/feed-widget.md) ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-1): класс `card`, компактный вид `ScheduleCard` из `features/schedules` и вкладка `schedule` с id и именем расписания. Строки вызова у успешного вызова в ленте нет. Отказ запись отдаёт общей строке вызова, как любой неудачный вызов (UXRD Error Flows).

Id и имя расписания запись берёт из первой строки результата `Schedule <id>: <name>`, действие — из `args.action`, а признак снятого полного доступа — из второй строки, ровно `Access: full -> read` ([design-server.md](./design-server.md), «Карточка результата в ленте»). Первая строка не того вида или неизвестное действие тоже отдают вызов общей строке вызова.

#### KD-2: Карточка читает расписание при показе; «Открыть» открывает вкладку расписания

Строку правила, пояс и доступ карточка берёт из `GET /api/schedules/:id` через `useResource`, как страница расписания (`schedule-screen.tsx`): карточка показывает нынешнее расписание. От вызова в ней только две вещи. Слово итога «На паузе» или «Возобновлено» даёт `args.action`; у создания и изменения слова нет. Пометку «Полный доступ снят» в начале строки даёт признак из второй строки результата (KD-1; AC-06.4).

Ответ 404 `SCHEDULE_NOT_FOUND` даёт карточке состояние «Предмета нет»: имя из результата и строка «Расписание удалено» (CS-02; [schedule-card.md](../../design-system/components/schedule-card.md), States). Карточка удаления стоит в этом состоянии сразу и расписание не читает. Пока чтение идёт и при другой ошибке чтения карточка показывает имя из результата без строки.

«Открыть» само расписание не читает: оно открывает вкладку `schedule` с id и именем расписания (feed-widgets [design-web.md](../feed-widgets/design-web.md), KD-6, KD-7). Вкладка у расписания одна, поэтому все карточки одного расписания выбирают её. Тело вкладки `ScheduleTab` читает расписание при открытии и рисует ту же форму `ScheduleForm`, что окно страницы. Удалённое расписание вкладка показывает состоянием «Больше нет» (feed-widgets UXRD, FW-03), поэтому «Открыть» работает и у удалённого. Пока последний вызов беседы на это расписание снял полный доступ, а у расписания `read`, над формой стоит пометка MC-11 feed-widgets.

«Сохранить» во вкладке оставляет её открытой с сохранёнными значениями и пустой отметкой согласия, «Отмена» закрывает вкладку. Общего кэша чтений нет, поэтому карточки в ленте берут новое состояние при следующем показе ленты. Открытая вкладка перечитывает расписание, когда в ленте появился новый успешный вызов `manage_schedule` о нём, и форма начинается заново с новыми значениями; несохранённые правки вкладки при этом пропадают. Старые вызовы, которые приносит подгрузка истории, форму не трогают. Если после изменения агентом перечитать расписание не удалось, вкладка оставляет прежнюю форму под строкой о сбое загрузки с «Повторить», а «Сохранить» недоступна, пока чтение не пройдёт: прежние значения не заменят изменение агента.

#### KD-3: В форме поле «Доступ» с согласием; согласие держит кнопку сохранения

В форме `ScheduleForm` стоит поле по [schedule-access.md](../../design-system/components/schedule-access.md): `AdminRadioField` с пунктами «Только чтение» и «Полный доступ», которым окно уже выбирает место ответа, и под ним shadcn `checkbox` согласия. Отметка начинается пустой при каждом открытии и при каждом новом выборе «Полный доступ», в том числе у расписания, у которого `full` уже есть (AC-04.3).

Пока выбран «Полный доступ» без отметки, кнопка сохранения — `aria-disabled` с описанием подсказкой MC-4. Нажатие ничего не отправляет и переводит фокус на отметку. `disabled` не годится: кнопка выпала бы из Tab и не могла бы отдать фокус отметке (schedule-access.md, States). Тело `POST` и `PUT /api/schedules` несёт `access` и `consent: true` только при `full` с отметкой. Начальный уровень — `read` у нового расписания и `access` из `ScheduleView` у существующего.

#### KD-4: «Часовой пояс» — поле в `ScheduleRuleField` на `Combobox` из `@base-ui/react`

Пояс решает, когда сработает правило, поэтому поле стоит в компоненте правила, как требует [schedule-rule.md](../../design-system/components/schedule-rule.md), часть 5. `ScheduleRuleField` получает пояс, считает в нём предпросмотр и меняет его. Поле собрано на `Combobox` из `@base-ui/react`, как поиск в `share-dialog.tsx`: своего combobox в `components/ui` нет, а второй способ поиска по списку не нужен. Пункты — `Intl.supportedValuesOf('timeZone')` с подписью «{пояс} (UTC{смещение})» по готовому `utcOffset`; поиск ищет по подстроке имени пояса, где есть и город.

У нового расписания поле начинается с пояса браузера — того же `Intl.DateTimeFormat().resolvedOptions().timeZone`, которым окно заполняет `timeZone`. У существующего поле начинается с `timeZone` расписания. Если начального пояса нет в списке — `UTC` или прежнее имя, — он добавляется к пунктам, показывается со смещением, как любой другой, и уходит без изменений, пока сотрудник не выберет другой. Тело запроса несёт выбранный пояс; неизвестное имя сервер отклоняет 400.

#### KD-5: Форму открывают только страницы и карточка; режим создания пустой

У поля сообщения входа в форму нет, поэтому режиму создания не нужны текст поля, чип агента и беседа: форма начинается с пустых полей, агента чата, правила по умолчанию и `read`.

«Куда писать ответ» у нового расписания — один пункт «Каждый раз в новую беседу» с подсказкой MC-3: у окна со страницы нет беседы. У существующего к нему добавляется «В беседу «{название}»», пока та беседа есть (SP-04). Беседа проекта, который сотруднику не виден, приходит как удалённая, и этого пункта нет. Окно с формой открывают «Новое расписание» в шапке списка и «Изменить» на странице расписания; «Открыть» в карточке открывает форму вкладкой (KD-2).

#### KD-6: Список `/` — второй `TriggerPopover` библиотеки рядом со списком `@`; строки команд у `/` и «+» общие

Оба списка поля стоят в одном `ComposerPrimitive.TriggerPopoverRoot`: `@` ([composer-context design-web.md](../composer-context/design-web.md), KD-2) и `/`. Список `/` — `TriggerPopover` со знаком `/` и поведением `Action`, а его правило поиска знака (`matcher`) открывает список, только когда `/` стоит первым в поле и до каретки нет пробела. Каретку, клавиши и место списка над полем оба списка берут из одного примитива, поэтому ведут себя одинаково. Строки списка — команды, имя списка «Команды», пустая строка «Команд не нашлось» (MC-2). Выбор убирает `/` с набранным текстом и выполняет команду.

Команды «Создать агента в чате» и «Создать и проверить агента» с их значками, подсказками и правилом показа (`user.trainOwn`) выносятся из `ComposerActions` в одно место, откуда их берут «+» и `/`. Так AC-08.3 («то же, что пункт «+»») держит один код: `composerSeed.put` с текстом шаблона или с действием `TEST_RUN_ACTION`.

«Запланировать» ставит «Запланируй: » через `aui.composer.setText`, а не через `composerSeed.put`: `put` только с текстом снимает чип агента, а SL-01 оставляет его в поле. Ничего не отправляется. Список стоит только там, где стоит `TriggerPopoverRoot` поля, — в `SeededComposer` с «+».

#### KD-7: Строка списка — одна ячейка с двумя линиями и ссылкой в беседу; «Подробнее» — действие строки

`rowOf` в `schedules-screen.tsx` кладёт в первую ячейку имя и линию под ним: «{следующее срабатывание или состояние} · {правило} · {доступ}» (MC-3). Так строка выглядит одинаково на любой ширине без нового режима `DataTable`. Если последнее срабатывание отказано, под именем и линией стоит строка причины ([design-schedules.md](../schedules-search-memory/design-schedules.md), KD-8; [UXRD](../schedules-search-memory/uxrd.md), SH-04). Ссылка строки ведёт:

- в беседу расписания, если `conversation` есть и не удалена;
- иначе в беседу `lastRun.conversationId`;
- иначе на страницу расписания (AC-09.3 – AC-09.5).

«Подробнее» — действие строки `DataTable` (`actions`), которое ведёт на страницу расписания. Шапка списка получает «Новое расписание», а пустой список — текст MC-3. На странице расписания — пара «Доступ» (SP-02).

## Terms

- **Карточка расписания** — компактная карточка ленты на месте успешного вызова `manage_schedule`: имя, строка, «Открыть» ([schedule-card.md](../../design-system/components/schedule-card.md)).
- **Форма расписания** — `ScheduleForm`, форма расписания из PRD. Из ленты она стоит во вкладке панели `ScheduleTab`, со страниц — в окне `ScheduleDialog`.
- **`composerSeed`** — стор оболочки, который несёт чип и текст в поле сообщения беседы.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты через каталоги next-intl.

**Out of scope**

- Карточка решения и её общие части: эта фича из `packages/ui/src/features/chat/cards/decision/` ничего не берёт и не выносит.
- Отказы `manage_schedule`: их показывает обычная строка вызова, причины веб не различает ([design-server.md](./design-server.md), «Отказы инструмента»).
- Страница расписания, кроме пар «Доступ» и «Создано».

**Constraints**

- Контракт `server` берётся как есть.
- Тексты en и ru под одинаковыми ключами ([interface-text.md](../../code-system/patterns/interface-text.md)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `features/chat/thread`, `features/schedules`, `features/library` и `components/ui` отрисовку вызова по имени инструмента, поиск по списку и строку-итог в ленте.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| карточка расписания | [feed-widget.md](../../code-system/patterns/feed-widget.md), [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | вид `card` реестра `FEED_WIDGETS` на `CompactCard`; читает расписание `useResource` (KD-1, KD-2) |
| `schedulesApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | без `tools`; `access` и `consent` приходят из схем `contracts` |
| каталоги текста | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | MC-1 – MC-4 UXRD |

## Acceptance Criteria

### FR-06: Карточка расписания в ленте

- From the PRD: AC-06.1 – AC-06.4.
- Пока чтение расписания идёт, карточка показывает имя из результата без строки; ошибка чтения, кроме 404, оставляет имя и «Открыть» (AC-06.1).
- Ответ 404 ставит карточке строку «Расписание удалено»; «Открыть» открывает вкладку, которая говорит, что расписания больше нет (AC-06.3).

### FR-08: Команды `/`

- From the PRD: AC-08.1 – AC-08.4.
- Выбор «Запланировать» оставляет чип агента в поле.

### FR-09: Страница «Расписания»

- From the PRD: AC-09.1 – AC-09.6.

### FR-10: Из поля сообщения форму не открыть

- From the PRD: AC-10.1.

### FR-12: Итог паузы, возобновления и удаления в ленте

- From the PRD: AC-12.1 — слово итога по `args.action` (KD-2).

### FR-13: Форма расписания

- From the PRD: AC-13.1 – AC-13.6; поле пояса — AC-15.4 части `server`.
- При «Полный доступ» без отметки нажатие кнопки сохранения не отправляет запрос и ставит фокус на отметку (AC-13.3).

| AC | Чем выполнено | Тест |
|---|---|---|
| AC-06.1, AC-12.1 | карточка на месте вызова (KD-1, KD-2) | в браузере |
| AC-06.2 | «Открыть» открывает вкладку этого расписания (KD-2) | карточка: вкладка |
| AC-06.3 | 404 при показе и во вкладке (KD-2) | карточка: удалено |
| AC-06.4 | пометка по строке `Access: full -> read` (KD-2) | в браузере |
| AC-08.1 – AC-08.4 | `TriggerPopover` со знаком `/`, общие команды (KD-6) | в браузере |
| AC-09.1 – AC-09.6 | строка списка и «Новое расписание» (KD-7) | в браузере |
| AC-10.1 | удаление входов окна (KD-5) | в браузере |
| AC-13.1, AC-13.2, AC-13.6 | окно без входов поля сообщения, с полем «Доступ» (KD-3, KD-5) | в браузере |
| AC-13.3, AC-13.4, AC-04.3 | согласие держит сохранение (KD-3) | окно: согласие |
| AC-13.5 | пара «Доступ» страницы (KD-7) | в браузере |
| AC-15.4 | поле «Часовой пояс» (KD-4) | в браузере |

## Design

### Architecture (C1–C4)

Акторы, внешние системы и контейнеры не меняются: веб зовёт только маршруты части `server`. Поэтому C1 и C2 не нарисованы.

#### C3 · Components: web — карточка и форма

```mermaid
---
title: "C3 · Components — web, карточка и форма расписания"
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
    @keyframes lit_wsc{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_wsc{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Открыть» в карточке"])
    subgraph webbox["web"]
        tofeed["settledFeed<br/>вызов manage_schedule"]
        widgets["FEED_WIDGETS<br/>запись manage_schedule, card"]
        card["ScheduleCard<br/>имя, строка, «Открыть»"]
        tab["ScheduleTab<br/>вкладка панели"]
        form["ScheduleForm<br/>доступ, согласие, пояс"]
        sapi["schedulesApi"]
    end
    api["api"]
    tofeed --> widgets
    widgets -->|"рисует"| card
    entry --> card
    card -->|"открывает вкладку"| tab
    tab -->|"рисует"| form
    card -->|"читает при показе"| sapi
    form e1@-->|"сохранить"| sapi
    sapi e2@-->|"PUT расписания"| api
    tab e3@-->|"прочитать"| sapi
    sapi e4@-->|"GET расписания"| api
    api e5@-->|"ScheduleView"| sapi
    sapi e6@-->|"расписание"| tab
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_wsc 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_wsc 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_wsc 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_wsc 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_wsc 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_wsc 7.2s linear 6s infinite
    class entry entry
    class card new
    class widgets,form,sapi changed
    class tofeed,tab,api unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- **Карточка** — `CompactCard` в виде «Расписание» по schedule-card.md: значок часов, имя, строка через « · » и «Открыть» с именем «Открыть расписание «{название}»». Строку собирают пометка о снятом доступе, слово итога, `ruleLine` и `zoneLine` (`schedule-parts.tsx`, ими уже пользуется страница) и уровень доступа. Появление карточки фокус не двигает и не объявляется: итог называет ответ агента.
- **Вкладка** — `ScheduleTab` (`schedule-card.tsx`) читает расписание при открытии и после его изменения агентом (KD-2) и рисует `ScheduleForm` в режиме изменения. Фокус при открытии и возврат по Esc задаёт панель (feed-widgets UXRD, KD-7).
- **Страница и список** зовут ту же форму в окне `ScheduleDialog`: «Изменить» — в режиме изменения, «Новое расписание» — в пустом режиме создания (KD-5).

#### C3 · Components: web — поле сообщения

```mermaid
---
title: "C3 · Components — web, команды поля сообщения"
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
    @keyframes lit_wcp{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ «/» в пустом поле"])
    mention["1 · useAgentMention<br/>знаки @ и /"]
    commands["2 · команды<br/>общие с «+»"]
    seed["3 · composerSeed<br/>или текст поля"]
    field["4 · поле сообщения"]
    plus["ComposerActions<br/>«+» без «Запланировать»"]
    entry --> mention
    mention e1@-->|"выбор"| commands
    commands e2@-->|"текст или чип"| seed
    seed e3@-->|"в поле"| field
    plus --> commands
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_wcp 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_wcp 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_wcp 3.6s linear 2.4s infinite
    class entry entry
    class mention,commands,plus changed
    class seed,field unchanged
    class e1 w1
    class e2 w2
    class e3 w3
```

Текст, положенный через `composerSeed`, поле берёт готовым `useSeedText`.

### Runtime Flows

#### Flow 1: «Открыть» и сохранение во вкладке

**Starts when:** сотрудник нажал «Открыть» в карточке расписания, for AC-06.2, AC-06.3, AC-13.3

```mermaid
---
title: "Flow 1 · «Открыть» и сохранение во вкладке"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wsf1{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wsf1{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wsf1 14.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wsf1 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_wsf1 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wsf1 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_wsf1 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wsf1 14.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wsf1 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_wsf1 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_wsf1 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_wsf1 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_wsf1 14.4s linear 12s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_wsf1 14.4s linear 13.2s infinite}
---
sequenceDiagram
    participant Emp as сотрудник
    box web
        participant Card as ScheduleCard
        participant Tab as ScheduleTab
        participant Form as ScheduleForm
    end
    participant Api as api
    Emp->>Card: «Открыть»
    Card->>Tab: вкладка schedule
    Tab->>Api: GET /api/schedules/:id
    alt 404 SCHEDULE_NOT_FOUND
        Api-->>Tab: расписания нет
        Tab->>Emp: «Больше нет»
    else расписание есть
        Api-->>Tab: ScheduleView
        Tab->>Emp: форма с настройками
        Emp->>Form: «Сохранить»
        alt полный доступ без отметки
            Form-->>Emp: фокус на отметку, запроса нет
        else можно сохранить
            Form->>Api: PUT /api/schedules/:id с access и consent
            Api-->>Form: сохранённый ScheduleView
            Form-->>Emp: уведомление, сохранённые значения
        end
    end
```

После ответа `PUT` форма показывает уведомление, а вкладка остаётся открытой с сохранёнными значениями и пустой отметкой согласия (KD-2). Отказ `PUT` форма показывает у поля (прошедшее время, недоступный агент, удалённая беседа) или над кнопками общим текстом `failedText`. «Новое расписание» и «Изменить» на странице идут тем же путём от строки «Сохранить» в окне `ScheduleDialog`, которое после ответа закрывается; у нового расписания запрос — `POST`.

### Contract Definitions

Часть не отдаёт контрактов другим частям. Она берёт [контракт `server`](./design-server.md#contract-definitions) как есть; ниже — как веб показывает каждый его ответ.

- **Результат `manage_schedule`** — `success` ставит карточку на месте вызова (KD-1) и перечитывает открытую вкладку этого расписания (KD-2). Id и имя берутся из первой строки `Schedule <id>: <name>`, слово итога — из `args.action`, пометка о снятом доступе — из второй строки `Access: full -> read`. Первая строка не того вида оставляет строку вызова.
- **`GET /api/schedules/:id`** — строка карточки и форма во вкладке; 404 `SCHEDULE_NOT_FOUND` — «Расписание удалено» на карточке и «Больше нет» во вкладке; другая ошибка — карточка без строки, «Открыть» доступна.
- **`POST`, `PUT /api/schedules`** — тело с `access`, `consent` и `timeZone` из поля (KD-3, KD-4). 400 `VALIDATION_FAILED` показывается у поля или над кнопками.
- **`ScheduleView.access`** — строка карточки, линия строки списка и пара «Доступ»; **`conversation`** и **`lastRun.conversationId`** — ссылка строки списка (KD-7).

## Change Impact

| Файл | Что в нём от части |
|---|---|
| `features/schedules/schedule-card.tsx` | карточка и вкладка (KD-1, KD-2) |
| `features/shell/shell-slots.tsx` | запись `manage_schedule` в `FEED_WIDGETS` (KD-1) |
| `features/schedules/schedule-dialog.tsx` | поле «Доступ» с согласием в `ScheduleForm`; пустой режим создания (KD-3, KD-5) |
| `components/schedule-rule-field.tsx` | поле «Часовой пояс» (KD-4) |
| `features/schedules/schedules-screen.tsx`, `schedule-screen.tsx` | строка списка, «Новое расписание», пустой список; пара «Доступ» (KD-7) |
| `features/chat/thread/agent-mention.tsx`, `composer-actions.tsx` | знак `/` и общие команды (KD-6) |
| `lib/api/schedules-api.ts` | тело с `access`, `consent` и `timeZone` |
| `i18n/translations/{en,ru}/schedules.json`, `chat.json`, `tools.json` | MC-1 – MC-4; подписи `manage_schedule` и `list_schedules` |
| `test/msw-server.ts`, `test/int/schedules-search-memory-schedules.int.test.tsx` | по [Test Strategy](#test-strategy) |

## Test Strategy

Только то, где ошибка даст полный доступ без согласия или откроет не то расписание.

- **Окно: согласие** — окно с MSW на `POST /api/schedules`. При «Полный доступ» без отметки нажатие «Создать расписание» не шлёт запрос и ставит фокус на отметку. С отметкой тело несёт `access: full` и `consent: true`. После «Только чтение» отметки нет, а тело несёт `access: read` без `consent`. У расписания с `full` окно открывается с пустой отметкой. Ловит обход согласия в интерфейсе. AC-13.3, AC-13.4, AC-04.3.
- **Карточка: вкладка** — лента с двумя успешными вызовами одного расписания и MSW на `GET /api/schedules/s-1`: «Открыть» открывает форму `s-1` вкладкой панели, и обе карточки выбирают одну вкладку. Ловит окно вместо вкладки и две вкладки одного расписания. AC-06.2. Тест — в int-тестах feed-widgets (FR-09).
- **Карточка: удалено** — `GET` отвечает 404 при показе: строка «Расписание удалено», «Открыть» открывает. Ловит удалённое расписание, показанное живым. AC-06.3.

### Проверка в браузере

jsdom не показывает раскладку, фокус и переходы, поэтому экраны проверяют на `next build && next start` против настоящего API по навыку `browser-check`, на 1280 px, 900 px и 360 px в обоих режимах.

| Сценарий | Шаги | Что должно быть видно |
|---|---|---|
| Создано словами | Написать «каждый будний день в 9 присылай сводку инцидентов» | На месте вызова карточка: имя, «По будням в 09:00 · {пояс} (UTC…) · Только чтение», «Открыть»; в Network один `GET /api/schedules/…` |
| Пауза и удаление словами | «поставь сводку на паузу», затем «удали сводку» | «На паузе · …» с «Открыть»; у карточки удаления и у прежних карточек после перезагрузки — имя и «Расписание удалено»; «Открыть» открывает вкладку «Больше нет» |
| Снятый полный доступ | Дать расписанию «Полный доступ» в окне, затем написать «перенеси сводку на 10:00» | Карточка с «Только чтение» и пометкой о снятом доступе; в результате вызова вторая строка `Access: full -> read` |
| «Открыть» | Нажать «Открыть», сменить время, «Сохранить»; Esc на ряду вкладок | Вкладка с формой, фокус на её таблетке; после сохранения вкладка показывает новое время; Esc возвращает фокус на «Открыть» |
| Согласие | В окне выбрать «Полный доступ», нажать «Сохранить»; отметить; сохранить | Кнопка приглушена, фокус на отметке, запроса нет; с отметкой `PUT` с `consent: true`; страница показывает «Полный доступ» |
| Часовой пояс | В окне найти «Novosibirsk», выбрать, сохранить | Предпросмотр в новом поясе; в теле `timeZone: Asia/Novosibirsk`; у нового расписания поле начинается с пояса браузера |
| Список `/` | В пустом поле набрать `/`, затем «запл», выбрать; повторить с чипом агента; выбрать «Создать агента в чате» | Список «Команды» над полем; «Запланируй: » в поле, курсор в конце, чип на месте, ничего не отправлено; шаблон как у «+»; у сотрудника без права проверки строки нет |
| Без входов окна | Открыть «+» в беседе с сообщениями | Нет пункта «Запланировать» |
| Список «Расписания» | Щёлкнуть строки расписаний «эта беседа», «новая беседа» после срабатывания и без срабатываний; «Подробнее»; «Новое расписание» | Открыта беседа расписания, беседа последнего срабатывания, страница расписания; «Подробнее» ведёт на страницу; окно пустое, один пункт ответа |
| Ширина | Карточка, окно с согласием и поясом, список `/`, список «Расписания» на 360 px | Карточка во всю ширину ленты, «Открыть» справа 44 px; окно во весь экран с видимыми кнопками; отметка 44 × 44; без горизонтальной прокрутки |

## Security Considerations

- **Согласие**: `consent: true` окно ставит только при `full` с отметкой (KD-3); сервер всё равно отклоняет `full` без него.
- **Input Validation**: имя расписания из результата и инструкцию веб выводит как текст, без разметки.
- **Sensitive Data Handling**: лог веба не пишет инструкцию расписания — только id расписания, действие, исход запроса и время.

## Risks and Mitigation

- **Каждая карточка в ленте читает своё расписание** — беседа с десятком карточек делает десяток `GET` при показе. Чтение одно на карточку и маленькое; общий кэш — если это станет заметно.
- **Первая строка результата сменит вид** — карточки нет, вместо неё остаётся строка вызова (Contract Definitions).

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-28 | Первая версия |
| 2.0 | 2026-11-28 | PRD v1.2, UXRD v1.2, `server` v1.2: инструмент действует сразу; карточка-итог под блоком вызова с «Открыть»; окно остаётся со страницей, доступ, согласие и поле пояса; строка списка ведёт в беседу |
| 2.1 | 2026-12-06 | Чистка от устаревших описаний |
| 2.2 | 2026-12-12 | Фича chat-library: список `/` — `TriggerPopover` библиотеки рядом со списком `@` (KD-6); карточка расписания — запись реестра `manage_schedule` по имени инструмента (KD-1) |
| 2.3 | 2026-12-22 | Открытая вкладка перечитывает расписание после успешного `manage_schedule` о нём; если перечитать не удалось, «Сохранить» недоступна (KD-2) |
| 2.4 | 2026-12-23 | Строка причины в списке, когда последнее срабатывание отказано (KD-7) |
| 2.5 | 2026-12-23 | По коду: вызов `manage_schedule` в ленту ставит `settledFeed` (C3) |
| 2.6 | 2026-12-29 | По коду: у расписания с беседой закрытого проекта нет пункта ответа в неё |
| 2.7 | 2026-12-30 | По коду: карточки решения лежат по видам, отказ формы расписания — общим `failedText` |
