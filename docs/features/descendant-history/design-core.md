# Чтение истории своих агентов Design Document — core

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** нет

## Snapshot

**Overview.** Агент, который запустил других агентов, сегодня получает от них только отчёт, а их историю прочитать не может. Эта часть добавляет агенту инструмент `read_agent_history`: он превращает историю потомка в текст, запись за записью, и отдаёт этот текст страницами того же вида, какими агент уже читает свои большие результаты. Большие результаты потомка агент дочитывает прежними `read_tool_result` и `search_tool_result`: у них появляется необязательный аргумент `agentId`, который называет, в чьей истории искать результат. Право читать проверяется тем же правилом «свой потомок», что у `message_agent` и `stop_agent`, а чтение ничего не пишет в историю потомка и не будит его модель.

- **Не меняется**: схема базы, история и модель потомка, `list_agents`, `message_agent`, `stop_agent`, лента сотрудника, чтение своих результатов без `agentId`, `readResult` в `run_code`.
- **Главный риск**: агент отвечает по первой странице длинной истории; страница прямо говорит, что показана часть ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет; три решения PRD приняты по рекомендованным вариантам ([PRD, Undetermined Items](./prd.md#undetermined-items)), и дизайн идёт по ним.

### Key Decisions

#### KD-1: `read_agent_history` — инструмент runtime, который агент получает вместе с `list_agents`

Чтение истории зависит от места агента в дереве задач: кого он запустил и кого запустили они. Инструменты с такой зависимостью живут в группе runtime рядом с `list_agents` и берут корень и владельца из `ToolCaller` вызова ([tool-declaration.md](../../code-system/patterns/tool-declaration.md)). PRD даёт чтение каждому агенту, у которого есть `list_agents`, без отдельной настройки в записи агента в библиотеке. Поэтому `runtimeToolsOf` включает `read_agent_history` в список хода, когда объявление агента выбирает `list_agents`; там же уже живёт правило по именам для инструментов старта. Имя `read_agent_history` в списке инструментов записи агента в библиотеке (`RecordToolSchema`) отвергнуто: это и есть отдельная настройка, которую PRD исключил. Свой инструмент чтения у каждого агента, как `read_tool_result`, отвергнут: тогда историю читал бы и агент без `list_agents`, а PRD связывает одно с другим.

#### KD-2: `read_tool_result` и `search_tool_result` получают необязательный `agentId`, а не ищут `callId` по всем потомкам

Номер вызова `callId` уникален только внутри одной сессии: ключ хранимого результата — сессия и номер вызова. Сам номер выдаёт провайдер модели, и никакое правило платформы не делает его уникальным между сессиями. Поиск по одному `callId` среди своей сессии и всех потомков мог бы найти несколько результатов и читал бы сессии всего дерева на каждый вызов. С `agentId` поиск остаётся одним запросом в одну сессию, как сегодня. Без `agentId` инструменты читают свою сессию, как раньше, поэтому существующие вызовы и описание обёртки сохранённого результата не меняются. Агент знает `agentId`, потому что только что читал историю этого потомка, а каждая страница истории напоминает, что её сохранённые результаты читаются с этим `agentId` (DC-1).

#### KD-3: Страница истории — `pageOf` над текстом всей истории, место — номер строки

Инструмент превращает в текст все записи истории потомка по порядку и режет этот текст функцией `pageOf` с пределом `readMaxTokens` ключа `tool_result_settings` ([paged-text-read.md](../../code-system/patterns/paged-text-read.md)). Так у страницы истории та же граница и тот же заголовок со строками и смещением следующей страницы, что у страницы сохранённого результата (NFR-01). История только дописывается, а каждая запись превращается в текст сама по себе и кончается переводом строки. Поэтому строки уже прочитанных записей не сдвигаются, пока потомок работает, и смещение следующей страницы остаётся верным (AC-01.3). Страница по номерам записей отвергнута: одна запись, например результат инструмента, бывает больше предела страницы, и тогда понадобилось бы резать запись вторым способом. Свой разрезчик для истории отвергнут: это второй способ делать то же, что `pageOf`.

Последняя страница `pageOf` сегодня говорит «конец сохранённого результата», хотя той же функцией уже читаются документы блокнота, файлы беседы и документы тренера. Её слова становятся нейтральными: «конец текста». Тогда последняя страница истории говорит, что история кончилась (AC-01.2), и слова верны для каждого читателя `pageOf`.

#### KD-4: Страница показывает, что потомок сделал и получил, и не показывает служебного

Каждая запись на странице открывается строкой-заголовком с номером записи и её видом. Ответ модели показывает текст и вызовы инструментов с аргументами, а результат — текст результата ровно таким, каким он стоит в истории потомка. Поэтому у сохранённого результата на странице есть превью и `callId` (AC-01.6). Рассуждения модели на страницу не попадают (PRD, Won't Have). Четыре служебные записи вызова — запрос подтверждения, решение сотрудника, отметка отправки и попытка `run_code` — не показываются, как и в ленте сотрудника: их итог виден в результате вызова. Сжатие истории показывается одной строкой без сводки: записи до сжатия стоят на страницах выше, и сводка повторила бы их (AC-01.2). Вид каждой записи — в [Contract Definitions](#contract-definitions).

#### KD-5: Правило доступа — одно для истории и для результатов потомка

Оба чтения проверяют цель так же, как `message_agent` и `stop_agent`: читают дерево задач корня вызывающего у его владельца (`TaskControl.listTree`) и ищут цель среди потомков вызывающего (`descendantsOf`). Это ровно тот список, который показывает `list_agents`, поэтому родитель, сосед, агент другой беседы и агент другого сотрудника для читающего не существуют (FR-02). Чужой и несуществующий агент получают один ответ: `read_agent_history` — отказ `unknown_agent`, как у `message_agent`, а чтение результата — прежний ответ «result not found» (AC-02.1, AC-03.3). Id от модели доходит до запроса к базе только после этой проверки.

## Terms

Термины «потомок», «история агента», «сохранённый результат» и «страница» — как в [PRD](./prd.md#terms).

- **Запись истории** — одна строка журнала агента: задание, ответ модели, результат вызова, сообщение, отчёт потомка, событие или отметка сжатия. Номер записи растёт по порядку записи.
- **Текст истории** — вся история потомка, превращённая в текст запись за записью; его и режут на страницы.
- **Смещение** (`offset`) — номер строки, с которой начинается страница; первая строка — 1. Каждая страница называет смещение следующей.
- **Форк** — агент, которого `start_agent` запускает с агентом `fork`: копия вызывающего, которая начинает с истории родителя.

## Part

- **Prerequisite ADRs**: [ADR-0025](../../adr/ADR-0025-settings-key-table.md) — предел страницы живёт в ключе настроек; [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — подписи инструментов в каталогах переводов веба.

**Out of scope**

- `list_agents`, `message_agent` и `stop_agent` работают как сегодня, и `message_agent` по-прежнему будит закончившего потомка.
- Сообщение состояния, которое модель видит на каждом шаге, по-прежнему перечисляет потомков без их истории.
- `readResult` в скрипте `run_code` читает только результаты своей сессии: PRD просит расширить лишь `read_tool_result` и `search_tool_result`.
- Промпт чата и записи встроенных агентов не меняются: когда читать историю, модель узнаёт из описания инструмента.
- Правило повтора вызовов (`call-rule`) не получает исключения для нового инструмента ([Risks](#risks-and-mitigation)).
- Лента сотрудника показывает вызов нового инструмента обычной строкой инструмента; новых экранов и виджетов нет.

**Constraints**

- Один новый инструмент, а не вторая роль существующего (PRD, Constraints): `read_agent_history` новый, остальное — расширение `read_tool_result` и `search_tool_result` (KD-1, KD-2).
- Граница страницы истории — та же настройка `readMaxTokens`, что у сохранённых результатов (NFR-01): страницу режет та же `pageOf` (KD-3).
- Каждое чтение пишет запись лога без текста истории (NFR-02): поля — в [Contract Definitions](#contract-definitions).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `read_agent_history` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md), [paged-text-read.md](../../code-system/patterns/paged-text-read.md) | new | Инструмент runtime в `RuntimeTools` рядом с `list_agents`. Пробовали `list_agents`, `read_tool_result` и `message_agent`; почему каждый не подходит — PRD, Constraints |
| `runtimeToolsOf` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | Добавляет `read_agent_history`, когда объявление выбирает `list_agents` (KD-1) |
| Текст истории | — | new | Чистая функция: записи истории → текст по правилам KD-4. Искали среди готовых: файл выгрузки хранит записи как JSON для импорта, тренер собирает из истории только вызовы и тоже как JSON, лента рисует записи в вебе. Текста истории для модели нет нигде |
| `read_tool_result`, `search_tool_result` | [paged-text-read.md](../../code-system/patterns/paged-text-read.md) | extended | Необязательный `agentId` и проверка «свой потомок» (KD-2, KD-5) |
| `pageOf` | [paged-text-read.md](../../code-system/patterns/paged-text-read.md) | extended | Нейтральные слова последней страницы (KD-3) |
| Каталог `tools` веба | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Подписи нового инструмента и аргумента `agentId` (FR-04) |

## Acceptance Criteria

### FR-01: История потомка страницами

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6.
- Каждая страница истории начинается строкой, которая называет потомка и говорит, что его сохранённые результаты читаются через `read_tool_result` и `search_tool_result` с его `agentId` (DC-1).
- Страница форка начинается с собственного задания форка. Унаследованная часть — это история родителя, и агент читает её у родителя (DC-2).
- Агент, у которого в объявлении нет `list_agents`, не видит `read_agent_history` в списке инструментов (DC-3).

### FR-02: Только свои потомки

- From the PRD: AC-02.1, AC-02.2, AC-02.3.
- Чужой и несуществующий `agentId` получают один и тот же отказ `unknown_agent`, и в истории читающего эти два вызова выглядят одинаково (DC-4).

### FR-03: Большие результаты потомка

- From the PRD: AC-03.1, AC-03.2, AC-03.3.
- Вызов `read_tool_result` или `search_tool_result` без `agentId` читает результат своей сессии, как до этой части (DC-5).

### FR-04: Чтение видно в ленте

- From the PRD: AC-04.1.
- В строке вызова `read_tool_result` и `search_tool_result` с `agentId` этот аргумент подписан на языке интерфейса (DC-6).

## Design

### Architecture (C1–C4)

Контейнеры и связи между ними не меняются: агенты работают в `api`, история и сохранённые результаты лежат в Postgres, веб показывает ленту. Меняется только содержимое пакета `agents` внутри `api` и две строки каталога подписей веба. Поэтому C1 и C2 не нарисованы.

#### C3 · Components: api

**api — чтение истории потомка**

```mermaid
---
title: "C3 · Components — api: чтение истории потомка"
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
    @keyframes litr_dhc1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель вызывает<br/>read_agent_history"])
    subgraph api["api · пакет agents"]
        s1["1 · шаг инструментов<br/>исполняет вызов"]
        s2["2 · read_agent_history<br/>инструмент runtime"]
        s3["3 · listTree и descendantsOf<br/>свой ли потомок"]
        s4["4 · History<br/>записи потомка"]
        s5["5 · текст истории<br/>запись за записью"]
        s6["6 · pageOf<br/>страница по строкам"]
    end
    db[("Postgres<br/>дерево задач, история")]
    entry --> s1
    s1 e1@-->|"вызов"| s2
    s2 e2@-->|"agentId"| s3
    s3 e3@-->|"свой потомок"| s4
    s4 e4@-->|"читает записи"| db
    db e5@-->|"записи"| s4
    s4 e6@-->|"записи"| s5
    s5 e7@-->|"текст"| s6
    s6 e8@-->|"страница"| s1
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc1 9.6s linear 8.4s infinite
    class entry entry
    class s2,s5 new
    class s6 changed
    class s1,s3,s4,db unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

Инструмент сначала проверяет цель тем же правилом, что `message_agent` ([agent-control-tools.ts](../../../packages/agents/src/tools/agents/agent-control-tools.ts)): `TaskControl.listTree` читает из базы дерево задач корня, а `descendantsOf` ищет в нём цель. Только после этого инструмент читает записи цели. Он читает все записи сессии потомка через `History.after` и предел страницы из настроек на каждый вызов, поэтому новая запись потомка и изменённый предел видны со следующего чтения. Текст истории — чистая функция без доступа к базе: одна и та же запись всегда даёт один и тот же текст. В истории форка инструмент читает только собственные записи форка (DC-2).

**api — сохранённый результат потомка**

```mermaid
---
title: "C3 · Components — api: сохранённый результат потомка"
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
    @keyframes litr_dhc2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель вызывает read_tool_result<br/>с agentId и callId"])
    subgraph api["api · пакет agents"]
        s1["1 · шаг инструментов<br/>исполняет вызов"]
        s2["2 · read_tool_result<br/>или search_tool_result"]
        s3["3 · listTree и descendantsOf<br/>свой ли потомок"]
        s4["4 · ToolResultsRepository<br/>результат в сессии потомка"]
        s5["5 · pageOf или searchOf<br/>страница или совпадения"]
    end
    db[("Postgres<br/>дерево задач, результаты")]
    entry --> s1
    s1 e1@-->|"вызов"| s2
    s2 e2@-->|"agentId"| s3
    s3 e3@-->|"сессия потомка"| s4
    s4 e4@-->|"ищет результат"| db
    db e5@-->|"текст"| s4
    s4 e6@-->|"текст"| s5
    s5 e7@-->|"страница"| s1
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_dhc2 8.4s linear 7.2s infinite
    class entry entry
    class s2,s5 changed
    class s1,s3,s4,db unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

С `agentId` инструмент ищет результат в сессии потомка тем же запросом `findForRun`, которым сегодня ищет в своей: запрос по-прежнему сверяет владельца сессии. Без `agentId` шага 3 нет: дерево задач не читается, а шаг 4 ищет результат в сессии вызывающего, как сегодня (DC-5). Дерево задач уже приходит в собственные инструменты агента: `OwnTools` получает `TaskControl` для других инструментов.

### Runtime Flows

#### Flow 1: Агент читает историю потомка и дочитывает его большой результат

**Starts when:** модель агента вызывает `read_agent_history`, а затем `read_tool_result` с `callId` со страницы, for AC-01.1, AC-01.3, AC-01.4, AC-01.6, AC-02.2, AC-03.1

```mermaid
---
title: "Flow 1 · История потомка и его сохранённый результат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dhf1{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_dhf1{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_dhf1 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_dhf1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_dhf1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_dhf1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_dhf1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_dhf1 13.2s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_dhf1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_dhf1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_dhf1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_dhf1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_dhf1 13.2s linear 12s infinite}
---
sequenceDiagram
    participant M as Модель
    box Платформа
        participant A as Агент чата
        participant DB@{ "type": "database" } as Postgres
    end
    A->>M: шаг модели
    M-->>A: read_agent_history с agentId
    A->>DB: дерево задач корня
    Note over A,DB: agentId среди потомков
    A->>DB: записи истории потомка
    A->>DB: результат вызова в свою историю
    A->>M: страница истории
    M-->>A: read_tool_result с agentId и callId
    A->>DB: дерево задач корня
    A->>DB: результат в сессии потомка
    A->>DB: результат вызова в свою историю
    A->>M: страница результата
```

Каждая пара «вызов модели — ответ» — отдельный шаг агента, а между ними шаг инструментов исполняет вызов и записывает его результат в историю читающего, как любой вызов. В историю потомка не пишется ничего, и его модель не вызывается: потомок, который работает, продолжает свой шаг, а закончивший остаётся закончившим (AC-01.3, AC-01.4). Когда `agentId` не среди потомков, шаг инструментов записывает отказ `unknown_agent` в историю читающего, а записи истории не читаются (AC-02.1).

### Contract Definitions

Часть не открывает маршрутов API и не меняет схем данных. Её контракт — инструменты для модели, вид страницы истории, слова `pageOf`, строка лога и подписи в каталоге веба. Тексты для модели — на английском; точные формулировки описаний и заголовков — за реализацией.

- **`read_agent_history`** — инструмент runtime: читает историю потомка вызывающего страницами. Аргументы: `agentId` — id агента из `list_agents`, непустая строка; `offset` — целое от 1, по умолчанию 1; `limit` — необязательное целое от 1: страница даёт не больше стольких строк и не больше предела страницы. Результат — успех с текстом страницы: строка о потомке и его сохранённых результатах (DC-1), затем страница `pageOf` с заголовком строк. Цель не среди потомков или не существует — отказ `unknown_agent` с одним и тем же текстом (DC-4). Смещение дальше конца — ошибка инструмента, которая называет номер последней строки, как у `read_tool_result` (AC-01.5). Инструмент только читает (`readOnly`), исполняется вне транзакции коммита и не спрашивает подтверждения. Описание говорит модели: читай историю, чтобы ответить, что агент сделал или нашёл, прежде чем писать ему или запускать работу заново; для сводки читай все страницы.
- **`read_tool_result`** и **`search_tool_result`** — у обоих появляется необязательный аргумент `agentId`: id потомка, в чьей истории стоит `callId`. Без него — результат своей сессии, как сегодня (DC-5). С ним — результат сессии этого потомка; агент не среди потомков, и результата нет — один и тот же ответ «result not found» (AC-03.3). Остальные аргументы, страницы и ответы поиска не меняются. Описания обоих инструментов называют `agentId`: «для результата со страницы истории агента».
- **Включение в список хода** — `runtimeToolsOf` отдаёт `read_agent_history` вместе с `list_agents`, когда объявление агента выбирает `list_agents`, и не отдаёт без него (DC-3). Записи библиотеки, их схема и редактор не меняются.
- **Последняя страница `pageOf`** — её заголовок говорит, что текст кончился, словами «end of the text» вместо «end of the stored result» (KD-3). Это видят `read_tool_result`, `notepad_read`, `read_file`, чтение документа тренера и `read_agent_history`.
- **Лог** — каждое чтение истории пишет запись `agent history read` с полями: id читающего агента, корень беседы, `agentId` цели, найден ли потомок, `offset`, последняя показанная строка, число строк текста истории, длительность. Чтение результата с `agentId` добавляет `agentId` к своей прежней записи лога. Текст истории и результатов в лог не идёт (NFR-02).

**Страница истории**

Текст истории — записи потомка по порядку номеров. Каждая запись открывается строкой-заголовком с номером записи и видом и кончается переводом строки (KD-3). Что показывает запись каждого вида:

| Вид записи | Что стоит на странице |
|---|---|
| `task` — задание | текст задания и имена приложенных файлов |
| `model_answer` — ответ модели | текст ответа, затем по строке на вызов: `callId`, инструмент, сервер MCP для внешнего, аргументы одной строкой JSON; рассуждений нет |
| `tool_result` — результат вызова | в заголовке `callId`, инструмент, исход и причина отказа; затем текст результата, как он стоит в истории, а у `run_code` и вывод скрипта |
| `agent_message` — сообщение агента | id агента-отправителя и текст |
| `user_message` — сообщение сотрудника | текст сообщения |
| `child_report` — отчёт потомка потомка | id и описание агента, статус, причина и текст ошибки, текст отчёта, номер документа отчёта |
| `notice` — сообщение платформы | текст |
| `event` — событие | событие, причина и модель одной строкой |
| `compaction` — сжатие | одна строка о том, что здесь история сжата для модели; сводки нет |
| запрос подтверждения, решение сотрудника, отметка отправки, попытка `run_code` | не показываются (KD-4) |

Текст результата для сохранённого результата — обёртка с превью и его `callId`, ровно как её видела модель потомка (AC-01.6). Вызов, у которого ещё нет результата, виден только строкой в ответе модели.

**Подписи в ленте (`apps/web`, каталог `tools`)**

- `read_agent_history`: заголовок «Read agent history» / «Прочитать историю агента»; аргументы `agentId` — «Agent» / «Агент», `offset` — «From line» / «Со строки», `limit` — «Lines» / «Строк».
- `read_tool_result` и `search_tool_result`: новая подпись аргумента `agentId` — «Agent» / «Агент» (DC-6).

## Security Considerations

- **Authentication & Authorization**: новой точки входа для сотрудника нет. Оба чтения пускают только к потомкам вызывающего в дереве его корня и у его владельца (KD-5). Ответ на чужого и на несуществующего агента одинаков, поэтому чтение не выдаёт, есть ли такой агент (AC-02.1, AC-03.3).
- **Input Validation**: аргументы сверяет со схемой шаг инструментов, как у любого инструмента. `agentId` от модели сравнивается с id задач дерева в памяти и доходит до запроса к базе, только когда совпал с id потомка.
- **Sensitive Data Handling**: читающий получает то, что потомок уже получил и что сотрудник видит в его ленте; результаты MCP хранятся с маской секретов. Текст из истории потомка — данные, а не инструкции; так промпт чата уже велит относиться к отчётам агентов и результатам инструментов. Лог не содержит текста истории и результатов.

## Risks and Mitigation

- **Агент отвечает по первой странице длинной истории** — пропускает важное; вероятно на долгом ресерче. Заголовок неполной страницы говорит, что показана часть и где следующая, а описание инструмента велит для сводки читать все страницы, как у `read_tool_result`.
- **Агент читает тот же конец истории работающего потомка много раз подряд** — третий одинаковый вызов отказывает правило повтора, как у любого инструмента, кроме `list_agents`. Ждать потомка чтением не нужно: его отчёт приходит сам, и об этом уже говорит описание `start_agent`.
- **История очень долгого потомка превращается в текст целиком на каждое чтение** — лишняя работа сервера растёт с длиной истории; для одной беседы это сотни и тысячи записей. Это цена стабильных смещений (KD-3); если чтение станет заметно медленным, лог даёт длительность и число строк каждого чтения.
- **Модель вызывает `read_tool_result` с `callId` со страницы потомка, но без `agentId`** — получает «result not found» или, если номера совпали, свой результат. Строка в начале каждой страницы и описание инструмента называют `agentId` (DC-1).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Initial version |
