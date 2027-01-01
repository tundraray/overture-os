# Поле сообщения: контекст, повтор и отложенная отправка — дизайн части `server`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Часть даёт полю сообщения четыре правила платформы. Упоминание приходит в отправке ссылкой на беседу, документ блокнота или задачу сотрудника; отправка проверяет владельца, снимает текст и кладёт снимок в само сообщение, а большой снимок — файлом беседы, который агент читает по частям. История отправленного — полнотекстовый поиск только по своим сообщениям сотрудника тем же индексом, что поиск по беседам, с одной строкой на одинаковый текст; звёздочка — строка отдельной таблицы, потому что история только дописывается. Отложенное сообщение — строка своей таблицы со сроком: фоновый проход того же планировщика, что запускает расписания, в срок отправляет её обычной отправкой сотрудника, а отказ оставляет на строке с причиной.

- **Не меняется**: ход агента по сообщению — права, квота, модель беседы и карточки подтверждения; история беседы только дописывается; расписания, их страница и очередь сообщений runtime.
- **Главный риск**: агент может не прочитать файл большого снимка и ответить мимо упомянутого ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Упоминание — ссылка в отправке; снимок берёт отправка и хранит в записи сообщения, большой снимок — файл беседы

Снимок должен остаться таким, каким был в момент отправки, в этом ходе, в следующих и в ветке (AC-01.5, AC-01.9). Запись истории только дописывается, а ответвление копирует её как есть, поэтому снимок лежит в новом поле `mentions` записи `task` или `user_message`: ссылка, название и текст снимка. В текст сообщения снимок не входит: текст ищет поиск, его показывает лента, а «Мои промпты» и стрелка вверх вставляют его в поле.

Снимок длиннее `MENTION_INLINE_MAX_CHARS` отправка пишет файлом беседы через `ConversationFiles.upload` — без автора-агента, значит как файл сотрудника — и добавляет его в `files` сообщения, а упоминание называет id этого файла (AC-01.6). Имя файла — название упомянутого с `.txt` (UXRD MC-5). Если название пусто — у беседы его нет, пока она не названа, — вместо него стоит английское слово вида, например `conversation.txt`. Длинное название обрезается так, чтобы имя вместе с `.txt` уложилось в 255 символов. Так файл получает всё, что у вложений уже есть: строку модели с именем и размером, чтение `read_file`, место в списке файлов беседы и в списке файлов после сжатия истории. Плитку такого файла на сообщении веб не показывает, потому что его id назван в упоминании (UXRD MN-03). Отдельное поле файлов упоминаний потребовало бы научить им чтение файлов дерева, файлы агента и сжатие.

#### KD-2: Снимки строит новая служба `MentionsService` в `ChatModule`; текст задачи переезжает из трекера в чат

Снимок беседы, документа и задачи читает три чужие области, и каждую — с проверкой владельца: беседу — `ConversationOperations.root` и `ViewOperations.window`, документ — из дерева названной беседы (`ConversationOperations.root`, затем `DocumentsRepository.findInNotepad`), задачу — `TrackerTasksRepository.findOwned`. Служба в `ChatModule` может это всё, но не может внедрить `TrackerService`: `TrackerModule` уже импортирует `ChatModule`, и обратный импорт замкнул бы цикл. Поэтому текст задачи — название, описание, статус и последние комментарии — собирает чистая функция, которая переезжает из `start-message.ts` трекера в чат, вместе с отбором последних комментариев. Трекер собирает стартовое сообщение беседы задачи поверх неё, добавляя строку работы и правила отчёта; строка статуса появляется и в стартовом сообщении — со статусом `in_progress`, который поручение ставит задаче в той же транзакции (AC-01.4). Направление «трекер → чат» не меняется.

`ConversationsService` уже держит двадцать зависимостей, поэтому снимки и список вариантов после `@` (FR-02) живут в отдельной службе, которую он зовёт.

#### KD-3: Одна отправка без ключа для всех: `sendWithoutKey` принимает сообщение целиком, а отправка сотрудника — захват ключа и тот же вызов

Отложенное сообщение должно уйти так, будто сотрудник отправил его в эту минуту: с файлами, чипом, «сначала согласовать» и снимками упоминаний (AC-03.4). Ключ отправки — id, который веб присылает с сообщением, чтобы повтор того же запроса не создал второе сообщение (`send_keys`); у отправки платформы повтор исключает её собственная строка — срабатывание расписания, связь задачи, строка отложенного сообщения, — поэтому ключ ей не нужен. `send` умеет всё нужное, но требует ключ, а `sendWithoutKey` берёт только текст и чип. `sendWithoutKey` получает сообщение целиком — текст, чип, id файлов, отметку плана, упоминания, — а метку расписания, название и отметку трекера новой беседы отдельными параметрами. Он сам проверяет файлы и чип — той же проверкой, что создание отложенного сообщения, — и строит снимки. `send` захватывает ключ и зовёт его в той же транзакции, а после коммита, как и раньше, запускает название.

Нынешние вызывающие — срабатывание расписания, поручение и комментарий трекера — передают тот же текст и чип в объекте сообщения и те же метку, название и отметку трекера в параметрах; их поведение не меняется. Структура «модуль кладёт сообщение в беседу сотрудника не его рукой» каталогизирована паттерном [platform-send.md](../../code-system/patterns/platform-send.md).

#### KD-4: Звёздочка — строка таблицы `message_stars` на сообщение; избранным становится текст

