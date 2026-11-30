# Экраны плагинов — Design Document — web

**Status:** На утверждении · **Date:** 2026-11-29 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-plugins.md](./design-plugins.md#contract-definitions)

## Snapshot

**Overview.** Сервер уже умеет плагины: запись вида `plugin`, её версия — выпуск, откат, включение сотрудником и «Поделиться» только у плагина. Эта часть даёт им экраны в существующей библиотеке веба. Плагин — ещё одна строка списка библиотеки с переключателем, а его страница открывается по адресу любой записи `/library/<id>`: ведущему и администратору она даёт состав, серверы, выпуск, откат и окно «Поделиться», получателю — чтение и тот же переключатель. Запись плагина ведущий правит существующим редактором записи, а в панели администратора вкладки «Открытые ролям» и «Запреты» сменяет вкладка «Плагины». «Поделиться» у скиллов и агентов, вкладки общих записей и запретов и их код удаляются.

- **Не меняется**: маршрутизация оболочки (`parseShellRoute` для библиотеки), стор списка `libraryIndex`, клиент `apiRequest`, редактор скилла, поле «Скиллы» и меню «+» из части `skills`.
- **Главный риск**: ведущий без права администратора отправит в «Поделиться» изменённые роли или «все»; сервер ответит 403 `ADMIN_REQUIRED`, и держатели не сохранятся. Окно ведущего отправляет роли и «все» такими, какими их прочитало (KD-6).
- **Открытые вопросы**: нет; неясное решено простейшим вариантом (раздел [Open Questions](#open-questions)).

### Key Decisions

#### KD-1: Плагин и запись плагина открывает та же страница записи; ветку выбирает `RecordPage`

`RecordPage` уже читает запись по id и выбирает экран: редактор своей записи или просмотр чужой. Он получает ещё две ветки по полям ответа `GET /api/library/:id`. Запись вида `plugin` открывает новую страницу плагина `PluginPage` — ведущему (`canEdit`) в виде ведущего, остальным в виде получателя. Запись с `plugin` и `canEdit` открывает существующий `RecordEditor` или `DeepAgentCard` в варианте «В плагине». Запись плагина без `canEdit` — существующий просмотр `RecordView`, только для чтения.

Нового адреса нет: `/library/<id>` уже разбирает `parseShellRoute`, и UXRD KD-1 ставит плагин на адрес любой записи. Страница плагина — новый компонент: `RecordEditor` и `DefinitionView` описывают одну запись с инструкцией, а у плагина состав, серверы, выпуск и версии ([plugin-record.md](../../design-system/components/plugin-record.md), Purpose).

#### KD-2: Выпуск отправляет основу плагина; отдельного сохранения имени нет

Сервер принимает имя, описание и серверы плагина только в теле выпуска `PUT /api/library/:id` ([design-plugins.md](./design-plugins.md), KD-4). Поэтому поля «Имя», «Описание» и список серверов, добавленных вручную, — несохранённая форма страницы, а кнопка «Выпустить версию {N}» отправляет её вместе с номером активной версии. Панели сохранения у плагина нет. Кнопка доступна, когда в составе есть отметка черновика или форма отличается от сохранённого плагина; иначе она недоступна с причиной MC-15. Несохранённую форму сторожит существующий `leaveGuard`, как у редактора записи.

- Расхождение с UXRD PL-02 и PL-05: имя, описание и серверы не сохраняются отдельно от выпуска, переименовать плагин без выпуска нельзя.

#### KD-3: Страница плагина держит запись в `useResource` и перечитывает её после каждого действия

Состав, отметки черновика, серверы и версии приходят полем `composition` ответа `GET /api/library/:id` ([design-plugins.md](./design-plugins.md#contract-definitions), «Состав плагина»). Страница читает его при открытии и после каждого своего действия — выпуска, отката, «Убрать», «Вернуть», добавления копии, «Поделиться» — зовёт `reload()` ([read-on-open.md](../../code-system/patterns/read-on-open.md)). Число невыпущенных правок — число строк состава с отметкой `draft`, номер следующего выпуска — наибольший номер в `versions` плюс один, цель отката — наибольший номер ниже активного. Действия, которые меняют список доступного или строки библиотеки — выпуск, откат, включение, создание и удаление плагина, добавление копии, — перечитывают ещё и `libraryIndex`.

#### KD-4: Группы библиотеки строятся из одного `libraryIndex`; имя записи плагина показывается без префикса

`groupsOf` в `LibraryScreen` раскладывает строки списка по полям строки: «Мои» — `mine`, без `plugin` и не вид `plugin`; «Плагины» — вид `plugin`; группа каждого включённого плагина — строки с `plugin`, по `plugin.id`; «Встроенные» — строки без автора. Группы «От коллег» и «От компании» уходят. Группу плагина можно свернуть; положение живёт в состоянии экрана.

В списке получателя имя записи плагина составное — `плагин:имя` ([design-plugins.md](./design-plugins.md), KD-3). Показ имени уже идёт через одну функцию `builtinName`; она же отрезает префикс `{plugin.name}:` у строки с `plugin`, а источник «плагин {имя}» добавляет подпись записи. Сравнение имён (`recordNamed`, `nameWinner`) берёт полное имя, как сервер.

#### KD-5: Переключатель плагина — существующий `SavingSwitch`; выключение сначала смотрит расписания

Строка плагина и шапка его страницы ставят `SavingSwitch` из панели: он уже сохраняет сразу, держит положение до ответа, возвращает его при отказе и вместо сохранения зовёт `confirmOff`, когда тот задан. Включение — сохранение самого переключателя: `PUT /api/library/:id/enabled`, уведомление MC-11 и перечитывание `libraryIndex`, поэтому группа плагина и меню «+» меняются без перезагрузки (AC-24.2). Выключение всегда идёт через `confirmOff`, то есть функцией выключения плагина, которую держит страница плагина и берут строка и шапка. Функция читает `GET /api/schedules` и оставляет расписания, чей агент — запись из состава плагина. Есть такие — окно OF-01 со списком имён, нет — выключение сразу (AC-27.1). Отказ чтения расписаний или выключения функция показывает строкой Caption `--destructive` под переключателем, и плагин остаётся включённым.

Переключатель стоит у плагина, который есть в `libraryIndex`: `GET /api/library` отдаёт только плагины, которые смотрящий видит как владелец или держатель. Администратор на чужом плагине переключателя не видит — у него маршрут включения ответил бы 404.

#### KD-6: Окно «Поделиться» перестраивается под плагин: вариант ведущего и вариант администратора

`ShareDialog` остаётся одним компонентом с вариантом `lead` или `admin` и маршрутом `PUT /api/library/:id/audience` с телом `{ everyone, roleIds, userIds }`. Основа — нынешний вариант администратора: поиск держателей `HolderSearch` и строки держателей. Администратор ищет роли (`adminApi.roles.list`) и сотрудников (`adminApi.users.list`); роль «Все сотрудники» стоит в поиске ролей, её строка — это `everyone: true`. Ведущий ищет только сотрудников тем же `adminApi.users.list`, который сервер открыл праву «вести плагины». Роли и «все», выбранные администратором, он видит строками «выбрал администратор» без «✕», а окно отправляет их ровно такими, какими их прочитало. Выбор способа получения, поле ролей сотрудника и переключатель «все / выбранные» удаляются.

- Расхождение с UXRD SH-01 и AC-23.2: у держателя в окне нет отметки недоступных серверов — ведущий и администратор чужих прав не видят ([design-plugins.md](./design-plugins.md), Out of scope). Получатель видит своё недоступное на строке и странице плагина через `missingRights`.

#### KD-7: Кандидатов полей «Может запускать» и «Скиллы» даёт редактор, а не поле

`AgentsField` сейчас сам читает `libraryIndex` и предлагает записи вида поля. В записи плагина кандидаты другие: записи этого плагина в их активных версиях и встроенные (AC-10.5), а записей плагина в списке ведущего нет, пока он плагин не включил. Поэтому поле получает список кандидатов параметром. Редактор личной записи даёт строки `libraryIndex`, как сейчас; редактор записи плагина — строки состава плагина без отметки `removed`, прочитанные по `plugin.id`, и встроенные строки `libraryIndex`. Тот же список получает выбор скиллов на карточке глубокого агента плагина (UXRD PR-02).

#### KD-8: Звено плагина в шапке — список родителей `PageHeader`

Шапка записи плагина — «Библиотека / {плагин} / {имя}» ([record-editor.md](../../design-system/components/record-editor.md), часть 2). `PageHeader` принимает одного родителя; он получает список родителей, и нынешние вызовы передают одно звено. Одно звено вместо двух потеряло бы либо ссылку на плагин, где стоит выпуск, либо ссылку на библиотеку.

#### KD-9: Панель — вкладки «Встроенные» и «Плагины» над одним чтением; строка плагина ведёт в библиотеку

`GET /api/admin/library/system` отдаёт встроенные записи и все плагины ([design-plugins.md](./design-plugins.md), KD-8). Раздел панели читает его так же, как сейчас, а вкладки делят строки по `kind`: `LIBRARY_TABS` становится `system` и `plugins`. Строка плагина ведёт на страницу плагина в библиотеке (`recordPath`), где администратор делает всё, что ведущий (UXRD KD-7). Создание и удаление системных записей, колонка «Видят», страница записи сотрудника и вкладки «Открытые ролям» и «Запреты» удаляются вместе с их маршрутами.

#### KD-10: Права в интерфейсе — флаги записи и право сессии

Кнопки ведущего стоят по флагам ответа: правка, выпуск, откат, состав и серверы — `canEdit`; «Кто видит» — `canShare`; «Удалить плагин» — `canDelete`. «Новый плагин» и «Добавить в плагин» — по праву сессии `managePlugins` или `isAdmin` из общего значения `CurrentUser`; «Добавить в плагин» у личной записи ещё и только при плагине, который смотрящий ведёт (строка вида `plugin` с `canEdit` в `libraryIndex`). Проверку делает сервер ([design-plugins.md](./design-plugins.md), KD-7, KD-8); веб только не показывает лишнего.

## Terms

- **Ведущий, выпуск, черновик, держатель, включённый плагин** — как в [design-plugins.md](./design-plugins.md#terms).
- **Основа плагина** — имя, описание и серверы, добавленные вручную: то, что ведущий правит в форме страницы и отправляет выпуском.
- **Состав** — строки `composition.records`: записи плагина по видам с отметкой черновика.
- **Отметка черновика** — поле `draft` строки состава: `changed` — «есть невыпущенные правки», `new` — «не выпущена», `removed` — «будет убрана при выпуске».

## Part

- **Covers**: PRD FR-22 – FR-27.
- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (записи и видимость; веб только не показывает, проверяет сервер).

**Out of scope**

- Редактор скилла, поле «Скиллы», окно скиллов глубокого агента, меню «+» и фишка скилла — часть `skills` ([design-skills.md](./design-skills.md)); эта часть меняет у них только кандидатов в записи плагина (KD-7) и подпись источника.
- Карточка глубокого агента и её обучение — как есть; у записи плагина она получает звено плагина и не показывает «Доработать в чате» (AC-10.6).
- Ведущий и администратор не видят, к каким серверам у держателя нет доступа (KD-6).
- Расписания и задачи трекера на агента плагина не меняются; окно OF-01 только называет расписания.
- Предупреждение о выпавших ссылках копии (MC-18) стоит под строкой состава, только когда копию добавили со страницы плагина. Из меню личной записи тот же текст приходит строкой уведомления MC-25.
- Добавить вручную можно только сервер, который ведущий сам может использовать (`GET /api/library/choices`); сервер реестра без его права в поиске не стоит.

**Constraints**

- Весь текст — в каталогах `library.json`, `admin.json`, `errors.json` на обоих языках, тексты UXRD MC-9 – MC-29 ([interface-text.md](../../code-system/patterns/interface-text.md)).
- Запросы — только функции `libraryApi`, `adminApi`, `schedulesApi` поверх `apiRequest` ([web-api-client.md](../../code-system/patterns/web-api-client.md)); типы и схемы — из `@overture-os/contracts`.
- Удаляемое уходит в том же изменении вместе с тестами и ключами каталогов ([Что удаляется](#что-удаляется)).
- Тесты в шагах сборки не пишутся; перечень критичных — [Тесты](#тесты).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `RecordPage` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | ветки плагина и записи плагина (KD-1); адресов не прибавляется |
| `PluginPage` (`components/library/plugin-page.tsx`) | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | пробовали `RecordEditor`, `RecordView`, `DefinitionView`: все три — одна запись с инструкцией, а у плагина состав, серверы, выпуск и версии (KD-1) |
| окна «Новый плагин» и «Добавить в плагин» (`components/library/plugin-dialogs.tsx`) | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | пробовали `useCopyRecord` — он копирует данную запись себе и не выбирает ни запись, ни плагин; `RoleNameDialog` — диалог роли на клиенте панели |
| `libraryIndex` | [shell-store.md](../../code-system/patterns/shell-store.md) | reused | группы, переключатель и меню «+» читают его; действия зовут `refresh()` |
| `LibraryScreen`, `groupsOf` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | «Мои», «Плагины», группы плагинов, «Встроенные» (KD-4) |
| `LibraryRow` | — | extended | вариант «Плагин» с переключателем и составом; «Добавить в плагин»; без «Поделиться» и запретов |
| `RecordLabel`, `builtinName` | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | источник «моя», «плагин {имя}», «встроенная», «ведёт {имя}»; без аудитории; имя без префикса плагина |
| `SavingSwitch` | — | reused | переключатель плагина с `confirmOff` (KD-5) |
| `ConfirmDialog`, `DeleteRecordDialog` | — | reused | откат, «Убрать из плагина», выключение с расписаниями; удаление плагина с текстом MC-24 |
| `ShareDialog` | — | extended | варианты `lead` и `admin` над поиском держателей (KD-6) |
| `RecordEditor`, `EditorHeaderActions`, `SavePanel`, `DeepAgentCard` | — | extended | вариант «В плагине»: звено плагина, подсказка MC-23, следующий шаг «К плагину»; без «Кто видит» и запретов |
| `AgentsField` | — | extended | кандидаты параметром (KD-7) |
| `PageHeader` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | список родителей (KD-8) |
| `recipientNote`, `RecipientNote` в `DefinitionView` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | пояснение получателю — о плагине и его ведущем (MC-22), а не о ролях |
| `libraryApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | откат, возврат, включение, копия в плагин; новое тело «Поделиться» |
| `adminApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | `managePlugins` в правке роли; удалены маршруты общих записей, запретов, создания и удаления системных записей |
| `describeLibraryError`, `recordAction` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | тексты отказов плагина по месту; действия `release`, `rollback`, `restore`, `enable` в логе |
| `LibrarySection` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | вкладки «Встроенные» и «Плагины» (KD-9) |
| `RolePage` | — | extended | четвёртый переключатель «Вести плагины» рядом с правами обучать |

## Acceptance Criteria

### FR-22: Плагин в библиотеке ведущего

- Из PRD: AC-22.1, AC-22.2, AC-22.3, AC-22.4.
- Кнопка «Выпустить версию {N}» недоступна с причиной MC-15, пока в составе нет отметки черновика, а форма основы совпадает с сохранённым плагином.
- После выпуска и отката номер активной версии на странице меняется без перезагрузки, фокус стоит на строке «Активна версия {N}».
- Отказ сервера в действии ведущего показывает ошибку формы над блоком выпуска, занятое имя — ошибку поля «Имя» (MC-26); страница перечитывает плагин.

### FR-23: «Поделиться» у плагина

- Из PRD: AC-23.1. AC-23.2 не строится (KD-6).
- В окне ведущего нет поиска ролей, у ролей и «Все сотрудники» нет «✕», а сохранение отправляет их такими, какими прочитало.

### FR-24: Плагины у сотрудника

- Из PRD: AC-24.1, AC-24.2.
- Пока плагин выключен, имена записей на его странице — текст; после включения — ссылки.

### FR-25: Библиотека без «Поделиться» у скиллов и агентов

- Из PRD: AC-25.1, AC-25.2, AC-25.3.
- Ни в строке, ни в редакторе, ни на карточке глубокого агента личной записи нет «Поделиться» и «Кто видит».

### FR-26: Право в редакторе роли

- Из PRD: AC-26.1.

### FR-27: Что перестанет работать при выключении

- Из PRD: AC-27.1. Выключение плагина без расписаний на его агентов проходит без окна.

## Design

### Как устроено сейчас

```mermaid
---
title: "Сейчас: библиотека и общие записи"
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
---
flowchart TB
    main["MainView<br/>вид library"]
    screen["LibraryScreen<br/>Мои, От коллег, От компании"]
    row["LibraryRow"]
    page["RecordPage"]
    editor["RecordEditor и DeepAgentCard<br/>кнопка «Кто видит»"]
    view["RecordView<br/>чужая запись"]
    share["ShareDialog<br/>роли сотрудника, роли компании"]
    panel["LibrarySection панели<br/>Системные, Открытые ролям, Запреты"]
    main --> screen
    main --> page
    screen --> row
    page --> editor
    page --> view
    row --> share
    editor --> share
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class main,screen,row,page,editor,view,share,panel unchanged
```

Библиотека и страница записи читают один список `libraryIndex` и запись по id. Своей записью сотрудник делится с ролями из строки и из редактора, администратор открывает системные записи кому угодно и закрывает чужие в панели.

### Куда встаёт изменение

```mermaid
---
title: "После: плагин на тех же экранах"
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
---
flowchart TB
    main["MainView<br/>вид library"]
    screen["LibraryScreen<br/>Мои, Плагины, группы, Встроенные"]
    row["LibraryRow<br/>строка плагина, переключатель"]
    page["RecordPage<br/>ветка по виду"]
    plugin["PluginPage<br/>состав, выпуск, откат, версии"]
    editor["RecordEditor и DeepAgentCard<br/>вариант «В плагине»"]
    view["RecordView<br/>запись плагина у получателя"]
    dialogs["окна плагина<br/>новый, добавить в плагин"]
    share["ShareDialog<br/>только плагин"]
    main --> screen
    main --> page
    screen --> row
    screen --> dialogs
    page --> plugin
    page --> editor
    page --> view
    plugin --> dialogs
    plugin --> share
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class plugin,dialogs new
    class screen,row,page,editor,view,share changed
    class main unchanged
```

`ShareDialog` вызывает только страница плагина. Окно «Добавить в плагин» открывают страница плагина (выбор своей записи) и меню своей записи в строке и в редакторе (выбор плагина). Панель администратора меняется отдельно: `LibrarySection` получает вкладки «Встроенные» и «Плагины», а `RolePage` — переключатель права.

### Architecture (C1–C4)

C1 и C2 не меняются: браузер, `web` и `api`. Меняются компоненты `web`.

#### C3 · Components: web

**web — выпуск плагина**

```mermaid
---
title: "C3 · Components — web, выпуск плагина"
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
    @keyframes lit_pw3{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pw3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ведущий жмёт «Выпустить версию 4»"])
    subgraph webbox["web"]
        page["1 · PluginPage<br/>форма основы, состав"]
        lib["2 · libraryApi<br/>PUT записи"]
        core["3 · apiRequest"]
        index["libraryIndex<br/>список библиотеки"]
    end
    api(["api"])
    entry --> page
    page e1@-->|"имя, описание, серверы, version"| lib
    lib e2@-->|"путь и схема"| core
    core e3@-->|"PUT /api/library/:id"| api
    api e4@-->|"плагин, активна 4"| core
    core e5@-->|"разобрано схемой"| page
    page e6@-->|"refresh"| index
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pw3 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pw3 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_pw3 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw3 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw3 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw3 7.2s linear 6s infinite
    class entry entry
    class page new
    class lib changed
    class core,index,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`PluginPage` держит запись плагина в `useResource` и форму основы в своём состоянии. Выпуск идёт через `recordAction` с действием `release`, как сохранение записи, поэтому лог и разбор отказа общие. После ответа страница перечитывает себя и `libraryIndex`; откат, «Убрать», «Вернуть» и копия идут тем же путём своими функциями `libraryApi`.

**web — библиотека и переключатель**

```mermaid
---
title: "C3 · Components — web, включение плагина"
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
    @keyframes lit_pw4{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pw4{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник включает плагин"])
    subgraph webbox["web"]
        row["1 · LibraryRow<br/>SavingSwitch"]
        lib["2 · libraryApi<br/>PUT enabled"]
        index["3 · libraryIndex<br/>перечитать список"]
        screen["4 · LibraryScreen<br/>группа плагина"]
        menu["5 · меню «+»<br/>записи плагина"]
    end
    api(["api"])
    entry --> row
    row e1@-->|"enabled true"| lib
    lib e2@-->|"PUT /api/library/:id/enabled"| api
    row e3@-->|"refresh"| index
    index e4@-->|"GET /api/library"| api
    index e5@-->|"строки плагина"| screen
    index e6@-->|"строки плагина"| menu
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pw4 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pw4 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw4 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw4 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw4 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_pw4 7.2s linear 6s infinite
    class entry entry
    class row,lib,screen changed
    class index,menu,api unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Меню «+» читает тот же `libraryIndex`, поэтому записи плагина появляются в нём после перечитывания без своего кода. В беседе они работают со следующего сообщения: список доступного строит сервер на каждом шаге.

#### Что на каждом экране

| Экран | Компонент | Что меняется |
|---|---|---|
| Библиотека, LB-10 – LB-13 | `LibraryScreen`, `LibraryRow`, `RecordLabel` | группы по KD-4; строка плагина — иконка `Package`, подпись «ведёт {имя}» или «ведёте вы» и «версия {N}», состав из `composition` (число записей по видам и серверы), пометка недоступных серверов из `missingRights`, `SavingSwitch`; меню плагина — «Открыть», у ведущего ещё «Удалить плагин»; меню своей записи — «Добавить в плагин» по KD-10; «Новый плагин» у заголовка «Плагины» |
| Страница плагина у ведущего, PL-01 – PL-06 | `PluginPage` | шапка с «Кто видит: …» (`canShare`), переключателем (KD-5) и меню «⋯» с удалением; форма основы; блок выпуска с кнопками выпуска и отката; состав по видам с метками черновика, «Открыть» или «Открыть карточку» и меню «Убрать из плагина» или «Вернуть в плагин»; серверы со строкой «нужна агенту «{имя}»» и «✕» у добавленных вручную; версии — последние пять и «Показать все» |
| Страница плагина у получателя, PL-07 | `PluginPage` | шапка с переключателем, пояснение MC-22 частью `RecipientNote` определения записи, описание, записи по видам — ссылки только у включённого плагина, серверы с меткой «у вас недоступна» |
| Окно «Новый плагин», NP-01 | `plugin-dialogs.tsx` | «Имя», «Описание», `POST /api/library` вида `plugin`, переход на страницу нового плагина |
| Окно «Добавить в плагин», AP-01 | `plugin-dialogs.tsx` | со страницы плагина — поиск своих записей (`mine`, без `plugin`, не плагины); из меню записи — поиск плагинов, которые смотрящий ведёт; `POST /api/library/:id/copy` с `pluginId` |
| Запись плагина у ведущего, PE-01 | `RecordEditor`, `DeepAgentCard` | звено плагина (KD-8), подсказка MC-23 вместо подсказки о запуске, кандидаты по KD-7, следующий шаг «К плагину «{плагин}»» вместо «Использовать в чате»; у карточки нет «Доработать в чате» |
| Запись плагина у получателя, PE-02 | `RecordView` | пояснение MC-22, подпись «плагин {имя}», «Использовать в чате» по существующему правилу, «Скопировать себе» |
| Окно «Поделиться», SH-01 | `ShareDialog` | варианты KD-6 |
| Панель, AD-01, AD-02 | `LibrarySection`, `RolePage` | вкладки KD-9: «Встроенные» без колонки «Видят», «Создать» и «Удалить»; «Плагины» — колонки «Плагин», «Ведёт», «Версия», «Кто видит»; переключатель «Вести плагины» |

Текст «Кто видит: …» строят из `audience` одной функцией — для кнопки шапки и для колонки панели (MC-21).

### Runtime Flows

#### Flow 1: Выпуск и откат

**Starts when:** ведущий жмёт «Выпустить версию {N}», а потом «Откатить к версии {N}», for AC-22.2, AC-22.3

```mermaid
---
title: "Flow 1 · выпуск и откат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf1{0%,6.43%{stroke:#991b1b;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf1{0%,6.43%{stroke:#1d4ed8;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf1 16.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wf1 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_wf1 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wf1 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_wf1 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf1 16.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf1 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_wf1 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf1 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_wf1 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_wf1 16.8s linear 12s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_wf1 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_wf1 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i16'],.messageLine1[data-id='i16']{animation:litr_wf1 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor Lead as ведущий
    box web
        participant Page as PluginPage
    end
    participant Api as api
    Lead->>Page: «Выпустить версию 4»
    Page->>Api: PUT плагина, version 3, основа
    alt отказ
        Api-->>Page: 403, 409 или 422 с причиной
        Page->>Api: GET плагина заново
        Api-->>Page: плагин как сохранён
        Page-->>Lead: ошибка над блоком или у поля «Имя»
    else выпущено
        Api-->>Page: плагин, активна версия 4
        Page->>Api: GET плагина и GET списка библиотеки
        Api-->>Page: состав без черновика
        Page-->>Lead: MC-16, фокус на «Активна версия 4»
    end
    Lead->>Page: «Откатить к версии 3» и подтверждение
    Page->>Api: POST rollback, version 4
    Api-->>Page: плагин, активна версия 3
    Page-->>Lead: «Активна версия 3»
```

Пока идёт запрос, обе кнопки блока недоступны, а нажатая показывает `LoaderCircle`. 409 `RECORD_VERSION_CONFLICT` значит, что версию уже сменили в другом окне: форма основы остаётся, а состав и номер приходят перечитанными. Откат после успеха перечитывает страницу и `libraryIndex` так же, как выпуск.

#### Flow 2: Выключение плагина с расписаниями

**Starts when:** сотрудник переводит переключатель включённого плагина в «Выключен», for AC-24.2, AC-27.1

```mermaid
---
title: "Flow 2 · выключение с расписаниями"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf2{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf2{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf2 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_wf2 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_wf2 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wf2 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_wf2 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_wf2 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf2 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_wf2 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf2 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_wf2 12s linear 10.8s infinite}
---
sequenceDiagram
    actor User as сотрудник
    box web
        participant Row as выключение плагина
    end
    participant Api as api
    User->>Row: «Выключен»
    Row->>Api: GET /api/schedules
    Api-->>Row: расписания сотрудника
    alt есть расписания на агентов состава
        Row-->>User: окно OF-01 с именами
        User->>Row: «Выключить»
    end
    Row->>Api: PUT enabled false
    Api-->>Row: enabled false
    Row->>Api: GET /api/library
    Api-->>Row: список без записей плагина
    Row-->>User: MC-11, группа плагина ушла
```

«Отмена» или Esc в OF-01 оставляют плагин включённым, запроса нет. Если чтение расписаний или `PUT …/enabled` получили отказ, `PUT` не уходит или не меняет ничего: плагин остаётся включённым, причина стоит под переключателем, а отказ пишется в лог. Отказ включения возвращает переключатель сам `SavingSwitch`.

#### Flow 3: Копия своей записи в плагин

**Starts when:** ведущий выбирает свою запись в окне «Добавить в плагин» на странице плагина, for AC-22.2, AC-25.3

```mermaid
---
title: "Flow 3 · копия в плагин"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf3{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf3{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf3 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wf3 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_wf3 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wf3 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf3 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_wf3 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf3 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_wf3 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf3 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor Lead as ведущий
    box web
        participant Dialog as окно AP-01
        participant Page as PluginPage
    end
    participant Api as api
    Lead->>Dialog: своя запись, «Добавить»
    Dialog->>Api: POST copy, pluginId, language
    alt имя занято в плагине
        Api-->>Dialog: 409 RECORD_NAME_TAKEN
        Dialog-->>Lead: ошибка поля MC-25
    else копия создана
        Api-->>Dialog: копия, removedAgents, removedSkills
        Dialog->>Page: id копии и выпавшие ссылки
        Page->>Api: GET плагина
        Api-->>Page: состав с новой строкой «не выпущена»
        Page->>Lead: MC-25, фокус на новой строке, MC-18 под ней
    end
```

Имена выпавших агентов и скиллов страница берёт из `libraryIndex` по id. Id, которого там нет (запись, которую ведущий не видит, или удалённый скилл), в список MC-18 не входит; не осталось ни одного имени — MC-18 не показывается. Предупреждение MC-18 живёт в состоянии страницы, пока она открыта или пока ведущий не открыл копию в редакторе.

### Contract Definitions

Маршруты, поля и коды отказа — [design-plugins.md](./design-plugins.md#contract-definitions); эта часть их потребляет и не меняет. Ниже — функции клиента веба и то, как отказ доходит до человека.

**Функции клиента**

- `libraryApi.save` и `libraryApi.create` принимают тело плагина из `UpdateRecordBodySchema` и `CreateRecordBodySchema` контракта.
- `libraryApi.rollback(id, version)` — `POST /api/library/:id/rollback`, ответ `RecordDetail`.
- `libraryApi.restore(id)` — `POST /api/library/:id/restore`, ответ `RecordDetail` записи.
- `libraryApi.setEnabled(id, enabled)` — `PUT /api/library/:id/enabled`, ответ `{ enabled }`.
- `libraryApi.copyToPlugin(id, pluginId, language)` — `POST /api/library/:id/copy` с `pluginId`, ответ `CopyResult`. Копия себе остаётся отдельной функцией `copy`.
- `libraryApi.saveAudience(id, body)` — тело `{ everyone, roleIds, userIds }`.
- `adminApi.roles.update` — тело с `managePlugins`.

**Как отказ доходит до человека** — `describeLibraryError` по месту:

| Отказ | Где | Что видно |
|---|---|---|
| 409 `RECORD_NAME_TAKEN` | NP-01; форма основы при выпуске | ошибка поля «Имя», MC-26 |
| 409 `RECORD_NAME_TAKEN` | AP-01 | ошибка поля, MC-25 |
| 409 `RECORD_VERSION_CONFLICT` | блок выпуска | ошибка формы с существующим текстом конфликта записи; страница перечитана |
| 403 `RECORD_READ_ONLY`, 422 `RECORD_REJECTED` | блок выпуска, строка состава, окна | ошибка формы с причиной; страница перечитана |
| 404 `RECORD_NOT_FOUND` | страница плагина и записи | экран «Не найдено» (`ThreadNotice`, как сейчас) |
| 404 при включении | переключатель | причина под переключателем, положение вернулось |
| 403 `ADMIN_REQUIRED`, 422 `holder_not_found` | окно «Поделиться» | ошибка формы; выбор остаётся |

Каждое действие идёт через `recordAction`, который пишет в лог действие, id записи, вид и версию, исход и код ([web-api-client.md](../../code-system/patterns/web-api-client.md), «Лог»); тексты записей в лог не попадают.

### State Transitions and Invariants

**Invariants**

- Окно «Поделиться» ведущего отправляет `everyone` и `roleIds` такими, какими их отдал сервер при открытии окна.
- Страница плагина не склеивает ответ действия с прочитанными данными: после каждого действия она перечитывает плагин (KD-3).
- Получатель не видит кнопок ведущего: их условие — флаги `canEdit`, `canShare`, `canDelete`, которые сервер отдаёт только тому, кто ведёт плагин.

### Что удаляется

Пути — от `apps/web/src`.

- **Файл целиком**: `components/admin/library/employee-record-page.tsx`; `panelRecordHref` переезжает к `systemRow` в `library-section.tsx`.
- **`components/library/share-dialog.tsx`**: `EmployeeAudience`, `roleOptions`, `Delivery`, выбор «все / выбранные» в `AdminAudience`, вызов `adminApi.library.saveAudience`.
- **`components/library/editor-header.tsx`**: `EmployeeAudienceButton`, абзац `chatAudience`, `ShareDialog` и пропсы `onShared`, `sharing`, `onSharingChange`; `AudienceButton` и `audienceText` переезжают в `plugin-page.tsx`.
- **`components/library/library-row.tsx`**: `banText`, пометка запрета, пункт «Поделиться», `ShareDialog`, `shareBlocked`, проп `noRoles`; правило `alone` у «Доработать в чате» — своя запись теперь всегда только у владельца.
- **`components/library/record-label.tsx`**: `AudienceBadge`, `audienceOf`, `audience` в данных подписи, аудитория в подсказке чипа и в произносимом тексте.
- **`components/library/deep-agent-card.tsx`**: `banText`, блок запрета, состояние `sharing` и его пропсы (ключ `share.save` его кнопки переезжает в ключи карточки).
- **`components/library/record-editor.tsx`**: `banText`, баннер запрета, состояния `shared` и `sharing`, уведомление MC-18 с «Поделиться» после создания системной записи, уведомление `everyoneGets`.
- **`components/library/delete-record-dialog.tsx`**: тексты по аудитории (`delete.everyone`, `delete.roles`) и вариант панели; плагин получает текст MC-24.
- **`components/library/library-screen.tsx`**: группы `colleagues` и `company`, чтение `libraryApi.myRoles` и `noRoles`.
- **`components/admin/library/library-section.tsx`**: `sharedColumns`, `bansColumns`, `SharedTab`, `BansTab`, `AuthorCell`, `AudienceCell`, `closable`, `CreateButton`, удаление в `systemRow`, ветка `EmployeeRecordPage`.
- **`components/admin/library/system-record-page.tsx`**: `NewSystemRecordPage`.
- **`lib/library/library-api.ts`**: прежнее тело `saveAudience`, `myRoles`.
- **`lib/admin/admin-api.ts`**: `library.shared`, `library.bans`, `library.saveAudience`, `library.close`, `library.liftBan`, `library.create`, `library.remove`, `BannedRecordListSchema` и их импорты.
- **`lib/library/library-errors.ts`**: `shareBlockedReason`, поле контекста `role`, причины `role_not_member`, `sharing_banned`, `audience_fixed`.
- **`lib/library/record-action.ts`**: действия `close` и `unban`.
- **`lib/library/record-rules.ts`**: роли в `recipientNote` (правило переходит на плагин).
- **`lib/shell-route.ts`**: вкладки `shared` и `bans`, `adminNewRecordPath` и вид страницы панели `newRecord`.
- **Каталоги** (`ru` и `en`): `library.json` — `screen.colleagues`, `screen.company`, `screen.noShared`, `screen.noRoles`, `screen.noCompany`, `row.share`, `ban`, `editor.onlyAdmins`, `editor.share`, `editor.everyoneGets`, `editor.header.audience`, `editor.header.everyone`, `editor.header.chosen`, `editor.header.onlyAdmins`, `editor.header.chatAudience`, `label.company`, `label.onlyYou`, `label.spoken.author`, `delete.everyone`, `delete.roles`, блок `share` кроме тех ключей, что берёт новое окно; `admin.json` — `library.tabs.shared`, `library.tabs.bans`, `audience`, `closedAt`, `author`, `roles`, `inChat`, `liftBan`, `banLifted`, `sharedEmpty`, `bansEmpty`, `rolesLine`, `close`, `closeTitle`, `closeBody`, `closed`, `noMatches`, `search` и ключи создания и удаления системной записи; `errors.json` — `library.roleNotMember`, `library.sharingBanned`, блок `library.shareBlocked`. Ключ, который собирается шаблоном (`tabs.${value}`), проверяется по его шаблону.
- **Тесты**: в `components/shell/custom-agents-web.int.test.tsx` — INT-5 целиком (случай сохранения встроенной записи в панели переезжает в оставшийся тест, случай удаления системной записи уходит), в INT-1 — строка с кнопкой «Кто видит» под запретом и проверка кнопки «Поделиться»; случаи `role_not_member`, `sharing_banned`, `audience_fixed` в `lib/library/library-errors.test.ts`; строки пояснения о ролях в `lib/library/record-rules.test.ts`; строки `shared` и `bans` в `lib/shell-route.test.ts`; поля `ban` и `canShare` личной записи в `test/fixtures.ts`.

## Тесты

Перечень — вход для общего захода после реализации всех трёх частей; в шагах сборки тестов нет.

- **Окно ведущего, тест компонента.** Ведущий без права администратора открывает «Поделиться» у плагина, которым администратор поделился с ролью «SRE»: поиска ролей нет, у «SRE» нет «✕», добавленная Галя уходит в `userIds`, а `everyone` и `roleIds` в теле — как прочитаны. Ловит окно, которое даёт ведущему круг ролей или теряет роли администратора (AC-15.3, AC-23.1).
- **Получатель без правки, тест компонента.** Плагин без `canEdit`: на странице нет блока выпуска, состава с действиями, «Кто видит», формы основы и версий; запись плагина без `canEdit` открывается просмотром, а не редактором. Ловит ветку `RecordPage` или `PluginPage`, которая смотрит не на флаги (AC-22.4, AC-25.2).
- **Основной путь, сценарий в браузере.** Строки L1 ниже: создание, копия, выпуск, «Поделиться», включение получателем, откат (UC-4, UC-5, UC-6).

### Проверка в браузере

На `next build && next start` против настоящего API, два сотрудника и администратор; проверяет владелец через Claude in Chrome.

| Сценарий | Шаги | Что проверить |
|---|---|---|
| L1-1 Новый плагин | Аня с правом «Вести плагины» жмёт «Новый плагин», вводит имя, «Создать» | адрес `/library/<id>`, «Активна версия 1», отката нет; в Network `POST /api/library` с `kind: plugin` |
| L1-2 Копия и выпуск | «Добавить свою запись», агент с личным скиллом; «Выпустить версию 2» | строка «не выпущена» и MC-18 под ней; после выпуска меток нет, «Активна версия 2», фокус на этой строке; в Network `PUT /api/library/<id>` с `version: 1` |
| L1-3 Поделиться ведущим | «Кто видит», поиск Бориса, «Сохранить» | в окне нет ролей в поиске; тело `PUT …/audience` несёт `userIds` с Борисом и прежние `roleIds` |
| L1-4 Включение | Борис в библиотеке включает плагин | группа плагина появилась без перезагрузки, в меню «+» — агент с подписью «плагин {имя}»; в Network `PUT …/enabled` и `GET /api/library` |
| L1-5 Выключение с расписанием | У Бориса расписание на агента плагина; выключение | окно OF-01 с именем расписания; «Отмена» — плагин включён, `PUT …/enabled` не ушёл |
| L1-6 Откат | Аня правит промпт копии, выпускает версию 3, откатывает | окно подтверждения MC-16, затем «Активна версия 2»; строка копии снова «есть невыпущенные правки» |
| L1-7 Панель | Администратор открывает вкладку «Плагины», строку плагина | строка ведёт на `/library/<id>`, у администратора есть выпуск и поиск ролей в «Поделиться»; в роли — переключатель «Вести плагины» |

Каждый сценарий — на 360 px, 768 px и 1280 px в светлой и тёмной теме, со снимками экрана; в консоли нет ошибок.

## Порядок сборки

1. **Удаление**: всё из [Что удаляется](#что-удаляется) после того, как часть `plugins` убрала поля и маршруты из контракта; тип ответа ведёт компилятор к оставшимся местам.
2. **Клиент и правила**: новые функции `libraryApi`, тело «Поделиться», `managePlugins` в `adminApi`, действия `recordAction`, тексты отказов `describeLibraryError`, пояснение получателю о плагине, отрезание префикса в `builtinName`, тексты каталогов.
3. **Подпись и строка**: источник `RecordLabel`, строка плагина с `SavingSwitch` и составом, «Добавить в плагин» в меню, группы `LibraryScreen` и «Новый плагин».
4. **Страница плагина**: `PluginPage` в обоих видах, ветки `RecordPage`, окна `plugin-dialogs.tsx`, выключение с расписаниями.
5. **Запись плагина**: список родителей `PageHeader`, вариант «В плагине» редактора и карточки, кандидаты `AgentsField`.
6. **«Поделиться»**: `ShareDialog` с вариантами `lead` и `admin`.
7. **Панель**: вкладки «Встроенные» и «Плагины», переключатель «Вести плагины» в роли.
8. **Проверка**: lint, typecheck и тесты файлов, которых коснулось изменение; сценарии L1 в браузере.

## Security Considerations

- **Authentication & Authorization**: веб только не показывает лишнего; каждое действие ведущего, включение и «Поделиться» проверяет сервер ([design-plugins.md](./design-plugins.md#security-considerations)). Флаги кнопок приходят с сервера, а право сессии `managePlugins` — из `GET /api/auth/me`.
- **Права коллег**: окно «Поделиться» не показывает чужих недоступных серверов (KD-6).
- **Sensitive Data Handling**: лог действий плагина пишет id, вид, версии и код отказа без имён, описаний и держателей ([logging.md](../../code-system/patterns/logging.md)).

## Risks and Mitigation

- **Ведущий отправит изменённые роли или «все»** — сервер отказывает 403 `ADMIN_REQUIRED`, и новый круг сотрудников не сохраняется. Окно ведущего не даёт менять роли и отправляет прочитанные; тест окна ведущего ловит обратное.
- **Двадцать включённых плагинов по двадцать записей** — до 400 строк в библиотеке. Группы плагинов сворачиваются, а список приходит одним чтением `libraryIndex`, как сейчас (NFR-03 держит сервер).
- **Ведущий уйдёт со страницы с несохранённой основой** — `leaveGuard` спрашивает, как у редактора записи.

## Open Questions

Вопросов к владельцу нет. Решено простейшим вариантом:

- Выпавшие ссылки копии из меню личной записи — строкой уведомления, без предупреждения на странице плагина.
- Сервер вручную добавляется только из тех, что ведущий сам может использовать (`GET /api/library/choices`).
- Конфликт версии при выпуске — существующий текст конфликта записи, без блока сравнения полей.
- Положение свёрнутой группы плагина не переживает уход со страницы.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-29 | Initial version |
