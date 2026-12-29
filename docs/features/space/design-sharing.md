# Space — sharing

**Date:** 2026-12-26 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd-space.md](./uxrd-space.md), [uxrd-item.md](./uxrd-item.md) · **Depends on:** `server` из document-coediting ([design-server.md](../document-coediting/design-server.md))

## Snapshot

**Overview.** Документ, файл и картинка получают держателей в той же таблице, что агенты, скиллы и приложения, а держатель документа — ещё и уровень: смотреть, комментировать или редактировать. У документа и у файла появляется свой адрес без беседы, и по нему ходят и вкладка беседы, и страница элемента. На каждый запрос сервер заново решает, кто смотрит: владелец, держатель какого уровня или посторонний. Space — список поверх документов, файлов и приложений, новой таблицы элементов нет.

- **Не меняется**: правило версий и предложений (`NotepadDocuments`), инструменты агента, удаление беседы, маршруты и доступ приложений, список документов и список файлов беседы.
- **Главный риск**: маршрут, который забыл спросить уровень, откроет чужой текст. Документ и файл читаются только через одну проверку (KD-3), и её проходит матрица доступа в e2e.
- **Open questions**: один, работу не держит — отметка «Пишется» у документа, который пишет сам агент чата ([Part](#part), принятые пределы).

### Key Decisions

#### KD-1: Держатели документа и файла лежат в `agent_shares`, уровень — столбец держателя

Механизм доступа один (PRD, Constraints), поэтому таблица та же. Строка называет ровно один предмет — агента, документ или файл — и ровно одного держателя. Уровень `level` по умолчанию `view`; другой уровень бывает только у документа. Решение записано в [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md).

#### KD-2: `decideAudience` сравнивает держателей вместе с уровнем

Правило прежнее: сотрудник без прав администратора меняет только держателей-сотрудников. Роль и «все» он не может ни добавить, ни убрать, ни перевести на другой уровень. Маршрут библиотеки сохраняет своё тело и отдаёт в решение уровень `view` у каждого держателя.

#### KD-3: Доступ к элементу решает одна служба `ItemAccess`, и без неё документ или файл не прочитать

Она отвечает одним из трёх: владелец, держатель с уровнем, никто. Владелец документа — `owner_id` беседы, в которой он появился; владелец файла — `owner_id` файла. Отметка удаления беседы на это не влияет, поэтому элементы остаются (AC-06.1, AC-06.2), а её агентов удаление уже останавливает (AC-06.3). Из нескольких держателей действует высший уровень (AC-02.3). Право администратора доступа не даёт (AC-04.4).

#### KD-4: У документа и файла один адрес: `/api/documents/:id` и `/api/files/:id`

Чтение, правка, версии и предложение переезжают с адресов под беседой, байты файла — тоже. У беседы остаются только два списка. Вкладка и страница показывают один документ одним компонентом, с одним кэшем и черновиком, а два адреса означали бы две проверки доступа.

#### KD-5: Ответ о документе зависит от доступа, и лишних полей в нём нет

`Document` — объединение по полю `access`. Уровни `view` и `comment` не получают ни номера версии, ни предложения, ни признака, что они бывают (AC-02.1, AC-02.2). Беседу видит только владелец (AC-04.2). Время изменения — время текущей версии: `updated_at` строки двигает и предложение, и по нему о предложении можно было бы догадаться.

#### KD-6: Решение по предложению называет предложение, которое человек видел

Принятие и отклонение несут `expectedProposalAt` — время предложения с экрана. Если агент дополнил предложение, сервер отвечает 409 `PROPOSAL_CHANGED` и ничего не пишет (AC-05.6). Правило одно для владельца и коллеги.

«Принять выбранное» — это сохранение собранного текста и отказ от остального. Поэтому сохранение тоже принимает `expectedProposalAt`: с ним оно в одной транзакции пишет версию и убирает это предложение. Два запроса подряд оставили бы документ изменённым, когда второй отклонён.

#### KD-7: Space — запрос по трём таблицам, без таблицы элементов

В «Мои» входят документы и файлы, чья беседа принадлежит дереву чата и не лежит под задачей тренера, и личные приложения. В «Shared with me» — чужие элементы, у которых есть держатель для смотрящего. Делиться и удалять можно только то, что входит в «Мои», поэтому второй список отбора по беседам не повторяет.

#### KD-8: Удаление документа и файла стирает строку

Корзины нет (PRD, Won't Have). Версии, предложение, держатели и комментарии уходят каскадом. Сообщения беседы остаются: они хранят только номер элемента.

## Terms

- **Предмет** — строка, которой делятся: агент любого вида, документ или файл. Картинка — файл вида `image`.
- **Доступ** — ответ `ItemAccess`, значение типа `ItemAccessLevel` из `contracts`: `owner`, `edit`, `comment` или `view`.

## Part

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md)

**Constraints**

- **Одна схема без переноса строк.** Миграция схемы пересобирается, базы создаются заново.
- **Адреса меняются вместе с вебом.** Клиент `threads-api-client.ts` и его потребители переходят на новые адреса в этой же части, иначе вкладка документа перестанет работать.

**Принятые пределы**

- Документ, который пишет сам агент чата, приходит с `writing: false`, как и во вкладке (design-server KD-7). «Пишется» получатель видит у документов глубоких агентов и сабагентов.
- Элемент, который изменился, пока человек листает список, уходит в начало и виден при следующем открытии Space.
- У документа удалённой беседы нет живого обновления: владелец видит правку коллеги, когда открывает документ или сохраняет свою.
- Элементы удалённых бесед держатся на том, что беседа удаляется отметкой. Будущая чистка строк бесед унесла бы их каскадом и должна будет это учесть.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `agent_shares` | [library-record.md](../../code-system/patterns/library-record.md) | extended | документ, файл, уровень (KD-1) |
| `SharesRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | чтение и запись держателей переезжают из `AgentsRepository`: они нужны трём предметам. Условие «держит смотрящий» — одна экспортируемая функция, её зовут списки и `findVisible` |
| `SpaceRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | страница и число элементов сразу по трём таблицам; ни один из трёх репозиториев соседних таблиц не читает |
| `decideAudience` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | уровень держателя (KD-2) |
| `Audiences` | code-system, `apps/api` | new | читает и заменяет круг держателей по решению `decideAudience`; его зовут `LibraryService` и `SpaceService`, поэтому это не метод библиотеки |
| `DocumentsRepository.find` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | документ по номеру с владельцем и корнем беседы, без привязки к дереву беседы; кому его читать, решает `ItemAccess` |
| `ItemAccess` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | new | `ownedRoot` проверяет беседу, `findVisible` — запись библиотеки; у документа и файла своей проверки нет |
| `SpaceService` и маршруты `/api/space` | code-system, `apps/api` | new | `LibraryService` ведёт записи с версиями определения, документов и файлов не знает |
| `DocumentsService` | code-system, `apps/api` | new | операции одного документа из `ConversationDocumentsService`; там остаётся список беседы |
| `NotepadDocuments` | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | extended | сверка предложения (KD-6) |
| `FilesController` | [binary-route.md](../../code-system/patterns/binary-route.md) | extended | сведения о файле и его байты; байты уходят из `ThreadFilesController` |
| `IdentityDirectory` | code-system, `apps/api` | extended | `viewerOf` переезжает из `LibraryRecords`: смотрящий с ролями нужен и Space |

## Acceptance Criteria

### FR-01: Поделиться элементом

- **DC-1**: Given документ открыт роли на уровне `view`, when владелец без прав администратора присылает ту же роль с уровнем `edit`, then ответ — 403 `ADMIN_REQUIRED`, держатели прежние (AC-01.2)
- **DC-2**: Given держатель файла прислан с уровнем `comment` или `edit`, then ответ — 400 `VALIDATION_FAILED` (FR-02)

### FR-02: Уровни доступа к документу

- **DC-3**: Given уровень `view` или `comment`, when приходит запрос версий, предложения, сохранения или удаления, then ответ — 403 `ITEM_FORBIDDEN` с одним и тем же текстом, есть у документа предложение или нет (AC-02.1, AC-02.2)
- **DC-4**: Given уровень `view` или `comment`, when агент дополнил предложение, then ответ о документе не изменился ни в одном поле (AC-02.1)

### FR-05: Правка документа коллегой

- **DC-5**: Given выбраны не все места предложения, when предложение дополнили до сохранения, then ответ — 409 `PROPOSAL_CHANGED`, новой версии нет (AC-05.6)

### FR-07: Удалить элемент

- **DC-6**: Given владелец удалил документ или файл живой беседы, then её сигнал `documents` записан в той же транзакции, а в списке документов или файлов беседы его нет (AC-07.2)

### FR-08: Что входит в Space

- **DC-7**: Given документ беседы обучения или вложение владельца, when он делится им или удаляет его через Space, then ответ — 404 (AC-08.2)
- **DC-8**: Given чат запустил тестовый прогон, then элементов тренера и проверяемых агентов в Space нет, а элементы самого чата есть (AC-08.2)

## Design

### Architecture (C1–C4)

#### C3 · Components: api

```mermaid
---
title: "C3 · Components — api, доступ к элементу"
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
    web["web<br/>Space, страница, вкладка"]
    subgraph api["api"]
        space["SpaceService<br/>список, держатели, удаление"]
        docs["DocumentsService<br/>один документ"]
        files["FilesController<br/>сведения и байты"]
        access["ItemAccess<br/>владелец, уровень, никто"]
        rule["NotepadDocuments<br/>версия или предложение"]
        decide["decideAudience<br/>кто кого добавляет"]
    end
    db[("Postgres<br/>элементы и держатели")]
    web -->|"список, держатели"| space
    web -->|"читать, править"| docs
    web -->|"смотреть, скачать"| files
    space -->|"новый круг"| decide
    space -->|"элемент его?"| access
    docs -->|"какой доступ?"| access
    files -->|"какой доступ?"| access
    docs -->|"правка человека"| rule
    access -->|"владелец, держатели"| db
    rule -->|"версия"| db
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class space,docs,access new
    class files,rule,decide,db changed
    class web unchanged
```

`ItemAccess` и `SpaceService` стоят в новой области `apps/api/src/space/`. Области `chat` нужен только `ItemAccess`, а `space` маршрутов и служб `chat` не зовёт, поэтому кругового импорта нет. `DocumentsService` стоит рядом со списком документов беседы, в `chat/documents/`.

**Как решается доступ.** `ItemAccess` читает элемент, его владельца и строки держателей, которые относятся к смотрящему: он сам, его нынешние роли, «все». Владелец получает `owner`. Для остальных чистая функция выбирает высший уровень, а без строк ответ — «никто», и маршрут отвечает как о несуществующем элементе. Роли читаются в момент запроса, поэтому снятие с роли действует сразу (AC-03.3).

### Runtime Flows

#### Flow 1: Коллега принимает предложение

**Starts when:** получатель нажимает «Принять» на странице документа, for AC-02.1, AC-03.1, AC-03.2, AC-05.4, AC-05.6

```mermaid
---
title: "Flow 1 · Коллега принимает предложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
sequenceDiagram
    participant Web as web
    box Overture OS
        participant Docs as DocumentsService
        participant Access as ItemAccess
        participant Rule as NotepadDocuments
        participant DB@{ "type": "database" } as Postgres
    end
    Web->>Docs: POST accept, версия N, время предложения T
    Docs->>Access: доступ сотрудника к документу
    alt держателя нет
        Access-->>Docs: никто
        Docs-->>Web: 404 DOCUMENT_NOT_FOUND
    else уровень ниже edit
        Access-->>Docs: view или comment
        Docs-->>Web: 403 ITEM_FORBIDDEN
    else edit или владелец
        Access-->>Docs: доступ и документ
        Docs->>Rule: принять от версии N предложение T
        alt версия или предложение другие
            Rule-->>Docs: изменилось
            Docs-->>Web: 409, документ прежний
        else то же, что видел человек
            Note over Rule,DB: версия N+1 с именем коллеги<br/>предложение пусто<br/>сигнал владельцу
            Rule-->>Docs: принято
            Docs-->>Web: документ для этого доступа
        end
    end
```

Сохранение, возврат и отклонение проходят тот же путь. Порядок отказов один: 404 элемента → 403 → 409 `DOCUMENT_READ_ONLY` → 409 версии → 404 `PROPOSAL_NOT_FOUND` → 409 `PROPOSAL_CHANGED` → 400 исходной версии. Время предложения сверяется, когда строка уже заблокирована условной записью; отклонение сверяет его в самом условии записи.

Живой сигнал `documents` получает владелец, если беседа жива. Агенты беседы читают сохранённый текст коллеги тем же путём, что текст владельца, и дальше пишут предложениями: у версии коллеги нет агента в авторах (AC-05.1, AC-05.2).

### Contract Definitions

Все маршруты берут сотрудника из сеанса. Элемент, которого нет, который закрыт или чей номер не разобрать, отвечает одинаково: 404 `DOCUMENT_NOT_FOUND` или 404 `FILE_NOT_FOUND`. Элемент виден, но действие не по уровню, — 403 `ITEM_FORBIDDEN`.

**Один документ** — `/api/documents/:documentId`

| Маршрут | Доступ | Тело | Возвращает | Отказы сверх 404 и 403 |
|---|---|---|---|---|
| `GET` | `view` | — | `Document` | — |
| `PUT` | `edit` | `text`, `expectedVersion`, `expectedProposalAt?` | `Document` | 400 `VALIDATION_FAILED`, 409 `DOCUMENT_READ_ONLY`, 409 `DOCUMENT_VERSION_CONFLICT`; с `expectedProposalAt` ещё 404 `PROPOSAL_NOT_FOUND`, 409 `PROPOSAL_CHANGED` |
| `GET /versions` | `edit` | — | `DocumentVersionsView` | — |
| `GET /versions/:version` | `edit` | — | `DocumentVersion` | номера нет — 404 `DOCUMENT_NOT_FOUND` |
| `POST /revert` | `edit` | `version`, `expectedVersion` | `Document` | 409 `DOCUMENT_READ_ONLY`, 409 `DOCUMENT_VERSION_CONFLICT`, 400 `VALIDATION_FAILED` |
| `POST /proposal/accept` | `edit` | `expectedVersion`, `expectedProposalAt` | `Document` | 409 `DOCUMENT_READ_ONLY`, 409 `DOCUMENT_VERSION_CONFLICT`, 404 `PROPOSAL_NOT_FOUND`, 409 `PROPOSAL_CHANGED` |
| `POST /proposal/reject` | `edit` | `expectedProposalAt` | `Document` | 409 `DOCUMENT_READ_ONLY`, 404 `PROPOSAL_NOT_FOUND`, 409 `PROPOSAL_CHANGED` |

`expectedProposalAt` — значение `proposal.at` из ответа, который человек видел. Скачивание Markdown маршрута не требует: веб сохраняет в файл поле `text` (AC-11.3).

**`Document`** — объединение по `access`:

| Поля | `view`, `comment` | `edit` | `owner` |
|---|---|---|---|
| `id`, `title`, `description`, `report`, `text`, `chars`, `updatedAt`, `writing`, `owner` (`id`, `name`) | да | да | да |
| `version`, `writer`, `person`, `proposal`, `proposalText` | — | да | да |
| `agentId`, `threadId`, `readOnly` | — | — | да |

- `updatedAt` — время текущей версии. `writing` — прогон, который пишет документ, ещё работает. Для `view` и `comment` нужно ещё, чтобы не ждало предложение и текущую версию не сохранил и не вернул человек.
- `threadId` — корень беседы для перехода «В беседу»; `null` — беседа удалена или её проект закрыт для владельца.
- `owner.name` — имя, а без него почта, как `person` в design-server.

**Файл и картинка** — `/api/files/:fileId`

- **`GET /api/files/:fileId`** — сведения для страницы, доступ `view`. Возвращает `FileItem`: `id`, `name`, `mediaType`, `kind`, `size`, `createdAt`, `owner`, `access` (`owner` или `view`), у владельца ещё `threadId` или `null`.
- **`GET /api/files/:fileId/content`** — байты вложением, с `nosniff` и типом по правилу [binary-route.md](../../code-system/patterns/binary-route.md). Доступ `view`. Владелец получает и свои вложения: их показывает лента.

**Space** — `/api/space`

- **`GET /api/space`** — порция одной группы. Запрос: `group` (`mine`, `shared`), `filter` (`all`, `documents`, `files`, `apps`), `cursor?`. Возвращает `items` (до 24), `total` — число элементов группы при этом отборе, `nextCursor` или `null`. Испорченный курсор — 400 `INVALID_CURSOR`.
- **`GET /api/space/:kind/:id/audience`** — держатели, только владелец; `kind` — `document` или `file`. Возвращает `ItemAudience`.
- **`PUT /api/space/:kind/:id/audience`** — заменяет круг целиком, только владелец. Тело: `everyone` (уровень или `null`), `roles` и `users` — списки `id` и `level`, номер в списке один раз. Возвращает `ItemAudience`. 403 `ADMIN_REQUIRED`; 422 `RECORD_REJECTED` с причиной `holder_not_found`; 400 `VALIDATION_FAILED`.
- **`DELETE /api/space/:kind/:id`** — удаляет документ или файл, только владелец. 204.

`ItemAudience` повторяет тело и добавляет имена, как аудитория записи библиотеки; держатель без имени показан по почте. Уровень нового держателя `view` ставит окно «Поделиться», сервер ждёт его явно. Держателями и удалением приложения по-прежнему ведают `/api/library/:id/audience` и `DELETE /api/library/:id`, его страницей — `/api/apps/:id`.

**`SpaceItem`** — объединение по `kind`; у всех `id`, `title`, `updatedAt`, `owner`:

- `document` — `description`, `report`, `access` (все четыре значения), `threadId`.
- `file` — `fileKind`, `mediaType`, `size`, `access` (`owner`, `view`), `threadId`. Картинка — `fileKind: image`; карточка берёт её по адресу байтов.
- `app` — `description`, `access` (`owner`, `view`).

`threadId` есть только в своих элементах, `null` — беседа удалена или её проект закрыт для владельца. `updatedAt` документа — время текущей версии, поэтому предложение не двигает его и в списке; у файла это время создания.

**Что берёт часть `screen`**

| Экран | Запросы |
|---|---|
| Space, две группы | `GET /api/space` по разу на группу, «Показать ещё» — с её `nextCursor` |
| Меню карточки «Скачать» | документ — `GET /api/documents/:id`, поле `text`; файл — `GET /api/files/:id/content` |
| Страница документа | `GET /api/documents/:id` и маршруты его уровня; что показать, решает `access` |
| Страница файла и картинки | `GET /api/files/:id`, байты — `/content` |
| «Поделиться», «Удалить» | `/api/space/:kind/:id/audience`, `DELETE /api/space/:kind/:id`; список сотрудников и ролей — нынешние запросы окна |
| «Удалён» в ленте | номера документа или файла нет в списке беседы: `GET /api/threads/:threadId/documents`, `GET /api/threads/:threadId/files` |

**Новые коды ошибок**

- `ITEM_FORBIDDEN` — 403: элемент виден, действие не по уровню. При отказе в сохранении веб оставляет текст на экране и предлагает скопировать (AC-03.1).
- `PROPOSAL_CHANGED` — 409: предложение не то, что видел человек; веб перечитывает документ и показывает новое сравнение (AC-05.6).

### Data Model

**`agent_shares`**

| Столбец | Что меняется |
|---|---|
| `agent_id` | может быть пустым |
| `document_id` | новый, ссылка на `documents`, каскад |
| `file_id` | новый, ссылка на `files`, каскад |
| `level` | новый, `view`, `comment` или `edit`, по умолчанию `view` |

Проверки строки: предмет ровно один; держатель ровно один; уровень выше `view` — только у документа. Держатель у предмета один раз: ключ единственности — предмет и держатель, уровень в него не входит. На `document_id` и `file_id` нужны индексы — по ним читается доступ.

Другие таблицы не меняются. Владелец документа берётся через `documents.conversation_id`, жива ли беседа — из `deleted_at` задачи беседы, в которой документ появился: удаление отмечает все задачи дерева.

**Состав «Мои»**

- Документ и файл — корень дерева имеет тип `chat`, и ни сама задача, ни её предки не имеют типа `trainer`. Отметка удаления не проверяется. У файла есть `added_by`: без него это вложение сотрудника.
- Приложение — личная запись вида `app`: владелец — смотрящий, не из плагина, не удалена, активная версия есть.

В «Shared with me» приложение отбирается так же, но владелец — другой сотрудник; встроенная запись владельца не имеет и туда не попадает (AC-08.3).

Порядок — время изменения с точностью до миллисекунды, затем вид и номер; курсор несёт эти три значения ([opaque-cursor](../../../apps/api/src/common/opaque-cursor.ts)). Задачи под тренерами запрос находит один раз на страницу, а не для каждого элемента.

### State Transitions and Invariants

1. Ответ получателю не содержит номера, названия и сообщений беседы ни в одном поле.
2. Держатели, уровень и удаление элемента меняет только его владелец.
3. Смена держателей или удаление и запись аудита о них коммитятся вместе.
4. Отказ любого пишущего маршрута не меняет ни документ, ни предложение.

## Security Considerations

- **Authentication & Authorization**: документ и файл маршруты получают только из `ItemAccess`. Номера документов идут подряд, поэтому подбор возможен, и закрытый документ отвечает тем же 404, что отсутствующий (AC-04.1). Получатель беседу не открывает: её маршруты по-прежнему проверяют владельца (AC-04.3).
- **Input Validation**: тела проверяют схемы контракта; держатели проверяются по базе. Владелец, автор версии и время берутся на сервере.
- **Sensitive Data Handling**: журнал пишет открытие Space и элемента, смену держателей и удаление: вид и номер элемента, сотрудника, его доступ, длину текста (NFR-02). Аудит получает `space_audience` и `space_delete` с видом, названием, владельцем, номерами держателей и уровнями. Текста и содержимого файла нет ни там, ни там.

## Risks and Mitigation

- **Маршрут без проверки уровня** — малая вероятность, тяжёлые последствия. Закрывают KD-3 и матрица доступа по каждому маршруту.
- **Список медленнее 300 мс на 1 000 элементов** — маловероятно: запрос читает строки одного владельца без текстов. Измеряет скрипт рядом со скриптом списка бесед (NFR-03).
- **Поле беседы попадёт в ответ получателю** — схема контракта у каждого доступа своя, а матрица сверяет ответы с номером и названием беседы.

## Testing

**Меняются вместе с кодом**

- `apps/api/src/library/records/audience-rules.spec.ts` — держатели с уровнем.
- `apps/api/src/apps/apps.service.spec.ts` — `viewerOf` приходит из `IdentityDirectory`.
- `packages/agents/src/tools/notepad/notepad-documents.spec.ts` — время предложения в принятии и отклонении.
- `apps/api/test/document-coediting-server.int.e2e-spec.ts` — адреса, тела решений, форма `Document`.
- `apps/api/test/self-learning-notepad.int.e2e-spec.ts` — адрес документа и ответ постороннему.
- `apps/api/test/history-organisation-server.int.e2e-spec.ts` — адрес байтов файла.
- `apps/web/src/features/chat/threads-api-client.test.ts`, `apps/web/src/test/int/document-coediting-web.int.test.tsx`, `apps/web/src/test/int/feed-widgets-web.int.test.tsx` — адреса, форма `Document`, «Принять выбранное» одним запросом.

**Новые, пишутся в конце**

- E2E, матрица доступа: каждый маршрут документа, файла, держателей и удаления против постороннего, трёх уровней, владельца и администратора без доступа; затем сниженный уровень, отзыв, снятие с роли, закрытая беседа. Ловит чтение или правку сверх уровня и поле беседы в ответе (NFR-01).
- E2E, состав Space: беседа чата с тестовым прогоном, обучение, вложение, удалённая беседа, страницы без пропусков и повторов.
- Строки в `audience-rules.spec.ts`: не администратор меняет уровень роли и уровень сотрудника.
- Строка в `notepad-documents.spec.ts`: решение и сохранение с прежним временем предложения ничего не пишут.
- Скрипт `apps/api/test/verify/space-listing.verify.ts` — p95 первой порции (NFR-03).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-26 | Первая версия |
| 1.1 | 2026-12-26 | Сверено с кодом: тип доступа `ItemAccessLevel`, служба `Audiences`, чтение документа `DocumentsRepository.find` |
| 1.2 | 2026-12-26 | По коду: удаление файла живой беседы тоже даёт сигнал `documents`; `writing` у читателя и комментатора; держатель без имени показан по почте |
| 1.3 | 2026-12-29 | По коду: `threadId` равен `null` и у беседы закрытого проекта (Contract Definitions) |