История только дописывается и копируется ответвлением, поэтому звёздочку нельзя хранить в содержимом записи: её пришлось бы править на месте, и ветка унесла бы её копию. Строка `message_stars` ссылается на сообщение — беседу и `seq` — внешним ключом; владелец берётся из беседы. PRD считает избранным текст (AC-04.4), поэтому чтения спрашивают «есть ли звёздочка хотя бы на одном моём сообщении с этим текстом в живой беседе», а снятие удаляет звёздочки всех сообщений сотрудника с этим текстом — и в «Моих промптах», и в ленте. Таблица по тексту без сообщения не годится: удаление беседы должно уносить её звёздочки из истории (AC-04.7). Структура — новый паттерн [history-side-mark.md](../../code-system/patterns/history-side-mark.md).

#### KD-5: История отправленного — новый запрос рядом с поиском по беседам, на том же построителе слов и индексе

Поиск по беседам уже ищет слова в любой форме частичным GIN-индексом по тексту записей и строит tsquery из слов с префиксами, а при пустой первой странице повторяет запрос нестрого (schedules-search-memory FR-15). Запрос истории живёт в `ConversationSearchRepository` и берёт оттуда построитель слов и выражение индекса, а отбирает только записи `task` и `user_message` корня живой беседы сотрудника без метки расписания и с непустым текстом, без стартового сообщения беседы задачи. Одинаковые тексты он сводит в одну строку с беседой и временем последней отправки, ставит избранные первыми и отдаёт страницы с курсором, как поиск. Найденные слова он размечает тем же `ts_headline` с теми же метками, что сниппет поиска, но над всем текстом строки, и служба переводит метки в диапазоны тем же разбором, что поиск. Нынешний запрос поиска не годится без правки: он отдаёт ответы агентов, сабагентов и названия бесед. Способ каталогизирован паттерном [full-text-read.md](../../code-system/patterns/full-text-read.md).

#### KD-6: Отложенное сообщение — строка таблицы `delayed_messages` и свой проход в планировщике `BackgroundPasses`

Строка хранит беседу, срок и сообщение так, как его собрал сотрудник. Проход `ChatModule` с периодом расписаний находит созревшие строки и каждую захватывает в своей транзакции: перечитывает строку после первой записи, в точке сохранения отправляет сообщение через `sendWithoutKey` от имени сотрудника и тем же коммитом удаляет строку или пишет на ней причину отказа. Поэтому сообщение уходит не больше одного раза и после рестарта уходит тем же путём (AC-03.7); «Отправить сейчас» — тот же захват из запроса. Способ — новый паттерн [due-row-pass.md](../../code-system/patterns/due-row-pass.md), выведенный из срабатывания расписаний.

Расписание «один раз» не подходит: оно ставит на сообщение метку расписания с доступом «только чтение», стоит на странице «Расписания» и не несёт файлов и упоминаний — PRD это запрещает (AC-03.3, Won't Have). Строка в `runtime_inbox` со сроком потребовала бы правки runtime: очередь будит получателя при вставке, а следующий шаг забирает все недоставленные строки.

#### KD-7: Причины отказа — только те, что даёт отправка: агент недоступен, беседа не принимает сообщения, прочее

Отправка в идущую беседу отказывает за чип, который сотрудник больше не может выбрать, и за беседу, которой нет или которая не принимает сообщения. Модель, её подключение и квоту отправка не проверяет: их проверяет ход, и ход по отложенному сообщению показывает такой отказ в ленте, как ход по сообщению, отправленному руками (AC-03.5). Причину даёт общее с запусками задач правило `refusalOf` из общего набора `SendRefusal` (KD-7). В живой беседе у отложенного сообщения встречаются три его значения: `agent_unavailable`, `conversation_closed` и `not_accepted` — любая другая ошибка, которая пишется в лог целиком. Четвёртое, `model_unavailable`, получает только сообщение удалённой беседы, если модель отклонена: такую отправку чат начинает как новую беседу. Удалённой беседы сотрудник не видит, поэтому интерфейсу это значение не встречается. Сообщение отключённого сотрудника захват не отправляет и ставит `not_accepted`, как срабатывание расписания пропускает такого сотрудника.

## Terms

- **Упоминание** — ссылка сообщения на беседу, документ блокнота или задачу сотрудника (PRD, Terms); в записи сообщения — ссылка вместе со снимком.
- **Снимок** — текст упомянутого на момент отправки: в записи сообщения, если он не длиннее предела, иначе файлом беседы.
- **Отправка без ключа** — `ConversationsService.sendWithoutKey`: единый путь сообщения сотрудника в беседу, которым идут и отправка руками после захвата ключа, и отправки платформы.
- **Проход** — периодическая функция, которую модуль регистрирует в `BackgroundPasses` runtime; runtime запускает её в своём цикле каждые несколько секунд.
- **Захват строки** — транзакция прохода над одной строкой: первая запись по строке, проверка, что строка ещё ждёт, действие и смена строки одним коммитом.

## Part

- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md).

**Out of scope**

