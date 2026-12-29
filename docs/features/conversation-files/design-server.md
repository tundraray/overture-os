# Файлы в беседе: вложения и результаты агента — дизайн части `server`

**Status:** Approved · **Date:** 2026-12-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Часть даёт беседе файлы: сотрудник прикладывает их к сообщению, агент читает их и сохраняет свои текстовые результаты, а сотрудник скачивает любой файл беседы. Файл — строка новой таблицы с байтами в Postgres; загружается он сразу, как попал в поле ввода, ещё до сообщения и даже до беседы, и принадлежит сотруднику. Сообщение ссылается на загруженные файлы, и запись истории хранит эти ссылки, поэтому агент видит ровно те файлы, на которые ссылается его история: вложения сотрудника, файлы, которые передал родитель, и файлы, которые он сохранил сам. Картинку и PDF модель получает целиком по правилу вида, которое применяет клиент модели на каждом вызове; текст файла агент читает страницами инструментом `read_file`, а сохраняет инструментом `save_file`.

- **Не меняется**: история только дописывается, права на беседу и квота работают как сегодня, исполнитель кода не меняется.
- **Главный риск**: прохождение байтов картинки и PDF через Mastra к провайдерам не проверено запросом ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Файл — строка таблицы `files` с байтами в `bytea`; он принадлежит сотруднику и загружается до сообщения, а сообщение ссылается на него по id

Поле ввода загружает файл сразу (`uxrd.md` KD-3), а у новой беседы строки нет до первого сообщения: `POST /api/threads` только выдаёт id. Поэтому загрузка не знает беседы. Файл получает владельца — сотрудника из сеанса — и ждёт, пока сообщение назовёт его id. Отправка проверяет, что каждый названный файл принадлежит отправителю, и кладёт его сводку в сообщение. Отправитель может назвать любой свой файл, в том числе файл, который агент сохранил в другой его беседе: файл принадлежит сотруднику, поэтому агент этой беседы его тоже видит.

