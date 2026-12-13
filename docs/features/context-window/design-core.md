# Окно модели и порог сжатия — дизайн части `core`

**Status:** На утверждении · **Date:** 2026-12-04 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** У модели чата в каталоге есть окно в токенах, которое вводит администратор. Перед каждым шагом, который вызывает модель, агент спрашивает у каталога окно модели своей беседы и считает порог сжатия: 90% окна, а без окна — постоянные 200 000 токенов. Шаг, который начинает ход, сначала переносит в беседу модель, выбранную сотрудником, и только потом считает порог, поэтому порог всегда берётся от модели следующего вызова. Когда сжимать историю по этому порогу и что делать после переполнения, решает правило выбора работы шага ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-1).

- **Не меняется**: запрос сводки и шаг сжатия, правило выбора работы шага (`context-compaction`), отметка переполнения и превью результатов инструментов, экраны сотрудника.
- **Главный риск**: окно вводит человек; число больше настоящего оставляет модель переполняться ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет; решение PRD о модели, которая пишет сводку после смены модели, принято по рекомендованному варианту (KD-5).

### Key Decisions

#### KD-1: Окно — необязательная колонка модели каталога, только у моделей чата

Окно — свойство конкретной модели, и администратор правит его там же, где цены и способности модели. Поэтому окно — nullable целая колонка строки `models` с проверкой «больше нуля», по тому же образцу, что отметки «умеет рассуждать» и «видит картинки» ([model-capability-flag.md](../../code-system/patterns/model-capability-flag.md)): колонка, одно поле `contextWindowTokens` в контрактах каталога и правила каталога в `apps/api`. Пустое значение законно и значит «окно не задано».

Окно есть только у моделей чата: сервер отклоняет поле в теле создания и правки модели эмбеддингов (AC-01.4). Порог длинного контекста, который у модели уже есть, на роль окна не годится: это граница цены провайдера, и у большинства моделей её нет. Строка настроек на всю платформу ([keyed-settings.md](../../code-system/patterns/keyed-settings.md)) тоже не годится: окно разное у каждой модели.

#### KD-2: Окно приходит в разрешающем вердикте модели, который шаг спрашивает один раз

Пакет `agents` знает каталог моделей только через порт `AccessGate`, который реализует `AccessService` в `apps/api` ([ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md)). Отметки способностей приходят в разрешающем вердикте модели, и окно `contextWindowTokens` приходит в нём же. Шаг спрашивает вердикт один раз, до выбора между сжатием и вызовом модели, после того как выбрал модель хода; окно для порога берёт из него, а тот же вердикт передаёт в вызов модели ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-3). Отказ в вердикте окна не несёт: порог тогда без окна, и вызов кончается отказом.

Прочитать строку `models` прямо из пакета `agents` — это второй путь к каталогу мимо порта, а образец отметок прямо запрещает пакету держать свои копии каталога. Хранить окно в памяти процесса нельзя: окно, которое администратор поменял, должно действовать со следующего шага (AC-02.4). Лишнего чтения нет: вердикт, который вызов требует в любом случае, шаг читает один раз и передаёт дальше.

#### KD-3: Порог — чистое правило пакета `agents`

Правило порога `compactionThreshold` живёт рядом с правилом выбора работы шага, по образцу [pure-decision.md](../../code-system/patterns/pure-decision.md): по окну модели оно даёт порог, 90% окна, а без окна — 200 000 токенов. Доля и запасной порог — постоянные значения кода, а не настройки (PRD, Won't Have).

Модель, которой нет в каталоге, получает запасной порог. Такой вызов модели всё равно не начнётся: `ModelClient` получит отказ вердикта `model_not_connected`.

#### KD-4: Порог считается один раз за шаг

Что шаг делает после переполнения, решает правило выбора работы ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-1); эта часть даёт ему только порог модели шага. Порог считается один раз до выбора работы, и шаг сжатия берёт его оттуда, поэтому второго чтения окна нет.

#### KD-5: После смены модели сводку пишет новая модель беседы

Шаг корня, который начинает ход, переносит выбор сотрудника в модель беседы ещё до выбора работы ([turn-context/design-server.md](../turn-context/design-server.md), KD-2). Порог этот шаг считает уже от новой модели, и сжатие идёт на ней, как любое сжатие (PRD, Undetermined Items). Особого пути для смены модели нет. Если история не помещается в окно новой модели даже для сводки, провайдер отвечает переполнением, и дальше работает принудительное сжатие с превью ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-1).

Сводка прежней моделью отвергнута: шагу понадобились бы право сотрудника на прежнюю модель и её цена внутри хода новой модели, а беседа уже ушла с неё.

## Terms