- Цитата, боковой чат по фрагменту, стрелка вверх и черновик (FR-05, FR-06, FR-09, FR-10) — часть `web`; сервер для них не меняется. Пилюли, окно «Мои промпты» и выбор времени (FR-07, FR-08, FR-11) — тоже `web` поверх контрактов этой части.
- Поведение расписаний, их страница и инструменты чата не меняются; проход расписаний только берёт период и партию из констант чата (C3, отложенное сообщение).
- `runtime_inbox` и правило пробуждения получателя не меняются; меняется только содержимое сообщения `user_message`.
- Маршрут поиска `GET /api/search` и его ответ не меняются.
- Сообщение агенту из вкладки сабагента (`POST /api/agents/:agentId/messages`) упоминаний не несёт.

**Constraints**

- PoC без обратной совместимости: базовая миграция схемы генерируется заново, базы разработки и тестов пересоздаются, старые строки не сохраняются.
- Новых переменных окружения и настроек нет: пределы — константы `contracts`, предел файла — нынешняя настройка `file_settings.maxFileMb`.
- Историю отправленного, звёздочки и отложенные сообщения читает и меняет только хозяин беседы, администратор их не видит (NFR-02): каждый маршрут берёт владельца из сеанса.
- Отложенных сообщений нет на странице «Расписания» и в инструментах расписаний: у них своя таблица.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `ConversationsService.sendWithoutKey`, `send` | [platform-send.md](../../code-system/patterns/platform-send.md) — новый | extended | сообщение целиком; `send` — захват ключа и тот же вызов (KD-3) |
| Срабатывание расписания, поручение и комментарий трекера | [platform-send.md](../../code-system/patterns/platform-send.md) — новый | reused | передают текст и чип объектом сообщения |
| `MentionsService` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | искали: `ConversationsService.document` (только документ одной беседы), `TrackerService` (цикл модулей), поиск по беседам (слова, а не подстрока в названии) |
| Поле `mentions` записи сообщения | [message-mark.md](../../code-system/patterns/message-mark.md), Not For | extended | едет путём метки: отправка, очередь, запись, ответвление; правил хода не меняет |
| `PromptsService` | [full-text-read.md](../../code-system/patterns/full-text-read.md) — новый, [history-side-mark.md](../../code-system/patterns/history-side-mark.md) — новый | new | искали: `ConversationSearchService` — его ответ — места поиска, а не тексты сотрудника |
| `ConversationSearchRepository` | [full-text-read.md](../../code-system/patterns/full-text-read.md) — новый | extended | запрос истории отправленного (KD-5) |
| Таблица `message_stars` и её репозиторий | [history-side-mark.md](../../code-system/patterns/history-side-mark.md) — новый | new | искали: содержимое записи (только дописывается), колонки `conversations` (одна отметка на беседу), `send_keys` (не про сообщение) |
| `DelayedMessagesService` и его проход | [due-row-pass.md](../../code-system/patterns/due-row-pass.md) — новый, [platform-send.md](../../code-system/patterns/platform-send.md) — новый | new | искали: расписание «один раз» и `runtime_inbox` (KD-6) |
| Таблица `delayed_messages` и её репозиторий | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | единственное хранилище отложенного сообщения до срока |

## Acceptance Criteria

DC-n — критерии этого дизайна там, где он уточняет PRD.

### FR-01: Агент получает снимок упомянутого

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7, AC-01.8, AC-01.9.
- Снимок не длиннее `MENTION_INLINE_MAX_CHARS` лежит в записи сообщения; более длинный — файл беседы с именем по UXRD MC-5, которое называет упоминание; файл в `files` сообщения (DC-1).
- Снимок длиннее предела файла `file_settings.maxFileMb` обрезается до предела, и последняя строка файла говорит, что текст обрезан (DC-2).
- Модель видит каждое упоминание после текста сообщения: вид и название упомянутого и снимок, или имя файла снимка, или строку о том, что упомянутое недоступно (DC-3).
- Правка сообщения через «Изменить» несёт упоминания из запроса правки; файлы прежних снимков правленого сообщения в новое сообщение не переходят, а новые снимки пишутся новыми файлами (DC-4).
- Чтение беседы для ленты называет упоминания своего окна, которые сотрудник сейчас открыть не может (DC-5).

### FR-02: Что можно упомянуть

- From the PRD: AC-02.1, AC-02.2, AC-02.3.
- Варианты отбираются по подстроке названия без учёта регистра, в каждой группе не больше числа, которое показывает список (UXRD MN-01); без текста — последние изменённые. Задачи — любого статуса, документы — из живых бесед сотрудника (DC-6).

### FR-03: Отложенное сообщение

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5, AC-03.6, AC-03.7, AC-03.8, AC-03.9, AC-03.10, AC-03.11.
- Созревшее сообщение уходит не позже одного периода прохода после срока, пока сервер работает (DC-7).
- Причина отказа — одна из трёх (KD-7); отказ за модель или квоту сотрудник видит в ходе, как у сообщения, отправленного руками (DC-8).
- Срок не позже текущего момента — 400 `SEND_AT_PASSED`, и ничего не записано (DC-9).
- Создание, удаление, отказ и отправка отложенного сообщения шлют по беседе событие `change` вида `state` живого потока `GET /api/events`, поэтому другой открытый экран перечитывает её вместе со списком отложенных. Сигналы runtime такого события для строк отложенных сообщений не дают, поэтому сервер шлёт его сам тем же коммитом, что меняет строку (DC-10).

