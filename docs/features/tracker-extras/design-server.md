# Трекер: приоритет, срок, метки, подзадачи — Design Document — server

**Status:** Approved · **Date:** 2026-12-03 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [composer-context design-server.md](../composer-context/design-server.md#kd-2-снимки-строит-новая-служба-mentionsservice-в-chatmodule-текст-задачи-переезжает-из-трекера-в-чат) (KD-2)

## Snapshot

**Overview.** Часть добавляет задаче трекера приоритет, срок, метки и связь с родительской задачей. Все четыре — новые колонки той же таблицы задач. Подзадача — обычная строка задачи со ссылкой на родительскую, поэтому лента, поручение, статусы и отчёт агента работают с ней без нового пути. Список задач получает фильтр по метке, сортировку по сроку и приоритету и режим «все статусы» для доски. Каждая строка списка несёт название родительской задачи и счёт готовых подзадач, и оба значения не зависят от фильтра. Стартовое сообщение поручения получает новые поля через общий текст задачи, который фича composer-context переносит в чат, поэтому снимок задачи в упоминании получает их тем же изменением.

- **Не меняется**: статусы и кто их ставит, `tracker_report`, передача комментария агенту, вид беседы и события `/api/events`.
- **Главный риск**: метки одной темы расходятся («прод» и «production»), и фильтр по метке находит только часть задач ([Risks](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

Ниже KD-n — решения этого дизайна; решения UXRD названы с приставкой «UXRD».

#### KD-1: Приоритет, срок, метки и родитель — четыре колонки `tracker_tasks`

Каждое новое поле принадлежит одной задаче и живёт и умирает вместе с ней, поэтому оно лежит в строке задачи. Приоритет — текст с CHECK по закрытому набору, так же устроен статус. Срок — колонка типа `date`: PRD называет срок календарным днём без времени и часового пояса, а колонки `timestamptz` во всех таблицах несут момент времени. Метки — массив текста в строке: массив хранит порядок добавления (AC-02.1), фильтр проверяет вхождение одной метки, а отдельная запись метки не нужна, потому что метка существует, пока стоит хотя бы на одной задаче (PRD, Terms). Разделы бесед не годятся, потому что раздел заводят заранее и у беседы он один (PRD, Background). Родитель — ссылка `tracker_tasks` на саму себя с каскадом ([ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md)). Отдельная таблица подзадач дала бы второй вид задачи, хотя подзадаче нужно всё, что уже есть у задачи.

#### KD-2: Подзадачу создаёт тот же маршрут создания с `parentId`, и один уровень держит служба

`POST /api/tracker/tasks` получает необязательный `parentId`. Служба читает родительскую задачу с условием владельца: чужая, отсутствующая и негодная отвечают 404 `TRACKER_TASK_NOT_FOUND`, как любая задача (AC-04.9). Если у родительской задачи самой есть родитель, ответ — 409 `TRACKER_NESTED_SUBTASK`, и ничего не создано (AC-04.2). Проверки в базе для одного уровня нет, и она не нужна: `parent_id` пишется только при создании, ни один маршрут его не меняет, а задача верхнего уровня не может стать подзадачей (PRD, Won't Have). `VALIDATION_FAILED` не годится для этого отказа: он значит «тело не по схеме», а здесь тело верное, и отказ зависит от сохранённой задачи.

#### KD-3: Список — один запрос с фильтром, порядком, названием родителя и счётом подзадач

Строке подзадачи нужно название родительской задачи, а строке задачи — счёт её подзадач, даже когда фильтр скрывает родителя или подзадачи: список по умолчанию прячет «готово» и «отменена», и счёт «готово 2 из 4» по видимым строкам был бы неверным (AC-04.4). Поэтому `TrackerTasksRepository` отдаёт строки списка одним запросом. Название родителя он берёт соединением с родительской строкой, а два счёта — подзапросом по всем подзадачам задачи без фильтра. Фильтр по статусу, фильтр по метке и порядок стоят в том же запросе, а при равных значениях первыми идут недавно изменённые (AC-03.3). Сортировка в службе после чтения тоже работала бы, но порядок и фильтр в запросе держат одно место для правила и одно чтение на список (NFR-01).

#### KD-4: Удаление уносит подзадачи каскадом одной командой, а `summary` получают беседы задачи и всех её подзадач

Каскад по ключу родителя удаляет задачу и все её подзадачи одной командой `DELETE`, а их связи и ленты уходят по ключам, которые уже есть (task-tracker [design-server.md](../task-tracker/design-server.md), KD-7). Команда стоит в транзакции службы, поэтому рестарт оставляет либо всё, либо ничего (AC-04.8). Беседы подзадач остаются и работают (AC-04.7), но теряют подпись задачи в виде беседы. Поэтому служба до удаления читает id бесед задачи и её подзадач и шлёт каждой `change` `summary` тем же путём, что сейчас (task-tracker KD-1). Если читать беседы только самой задачи, открытая беседа подзадачи показывала бы подпись удалённой задачи до перезагрузки.

#### KD-5: Новые поля входят в общий текст задачи, на котором стоят и стартовое сообщение, и снимок упоминания

Фича composer-context строится раньше этой и переносит текст задачи — название, описание, статус и последние комментарии — из трекера в чистую функцию чата; трекер собирает стартовое сообщение поверх неё ([composer-context design-server.md](../composer-context/design-server.md), KD-2). Её PRD требует, чтобы снимок задачи в упоминании нёс поля этой фичи (composer-context AC-01.4). Поэтому приоритет, срок, метки, родительская задача и подзадачи становятся строками этого общего текста, а не строками только стартового сообщения. Так функция меняется один раз, и оба места получают одни и те же строки. Вход функции получает новые поля, и оба вызывающих — поручение трекера и снимок упоминания — заполняют их одними и теми же чтениями репозитория: задача, её родитель и её подзадачи. Направление «трекер → чат» не меняется: `MentionsService` по-прежнему читает задачу репозиторием, а не службой трекера.

#### KD-6: Смена приоритета, срока и меток и создание подзадачи не шлют событий

Правка новых полей сохраняется и отвечает видом задачи, а вкладка, которая её сделала, перечитывает свой экран сама; строка списка показывает новые значения, когда сотрудник к ней вернётся (AC-06.5). Событие `summary` значит «изменилось то, что показывает вид беседы», а вид беседы показывает только id и название задачи. Описание и статус уже меняются без события (task-tracker DC-8), и новые поля ведут себя так же. Событие беседы дошло бы только до задач с беседами, поэтому вкладку с задачей без бесед оно всё равно не обновило бы. Отчёт агента по-прежнему меняет статус в коммите шага, и список и доска перечитываются по событию `state` его беседы (AC-08.4).

#### KD-7: Изменения контракта только добавляют, поэтому нынешние вызывающие работают как раньше

Запрос списка без новых параметров отдаёт то же, что сейчас: открытые задачи, недавно изменённые сверху. Тело создания без `parentId` создаёт задачу верхнего уровня, а новые поля правки необязательны. Проверка «правка не пустая» перечисляет все шесть полей, поэтому правка одного нового поля проходит (DC-1). Ответы списка и экрана получают новые обязательные поля, а схемы ответа — общие для api и web ([packages/contracts CLAUDE.md](../../../packages/contracts/CLAUDE.md)). Поэтому тестовые данные веба получают новые поля в том же изменении, а экраны веба показывают их начиная с части `web`. Метки приводит к одному виду схема `packages/contracts`: она обрезает пробелы по краям, переводит текст в нижний регистр и убирает повторы, сохраняя первое вхождение (AC-02.2). Одна схема разбирает и тело правки, и параметр фильтра, поэтому сохранённая метка и метка фильтра сравниваются как равные строки (AC-02.3).

## Terms

Слова «приоритет», «срок», «метка», «подзадача», «родительская задача», «доска» значат то же, что в [PRD](./prd.md#terms). Слова трекера — задача, беседа задачи, стартовое сообщение, живая беседа — значат то же, что в task-tracker [design-server.md](../task-tracker/design-server.md#terms).

- **Текст задачи** — общий текст из названия, описания, статуса, полей этой фичи и последних комментариев задачи, который собирает чистая функция чата; на нём стоят стартовое сообщение и снимок упоминания (composer-context KD-2).
- **Счёт подзадач** — два числа задачи: сколько её подзадач в «готово» и сколько её подзадач не в «отменена».

## Part

- **Prerequisite ADRs**: [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) — одна база, репозитории в `packages/db`, модули NestJS; [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) — каждая ссылка трекера — внешний ключ с правилом удаления.

Часть покрывает FR-01 – FR-05 и NFR-01 – NFR-03. Часть `web` строит FR-06 – FR-08 на её контракте.

**Out of scope**

- Экраны, строка списка, доска, перенос карточки и отметка просроченного срока — часть `web`. Просрочку определяет веб по календарю сотрудника: сервер отдаёт срок и статус и своего правила просрочки не держит.
- Перенос карточки на доске — существующая правка статуса `PATCH /api/tracker/tasks/:id`; нового маршрута у доски нет.
- `tracker_report`, его аргументы и правила: агент не меняет новые поля и не создаёт подзадачи (PRD, Won't Have), а отчёт беседы родительской задачи меняет только её (AC-04.6).
- Лента задачи: смена новых полей и создание подзадачи событий ленты не пишут (PRD, Won't Have).
- Статус родительской задачи не выводится из подзадач, а поручение родительской задачи не трогает подзадачи (AC-04.5, AC-04.6).
- Подсказки меток (FR-09) отложены вместе со своим маршрутом.
- Создание подзадачи одновременно с удалением её родительской задачи: ключ родителя не даёт вставки, запрос заканчивается ошибкой, и подзадачи без родителя не остаётся.

**Constraints**

- **PoC.** Сжатая миграция `0000_schema.sql` генерируется заново по [packages/db CLAUDE.md](../../../packages/db/CLAUDE.md), тест миграций знает новый CHECK приоритета, база разработки и тестовая база создаются заново; записи не переносятся.
- **Общий текст задачи.** Часть строится после composer-context и меняет перенесённую ей функцию, а не `start-message.ts` трекера (KD-5). Ожидаемый текст стартового сообщения в интеграционном e2e трекера меняется вместе с функцией.
- **Изоляция (NFR-02).** Фильтр по метке, создание подзадачи и счёт подзадач читают только задачи сотрудника сеанса, а e2e с двумя сотрудниками проходит новый параметр списка и создание подзадачи.
- **Производительность (NFR-01).** Список читает задачи одним запросом по индексу владельца, а счёт подзадач и каскад удаления идут по новому индексу родителя; `stateFacts` зовётся один раз, как сейчас (task-tracker KD-6).
- **Журнал (NFR-03).** Изменения пишутся в журнал без названий, описаний и текста меток (Security Considerations).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Колонки `tracker_tasks`, чтения списка и подзадач в `TrackerTasksRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | колонки и запросы в таблице и репозитории трекера (KD-1, KD-3) |
| `TrackerService`, `TrackerController` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | создание подзадачи, параметры списка, удаление с подзадачами; владелец из сеанса, как сейчас |
| Текст задачи в чате | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | новые строки и поля входа (KD-5) |
| Приведение меток к одному виду | — | new | в `packages/contracts` искали обрезку, нижний регистр и снятие повторов у списков строк и не нашли; функция в схеме, потому что её читают и api, и web ([packages/base.md](../../code-system/packages/base.md)) |

## Acceptance Criteria

DC-n ниже — критерии этого дизайна.

### FR-01: приоритет и срок

- From the PRD: AC-01.1, AC-01.2, AC-01.3.
- Когда тело правки несёт только `priority`, только `dueDate` или только `labels`, правка принята; тело без любого из шести полей отвечает 400 `VALIDATION_FAILED` (DC-1).
- Когда `dueDate` — не календарный день `YYYY-MM-DD` или `priority` — не значение набора, маршрут отвечает 400 `VALIDATION_FAILED`, и задача не меняется (DC-2).

### FR-02: метки

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4.
- Когда метка после обрезки пустая, длиннее `TRACKER_LABEL_MAX_LENGTH` или несёт перевод строки или другой управляющий символ, или меток после снятия повторов больше `TRACKER_LABELS_MAX`, маршрут отвечает 400 `VALIDATION_FAILED` (DC-3).

### FR-03: сортировка списка

- From the PRD: AC-03.1, AC-03.2, AC-03.3.
- Когда список запрошен с `status=all`, в нём задачи всех шести статусов с тем же фильтром по метке и тем же порядком — так доска получает свои колонки (DC-4).

### FR-04: подзадачи

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7, AC-04.8, AC-04.9.
- Когда фильтр скрывает родительскую задачу или часть подзадач, строка подзадачи всё равно несёт название родительской задачи, а строка задачи — счёт по всем её подзадачам (DC-5).
- Когда сотрудник открывает задачу, её вид перечисляет подзадачи всех статусов в порядке создания, каждую с состоянием её живых бесед (DC-6).
- Когда сотрудник удаляет задачу, каждая беседа задачи и её подзадач получает `change` `summary` после коммита, и вид такой беседы отдаёт `trackerTask: null` (DC-7).

### FR-05: новые поля в стартовом сообщении

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4.
- Когда сотрудник упоминает задачу в сообщении, снимок задачи несёт те же строки приоритета, срока, меток, родительской задачи и подзадач, что стартовое сообщение (composer-context AC-01.4, DC-8).

### NFR-01 – NFR-03

- NFR-01 держат индекс владельца, индекс родителя и одно чтение списка (KD-3); тестом число не проверяется.
- NFR-02 — e2e с двумя сотрудниками на фильтр по метке и на создание подзадачи по чужому id.
- NFR-03 — журнал из Security Considerations.

## Design

### Architecture (C1–C4)

Новых контейнеров, внешних систем и связей между ними нет: меняются модуль трекера в `api`, общий текст задачи в чате и таблица `tracker_tasks` в той же базе. Поэтому C1 и C2 не меняются, а C3 показывает четыре пути внутри `api`.

#### C3 · Components: api

**api — список и экран задачи**

```mermaid
---
title: "C3 · Components — api, список задач"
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
    @keyframes litr_tx3l{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник открывает<br/>список или доску"])
    web["web"]
    subgraph api["api"]
        ctl["1 · TrackerController<br/>статус, метка, порядок"]
        svc["2 · TrackerService<br/>свод состояния бесед"]
        repo["3 · TrackerTasksRepository<br/>родитель и счёт подзадач"]
    end
    db[("Postgres<br/>трекер, беседы")]
    entry --> web
    web e1@-->|"список"| ctl
    ctl e2@-->|"владелец и выбор"| svc
    svc e3@-->|"фильтр и порядок"| repo
    repo e4@-->|"один запрос"| db
    db e5@-->|"строки"| repo
    repo e6@-->|"строки с родителем"| svc
    svc e7@-->|"строки с состоянием"| ctl
    ctl e8@-->|"ответ"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3l 9.6s linear 8.4s infinite
    class entry entry
    class web unchanged
    class ctl,svc,repo,db changed
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

- **`TrackerController`** проверяет параметры списка схемой `packages/contracts`, и та же схема приводит метку фильтра к виду сохранённых меток (KD-7).
- **`TrackerTasksRepository`** отдаёт строки списка одним запросом по фильтру `TrackerTaskListFilter` — владелец, статусы, метка, порядок (KD-3). Экран задачи читает тем же видом строки саму задачу (`findOwnedListed`), поэтому её родитель и счёт подзадач приходят тем же запросом, и свои подзадачи — в порядке создания и без фильтра.
- **`TrackerService`** сводит состояние бесед всех строк, подзадачи экрана задачи включительно, одним чтением фактов, как сейчас (task-tracker KD-6). Строки в ответы переводят чистые функции рядом со службой ([tracker-view.ts](../../../apps/api/src/tracker/tracker-view.ts)). Группы по статусу и колонки доски строит веб из этого плоского списка в том же порядке.

**api — подзадача, правка полей и удаление**

```mermaid
---
title: "C3 · Components — api, запись задачи"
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
    @keyframes lit_tx3w{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_tx3w{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник создаёт подзадачу,<br/>меняет поля или удаляет"])
    web["web"]
    subgraph api["api"]
        ctl["1 · TrackerController<br/>тело по схеме, метки"]
        svc["2 · TrackerService<br/>один уровень, транзакция"]
        repo["3 · TrackerTasksRepository<br/>строка задачи, каскад"]
    end
    db[("Postgres<br/>трекер")]
    entry --> web
    web e1@-->|"создать, править, удалить"| ctl
    ctl e2@-->|"владелец и тело"| svc
    svc e3@-->|"строки задачи"| repo
    repo e4@-->|"запись"| db
    db e5@-->|"строка"| repo
    repo e6@-->|"строка задачи"| svc
    svc e7@-->|"вид задачи"| ctl
    ctl e8@-->|"вид или 204"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3w 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3w 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3w 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3w 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3w 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3w 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3w 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3w 9.6s linear 8.4s infinite
    class entry entry
    class web unchanged
    class ctl,svc,repo,db changed
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

- **`TrackerService`** при создании с `parentId` читает родительскую задачу владельца и отказывает, если она сама подзадача (KD-2). Правка пишет новые поля через тот же `update` репозитория, что название и статус, и поднимает `updatedAt`. При удалении служба читает подзадачи и беседы до команды удаления и шлёт `summary` в той же транзакции (KD-4).
- **`TrackerTasksRepository`** пишет новые поля в `insert` и `update`, а id бесед читает для списка задач, а не для одной.

**api — поручение**

```mermaid
---
title: "C3 · Components — api, поручение"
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
    @keyframes lit_tx3d{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_tx3d{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник поручает задачу"])
    web["web"]
    subgraph api["api"]
        svc["1 · TrackerService<br/>задача, родитель, подзадачи"]
        text["2 · текст задачи<br/>чистая функция чата"]
        send["3 · ConversationsService<br/>отправка платформы"]
    end
    db[("Postgres<br/>трекер, беседы")]
    entry --> web
    web e1@-->|"поручение"| svc
    svc e2@-->|"поля, родитель, подзадачи"| text
    text e3@-->|"стартовое сообщение"| send
    send e4@-->|"корень беседы"| db
    send e5@-->|"id беседы"| svc
    svc e6@-->|"беседа и задача"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3d 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3d 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3d 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_tx3d 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3d 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3d 7.2s linear 6s infinite
    class entry entry
    class web,send,db unchanged
    class svc,text changed
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
```

- **Текст задачи** — чистая функция чата из composer-context KD-2. Её вход получает приоритет, срок, метки, родительскую задачу и подзадачи, а выход — их строки (Contract Definitions, «Стартовое сообщение»).
- **`ConversationsService`** и путь поручения после текста не меняются: связь, статус «в работе» и уточнение пишутся в той же транзакции (task-tracker KD-2).

**api — снимок задачи в упоминании**

```mermaid
---
title: "C3 · Components — api, снимок упоминания"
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
    @keyframes litr_tx3m{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник отправляет сообщение<br/>с упоминанием задачи"])
    send["отправка чата"]
    subgraph api["api"]
        mentions["1 · MentionsService<br/>снимок задачи"]
        repo["2 · TrackerTasksRepository<br/>задача, родитель, подзадачи"]
        text["3 · текст задачи<br/>чистая функция чата"]
    end
    db[("Postgres<br/>трекер")]
    entry --> send
    send e1@-->|"ссылка на задачу"| mentions
    mentions e2@-->|"задача владельца"| repo
    repo e3@-->|"задача, родитель, подзадачи"| db
    db e4@-->|"строки"| repo
    repo e5@-->|"строки"| mentions
    mentions e6@-->|"те же поля"| text
    text e7@-->|"текст снимка"| mentions
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_tx3m 8.4s linear 7.2s infinite
    class entry entry
    class send,db unchanged
    class mentions,repo,text changed
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

- **`MentionsService`** для снимка задачи читает задачу, её родителя и её подзадачи теми же чтениями репозитория, что поручение, и передаёт их в тот же текст задачи (KD-5). Снимок по-прежнему не несёт строки работы и правил отчёта, а чужая задача даёт упоминание без снимка, как в composer-context.

### Runtime Flows

#### Flow 1: сотрудник создаёт подзадачу

**Starts when:** веб шлёт создание задачи с `parentId`, для AC-04.1, AC-04.2, AC-04.9.

```mermaid
---
title: "Flow 1 · создание подзадачи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf1{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf1{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf1 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_txf1 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_txf1 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_txf1 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_txf1 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_txf1 7.2s linear 6s infinite}
---
sequenceDiagram
    participant W as web
    box api
        participant T as сервис трекера
    end
    participant DB@{ "type": "database" } as Postgres
    W->>T: POST задача с parentId
    T->>DB: читает родительскую задачу владельца
    alt родительской задачи нет, она чужая или id не uuid
        T->>W: 404 TRACKER_TASK_NOT_FOUND
    else родительская задача сама подзадача
        T->>W: 409 TRACKER_NESTED_SUBTASK
    else
        T->>DB: подзадача todo со ссылкой на родителя
        Note over T,DB: приоритет none, без срока и меток
        T->>W: 201 вид подзадачи
    end
```

Подзадача ничего не получает от родительской задачи, кроме ссылки на неё: ни приоритета, ни срока, ни меток (AC-04.1). Родительская задача не меняется и не поднимает `updatedAt`. Вид подзадачи несёт `parent` с id и названием родительской задачи.

#### Flow 2: сотрудник удаляет задачу с подзадачами

**Starts when:** веб шлёт удаление задачи, для AC-04.7, AC-04.8, DC-7.

```mermaid
---
title: "Flow 2 · удаление с подзадачами"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf2 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_txf2 6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_txf2 6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_txf2 6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_txf2 6s linear 4.8s infinite}
---
sequenceDiagram
    participant W as web
    box api
        participant T as сервис трекера
    end
    participant DB@{ "type": "database" } as Postgres
    W->>T: DELETE задача
    T->>DB: читает задачу, её подзадачи и id их бесед
    T->>DB: удаляет задачу, подзадачи уходят каскадом
    T->>DB: summary каждой беседе задачи и подзадач
    Note over T,DB: одна транзакция, summary уходят после коммита
    T->>W: 204
```

Чужая, отсутствующая и негодная задача отвечает 404 `TRACKER_TASK_NOT_FOUND` до удаления, как сейчас. Беседы задачи и подзадач остаются в списке бесед и работают дальше, а их `tracker_report` отвечает отказом «задача удалена» (task-tracker KD-7). Удаление подзадачи — то же самое без каскада: уходит одна строка, а родительская задача не меняется.

#### Flow 3: сотрудник поручает задачу или подзадачу

**Starts when:** сотрудник выбирает «Поручить» в диалоге, для AC-05.1, AC-05.2, AC-05.3, AC-04.6.

```mermaid
---
title: "Flow 3 · поручение с новыми полями"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_txf3{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_txf3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_txf3 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_txf3 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_txf3 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_txf3 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_txf3 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_txf3 7.2s linear 6s infinite}
---
sequenceDiagram
    participant W as web
    box api
        participant T as сервис трекера
        participant C as отправка чата
    end
    participant DB@{ "type": "database" } as Postgres
    W->>T: POST поручение
    T->>DB: читает задачу, родителя или подзадачи, комментарии
    T->>C: стартовое сообщение с новыми полями
    C->>DB: корень беседы с признаком задачи
    T->>DB: связь, статус, уточнение
    Note over T,DB: один коммит, как в task-tracker Flow 1
    T->>W: 201 беседа и задача
```

Отказы отправки и их ответы не меняются (task-tracker Flow 1). Стартовое сообщение — снимок задачи в момент поручения: смена срока или приоритета после поручения ничего не пишет в беседу (AC-05.4). Поручение подзадачи пишет связь и статус только этой подзадачи, а поручение родительской задачи не трогает подзадачи (AC-04.6).

### Contract Definitions

#### Маршруты

Маршруты и их общие правила — в task-tracker [design-server.md](../task-tracker/design-server.md#маршруты): `/api/tracker/tasks` за `SessionGuard`, владелец из сеанса, чужая задача отвечает как отсутствующая. Ниже — только то, что меняется.

- **`GET /api/tracker/tasks?status=&label=&sort=`** — задачи и подзадачи сотрудника, каждая отдельной строкой. `status` — без него все задачи, кроме `done` и `cancelled`; один статус — только задачи этого статуса; `all` — задачи всех статусов (DC-4). `label` — только задачи с этой меткой; метка параметра приводится к виду меток задачи (KD-7). `sort` — `updated` по умолчанию: недавно изменённые сверху; `due_date` — ближайший срок сверху, задачи без срока в конце (AC-03.1); `priority` — `urgent`, `high`, `medium`, `low`, `none` (AC-03.2). При равном сроке или приоритете первыми идут недавно изменённые (AC-03.3). Возвращает `TrackerTaskListResponse`. Неизвестное значение параметра или метка не по правилам меток — 400 `VALIDATION_FAILED`.
- **`POST /api/tracker/tasks`** — тело `TrackerTaskCreateBody` получает необязательный `parentId`. С ним маршрут создаёт подзадачу этой задачи (Flow 1). Новая задача и подзадача создаются с приоритетом `none`, без срока и меток (AC-01.1). 404 `TRACKER_TASK_NOT_FOUND` — родительской задачи нет, она чужая или `parentId` не uuid (AC-04.9); 409 `TRACKER_NESTED_SUBTASK` — родительская задача сама подзадача (AC-04.2); 400 `VALIDATION_FAILED` — `parentId` длиннее 36 символов. Ничего не создано во всех трёх случаях.
- **`PATCH /api/tracker/tasks/:id`** — тело `TrackerTaskPatchBody` получает `priority`, `dueDate` и `labels`. `dueDate: null` снимает срок (AC-01.3), `labels` заменяет весь список меток задачи. Нужно хотя бы одно из шести полей (DC-1). Событие `summary` шлёт только смена названия, как сейчас (KD-6).
- **`DELETE /api/tracker/tasks/:id`** — удаляет задачу вместе с её подзадачами, их лентами и связями; беседы остаются и работают (AC-04.7). Каждая беседа задачи и её подзадач получает `change` `summary` (DC-7). 204.
- **`POST /api/tracker/tasks/:id/delegations`** и **`POST /api/tracker/tasks/:id/comments`** работают с подзадачей так же, как с задачей (AC-04.3); меняется только содержание стартового сообщения.

**`TrackerTaskPriority`** — `none` («нет»), `low` («низкий»), `medium` («средний»), `high` («высокий»), `urgent` («срочный»).

**`TrackerTaskListQuery`** — `status` (`TrackerTaskStatus` или `all`), `label`, `sort` (`updated`, `due_date`, `priority`); все необязательны.

**`TrackerTaskCreateBody`** — `title` и `description`, как сейчас; `parentId` — необязательный id родительской задачи, не длиннее 36 символов.

**`TrackerTaskPatchBody`** — хотя бы одно из полей:

- `title`, `description`, `status` — как сейчас;
- `priority` — `TrackerTaskPriority`;
- `dueDate` — календарный день `YYYY-MM-DD` или `null`;
- `labels` — список меток, не длиннее `TRACKER_LABELS_MAX` после снятия повторов; пустой список снимает все метки.

**Метка** — текст от 1 до `TRACKER_LABEL_MAX_LENGTH` символов после обрезки пробелов по краям, без перевода строки и других управляющих символов; схема хранит и сравнивает её в нижнем регистре. Повторы в списке после приведения отбрасываются, первое вхождение остаётся на своём месте (AC-02.1, AC-02.2). `TRACKER_LABEL_MAX_LENGTH` — 50, `TRACKER_LABELS_MAX` — 20.

**`TrackerTaskSummary`** — строка списка получает поля:

- `priority`, `dueDate` (`null` без срока), `labels` (в порядке добавления, пустой список без меток);
- `parent` — `id` и `title` родительской задачи, той же формы, что `trackerTask` вида беседы; `null` у задачи верхнего уровня;
- `subtaskCounts` — `done`: сколько подзадач в `done`; `total`: сколько подзадач не в `cancelled` (AC-04.4). Оба числа считаются по всем подзадачам, без фильтра списка (DC-5); у задачи без подзадач и у подзадачи оба равны 0.

**`TrackerTaskView`** — экран задачи получает те же `priority`, `dueDate`, `labels`, `parent` и `subtaskCounts` и ещё:

- `subtasks` — подзадачи задачи всех статусов в порядке создания, каждая — `TrackerTaskSummary` с состоянием её живых бесед (AC-07.2, DC-6); пустой список у подзадачи и у задачи без подзадач. Длина списка — число подзадач, которые удалятся вместе с задачей (UXRD TX-10).

**Error handling.** Новый код — `TRACKER_NESTED_SUBTASK` (409): создание подзадачи внутри подзадачи. Остальные коды трекера не меняются.

#### Стартовое сообщение

Содержание стартового сообщения — контракт поручения (task-tracker [design-server.md](../task-tracker/design-server.md#стартовое-сообщение)). Текст задачи, на котором оно стоит (composer-context KD-2), получает строки:

- приоритет — когда он не `none`; срок — когда он стоит, в виде `YYYY-MM-DD`; метки — когда они есть, через запятую в порядке добавления (AC-05.1);
- у подзадачи — название родительской задачи и её описание, когда оно не пустое (AC-05.2);
- у задачи с подзадачами — каждая подзадача в порядке создания с названием и статусом (AC-05.3).

Значения приоритета и статуса подзадачи стоят в тексте значениями контракта на обоих языках, как статусы в правилах отчёта. Снимок задачи в упоминании несёт те же строки без строки работы и правил отчёта (DC-8).

Отправка платформы не проверяет длину сообщения: `CHAT_MESSAGE_MAX_LENGTH` ограничивает только тело отправки сотрудника. Поэтому стартовое сообщение с описанием родительской задачи или длинным списком подзадач может быть длиннее этого предела.

### Data Model

Пример. Аня создаёт задачу «Подготовить релиз» со сроком 2026-12-10, приоритетом `high` и меткой «прод», затем подзадачи «Собрать изменения» и «Проверить алерты». В списке у задачи счёт 0 из 2, а у каждой подзадачи — название «Подготовить релиз». Аня закрывает «Собрать изменения»: список по умолчанию её больше не показывает, а счёт задачи становится 1 из 2. Попытка создать подзадачу внутри «Проверить алерты» отвечает 409. Аня удаляет «Подготовить релиз»: три строки уходят одной командой, а беседа подзадачи получает `summary` и остаётся в списке бесед.

**`tracker_tasks`** получает четыре колонки:

- **приоритет** — текст, по умолчанию `none`, CHECK `tracker_tasks_priority_check` по `TrackerTaskPriority` через `isOneOf`, как CHECK статуса;
- **срок** — `date`, `null` без срока;
- **метки** — массив текста, по умолчанию пустой; метки в нём уже приведены схемой, в порядке добавления;
- **родитель** — ключ на `tracker_tasks.id` с каскадом, `null` у задачи верхнего уровня; индекс по нему держит счёт подзадач и каскад удаления.

Список фильтрует метки по вхождению среди строк владельца, которые уже отобрал индекс владельца, поэтому отдельного индекса меток нет (NFR-01).

Правила, которые держат схема и служба:

1. У подзадачи родитель — задача верхнего уровня: служба проверяет это при создании, и `parent_id` после создания не меняется (KD-2).
2. У подзадачи тот же владелец, что у родительской задачи: служба читает родителя с условием владельца сеанса.
3. Подзадачи без родительской задачи не бывает: удаление родителя уносит её каскадом в той же команде (AC-04.8).
4. Статус родительской задачи не выводится из подзадач, а поручение и отчёт меняют только свою задачу (AC-04.5, AC-04.6).

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Фильтр по метке, счёт подзадач, родитель строки и подзадачи экрана читаются только среди задач сотрудника сеанса, поэтому чужая задача не попадает ни в строку, ни в счёт (AC-02.4). Создание подзадачи читает родительскую задачу с условием владельца, и чужой id отвечает тем же 404, что отсутствующий (AC-04.9).
- **Input Validation**: приоритет и сортировка — закрытые наборы схемы, приоритет ещё и CHECK в базе; срок — календарный день схемы; метки — схема с длиной, числом и приведением (KD-7) и без управляющих символов, по общему правилу одной строки `ONE_LINE` из `packages/contracts`: метка входит в текст задачи, и перевод строки в ней подделал бы строку этого текста; `parentId` — не длиннее 36 символов в схеме, потому что журнал пишет его до проверки, и проверка uuid в службе до запроса.
- **Sensitive Data Handling**: журнал правки пишет имена изменённых полей, длины названия и описания и число меток, без текста меток; журнал создания — id родительской задачи; итог каждого маршрута задачи — id задачи и её родительской задачи; журнал удаления — число удалённых подзадач (NFR-03). Названия, описания и метки попадают только в задачи и беседы владельца.

## Risks and Mitigation

- **Стартовое сообщение длиннее предела сообщения сотрудника** — низкое влияние, низкая вероятность. Отправка платформы его не обрезает, и модель получает весь текст. Подзадача несёт только описание родительской задачи, а родительская задача — только названия и статусы подзадач.
- **Метки одной темы расходятся** — среднее влияние (PRD, Assumptions and Risks). Регистр и пробелы по краям схема снимает (KD-7); подсказки меток отложены вместе с FR-09.
- **Модель класса Haiku не учитывает срок и приоритет из стартового сообщения** — среднее влияние (PRD, Assumptions and Risks). Строки полей стоят рядом с названием задачи, и владелец проверит это на реальных задачах.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-03 | По собранному коду: метка без управляющих символов, `parentId` не длиннее 36 символов, вид задачи читает саму задачу строкой списка, преобразования в `tracker-view.ts`, снимок упоминания читает как поручение |