Загрузка «в id беседы, выданный `POST /api/threads`» отвергнута: файл висел бы на беседе, которой нет, без внешнего ключа. Байты лежат в Postgres по ограничению PRD; таблица одна на вложения и файлы агентов, потому что блокнот правится на месте, а полный результат вызова привязан к вызову (PRD, Constraints). Файл, загруженный, но так и не отправленный, остаётся строкой владельца: очистки нет, как нет и квоты хранения (PRD, Won't Have).

#### KD-2: Какие файлы видит агент, решает его история: запись ссылается на файл, и ответвление переносит ссылки вместе с записями

Каждая запись, через которую файл входит в беседу, несёт его сводку: вложения — запись `task` или `user_message` в поле `files`, сохранённый файл — результат вызова `save_file` в поле `file`. Файлы агента — это файлы, на которые ссылаются записи его собственной беседы, а у сабагента вида `fork`, который наследует историю родителя, ещё и записи родителя до своего запуска, которые он видит. Владелец файла при этом всегда совпадает с владельцем задачи. Сотрудник видит файлы, на которые ссылаются записи любой беседы дерева.

Отдельной таблицы связей «беседа — файл» нет, и это главное, что она экономит. Ответвление копирует записи 2…N как есть, и ссылки едут с ними. Первую запись ответвление пишет само и переносит в неё `files` исходной записи; правка сообщения через «Изменить» берёт файлы правленой записи на сервере, поэтому поля файлов в запросе правки нет (AC-01.5, AC-01.7). Файл, который сохранил агент, владелец может удалить ([space design-sharing.md](../space/design-sharing.md), KD-8). Сводки в записях остаются, а чтение такого файла не находит: `read_file` отвечает «file not found», модель вместо байтов получает строку о том, что файл не читается. Сабагент видит переданный файл, потому что его запись `task` ссылается на него. Сжатие истории ссылок не трогает: оно прячет записи от модели, но не удаляет их. Таблицу связей пришлось бы копировать при ответвлении и при правке и держать в согласии с записями, а сводка в записи не устаревает: файл после записи не меняется (AC-01.6).

#### KD-3: Загрузка — `multipart/form-data` на `POST /api/files` с пределом из настроек на каждый запрос; скачивание — по адресу самого файла с ответом-вложением

Браузер отдаёт файл в `FormData` вместе с именем и типом, и NestJS принимает такую часть через multer, который уже стоит в зависимостях `@nestjs/platform-express`. Сырое тело отвергнуто: имя с кириллицей пришлось бы кодировать в заголовке, а глобальный разборщик сырого тела действовал бы на все маршруты. Общий разборщик JSON на 2 МБ части `multipart` не трогает.

Предел — ключ настроек `file_settings` ([keyed-settings.md](../../code-system/patterns/keyed-settings.md)), и его читают на каждый запрос. Загрузку ограничивает разборщик `multipart`, который маршрут настраивает на каждый запрос: ни одного поля, одна часть, одна часть-файл не больше предела. Он обрывает приём тела, как только оно больше предела, и маршрут отвечает 413 `FILE_TOO_LARGE` с пределом. Запись и вид файла решает одна служба пакета `agents`, которую зовут и инструмент, и маршрут, как служба памяти `MemoryRecords`; предел служба проверяет только для `save_file`. Сотрудник узнаёт предел из `GET /api/auth/me`, рядом с другими настройками организации.

Скачивание идёт по адресу файла — `GET /api/files/:fileId/content` — без беседы: файл открывают и коллеге, и после удаления беседы, а доступ решает `ItemAccess` ([space design-sharing.md](../space/design-sharing.md), KD-3, KD-4). Владелец получает любой свой файл, в том числе вложение, а коллега — файл, который ему открыли. Список файлов удалённой беседы по её адресу отвечает «не найдено» (AC-06.4). Ответ всегда вложение (`Content-Disposition: attachment`) с запретом угадывания типа, поэтому загруженный HTML не открывается страницей нашего адреса. Тот же адрес служит превью картинки в ленте. Маршрут с двоичным телом и двоичным ответом — новый паттерн [binary-route.md](../../code-system/patterns/binary-route.md).

#### KD-4: Вид файла решается при записи и хранится; что модель получает из файла, решает `ModelClient` на каждом вызове

Вид файла — `image`, `pdf`, `text` или `other` — служба решает один раз, при записи: картинку и PDF по сигнатуре байтов, текст по тому, что байты читаются как UTF-8 без нулевого байта. Шагу вид нужен на каждом вызове для каждого вложения истории, и читать для этого байты нельзя. Сигнатура вместо типа от браузера не даёт отправить провайдеру файл, который назвался картинкой: такой вызов упал бы ошибкой провайдера.

Чистый построитель сообщений модели превращает вложение в ссылку на файл и байтов не читает. Ссылку заменяет частями `ModelClient`: он уже получает вердикт модели на каждый вызов и знает вид провайдера. По отметке каталога «видит картинки» (`vision`, тем же путём, что `reasoning`, — паттерн [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md)), по виду провайдера и по порогам его адаптера он кладёт байты или только строку о файле ([Как модель получает вложение](#как-модель-получает-вложение)). Шаг сжатия зовёт тот же `ModelClient`, поэтому видит файлы по тому же правилу. Смена модели беседы или снятая отметка действуют со следующего вызова (AC-02.8, AC-07.1).

#### KD-5: `read_file` и `save_file` — собственные инструменты каждого агента рядом с `read_tool_result`; список файлов после сжатия дописывается к сводке

Оба инструмента встают в группу собственных инструментов, которая есть у каждого агента без имени в объявлении (`OwnTools.reading`), как `read_tool_result` ([tool-declaration.md](../../code-system/patterns/tool-declaration.md)). Так их получает каждый чат-агент, глубокий агент и сабагент, а агенту библиотеки не нужно называть их в версии. Тренер получает их тоже, и это безвредно: файлы его беседы — его же.

`read_file` читает страницу текста той же функцией `pageOf` с тем же пределом токенов, что `read_tool_result` и `notepad_read` (паттерн [paged-text-read.md](../../code-system/patterns/paged-text-read.md)). `save_file` пишет файл в коммите шага, как инструменты блокнота. После сжатия истории ссылки на вложения уходят от модели вместе с записями, поэтому шаг сжатия кодом дописывает к сводке список файлов агента — так же, как дописывает список задач (AC-03.3). Отдельный инструмент списка не понадобился, а блок системного промпта отвергнут: каждый новый файл сбрасывал бы кэш промпта всего префикса.

#### KD-6: Родитель передаёт файлы полем `files` вызова старта; запись `task` ребёнка ссылается на них

`start_agent`, `start_deep_agent` и `task` получают необязательное поле `files` — id файлов, которые получит каждый запущенный ребёнок. У `task` в форме списка элемент может быть объектом с текстом и своими файлами, поэтому пять отчётов уходят пяти сабагентам по одному (AC-05.2). Старт пишет сводки в первую запись ребёнка, и ребёнок получает их как вложения первого сообщения (AC-05.1). До записи задачи вызов сверяет каждый id с файлами, которые видит сам родитель; хоть один чужой или неизвестный id — и вызов отвечает «file not found», а ни одна задача не создаётся (AC-05.3). Перезапуск агента переносит файлы первой записи вместе с её текстом.

#### KD-7: `run_code` получает тексты файлов через глобальное `input` по полю `files`; исполнитель кода не меняется

Без поля `files` скрипт `run_code` получает `input` = `null`. Поле `files` вызова называет текстовые файлы, инструмент проверяет каждый так же, как `read_file`, и кладёт в `input` их тексты по id. Новой операции моста исполнителя не нужно, поэтому FR-12 строится без правки `packages/code-runner`. Файл, которого агент не видит, или не текстовый файл отклоняет сам вызов: скрипт не запускается, а агент получает «file not found» или «file is not text» (AC-12.2, AC-12.3). Чтение файла из скрипта по id через `readResult` отвергнуто: id вызова и id файла смешались бы в одной функции.

## Terms

- **Файл беседы** — строка таблицы `files`: байты, имя, тип содержимого, вид, размер, владелец и тот, кто добавил.
- **Сводка файла** — id, имя, тип содержимого, вид и размер; её хранят записи истории и отдают маршруты.
- **Вид файла** — `image` (PNG, JPEG, GIF, WebP), `pdf`, `text` (читается как UTF-8 без нулевого байта) или `other`.
- **Файлы агента** — файлы, на которые ссылаются записи его истории (KD-2).
- **Сабагент вида `fork`** — сабагент, которого `start_agent` запускает с `agent: "fork"`: он начинает с историей родителя до точки своего запуска. Это не ответвление беседы, которое делает сотрудник.
- **Ответвление** — новая беседа сотрудника из начала другой, в том числе после правки сообщения через «Изменить».
- **Ссылка на файл** — часть сообщения пользователя для модели, которую `ModelClient` заменяет байтами или строкой о файле.
- **`bytea`** — тип колонки Postgres для двоичных данных; драйвер `pg` отдаёт и принимает его как `Buffer`.
- **`multipart/form-data`** — форма тела запроса, в которой браузер отправляет файл с именем и типом.

## Part

- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md) (Drizzle и миграции), [ADR-0011](../../adr/ADR-0011-code-runner-quickjs-process.md) (исполнитель кода), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) (порт прав и каталог моделей), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов), [ADR-0025](../../adr/ADR-0025-settings-key-table.md) (настройки по ключу)

**Out of scope**

