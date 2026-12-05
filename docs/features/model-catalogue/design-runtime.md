# Каталог моделей, загрузка у провайдера и выбор модели — дизайн части `runtime`

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-catalogue.md#contract-definitions](./design-catalogue.md#contract-definitions)

## Snapshot

**Overview.** Каждый вызов модели в шаге агента спрашивает вердикт доступа, и после части `catalogue` вердикт несёт уровни рассуждения модели, её предел ответа и отметку чтения PDF. Эта часть заставляет вызов слушаться этих полей. Одна чистая функция выбирает уровень, с которым уходит запрос: уровень беседы, если модель его поддерживает, иначе ближайший ниже, а уровень `off` у рассуждающей модели становится её самым низким уровнем. Поэтому `glm-5.3` больше не рассуждает на максимум. Предел ответа берётся у модели, PDF уходит по отметке модели, а текст рассуждения идёт в ленту частями тем же каналом, что текст ответа. Сбойный вызов, о расходе которого сообщил провайдер, пишется в журнал затрат.

- **Не меняется**: путь шага агента и его сбои, журнал затрат и квоты, вердикт доступа (его меняет часть `catalogue`), то, как каждый провайдер переводит уровень в свой запрос.
- **Главный риск**: провайдер-посредник `kimchi` может не передать `glm-5.3` уровень рассуждения; это проверяется при сборке ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Уровень вызова выбирает одна чистая функция по запрошенному уровню и уровням модели; запрос без рассуждения уходит только к модели без уровней

Сессия агента хранит запрошенный уровень: выбор сотрудника, унаследованный уровень или `off`. Перед каждым запросом `ModelClient` переводит его в отправляемый уровень одной функцией по образцу [pure-decision.md](../../code-system/patterns/pure-decision.md): вход — запрошенный уровень и список уровней из вердикта, выход — уровень запроса. Функция лежит в `contracts` рядом с `recommendedReasoningLevel`, потому что по ней же веб показывает уровень беседы; `agents` берёт её оттуда. Правило:

- у модели нет уровней — запрос уходит без настройки рассуждения, как сегодня (AC-10.3);
- запрошенный уровень есть у модели — он и уходит;
- иначе уходит ближайший уровень модели ниже запрошенного, а если ниже нет — самый низкий уровень модели. `off` ниже любого уровня, поэтому рассуждающая модель на `off` получает свой самый низкий уровень (AC-10.1, AC-10.2).