### FR-04: История отправленного и избранные промпты

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7.
- История отдаётся страницами по курсору; строка — текст с найденными словами поиска, беседа и время его последней отправки, отметка избранного (DC-11).
- Снятая звёздочка снимается со всех сообщений сотрудника с этим текстом, где бы её ни сняли — в «Моих промптах» или в ленте (DC-12).
- Сообщение, которое платформа переслала из комментария сотрудника в трекере, — сообщение сотрудника и стоит в истории (DC-13).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — поле сообщения"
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
    @keyframes lit_ccs2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccs2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет сообщение"])
    subgraph os["Overture OS"]
        web["1 · web<br/>поле сообщения и лента"]
        api["2 · api<br/>снимки, история, отложенные"]
        pg[("Postgres<br/>история, звёздочки, отложенные")]
    end
    entry --> web
    web e1@-->|"сообщение, упоминания"| api
    api e2@-->|"запись, строки"| pg
    pg e3@-->|"свои сообщения"| api
    api e4@-->|"история, отложенные"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccs2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccs2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccs2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccs2 4.8s linear 3.6s infinite
    class entry entry
    class web,api,pg changed
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Контейнеры те же. Проход отложенных сообщений работает в процессе `api` рядом с проходом расписаний: runtime запускает проходы в своём цикле. В Postgres появляются таблицы `message_stars` и `delayed_messages`, а записи сообщений получают поле `mentions`.

#### C3 · Components: api

**api — отправка с упоминаниями**

```mermaid
---
title: "C3 · Components — api, отправка с упоминаниями"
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
    @keyframes lit_ccc3m{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST сообщения с упоминаниями"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController"]
        conv["2 · ConversationsService<br/>отправка без ключа"]
        men["3 · MentionsService<br/>снимки с проверкой владельца"]
        files["4 · ConversationFiles<br/>файл большого снимка"]
        ops["5 · ControlOperations<br/>StartOperations"]
        views["ViewOperations<br/>беседа и её история"]
        docs["DocumentsRepository<br/>документ блокнота"]
        tasks["TrackerTasksRepository<br/>задача и комментарии"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"запрос"| conv
    conv e2@-->|"ссылки"| men
    men e3@-->|"текст снимка"| files
    files e4@-->|"строка files"| pg
    conv e5@-->|"сообщение и снимки"| ops
    ops e6@-->|"task или очередь"| pg
    men --> views
    men --> docs
    men --> tasks
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3m 7.2s linear 6s infinite
    class entry entry
    class ctl,conv,ops,views,docs,tasks changed
    class men new
    class files unchanged
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
```

`MentionsService` для каждой ссылки проверяет владельца и собирает текст: беседу — по сообщениям сотрудника и ответам главного агента её корня, документ — по его тексту, задачу — чистой функцией текста задачи (KD-2). Недоступная ссылка становится упоминанием без названия и снимка, и отправка идёт дальше (AC-01.7). Для ленты служба называет упоминания окна, которые сотрудник сейчас открыть не может (`unavailableMentions`, DC-5): она проверяет владельца по одному разу на каждую ссылку в записях окна и снимков при этом не строит. `ConversationsRepository.roots` получает фрагмент названия (`titleFragment`) для списка вариантов, а `DocumentsRepository` и `TrackerTasksRepository` — чтения документов и задач сотрудника по фрагменту названия. `ControlOperations` и `StartOperations` переносят `mentions` в сообщение очереди и в первую запись нового корня; ответвление переносит их в первую запись ветки, перезапуск агента беседы — в пересобранную первую запись вместе с её текстом и `files`, а правка — в новое сообщение (DC-4). Строку модели об упоминании пишет показ записи модели в пакете `agents`, рядом со строкой чипа.

**api — отложенное сообщение**

```mermaid
---
title: "C3 · Components — api, отложенное сообщение"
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
    @keyframes lit_ccc3d{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ срок наступил"])
    subgraph apiBox["api"]
        passes["1 · BackgroundPasses<br/>проход раз в 5 с"]
        routes["контроллер отложенных<br/>создать, сейчас, удалить"]
        dsvc["2 · DelayedMessagesService<br/>захват строки"]
        drepo["3 · DelayedMessagesRepository"]
        conv["4 · ConversationsService<br/>отправка без ключа"]
        ops["5 · ControlOperations<br/>очередь беседы"]
    end
    pg[("Postgres")]
    entry --> passes
    passes e1@-->|"проход"| dsvc
    dsvc e2@-->|"созревшие строки"| drepo
    drepo e3@-->|"захват, удаление или причина"| pg
    dsvc e4@-->|"сообщение"| conv
    conv e5@-->|"сообщение"| ops
    ops e6@-->|"сообщение в очереди"| pg
    routes --> dsvc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3d 7.2s linear 6s infinite
    class entry entry
    class routes,dsvc,drepo new
    class conv,ops changed
    class passes unchanged
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
```

`DelayedMessagesService` регистрирует проход в своём `onModuleInit` с периодом `SCHEDULE_PASS_PERIOD_MS` и партией `SCHEDULE_PASS_BATCH`. Обе константы принадлежат чату, и проход расписаний берёт их оттуда: модуль расписаний импортирует `ChatModule`, а не наоборот. Создание строки проверяет файлы и чип тем же кодом, что отправка (`ConversationsService.checkedParts`), а захват спрашивает `IdentityDirectory.isActive`, не отключён ли сотрудник. Захват строки, «Отправить сейчас» и удаление — один код захвата ([due-row-pass.md](../../code-system/patterns/due-row-pass.md)); отправку он зовёт в `inSavepoint`, поэтому отказ откатывает только записи отправки, а причина ложится на строку тем же коммитом. Строки отложенных сообщений беседы читает и `ConversationsService.view` — тем же репозиторием, с владельцем из сеанса.