Окно модели, шаг, сжатие, порог сжатия и принудительное сжатие — по [PRD](./prd.md#terms).

- **Выбор следующего хода** — модель и уровень рассуждения, которые сотрудник выбрал для беседы; шаг, который начинает ход, переносит их в модель беседы (`turn-context`).
- **Отметка переполнения** — булева отметка сессии агента: последнее переполнение окна ещё не закончилось ответом модели (`runtime-fixes`).
- **`last_input_tokens`** — колонка сессии агента: входные токены его последнего вызова модели, как их сообщил провайдер; сжатие её сбрасывает.

## Part

- **Prerequisite ADRs**: [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md) — пакет не читает окружение; [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) — каталог моделей доходит до агентов через `AccessGate`; [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) — одна база, запросы только в `packages/db`; [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) — объект агента живёт один шаг и всё читает заново.

**Out of scope**

- Шаг сжатия, запрос сводки, правило пустой сводки и превью результатов инструментов после переполнения остаются как есть.
- Механизм выбора следующего хода (`turn-context`) не меняется: часть только опирается на то, что выбор переносится раньше выбора работы шага.
- Правила вердикта (права, квоты, отказы) не меняются: он только несёт окно.
- Список моделей сотрудника `GET /api/access/models` окна не показывает (PRD, Won't Have).

**Constraints**

- **PoC.** Доля 90% и запасной порог — постоянные значения кода, не настройки.
- **Настройки — в базе.** Окно хранится у модели и правится в панели (KD-1); новых переменных окружения нет.
- **Окно только у моделей чата** (KD-1).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Окно в `models`, контрактах каталога и правилах каталога | [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md) | extended | Целое nullable вместо булевой отметки; до шага доходит методом порта, а не вердиктом (KD-2) |
| `AccessGate` и `AccessService` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | Поле `contextWindowTokens` разрешающего вердикта; шаг спрашивает вердикт один раз и передаёт в вызов (KD-2) |
| Правило порога `compactionThreshold` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Порог по окну модели (KD-3) |
| Разбор окна в форме модели (`apps/web`) | — | new | Общий разбор чисел формы `parseDecimal` читает запятую как десятичный знак, и «200,000» дал бы 200; разбора целого с разделителями групп в правилах форм нет |
| `BaseAgent.step` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | Порог шага считается после переноса выбора хода и доходит до шага сжатия |

## Acceptance Criteria

### FR-01: Окно модели в каталоге

- From the PRD: AC-01.1, AC-01.3
- Когда тело создания или правки модели чата несёт окно, которое не целое число больше нуля, сервер отвечает 400 `VALIDATION_FAILED`, и строка модели не меняется (AC-01.2).
- Когда тело создания или правки модели эмбеддингов несёт `contextWindowTokens`, сервер отвечает 400 `VALIDATION_FAILED` (AC-01.4).

### FR-02: Порог сжатия по окну модели

- From the PRD: AC-02.1, AC-02.2, AC-02.4, AC-02.5
- Шаг, который начинает ход на новой модели, считает порог от окна новой модели, и сжатие этого шага идёт на новой модели (AC-02.3, KD-5).
- Когда модели беседы нет в каталоге, порог — 200 000 токенов, а вызов отклоняется (KD-3).
- Запись лога шага сжатия называет агента, беседу, модель, окно модели или его отсутствие и порог (NFR-01).

### FR-03: Окно видно в каталоге

- From the PRD: AC-03.1

### FR-04: Посев разработчика задаёт окна

- From the PRD: AC-04.1

## Design

### Architecture (C1–C4)

C1 не рисуется: люди и внешние системы не меняются.

#### C2 · Containers

Окно проходит один путь: администратор сохраняет его в каталоге, а шаг агента читает его перед вызовом модели.

```mermaid
---
title: "C2 · Containers — окно от каталога до вызова модели"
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
    @keyframes lit_cwc2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cwc2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    admin(["▶ администратор<br/>сохраняет окно"])
    subgraph platform["Overture OS"]
        web["1 · web<br/>диалог модели"]
        api["2 · api<br/>каталог и шаг агента"]
        db[("Postgres<br/>models")]
    end
    provider(["провайдер модели"])
    admin --> web
    web e1@-->|"окно модели"| api
    api e2@-->|"запись окна"| db
    db e3@-->|"окно при шаге"| api
    api e4@-->|"сжатие или вызов"| provider
    provider e5@-->|"ответ"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc2 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc2 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc2 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc2 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc2 6s linear 4.8s infinite
    class admin entry
    class web,api,db changed
    class provider unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
```

`web` получает поле окна в диалоге модели чата (`uxrd.md` CW-01) и колонку окна в каталоге моделей (CW-02), с текстами MC-1 и MC-2. Поле принимает целое число больше нуля или пусто, как и сервер, но читает его по-своему: пробел, запятая или точка между группами по три цифры отбрасываются, и «200,000» становится 200 000 (CW-01). Пустое поле в правке отправляет `null`. В `api` меняются каталог моделей и шаг агента из пакета `agents`, который работает в процессе `api`. Посев разработчика `seed:access` идёт тем же маршрутом создания модели и передаёт окно у каждой своей модели чата.

#### C3 · Components: api

**api — правка модели каталога**

```mermaid
---
title: "C3 · Components — api, правка модели каталога"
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
    @keyframes lit_cwc3a{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST или PATCH модели"])
    subgraph apibox["api"]
        ctl["1 · AdminModelsController<br/>тело по схеме контракта"]
        svc["2 · AccessService<br/>транзакция и аудит"]
        rules["3 · правила каталога<br/>поля назначения, слияние"]
        repo["4 · ModelsRepository<br/>строка models"]
    end
    db[("Postgres<br/>models")]
    entry --> ctl
    ctl e1@-->|"проверенное тело"| svc
    svc e2@-->|"модель до правки"| rules
    rules e3@-->|"модель после правки"| repo
    repo e4@-->|"запись строки"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc3a 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc3a 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc3a 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cwc3a 4.8s linear 3.6s infinite
    class entry entry
    class ctl,svc,repo unchanged
    class rules,db changed
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
```

Схема тела из `contracts` принимает окно у модели чата и отклоняет его у модели эмбеддингов при создании. Правила каталога относят окно к полям модели чата, поэтому правка модели эмбеддингов с окном получает отказ «поле другого назначения». Пустое значение в правке стирает окно, а отсутствие поля оставляет прежнее, как у порога длинного контекста. Аудит пишет правку окна, как любую правку модели.

**api — шаг агента выбирает сжатие**

```mermaid
---
title: "C3 · Components — api, шаг агента выбирает сжатие"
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
    @keyframes litr_cwc3b{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ runtime даёт шаг агенту"])
    subgraph apibox["api"]
        step["1 · BaseAgent.step<br/>переносит выбор хода"]
        gate["2 · AccessService<br/>вердикт с окном"]
        rule["3 · правило порога<br/>90% окна или 200 000"]
        comp["4 · шаг сжатия<br/>сводка истории"]
        mstep["шаг модели<br/>обычный вызов"]
        client["5 · ModelClient<br/>вызов с вердиктом шага"]
    end
    db[("Postgres<br/>models")]
    provider(["провайдер модели"])
    entry --> step
    step e1@-->|"модель беседы"| gate
    gate e2@-->|"строка модели"| db
    gate e3@-->|"окно или пусто"| rule
    rule e4@-->|"порог достигнут"| comp
    comp e5@-->|"запрос сводки"| client
    client e6@-->|"вызов"| provider
    rule -->|"ниже порога"| mstep
    mstep --> client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cwc3b 7.2s linear 6s infinite
    class entry entry
    class step,gate,rule,comp,mstep,db changed
    class client unchanged
    class provider unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`BaseAgent.step` — общий шаг всех видов агента: главного агента беседы, его потомков, глубокого агента и тренера, поэтому порог каждого считается от модели его собственной сессии (AC-02.5). Шаг спрашивает окно, только когда открытых вызовов инструментов нет и он выбирает между сжатием и вызовом модели; шаг инструментов модель не вызывает и окна не читает. Порог шага доходит до шага сжатия (KD-4). Шаг сжатия пишет окно и порог в свою запись лога (NFR-01).

### Runtime Flows

#### Flow 1: шаг сжимает историю по окну модели следующего вызова

**Starts when:** runtime даёт агенту шаг без открытых вызовов инструментов, for AC-02.1, AC-02.2, AC-02.3, AC-02.4, AC-02.5

```mermaid
---
title: "Flow 1 · Шаг выбирает сжатие по окну модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cwf1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cwf1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_cwf1 9.6s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_cwf1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cwf1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cwf1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cwf1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_cwf1 9.6s linear 6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_cwf1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_cwf1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant S as Шаг агента
        participant G as AccessService
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    Note over S: шаг, который начинает ход, переносит выбор хода в модель беседы
    S->>G: окно модели беседы
    G->>DB: строка модели каталога
    Note over G,DB: окно модели или пусто
    G-->>S: окно или пусто
    Note over S: порог 90% окна, без окна 200 000 токенов
    alt правило выбора работы даёт сжатие
        S->>P: запрос сводки на модели беседы
        P-->>S: сводка
        S->>DB: коммит шага сжатия
        Note over S,DB: запись compaction, событие compacted, last_input_tokens сброшен
    else вызов модели
        S->>P: обычный вызов модели
        P-->>S: ответ модели
    end
```

Окно читается заново на каждом шаге, поэтому новое окно из каталога действует со следующего шага без перезапуска (AC-02.4). Окно и порог в базе не сохраняются. Когда шаг выбирает сжатие и что делает после переполнения, решает правило выбора работы ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-1).

#### Flow 2: администратор сохраняет окно модели

**Starts when:** администратор сохраняет диалог модели с окном, for AC-01.1, AC-01.2, AC-01.3, AC-01.4

```mermaid
---
title: "Flow 2 · Администратор сохраняет окно модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cwf2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_cwf2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cwf2 7.2s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_cwf2 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cwf2 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_cwf2 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_cwf2 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_cwf2 7.2s linear 6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    W->>A: POST или PATCH модели с окном
    alt неверное число или окно в создании модели эмбеддингов
        A-->>W: 400 VALIDATION_FAILED
    else правка модели эмбеддингов с окном
        A->>DB: строка модели для назначения
        Note over A,DB: строка не меняется
        A-->>W: 400 VALIDATION_FAILED
    else окно верное
        A->>DB: строка модели с окном и запись аудита
        Note over A,DB: context_window_tokens, аудит до и после
        A-->>W: модель каталога с окном
    end
```

Неверное число и окно в теле создания модели эмбеддингов отклоняет схема тела ещё до чтения строки. Правку модели эмбеддингов с окном отклоняет `AccessService`, прочитав назначение строки, с отказом «поле другого назначения». Пустое окно в правке — верное значение: оно стирает окно (AC-01.3).

### Contract Definitions

Маршруты каталога моделей описаны в [model-providers/design-core.md](../model-providers/design-core.md#contract-definitions); эта часть добавляет в них одно поле и порт.

- **`POST /api/admin/models`** — у модели чата тело может нести `contextWindowTokens`; без поля модель создаётся без окна. Returns `CatalogModel` с окном. Окно, которое не целое число больше нуля, и `contextWindowTokens` в теле модели эмбеддингов — 400 `VALIDATION_FAILED`.
- **`PATCH /api/admin/models/:id`** — `contextWindowTokens` — одно из полей, которых в теле хватает для правки; число задаёт окно, `null` стирает его, отсутствие поля оставляет прежнее. Returns `CatalogModel`. Неверное число и окно у модели эмбеддингов — 400 `VALIDATION_FAILED`; правка пишется в аудит, как любая правка модели.
- **`GET /api/admin/models`** — у каждой модели чата есть `contextWindowTokens`. Returns список `CatalogModel`.
- **Поле `contextWindowTokens` разрешающего вердикта `AccessGate.model`** — вердикт возвращает порт пакета `agents`, который реализует `AccessService`. Поле — окно контекста модели из строки каталога, число или `null`, когда не задано; в отказе поля нет, и порог тогда считается без окна. Шаг спрашивает вердикт один раз и берёт окно из него; тот же вердикт идёт в вызов модели. Ошибка базы выходит исключением, и шаг падает по правилу runtime.

**Поле модели чата**

- `contextWindowTokens` — окно модели в токенах: целое число больше нуля или `null`, когда окно не задано. Есть у модели чата в строке каталога, в теле создания (необязательное) и в теле правки (необязательное, `null` стирает). У модели эмбеддингов поля нет.

**Runtime settings**

- Доля 90% и запасной порог 200 000 токенов — постоянные значения кода пакета `agents`.

### Data Model

У таблицы `models` nullable целая колонка `context_window_tokens` с проверкой «больше нуля». Пустое значение — окно не задано. Что окна нет у модели эмбеддингов, держат схема тела и правила каталога; база этого не проверяет.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет; поле едет в маршрутах каталога, которые закрыты отметкой «только администратор». Метод порта доступен только коду агентов внутри процесса.
- **Input Validation**: окно проверяет схема тела из `contracts` (целое больше нуля или `null`), назначение модели — правила каталога в `AccessService`; база держит проверку «больше нуля».
- **Sensitive Data Handling**: окно — не секрет; оно пишется в аудит правки модели и в лог шага сжатия.

## Risks and Mitigation

- **Администратор ввёл окно больше настоящего** — модель переполняется; вероятность средняя. Подсказка поля отправляет к странице модели у провайдера (`uxrd.md` MC-1), колонка каталога показывает все окна рядом, а переполнение у узнаваемых провайдеров ловит принудительное сжатие ([context-compaction/design-core.md](../context-compaction/design-core.md) KD-1).
- **Шаг добавил к истории больше 10% окна** — вызов переполняется раньше сжатия по порогу; вероятность низкая. Принудительное сжатие с превью у провайдеров, чьё переполнение узнаётся; у остальных ход падает или теряет начало истории (PRD, Assumptions and Risks).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-04 | Первая версия |
| 1.1 | 2026-12-06 | Чистка от устаревших описаний |
| 1.2 | 2026-12-13 | Окно приходит в разрешающем вердикте `AccessGate.model`, который шаг спрашивает один раз и передаёт в вызов; `contextLimits` нет (KD-2) |