Хранимый уровень сессии не меняется: если администратор поменяет уровни модели, следующий вызов снова выберет уровень по правилу. Значение «не рассуждать» (`none` в AI SDK, `thinking: disabled` у Anthropic) не уходит никогда: рассуждающую модель без рассуждения PRD не вызывает (Won't Have), а модель без уровней идёт без настройки. Своего правила у провайдеров нет: функция одна, потому что уровни модели уже записаны в каталоге в общем наборе (`design-catalogue.md` KD-1).

#### KD-2: Перевод уровня в запрос провайдера остаётся за AI SDK; адаптер вида добавляет только просьбу Gemini вернуть текст рассуждения

Отправляемый уровень идёт в одну настройку вызова `reasoning`, а пакет провайдера AI SDK переводит её сам: у Anthropic — адаптивное рассуждение с усилием или бюджет токенов, у Gemini — `thinkingLevel` или `thinkingBudget`, у OpenAI-совместимой службы — поле `reasoning_effort` с тем же значением, без перевода. Поэтому уровни модели в каталоге — те значения, которые принимает её провайдер. Своих таблиц перевода платформа не держит: пакеты AI SDK уже знают модели своих провайдеров, а их таблицы обновляются с версией пакета.

Gemini присылает текст рассуждения, только когда запрос просит `includeThoughts`, а AI SDK этого не ставит (AC-11.1). Это зависит от вида провайдера, поэтому у адаптера вида появляются опции запроса с рассуждением — постоянное значение, как его отметка кэша. У Gemini это просьба вернуть текст рассуждения, у двух других видов — ничего: Anthropic с адаптивным рассуждением и OpenAI-совместимая служба присылают текст сами. Опции уходят только в вызов с уровнем.

#### KD-3: Уровень новой сессии задаётся один раз при её создании: корень без выбора получает рекомендуемый уровень, сабагент — уровень родителя

Все пути создания сессии сходятся в `Sessions.ensureSession`, поэтому правило стартового уровня живёт там, а не в каждом из трёх путей запуска сабагента.

```mermaid
---
title: "Уровень, с которым создаётся сессия"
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
    entry(["▶ создаётся сессия"])
    root{"корень<br/>беседы?"}
    given{"уровень задан<br/>при старте?"}
    chosen["заданный уровень"]
    recommended["рекомендуемый уровень<br/>модели из вердикта"]
    parent["уровень сессии<br/>родителя"]
    entry --> root
    root -->|"да"| given
    root -->|"нет"| parent
    given -->|"да"| chosen
    given -->|"нет"| recommended
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class root,given changed
    class chosen unchanged
    class recommended,parent new
```

Рекомендуемый уровень считает функция `recommendedReasoningLevel` в `contracts`: ей же пользуется веб, когда сотрудник переключает модель беседы (AC-09.3). Уровни модели для неё `Sessions` берёт из вердикта `AccessGate.model`, потому что пакет `agents` читает каталог только через вердикт; отказ вердикта даёт `off`, и шаг всё равно закончится этим отказом. Сабагент берёт хранимый уровень родителя, а не отправленный: у его модели свои уровни, и правило KD-1 применится к ним (AC-12.1). Смена уровня беседы доходит до корня со следующим ходом, как смена модели, поэтому сабагенты, запущенные до неё, остаются на прежнем уровне (AC-12.3).

Служебные вызовы получают `off` и правило KD-1 поднимает его до самого низкого уровня модели: сжатие истории и суждения тренера уже передают `off`, а заголовок беседы идёт через `completeText` на `off`. Тренер создаёт корни обучения и прогона с явным `off`, а агенты, которых он запускает внутри, наследуют его (AC-13.3).

#### KD-4: Предел ответа приходит из вердикта; модель без предела получает постоянный предел в коде, переменная окружения удаляется

`ModelClient` ставит запросу предел ответа модели из вердикта, а при `null` — постоянный предел AC-08.2 в коде пакета `agents`. Переменная `AGENT_MAX_OUTPUT_TOKENS` и её поле в настройках пакета удаляются (PRD, Constraints): настройки живут в базе, а предел — свойство модели. Вердикт читается на каждом вызове, поэтому новый предел действует со следующего вызова (AC-08.3).

`completeText` получает от вызывающего предел ответа без рассуждения. Когда отправляемый уровень не `off`, рассуждение делит предел с ответом, поэтому вызов берёт предел модели, как шаг агента; иначе остаётся предел вызывающего. Заголовок беседы так и сохраняет короткий предел у модели без рассуждения, а у рассуждающей модели успевает дописать заголовок после рассуждения (AC-13.2). Ожидание заголовка растёт с 8 до 30 секунд для любой модели: рассуждение на самом низком уровне занимает секунды, а модель без рассуждения отвечает раньше и не ждёт дольше.

#### KD-5: Сбойный вызов пишется в журнал с расходом, который сообщил провайдер

Сегодня клиент хода бросает ошибку вызова раньше, чем читает расход, и `ModelClient` пишет строку журнала сбойного вызова, только если уже пришёл текст ответа, — и то оценкой. Вызов `glm-5.3`, который потратил предел на рассуждение, не оставлял строки совсем. Теперь клиент хода после ошибки ещё читает расход из ответа Mastra и бросает ошибку вместе с ним, когда провайдер сообщил хотя бы один токен. `ModelClient` выбирает строку журнала так:

- провайдер сообщил расход — строка с этим расходом по цене вердикта (AC-15.1);
- не сообщил, но уже пришла хотя бы одна часть текста ответа или запрос оборвала отмена — строка с оценкой, как сегодня; части рассуждения в этом правиле не считаются;
- иначе строки нет (AC-15.2).

Строка журнала входит в месячный расход и квоту так же, как строка ответа, поэтому учёт расхода и квот не меняется. Причина сбоя шага остаётся прежней: изменилось только, что записано в журнал.

#### KD-6: Текст рассуждения идёт в ленту тем же каналом, что текст ответа, с полем вида части

Части текста ответа уже идут от `ModelClient` через `DeltaPublisher`, NOTIFY в Postgres и `LiveHub` в событие `delta` потока `GET /events`. Клиент хода теперь читает полный поток Mastra вместо потока текста и отдаёт части рассуждения тем же путём, а часть получает вид `text` или `reasoning` (AC-11.2). Смещение части считается отдельно для каждого вида от нуля в каждом вызове, а `DeltaPublisher` склеивает части в окне по агенту и виду. Второй канал не нужен: у частей тот же получатель, тот же фильтр по владельцу и то же правило «потерянная часть лечится перечитыванием истории» ([ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md)). Полный текст рассуждения, как сегодня, записывается в ответ модели при коммите шага (AC-11.3).

#### KD-7: PDF уходит по отметке модели из вердикта, а проверка уровня беседы — по списку уровней модели

Правило доставки файлов спрашивает отметку `pdfInput` вердикта вместо постоянной отметки PDF адаптера вида, и отметка PDF уходит из адаптера (AC-14.1, AC-14.2). Предел размера PDF и картинок остаётся у адаптера: его задаёт провайдер, а не модель.

Выбор модели и уровня беседы проверяет то же правило `modelChoiceRefusal`: уровень принимается, если он есть у модели или если это `off` у модели без уровней. Иначе выбор получает отказ с прежней причиной `reasoning_not_supported`, которая теперь значит «у модели нет такого уровня» (AC-09.1). `off` у рассуждающей модели тоже отказывается: такого уровня нет среди уровней модели, которые показывает выбор (AC-18.5). Первое сообщение с моделью без уровня создаёт беседу на рекомендуемом уровне модели (AC-09.2).

## Terms

Уровень рассуждения, рассуждающая модель, самый низкий и рекомендуемый уровень, предел ответа, ход и шаг, сабагент — по [PRD](./prd.md#terms). Вердикт модели и адаптер вида — по [design-catalogue.md](./design-catalogue.md#terms).

- **Запрошенный уровень** — уровень, который хранит сессия агента: выбор сотрудника, уровень родителя или `off`.
- **Отправляемый уровень** — уровень, с которым уходит запрос к провайдеру после правила KD-1.
- **Журнал затрат** — строки вызовов модели с расходом токенов и ценой; по ним считаются месячный расход и квота сотрудника.
- **Часть (delta)** — кусок текста, который модель уже написала, пока шаг ещё идёт; лента дописывает его к строке ответа или рассуждения.
- **Клиент хода** — обёртка над Mastra, которая шлёт один запрос модели и отдаёт части текста по мере генерации.

## Part

- **Prerequisite ADRs**: [ADR-0001](../../adr/ADR-0001-durable-runtime-owner.md) — части живут только в буфере, история лечит потерю; [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md) — модель вызывается через Mastra и AI SDK; [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) — каталог доходит до агентов только через `AccessGate`; [ADR-0019](../../adr/ADR-0019-model-provider-registry-in-agents.md) — всё, что зависит от вида провайдера, живёт в адаптере вида пакета `agents`.

**Out of scope**

- Поля модели, вердикт, его отказы `model_disabled` и `tools_not_supported` и их проверка при выборе и старте — часть `catalogue`. Эта часть только даёт обоим отказам текст сбоя вызова модели.
- Экраны: выбор модели и глубины, переключение модели с рекомендуемым уровнем, строка рассуждения, которая дописывается по частям, — часть `web`.
- Сжатие истории, его порог и окно модели не меняются, кроме уровня и предела вызова сжатия.
- Путь шага агента, его сбои и повторы, суждения тренера и их модель не меняются.
- Перевод уровня в поля запроса каждого провайдера остаётся у пакетов AI SDK (KD-2).

**Constraints**

- **PoC, без совместимости.** `AGENT_MAX_OUTPUT_TOKENS` удаляется без замены, второй тип уровня в клиенте хода уходит в пользу `ReasoningLevel` из `contracts`, событие `delta` меняет форму в один шаг вместе с вебом.
- **Каталог только через вердикт** (ADR-0015): уровни, предел и PDF вызов и старт сессии читают только из `AccessGate.model`.
- **Настройки в базе** (корневой `CLAUDE.md`): предел ответа живёт у модели, постоянный предел для модели без предела — значение в коде, не переменная окружения.
- **Текст рассуждения не попадает в лог** (`turn-context` Security): запись вызова называет запрошенный и отправленный уровни и число частей рассуждения.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Правило отправляемого уровня в `contracts` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | Правило нужно и `agents`, и вебу. Проверены `modelChoiceRefusal` (решает, принять ли выбор, а не какой уровень отправить) и перевод AI SDK (знает только модели из своих таблиц, а OpenAI-совместимую службу не переводит) (KD-1) |
| `recommendedReasoningLevel` в `contracts` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | Правило нужно и вебу, и `agents`; стартового уровня кроме `off` сегодня никто не выбирает (KD-3) |
| `ModelClient`: уровень, предел и PDF из вердикта | [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md) | extended | Список уровней вместо отметки, предел ответа, `pdfInput` (KD-1, KD-4, KD-7) |
| `modelChoiceRefusal` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Уровень проверяется по списку уровней модели (KD-7) |

## Acceptance Criteria

### FR-08: Предел ответа модели

- From the PRD: AC-08.1, AC-08.2, AC-08.3
- Вызов `completeText` на рассуждающей модели берёт предел ответа модели, а на модели без рассуждения — предел вызывающего (KD-4).
- После сборки ни код, ни настройки пакета `agents` не читают `AGENT_MAX_OUTPUT_TOKENS`, а `api` стартует без этой переменной.

### FR-09: Уровень беседы из уровней модели

- From the PRD: AC-09.4
- Выбор уровня, которого нет у модели беседы, в том числе `off` у рассуждающей модели, — 409 `MODEL_REFUSED` с причиной `reasoning_not_supported`, и выбор беседы не меняется (AC-09.1).
- Беседа, созданная без уровня на рассуждающей модели, — первым сообщением без уровня, по расписанию или стартом агента — хранит рекомендуемый уровень модели; на модели без рассуждения — `off` (AC-09.2).
- Веб переключает модель беседы с уровнем от `recommendedReasoningLevel`, если текущего уровня у новой модели нет, а сервер принимает такой выбор (AC-09.3).

### FR-10: Рассуждающая модель всегда получает свой уровень

- From the PRD: AC-10.2, AC-10.3
- Вызов на `off` к модели с уровнями `low`, `medium`, `high` уходит на `low`; запись лога вызова называет запрошенный уровень `off` и отправленный `low` (AC-10.1).
- Проверка ответа текстом у `glm-5.3` через `kimchi` (AC-10.1) — проверка при сборке ([Risks and Mitigation](#risks-and-mitigation)); в CI граница провайдера подменена.

### FR-11: Рассуждение у всех провайдеров и по мере генерации

- From the PRD: AC-11.1, AC-11.3
- Пока шаг идёт, поток `GET /events` получает события `delta` с `kind: 'reasoning'` раньше первого события с `kind: 'text'` того же агента, если модель рассуждает перед ответом (AC-11.2).
- Вызов сжатия истории, суждения тренера и `completeText` частей не публикуют, как сегодня.

### FR-12: Сабагент наследует уровень родителя

- From the PRD: AC-12.1, AC-12.2
- Сабагент, запущенный `start_agent`, `start_deep_agent` или `task`, хранит уровень сессии родителя на момент запуска; смена уровня беседы доходит до корня со следующим ходом, и сабагенты, запущенные после этого, получают новый уровень (AC-12.3).

### FR-13: Служебные вызовы на самом низком уровне

- From the PRD: AC-13.1, AC-13.2, AC-13.3

### FR-14: PDF по отметке модели

- From the PRD: AC-14.1, AC-14.2

### FR-15: Расход сбойного вызова учитывается

- Вызов, который закончился ошибкой без расхода провайдера до первой части текста ответа, строки не оставляет (AC-15.2). Вызов, у которого текст ответа уже начался, оставляет строку с оценкой, как сегодня (KD-5).
- Одна интеграционная проверка на уровне журнала затрат: подменённый провайдер шлёт только рассуждение, заканчивает его по пределу и сообщает расход; Mastra завершает вызов ошибкой, а в журнале есть строка вызова с этим расходом по цене каталога, и месячный расход сотрудника её включает (AC-15.1).

## Design

### Architecture (C1–C4)

C1 не рисуется: люди, провайдеры и граница платформы не меняются.

#### C2 · Containers

Шаг агента в `api` вызывает модель с отправляемым уровнем и пределом, части рассуждения и строка расхода уходят в Postgres, а `LiveHub` того же `api` отдаёт части в ленту.

```mermaid
---
title: "C2 · Containers — вызов рассуждающей модели"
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
    @keyframes lit_mrc2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mrc2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ шаг агента<br/>вызывает модель"])
    subgraph platform["Overture OS"]
        api["1 · api<br/>шаг агента и LiveHub"]
        db[("Postgres<br/>журнал и NOTIFY")]
        web["web<br/>лента беседы"]
    end
    provider(["провайдер модели"])
    entry --> api
    api e1@-->|"запрос с уровнем"| provider
    provider e2@-->|"рассуждение частями"| api
    api e3@-->|"части и расход"| db
    db e4@-->|"части рассуждения"| api
    api e5@-->|"delta reasoning"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc2 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc2 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc2 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc2 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc2 6s linear 4.8s infinite
    class entry entry
    class api,web changed
    class db,provider unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
```

Схема Postgres не меняется: строка расхода — та же строка журнала, а NOTIFY — тот же канал частей. Веб меняется только в чтении события `delta`; его строит часть `web`.

#### C3 · Components: api

**api — вызов модели в шаге агента**

```mermaid
---
title: "C3 · Components — api, вызов модели в шаге агента"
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
    @keyframes litr_mrc3a{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#9ec1f7;stroke-width:2px}}
    @keyframes lit_mrc3a{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента"])
    subgraph apibox["api"]
        step["1 · шаг модели<br/>запрошенный уровень сессии"]
        client["2 · ModelClient<br/>уровень, предел, PDF, журнал"]
        gate["3 · AccessService<br/>вердикт модели"]
        rule["4 · правило уровня<br/>уровень запроса"]
        turn["5 · клиент хода<br/>адаптер вида и Mastra"]
        ledger["6 · TokenLedger<br/>строка расхода"]
    end
    db[("Postgres")]
    provider(["провайдер модели"])
    entry --> step
    step e1@-->|"уровень и сообщения"| client
    client e2@-->|"владелец и модель"| gate
    gate e3@-->|"строка модели"| db
    gate e4@-->|"вердикт"| client
    client e5@-->|"уровни модели"| rule
    rule e6@-->|"уровень запроса"| client
    client e7@-->|"уровень и предел"| turn
    turn e8@-->|"запрос"| provider
    provider e9@-->|"ответ или ошибка"| turn
    turn e10@-->|"ответ и расход"| client
    client e11@-->|"расход вызова"| ledger
    ledger e12@-->|"строка журнала"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 9.6s infinite
    classDef r10 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3a 14.4s linear 10.8s infinite
    classDef w11 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc3a 14.4s linear 12s infinite
    classDef w12 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc3a 14.4s linear 13.2s infinite
    class entry entry
    class client,turn changed
    class rule new
    class step,gate,ledger,db,provider unchanged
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
    class e11 w11
    class e12 w12
```

`ModelClient` спрашивает вердикт один раз до запроса, как сегодня, и из разрешения берёт уровни, предел ответа и `pdfInput`. Правило уровня выбирает отправляемый уровень (KD-1); по нему же `ModelClient` решает, возвращать ли провайдеру части рассуждения прошлых ответов, как сегодня решал по отметке. Клиент хода берёт у адаптера вида опции запроса с рассуждением, когда уровень не `off` (KD-2), и шлёт уровень в одну настройку `reasoning` Mastra. После ошибки клиент хода читает расход ответа и бросает ошибку вместе с ним; `ModelClient` выбирает строку журнала по KD-5 и разбирает причину сбоя по исходной ошибке, как сегодня. `modelRefusalMessage` получает тексты отказов `model_disabled` и `tools_not_supported`.

**api — рассуждение по мере генерации**

```mermaid
---
title: "C3 · Components — api, части рассуждения в ленту"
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
    @keyframes lit_mrc3b{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mrc3b{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель пишет рассуждение"])
    subgraph apibox["api"]
        turn["1 · клиент хода<br/>части текста и рассуждения"]
        client["2 · ModelClient<br/>смещение по виду части"]
        pub["3 · DeltaPublisher<br/>окно по агенту и виду"]
        hub["4 · LiveHub<br/>событие delta"]
    end
    web["web<br/>лента беседы"]
    db[("Postgres<br/>NOTIFY")]
    entry --> turn
    turn e1@-->|"часть рассуждения"| client
    client e2@-->|"часть с видом"| pub
    pub e3@-->|"NOTIFY"| db
    db e4@-->|"часть с видом"| hub
    hub e5@-->|"delta reasoning"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc3b 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc3b 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_mrc3b 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3b 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mrc3b 6s linear 4.8s infinite
    class entry entry
    class turn,client,pub,hub,web changed
    class db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
```

Клиент хода читает полный поток Mastra: часть текста идёт в получатель текста, часть рассуждения — в получатель рассуждения. `ModelClient` держит смещение каждого вида от нуля и копит для `textOf` только текст ответа, как сегодня. Вызовы без публикации частей — сжатие, суждения тренера, `completeText` — не публикуют ни один вид. `DeltaPublisher` открывает окно склейки на пару «агент и вид», поэтому часть рассуждения не задерживает часть ответа, а `LiveHub` пропускает вид в событие без изменений.

#### Как правило уровня выбирает уровень запроса

Таблица показывает, какой уровень уходит в запрос при разных уровнях модели; правило — KD-1.

| Уровни модели | Запрошен | Уходит в запрос |
|---|---|---|
| нет | любой | без настройки рассуждения |
| `low`, `medium`, `high` | `medium` | `medium` |
| `low`, `medium`, `high` | `off` | `low` |
| `low`, `medium`, `high` | `max` | `high` |
| `medium`, `high` | `low` | `medium` — ниже нет, берётся самый низкий |
| `xhigh`, `max` | `max` | `max` |

### Runtime Flows

#### Flow 1: шаг агента на рассуждающей модели

**Starts when:** runtime даёт агенту шаг, который вызывает модель, for AC-08.1, AC-08.2, AC-08.3, AC-10.1, AC-10.2, AC-10.3, AC-11.1, AC-11.2, AC-11.3, AC-14.1, AC-14.2

```mermaid
---
title: "Flow 1 · Шаг агента на рассуждающей модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_mrf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes lit_mrf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mrf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mrf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mrf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_mrf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_mrf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_mrf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_mrf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_mrf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_mrf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    W->>A: GET /events, поток беседы
    A->>DB: вердикт модели для владельца
    Note over A,DB: уровни, предел ответа, pdfInput, цена
    A->>P: запрос с отправляемым уровнем и пределом
    Note over A: уровень по правилу, PDF только при pdfInput
    P-->>A: части рассуждения
    A-->>W: delta с kind reasoning
    P-->>A: части ответа и расход
    A-->>W: delta с kind text
    A->>DB: строка журнала по расходу вызова
    Note over A,DB: своей записью, до коммита шага
    A->>DB: коммит шага, ответ модели с рассуждением
    Note over A,DB: полный текст рассуждения в истории
```

Если у модели не отмечено чтение PDF, файл уходит в запрос только строкой с именем, видом и размером, и шаг идёт дальше (AC-14.2). Если вызов обрезан по пределу ответа, ответ помечается обрезанным, как сегодня.

#### Flow 2: вызов закончился ошибкой

**Starts when:** провайдер или Mastra заканчивает вызов модели ошибкой, for AC-15.1, AC-15.2

```mermaid
---
title: "Flow 2 · Сбойный вызов и журнал затрат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mrf2{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mrf2{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mrf2 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mrf2 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mrf2 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_mrf2 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_mrf2 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_mrf2 9.6s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_mrf2 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_mrf2 9.6s linear 8.4s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    W->>A: GET /events, поток беседы
    A->>P: запрос модели
    alt провайдер сообщил расход до ошибки
        P-->>A: ошибка и расход
        A->>DB: строка журнала с этим расходом по цене вердикта
        Note over A,DB: входит в месячный расход и квоту
    else расхода нет
        P-->>A: ошибка без расхода
        A->>DB: строка с оценкой, только если ответ уже начался
    end
    A->>DB: коммит шага со сбоем
    Note over A,DB: причина сбоя по исходной ошибке, как сегодня
    A-->>W: событие изменения беседы
```

Строка журнала пишется своей записью до коммита шага, как сегодня, поэтому она остаётся, даже если шаг потерян.

#### Flow 3: сотрудник выбирает уровень беседы

**Starts when:** сотрудник меняет модель или уровень в выборе беседы, for AC-09.1, AC-09.3, AC-09.4

```mermaid
---
title: "Flow 3 · Выбор модели и уровня беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mrf3{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mrf3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_mrf3 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mrf3 6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_mrf3 6s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_mrf3 6s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_mrf3 6s linear 4.8s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    W->>A: PUT модели беседы с моделью и уровнем
    A->>DB: вердикт модели и готовность провайдера
    Note over A,DB: уровни модели
    alt уровня нет у модели, в том числе off у рассуждающей
        A-->>W: 409 MODEL_REFUSED reasoning_not_supported
    else уровень модели или off у модели без уровней
        A->>DB: выбор на следующий ход
        Note over A,DB: прежний уровень сабагентов не меняется
        A-->>W: 200 выбор
    end
```

При переключении модели веб сам ставит рекомендуемый уровень новой модели, если текущего у неё нет, поэтому сервер получает выбор, который принимает (AC-09.3).

### Contract Definitions

#### Для части `web`

- **Событие `delta` потока `GET /events`** — часть текста, который агент пишет сейчас. `data` несёт `agentId`, `kind`, `offset` и `text`. `kind` — `text` для текста ответа или `reasoning` для текста рассуждения. `offset` — где часть начинается в тексте этого вида в текущем вызове модели; у каждого вида смещение начинается с нуля в каждом вызове. Часть со смещением 0 начинает текст своего вида заново, а накопленный текст другого вида того же агента остаётся: первая часть ответа приходит со смещением 0 после частей рассуждения того же вызова. Части рассуждения обычно приходят раньше частей ответа. Потерянная часть не повторяется: после коммита шага история несёт полный текст ответа и рассуждения, и он заменяет накопленные части.
- **`PUT /api/threads/:threadId/model`** — уровень принимается, если он есть в `reasoningLevels` модели или если это `off` у модели с пустым списком. Иначе — 409 `MODEL_REFUSED` с причиной `reasoning_not_supported`, и выбор беседы не меняется. Причина значит «у модели нет такого уровня» и покрывает и уровень выше `off` у модели без рассуждения, и `off` у рассуждающей модели.
- **`POST /api/threads/:threadId/messages`, первое сообщение** — `model` без `reasoning` создаёт беседу на рекомендуемом уровне модели; `reasoning` проверяется по тому же правилу, что в `PUT`. Первое сообщение без `model` создаёт беседу на рекомендуемом уровне модели, которую выбрал старт.
- **`recommendedReasoningLevel`** — чистая функция `contracts`: по списку уровней модели возвращает `medium`, если он есть, иначе самый низкий уровень списка, а для пустого списка — `off`. Веб зовёт её, когда сотрудник переключает модель беседы на модель без текущего уровня (AC-09.3) и чтобы пометить рекомендуемый уровень в выборе (AC-18.5).
- **Уровень беседы в представлении беседы** — представление несёт хранимый запрошенный уровень, и он не меняется. Выбор показывает уровень, с которым на самом деле уйдёт вызов: веб считает его функцией отправляемого уровня из `contracts` (KD-1) по хранимому уровню и уровням модели. Если администратор потом поменяет уровни модели, хранимый уровень может не входить в её список, и выбор показывает уровень по правилу KD-1.

#### Внутри платформы

- **`AccessGate.model`** — потребляется по [design-catalogue.md](./design-catalogue.md#внутри-платформы): уровни, предел ответа и `pdfInput` разрешения читают `ModelClient` и `Sessions`.
- **`ON_TEXT_DELTA`** — получатель частей `ModelClient`; часть `TextDelta` получает поле `kind` с теми же значениями, что событие `delta`, и смещение по виду. Сбой получателя по-прежнему только пишется в лог.
- **`ModelClient.completeText`** — `maxOutputTokens` запроса — предел ответа без рассуждения; на рассуждающей модели вызов берёт предел модели или постоянный предел (KD-4). Отказы и ошибки не меняются.
- **Настройки пакета `agents`** — поля предела ответа и переменной `AGENT_MAX_OUTPUT_TOKENS` нет.

## Security Considerations

- **Authentication & Authorization**: новых входов нет. Части рассуждения идут только в потоки владельца беседы тем же фильтром `LiveHub`, что части ответа.
- **Input Validation**: уровень выбора проверяет схема `contracts` и правило `modelChoiceRefusal` по уровням модели из вердикта.
- **Sensitive Data Handling**: текст рассуждения не пишется в лог; запись вызова называет запрошенный и отправленный уровни, предел ответа и число частей рассуждения. Расход сбойного вызова пишется в лог числами, без тела ответа провайдера сверх того, что лог пишет сегодня через маску секретов.

## Risks and Mitigation

- **`kimchi` не передаёт `glm-5.3` поле `reasoning_effort` или модель не принимает самый низкий уровень из каталога** — модель продолжит рассуждать на максимум и тратить предел ответа; вероятность средняя. При сборке один вызов `glm-5.3` через `kimchi` на каждом уровне из каталога показывает, меняется ли расход рассуждения и приходит ли текст ответа; по итогу уровни модели в каталоге получают те значения, что модель принимает. Если поле не доходит, администратор поднимает предел ответа модели (FR-08), а вызов, который всё же потратил предел, теперь стоит в журнале затрат (KD-5).
- **Расход на `off` растёт у рассуждающих моделей** — каждый такой вызов оплачивает немного рассуждения, включая сжатие и заголовки; вероятность высокая, это решение PRD. Запись вызова называет запрошенный и отправленный уровни, поэтому рост виден в логе.
- **Уровень из каталога, которого провайдер не знает** — у OpenAI-совместимой службы значение уходит без перевода, и провайдер может отклонить запрос; вероятность средняя при ручном вводе. Шаг заканчивается сбоем `model_error` с ответом провайдера в логе, и администратор правит уровни модели со следующего вызова.
- **Расход после ошибки недоступен в другой версии Mastra** — сбойный вызов снова останется без строки; вероятность низкая. Интеграционная проверка FR-15 идёт через настоящий Mastra и подменённого провайдера и падает при таком изменении.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-05 | Функция отправляемого уровня перенесена в `contracts`; выбор уровня в вебе показывает уровень, с которым уйдёт вызов |
