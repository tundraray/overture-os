# Самообучение глубокого агента — Design Document — training-web

**Status:** На утверждении · **Date:** 2027-01-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-training.md#contract-definitions](./design-training.md#contract-definitions), [design-scripts.md#contract-definitions](./design-scripts.md#contract-definitions), [design-memory.md#contract-definitions](./design-memory.md#contract-definitions), [design-notepad.md#contract-definitions](./design-notepad.md#contract-definitions)

## Snapshot

**Overview.** Эта часть строит в вебе вход в обучение и скрипты глубокого агента. На карточке агента стоят блок «Самообучение» с кнопкой «Обучить» и скрипты с правкой на месте. Вызов скрипта в беседе выглядит как вызов скрипта агента, а вызов из запуска проверки — «записано, не выполнено». На странице роли администратор включает два права обучать. Может ли смотрящий обучать агента, веб узнаёт из состояния обучения этого агента. Окно старта и вкладку «Обучение» строит [trainer-optimizer design-web.md](../trainer-optimizer/design-web.md), низ беседы обучения — [trainer-continue design-web.md](../trainer-continue/design-web.md).

- **Не меняется**: беседа с глубоким агентом и карточка решения, кроме вида вызова скрипта; экран памяти агента и поле размера оглавления в AS-01 — их строит часть `memory`; карточка отчёта и вкладка «Документы» панели беседы — часть `notepad`; правка агента через чат.
- **Главный риск**: права в вебе могут отстать от сервера на открытом экране ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Право обучать веб узнаёт из состояния обучения агента при каждом открытии

У `CurrentUser` и у записи библиотеки прав обучать нет. Право зависит от пары «сотрудник и агент»: автор ли он, системный ли агент, открыт ли он ролям. Это правило считает сервер и отдаёт `canTrain` в `TrainingState`. Поэтому каждый хост карточки — своя карточка, системный агент и агент сотрудника в панели, просмотр коллеги — читает `GET /api/library/:id/training` при открытии и без `canTrain` части «Обучение» не показывает. Выданное право видно при следующем открытии (AC-27.1). Кто ведёт идущее обучение и начал ли его смотрящий, веб берёт из того же состояния, а не из тела отказа: отказ показывается кодом и сообщением.

#### KD-3: Беседу обучения веб узнаёт по полю `training` вида, а не по адресу