**api — «Мои промпты» и звёздочка**

```mermaid
---
title: "C3 · Components — api, мои промпты"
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
    @keyframes litr_ccc3p{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/prompts"])
    subgraph apiBox["api"]
        ctl["1 · контроллер промптов"]
        svc["2 · PromptsService<br/>строка на текст, звёздочки"]
        search["3 · ConversationSearchRepository<br/>слова и индекс"]
        stars["MessageStarsRepository<br/>звёздочки сообщений"]
        conv["ConversationsService<br/>чтение беседы для ленты"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"запрос, курсор"| svc
    svc e2@-->|"владелец, слова"| search
    search e3@-->|"запрос"| pg
    pg e4@-->|"строки"| search
    search e5@-->|"тексты"| svc
    svc e6@-->|"страница"| ctl
    svc --> stars
    conv --> svc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3p 7.2s linear 6s infinite
    class entry entry
    class ctl,svc,stars new
    class search,conv changed
    class pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`PromptsService` держит правило избранного в одном месте: страницу истории, постановку и снятие звёздочки и вопрос «какие сообщения окна избранные», который задаёт `ConversationsService.view` для ленты. Постановка звёздочки проверяет, что беседа — живая беседа сотрудника (`ConversationOperations.root`), а запись по `seq` — запись `task` или `user_message` её корня.

### Runtime Flows

#### Flow 1: Упоминание — список и отправка

**Starts when:** сотрудник набирает `@` с частью названия и отправляет сообщение с пилюлей, for AC-02.1, AC-02.2, AC-02.3, AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.6, AC-01.7, AC-01.8

```mermaid
---
title: "Упоминание: список и отправка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccf1{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_ccf1 12s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_ccf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ccf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ccf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ccf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_ccf1 12s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_ccf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_ccf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_ccf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:lit_ccf1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/mentions, q и threadId
    Note over API,DB: свои живые беседы, документы и задачи по названию
    API-->>E: 200 группы вариантов
    E->>API: POST сообщения с mentions
    Note over API,DB: для каждой ссылки проверка владельца и текст снимка
    alt снимок длиннее предела
        API->>DB: файл беседы со снимком
        API->>DB: сообщение, упоминание называет файл
        API-->>E: 202
    else снимок в пределе
        API->>DB: сообщение со снимком внутри
        API-->>E: 202
    else упомянутое недоступно
        API->>DB: сообщение, упоминание без снимка
        API-->>E: 202
    end
```

Снимки строятся в транзакции отправки после захвата ключа, поэтому отказ отправки откатывает и файлы снимков. Чужой, удалённый и несуществующий объект неотличимы: упоминание без названия и снимка, и ни одного слова его содержимого (AC-02.3, NFR-01). Упоминание задачи не ставит отметку трекера на корень и не пишет связь задачи с беседой, поэтому `tracker_report` у агента не появляется (AC-01.8). Ответвление копирует записи вместе с `mentions` и файлами, а правка строит снимки заново из ссылок запроса правки (AC-01.9, DC-4).

#### Flow 2: Отложить сообщение

**Starts when:** сотрудник выбирает время в окне «Отправить позже», for AC-03.6, AC-03.10, AC-03.11

```mermaid
---
title: "Отложить сообщение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccf2 4.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ccf2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ccf2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ccf2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: POST отложенного сообщения со сроком
    alt срок уже прошёл
        API-->>E: 400 SEND_AT_PASSED
    else срок впереди
        Note over API,DB: беседа, файлы и чип — свои
        API->>DB: строка delayed_messages, событие беседы
        API-->>E: 201 отложенное сообщение
    end
```

Строка хранит текст, чип, сводки файлов, отметку плана и ссылки упоминаний; снимков при создании нет — их берёт отправка в срок (AC-03.4). Другие открытые экраны получают событие `change` вида `state` и перечитывают беседу вместе со списком отложенных (DC-10).

#### Flow 3: Срок наступил

**Starts when:** проход планировщика, раз в период расписаний, находит строку со сроком не позже текущего момента и без причины отказа, for AC-03.1, AC-03.2, AC-03.3, AC-03.5, AC-03.7, AC-03.8, AC-03.9

```mermaid
---
title: "Срок отложенного сообщения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccf3 6s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ccf3 6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ccf3 6s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ccf3 6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ccf3 6s linear 4.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    API->>DB: захват строки, первая запись транзакции
    Note over API,DB: отправка сотрудника в точке сохранения
    alt отправка принята
        API->>DB: снимки, сообщение в очереди, строка удалена
        API->>E: событие беседы, сообщение в ленте
    else отказ
        API->>DB: причина на строке
        API->>E: событие беседы, строка с причиной
    end
