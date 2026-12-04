# Документ вместе с агентом — server

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Сегодня документ блокнота — одна строка таблицы `documents` с текстом, и пишут её только инструменты агентов. Эта часть даёт документу историю неизменных версий, как у записей памяти, и одно ждущее предложение агента на самой строке документа. Пока сотрудник документ не правил, каждая запись агента сразу становится новой версией. После первой правки сотрудника запись агента ложится в предложение, а сохранённый текст не меняется, пока сотрудник предложение не примет. Сохранение, возврат версии, принятие и отклонение — новые маршруты беседы; агент чата получает те же инструменты блокнота и видит все документы своей беседы.

- **Не меняется**: правило конца прогона глубокого агента, инструменты блокнота глубокого агента и сабагента по составу, проверка владельца беседы.
- **Главный риск**: сотрудник правит отчёт, который глубокий агент ещё дописывает; весь остаток отчёта ложится в одно предложение (Risks and Mitigation).
- **Open questions**: none.

### Key Decisions

#### KD-1: Текст документа живёт только в неизменных версиях `document_versions`, строка документа указывает на текущую

Сотруднику нужен список изменений с автором и возврат к любому из них (FR-04), а платформа уже решает ту же задачу для записей памяти: неизменные версии с номерами от 1 и указатель `current_version` на строке ([immutable-versions.md](../../code-system/patterns/immutable-versions.md)). Документ берёт ту же форму. Версия хранит весь текст, вид изменения (`created`, `changed`, `accepted`, `reverted`), время, автора и у возврата — номер возвращённой версии. Автор — беседа агента, который записал текст, а пустой автор значит сотрудника: править документ может только владелец беседы, поэтому другого сотрудника в авторах не бывает. Каждая запись сохранённого текста — своя версия, и дописывание отчёта частями до первой правки тоже даёт версию на каждую часть: так требует FR-04, а длину списка PRD принимает как риск. История вызовов инструментов не подходит, потому что в ней нет правок сотрудника; схлопывать части в одну версию значило бы завести второе правило «что считать изменением».

#### KD-2: «Документ правил сотрудник» выводится из версий, отдельного признака на строке нет

Правило для записи агента зависит от одного факта: есть ли у документа версия, автор которой — сотрудник (PRD, «Первая правка»). Сохранение и возврат пишут такую версию, принятие предложения пишет версию с агентом в авторах, но предложение появляется только после первой правки. Поэтому факт уже лежит в версиях, и признак-столбец был бы второй копией, которую надо держать в согласии. Гонку «агент прочитал документ до первой правки и пишет после неё» закрывает проверка агента по `updated_at` (KD-4): сохранение сотрудника уже сдвинуло время строки, запись агента отказана, и при повторе агент видит правку сотрудника.

#### KD-3: Предложение — поля строки документа, одно на документ, и версией оно не становится до принятия

У документа не больше одного предложения (AC-02.3), поэтому ему не нужна своя таблица: на строке `documents` лежат текст предложения, его последний автор, время последнего изменения и номер версии, от которой предложение началось (основа). Все четыре поля заданы вместе или пусты вместе. Следующая запись агента применяется к тексту предложения и обновляет автора и время, основа остаётся прежней. Агенты беседы читают документ с предложением (AC-02.3), все остальные читатели — снимок упоминания, прошлые документы, тренер, выгрузка — получают сохранённый текст из текущей версии (AC-02.4), потому что в их запросах предложения просто нет. «Документ сохраняли после предложения» (UXRD DE-05) — это текущая версия новее основы. Принятие пишет текст предложения новой версией `accepted` с последним автором предложения, отклонение очищает поля; ни то, ни другое не трогает ранние версии.

#### KD-4: Две проверки устаревания: сотрудник — по номеру версии, агент — по времени записи строки

Правка сотрудника длится минуты, и за это время у документа может появиться или вырасти предложение; конфликтом для сотрудника должно быть только изменение сохранённого текста (AC-05.1). Поэтому сохранение, возврат и принятие несут номер версии, которую сотрудник видел, и проходят, только если указатель всё ещё на ней, как у памяти. Эту проверку делает первая запись операции: условное обновление `updated_at` строки, пока указатель на ожидаемой версии. Оно же блокирует строку до конца транзакции, поэтому предложение и исходную версию возврата служба читает уже под блокировкой. Агент читает и пишет документ внутри одного вызова инструмента, и для него важна любая запись строки между чтением и записью — сохранение, предложение другого агента, решение сотрудника. Эту проверку уже делает `updated_at`: запись проходит, только если строка не менялась с чтения, иначе агент получает нынешний отказ «изменён в параллельном шаге». `updated_at` теперь меняет каждая запись строки — агента напрямую, предложение, операции сотрудника. Отсюда же следует, что проверка конца прогона глубокого агента (`DocumentsRepository.latestReport`: отчёт записан после продолжения) видит и доработку, которая стала предложением, и прогон после продолжения заканчивается как обычно (AC-02.5).

