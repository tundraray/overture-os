# Каталог моделей, загрузка у провайдера и выбор модели — дизайн части `catalogue`

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Каталог моделей — таблица `models`, через которую любой вызов модели узнаёт цену и способности модели. Часть добавляет модели чата предел ответа, список уровней рассуждения вместо отметки «умеет рассуждать», отметки вызова инструментов и чтения PDF, описание и отметку «основная», а любой модели — признак «включена». Администратор загружает список моделей провайдера тем же запросом, что делает проверка подключения: адаптер вида провайдера читает ответ, сервер отмечает модели, которые уже есть в каталоге, и ничего не хранит. Выбранные модели добавляются одним запросом создания со списком в одной транзакции: либо все, либо ни одной. Вердикт доступа к модели отказывает выключенной модели и модели без вызова инструментов, а разрешающий вердикт несёт части `runtime` уровни, предел ответа и отметку PDF.

- **Не меняется**: права на модели и квоты, цены и порог длинного контекста, окно модели, проверка подключения провайдера, выключение провайдера.
- **Главный риск**: провайдер сообщает о модели неполно или неверно, а ошибку, которую администратор не заметил на шаге проверки, увидят агенты ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Новые свойства — колонки строки `models`; уровни рассуждения — список, который заменяет отметку «умеет рассуждать»

Каждое новое свойство принадлежит одной модели и правится там же, где цены, поэтому оно становится колонкой `models` по образцу [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md): колонка, одна zod-схема поля в `contracts` для тел создания и правки и строки каталога, правила каталога в `apps/api`, аудит любой правки. Строка настроек ([keyed-settings.md](../../code-system/patterns/keyed-settings.md)) не подходит: значения разные у каждой модели.