```

Сообщение уходит без метки расписания, на сохранённой модели беседы, с правами и квотой, которые проверит ход (AC-03.3, AC-03.5). Если агент занят, сообщение ждёт в очереди беседы, как отправленное руками; время отправки, которое видит модель, — момент постановки в очередь (AC-03.1, AC-03.2). Строка удалённой беседы получает причину отказа (KD-7) и больше никому не видна; строки ветки нет, потому что строка принадлежит исходной беседе (AC-03.8). «Отправить сейчас» — тот же захват из запроса: ответ называет причину нового отказа или её отсутствие.

#### Flow 4: «Мои промпты» и звёздочка

**Starts when:** сотрудник открывает «Мои промпты», ищет и снимает звёздочку, for AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7

```mermaid
---
title: "Мои промпты и звёздочка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf4{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccf4{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_ccf4 6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_ccf4 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ccf4 6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ccf4 6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ccf4 6s linear 4.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/prompts, q, threadId, cursor
    Note over API,DB: свои сообщения живых бесед, строка на текст, избранные первыми
    API-->>E: 200 строки и курсор
    E->>API: DELETE звёздочки сообщения
    API->>DB: звёздочки всех своих сообщений с этим текстом удалены
    API-->>E: 204
```

Поставленная звёздочка — одна строка на выбранное сообщение; если у текста она уже есть на другом сообщении, текст просто остаётся избранным. Удалённая беседа выпадает из истории и из подсчёта избранного соединением с живой беседой, а строки её звёздочек остаются, как остаются её записи (AC-04.7).

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)); владелец всегда из сеанса. Чужой и несуществующий объект отвечают одинаково.

- **`POST /api/threads/:threadId/messages`** — тело несёт необязательное поле `mentions`: список ссылок упоминаний, не больше `MENTIONS_MAX`; одинаковые ссылки сливаются в одну. Ответ и ошибки — как у отправки без `mentions`; недоступное упоминание не ошибка (AC-01.7). Больше `MENTIONS_MAX` — 400 `VALIDATION_FAILED`.
- **`POST /api/threads/:threadId/fork`** — в `edit` добавлено необязательное поле `mentions`: упоминания нового текста правки. Без поля правленое сообщение уходит без упоминаний.
- **`GET /api/mentions`** — варианты упоминания по запросу `q` (необязательно, до 200 символов) без учёта регистра; пробелы по краям `q` отбрасываются, пустой `q` — как без него, а `%` и `_` ищутся буквально. `threadId` (необязательно) — текущая беседа, которой нет среди вариантов. Возвращает `{ conversations, documents, tasks }` — строки по группам, не больше `MENTION_OPTIONS_MAX` в группе, недавно изменённые первыми (DC-6). Беседы — только живые корни сотрудника.
- **`GET /api/threads/:threadId/history`** — в ответ добавлены `delayed` — отложенные сообщения беседы по сроку, а при одном сроке по порядку создания; `starredSeqs` — `seq` записей окна, текст которых избранный; `unavailableMentions` — ссылки упоминаний окна, которые сотрудник сейчас открыть не может (DC-5). У записей `task` и `user_message` и у ждущего сообщения сотрудника добавлено поле `mentions`.
- **`POST /api/threads/:threadId/delayed`** — откладывает сообщение: тело — `text`, `files`, `tools`, `mentions`, `screen` как у отправки и `sendAt` — срок, ISO 8601 со смещением. `text` может быть пустым только с файлами. Возвращает 201 с отложенным сообщением. 404 `THREAD_NOT_FOUND` — беседы нет, она чужая или удалена; 404 `FILE_NOT_FOUND`, 404 `RECORD_NOT_FOUND` — как у отправки; 400 `SEND_AT_PASSED` — срок не позже текущего момента; ничего не записано.
- **`POST /api/threads/:threadId/delayed/:delayedId/send`** — отправляет отложенное сообщение сейчас. Возвращает 200 `{ refusal }`: `null` — сообщение принято и строки больше нет; причина — отказ, строка осталась с этой причиной. 404 `DELAYED_NOT_FOUND` — строки нет, она чужая или уже ушла.
- **`DELETE /api/threads/:threadId/delayed/:delayedId`** — удаляет отложенное сообщение, и оно не уйдёт. 204; 404 `DELAYED_NOT_FOUND` — как у отправки сейчас.
- **`GET /api/prompts`** — история отправленного: `q` (необязательно) — слова поиска; `threadId` (необязательно) — только эта беседа; `cursor` — следующая страница. Возвращает `{ prompts, nextCursor }`: избранные первыми, внутри групп — от новых к старым, по `SEARCH_PAGE_SIZE` строк. 400 `INVALID_CURSOR` — курсор испорчен; 404 `THREAD_NOT_FOUND` — `threadId` не живая беседа сотрудника.
- **`PUT /api/threads/:threadId/messages/:seq/star`** — ставит звёздочку на своё сообщение; повтор ничего не меняет. 204. 404 `THREAD_NOT_FOUND` — как у беседы; 404 `MESSAGE_NOT_FOUND` — по `seq` нет записи `task` или `user_message` корня беседы.
- **`DELETE /api/threads/:threadId/messages/:seq/star`** — снимает звёздочку со всех своих сообщений с текстом этого сообщения (DC-12). 204; ошибки — как у постановки.

**Ссылка упоминания** (запросы и сохранённые отложенные сообщения)

- `kind` — `conversation`, `document` или `task`.
- `id` — id беседы, номер документа строкой или id задачи.
- `threadId` — у документа: беседа, в запусках которой он написан; у других видов поля нет.

Закрытое упоминание ведёт в собственную беседу читателя или в её документ, когда проект этой беседы читателю не виден. Ответ отложенного сообщения ссылок не несёт: строка отложенного сообщения хранит настоящую ссылку для отправки в срок. В запросе `id: null` не принимается. Упоминание чужой беседы и задачи так не закрывается.

Ссылку из упоминания и слияние одинаковых ссылок дают функции `mentionRefOf` и `distinctMentionRefs` из `contracts`; ими пользуются и `api`, и `web`.

**Упоминание** (поле `mentions` записей и ждущего сообщения) — ссылка и ещё:

- `title` — название на момент отправки; `null` — упомянутое было недоступно, и снимка нет.
- `text` — снимок в записи; `null`, если снимок — файл или его нет.
- `fileId` — id файла беседы со снимком; `null`, если снимок в записи или его нет. Файл стоит и в `files` сообщения; интерфейс не показывает его плиткой.

Закрытое упоминание сервер отдаёт как `{kind, id: null, title: null, text: null, fileId: null}`, без `threadId`, а его файла снимка нет в `files` сообщения. Сохранённая запись не меняется.

**Вариант упоминания** (`GET /api/mentions`)

- беседа — `id`, `title`;
- документ — `id`, `threadId`, `title`, `threadTitle` (название беседы);
- задача — `id`, `title`, `status`.

`title` беседы и `threadTitle` документа — `null`, пока у беседы нет названия; `id` документа — его номер строкой; `status` задачи — статус трекера.

**Отложенное сообщение**

- `id` — uuid строки.
- `text`, `files` (сводки файлов), `tools` (чипы записей, режим плана, тренер), `screen` (что было открыто или `null`) — сообщение, как его собрал сотрудник; ссылок упоминаний в ответе нет.
- `sendAt` — срок, ISO 8601 в UTC.
- `refusal` — `null`, пока сообщение ждёт; иначе значение `SendRefusal`: `agent_unavailable` — чип больше недоступен сотруднику, `conversation_closed` — беседа не принимает сообщения, `not_accepted` — любой другой отказ. Отказов за модель и квоту в живой беседе нет: их показывает ход (KD-7). Интерфейс подставляет имя агента из чипа записи в `tools`.

**Строка истории** (`GET /api/prompts`)

- `text` — текст сообщения.
- `marks` — найденные слова `q` в `text`: диапазоны той же формы, что `marks` у `MarkedText` поиска `GET /api/search` (`ConversationMatchSchema`), из того же полнотекстового разбора; без `q` — пустой список.
- `threadId`, `seq` — последнее отправленное сообщение с этим текстом; по ним ставят и снимают звёздочку.
- `threadTitle` — название его беседы, пустое у беседы без названия; `sentAt` — время его отправки.
- `starred` — текст избранный.

**Ошибки** — тело `ApiErrorSchema`, код в `errorCode`. Новые коды `ThreadsErrorCode`:

- `MESSAGE_NOT_FOUND` — 404: записи с таким `seq` нет среди сообщений сотрудника этой беседы.
- `DELAYED_NOT_FOUND` — 404: отложенного сообщения нет, оно чужое, уже ушло или удалено.
- `SEND_AT_PASSED` — 400: срок отложенного сообщения не позже текущего момента.

**Пределы** — константы `contracts`:

- `MENTIONS_MAX` — 10 упоминаний в сообщении.
- `MENTION_INLINE_MAX_CHARS` — 8 000 символов: снимок длиннее пишется файлом.
- `MENTION_OPTIONS_MAX` — 5 вариантов в каждой группе `GET /api/mentions` (UXRD MN-01).

**Модель видит**

- После текста сообщения и строки чипа — строку на каждое упоминание: вид и название, затем снимок в конверте данных `<data>` — том же, в котором модель видит результаты инструментов и отчёты детей ([design-agents.md](../agent-platform/design-agents.md)); источник конверта — вид и название упомянутого. Название и имя файла в строке экранируются так же, как данные конверта: их мог написать другой человек или модель. Для снимка-файла — имя файла и что его текст читается `read_file`; для недоступного — что упомянутое недоступно. Файл снимка, как любое вложение, модель видит своей строкой с именем и размером. Формулировки на английском — у реализации.
- Снимок беседы — сообщения сотрудника и ответы главного агента по порядку, каждое с пометкой автора. Снимок задачи — название, описание, статус и последние комментарии, без строки работы и правил отчёта.

### Data Model

```mermaid
---
title: "Новые таблицы"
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
    conversations ||--o{ messages : "история"
    messages ||--o| message_stars : "звёздочка"
    conversations ||--o{ delayed_messages : "ждут срока"
```

- **`message_stars`** — новая таблица: беседа и `seq` сообщения с внешним ключом на `messages` и каскадом, время постановки. Одна строка на сообщение; владелец — владелец беседы. Строки пишут только маршруты звёздочки; ответвление их не копирует.
- **`delayed_messages`** — новая таблица: uuid, беседа (внешний ключ с каскадом), владелец, срок, сообщение в `jsonb` по схеме отложенного сообщения `contracts`, причина отказа (значение `SendRefusal` или пусто, KD-7), время создания. Частичный индекс по сроку для строк без причины обслуживает проход. Строка удаляется, когда сообщение ушло или сотрудник удалил его.
- **`messages.content`** — у `task` и `user_message` добавлено обязательное поле `mentions` (пустой список без упоминаний). Форма содержимого объявлена в `agents` и в `contracts`, меняются обе.
- **`runtime_inbox.payload`** — в сообщении `user_message` добавлено обязательное поле `mentions`.

Все изменения — только схема: базовая миграция генерируется заново, базы пересоздаются, миграции содержимого нет.

### State Transitions and Invariants

Отложенное сообщение от создания до ухода:

```mermaid
---
title: "Отложенное сообщение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
---
stateDiagram-v2
    [*] --> waiting: создано со сроком впереди
    waiting --> [*]: срок или «сейчас», отправка принята
    waiting --> refused: отказ отправки
    refused --> refused: «сейчас», новый отказ
    refused --> [*]: «сейчас», отправка принята
    waiting --> [*]: удалено
    refused --> [*]: удалено
    waiting: ждёт срока
    refused: не отправлено, с причиной
```

**Invariants**

1. Строка уходит из таблицы только тем же коммитом, что ставит сообщение в беседу, или удалением сотрудника. Поэтому сообщение уходит не больше одного раза, а удалённое не уходит никогда.
2. Захват перечитывает строку после своей первой записи; строку, которой уже нет, он не отправляет, а проход не трогает строку с причиной — её отправляет только «Отправить сейчас».
3. Снимок упоминания после записи не меняется; ответвление переносит его вместе с записью, а правка берёт новый.
4. Упоминание с названием или снимком появляется в записи, только если в момент отправки упомянутое было открыто отправителю.
5. Звёздочку ставят и видят только на своих сообщениях; избранным текст делает звёздочка хотя бы на одном своём сообщении в живой беседе.

## Security Considerations

- **Authentication & Authorization**: все новые маршруты под входом сотрудника, владелец из сеанса. Снимок и вариант упоминания читаются только после проверки владельца: беседа — живой корень сотрудника, документ — в дереве такой беседы, задача — своя. Чужой, удалённый и несуществующий объект неотличимы и в списке, и в снимке, в том числе по запросу в обход интерфейса (NFR-01). История, звёздочки и отложенные сообщения доступны только хозяину беседы; маршрутов панели администратора у них нет (NFR-02).
- **Input Validation**: ссылки упоминаний, срок, `q` и курсор проверяют схемы `contracts`; номер документа проходит ту же проверку, что маршрут документа. Срок — момент с часовым смещением, сравнивается с часами runtime. Текст поиска уходит в Postgres параметром.
- **Sensitive Data Handling**: в лог идут ссылки упоминаний, длина снимка, id файла снимка, id и срок отложенного сообщения, причина отказа и ошибка отправки целиком; текст снимков, сообщений и запросов истории в лог не идёт.

## Risks and Mitigation

- **Агент не читает файл большого снимка** — ответ проходит мимо упомянутого (PRD, Assumptions and Risks); вероятность средняя на моделях класса Haiku. Строка упоминания у модели прямо называет файл и то, что его читают `read_file`; предел снимка в записи выбран так, чтобы обычная беседа или задача уходила текстом.
- **Небольшие снимки уходят модели в каждом шаге** — беседа с упоминаниями дорожает, пока сжатие не спрячет сообщение (PRD). `MENTIONS_MAX` и `MENTION_INLINE_MAX_CHARS` ограничивают прибавку одного сообщения 80 000 символов.
- **Снимок длинной беседы читается в транзакции отправки** — отправка с упоминанием беседы на тысячи записей идёт дольше. Для PoC это принято.
- **Индекс по тексту на заполненной базе не проверен** — запрос истории отправленного отбирает записи тем же выражением и условием, что частичный индекс `messages_text_search_idx`, и планировщик Postgres берёт этот индекс, если запретить ему другие пути. На пустой базе он сам идёт от владельца беседы через `conversations_owner_page_idx`; какой путь он выберет на базе с данными, не проверено.
- **Срок с точностью до периода прохода** — сообщение уходит в пределах 5 с после срока (DC-7); после простоя сервера — один раз после старта.
- **Строки отказа удалённых бесед остаются** — их никто не видит и проход их не берёт; места это почти не занимает.
- **Файлы снимков неудачной правки остаются** — ответвление с правкой пишет файлы снимков до того, как дерево могло отказать в ответвлении; такие файлы остаются строками сотрудника без ссылок, как загруженные и не отправленные вложения.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | Строка истории `GET /api/prompts` несёт `marks` найденных слов; DC-10 — явное событие `change` вида `state` на создание, удаление, отказ и отправку отложенного сообщения; статус Approved |
| 1.2 | 2026-12-02 | Сверено с собранным кодом: снимок в конверте данных, `unavailableMentions` — только проверка владельца, `MENTION_OPTIONS_MAX` и форма вариантов, коды причин отказа и отключённый сотрудник, общие константы прохода, имя файла снимка, перезапуск переносит `mentions`, итог `EXPLAIN` запроса истории |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-06 | Сверка с кодом: проверка беседы — `ConversationOperations.root`, варианты бесед — `ConversationsRepository.roots` |
| 1.5 | 2026-12-23 | Причины отказа — общий с расписаниями набор `SendRefusal` и одно правило `refusalOf` (KD-7) |
| 1.6 | 2026-12-26 | По коду: сообщение сабагенту отправляют из его вкладки правой панели |
| 1.7 | 2026-12-26 | По коду: снимок документа читает `DocumentsRepository.findInNotepad` |
| 1.8 | 2026-12-29 | По коду: закрытое упоминание в ответах (Contract Definitions) |
| 1.9 | 2026-12-31 | Правило причины отказа — общее с запусками задач |
| 1.10 | 2026-12-31 | По коду: поля отложенного сообщения и вариантов упоминания, чтение истории — `ViewOperations.window` |