- Экраны: поле ввода с плитками, лоток очереди, лента, вид «Файлы» и поля администратора строит часть `web` по контракту ниже.
- Файлы в `message_agent`, в сообщениях расписаний, трекера и тренера: отправка без ключа и сообщения агентов текст только несут, как сегодня (PRD, Won't Have).
- Карточка подтверждения `start_deep_agent` показывает бриф, как сегодня; переданные файлы на ней не показаны.
- Очистка загруженных, но не отправленных файлов и стирание файлов удалённой беседы: строки остаются, как остаются строки беседы.
- Поиск по беседам ищет по тексту сообщений, без содержимого файлов.

**Constraints**

- **Байты в Postgres** (PRD, Constraints). Колонка `bytea` таблицы `files`; внешнего хранилища нет.
- **Один предел на платформу.** Ключ `file_settings` в панели администратора, без переменной окружения; читается на каждую запись файла, поэтому новый предел действует сразу.
- **Изоляция.** Агент читает файл только своего владельца и только по ссылке из своей истории (KD-2). Сотрудника пускает `ItemAccess`: владельца и того, кому файл открыли. Закрытый и несуществующий файл отвечают одинаково.
- **Журнал без содержимого (NFR-01).** Лог файла несёт id, беседу, имя, вид и размер; текст файла, страница `read_file`, `content` вызова `save_file` и `input` скрипта в лог не идут.
- **История только дописывается.** Записи истории и строки файлов не правятся. Удалить можно только файл, который добавил агент, — сохранённый им файл или картинку инструмента — и только его владельцу; вложения не удаляются.
- **Схема и база.** Миграция только меняет схему: базовая миграция генерируется заново, базы разработки и тестов пересоздаются, строка ключа `file_settings` приходит миграцией встроенных строк.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Таблица `files` и `FilesRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | пробовали `documents` и `tool_results`: первая правится на месте, вторая привязана к вызову (PRD, Constraints); колонка `bytea` — первый двоичный тип схемы |
| Служба `ConversationFiles` в `agents` | — | new | одна служба записи, вида, видимости и текста для инструментов, `ModelClient` и маршрутов; образец — `MemoryRecords`, общий для инструмента и `apps/api` |
| Маршруты загрузки и скачивания | [binary-route.md](../../code-system/patterns/binary-route.md) — новый паттерн, KD-3 | new | у контроллеров `apps/api` есть только JSON; multer из `@nestjs/platform-express` с пределом из настроек на каждый запрос |
| Список файлов беседы и чтение одного файла | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | список — `owned()`, затем чтение по дереву; один файл — `ItemAccess` ([space design-sharing.md](../space/design-sharing.md)) |
| Отметка `vision` модели | [model-capability-flag.md](../../code-system/patterns/model-capability-flag.md) — новый паттерн | extended | второе применение после `reasoning`: строка каталога, вердикт `AccessGate`, `ModelClient` |
| Ключ `file_settings` | [keyed-settings.md](../../code-system/patterns/keyed-settings.md) | new | другие ключи настраивают вход, библиотеку, модели и большие результаты, а не файлы |
| `read_file`, `save_file` | [tool-declaration.md](../../code-system/patterns/tool-declaration.md) | new | собственные инструменты рядом с `read_tool_result`; `notepad_*` пишут документы запуска, а не файлы |
| Чтение страницами | [paged-text-read.md](../../code-system/patterns/paged-text-read.md) — новый паттерн для уже существующего | reused | `pageOf` и `readMaxTokens`, как у `read_tool_result` и `notepad_read` |
| Поле `files` старта ребёнка | [agent-launch.md](../../code-system/patterns/agent-launch.md) | extended | поле `SessionStart`, которое `ensureSession` пишет в запись `task` |
| Список файлов в сводке сжатия | — | extended | дописывается кодом после сводки, как список задач сессии |
| Ссылка на файл в сообщении модели | — | extended | часть содержимого пользователя `AgentTurnMessage`; строка остаётся допустимым содержимым |
| `run_code` с `files` | — | extended | аргумент инструмента и существующий `input` запуска |

## Acceptance Criteria

Критерии DC-n — критерии этого дизайна; элементы UXRD цитируются с префиксом «UXRD».

### FR-01: Сообщение с вложениями

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7
- Файл, загруженный до того, как беседа появилась, уходит с первым сообщением новой беседы и стоит в её первой записи (DC-1).
- Сообщение, которое называет файл другого сотрудника или несуществующий id, отклоняется целиком 404 `FILE_NOT_FOUND`: ни беседа, ни строка очереди не пишутся (DC-2). Так же отклоняется сообщение, которое называет скрытый файл снимка, в том числе у его владельца ([Contract Definitions](#contract-definitions)).
- Сообщение без текста и без файлов отклоняется 400 `VALIDATION_FAILED` (DC-3).
- Первое сообщение без текста получает заголовок беседы по именам своих файлов (DC-4).
- Сообщение с файлами, которое ждёт в очереди, видно в виде беседы со своими файлами (UXRD CF-06, лоток) (DC-5).

### FR-02: Что модель получает из вложения

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4, AC-02.5, AC-02.6, AC-02.7, AC-02.8
- Шаг сжатия получает вложения по тому же правилу, что шаг модели (DC-6).
- Если картинки и PDF истории вместе больше, чем провайдер принимает за вызов, самые новые уходят байтами, а более старые — строкой «larger than the provider accepts», и ход не падает (DC-7).

### FR-03: Агент читает текст файлов беседы

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4
- После сжатия сводка, которую видит модель, кончается списком файлов агента с id, именем, видом, размером и тем, кто добавил (как держится AC-03.3) (DC-8).
- Сабагент вида `fork` читает файлы записей родителя, которые он видит, но не файлы, добавленные родителем после его запуска (DC-9).

### FR-04: Агент сохраняет текстовый файл

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4
- Результат вызова `save_file` несёт сводку файла в поле `file`. По ней лента ставит файл нативной частью `file` сразу за вызовом: картинку рисует самой картинкой, файл другого вида — карточкой файла (UXRD CF-07; [chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-5) (DC-10).

### FR-05: Родитель передаёт файлы сабагенту

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4
- Если хоть один id в `files` вызова старта родителю не виден, вызов не создаёт ни одной задачи, даже в форме списка (DC-11).
- Перезапущенный агент получает файлы своей первой записи (DC-12).

### FR-06: Список и скачивание файлов беседы

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4
- Загруженный, но не отправленный файл в списке беседы не стоит, а по своему адресу его получает только владелец (DC-13).
- Файл, который не принадлежит сотруднику и не открыт ему, отвечает 404 `FILE_NOT_FOUND` (DC-14).

### FR-07: Настройки файлов у администратора

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4, AC-07.5
- Сотрудник без права администратора получает предел в `GET /api/auth/me` (DC-15).

### FR-12: Скрипт читает текст файла

- From the PRD: AC-12.1, AC-12.2, AC-12.3
- Ошибки AC-12.2 и AC-12.3 возвращает вызов `run_code`, и скрипт не запускается (KD-7) (DC-16).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — файл беседы"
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
    @keyframes lit_cfs2{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cfs2{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник прикладывает файл"])
    subgraph os["Overture OS"]
        web["1 · web<br/>поле ввода и лента"]
        api["2 · api<br/>файлы и шаги агентов"]
        pg[("Postgres<br/>файлы и история")]
    end
    llm(["провайдер модели"])
    entry --> web
    web e1@-->|"файл, сообщение"| api
    api e2@-->|"байты, ссылки"| pg
    pg e3@-->|"байты вложений"| api
    api e4@-->|"картинка, PDF, строки"| llm
    llm e5@-->|"ответ"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfs2 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfs2 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfs2 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfs2 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfs2 6s linear 4.8s infinite
    class entry entry
    class web,api,pg changed
    class llm unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Браузер ходит в API через переписывание адресов `/api/*` веба, поэтому файл до 20 МБ идёт тем же путём, что и любой запрос. Байты файлов лежат в таблице `files` Postgres, а к провайдеру модели вызов уходит с байтами картинок и PDF, которые разрешает правило вида.

#### C3 · Components: api

**api — загрузка файла**

```mermaid
---
title: "C3 · Components — api, загрузка файла"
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
    @keyframes lit_cfc3u{0%,45%{stroke:#991b1b;stroke-width:6px}50%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST /api/files"])
    subgraph apiBox["api"]
        ctl["1 · FilesController<br/>приём тела до предела"]
        files["2 · ConversationFiles<br/>вид и владелец"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"байты, имя, тип"| files
    files e2@-->|"строка files"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfc3u 2.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfc3u 2.4s linear 1.2s infinite
    class entry entry
    class ctl,files new
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
```

`FilesController` принимает часть `file` тела, обрывает приём сверх предела и отдаёт файл службе `ConversationFiles`, которая решает вид и пишет строку с владельцем из сеанса.

**api — сообщение с файлами**

```mermaid
---
title: "C3 · Components — api, сообщение с файлами"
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
    @keyframes lit_cfc3m{0%,45%{stroke:#991b1b;stroke-width:6px}50%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST сообщения с id файлов"])
    subgraph apiBox["api"]
        svc["1 · ConversationsService<br/>файлы отправителя"]
        ops["2 · StartOperations<br/>ControlOperations"]
        files["ConversationFiles<br/>сводки владельца"]
    end
    pg[("Postgres")]
    entry --> svc
    svc e1@-->|"текст и сводки"| ops
    ops e2@-->|"task или очередь"| pg
    svc -->|"id файлов"| files
    ops ~~~ files
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfc3m 2.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cfc3m 2.4s linear 1.2s infinite
    class entry entry
    class svc,ops changed
    class files new
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
```

- `ConversationsService` на отправке читает сводки названных файлов только среди файлов отправителя; хоть одного нет — отказ до любой записи.
- `StartOperations` пишет сводки в первую запись новой беседы, а `ControlOperations` — в сообщение очереди `user_message`; шаг, который доставляет сообщение, переносит их в запись истории без изменений. Ответвление переносит `files` в свою первую запись, а правка — в сообщение, которое оно ставит.

**api — шаг агента до вызова модели**

```mermaid
---
title: "C3 · Components — api, шаг агента до вызова модели"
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
    @keyframes litr_cfc3s{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг модели или сжатия"])
    subgraph apiBox["api"]
        step["1 · построитель сообщений<br/>вложение — ссылка"]
        client["2 · ModelClient<br/>правило вида"]
        files["3 · ConversationFiles<br/>байты по id"]
    end
    pg[("Postgres")]
    llm(["провайдер модели"])
    entry --> step
    step e1@-->|"история со ссылками"| client
    client e2@-->|"id картинок и PDF"| files
    files e3@-->|"байты"| client
    client e4@-->|"части по виду"| llm
    step -->|"записи истории"| pg
    files -->|"строка по id"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3s 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3s 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3s 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3s 4.8s linear 3.6s infinite
    class entry entry
    class step,client changed
    class files new
    class pg,llm unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

Построитель сообщений модели оставляет вложение ссылкой на файл. `ModelClient` по вердикту модели и виду провайдера читает у `ConversationFiles` байты разрешённых картинок и PDF и заменяет ссылки частями.

**api — файл в руках агента**

```mermaid
---
title: "C3 · Components — api, инструменты файлов"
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
    @keyframes litr_cfc3b{0%,30%{stroke:#1d4ed8;stroke-width:6px}33.33%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель вызывает read_file"])
    subgraph apiBox["api"]
        tools["1 · шаг инструментов<br/>read_file, save_file, старт, run_code"]
        files["2 · ConversationFiles<br/>файлы агента, текст"]
        page["3 · pageOf<br/>страница текста"]
    end
    pg[("Postgres")]
    entry --> tools
    tools e1@-->|"id файла, вызывающий"| files
    files e2@-->|"текст файла"| page
    page e3@-->|"страница"| tools
    files -->|"ссылки истории, байты"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3b 3.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3b 3.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cfc3b 3.6s linear 2.4s infinite
    class entry entry
    class tools changed
    class files new
    class page,pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
```

- Инструмент берёт агента и владельца из `ToolCaller`, а не из аргументов. `ConversationFiles` находит файл среди файлов агента (KD-2) и отвечает одинаково на чужой и на несуществующий id.
- `read_file` читает байты целиком, проверяет вид `text` и отдаёт страницу функции `pageOf` с пределом `readMaxTokens` ключа `tool_result_settings`.
- `save_file` в коммите шага проверяет предел ключа `file_settings`, пишет строку `files` с агентом-автором и отдаёт сводку в поле `file` результата.
- Инструменты старта сверяют `files` с файлами родителя до записи задачи, а `run_code` — до запуска скрипта.
- Шаг сжатия читает файлы агента и дописывает их список к сводке модели.

#### Как модель получает вложение

Правило применяет `ModelClient` к каждой ссылке на файл в сообщениях вызова. Пороги провайдера — форматы картинок, которые он принимает, наибольший размер одной картинки и общий объём байтов за вызов — задаёт адаптер вида провайдера.

```mermaid
---
title: "Правило вида: что модель получает из вложения"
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
    ref(["ссылка на файл"])
    kind{"вид файла"}
    vis{"модель видит<br/>картинки?"}
    prov{"провайдер<br/>Anthropic или Gemini?"}
    fits{"формат и размер<br/>в порогах провайдера?"}
    bytes["строка о файле<br/>и байты"]
    meta["строка о файле<br/>и причина"]
    txt["строка о файле<br/>читать через read_file"]
    ref --> kind
    kind -->|"image"| vis
    kind -->|"pdf"| prov
    kind -->|"text"| txt
    kind -->|"other"| meta
    vis -->|"да"| fits
    vis -->|"нет"| meta
    prov -->|"да"| fits
    prov -->|"нет"| meta
    fits -->|"да"| bytes
    fits -->|"нет"| meta
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    class ref entry
    class kind,vis,prov,fits,bytes,meta,txt new
```

Строка о файле есть у каждого вложения: id, имя, вид и размер. Блок картинки у Anthropic имени не несёт, поэтому имя картинки модель узнаёт из строки о файле рядом с ней. Причина называет, почему байтов нет: модель не видит картинок, провайдер не принимает PDF или этот формат картинки, файл больше, чем принимает провайдер, или файл не читается (AC-02.2, AC-02.4, AC-02.6, AC-02.7). Байты кладутся от самых новых сообщений к старым, пока хватает общего объёма за вызов (DC-7).

### Runtime Flows

#### Flow 1: Новая беседа со скриншотом

**Starts when:** сотрудник прикладывает файл в поле ввода нового чата и отправляет сообщение, for AC-01.1, AC-01.2, AC-01.3, AC-02.1, AC-02.2, AC-02.7

```mermaid
---
title: "Новая беседа со скриншотом"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cff1{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cff1 13.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cff1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cff1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_cff1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cff1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_cff1 13.2s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_cff1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_cff1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_cff1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_cff1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_cff1 13.2s linear 12s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant LLM as провайдер модели
    E->>API: POST /api/files, часть file
    alt тело больше предела
        API-->>E: 413 FILE_TOO_LARGE с пределом
    else в пределе
        API->>DB: строка files с владельцем и видом
        API-->>E: 201 сводка файла
        E->>API: POST сообщения: текст, files
        API->>DB: беседа и запись task со сводками
        API-->>E: 202
        Note over API,DB: шаг читает байты картинки по правилу вида
        API->>LLM: строка о файле, картинка, если модель её видит
        LLM-->>API: ответ
        API->>DB: ответ модели
        API->>E: событие ленты
    end
```

Строка файла пишется до сообщения и без беседы: её единственная связь — владелец. Отправка в одной транзакции проверяет владельца каждого id, создаёт беседу и пишет первую запись со сводками; если хоть один id не найден, не пишется ничего (DC-2). Сообщение в идущей беседе идёт тем же путём, только сводки едут в сообщении очереди и попадают в запись `user_message` на границе шага (AC-01.4). Модель без отметки «видит картинки» получает только строку о файле, и ход идёт дальше (AC-02.2).

#### Flow 2: Родитель передаёт файл сабагенту

**Starts when:** модель родителя вызывает `start_agent` или `task` с полем `files`, for AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-03.4

```mermaid
---
title: "Родитель передаёт файл сабагенту"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cff2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cff2 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cff2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cff2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_cff2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cff2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_cff2 8.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_cff2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant PM as модель родителя
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant CM as модель сабагента
    PM->>API: start_agent: задание и files
    alt id нет среди файлов родителя
        API-->>PM: file not found, задачи нет
    else все файлы видны родителю
        API->>DB: задача сабагента и запись task со сводками
        API-->>PM: сабагент запущен
        API->>CM: задание и PDF по правилу вида
        CM->>API: read_file файла, которого ему не передали
        API-->>CM: file not found
    end
```

Видимость родителя проверяется до записи задачи тем же чтением, что `read_file`. Запись `task` сабагента ссылается только на переданные файлы, поэтому чужой отчёт он не находит (AC-05.2). Файл, который сабагент сохранит, сослан записью его беседы, и родитель его не видит (AC-05.4).

#### Flow 3: Список и скачивание файлов беседы

**Starts when:** сотрудник открывает вид «Файлы» и скачивает файл, for AC-06.1, AC-06.2, AC-06.3, AC-06.4

```mermaid
---
title: "Список и скачивание файлов беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cff3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cff3 7.2s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_cff3 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cff3 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_cff3 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_cff3 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_cff3 7.2s linear 6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/threads/:threadId/files
    alt беседы нет, она чужая или удалена
        API-->>E: 404 THREAD_NOT_FOUND
    else своя живая беседа
        Note over API,DB: файлы владельца, на которые ссылаются записи дерева
        API-->>E: список, новые сверху
    end
    E->>API: GET /api/files/:fileId/content
    alt файл не свой и не открыт
        API-->>E: 404 FILE_NOT_FOUND
    else владелец или держатель
        API-->>E: байты, attachment, имя файла
    end
```

Запрос списка отбирает файлы и по владельцу, и по ссылкам записей дерева. Список берёт каждый файл один раз, с тем, кто его добавил: «Вы» для вложения или агент, который его сохранил (AC-06.1). Скачивание беседу не проверяет: доступ к одному файлу решает `ItemAccess`, а закрытый файл отвечает 404 `FILE_NOT_FOUND` (DC-14).

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)); `/api/admin/...` — только для администратора.

- **`POST /api/files`** — принимает один файл телом `multipart/form-data` с частью `file`; имя берётся из имени части в UTF-8. Других полей и частей тело не несёт. Возвращает 201 со сводкой файла. 413 `FILE_TOO_LARGE` — файл больше предела, поле `limitMb` называет предел; 400 `VALIDATION_FAILED` — нет части `file`, у неё пустое имя, имя длиннее 255 символов или несёт управляющие символы.
- **`POST /api/threads/:threadId/messages`** — к телу добавлено необязательное поле `files`: id загруженных файлов отправителя по порядку плиток. `text` может быть пустым, если `files` не пуст; пустое сообщение без файлов — 400 `VALIDATION_FAILED`. 404 `FILE_NOT_FOUND` — хоть один id не принадлежит отправителю или не существует; ничего не записано. Тело `POST /api/agents/:agentId/messages` не меняется: файлы прикладывают только в новом чате, беседе и ветке.
- **`POST /api/threads/:threadId/fork`** — `edit` — тело отправки `SendMessageRequestSchema` без `sendKey`, и поля `files` в нём тоже нет: ответвление с правкой переносит в новое сообщение файлы правленой записи. `edit.text` может быть пустым, если у правленой записи есть файлы; пустая правка записи без файлов — 400 `VALIDATION_FAILED`.
- **`GET /api/threads/:threadId/files`** — файлы дерева беседы: `{ files }`, строки списка новыми сверху, без скрытых файлов снимков. 404 `THREAD_NOT_FOUND` — беседы нет, она чужая или удалена.
- **`GET /api/files/:fileId/content`** — байты файла для владельца и держателя; сведения о файле отдаёт `GET /api/files/:fileId` ([space design-sharing.md, Contract Definitions](../space/design-sharing.md#contract-definitions)). Заголовки: `Content-Type` — тип по сигнатуре для вида `image` и `pdf`, `text/plain; charset=utf-8` для вида `text`, `application/octet-stream` для прочего; всегда `Content-Disposition: attachment` с именем файла в UTF-8, `X-Content-Type-Options: nosniff`. 404 `FILE_NOT_FOUND` — файла нет, он не принадлежит сотруднику и не открыт ему, это скрытый файл снимка или номер не разобрать.
- **`GET /api/threads/:threadId/history`**, **`GET /api/agents/:agentId/history`** — в записях `task` и `user_message` добавлено `files`, в записи `tool_result` — `file`; в ждущем сообщении сотрудника (источник `user`) добавлено `files`.
- **`GET /api/auth/me`** — в ответ добавлено `maxFileMb`: предел размера файла.
- **`GET /api/admin/models`, `POST /api/admin/models`, `PATCH /api/admin/models/:id`** — у модели назначения `chat` добавлено поле `vision`; правка пишет аудит, как сегодня.
- **`GET /api/admin/files`** — предел размера файла: `{ maxFileMb, updatedAt }`.
- **`PUT /api/admin/files`** — задаёт предел, тело `{ maxFileMb }`. Возвращает новое значение с `updatedAt` и пишет `admin_change` с ключом `file_settings`. 400 `VALIDATION_FAILED` — не целое число от 1 до 25. Верхняя граница — `MAX_FILE_MB_MAX` из `contracts`: переписывание адресов Next обрывает тело больше 30 МБ, и при большем пределе API не успел бы ответить 413 (Risks).

**Сводка файла** (ответ загрузки, поле `files` записей и очереди, поле `file` результата `save_file`)

- `id` — uuid файла.
- `name` — имя файла, с которым его приложили или сохранили.
- `mediaType` — тип содержимого. Для картинки и PDF — тип по сигнатуре байтов, для файла агента — по расширению (`text/csv`, `text/markdown`, `application/json`, иначе `text/plain`), для прочего — тип от браузера, а без него `application/octet-stream`.
- `kind` — `image`, `pdf`, `text` или `other`.
- `size` — размер в байтах.

**Строка списка файлов** — сводка файла и ещё:

- `createdAt` — время загрузки или сохранения, ISO 8601.
- `addedBy` — `null`, если файл приложил сотрудник; иначе `{ agentId, name, chat }`: беседа агента, который сохранил файл, его имя запуска и `chat: true`, если это главный агент беседы вида `chat` (интерфейс пишет «Чат»).

**Ошибки** — тело по `ApiErrorSchema` из `contracts` (`statusCode`, `message`, `errorCode`, `reason`), как у остальных маршрутов; код стоит в `errorCode`. Другой сотрудник и отсутствие отвечают одинаково.

- `FILE_NOT_FOUND` — 404: файла нет, он не принадлежит сотруднику и не открыт ему или это скрытый файл снимка.

**Скрытый файл снимка** — файл со снимком открытого документа или со снимком упоминания собственной беседы владельца файла, проект которой ему не виден. Человеку такой файл не отдают, в том числе его владельцу; агент его читает.
- `FILE_TOO_LARGE` — 413: файл больше предела; в теле ещё `limitMb` — предел в мегабайтах. Это тело описывает своя схема в `contracts`, расширение `ApiErrorSchema`, как `StartRefusedErrorSchema`, и веб разбирает предел по ней.

**Инструменты модели** (тексты для модели на английском; формулировки — у реализации)

- `read_file` — аргументы `fileId`, `offset` (необязательно: строка, с которой начать, от 1, по умолчанию 1), `limit` (необязательно). Ответ — страница с заголовком, как у `read_tool_result`. Ошибка инструмента «file not found» — файла нет среди файлов агента; «file is not text» — вид не `text`; смещение за концом — как у `read_tool_result`.
- `save_file` — аргументы `name` и `content`. Ответ называет id, имя и размер; поле результата `file` — сводка. Ошибка «file is larger than N MB» — текст в UTF-8 больше предела, файл не записан. Имя длиннее 255 символов или с управляющими символами инструмент отклоняет, и файл не записан.
- `start_agent`, `start_deep_agent`, `task` — необязательное поле `files`: id файлов, которые получит каждый запущенный ребёнок. Элемент `items` у `task` — строка или объект `{ item, files }`: текст элемента и файлы только этого ребёнка. Ошибка «file not found» — id нет среди файлов вызывающего; ни одна задача не создана.
- `run_code` — необязательное поле `files`: id текстовых файлов, не больше 20 за вызов; повторы id убираются. Скрипт видит `input` — объект, где ключ — id, а значение — текст файла. Ошибки «file not found» и «file is not text» возвращает вызов, и скрипт не запускается.

**Модель видит**

- Строку о каждом вложении сообщения: id, имя, вид, размер и как его получить — байтами рядом, через `read_file` или никак, с причиной.
- После сжатия — список файлов агента в конце сводки: id, имя, вид, размер и кто добавил.

**Runtime settings**

- `file_settings.maxFileMb` — по умолчанию `20`; наибольший размер одного файла беседы в мегабайтах, целое от 1 до 25 (`MAX_FILE_MB_MAX`). Мегабайт — 1 048 576 байт, константа `MEGABYTE` из `contracts`: в этих единицах предел задаётся, проверяется и показывается. Действует на следующую загрузку и следующий вызов `save_file`; сохранённые файлы остаются.

### Data Model

- **`files`** — новая таблица: uuid, владелец (внешний ключ на сотрудника, каскад), кто добавил (внешний ключ на беседу агента, пусто для вложения сотрудника), имя, тип содержимого, вид, размер и байты `bytea`, время создания. Строку пишут только загрузка и `save_file`; правки у репозитория нет, а удаляет строку владелец файла, который добавил агент. Вместе с ней уходят держатели файла в `agent_shares`. Байты читаются только по id вместе с владельцем: для коллеги владельца называет `ItemAccess`.
- **`models.vision`** — отметка «видит картинки» модели каталога, по умолчанию `false`; у моделей эмбеддингов поля нет.
- **`settings`** — ключ `file_settings` в реестре и строка по умолчанию со значением `20`; CHECK ключей пересоздаётся генератором.
- **`messages.content`** — у `task` и `user_message` добавлено `files` (сводки, пустой список без файлов), у `tool_result` — `file` (сводка или `null`). Форма содержимого объявлена в `agents` и в `contracts`, и меняются обе. Колонка — `jsonb`, поэтому миграции содержимого нет.
- **`runtime_inbox`** — в содержимом сообщения `user_message` добавлено `files`.

Все изменения — только схема: базовая миграция генерируется заново, базы разработки и тестов пересоздаются, сохранять старые строки не нужно.

### State Transitions and Invariants

Файл беседы от загрузки до беседы:

```mermaid
---
title: "Файл беседы"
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
    [*] --> uploaded: POST /api/files
    [*] --> referenced: save_file
    uploaded --> referenced: сообщение назвало файл
    uploaded: загружен, виден только владельцу
    referenced: на него ссылается запись беседы
```

**Invariants**

1. Байты, имя и вид файла после записи не меняются. Удаляется только файл, который добавил агент (сохранённый или картинка инструмента), и только его владельцем; инструмент файлов не удаляет.
2. Агент читает файл, только если на него ссылается запись истории, которую он видит, и владелец файла — владелец задачи. Сотрудник может приложить любой свой файл, в том числе сохранённый агентом другой его беседы, и тогда агент этой беседы видит и его.
3. Сотрудник получает файл, только если он его владелец или файл ему открыт.
4. Файл больше предела, действующего в момент записи, не записывается.
5. Запись истории, которая ссылается на файл, несёт его сводку с первой минуты, и ответвление переносит её вместе с записью.

## Security Considerations

- **Authentication & Authorization**: все новые маршруты стоят под входом сотрудника, `/api/admin/files` и отметка `vision` — под `@AdminOnly()`. Загрузка пишет владельцем сотрудника сеанса; отправка принимает только его файлы; список идёт через `owned()` беседы и ссылки её дерева, а сведения и байты одного файла — через `ItemAccess`; инструменты берут агента и владельца из `ToolCaller`. Чужой и несуществующий объект отвечают одинаково (AC-03.4, AC-06.3).
- **Input Validation**: тело загрузки ограничено пределом при приёме, а не после: разборщик `multipart` маршрута принимает одну часть-файл и ни одного поля. Имя файла — не длиннее 255 символов и без управляющих символов, у загрузки и у `save_file`. Вид решается по сигнатуре и UTF-8, а не по заявленному типу. `maxFileMb` — целое от 1 до 25. Аргументы инструментов проверяют их схемы; `task` по-прежнему отклоняет лишние ключи.
- **Sensitive Data Handling**: ответ скачивания всегда вложение с `nosniff`, поэтому загруженный HTML или SVG не исполняется на адресе продукта. Лог файла — id, беседа, имя, вид, размер; содержимое, страницы `read_file`, `content` вызова `save_file` и `input` скрипта в лог и Sentry не попадают (NFR-01). Текст файла модель получает как результат инструмента, а изменяющие вызовы подтверждает сотрудник, как сегодня.

## Risks and Mitigation

- **Байты картинки и PDF через Mastra к провайдерам не проверены запросом** — типы `@ai-sdk/anthropic` 4.0.107, `@ai-sdk/google` 4.0.124 и `@ai-sdk/openai-compatible` 3.0.94 переводят картинку и PDF из байтов, но проход `Buffer` через список сообщений Mastra и приём PDF каждой моделью каталога Anthropic и Gemini не проверены. Вероятность средняя. Первая фаза сборки начинается спайком: картинка и PDF на Haiku 5.5 и на модели Gemini каталога, а у Gemini ещё GIF, которого нет в списке форматов его документации (до проверки адаптер Gemini GIF не принимает).
- **Пороги провайдеров взяты из их документации, а не из кода** — начальные значения адаптеров: у Anthropic картинка до 5 МБ и до 32 МБ за запрос, у Gemini и у совместимых с OpenAI до 20 МБ. Вероятность ошибки низкая; если провайдер отклонит вызов, шаг падает ошибкой провайдера, и порог правится в адаптере. Предел числа картинок в запросе правило не считает.
- **Картинки и PDF уходят в каждом шаге** — длинная беседа со вложениями дорожает, и шаг каждый раз читает их байты из базы (PRD, Assumptions and Risks). Деньги ограничивает квота; общий объём за вызов держит DC-7.
- **`read_file` читает файл целиком на каждую страницу** — CSV на 8 МБ при странице около 100 КБ читается из базы десятки раз. Для PoC это принято; чтение по диапазону байтов не нужно, пока это не стало заметно.
- **Файлы агента читаются из истории заново на каждое обращение** — каждая страница `read_file`, чтение файлов `run_code` (раз за вызов), проверка `files` при старте ребёнка и шаг сжатия заново собирают файлы агента из записей его истории, кроме чтения самого файла. Это повторное чтение базы принято для PoC.
- **Текст только в UTF-8** — вид `text` получают байты, которые читаются как UTF-8 без нулевого байта. CSV в cp1251 или UTF-16 получает вид `other`, и `read_file` и `run_code` отвечают «file is not text»; сотрудник пересохраняет файл в UTF-8.
- **`save_file` сохраняет не больше одного ответа модели** — около 16 000 токенов вывода, порядка 64 КБ, и `content` остаётся в аргументах вызова в истории и уходит модели в каждом следующем шаге, как текст `notepad_create`. Таблица инцидентов за неделю (UC-4) в это укладывается; дописывания по частям нет (PRD, FR-04).
- **Загруженные, но не отправленные файлы копятся в базе** — без очистки и квоты (PRD, Won't Have). База растёт; предел размера — единственное ограничение.
- **Предел тела у переписывания адресов Next** — Next 16.5.3 передаёт тело внешнего переписывания `/api/*` через тот же предел `experimental.proxyClientMaxBodySize` (10 МБ по умолчанию), что и запросы через `proxy.ts`: тело больше предела обрывается, и API получает обрыв (проверено через веб-адрес: тела 15 и 19 МБ проходят, тело больше 30 МБ обрывается). Часть `web` ставит `proxyClientMaxBodySize` в `apps/web/next.config.ts` в 30 МБ, поэтому `maxFileMb` не больше 25 (`MAX_FILE_MB_MAX`): 5 МБ остаются на накладные расходы `multipart`, и файл больше предела доходит до API, который отвечает 413. Поднять `MAX_FILE_MB_MAX` можно только вместе с пределом Next.
- **multer держит файл в памяти до записи** — до предела на каждую идущую загрузку. Сотрудников мало, и это принято для PoC.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-01 | Первая версия |
| 1.1 | 2026-12-01 | По дизайну `web`: тело ошибок — `ApiErrorSchema`, у 413 `FILE_TOO_LARGE` своя схема с `limitMb`; `edit` ответвления без `files`; `files` убрано из `POST /api/agents/:agentId/messages`; статус Approved |
| 1.2 | 2026-12-01 | По спайку фазы 1: предел тела Next действует и на переписывание `/api/*`, часть `web` поднимает `proxyClientMaxBodySize`; имя картинки для Anthropic — из строки о файле |
| 1.3 | 2026-12-02 | По раунду исправлений: `offset` у `read_file` необязателен; предел загрузки держит разборщик `multipart` маршрута, служба — только у `save_file`; проверка имени файла; `Content-Type` скачивания по виду; список файлов отбирается и по владельцу; `run_code` — не больше 20 файлов без повторов; можно приложить файл агента из другой своей беседы; риски повторного чтения истории и текста только в UTF-8 |
| 1.4 | 2026-12-02 | `maxFileMb` — целое от 1 до 25 (`MAX_FILE_MB_MAX`), `PUT /api/admin/files` выше 25 — 400 `VALIDATION_FAILED`, потому что предел тела Next — 30 МБ; мегабайт — `MEGABYTE` (1 048 576 байт) из `contracts` |
| 1.5 | 2026-12-06 | Чистка от устаревших описаний |
| 1.6 | 2026-12-12 | DC-10: лента ставит файл `save_file` нативной частью `file` за вызовом (chat-aui-model design-timeline.md, KD-5) |
| 1.7 | 2026-12-26 | Байты файла — по адресу `/api/files/:id/content` с доступом через `ItemAccess`, без беседы; владелец удаляет файл, который сохранил агент (space) |
| 1.7 | 2026-12-24 | Предел тела переписывания адресов проверен на Next 16.5.3 (Risks and Mitigation) |
| 1.8 | 2026-12-29 | По коду: скрытые файлы снимков не отдаются человеку (DC-2, Contract Definitions) |