Рассуждение — одно понятие, поэтому булева колонка `reasoning` уходит, а её место занимает список уровней `reasoning_levels`. Пустой список значит «модель не рассуждает». Набор уровней один на платформу: `ReasoningLevelSchema` получает семь значений по возрастанию — `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, а уровни модели — те же значения без `off`. Отдельного списка уровней каталога рядом с уровнем беседы нет: тогда правило «ближайший уровень ниже» части `runtime` сравнивало бы значения двух наборов.

#### KD-2: Загрузка списка — чтение адаптера вида поверх запроса проверки; ответ не хранится

Проверка подключения уже шлёт `GET` списка моделей с адресом и ключом из базы и раскладывает ответ на `works`, `key_rejected`, `unreachable`. Загрузка шлёт этот же запрос (`checkRequest` адаптера) и раскладывает отказ тем же правилом, а при ответе 2xx ещё читает тело. Чтение тела зависит от вида провайдера, поэтому оно живёт в адаптере вида, как всё остальное, что зависит от вида ([model-providers/design-core.md](../model-providers/design-core.md), KD-3): адаптер добавляет к запросу параметр страницы и разбирает страницу в модели и курсор следующей. Один таймаут проверки, 10 секунд, покрывает все страницы, поэтому загрузка ждёт не дольше проверки (NFR-02).

Список нигде не сохраняется (AC-01.6): сервер отдаёт его в ответе и забывает, а повторная загрузка снова спрашивает провайдера. Отметку «уже в каталоге» ставит служба провайдеров `ModelProvidersAdminService` по id из `ModelsRepository`, как она уже ставит провайдеру число его моделей: пакет `agents` каталог не читает.

#### KD-3: Добавление — тот же `POST /api/admin/models`, но тело — список моделей в одной транзакции

Добавить несколько моделей «все или ни одной» можно только на сервере: серия запросов из браузера не откатывается. Маршрут создания принимает список моделей и в одной транзакции проверяет провайдера каждой, вставляет строку и пишет её запись аудита, а первая ошибка откатывает всё (AC-02.1 — AC-02.3). Второго маршрута для пачки рядом с маршрутом одной модели нет: создание одно, а диалог добавления руками и посев разработчика шлют список из одной модели. Посев так и остаётся повторяемым: он шлёт модели по одной и пропускает занятый id.

Ошибка называет модель: `MODEL_ID_TAKEN` и `MODEL_PROVIDER_INVALID` получают поле `model`, а `VALIDATION_FAILED` уже называет путь поля с номером модели в списке (`models.2.prices.inputUsdPerMTok`).

#### KD-4: Выключение — свой признак `enabled` у модели; отказ даёт вердикт доступа

Удалить модель нельзя, пока на неё ссылаются агенты, права и беседы, а выключение провайдера гасит все его модели (PRD, Constraints). Поэтому у строки `models` есть признак `enabled`, у моделей обоих назначений. Выключенную модель отказывает `AccessGate`: вердикт модели чата — причиной `model_disabled`, вердикт эмбеддингов — той же причиной (AC-04.3, AC-04.5). Вердикт спрашивает каждый вызов модели, выбор модели для беседы и старт агента, поэтому один отказ закрывает все пути без копий проверки.

Где модель уже стоит, запись не меняется (AC-04.2). Список моделей сотрудника `GET /api/access/models` оставляет выключенную модель в списке с `unavailableReason: 'model_disabled'`. По этому значению часть `web` убирает модель из выбора и помечает «выключена» запись, где модель уже стоит (`uxrd.md` KD-6), а другие причины показывает рядом с моделью. Без строки в списке веб не отличил бы выключенную модель от модели, на которую у сотрудника нет права.

#### KD-5: Вызов инструментов — отметка модели, которая проверяется при выборе нового значения и в вердикте

Отметка `toolCalling` по умолчанию включена (AC-03.4), потому что каждый агент получает инструменты. Модель без отметки отказывается там, где её выбирают моделью агента: при сохранении агента, если модель в записи новая, при выборе модели беседы и при выборе модели чата по умолчанию (AC-06.1). Агент, на котором модель уже стояла, сохраняется дальше (AC-06.2), а его шаг получает отказ вердикта `tools_not_supported`. Право на такую модель выдаётся как обычно (AC-06.3).

Проверка только в вердикте не годится: автор узнал бы о негодной модели при первом ходе, а не при сохранении. Проверка только при выборе тоже не годится: снятая отметка не остановила бы агентов, которые уже на модели.

#### KD-6: Основная модель — булева колонка модели чата без предела на число

Модель чата по умолчанию — одна модель для агентов без своей модели, а не набор для меню, поэтому основные модели — своя отметка `main` (PRD, Constraints). Предела на число и ручного порядка нет: основные модели идут по имени, как весь список. Модель эмбеддингов основной не бывает: схема тела отклоняет поле, а база держит проверку «`main` только у модели чата». Список сотрудника несёт отметку и описание, а разделы меню строит часть `web`.

#### KD-7: Предел ответа — nullable колонка модели; значение без предела и удаление переменной окружения принадлежат части `runtime`

Предел ответа — свойство модели, поэтому каталог хранит его как окно модели: целое больше нуля или пусто ([context-window/design-core.md](../context-window/design-core.md), KD-1). Разрешающий вердикт несёт его вызову модели. Для модели без предела `ModelClient` ставит постоянные 16 000 токенов (часть `runtime`, FR-08).

## Terms

Каталог моделей, провайдер, загрузка моделей, уровень рассуждения, рассуждающая модель, предел ответа, вызов инструментов, основная и выключенная модель — по [PRD](./prd.md#terms).

- **Вердикт модели** — ответ порта `AccessGate.model` на вопрос «может ли сотрудник вызвать модель сейчас»: разрешение с ценой и способностями модели или отказ с причиной. Порт реализует `AccessService` в `apps/api`, а спрашивает его пакет `agents` ([ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md)).
- **Адаптер вида** — объект пакета `agents`, который знает всё, что зависит от вида провайдера: `anthropic`, `gemini` или `openai_compatible`.
- **Курсор страницы** — значение из ответа провайдера, по которому запрашивается следующая страница списка.
- **Модель провайдера** — одна строка загруженного списка: то, что провайдер сообщил о модели, переведённое в поля каталога.

## Part

- **Prerequisite ADRs**: [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) — каталог доходит до агентов только через `AccessGate`; [ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md) — id модели `<провайдер>/<имя у провайдера>`; [ADR-0019](../../adr/ADR-0019-model-provider-registry-in-agents.md) — реестр провайдеров и запросы к ним в пакете `agents`; [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) — одна база, запросы только в `packages/db`.

**Out of scope**

- Как вызов модели применяет уровни, предел ответа и отметку PDF, уровень беседы и его наследование, учёт сбойного вызова — часть `runtime`. Эта часть оставляет вызову одно правило: модель с непустым списком уровней получает уровень беседы, остальные идут без рассуждения.
- Экраны: шаг проверки загруженных моделей, поля и отметки в каталоге, выбор модели в беседе и в панели — часть `web`. Часть `catalogue` правит в `apps/web` только то, без чего текущие экраны не собираются или не работают на новых контрактах: диалог добавления шлёт список из одной модели, отметку «умеет рассуждать» заменяет непустой `reasoningLevels`, новые причины отказа получают тексты.
- Права на модели и квоты, цены, окно модели и порог сжатия, проверка подключения провайдера не меняются.
- Выключение провайдера не меняется: модели выключенного провайдера в список сотрудника не попадают.
- Копирование записи библиотеки подменяет модель по своему правилу и отметку вызова инструментов не читает.

**Constraints**

- **PoC, без совместимости.** Колонка `reasoning` и поле `reasoning` контрактов удаляются без замены; тело создания — только список. Миграция меняет только схему: базовая миграция пересобирается, базы разработчика и тестов пересоздаются и засеваются, строки не переносятся.
- **Загрузка ничего не хранит** (AC-01.6): ни список, ни его строки не пишутся в базу (KD-2).
- **Ключ провайдера не уходит в браузер и в лог** (NFR-01): загрузка идёт через реестр, который помнит ключ в маске секретов, а запись лога загрузки называет провайдера, исход, число моделей и длительность.
- **Загрузка ждёт не дольше проверки** (NFR-02): один таймаут 10 секунд на все страницы (KD-2).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Новые колонки `models`, их поля в контрактах и правилах каталога | [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md) | extended | Список уровней вместо булевой отметки, nullable целое и текст рядом с отметками (KD-1) |
| Вердикт модели и вердикт эмбеддингов | [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md), [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Отказы `model_disabled` и `tools_not_supported`; разрешение несёт уровни, предел и PDF (KD-4, KD-5) |
| Чтение списка моделей в адаптере вида | [outbound-call.md](../../code-system/patterns/outbound-call.md) | extended | Запрос проверки с параметром страницы, разбор страницы по виду, исход проверки (KD-2) |
| `GET /api/admin/model-providers/:name/models` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | Маршрут контроллера провайдеров; отметку каталога ставит `ModelProvidersAdminService` по `ModelsRepository` |
| Форма `ProviderModel` в `contracts` | — | new | `CreateCatalogModelBody` и `CatalogModel` требуют цены и не знают «не сообщено»; у модели провайдера любое значение может быть пустым, и есть отметка «уже в каталоге» |
| Создание моделей списком | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | Тело `POST /api/admin/models` — список, одна транзакция, запись аудита на модель (KD-3) |
| Правила сохранения агента и моделей по умолчанию | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Отказ новой модели без вызова инструментов (KD-5) |

## Acceptance Criteria

### FR-01: Загрузка списка моделей провайдера

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7
- Когда провайдер отдаёт список страницами, загрузка возвращает модели всех страниц одним списком (KD-2).
- Когда провайдер ответил 2xx телом, которое не читается как список моделей его вида, загрузка возвращает `unreachable` с сообщением, что ответ не список моделей, и списка нет.
- Каждая загрузка пишет одну запись лога с провайдером, исходом, числом моделей и длительностью; ключа и адреса с путём в ней нет (NFR-01).

### FR-02: Добавление выбранных моделей

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4
- Когда у модели в списке не хватает обязательного поля, сервер отвечает 400 `VALIDATION_FAILED`, и путь поля начинается с номера модели в списке (AC-02.2).
- Когда id модели занят, сервер отвечает 409 `MODEL_ID_TAKEN` с этим id в `model`; когда провайдер модели не зарегистрирован или не служит эмбеддинги, — 422 `MODEL_PROVIDER_INVALID` с причиной и id в `model`. В обоих случаях в каталоге не появляется ни одной модели из списка (AC-02.3).

### FR-03: Пределы и способности модели в каталоге

- From the PRD: AC-03.1, AC-03.3, AC-03.4, AC-03.5, AC-03.6
- Предел ответа, который не целое число больше нуля, повтор уровня или уровень вне шести уровней модели дают 400 `VALIDATION_FAILED`, и строка не меняется (AC-03.2).
- Поле чата в теле создания или правки модели эмбеддингов даёт 400 `VALIDATION_FAILED` (AC-03.5).
- Уровни хранятся и отдаются по возрастанию, в каком бы порядке их ни прислали.

### FR-04: Выключение модели

- From the PRD: AC-04.2, AC-04.4, AC-04.6
- Выключенная модель чата остаётся в `GET /api/access/models` с `unavailableReason: 'model_disabled'`; из выбора её убирает часть `web` по этой причине (AC-04.1, KD-4).
- Шаг агента на выключенной модели получает отказ вердикта, и ход заканчивается сбоем с `failureReason: 'model_disabled'` (AC-04.3).
- Выбор выключенной модели для беседы — 409 `MODEL_REFUSED` с причиной `model_disabled`; старт агента на ней — отказ с той же причиной.
- Вердикт эмбеддингов на выключенной модели эмбеддингов по умолчанию — отказ `model_disabled` (AC-04.5).

### FR-05: Основные модели

- From the PRD: AC-05.1, AC-05.2, AC-05.3

### FR-06: Модель без вызова инструментов не становится моделью агента

- From the PRD: AC-06.2, AC-06.3
- Сохранение агента с новой моделью без вызова инструментов — 422 `RECORD_REJECTED` с причиной `tools_not_supported` и путём `model`; модель, которая уже стояла в записи, сохраняется (AC-06.1, AC-06.2).
- Выбор такой модели для беседы — 409 `MODEL_REFUSED` с причиной `tools_not_supported`; выбор её моделью чата по умолчанию — 422 `MODEL_DEFAULT_INVALID` с той же причиной (AC-06.1).
- Шаг агента на такой модели заканчивается сбоем с `failureReason: 'tools_not_supported'` (AC-06.2).

### FR-07: Посев разработчика заполняет новые поля

- From the PRD: AC-07.1

## Design

### Architecture (C1–C4)

C1 не рисуется: люди и внешние системы те же, провайдер модели уже знаком платформе.

#### C2 · Containers

Администратор загружает список у провайдера и добавляет выбранные модели в каталог; запись идёт по красному пути, чтение — по синему.

```mermaid
---
title: "C2 · Containers — загрузка и добавление моделей"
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
    @keyframes lit_mcc2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mcc2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    admin(["▶ администратор<br/>загружает модели"])
    subgraph platform["Overture OS"]
        web["1 · web<br/>панель каталога"]
        api["2 · api<br/>каталог и провайдеры"]
        db[("Postgres<br/>models")]
    end
    provider(["провайдер модели"])
    admin --> web
    web e1@-->|"выбранные модели"| api
    api e2@-->|"модели и аудит"| db
    web e3@-->|"загрузить список"| api
    api e4@-->|"страницы списка"| provider
    provider e5@-->|"модели провайдера"| api
    db e6@-->|"id каталога"| api
    api e7@-->|"список с отметками"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc2 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc2 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc2 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc2 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc2 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc2 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc2 8.4s linear 7.2s infinite
    class admin entry
    class web,api,db changed
    class provider unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