#### KD-5: Правило изменения документа — одна служба пакета `agents`, её зовут и инструменты, и маршруты

Запись агента напрямую или в предложение, сохранение, возврат, принятие и отклонение — одно правило над версиями и предложением. Если инструменты и `apps/api` держали бы его каждый у себя, правило разошлось бы при первой правке. Так же устроены `MemoryRecords` (инструменты памяти и экран памяти) и `ConversationFiles` (инструменты файлов и маршруты файлов). Служба не открывает транзакции: инструменты зовут её в коммите шага, `ConversationsService` — в своей транзакции, где пишет и сигнал живого потока. Чистое правило правки текста (`editDocument`: дописать, заменить единственный фрагмент, предел длины) остаётся как есть и применяется к тексту предложения так же, как к сохранённому.

#### KD-6: Агент чата получает блокнот без прошлых документов, и его блокнот — все документы беседы

Агенту чата нужны те же действия с документом, что глубокому агенту, и документы, которые сотрудник видит в списке беседы, включая отчёты глубоких агентов (FR-06, AC-06.2). Поэтому `ChatAgent.kindTools` получает пять инструментов блокнота — нынешний список сабагента без `notepad_past` ([tool-declaration.md](../../code-system/patterns/tool-declaration.md)). Область блокнота по-прежнему приходит из `ToolCaller`, никогда из аргументов: у корня беседы это всё её дерево — документы всех бесед, чья задача в дереве, тот же набор, что в списке документов беседы у сотрудника, — а у глубокого агента и сабагента его запуск, как сегодня. Обе области читают одни запросы `DocumentsRepository` — `findInNotepad` и `listNotepad` с областью `NotepadScope`: `{ rootId }` у корня, `{ runId }` у запуска. Запросы маршрутов `findInTree` и `listInTree` для записи агента не годятся: запись сверяет `updated_at` строки, а сводка маршрута отдаёт время текущей версии. Агент получает список в порядке создания, как блокнот прогона, а не последним записанные первыми, как маршрут. Документ, созданный агентом чата, принадлежит беседе корня, и автор его версии 1 — сам корень. Описания инструментов перестают говорить «блокнот этого прогона» и подходят обоим вызывающим.

#### KD-7: Документ корня беседы никогда не «пишется», а карточку в ленте веб строит по первой строке ответа `notepad_create`

Признак `writing` сегодня значит «прогон ещё работает». Корень беседы между ходами ждёт и заканчивается только остановкой, поэтому документ агента чата читался бы «Пишется» почти всегда. Агент чата пишет документ целыми вызовами внутри своего хода, и ход уже виден сотруднику своим индикатором, поэтому документ корня всегда `writing: false`. Для карточки документа агента чата в ленте (AC-06.1) новое поле записи истории не нужно: ответ каждой записи блокнота уже начинается строкой `Document <id>: <title>`, и веб уже читает из неё заголовок. Эта строка становится частью контракта, а её формат объявлен один раз в `packages/contracts`.

## Terms

- **Сохранённый текст** — текст текущей версии документа (PRD, Terms).
- **Указатель** — столбец `documents.current_version`: номер текущей версии; внешний ключ на пару «документ, номер» не даёт ему назвать чужую версию.
- **Предложение** — текст, который агент записал после первой правки сотрудника; лежит на строке документа и версией не является (PRD, Terms).
- **Основа предложения** — номер версии, которая была текущей, когда предложение появилось.
- **Коммит шага** — транзакция, в которой шаг инструментов агента записывает результаты всех вызовов; каждый вызов идёт в своей точке сохранения внутри неё.
- **Область блокнота** — документы, которые инструменты блокнота находят по номеру: у корня беседы — все документы беседы, у глубокого агента и сабагента — документы прогона.

## Part

- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md)

**Out of scope**

