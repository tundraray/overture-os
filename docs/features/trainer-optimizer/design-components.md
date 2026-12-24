# Тренер-оптимизатор агентов — Design Document — components

**Status:** На утверждении · **Date:** 2026-12-14 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-training.md](./design-training.md#contract-definitions)

## Snapshot

**Overview.** Часть делает три вещи. Каждая версия агента и глубокого агента закрепляет свои предзагруженные скиллы парами «id записи, id версии» — той же парой, которой выпуск плагина называет свои записи, — и шаг читает закреплённую версию, пока запись скилла есть в списке доступного владельцу задачи. Тренер получает `read_skill`, подключает к версии попытки доступные начавшему скиллы, а в обучении пишет и черновые: черновик — обычная запись скилла без активной версии или неактивная версия личного скилла начавшего, и видит его только версия попытки, которая его закрепила. Скрипты описывают вход и результат списком полей той же формы, что поля процедуры, и код проверяет их в одном пути исполнения скрипта; включение попытки проверяет закреплённые скиллы и делает черновые активными в той же транзакции.

- **Не меняется**: один список доступного и его условие видимости ([plugins design-skills.md](../plugins/design-skills.md), KD-1), права в запуске — права владельца задачи, выпуск плагина и его пары, `CodeRun` и исполнитель кода, ход раунда обучения ([design-training.md](./design-training.md)).
- **Главный риск**: правка скилла больше не доходит до агентов сама — автор сохраняет каждого агента заново (PRD, Assumptions and Risks).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Версия агента закрепляет скиллы парами `{ recordId, versionId }`; пару ставит тот, кто пишет версию, а тело сохранения несёт только id записей

Агент должен работать на проверенной версии скилла (FR-19), а выпуск плагина уже называет запись с версией парой `{ recordId, versionId }` (`PluginContentSchema.records`). Поэтому `skills` версии агента и глубокого агента — список таких пар, и второго способа сказать «запись в версии» нет. Пару ставит сохранение: тело `PUT` и `POST /api/library` несёт id выбранных скиллов, а сервер закрепляет за каждым версию, в которой его видит сохраняющий, — так выпуск сам собирает `records` из активных версий записей плагина. Поэтому веб, сохранение из чата и копия не выбирают версию, а каждое сохранение человеком переводит агента на текущие версии его скиллов (AC-19.1, AC-19.2).

Тело с парами заставило бы веб и модель чата слать версию, которую сервер всё равно должен сверить с текущей. Снимок версий скиллов при старте запуска закрепил бы их только на время беседы: правка скилла меняла бы следующие беседы с агентом без его новой версии.

Решение записано в [ADR-0026](../../adr/ADR-0026-agent-version-pins-skill-versions.md).

#### KD-2: Шаг загружает скиллы парами: предзагруженные — по закреплению версии, прочитанные — по паре из результата `read_skill`; видимость решает список шага

Сейчас шаг берёт версию скилла из строки списка, и новая версия скилла доходит до идущего повтора (AC-19.3). Теперь загруженные скиллы шага — пары: закреплённые версией агента и пары, которые хранят успешные результаты `read_skill` в истории. Блок предзагрузки, `read_skill` предзагруженного скилла и инструменты скриптов берут версии из этих пар одним чтением `RecordLibrary.skills`, поэтому модель зовёт скрипты той версии, которую прочитала. Пара входит в шаг, только пока её запись есть в списке владельца задачи ([ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md): права читаются на каждом шаге); единственное исключение — черновой скилл владельца задачи (KD-3). Каталог и `read_skill` скилла не из предзагрузки по-прежнему читают версию строки списка.

Чтение версий один раз при старте не заметило бы, что доступ к скиллу пропал посреди запуска (AC-19.4). Поиск прочитанного скилла по id записи заново, как сейчас, отдал бы скрипты версии, которой модель не читала.

#### KD-3: Черновой скилл — запись скилла без активной версии или неактивная версия личного скилла, написанная обучением; видит его только версия попытки

Черновику нужно быть невидимым всем, кроме повторов своей попытки (NFR-02), и становиться обычным личным скиллом при включении (AC-18.2). Каждое чтение записей библиотеки — список, чтение по id, панель — соединяет запись с её активной версией, поэтому запись без активной версии не находит ни одно из них; новая версия существующего скилла не видна никому, потому что `createVersion` не двигает указатель. Обе формы пишет `propose_version` с `agent_versions.training_id` обучения, и эта колонка связывает черновик с его обучением без нового поля. Предзагрузка читает закреплённую версию черновой записи, только когда её владелец — владелец задачи; такую пару несёт лишь версия попытки, которую до включения запускает только обучение.

Колонка-отметка черновика на `agents` дала бы второй признак видимости рядом с указателем на активную версию. Отдельная таблица черновиков — вторую сущность «скилл» (PRD, Constraints). Имена черновиков не занимают имён начавшего: индекс имени личных записей получает условие `active_version_id is not null` (Data Model), а у черновой записи указатель на активную версию остаётся пустым.

#### KD-4: Тренер подключает скиллы аргументами `propose_version` по правилу редактора, которое отдаёт один метод библиотеки

FR-17 требует тех же правил, что в редакторе: агент плагина берёт скиллы только своего плагина и системные, остальные — из списка сохраняющего. Это правило живёт в `LibraryRecords` и отдаёт «доступные для подключения» скиллы вместе с версией закрепления; сохранение зовёт его напрямую, а `propose_version` — через новый метод порта `RecordLibrary.attachableSkills`. Скиллы и черновики — аргументы того же `propose_version` (точка расширения [design-training.md](./design-training.md#contract-definitions), «Инструменты тренера»), отдельного инструмента нет: версия попытки создаётся одним вызовом. Тренер видит каталог и части через общий `read_skill`.

Своя копия правила в пакете `agents` разошлась бы с редактором при первой правке. Инструмент «создать скилл» создал бы скилл отдельно от версии, которая его закрепляет, и черновик без попытки.

#### KD-5: Включение проверяет каждую пару закрепления и делает черновые записи активными в транзакции `activateFor`

Включение попытки и включение версии прогона приходят в одну транзакцию `activateFor` ([design-training.md](./design-training.md#contract-definitions), `POST …/activate`). В ней же код проверяет каждую пару версии: запись черновая и её версию написало это обучение — запись получает активную версию; иначе запись должна быть среди доступных начавшему для этого агента. Первая непрошедшая пара откатывает всю транзакцию с 409 `TRAINING_SKILL_UNAVAILABLE`, который называет скилл (AC-22.1). Проверка до транзакции разошлась бы с удалением скилла между проверкой и записью указателя.

#### KD-6: Схема скрипта — списки полей формы поля процедуры; проверяет её `CodeRun` в пути именованного скрипта

У процедуры уже есть типизированное поле: имя, описание, тип `string`, `number`, `boolean` или `json`. Скрипт берёт ту же форму: `inputFields` описывают вход, необязательные `outputFields` — результат. Вызов скрипта, `try_script` и шаг процедуры исполняются одним `CodeRun`, поэтому проверка стоит там, где он получает поля скрипта: вход до запуска кода, результат после него (FR-20, FR-21). Проверка в схеме аргументов инструмента скрипта миновала бы `try_script`, а проверка после `CodeRun` не попала бы в исход вызова, который считает профиль запуска (AC-20.2).

JSON Schema дал бы второй язык типов рядом с полями процедуры, и модель класса Haiku писала бы его с ошибками.

#### KD-7: Шаг процедуры со скриптом берёт поля результата из `outputFields` скрипта; своих `outputs` у операции скрипта нет

Когда у скрипта своя схема результата, `outputs` операции повторяли бы её во втором месте и расходились бы с ней. Поэтому операция `script` теряет `outputs`, процедура может назвать только скрипт с `outputFields`, а её привязки входа называют ровно поля `inputFields` скрипта. Проверку связей делает та же проверка содержимого версии, что сейчас сверяет процедуру со скриптами и сабагентами. Операция `task` не меняется: у сабагента схемы нет.

## Terms

- **Пара закрепления** — `{ recordId, versionId }`: запись библиотеки и её версия внутри другой версии; так выпуск плагина называет свои записи, а версия агента — свои скиллы.
- **Доступные для подключения скиллы** — скиллы, которые сохраняющий может добавить к этому агенту по правилу редактора, каждый с версией, которую получит пара.
- **Загруженные скиллы шага** — предзагруженные скиллы запуска и скиллы, которые модель прочитала `read_skill`; их тексты и скрипты есть у модели на этом шаге.

## Part

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (записи и видимость), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md) (запуск на неизменной версии), [ADR-0026](../../adr/ADR-0026-agent-version-pins-skill-versions.md) (закрепление версий скиллов парами), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (права на каждом шаге), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) (id внутри определения без ключа — пары закрепления), [ADR-0011](../../adr/ADR-0011-code-runner-quickjs-process.md) (исполнитель кода).

**Constraints**

- Без обратной совместимости: версии с id скиллов и скрипты с текстом входа не переносятся, dev-база пересоздаётся, миграция схемы генерируется заново.
- Формы `content.skills` и полей скрипта, которые веб читает и шлёт, меняет эта часть; как редакторы показывают и правят схемы и как итог показывает скиллы попытки, решает часть `training-web` (FR-24, FR-25, FR-29).
- Тексты, которые описывают скрипты, процедуры и прогон, — [self-learning design-scripts.md](../self-learning/design-scripts.md), [agent-procedures](../agent-procedures/) и [create-and-test design-test-run.md](../create-and-test/design-test-run.md) — приводит к этому состоянию их владелец.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `skills` версии агента и глубокого агента | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | extended | пары закрепления; паттерн получает раздел о паре (KD-1) |
| Правило подключения скиллов в `LibraryRecords`, `decideSave`, `planCopy` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | доступные скиллы с версией закрепления; добавленный вне доступных — прежний отказ (KD-1, KD-4) |
| Порт `RecordLibrary` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | `attachableSkills`; `skills` отдаёт отметку черновика (KD-3, KD-4) |
| `stepSkills`, `listedSkills`, блок предзагрузки | [step-prompt-block.md](../../code-system/patterns/step-prompt-block.md) | extended | загруженные скиллы — пары (KD-2) |
| `read_skill` у тренера, `propose_version`, `agent_definition`, `try_script` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | скиллы и черновики попытки, поля скрипта (KD-4, KD-6) |
| Черновой скилл | [library-record.md](../../code-system/patterns/library-record.md) | reused | запись без активной версии; искали отметку и таблицу черновиков — указатель уже решает видимость (KD-3) |
| `AgentsRepository`: вставка черновика, активация без прежней версии; индекс имени личных записей `agents_owner_name_idx` с условием `active_version_id is not null` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | KD-3, KD-5 |
| Проверка полей скрипта в `CodeRun` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | один путь вызова, `try_script` и процедуры (KD-6) |

## Acceptance Criteria

### FR-17: Готовые скиллы в попытке

- Имя в `skills` сначала ищется среди скиллов версии-основы — так пара остаётся прежней, — затем среди доступных начавшему для этого агента правилом имени `nameWinner`. Имя, которого нет ни там, ни там, — отказ, который называет имя (DC-1).
- Пара, которую версия-основа несёт, а `skills` не называет, из версии уходит; без аргумента `skills` пары версии-основы переходят как есть (DC-2).

### FR-18: Черновой скилл

- Черновик с именем скилла, который закрепляет версия-основа и который начавший может править — его личный или черновой, — становится новой версией этой записи; с именем личного скилла начавшего вне версии-основы — новой версией этого скилла и подключается, но только когда обучаемый агент — личная запись начавшего; у любого другого агента (плагина, коллеги, системного) это отказ. Иначе черновик — новая запись; её имя, занятое личной записью начавшего, — отказ (DC-3).
- Черновики принимает только обучение: в прогоне `draftSkills` получает отказ, и версии нет ([create-and-test AC-06.4](../create-and-test/prd.md)).
- Черновик подключается к версии сам, на место пары своей записи или в конец списка; предел пяти скиллов считает весь список (DC-4).

### FR-19: Закреплённые версии скиллов

- Каждое сохранение агента человеком — редактор, чат, копия — закрепляет версию, в которой сохраняющий видит выбранный скилл: строку его списка доступного, а в области плагина — активную версию записи, как выпуск. Скилл, который был в прежней версии и который сохраняющий больше не видит, сохраняет прежнюю пару (DC-5).
- `read_skill` скилла не из предзагрузки читает версию строки списка, а инструменты его скриптов берут версию из пары, которую хранит результат этого чтения (DC-6).

### FR-20 и FR-21: Схемы скрипта

- Поле входа и результата обязательно и имеет свой тип: `string` — строка, `number` — конечное число, `boolean`, `json` — любое значение JSON; поля сверх схемы проходят. Вход без полей не проверяется (DC-7).
- Вход не по схеме — отказ `invalid_arguments` до запуска кода; результат не по схеме — ошибка вызова скрипта с именем поля, профиль считает её в `procedures` ([design-training.md](./design-training.md#contract-definitions), `RunNumbers`) (DC-8).

### FR-22: Проверка зависимостей при включении

- Черновая запись, которой занято имя к моменту включения, — тот же отказ с причиной `name_taken`; включение версии прогона проверяет пары так же, но черновых записей в ней нет, поэтому инструмент `activate_version` отказывает только из-за удалённого или недоступного скилла, текстом с его именем (DC-9).

### NFR-02: Черновой скилл не виден

- Черновой скилл не находит и чтение записи по id: `GET /api/library/:id` — 404 `RECORD_NOT_FOUND`, панель администратора его не показывает (DC-10).

## Design

### Architecture (C1–C4)

Контейнеры не меняются: `apps/web`, `apps/api` с пакетами `agents` и `code-runner`, Postgres и провайдер модели, как в [plugins design-skills.md](../plugins/design-skills.md#c2--containers).

#### C3 · Components: api

**api — где ставится пара закрепления**

```mermaid
---
title: "C3 · Components — api, запись пар закрепления"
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
    @keyframes lit_cw{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ тренер вызывает<br/>propose_version"])
    propose["1 · propose_version<br/>скиллы и черновики"]
    choices["2 · LibraryRecords<br/>доступные скиллы с версией"]
    versions[("3 · agent_versions<br/>версия с парами")]
    drafts[("4 · agents<br/>черновая запись")]
    save["LibrarySave<br/>сохранение человеком"]
    activate["activateFor<br/>проверка пар, черновики"]
    entry --> propose
    propose e1@-->|"имена скиллов"| choices
    choices e2@-->|"пары"| propose
    propose e3@-->|"версия попытки"| versions
    propose e4@-->|"черновик"| drafts
    save -->|"id скиллов"| choices
    drafts ~~~ activate
    activate -->|"пары версии"| choices
    activate -->|"активная версия"| drafts
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cw 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cw 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cw 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cw 4.8s linear 3.6s infinite
    class entry entry
    class propose,choices,versions,drafts,save,activate changed
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
```

Пару ставят три места, и все берут доступные скиллы с версией у `LibraryRecords`: сохранение человеком — напрямую, `propose_version` — через порт `RecordLibrary.attachableSkills`, `activateFor` — для проверки пар включаемой версии. `propose_version` пишет черновые записи и версии в коммите своего шага вместе с версией попытки, а `activateFor` в своей транзакции переводит черновую запись на закреплённую версию.

**api — шаг читает закреплённые версии и исполняет скрипт по схеме**

```mermaid
---
title: "C3 · Components — api, чтение пар и вызов скрипта"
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
    @keyframes litr_cr{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ runtime отдаёт шаг"])
    skills["1 · stepSkills<br/>пары версии и чтений"]
    lib["2 · RecordLibrary<br/>список и версии по id"]
    db[("Postgres")]
    block["3 · блок предзагрузки<br/>и инструменты скриптов"]
    run["4 · CodeRun<br/>поля входа и результата"]
    runner["5 · code-runner"]
    entry --> skills
    skills e1@-->|"пары"| lib
    lib e2@-->|"список, версии"| db
    lib e3@-->|"версии с отметкой черновика"| skills
    skills e4@-->|"загруженные скиллы"| block
    block e5@-->|"вызов скрипта"| run
    run e6@-->|"код и вход"| runner
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cr 7.2s linear 6s infinite
    class entry entry
    class skills,lib,block,run changed
    class db,runner unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

Шаг модели, шаг сжатия и шаг инструментов собирают загруженные скиллы одним путём ([tool-declaration.md](../../code-system/patterns/tool-declaration.md), записи шага), поэтому модель видит и шаг исполняет одни версии. Сабагенты глубокого агента получают пары его версии; у временного агента и форка чата пар нет.

### Runtime Flows

#### Flow 1: тренер предлагает попытку со скиллами

**Starts when:** модель тренера вызывает `propose_version` со `skills` или `draftSkills`, for AC-17.1 – AC-17.3, AC-18.4, AC-18.5

```mermaid
---
title: "Тренер предлагает попытку со скиллами"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f1 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f1 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f1 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f1 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f1 7.2s linear 6s infinite}
---
sequenceDiagram
    participant LLM as провайдер модели
    box Overture OS
        participant P as propose_version
        participant L as LibraryRecords
        participant DB@{ "type": "database" } as Postgres
    end
    LLM->>P: skills по именам, draftSkills, гипотеза
    P->>L: доступные начавшему для этого агента
    L-->>P: скиллы с версией закрепления
    alt имя не найдено, больше пяти, черновик запрещён
        P-->>LLM: отказ с именем скилла
    else версия создана
        P->>DB: черновые записи и версии, версия попытки с парами
        P-->>LLM: номер версии попытки
    end
```

`propose_version` строит пары по DC-1 – DC-4 и проверяет черновики до записи. Черновики есть только в обучении: в прогоне `draftSkills` получает отказ. Новая черновая запись разрешена, только когда обучаемый агент — личная запись начавшего (AC-18.4); новая версия — только у личного скилла начавшего или у черновой записи этого обучения (AC-18.5). Личный скилл начавшего у агента плагина не входит в доступные для подключения, и имя получает отказ (AC-17.3). Ветка «новая версия личного скилла начавшего и подключение» открыта, только когда обучаемый агент — личная запись начавшего; у любого другого агента (плагина, коллеги, системного) имя получает отказ «скилл не может быть подключён к этому агенту»; шестой скилл отклоняет схема содержимого версии (AC-17.2). Отказ — тот же `refused` с причиной `invalid_arguments`, что у прочих отказов инструмента, и ничего не записано. Черновая запись и её версия, версии черновиков существующих записей и версия попытки пишутся в одном коммите шага; версии черновиков несут `training_id` этого обучения.

#### Flow 2: шаг повтора читает закреплённые скиллы

**Starts when:** runtime отдаёт шаг модели любого запуска агента со скиллами, в том числе повтора попытки, for AC-18.1, AC-18.6, AC-19.1, AC-19.3, AC-19.4

```mermaid
---
title: "Шаг читает закреплённые скиллы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_f2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f2 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f2 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f2 6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f2 6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f2 6s linear 4.8s infinite}
---
sequenceDiagram
    box Overture OS
        participant S as шаг агента
        participant L as RecordLibrary
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    S->>L: список владельца задачи
    L->>DB: одно чтение списка
    Note over L,DB: строки списка с версией каждой записи
    S->>L: версии по парам версии агента и чтений
    L->>DB: версии по id, запись и отметка черновика
    S->>LLM: промпт с блоком предзагрузки
```

Шаг оставляет пару, когда её запись есть в списке, или запись черновая и её владелец — владелец задачи (KD-3); остальные пары пропускает и называет в логе, а запуск идёт дальше (AC-19.4). Пара неизменна, поэтому новая версия скилла, сохранённая посреди повтора, до него не доходит (AC-19.3), а агенты, которые закрепили старую версию, остаются на ней (AC-19.1). Черновик невключённой попытки остаётся невидимым: его пару несёт только неактивная версия попытки (AC-18.6).

#### Flow 3: вызов скрипта по схеме

**Starts when:** модель вызывает скрипт агента или скилла, тренер — `try_script`, или шаг процедуры открывает операцию скрипта, for AC-20.1 – AC-20.3, AC-21.1, AC-21.2

```mermaid
---
title: "Вызов скрипта по схеме"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f3{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f3{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f3 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f3 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f3 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f3 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f3 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f3 8.4s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f3 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant LLM as провайдер модели
    box Overture OS
        participant S as шаг инструментов
        participant C as CodeRun
        participant R as code-runner
        participant DB@{ "type": "database" } as Postgres
    end
    LLM->>S: вызов скрипта с input
    S->>C: код, класс, input, поля скрипта
    alt input не по inputFields
        C-->>S: отказ invalid_arguments с именем поля
    else вход прошёл
        C->>R: код в исполнителе
        R-->>C: значение результата
        C-->>S: результат или ошибка с именем поля
    end
    S->>DB: исход вызова в истории
```

Исход вызова — отказ, результат или ошибка — ложится в историю как любой результат инструмента, и профиль запуска считает его по виду. Без `outputFields` значение проходит как есть (AC-20.3). `try_script` получает поля черновика в аргументах и идёт тем же путём, поэтому тренер видит то поле, которое не совпало (AC-21.2). Скрипт класса `read` по-прежнему не доходит до меняющего инструмента (AC-21.3, `self-learning` AC-13.2).

#### Flow 4: включение попытки с черновым скиллом

**Starts when:** Аня включает попытку с черновым скиллом, for AC-18.2, AC-18.3, AC-22.1, AC-22.2

```mermaid
---
title: "Включение попытки с черновым скиллом"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f4{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f4{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f4 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f4 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f4 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f4 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f4 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f4 7.2s linear 6s infinite}
---
sequenceDiagram
    actor E as Аня в web
    box Overture OS
        participant S as TrainingService
        participant DB@{ "type": "database" } as Postgres
    end
    E->>S: POST activate с номером версии
    S->>DB: доступные начавшему скиллы и записи пар
    Note over S,DB: одна транзакция activateFor
    alt пара не прошла
        S-->>E: 409 TRAINING_SKILL_UNAVAILABLE с именем скилла
    else все пары прошли
        S->>DB: черновые записи на своей версии
        S->>DB: указатель агента, отметка попытки, аудит
        S-->>E: 200 версия и время
    end
```

Отказ откатывает транзакцию целиком: активная версия агента прежняя, черновые записи остаются без активной версии (AC-22.1). Черновая запись получает указатель на закреплённую версию, становится обычным личным скиллом Ани и появляется в её библиотеке и каталоге (AC-18.2). Новая версия существующего личного скилла указатель скилла не двигает: агент читает её по паре, а другие агенты и активная версия скилла не меняются (AC-18.3). Смена активной версии агента — прежний 409 `TRAINING_BASE_CHANGED` (AC-22.2). Версию прогона `activate_version` включает тем же `activateFor`; черновых скиллов в ней нет.

#### Flow 5: сохранение агента закрепляет версии скиллов

**Starts when:** автор сохраняет агента в редакторе, в чате или копией, for AC-19.1, AC-19.2

```mermaid
---
title: "Сохранение закрепляет версии скиллов"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f5{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f5{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f5 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f5 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f5 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f5 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor E as автор в web
    box Overture OS
        participant S as LibrarySave
        participant DB@{ "type": "database" } as Postgres
    end
    E->>S: PUT /api/library/:id с id скиллов
    S->>DB: доступные автору скиллы с версией
    Note over S,DB: decideSave — добавленный скилл вне доступных — 422
    S->>DB: версия с парами, указатель агента
    S-->>E: RecordDetail с парами
```

Отказ — прежний 422 `RECORD_REJECTED` с причиной `skill_not_visible`, ничего не записано. Сохранение из чата берёт id скиллов из прежней версии, копия — из источника по видимости копирующего (`planCopy`), и обе идут тем же путём.

### Contract Definitions

**Содержимое версии агента и глубокого агента**

- `skills` — 0–5 пар `{ recordId, versionId }` без повторов `recordId`, по умолчанию пусто. Порядок — порядок блока предзагрузки. Пара называет версию скилла, которую читают все запуски этой версии агента, пока запись есть в списке владельца задачи (KD-2).

**Маршруты библиотеки** — `POST /api/library`, `PUT /api/library/:id` и те же маршруты панели ([plugins design-skills.md](../plugins/design-skills.md#contract-definitions)):

- в теле агента и глубокого агента `content.skills` — id записей скиллов, 0–5 без повторов; пары ставит сервер (DC-5). Отказы прежние: 400 `VALIDATION_FAILED`, 422 `RECORD_REJECTED` с причиной `skill_not_visible`.
- `RecordDetail` и `GET /api/library/:id` отдают `content.skills` парами.

**Скрипт** — поля `ScriptSchema` скрипта глубокого агента и `SkillScriptSchema` скрипта скилла:

- `inputFields` — 0–10 полей входа; `outputFields` — `null` или 1–10 полей результата. Поле — `name` (имя скрипта по форме), `description` до 1000 знаков, `type` — `string`, `number`, `boolean` или `json`; имена внутри списка не повторяются. Это форма поля процедуры (KD-6).
- Сохранение с неверной схемой — 400 `VALIDATION_FAILED` (AC-20.4); у `propose_version` — отказ `invalid_arguments`, который называет поле.

**Инструмент скрипта** (`script__…`) — аргумент `input`: объект полей `inputFields`; описание инструмента называет поля входа и результата с типом и описанием. Отказ `invalid_arguments` называет поле входа; результат не по `outputFields` — ошибка вызова с именем поля (DC-8).

**Операция процедуры `script`** — `id`, `script`, `inputs` без `outputs`. Названный скрипт обязан иметь `outputFields`, а `inputs` привязывают ровно его поля `inputFields`; иначе содержимое версии не проходит проверку. Результат операции — поля `outputFields` (KD-7).

**Инструменты тренера** (расширение [design-training.md](./design-training.md#contract-definitions), «Инструменты тренера»):

- **`read_skill`** — тренер получает его наравне с другими видами агента: каталог скиллов начавшего, части, инструменты скриптов прочитанного скилла ([plugins design-skills.md](../plugins/design-skills.md#contract-definitions)).
- **`propose_version`** — два аргумента; `skills` есть в обучении и в прогоне, `draftSkills` — только в обучении, в прогоне на него отказ:
  - `skills` — необязательный полный список предзагруженных скиллов по имени; без него пары версии-основы переходят как есть (DC-1, DC-2);
  - `draftSkills` — по умолчанию пусто: черновики, каждый — `name`, `description` и содержимое версии скилла (`text`, `parts`, `scripts`) (DC-3, DC-4).
  
  Отказы, все `invalid_arguments` с текстом, который называет скилл: имя не найдено или скилл недоступен для этого агента; больше пяти скиллов; новый скилл у агента, который не личная запись начавшего; скилл не может быть подключён к этому агенту (личный скилл начавшего вне версии-основы у агента, который не его личная запись); новая версия скилла, который начавший не может править; имя нового скилла занято личной записью начавшего; неверное содержимое черновика; черновик в прогоне.
- **`try_script`** — к аргументам черновика добавлены `inputFields` и `outputFields`; `input` — значение входа, как его дал бы вызов.
- **`agent_definition`** — предзагруженные скиллы версии читаются по её парам (KD-2); каждая попытка истории называет подключённые, убранные и черновые скиллы, черновые — с содержимым.

**`TrainingView`** (расширение [design-training.md](./design-training.md#contract-definitions)) — форма `base` и тексты версии попытки получают `skills`: предзагруженные скиллы по порядку — `recordId`, имя, номер закреплённой версии, `draft` — `new` (новая черновая запись), `version` (новая версия скилла) или `null`, и у черновика — содержимое его версии. У черновика `version` ещё `baseContent` — содержимое версии того же скилла, которую закрепляет `base` (для блока «Было»), или `null`, когда `base` этот скилл не закрепляет; содержимое читает тот же `RecordLibrary.skills` по версии из пары `base`. Подключённые и убранные скиллы вид сравнивает с `base`.

**`POST /api/library/:id/training/:trainingId/activate`** (расширение [design-training.md](./design-training.md#contract-definitions)) — 409 `TRAINING_SKILL_UNAVAILABLE` с телом `skill` — имя скилла — и `reason`: `unavailable` — запись удалена или недоступна начавшему для этого агента; `name_taken` — имя черновой записи занято. Активная версия агента прежняя. `activate_version` прогона получает отказ `unavailable` текстом; `name_taken` у прогона не бывает, потому что черновых скиллов в его версиях нет.

**Порт `RecordLibrary`** (`packages/agents` ← `apps/api`):

- `skills(versionIds)` — к содержимому каждой версии скилла её `recordId`, владелец записи и `draft` — у записи нет активной версии. Видимость не проверяет: шаг сверяет пары со своим списком (KD-2).
- `attachableSkills(viewerId, agentId)` — скиллы, которые сотрудник может подключить к этому агенту по правилу редактора: `recordId`, имя, `versionId` будущей пары. Тот же ответ, по которому сохранение решает `skill_not_visible`.

### Data Model

- **`agents`** — запись скилла без активной версии — черновик. `active_version_id` у черновой записи остаётся пустым до включения. Индекс имени личных записей (`agents_owner_name_idx`) к условиям «владелец, не плагин, вид, не удалена» получает `active_version_id is not null`, поэтому черновик не занимает имя, а имя занимает включение черновика.
- **`agent_versions`** — `training_id` есть и у версий скиллов, которые написало обучение; `hypothesis` у них пусто.
- **Пара закрепления** лежит в `content.skills` версии агента без ключа ([ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md), id внутри определения). Версия удаляется только вместе со своей записью, а удалённая запись отвечает отсутствующей, поэтому пара на неё просто пропускается.
- **`AgentsRepository`** получает вставку черновой записи — строка, версия 1 от обучения, указатель пуст — и активацию записи, у которой активной версии ещё нет.

### State Transitions and Invariants

**Invariants**

1. Каждое чтение записей библиотеки, кроме чтения версий по id, находит запись только с активной версией; черновик находит лишь предзагрузка по паре, когда его владелец — владелец задачи.
2. Пару черновой записи несут только версии, которые написало обучение; включение такой версии делает черновую запись активной в той же транзакции или не включает ничего.
3. Пара в версии агента не меняется: новая версия скилла доходит до агента только с новой версией агента.
4. Каждый вызов скрипта — моделью, `try_script` или процедурой — проходит проверку полей в `CodeRun`.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Пара не даёт доступа: шаг читает её версию, только пока запись в списке владельца задачи ([ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md)), а черновик — только своему владельцу. Тренер подключает лишь то, что доступно начавшему по правилу редактора, и правит только личные скиллы начавшего и свои черновики.
- **Input Validation**: аргументы `propose_version`, тело сохранения и содержимое черновиков проверяет схема контракта; вход и результат скрипта — `CodeRun` по полям.
- **Sensitive Data Handling**: тексты скиллов, `input` и результаты скриптов в лог не попадают. Лог называет id записей и версий пар, пропущенные пары и причину пропуска, черновики попытки, причину отказа включения и поле, которое не прошло проверку скрипта.

## Risks and Mitigation

- **Автор правит скилл и ждёт, что агенты получат правку** — агенты остаются на старой версии; вероятность высокая. Правило записано в `plugins` FR-05, а редактор агента сохраняет пары на текущие версии при каждом сохранении (DC-5).
- **Черновые записи невключённых попыток копятся в базе** — строки без активной версии; вероятность средняя, вреда нет: их не находит ни одно чтение (PRD, Won't Have).
- **Модель пишет поля скрипта неверно** — сохранение или пробный запуск отклонены; вероятность средняя. Отказ называет поле, а форма полей та же, что у процедур, которые тренер уже пишет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.3 | 2026-12-24 | Черновые скиллы пишет только обучение: прогон получает отказ на `draftSkills`, а отказ включения его версии не знает занятого имени (Snapshot, AC, Flows 1 и 4, Contract Definitions) |
| 1.2 | 2026-12-14 | Черновик `version` в `TrainingView` несёт `baseContent` — содержимое версии скилла, закреплённой основой, для блока «Было» в `training-web` — Contract Definitions |
| 1.1 | 2026-12-13 | Правка по ревью: ветка «новая версия личного скилла начавшего и подключение» только у личной записи начавшего, иначе отказ; индекс имени личных записей получает условие `active_version_id is not null`, указатель черновой записи остаётся пустым |
| 1.0 | 2026-12-13 | Первая версия: пары закрепления скиллов у версий агентов, черновой скилл как запись без активной версии, скиллы и черновики в `propose_version`, `read_skill` у тренера, проверка пар при включении, поля входа и результата скрипта в `CodeRun`, результат операции процедуры из схемы скрипта |