В `api` меняются модуль `access` — каталог, вердикт и список моделей сотрудника — и реестр провайдеров пакета `agents`, который работает в процессе `api`. Шаг агента читает новые поля через вердикт, который спрашивает на каждом вызове модели; его путь нарисован в C3. Экраны `web` проектирует часть `web` по контрактам ниже.

#### C3 · Components: api

**api — загрузка списка моделей**

```mermaid
---
title: "C3 · Components — api, загрузка списка моделей"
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
    @keyframes litr_mcc3a{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET модели провайдера"])
    subgraph apibox["api"]
        ctl["1 · AdminModelProvidersController<br/>маршрут"]
        svc["2 · ModelProvidersAdminService<br/>отметка каталога"]
        reg["3 · AgentsProviders<br/>подключение и лог"]
        adapter["4 · адаптер вида<br/>страница и её разбор"]
        repo["5 · ModelsRepository<br/>id моделей каталога"]
    end
    db[("Postgres")]
    provider(["провайдер модели"])
    entry --> ctl
    ctl e1@-->|"имя провайдера"| svc
    svc e2@-->|"имя провайдера"| reg
    reg e3@-->|"строка провайдера"| db
    reg e4@-->|"подключение"| adapter
    adapter e5@-->|"GET страницы"| provider
    provider e6@-->|"страница"| adapter
    adapter e7@-->|"модели и курсор"| reg
    reg e8@-->|"модели провайдера"| svc
    svc e9@-->|"id моделей"| repo
    repo e10@-->|"модели каталога"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 9.6s infinite
    classDef r10 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3a 12s linear 10.8s infinite
    class entry entry
    class ctl,svc,reg,adapter changed
    class repo,db,provider unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
    class e10 r10
```