- Экраны вкладки документа, сравнение и счёт строк «+n −m», выбор при изменившемся тексте и карточка в ленте — часть `web`; сервер отдаёт оба текста, и сравнение строит веб.
- Правило конца прогона глубокого агента, `REPORT_RULE` и описание отчёта для родителя (`childReportText`) не меняются.
- Ответвление беседы по-прежнему не копирует документы; карточка унаследованного отчёта вкладки не открывает.
- Удаления документов, версий и чистки старых версий нет (PRD, Won't Have).
- Проверку «агент дополнил предложение в ту секунду, когда сотрудник нажал «Принять» или «Отклонить»» сервер не делает: принятие берёт предложение в том виде, в каком оно лежит, когда операция заблокировала строку. Прежний вид предложения не хранится; сохранённый текст до принятия остаётся версией, и к нему можно вернуться.

**Constraints**

- **Без совместимости.** Схема меняется в единственной миграции схемы (`pnpm db:generate` пересоздаёт её), базы разработки и тестов пересоздаются; переноса строк нет.
- **Без новых настроек и переменных окружения.** Предел длины — нынешний `DOCUMENT_MAX_CHARS`.
- **Журнал без текстов** (NFR-01): каждая операция пишет номер документа, беседу, автора и длину текста, никогда сам текст ([logging.md](../../code-system/patterns/logging.md)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `document_versions` и указатель `documents.current_version` | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | extended | вторая запись с историей версий после памяти; у документа ещё предложение на строке |
| `DocumentsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | условная запись строки по версии или по времени, вставка версии, перенос указателя, поля предложения, история версий, область блокнота `NotepadScope`; чтения берут текст из текущей версии |
| Служба изменения документа `NotepadDocuments` | [immutable-versions.md](../../code-system/patterns/immutable-versions.md), правило изменения в одной службе | new | искали в `tools/notepad/` и в `MemoryRecords`: приватная `edit()` инструментов закрыта для `apps/api`, а `MemoryRecords` знает только память; правило переезжает в службу рядом с инструментами |
| Инструменты блокнота | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | область по вызывающему, ответ о предложении, чтение с предложением |
| `ChatAgent.kindTools` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | extended | пять инструментов блокнота |
| `editDocument` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | reused | — |
| Маршруты документов `ThreadsController` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | история, версия, сохранение, возврат, принятие, отклонение |
| Сигнал беседы `signalConversation` | — | extended | новый вид изменения `documents` (Contract Definitions, «Живое событие»); `entries` и `summary` не подходят — по ним веб перечитывает записи агента и строку беседы, а не документы |
| Чтение документа во вкладке | [read-on-open.md](../../code-system/patterns/read-on-open.md) | reused | — |

## Acceptance Criteria

Критерии DC-n — критерии этого документа; элементы UXRD цитируются с префиксом, например «UXRD DE-05».

### FR-01: Правка документа во вкладке (серверная сторона)

- From the PRD: AC-01.1, AC-01.3, AC-01.5, AC-01.6
- В беседе, куда сотрудник не пишет, — у корня есть строка `trainings`, и это не тестовый прогон, который ещё принимает сообщения (то же правило, по которому вид беседы ставит `training`), — сохранение отвечает 409 `DOCUMENT_READ_ONLY` и ничего не меняет, а документ приходит с `readOnly: true` (AC-01.4, DC-1).
- Сохранение, возврат, принятие и отклонение пишут сигнал `documents` в своей транзакции, и открытая вкладка той же беседы в другом окне получает его без перезагрузки (AC-01.6, DC-2).

### FR-02: Правки агента после первой правки сотрудника — предложения

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4, AC-02.5, AC-02.6
- Ответ записи в предложение начинается той же строкой `Document <id>: <title>`, что и ответ записи напрямую (DC-3).
- Две записи агентов из параллельных шагов в одно предложение не теряют ни одну: вторая получает отказ «изменён в параллельном шаге» и повторяется (DC-4).

### FR-03: Принять или отклонить предложение (серверная сторона)

- From the PRD: AC-03.3, AC-03.4, AC-03.5
- Принятие или отклонение документа без предложения отвечает 404 `PROPOSAL_NOT_FOUND` (UXRD DE-06, DC-5).

### FR-04: Версии и возврат

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4
- Возврат текущей версии или номера, которого у документа нет, отвечает 400 `VALIDATION_FAILED` (DC-6).

### FR-05: Выбор, когда текст изменился под правкой

- From the PRD: AC-05.1, AC-05.2
- Сохранение, возврат или принятие с номером, который уже не текущий, отвечает 409 `DOCUMENT_VERSION_CONFLICT` и ничего не меняет (DC-7).
- Сохранение и возврат не трогают предложение; после них документ приходит с `proposal.afterSave: true` (DC-8).

### FR-06: Блокнот у агента чата

- From the PRD: AC-06.1, AC-06.2, AC-06.3
- Документ, созданный агентом чата, никогда не приходит с `writing: true` (KD-7, DC-9).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — правка документа"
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
    @keyframes lit_dcs2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_dcs2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник сохраняет правку"])
    llm(["провайдер модели"])
    subgraph os["Overture OS"]
        web["web<br/>вкладка документа"]
        api["api<br/>маршруты и агенты"]
        db[("Postgres<br/>документы и версии")]
    end
    entry --> web
    web e1@-->|"сохранить правку"| api
    api e2@-->|"версия и сигнал"| db
    db e3@-->|"уведомление"| api
    api e4@-->|"живое событие"| web
    llm -->|"вызов блокнота"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs2 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcs2 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcs2 4.8s linear 3.6s infinite
    class entry entry
    class web,api,db changed
    class llm unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
```

Запись агента идёт тем же процессом `api`: модель зовёт инструмент блокнота, и шаг инструментов пишет документ в своём коммите. До веба эта запись доходит нынешним сигналом дерева задач (`entries` писавшего агента), а операция сотрудника задачу не пишет, поэтому шлёт свой сигнал `documents` той же транзакцией.

#### C3 · Components: api

**api — операция сотрудника**

```mermaid
---
title: "C3 · Components — api, операция сотрудника"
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
    @keyframes lit_dcs3a{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ PUT документа"])
    subgraph api["api"]
        ctl["1 · ThreadsController<br/>владелец и тело"]
        svc["2 · ConversationsService<br/>беседа, дерево, обучение"]
        rule["3 · служба изменения<br/>версия от ожидаемой"]
        repo["4 · DocumentsRepository<br/>строки документа"]
        sig["5 · signalConversation<br/>сигнал documents"]
    end
    tr[("Postgres<br/>trainings")]
    db[("Postgres<br/>documents, document_versions")]
    entry --> ctl
    ctl e1@-->|"текст и версия"| svc
    svc e2@-->|"изменить"| rule
    rule e3@-->|"версия, указатель"| repo
    repo e4@-->|"запись"| db
    svc e5@-->|"после записи"| sig
    sig e6@-->|"уведомление"| db
    svc -->|"есть обучение?"| tr
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3a 7.2s linear 6s infinite
    class entry entry
    class ctl,svc,repo,db changed
    class rule new
    class sig,tr unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
```

`ConversationsService` проверяет беседу через `owned()` и находит документ через `findInTree` — так же, как нынешнее чтение документа, поэтому чужой документ отвечает как отсутствующий. Затем он отказывает, если сотрудник в эту беседу не пишет — по тому же правилу, по которому вид беседы ставит `training` (строка `trainings` у корня, кроме тестового прогона, который ещё принимает сообщения), — и только после этого открывает транзакцию. В ней служба изменения первой записью проверяет и блокирует строку (KD-4), затем пишет версию, сервис пишет сигнал, и транзакция коммитится одним целым. Отказ службы сервис превращает в ошибку ответа, и транзакция откатывается вместе со сдвигом `updated_at`. Ответ — документ, прочитанный в той же транзакции.

**api — запись агента**

```mermaid
---
title: "C3 · Components — api, запись агента"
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
    @keyframes lit_dcs3b{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_dcs3b{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель зовёт notepad_append"])
    subgraph api["api"]
        step["1 · шаг инструментов<br/>коммит шага"]
        tools["2 · инструменты блокнота<br/>область по вызывающему"]
        rule["3 · служба изменения<br/>напрямую или предложение"]
        repo["4 · DocumentsRepository<br/>строки документа"]
        deep["5 · DeepAgent.endOfTurn<br/>есть ли отчёт"]
    end
    db[("Postgres<br/>documents, document_versions")]
    entry --> step
    step e1@-->|"вызов"| tools
    tools e2@-->|"правка"| rule
    rule e3@-->|"версия или предложение"| repo
    repo e4@-->|"запись"| db
    deep e5@-->|"latestReport"| repo
    repo e6@-->|"чтение"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3b 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3b 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3b 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcs3b 7.2s linear 3.6s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcs3b 7.2s linear 4.8s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcs3b 7.2s linear 6s infinite
    class entry entry
    class tools,repo,db changed
    class rule new
    class step,deep unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r1
    class e6 r2
```

Инструменты блокнота берут область из `ToolCaller` (KD-6), находят документ, отдают чистому `editDocument` текст предложения, если оно есть, иначе сохранённый текст, и передают результат службе изменения. `DeepAgent.endOfTurn` не меняется: `latestReport` сравнивает `updated_at` отчёта со временем события продолжения, а предложение двигает `updated_at` так же, как запись напрямую (KD-4).

#### How the agent's write is decided

```mermaid
---
title: "Куда ложится запись агента"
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
    entry(["▶ notepad_append или notepad_replace"])
    found{"документ в области<br/>блокнота?"}
    edited{"есть версия<br/>сотрудника?"}
    base["правка поверх<br/>предложения или сохранённого"]
    direct["новая версия changed<br/>автор — агент"]
    prop["текст предложения<br/>автор и время, основа"]
    stale{"строка менялась<br/>после чтения?"}
    refuse(["отказ: повторите"])
    missing(["нет такого документа"])
    entry --> found
    found -->|"нет"| missing
    found -->|"да"| base
    base --> stale
    stale -->|"да"| refuse
    stale -->|"нет"| edited
    edited -->|"нет"| direct
    edited -->|"да"| prop
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class found,base,direct changed
    class edited,prop new
    class stale,refuse,missing unchanged
```

Правка поверх текста, который вышел бы длиннее `DOCUMENT_MAX_CHARS`, отказана правилом `editDocument`, как сегодня, и в предложение не попадает. `notepad_create` в эту схему не входит: новый документ всегда сохранён и получает версию 1 `created` с создателем в авторах (AC-02.6).

### Runtime Flows

#### Flow 1: Сотрудник сохраняет правку

**Starts when:** сотрудник нажимает «Сохранить» во вкладке документа, for AC-01.1, AC-01.3, AC-01.6, AC-04.3, AC-05.1

```mermaid
---
title: "Flow 1 · Сотрудник сохраняет правку"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcf1{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcf1 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_dcf1 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcf1 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_dcf1 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_dcf1 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_dcf1 7.2s linear 6s infinite}
---
sequenceDiagram
    participant Web as web
    box Overture OS
        participant Api as ConversationsService
        participant Rule as служба изменения
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Api: PUT документа: текст и ожидаемая версия N
    Api->>Rule: сохранить от версии N
    alt указатель всё ещё на N
        Note over Rule,DB: версия N+1 changed, автор — сотрудник<br/>указатель на N+1, updated_at, сигнал documents
        Rule-->>Api: записано
        Api-->>Web: документ, версия N+1
    else указатель ушёл
        Rule-->>Api: изменился
        Api-->>Web: 409 DOCUMENT_VERSION_CONFLICT
    end
```

Отказ ничего не оставляет: первая запись — условное обновление строки, пока указатель на N, — при ушедшем указателе не находит строки, и служба больше ничего не пишет. Пройдя, это обновление держит строку до коммита, поэтому номер N+1 никто другой занять не может; занятый номер при вставке значит сломанный инвариант, и служба бросает исключение. Тело длиннее `DOCUMENT_MAX_CHARS` отказывает схема тела ещё до сервиса (400 `VALIDATION_FAILED`). Возврат версии идёт тем же путём: текст берётся из возвращённой версии, новая версия — `reverted` с её номером. Предложение сохранение и возврат не трогают, поэтому после них у ждущего предложения основа старше текущей версии (`afterSave`).

#### Flow 2: Агент меняет документ

**Starts when:** модель вызывает `notepad_append` или `notepad_replace`, for AC-02.1, AC-02.2, AC-02.3, AC-06.2

```mermaid
---
title: "Flow 2 · Агент меняет документ"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcf2{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcf2 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_dcf2 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcf2 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_dcf2 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_dcf2 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_dcf2 7.2s linear 6s infinite}
---
sequenceDiagram
    participant Step as шаг инструментов
    box Overture OS
        participant Tool as инструмент блокнота
        participant Rule as служба изменения
        participant DB@{ "type": "database" } as Postgres
    end
    Step->>Tool: вызов в точке сохранения коммита шага
    Tool->>Rule: правка документа из области вызывающего
    alt версии сотрудника нет
        Note over Rule,DB: версия N+1 changed, автор — беседа агента<br/>указатель, updated_at
        Rule-->>Tool: записано
        Tool-->>Step: Document id и title, размер
    else версия сотрудника есть
        Note over Rule,DB: текст, автор и время предложения<br/>основа при первом предложении, updated_at
        Rule-->>Tool: предложено
        Tool-->>Step: Document id и title, изменение ждёт решения сотрудника
    end
```

Обе ветки проходят, только если `updated_at` строки равно прочитанному; иначе вызов получает нынешний отказ `invalid_arguments` «изменён в параллельном шаге». Отказанная запись агента не оставляет ничего: точка сохранения откатывается только при исключении инструмента, а не при ответе-отказе, поэтому служба изменения сверяет строку до первой записи, а расхождение, найденное после неё, бросает исключением. Агент чата идёт тем же путём, и для отчёта глубокого агента его область — всё дерево беседы. Сигнал вебу даёт коммит шага, как сегодня.

#### Flow 3: Сотрудник принимает предложение

**Starts when:** сотрудник нажимает «Принять» в сравнении, for AC-03.3, AC-03.5, AC-05.2

```mermaid
---
title: "Flow 3 · Сотрудник принимает предложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcf3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcf3 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_dcf3 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_dcf3 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcf3 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_dcf3 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_dcf3 9.6s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_dcf3 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_dcf3 9.6s linear 8.4s infinite}
---
sequenceDiagram
    participant Web as web
    box Overture OS
        participant Api as ConversationsService
        participant Rule as служба изменения
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Api: POST accept: ожидаемая версия N
    Api->>Rule: принять от версии N
    alt указатель ушёл с N
        Rule-->>Api: изменился
        Api-->>Web: 409 DOCUMENT_VERSION_CONFLICT
    else предложения нет
        Rule-->>Api: нет предложения
        Api-->>Web: 404 PROPOSAL_NOT_FOUND
    else указатель на N, предложение есть
        Note over Rule,DB: версия N+1 accepted: текст и автор предложения<br/>указатель, поля предложения пусты<br/>updated_at, сигнал documents
        Rule-->>Api: принято
        Api-->>Web: документ без предложения
    end
```

Принятие сначала проверяет номер версии и блокирует строку (KD-4), затем читает предложение под блокировкой. Поэтому при устаревшем номере ответ — 409, даже если предложения уже нет, а принятие после отклонения в другой вкладке получает 404. Принятие при `afterSave` проходит так же: выбор «Взять предложение» веб показывает до запроса (UXRD DE-06), а правка сотрудника остаётся в версиях. Отклонение — `POST reject` без номера версии: служба одной условной записью очищает поля предложения и двигает `updated_at`, сервис пишет сигнал, новой версии нет; запись, не нашедшая предложения, — тот же 404. Предложение не зависит от прогона и переживает его конец и прерывание (AC-03.5).

#### Flow 4: Продолженный прогон дорабатывает правленый отчёт

**Starts when:** сотрудник или агент чата продолжает прогон глубокого агента, чей отчёт сотрудник правил, for AC-02.5

```mermaid
---
title: "Flow 4 · Продолженный прогон дорабатывает отчёт"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcf4{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcf4 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_dcf4 6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcf4 6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_dcf4 6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_dcf4 6s linear 4.8s infinite}
---
sequenceDiagram
    participant Chat as беседа
    box Overture OS
        participant Deep as глубокий агент
        participant Rule as служба изменения
        participant DB@{ "type": "database" } as Postgres
    end
    Chat->>Deep: продолжить прогон
    Note over Deep,DB: событие continued записано в истории прогона
    Deep->>Rule: notepad_append отчёта
    Note over Rule,DB: предложение, updated_at отчёта позже события continued
    Rule-->>Deep: изменение ждёт решения сотрудника
    Deep->>DB: complete, latestReport ищет отчёт после continued
    Note over Deep,DB: отчёт найден, прогон закончен с ним
    Deep->>Chat: child_report со ссылкой на отчёт
```

Если прогон заканчивает ход, ничего не дописав, отчёт не найден и прогон получает нынешнее напоминание об отчёте. Сохранение сотрудника после продолжения тоже двигает `updated_at`, и такой отчёт тоже засчитывается: прогон заканчивается с отчётом, который сотрудник уже правил.

### Contract Definitions

Все маршруты стоят в `ThreadsController` под `/api/threads/:threadId/documents/:documentId`, берут владельца из сеанса, сначала проверяют беседу (`owned()`) и документ в её дереве; чужая беседа отвечает 404 `THREAD_NOT_FOUND`, документ вне дерева — 404 `DOCUMENT_NOT_FOUND`, как сегодня. Пишущие маршруты в беседе, куда сотрудник не пишет (обучение, повтор, тестовый прогон, который больше не принимает сообщения), отвечают 409 `DOCUMENT_READ_ONLY`. Тела проверяются схемами из `packages/contracts`.

- **`GET /api/threads/:threadId/documents`** — документы беседы, последним записанные (с предложением) — первыми. Возвращает `ThreadDocumentsView` со списком `DocumentSummary`.
- **`GET /api/threads/:threadId/documents/:documentId`** — один документ. Возвращает `Document`.
- **`PUT /api/threads/:threadId/documents/:documentId`** — сохраняет текст сотрудника новой версией `changed`. Тело — `text` (не длиннее `DOCUMENT_MAX_CHARS`) и `expectedVersion`. Возвращает `Document`. Ошибки: 400 `VALIDATION_FAILED` (длиннее предела), 409 `DOCUMENT_VERSION_CONFLICT`, 409 `DOCUMENT_READ_ONLY`.
- **`GET /api/threads/:threadId/documents/:documentId/versions`** — версии документа, новые первыми, без текстов. Возвращает `DocumentVersionsView`.
- **`GET /api/threads/:threadId/documents/:documentId/versions/:version`** — одна версия с текстом. Возвращает `DocumentVersion`; номера, которого нет, — 404 `DOCUMENT_NOT_FOUND`.
- **`POST /api/threads/:threadId/documents/:documentId/revert`** — делает текст версии `version` новой версией `reverted`. Тело — `version` и `expectedVersion`, как у возврата записи памяти. Возвращает `Document`. Ошибки: 400 `VALIDATION_FAILED` (текущая версия или номер, которого нет), 409 `DOCUMENT_VERSION_CONFLICT`, 409 `DOCUMENT_READ_ONLY`.
- **`POST /api/threads/:threadId/documents/:documentId/proposal/accept`** — делает текст предложения новой версией `accepted`. Тело — `expectedVersion`. Возвращает `Document`. Ошибки: 409 `DOCUMENT_READ_ONLY`, 409 `DOCUMENT_VERSION_CONFLICT`, 404 `PROPOSAL_NOT_FOUND`; номер версии проверяется раньше предложения, поэтому при обоих расхождениях ответ — 409.
- **`POST /api/threads/:threadId/documents/:documentId/proposal/reject`** — убирает предложение, сохранённый текст не меняется. Без тела. Возвращает `Document`. Ошибки: 404 `PROPOSAL_NOT_FOUND`, 409 `DOCUMENT_READ_ONLY`.
- **Живое событие `documents`** — новый вид `LiveChangeKindSchema`, без `agentId`: каждая пишущая операция сотрудника отправляет его в своей транзакции через `signalConversation`. Запись агента приходит нынешним событием `entries` писавшего агента из коммита шага.
- **Инструменты блокнота для модели** — `notepad_create`, `notepad_append`, `notepad_replace`, `notepad_read`, `notepad_list` у агента чата, глубокого агента и сабагента, `notepad_past` только у глубокого агента. Ответ каждой записи начинается строкой `Document <id>: <title>`; ответ записи в предложение добавляет, что изменение ждёт решения сотрудника, а сохранённый текст не изменился (AC-02.2). `notepad_read` и `notepad_list` показывают агенту документ с предложением и говорят, что оно есть. `notepad_read` читает прошлые документы только для глубокого агента. Аргументы не меняются.
- **Строка документа в ответе записи** — формат `Document <id>: <title>` объявлен в `packages/contracts` один раз; по ней веб строит карточку документа из записи `tool_result` вызова `notepad_create` (AC-06.1).

**DocumentSummary**

- `id`, `agentId` (беседа, к которой принадлежит документ: прогон глубокого агента или сама беседа для документа агента чата), `title`, `description`, `report` — как сегодня.
- `version` — номер текущей версии; его веб отправляет как `expectedVersion`.
- `writer` — имя агента, который записал текущую версию; `null` — её записал сотрудник.
- `updatedAt` — время текущей версии.
- `chars` — длина сохранённого текста.
- `writing` — прогон глубокого агента ещё работает; у документа корня беседы всегда `false`.
- `proposal` — `null`, или ждущее предложение: `writer` (имя агента, менявшего его последним), `at` (время последнего изменения), `afterSave` (сотрудник сохранял или возвращал версию после того, как предложение появилось).

**Document** — `DocumentSummary` и ещё:

- `text` — сохранённый текст.
- `proposalText` — текст предложения целиком; `null`, когда предложения нет.
- `readOnly` — сотрудник в эту беседу не пишет (обучение, повтор, тестовый прогон, который больше не принимает сообщения): пишущие маршруты откажут.

**DocumentVersionsView** — `versions`: строки `DocumentVersionSummary`, новые первыми.

**DocumentVersionSummary**

- `version` — номер, от 1 без пропусков.
- `kind` — `created`, `changed`, `accepted` или `reverted` (`DocumentVersionKindSchema`).
- `writer` — имя агента; `null` — сотрудник.
- `at` — время версии.
- `revertedFrom` — номер возвращённой версии у `reverted`, иначе `null`.

**DocumentVersion** — `DocumentVersionSummary` и `text`.

**Error handling**

- `DOCUMENT_VERSION_CONFLICT` — 409: текущая версия уже не та, что в `expectedVersion`. Веб перечитывает документ и показывает выбор (UXRD DE-04, DE-06).
- `PROPOSAL_NOT_FOUND` — 404: у документа нет предложения — его уже приняли или отклонили (UXRD MC-6).
- `DOCUMENT_READ_ONLY` — 409: сотрудник в эту беседу не пишет (`readOnly`). Интерфейс сюда не ведёт (UXRD DE-09); код — защита от запроса в обход.

Все три входят в `ThreadsErrorCodeSchema` и в `ANSWERS` `apps/api`.

### Data Model

```mermaid
---
title: "Документ, его версии и предложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
erDiagram
    conversations ||--o{ documents : "беседа документа"
    documents ||--|{ document_versions : "версии"
    documents |o--|| document_versions : "current_version"
    conversations |o--o{ document_versions : "автор-агент"
    conversations |o--o{ documents : "автор предложения"
```

- **`document_versions`** — неизменные версии: ключ «документ, номер», номера от 1 без пропусков, вид по `DocumentVersionKindSchema`, весь текст, время, автор — беседа агента или пусто для сотрудника, номер возвращённой версии только у `reverted`. Строки только вставляются и уходят вместе с документом каскадом; репозиторий не правит и не удаляет их.
- **`documents`** теряет свой текст и последнего писателя: оба теперь у текущей версии. Строка получает указатель `current_version` с внешним ключом на свою версию, как у `memories`, и четыре поля предложения: текст, автор (беседа агента), время, основа — все заданы или все пусты. `updated_at` — время последней записи строки любого вида; по нему сортирует список, его сверяет запись агента и `latestReport`.
- Все чтения `DocumentsRepository` — прогона, дерева, прошлых документов, отчёта — берут сохранённый текст из текущей версии. Поля предложения отдают только чтения области блокнота (документ и список запуска или дерева беседы) и маршрутов документа; прошлые документы (`past`, `findPast`), отчёт для тренера, снимок упоминания и выгрузка их не получают.

### State Transitions and Invariants

Состояния документа и переходы между ними нарисованы в PRD («Как документ принимает правки агента»); эта часть добавляет к ним возврат версии, который ведёт себя как сохранение.

**Invariants**

1. Сохранённый текст меняется только новой версией; версия не меняется и не исчезает.
2. Пока у документа нет версии сотрудника, у него нет и предложения.
3. У документа не больше одного предложения, и его основа не новее текущей версии.
4. Запись агента меняет либо указатель, либо предложение, никогда оба.
5. Каждая пишущая операция сотрудника и её сигнал `documents` коммитятся вместе.

## Security Considerations

- **Authentication & Authorization**: каждый новый маршрут проверяет владельца беседы через `owned()` и документ через `findInTree`, поэтому чужой документ и его версии отвечают как отсутствующие (AC-01.5, AC-04.4; [auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Инструменты берут область из `ToolCaller`; номер документа из аргументов ищется только в ней (AC-06.3).
- **Input Validation**: тела проверяют схемы `packages/contracts`; номер документа и версии из пути разбираются с проверкой «туда и обратно», как сегодня.
- **Sensitive Data Handling**: журнал пишет номер документа, беседу, автора, вид операции и длину текста; тексты документа, версии и предложения не попадают ни в журнал, ни в Sentry, ни в ответы ошибок (NFR-01).

## Risks and Mitigation

- **Сотрудник правит отчёт, который глубокий агент ещё пишет** — вероятно на длинных отчётах; весь остаток приходит одним предложением. Блок предложения и сравнение показывают его сразу (UXRD DE-05, DE-06), и принятие одним нажатием.
- **Модель класса Haiku не понимает ответ о предложении** — средняя вероятность. Повторная запись пополняет то же предложение (AC-02.3), а `notepad_read` показывает агенту текст с его предложением.
- **Длинный список версий у отчёта, написанного частями** — каждая часть до первой правки — версия с полным текстом. Для PoC объём допустим: десять частей отчёта на 30 000 знаков дают около 165 000 знаков в версиях.
- **Утверждённые чужие дизайны пишут документы по старой форме** — выгрузка и загрузка истории ([history-organisation/design-server.md](../history-organisation/design-server.md), KD-5, KD-6) вставляет строки документов с текстом; когда её будут строить, загрузка создаёт каждому документу версию 1 `created` с автором — беседой загруженного дерева, которой принадлежит документ, — и без предложения, поэтому загруженный документ сотрудник ещё не правил (KD-2).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Первая версия |
| 1.1 | 2026-12-02 | Отказанная запись агента ничего не оставляет: проверка до записи или исключение |
| 1.2 | 2026-12-03 | По построенному коду: операция сотрудника начинается условной записью строки по версии, которая проверяет и блокирует; принятие — 409 раньше 404; область блокнота агента чата — `NotepadScope` |