Корень `trainer` приходит в список бесед и открывается по `/chat/<trainingId>` как обычная беседа. Поле `training` вида несёт id агента, id обучения и признак «сам тренер или агент под ним» ([trainer-optimizer design-server.md, Contract Definitions](../trainer-optimizer/design-server.md#contract-definitions)). Вкладка «Документы» части `notepad` не прячется: запуски проверки лежат в дереве беседы обучения, поэтому их документы она показывает, как только запуск написал первый.

Запуски открываются вкладкой сабагента (`useOpenAgent`). Поля сообщения и «Стопа» в ней нет. Своего показа документов ни она, ни вкладка «Обучение» не добавляют.

#### KD-4: Вызов скрипта и пробный запуск — варианты одного блока вызова; их узнаёт функция контракта

Функция `isCodeRunCall` (`packages/contracts`, [design-scripts.md, «История и веб»](./design-scripts.md#contract-definitions)) узнаёт `run_code`, скрипт `script__<name>` и `try_script`; по ней блок вызова и карточка решения выбирают вариант.

- **«Скрипт агента»**: заголовок — имя скрипта моноширинным, вторая строка — «скрипт агента · {описание}», аргументы — строки значения `input`, вывод скрипта — как у запуска кода. Описание приходит в `toolTitle`; сегодня `ToolBlock` читает `toolTitle` только у вызова с сервером, поэтому у вызова скрипта он читает его тоже.
- **«Пробный запуск скрипта»**: подпись MC-10, имя черновика, аргументы со скриптом за раскрытием, вывод. Под выводом — строка «Не выполнено, только записано: {инструменты}» по полю `recorded` итога, которое лента переносит в данные блока; без поля строки нет.
- **Исход `recorded`** получает в таблице вида исходов иконку `PencilOff` и текст «записано, не выполнено»; лента его не прячет и ошибкой не считает. Так записанные вызовы видны в беседах запусков проверки (AC-18.1).
- **Карточка решения** у вызова скрипта класса `write` показывает список «Может вызвать» из содержимого вопроса, как у `run_code` (AC-24.3). Для сохранённого скрипта агента или скилла содержимое несёт ещё `script` — описание и код (`RunCodeConfirmationContentSchema`): карточка читает скрипт по описанию и показывает его код тем же блоком, что код `run_code`. У `run_code` этого поля нет, его код лежит в аргументах вызова.

#### KD-5: Скрипт сохраняется тем же сохранением записи, что переключатель; конфликт просит перечитать карточку

Правка, добавление и удаление скрипта — существующий `PUT` записи всей карточки с новым списком `scripts` и номером версии карточки, тем же путём, что сохраняет переключатель самообучения ([design-scripts.md, «Скрипт в содержимом»](./design-scripts.md#contract-definitions)). Поле кода — обычное многострочное поле моноширинным шрифтом. Если карточка отстала от сервера, сохранение получает 409 `RECORD_VERSION_CONFLICT`, и форма показывает MC-15 с кнопкой «Перечитать», которая перечитывает запись. Введённое остаётся в форме до перечитывания.

#### KD-6: Два права — два переключателя на странице роли

`RoleDetail` получает `trainOwn` и `trainAny` ([design-training.md, «Права обучать»](./design-training.md#contract-definitions)). На странице роли под правом администратора стоят два `SavingSwitch`, которые сохраняют `PATCH /api/admin/roles/:id` сразу, без окна подтверждения. `SavingSwitch` получает необязательную подсказку под подписью, связанную с переключателем как его описание: под каждым правом — MC-16, у роли «Супер-администратор» оба включены и недоступны, а подсказка объясняет почему. 409 `BUILTIN_ROLE` возвращает переключатель и перечитывает роль, как у права администратора.

## Terms

- **хост карточки** — экран, на котором стоит карточка глубокого агента: своя карточка в библиотеке, системный агент и агент сотрудника в панели, просмотр коллеги.
- **состояние обучения** — `TrainingState`: может ли смотрящий обучать, идущее и последнее обучение.

## Part

Часть покрывает FR-22, FR-24, FR-27 и переход к результату из FR-23. Состояние и старт обучения — [trainer-optimizer design-server.md](../trainer-optimizer/design-server.md#contract-definitions), права — [design-training.md](./design-training.md#contract-definitions), скрипты — [design-scripts.md](./design-scripts.md#contract-definitions).

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (видимость записей библиотеки), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (тексты интерфейса).

**Out of scope**

- Экран памяти агента, раздел «Моя память» и форма AS-01 — часть `memory`.
- Документ-отчёт в ленте и вкладка «Документы» панели беседы — часть `notepad`.
- Окно старта, вкладка «Обучение», карточки проверок — trainer-optimizer `web`.
- Сервер: маршруты, права, запуски проверки, скрипты.

**Constraints**

- Комфорт долгой работы: только токены дизайн-системы, без чистого белого и чёрного.
- Тексты — в `translations/<язык>/<область>.json` на обоих языках ([interface-text.md](../../code-system/patterns/interface-text.md)): карточка и скрипты — `library`, права — `admin`, блок вызова и беседа — `chat`, статусы обучения — `agents`, отказы — `errors`.
- Новых зависимостей нет.
- Схемы — только из `@overture-os/contracts`; веб не объявляет своих копий.

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Перед `new` искал в `packages/ui/src/features` (`library`, `agents`, `shell`, `chat`) и в панели администратора `apps/web`.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Клиент обучения | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | состояние и старт — в `libraryApi`; права — в `adminApi` |
| Блок «Самообучение» на трёх хостах | — | new | обёртывает существующий `SelfLearningField` |
| Скрипты на карточке и форма скрипта | [agent-script.stories.tsx](../../../apps/storybook/src/library/agent-script.stories.tsx) | new | код — `ScriptToggle`; поле кода — `Textarea` |
| Блок вызова: «Скрипт агента», «Пробный запуск скрипта», исход `recorded` | [tool-call.stories.tsx](../../../apps/storybook/src/feed/tool-call.stories.tsx) | extended | KD-4 |
| Карточка решения | [decision-card.stories.tsx](../../../apps/storybook/src/decisions/decision-card.stories.tsx) | extended | признак запуска кода — функция контракта |
| Шапка и панель беседы обучения | — | extended | `ChatHeader`, панель беседы (KD-3) |
| Статусы обучения | [agent-status.stories.tsx](../../../apps/storybook/src/layout/agent-status.stories.tsx) | extended | таблица вида у `AgentStatus` |
| Права на странице роли | [settings-form.stories.tsx](../../../apps/storybook/src/controls/settings-form.stories.tsx) | extended | подсказка `SavingSwitch` (KD-6) |

## Acceptance Criteria

### FR-22: кнопка «Обучить»

- From the PRD: AC-22.1, AC-22.2.
- Часть «Обучение» стоит только при `canTrain` и включённом самообучении: на хостах с переключателем — по его текущему значению, на остальных — по флажку из `TrainingState`; без права её нет вовсе (DC-1).

### FR-24: скрипты на карточке

- From the PRD: AC-24.1, AC-24.2, AC-24.3.
- Сохранение скрипта с устаревшей версией карточки показывает MC-15 с «Перечитать», введённое не пропадает (DC-5).
- Вызов из запуска проверки с исходом `recorded` показан «записано, не выполнено», без результата и не как ошибка (DC-6).

### FR-27: права у роли

- From the PRD: AC-27.1, AC-27.2.

## Design

### Architecture (C1–C4)

Контейнеры и связи не меняются: веб, как и прежде, зовёт API через пересылку `/api` и получает живые сигналы из потока `/api/events`, поэтому C1 и C2 не нарисованы. Меняется устройство веба — C3 ниже.

#### C3 · Components: web — карточка агента

```mermaid
---
title: "C3 · Components — web: карточка агента"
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
    @keyframes litr_twc3a{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ человек открывает карточку"])
    subgraph web["web"]
        host["1 · хост карточки<br/>своя, панель, коллега"]
        block["2 · блок «Самообучение»<br/>часть «Обучение»"]
        scripts["скрипты<br/>форма скрипта"]
        client["3 · libraryApi<br/>и apiRequest"]
    end
    api(["api"])
    entry --> host
    host e1@-->|"агент"| block
    block e2@-->|"состояние обучения"| client
    client e3@-->|"GET training"| api
    api e4@-->|"TrainingState"| block
    host -.-> scripts
    scripts -.->|"PUT записи"| client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 4.8s linear 3.6s infinite
    class entry entry
    class host,client changed
    class block,scripts new
    class api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

| Хост | Показывает |
|---|---|
| Своя карточка в библиотеке (`DeepAgentCard`, режим `user`) | переключатель и ссылку «Память», часть «Обучение» при `canTrain`, скрипты с правкой |
| Системный агент в панели (`DeepAgentCard`, режим `system`) | то же; вход на память — кнопкой в шапке |
| Просмотр коллеги или записи компании (`RecordView`) | строку о самообучении и часть «Обучение» — только при `canTrain`; скрипты для чтения — всем, кто видит запись |

Скрипты лежат в содержимом записи, которое хост уже прочитал. Часть «Обучение»: кнопка «Обучить» или идущее обучение с потраченной суммой — у начавшего со ссылкой в беседу обучения с вкладкой «Обучение» — и строка последнего обучения. Ошибка чтения состояния прячет часть «Обучение» и пишется в лог; переключатель и скрипты работают.

### Runtime Flows

#### Flow 1: «Обучить»

**Starts when:** человек с правом нажимает «Обучить» на карточке и запускает обучение в окне старта, for AC-22.2

```mermaid
---
title: "Flow 1 · «Обучить»"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tw1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_tw1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tw1 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tw1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tw1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tw1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tw1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_tw1 9.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_tw1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_tw1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
    participant Web as web
    participant Api as api
    end
    Emp->>Web: «Обучить»
    Web->>Api: POST training
    alt обучение началось
    Api-->>Web: 201 trainingId
    Web-->>Emp: беседа обучения
    else отказ
    Api-->>Web: 409 или 403 с кодом и сообщением
    Web->>Api: GET training
    Api-->>Web: TrainingState
    Web-->>Emp: причина в окне старта, часть «Обучение» по новому состоянию
    end
```

После отказа блок перечитывает состояние: при `TRAINING_RUNNING` вместо кнопки встаёт идущее обучение со ссылкой по роли, при снятом праве часть «Обучение» уходит. Причину под полем даёт `describeLibraryError` по коду: «Не удалось начать обучение: {причина}» (MC-9). Переход в беседу идёт по `/chat/<trainingId>` тем же путём, что открытие беседы по ссылке.

#### Flow 3: сохранение скрипта на карточке

**Starts when:** автор нажимает «Сохранить скрипт» или подтверждает удаление, for AC-24.1, DC-5

```mermaid
---
title: "Flow 3 · сохранение скрипта"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_tw3{0%,9.0%{stroke:#991b1b;stroke-width:6px}10.0%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_tw3{0%,9.0%{stroke:#1d4ed8;stroke-width:6px}10.0%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_tw3 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_tw3 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_tw3 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_tw3 12s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_tw3 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_tw3 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_tw3 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_tw3 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_tw3 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_tw3 12s linear 10.8s infinite}
---
sequenceDiagram
    actor Author as автор
    box Overture OS
    participant Web as web
    participant Api as api
    end
    Author->>Web: «Сохранить скрипт»
    Web->>Api: PUT записи со скриптами
    alt сохранено
    Api-->>Web: запись, новая версия
    Web-->>Author: блок скрипта, «Сохранено»
    else карточка отстала
    Api-->>Web: 409 RECORD_VERSION_CONFLICT
    Web-->>Author: MC-15 и «Перечитать», введённое в форме
    Author->>Web: «Перечитать»
    Web->>Api: GET записи
    Api-->>Web: свежая запись
    Web-->>Author: карточка со свежими скриптами
    end
```

Другие отказы сохранения показываются ошибкой формы «Не удалось сохранить: {причина}», введённое остаётся.

### Contract Definitions

Веб берёт маршруты и формы как есть: состояние и старт обучения и поле `training` вида беседы — из [trainer-optimizer design-server.md](../trainer-optimizer/design-server.md#contract-definitions); `PATCH /api/admin/roles/:id` с `trainOwn` и `trainAny` — из [design-training.md](./design-training.md#contract-definitions); `scripts` в содержимом записи, функцию «вызов — запуск кода», `toolTitle` вызова скрипта и исход `recorded` — из [design-scripts.md](./design-scripts.md#contract-definitions).

**Отказы.** Каждый отказ показывается текстом по коду и причине из каталога `errors` через `describeLibraryError` или `describeAdminError`: в окне старта, в форме скрипта, на странице роли.

**Компоненты, которые ставят другие экраны**

- **Скрипт агента** — принимает скрипт из содержимого записи, вариант (на карточке, правка, изменение), прежний скрипт для варианта «Изменение» и признак «может править». Наружу сообщает «Изменить», «Удалить», сохранение формы и отмену.
- **Блок вызова** — те же входы, что сегодня; варианты KD-4 он выбирает сам по функции контракта.

## Test Strategy

Тесты пишутся один раз, в итоговом проходе тестов всей фичи, каждый на нижнем уровне, который ловит дефект: компонент с ответами API по схемам контрактов. Запись в запуске проверки и в пробе, включение версии и рестарты проверяют тесты сервера, вкладку — trainer-optimizer design-web; здесь — права, одно обучение на агента и скрипты.

- **UC-1: кто видит и может нажать что** — covers AC-22.1, AC-24.2, AC-27.1, AC-27.2, DC-1
  - Given: агент с самообучением и агент с выключенным; `TrainingState` с `canTrain` и без него; коллега, который только запускает агента; роль «Супер-администратор».
  - When: человек открывает карточку, просмотр или страницу роли; автор выключает переключатель.
  - Then: «Обучить» только при `canTrain` и включённом самообучении, в том числе сразу после выключения переключателя её нет; у коллеги скрипты без «Изменить»; у «Супер-администратора» оба права включены и недоступны.
- **UC-2: одно обучение на агента** — covers AC-22.2
  - Given: у агента идёт обучение, начатое Аней.
  - When: карточку открывают Аня и другой сотрудник с правом; другой нажимает «Обучить» в старой вкладке и получает 409 `TRAINING_RUNNING`.
  - Then: Ане — ссылка в беседу, другому — только то, что обучение идёт; после отказа вместо кнопки идущее обучение.
- **UC-3: скрипты на экране** — covers AC-24.1, AC-24.3, DC-5, DC-6
  - Given: вызовы `script__…`, `try_script` и вызов с исходом `recorded` в истории; карточка с устаревшей версией.
  - When: человек читает беседы; сохраняет скрипт.
  - Then: варианты блока вызова и «записано, не выполнено»; при конфликте MC-15 и «Перечитать».

## L1-сценарии

Проверка в настоящем браузере через Claude-in-Chrome на `next build && next start` с настоящим API.

| Сценарий | Шаги | Что проверить |
|---|---|---|
| Обучить | автор с правом нажимает «Обучить» и начинает обучение | открыта беседа обучения; после первого документа запуска в панели есть «Документы» |
| Записанный вызов | начавший открывает вкладку запуска проверки | меняющий вызов — «записано, не выполнено», поля сообщения нет |
| Скрипт на карточке | автор пишет скрипт класса `write`, сохраняет, вызывает его в новой беседе | «Скрипт агента» в беседе, карточка решения со списком «Может вызвать» |
| Комфорт и ширина | карточка на 360 px, светлая и тёмная тема | нет прокрутки страницы вбок |

## Security Considerations

- **Authentication & Authorization**: показ в вебе — только удобство; права проверяет сервер на каждом маршруте (design-training, KD-8).
- **Input Validation**: форма скрипта проверяет имя, описание и код до запроса по правилам контракта; окончательная проверка — на сервере.
- **Sensitive Data Handling**: в лог веба идут метод, путь, статус и код отказа, без тел запросов, кода скриптов и аргументов.

## Risks and Mitigation

- **Право сняли, а карточка открыта** — низкий. Кнопка «Обучить» стоит до следующего чтения состояния; сервер отвечает 403, и карточка перечитывает состояние.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 2.2 | 2026-11-23 | Экраны обучения и скриптов поверх существующих: права из состояния обучения, результат в библиотеке с обновлением у начавшего по сигналам дерева, беседы обучения и повторов только для чтения по полю `training`, варианты блока вызова, сохранение скрипта записью карточки, два права у роли; опора на части `memory` и `notepad` |
| 2.3 | 2026-12-06 | Чистка от устаревших описаний |
| 2.4 | 2026-12-14 | Итог раунда, попытки, окно старта с целью и окно включения — по trainer-optimizer training-web (Overview, KD-2, окно включения, DC-3, вкладка, Flow 1, Flow 2, UC-3, L1) |
| 2.5 | 2026-12-21 | Отказ в старте обучения — при меньше чем трёх подходящих прошлых задачах; карточка решения показывает описание и код сохранённого скрипта (KD-4) |
| 2.6 | 2026-12-26 | По коду: повтор открывается вкладкой сабагента в правой панели |
| 2.7 | 2026-12-30 | По коду: вкладка «Обучение» перечитывается хуком `useReloadOnThreadChange` |
| 3.0 | 2027-01-01 | По trainer-optimizer 3.0: вкладку, включение версии и низ беседы строят trainer-optimizer и trainer-continue, здесь остались вход в обучение, скрипты и права; потолка и раундов нет (Snapshot, KD-3, Part, инвентарь, AC, C3, Flow 1, Contract Definitions, Test Strategy, Risks; удалены KD-2, Flow 2, DC-2 – DC-4) |
| 3.1 | 2027-01-01 | По коду: окна включения в вебе нет, версию включает тренер по просьбе (Overview, Out of scope, Test Strategy) |