`AgentsProviders` читает строку провайдера так же, как для проверки, и пишет одну запись лога загрузки. Адаптер вида строит запрос страницы из запроса проверки и разбирает ответ в модели провайдера; адаптер просит следующую страницу, пока провайдер отдаёт курсор. Отказ, ошибка сети и истёкший таймаут раскладываются тем же правилом, что у проверки. Адаптер отдаёт модели новыми первыми по дате появления, когда провайдер её сообщает, иначе в порядке ответа (AC-01.2). Служба провайдеров берёт id моделей каталога этого провайдера из `ModelsRepository` и ставит каждой модели отметку `inCatalogue`.

#### Как адаптер читает список каждого вида

Таблица сравнивает, откуда в модель провайдера приходит каждое поле у трёх видов. Поле, которого нет в ответе, приходит пустым, а отметки — со значением по умолчанию: вызов инструментов включён, картинки, PDF и уровни выключены (AC-01.3). У `openai_compatible` адаптер читает каждое поле там, где оно есть, поэтому один разбор подходит и посреднику вида OpenRouter, и службе с полями `max_input_tokens` и `tool_call`, и самому OpenAI, который отдаёт только `id` и `created`.

| Поле модели провайдера | `anthropic` | `gemini` | `openai_compatible` |
|---|---|---|---|
| страницы | `limit=1000`, следующая по `after_id` = `last_id`, пока `has_more` | `pageSize=1000`, следующая по `pageToken` = `nextPageToken` | один запрос |
| id у провайдера | `id` | `name` без приставки `models/` | `id` |
| назначение | чат | эмбеддинги, если `supportedGenerationMethods` содержит `embedContent`, иначе чат | чат |
| имя | `display_name` | `displayName` | `name` |
| порядок «новые первыми» | `created_at` | порядок ответа | `created` |
| окно | `max_input_tokens` | `inputTokenLimit` | `context_length`, иначе `max_input_tokens` |
| предел ответа | `max_tokens` | `outputTokenLimit` | `top_provider.max_completion_tokens`, иначе `max_output_tokens` |
| уровни | поддержанные уровни `capabilities.effort`; без них `capabilities.thinking` даёт `low`, `medium`, `high` | `thinking` даёт `low`, `medium`, `high` | `reasoning.supported_efforts`; без него `reasoning` в `supported_parameters` или `reasoning: true` дают `low`, `medium`, `high` |
| вызов инструментов | не сообщает | не сообщает | `tools` в `supported_parameters`, иначе `tool_call` |
| картинки и PDF | `capabilities.image_input`, `capabilities.pdf_input` | не сообщает | `image` и `file` в `architecture.input_modalities` |
| описание | не сообщает | `description` | `description` |
| цены | не сообщает | не сообщает | `pricing.prompt`, `completion`, `input_cache_write`, `input_cache_read` — доллары за токен, умноженные на миллион |

Уровень, которого нет среди шести уровней модели, адаптер отбрасывает (PRD, Assumptions and Risks). Отрицательная цена значит «цена не задана» и приходит пустой. Имя и описание длиннее предела каталога обрезаются по пределу. Поля ответов взяты из документации провайдеров: [Anthropic Models API](https://platform.claude.com/docs/en/api/models/list), [Gemini models](https://ai.google.dev/api/models), [OpenRouter models](https://openrouter.ai/docs/api-reference/models/get-models), [OpenAI models](https://developers.openai.com/api/reference/resources/models/methods/list). Возвращает ли Anthropic `capabilities` на версии заголовка, которую шлёт платформа, проверяется при сборке (PRD, Assumptions and Risks); если нет, поля приходят пустыми, и их вводит администратор.

**api — добавление моделей списком**

```mermaid
---
title: "C3 · Components — api, добавление моделей списком"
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
    @keyframes lit_mcc3b{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST списка моделей"])
    subgraph apibox["api"]
        ctl["1 · AdminModelsController<br/>тело по схеме, виды провайдеров"]
        svc["2 · AccessService<br/>одна транзакция"]
        rules["3 · правила каталога<br/>провайдер и колонки модели"]
        repo["4 · ModelsRepository<br/>строка models"]
        audit["5 · AuditLog<br/>admin_change на модель"]
    end
    db[("Postgres<br/>models")]
    entry --> ctl
    ctl e1@-->|"модели и виды"| svc
    svc e2@-->|"каждая модель"| rules
    rules e3@-->|"колонки"| repo
    repo e4@-->|"вставка строки"| db
    svc e5@-->|"модель после"| audit
    audit e6@-->|"запись аудита"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_mcc3b 7.2s linear 6s infinite
    class entry entry
    class ctl,svc,rules,db changed
    class repo,audit unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
```

Контроллер берёт вид провайдера у `AgentsProviders` один раз на каждого провайдера из списка. Правила каталога проверяют провайдера каждой модели, переводят модель в колонки со значениями по умолчанию для полей, которых нет в теле, и упорядочивают уровни. Вставка, которая наткнулась на занятый id, — `MODEL_ID_TAKEN`, в том числе когда один id дважды стоит в списке. Правка модели `PATCH` идёт тем же путём через правила каталога: правила каталога знают новые поля в обоих списках полей и в слиянии «новое значение или прежнее», а `null` стирает предел ответа и описание.

**api — вердикт модели при шаге агента и при выборе**

```mermaid
---
title: "C3 · Components — api, вердикт модели"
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
    @keyframes litr_mcc3c{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента вызывает модель"])
    subgraph apibox["api"]
        client["1 · ModelClient<br/>спрашивает вердикт"]
        fail["4 · общий сбой шага<br/>причина отказа"]
        svc["2 · AccessService<br/>модель, права, расход"]
        rule["3 · modelVerdict<br/>включена, инструменты, права, квота"]
    end
    provider(["провайдер модели"])
    db[("Postgres<br/>models")]
    entry --> client
    client e1@-->|"владелец и модель"| svc
    svc e2@-->|"строка модели"| db
    db e3@-->|"поля модели"| svc
    svc e4@-->|"факты"| rule
    rule e5@-->|"вердикт"| client
    client e6@-->|"отказ"| fail
    client -->|"разрешение"| provider
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mcc3c 7.2s linear 6s infinite
    class entry entry
    class client,rule,db changed
    class svc,fail unchanged
    class provider unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`modelVerdict` проверяет по порядку: сотрудник включён, модель — модель чата в каталоге, модель включена, у модели отмечен вызов инструментов, право есть и не запрещено, квота не исчерпана. Отказ выключенной модели и модели без инструментов стоит раньше прав, поэтому сотрудник видит свойство модели, а не «нет права». Общий сбой шага пишет отказ в аудит как `access_denied` и заканчивает ход с причиной отказа, как любой отказ вердикта. `ModelClient` читает из разрешения список уровней; остальные новые поля разрешения читает часть `runtime`.

Тот же вердикт спрашивают выбор модели беседы и старт агента, поэтому они отказывают выключенной модели и модели без инструментов без своей проверки. Ещё два места выбора проверяют вызов инструментов по строке каталога. Правило сохранения агента отказывает модели без отметки, только если её не было в прежней версии записи; так же правило уже обращается с моделью, которую администратор добавил в системную запись. Правило моделей по умолчанию отказывает модели чата без отметки и не смотрит на `enabled`, потому что выключенная модель может стоять по умолчанию (AC-04.2).

### Runtime Flows

#### Flow 1: администратор загружает список моделей провайдера

**Starts when:** администратор просит модели провайдера в панели, for AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7

```mermaid
---
title: "Flow 1 · Загрузка списка моделей провайдера"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_mcf1{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mcf1 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mcf1 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mcf1 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_mcf1 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_mcf1 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_mcf1 8.4s linear 6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_mcf1 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    W->>A: GET модели провайдера
    A->>DB: строка провайдера
    Note over A,DB: адрес и ключ, ключ уходит в маску секретов
    A->>P: GET страницы списка с ключом
    alt 401 или 403, другой статус, сеть, 10 секунд
        A-->>W: result key_rejected или unreachable с message
    else 2xx
        P-->>A: страница моделей и курсор
        Note over A: следующие страницы, пока есть курсор, затем разбор по виду
        A->>DB: id моделей каталога этого провайдера
        Note over A,DB: ничего не пишется
        A-->>W: result works и модели с inCatalogue
    end
```

Загрузка не пишет в базу ни одной строки и не пишет аудит, как и проверка подключения; её след — одна запись лога. Сотрудник без прав администратора получает 403 `ADMIN_REQUIRED` до любого запроса к провайдеру (AC-01.7).

#### Flow 2: администратор добавляет выбранные модели

**Starts when:** администратор подтверждает шаг проверки или сохраняет диалог добавления руками, for AC-02.1, AC-02.2, AC-02.3, AC-03.3, AC-03.4, AC-04.6

```mermaid
---
title: "Flow 2 · Добавление моделей списком"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mcf2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_mcf2 7.2s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_mcf2 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_mcf2 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_mcf2 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_mcf2 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_mcf2 7.2s linear 6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    W->>A: POST /api/admin/models со списком моделей
    alt тело не по схеме
        A-->>W: 400 VALIDATION_FAILED, путь models.N.поле
    else провайдер не годится или id занят
        A->>DB: вставка моделей по очереди в транзакции
        Note over A,DB: откат, ни одной новой строки
        A-->>W: 422 MODEL_PROVIDER_INVALID или 409 MODEL_ID_TAKEN с model
    else все модели верны
        A->>DB: строки моделей и admin_change каждой
        Note over A,DB: одна транзакция, модели включены
        A-->>W: 201 список CatalogModel
    end
```

Модель, добавленная из списка, ничем не отличается от добавленной руками: у строки нет отметки источника, и её правят, выключают и удаляют обычными маршрутами (AC-02.4).

#### Flow 3: шаг агента на выключенной модели или модели без инструментов

**Starts when:** runtime даёт агенту шаг, который вызывает модель, for AC-04.3, AC-04.4, AC-06.2

```mermaid
---
title: "Flow 3 · Шаг агента получает вердикт модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mcf3{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mcf3{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mcf3 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mcf3 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_mcf3 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_mcf3 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_mcf3 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_mcf3 8.4s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_mcf3 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant S as Шаг агента
        participant G as AccessService
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    S->>G: вердикт модели для владельца
    G->>DB: строка модели, права, расход
    Note over G,DB: enabled, tool_calling, уровни, предел, PDF
    alt модель выключена или без вызова инструментов
        G-->>S: отказ model_disabled или tools_not_supported
        S->>DB: коммит шага со сбоем и access_denied
        Note over S,DB: failureReason отказа, ход окончен
    else модель доступна
        G-->>S: разрешение с ценой, уровнями, пределом, PDF
        S->>P: вызов модели
        P-->>S: ответ модели
    end
```

Вердикт читает строку модели на каждом вызове, поэтому выключение, включение и снятая отметка действуют со следующего шага без рестарта (AC-03.6). После того как администратор включил модель, следующее сообщение сотрудника начинает новый ход по ветке «модель доступна» (AC-04.4).

### Contract Definitions

Маршруты каталога и провайдеров описаны в [model-providers/design-core.md](../model-providers/design-core.md#contract-definitions); эта часть добавляет один маршрут и меняет поля и причины в остальных. Все маршруты `/api/admin/...` — под `@AdminOnly()`: не администратор получает 403 `ADMIN_REQUIRED`. Тело проверяет схема из `contracts`; нарушение — 400 `VALIDATION_FAILED` со строкой `<путь>: <сообщение>` на каждую ошибку.

#### Для части `web`

- **`GET /api/admin/model-providers/:name/models`** — загружает список моделей провайдера с сохранёнными адресом и ключом и ничего не сохраняет. Returns `ProviderModelsLoad`. Провайдера нет — 404 `MODEL_PROVIDER_NOT_FOUND`. Отказ провайдера — не ошибка маршрута: он приходит в `result`.
- **`POST /api/admin/models`** — тело `{ models }`: от одной до 1000 моделей `CreateCatalogModelBody`. Все модели добавляются в одной транзакции, каждая включена, с записью аудита на модель. Returns 201 со списком `CatalogModel` в порядке тела. Ошибка в любой модели не добавляет ни одной: 400 `VALIDATION_FAILED` с путём `models.<номер>.<поле>`, 409 `MODEL_ID_TAKEN` с id в `model`, 422 `MODEL_PROVIDER_INVALID` с `reason` и id в `model`.
- **`PATCH /api/admin/models/:id`** — тело может нести любое новое поле своего назначения; хватает одного. У модели чата — `reasoningLevels`, `maxOutputTokens`, `toolCalling`, `pdfInput`, `description`, `main`, у любой модели — `enabled`. `null` у `maxOutputTokens` и `description` стирает значение, отсутствие поля оставляет прежнее. Returns `CatalogModel`. Поле другого назначения — 400 `VALIDATION_FAILED`.
- **`GET /api/admin/models`** — каталог по имени. Returns список `CatalogModel` с новыми полями.
- **`PUT /api/admin/model-defaults`** — модель чата без вызова инструментов — 422 `MODEL_DEFAULT_INVALID` с причиной `tools_not_supported` и id в `model`. Выключенная модель принимается.
- **`GET /api/access/models`** — список моделей сотрудника `MyModels`; у каждой `MyModel` новые поля ниже. Выключенная модель остаётся в списке с `unavailableReason: 'model_disabled'`; модели выключенного провайдера в список не попадают.
- **`PUT /api/threads/:threadId/model`** и первое сообщение с выбором — 409 `MODEL_REFUSED` получает причины `model_disabled` и `tools_not_supported`. Уровень выше `off` у модели с пустым списком уровней — `reasoning_not_supported`; проверку уровня по списку модели добавляет часть `runtime` (FR-09).
- **Сохранение агента и глубокого агента в библиотеке** — 422 `RECORD_REJECTED` получает причину `tools_not_supported` с путём `model` и id в `values`, когда модель записи новая и у неё не отмечен вызов инструментов.
- **Сбой агента** — `failureReason` получает `model_disabled` и `tools_not_supported`; обе причины повторяемы: следующее сообщение после правки каталога продолжает работу.
- **Отказ старта** — 409 `START_REFUSED` и исход `refused` вызова `start_agent` и `start_deep_agent` получают причины `model_disabled` и `tools_not_supported` с моделью.

**`ProviderModelsLoad`** — объединение по `result`:

- `result: 'works'` — `models`: список `ProviderModel`, новые модели первыми, когда провайдер сообщает дату появления, иначе в порядке ответа провайдера.
- `result: 'key_rejected' | 'unreachable'` — `message`: статус и текст ответа провайдера до 500 символов через маску секретов, как у `ModelProviderCheck`. Ответ 2xx, который не читается как список моделей, — `unreachable`.

**`ProviderModel`** — модель из ответа провайдера, объединение по `purpose` (AC-01.4). Значение, о котором провайдер не сообщил, у модели чата пусто (`null`), а отметки и уровни берутся из `NEW_CHAT_MODEL_FIELDS` в `contracts` — как у модели чата, добавленной руками.

У обоих назначений:

- `id` — id для каталога: `<провайдер>/<имя у провайдера>`.
- `purpose` — `chat` или `embedding`.
- `name` — имя у провайдера, не длиннее 80 символов, или `null`.
- `inCatalogue` — модель с этим id уже есть в каталоге.

Только у `chat`:

- `contextWindowTokens`, `maxOutputTokens` — целое больше нуля или `null`.
- `reasoningLevels` — уровни модели по возрастанию; пустой список, если провайдер не сообщил.
- `toolCalling` — по умолчанию `true`; `vision`, `pdfInput` — по умолчанию `false`.
- `description` — текст не длиннее 500 символов или `null`.
- `prices` — по одному значению на каждое поле цены из `PRICE_FIELDS` в `contracts`: доллары за миллион токенов или `null`.

У `embedding` нет полей чата и цены: администратор вводит цену ввода и размерность сам, когда добавляет модель в каталог.

**Поля модели каталога** — в `CatalogModel`, в `CreateCatalogModelBody` и в теле правки. У модели эмбеддингов из них есть только `enabled`; поле чата в теле модели эмбеддингов — 400 `VALIDATION_FAILED`.

- `reasoningLevels` — список различных уровней из `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; ответ отдаёт их по возрастанию. Пустой список — модель не рассуждает. В теле создания необязательно, по умолчанию пустой.
- `maxOutputTokens` — предел ответа: целое больше нуля или `null`, когда не задан. Необязательно, по умолчанию `null`.
- `toolCalling` — модель умеет вызывать инструменты. Необязательно, по умолчанию `true`.
- `pdfInput` — модель читает PDF. Необязательно, по умолчанию `false`.
- `description` — описание для сотрудника, от 1 до 500 символов, или `null`. Необязательно.
- `main` — основная модель чата. Есть в строке и в теле правки; новая модель не основная.
- `enabled` — модель включена; есть у модели любого назначения в строке и в теле правки. Новая модель включена.

**`MyModel`** — строка `GET /api/access/models`; к полям из [model-providers/design-core.md](../model-providers/design-core.md#contract-definitions) она несёт:

- `reasoningLevels` — уровни модели по возрастанию; пустой список — модель не рассуждает.
- `vision`, `toolCalling` — отметки модели; `contextWindowTokens` — окно или `null`.
- `description` — как в каталоге.
- `main` — основная модель.
- `unavailableReason` — к значениям `provider_missing`, `provider_disabled`, `provider_key_missing` добавлено `model_disabled`.

**Уровни рассуждения**

- `ReasoningLevelSchema` — `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, по возрастанию. Это уровень беседы и выбора модели беседы.
- `ModelReasoningLevelSchema` — те же значения без `off`: уровни, которые модель поддерживает.

#### Внутри платформы

- **`AccessGate.model`** — разрешающий вердикт несёт `price` — `ModelPrice` из `contracts` (`prices` и `longContext`), по которому считается стоимость вызова, — `reasoningLevels`, `vision`, `pdfInput` и `maxOutputTokens` (`null` — предел не задан). Отказ получает причины `model_disabled` и `tools_not_supported`. Часть `runtime` читает уровни, предел и PDF только отсюда: своих копий каталога пакет `agents` не держит.
- **`AccessGate.embedding`** — отказ получает причину `model_disabled`, когда выключена модель эмбеддингов по умолчанию.

### Data Model

У таблицы `models` удаляется колонка `reasoning` и появляются семь колонок:

- `reasoning_levels` — массив текстов, не пустое значение, по умолчанию пустой; проверка держит в нём только шесть уровней модели.
- `max_output_tokens` — nullable целое с проверкой «больше нуля».
- `tool_calling` — булева, по умолчанию `true`; `pdf_input` — булева, по умолчанию `false`.
- `description` — nullable текст.
- `enabled` — булева, по умолчанию `true`; `main` — булева, по умолчанию `false`, проверка «`main` только у модели чата».

У модели эмбеддингов правила каталога пишут пустые уровни, `tool_calling` и `pdf_input` — `false`, остальные поля чата — пусто, как они пишут нули цен вывода и кэша. Проверка набора значений в CHECK колонки `conversations.reasoning` строится из `ReasoningLevelSchema`, поэтому она принимает семь уровней в той же пересобранной базовой миграции. Изменение схемы пересобирает базовую миграцию `pnpm db:generate`; встроенных строк моделей нет, а модели посева создаются через API.

## Security Considerations

- **Authentication & Authorization**: новый маршрут загрузки и маршрут создания закрыты `@AdminOnly()`. Список моделей сотрудника и выбор модели беседы остаются за сеансом сотрудника и показывают только разрешённые ему модели.
- **Input Validation**: тела проверяют схемы `contracts`; назначение модели и провайдера проверяют правила каталога в `AccessService`; база держит проверки значений. Ответ провайдера — чужие данные: адаптер берёт только известные поля нужного типа, отбрасывает неизвестные уровни и отрицательные цены, обрезает имя и описание по пределу каталога, а модель с этими данными попадает в каталог только после проверки администратором.
- **Sensitive Data Handling**: ключ провайдера уходит только в заголовке запроса к своему провайдеру; сообщение отказа проходит маску секретов; запись лога загрузки называет провайдера, исход, число моделей и длительность, без ключа и пути адреса (NFR-01).

## Risks and Mitigation

- **Провайдер сообщил о модели неверно или не всё** — агенты увидят ошибку, которую администратор не заметил; вероятность средняя, особенно у `openai_compatible`. Шаг проверки показывает каждое значение до добавления, поля без значения пусты, а не угаданы, и любое поле правится в каталоге со следующего вызова.
- **Anthropic не отдаёт `capabilities` на версии заголовка платформы** — уровни, картинки и PDF придут пустыми; вероятность низкая. Администратор вводит их на шаге проверки; проверяется при сборке.
- **Провайдер меняет форму ответа списка** — загрузка вернёт `unreachable` с сообщением, а добавление руками продолжит работать; вероятность низкая.
- **Список «стандартных» уровней `low`, `medium`, `high` не совпадает с уровнями модели** — у моделей, о которых провайдер сообщает только «рассуждает», так и будет; вероятность высокая. Значение видно на шаге проверки, а часть `runtime` при вызове берёт ближайший поддержанный уровень.
- **Модель чата по умолчанию без вызова инструментов** — снятая отметка оставит заголовки бесед без модельного заголовка: вызов заголовка получит отказ `tools_not_supported` и возьмёт первые слова сообщения; вероятность низкая. Правило моделей по умолчанию не даёт выбрать такую модель заново.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-05 | Убрана дата отключения модели: колонка `shutdown_at`, поле `shutdownAt` и его разбор в ответах провайдеров |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-13 | Сверка с кодом: отметку `inCatalogue` ставит `ModelProvidersAdminService` по `ModelsRepository`; `ProviderModel` — объединение по `purpose`; цена вердикта — `ModelPrice`, поля цены — `PRICE_FIELDS` |
