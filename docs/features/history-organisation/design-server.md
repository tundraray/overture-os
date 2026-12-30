# История бесед: закрепление, разделы, архив, переходы — дизайн части `server`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Часть хранит на сервере место каждой беседы сотрудника в его списке — закреплена, лежит в его разделе или стоит в группах по датам — и отметку архива, а также выгружает беседу в файл и загружает её обратно новой беседой. Место и архив — три колонки строки самой беседы, а разделы — новая маленькая таблица сотрудника со своим порядком. Список бесед отдаёт закреплённые и разделы целиком вместе с первой страницей по датам, архив читается своим маршрутом, а поиск умеет искать только в архиве. Файл выгрузки — один JSON из хранимых строк беседы: история главного агента, полные результаты его вызовов, документы и файлы беседы. Загрузка строит из такого файла новую беседу главного чата тем же путём, каким строится ответвление, только история приходит из файла. Ещё часть отдаёт лёгкий список сообщений беседы для оглавления.

- **Не меняется**: агенты, расписания, уведомления и счётчик ждущих решений не смотрят на архив; удаление беседы остаётся окончательным; форма записей истории не меняется.
- **Главный риск**: загруженный файл становится историей, которую читает агент, и подделанный файл может подсунуть ему ложные ответы ([Security Considerations](#security-considerations)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Место и архив — колонки корня `conversations`: время закрепления, раздел и время архивации; архив не трогает место

Беседа сотрудника — строка `conversations` без родителя, и её собственные отметки уже лежат там же: название, уровень уведомлений, отметка «прочитано». Место беседы — это две колонки: время закрепления и ссылка на раздел. Колонка `pinned_at` нужна, потому что закреплённые идут от последней закреплённой (PRD, Constraints), а время последнего обновления `updated_at` двигает каждая отправка. Одно место за раз (AC-01.2) держит проверка таблицы: у закреплённой беседы раздела нет. Ссылка на раздел — внешний ключ с обнулением при удалении раздела, поэтому удалённый раздел сам ставит свои беседы в группы по датам (AC-01.3).

Архив — третья колонка `archived_at`, время архивации. Она не меняет двух других, поэтому «Вернуть» просто убирает время, и беседа встаёт на прежнее место; если раздел за это время удалили, ключ уже обнулён, и беседа встаёт в группы по датам (AC-02.1). Время архивации задаёт порядок экрана архива (AC-07.1): `updated_at` для этого не годится, потому что сообщение в архивной беседе его двигает. Отметка удаления `runtime_tasks.deleted_at` не подошла: она стоит на каждой задаче дерева и прячет беседу из поиска и по адресу (PRD, Constraints). Все три колонки — только у корня, как другие колонки корня, и проверка корня это держит.

#### KD-2: Раздел — строка новой таблицы `conversation_sections` с целым номером в порядке; порядок пишется целиком одним запросом

Раздел — запись сотрудника с названием и местом в его порядке, и записи библиотеки для неё не подошли (PRD, Constraints). Упорядоченного вручную списка сотрудника в коде ещё нет, поэтому это новый паттерн [owner-ordered-list.md](../../code-system/patterns/owner-ordered-list.md). Новый раздел встаёт последним, как поле «Новый раздел» в конце блока разделов (`uxrd.md` HO-02).

Перестановку веб присылает целиком: список id разделов в новом порядке. Служба переписывает номера всех разделов сотрудника в одной транзакции: перечисленные — в присланном порядке, остальные — после них в прежнем порядке. «Переместить выше» и перетаскивание заголовка дают один и тот же запрос, а раздел, созданный в это время на другом устройстве, не теряется и не ломает запрос. Чужой или неизвестный id в списке пропускается без ошибки. Ничего у владельца он не меняет, а отказ на него требовал бы отдельной проверки.

#### KD-3: Страница по датам — беседы без закрепления, раздела и архива; первая страница несёт закреплённые и разделы целиком; архив — свой маршрут

Закреплённые и разделы не упорядочены по датам, поэтому курсор по `updated_at` пропускал бы или повторял их. Они приходят целиком в ответе без курсора, вместе с первой страницей по датам (`uxrd.md` HO-02), а страница по курсору их не несёт. Страница по датам читает те же строки тем же индексом и тем же курсором, только отбрасывает беседы с местом и архивные. Один запрос `GET /api/threads` отдаёт весь видимый порядок, и веб перечитывает его одной загрузкой на любое живое событие.

Условия места и архива стоят только в запросах списка, а не в общем чтении корней. Это чтение зовут ещё список агентов и счётчик ждущих решений, и архивная беседа должна оставаться в них, чтобы карточка ожидания в ней уведомляла как обычно (AC-02.4). Архив читается маршрутом `GET /api/archive` со своим контроллером: путь `/api/threads/archive` попал бы в маршрут `:threadId`, поэтому и поиск стоит своим маршрутом `/api/search`. Курсор архива устроен как курсор списка, только по времени архивации. Поиск получает фильтр «только архив» и время архивации в каждом совпадении (AC-02.5, AC-07.2).

#### KD-4: Закрепление, раздел беседы и архив шлют живое событие `summary` этой беседы; операции с разделами событий не шлют

Веб перечитывает первую страницу списка на `summary`, `state` и `deleted` (live-feed, `LiveChangeKind`), а первая страница несёт закреплённые и разделы. Поэтому любое изменение места или архива беседы шлёт существующее `summary` с её id, и другое устройство сотрудника видит его сразу. У открытой беседы то же событие перечитывает её сводку, и строка «В архиве» появляется или уходит. Новый вид события не нужен: его реакция совпала бы с реакцией на `summary`.

Создание, переименование, перестановка и удаление раздела событий не шлют: у них нет беседы-адресата, а событие сотрудника без беседы пришлось бы вводить ради одного списка. Другое устройство увидит их при следующем чтении списка — на любом событии беседы или при новой загрузке страницы. Так уже работает уровень уведомлений сотрудника (live-feed). AC-01.1 говорит именно о новой загрузке на другом устройстве.

#### KD-5: Файл выгрузки собирается из хранимых строк: история корня в форме хранения, полные результаты его вызовов, документы и файлы дерева в base64; больше `MAX_FILE_MB_MAX` выгрузка и загрузка отказывают

Хранимые строки беседы выгружаются без потерь, а вид истории для ленты — нет: в нём вызовы свёрнуты в ответ модели, а записи вызовов скрыты. Поэтому записи корня идут в файл в той форме, в какой лежат в `messages` (`HistoryContentSchemas` пакета `agents`), со своими номерами `seq` и временем. Полные результаты вызовов корня из `tool_results` идут рядом, чтобы агент новой беседы мог дочитать большой результат. Беседы сабагентов в файл не идут (PRD, Won't Have): их вызов и итоговый ответ уже есть в записях корня (AC-03.2).

Документы и файлы берутся по всему дереву — те же, что показывают вкладки «Документы» и «Файлы», потому что PRD говорит о документах и файлах беседы (FR-03). Отчёт глубокого агента и любой его документ лежат у беседы запуска, а не у корня. Байты файлов идут в base64 (PRD, Constraints). Записи читаются одним запросом в тот момент, когда пришёл запрос: выгрузка не ждёт агента и не отказывает, пока он отвечает (AC-03.4).

Предел файла выгрузки — `MAX_FILE_MB_MAX` из `contracts`, 25 МБ, наибольший файл, который переписывание адресов Next пропускает до API. Загрузка большего файла не дошла бы до сервера, поэтому выгрузка такого файла не создаёт и отвечает отказом с пределом. Так каждый файл выгрузки можно загрузить, и сервер не держит в памяти больше одного такого файла на запрос.

#### KD-6: Загрузка строит корень главного чата по правилам ответвления из присланной истории: номера и время записей сохраняются, id файлов и документов переписываются, а сводка беседы отдаёт `forkedFrom` без исходной беседы

Ответвление уже умеет то, что нужно загрузке (PRD, Constraints): создать корень, который ждёт сообщения, без вызова модели, положить в него чужие записи, закрыть неоконченные вызовы прерванными, дописать событие `forked` с объяснением для агента и отметить, до какой записи история унаследована. Загрузка проходит тот же путь, а отличий три. Версию берёт главный чат на текущей версии и модели новой беседы, как первое сообщение (AC-04.2). Записи приходят из файла, а не копией другой беседы. Документы и файлы пишутся новыми строками нового владельца. Путь «корень из готовой истории» общий для двух операций и записан паттерном [root-from-history.md](../../code-system/patterns/root-from-history.md).

Записи 2…N ложатся со своими `seq`, видом и временем, потому что сводка сжатия ссылается на номер записи, а AC-04.1 требует то же время сообщений. Id вызова у записи сервер выводит из её содержимого, как при обычной записи истории, поэтому в файле его нет. Записи пишутся пачками в той же транзакции. Первую запись `task` пишет запуск сессии, как у любого корня; он получает её текст, вложения, отметки и время из файла. Новые строки файлов и документов получают новые id; документ новой беседы — строка `documents` с текстом из файла, у которой беседа запуска и автор последней правки — новый корень. Каждый прежний id файла в записях и полных результатах заменяется новым: uuid уникален, поэтому замена строки находит и поля вложений, и аргументы `read_file`, и список файлов в сводке сжатия. Замена идёт одним проходом по тексту, и каждый найденный uuid ищется в карте прежних id, поэтому её время растёт с размером файла, а не с числом файлов. Id документа — целое число, его так не найти, поэтому переписывается только поле документа в отчёте сабагента. Файлы, которые сохранил агент, получают отметку «добавила новая беседа». Список файлов дерева берёт и файлы, добавленные беседой дерева, иначе файл, на который ссылалась только история сабагента, пропал бы из вкладки «Файлы».

Связи записей с другими строками источника и с его моделью загрузка снимает: отметку расписания и режим плана у сообщений, задачи сабагентов у делегирующего вызова и части рассуждения у ответов модели. Сабагентов источника в новом дереве нет, поэтому открытый делегирующий вызов закрывается прерванным, как любой другой. Рассуждение без подписи источника провайдер может отклонить на следующем ответе; текст ответа и его вызовы остаются.

Исходной беседы у загруженной нет, поэтому `forked_from_id` пуст, а `forked_through_seq` указывает на последнюю запись из файла. Сводка беседы отдаёт `forkedFrom` с пустым `threadId`, и веб рисует записи из файла как унаследованные: сабагентов этих записей в новом дереве нет. Новое поле сводки не понадобилось: унаследованные записи веб уже различает по `forkedFrom.throughSeq`. К названию источника сервер дописывает отметку, которую присылает веб на языке сотрудника, — «(импорт)» в русском интерфейсе (AC-04.1). Русского текста сервер не пишет: он живёт только в каталоге `ru`.

#### KD-7: Оглавление читает своим лёгким запросом записи корня трёх видов по `seq`

Окно истории для ленты отдаёт сто записей вместе со всем видом беседы — деревом агентов, решениями, очередью — и держит в себе результаты вызовов. Тысяча сообщений — это больше десяти таких окон, и NFR-03 так не выдержать. Оглавление читает один диапазон первичного ключа `messages` корня: записи `task`, `user_message` и `model_answer` по возрастанию `seq`, и из каждой берёт только номер, время, начало текста и имена вложений. Содержимое других записей запрос не читает.

Строку агента даёт ответ модели с текстом, в том числе посреди хода, и ответ без вызовов — конец хода. Ответ, в котором только вызовы инструментов, строки не даёт (AC-14.1), а ответ без текста и без вызовов даёт строку «Ответ без текста» (`uxrd.md` MC-15). Новый ответ веб видит по живому событию `entries` корня, которое приходит после коммита шага (AC-13.4), поэтому своего события у оглавления нет.

## Terms

- **Корень беседы** — строка `conversations` без родителя: беседа сотрудника с главным агентом. Беседы сабагентов — её дети.
- **Дерево беседы** — корень и все беседы агентов, которых он запустил прямо или через других агентов.
- **Запись истории** — строка `messages` беседы: номер `seq`, вид (`task`, `user_message`, `model_answer`, `tool_result` и другие), содержимое и время.
- **Форма хранения** — содержимое записи так, как оно лежит в базе (`HistoryContentSchemas` пакета `agents`), со всеми записями вызовов. Лента получает другую, свёрнутую форму.
- **Полный результат вызова** — строка `tool_results` рядом с записью `tool_result`: большой результат целиком, который агент дочитывает инструментом.
- **Живое событие** — событие `change` потока бесед сотрудника с id беседы и видом изменения (`LiveChangeKind`: `entries`, `state`, `summary`, `deleted`).
- **Место беседы**, **раздел**, **архив**, **выгрузка**, **загрузка**, **файл выгрузки**, **главный чат** — как в [PRD, Terms](./prd.md#terms).

## Part

- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md) (Drizzle и миграции), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md) (старт на версии записи), [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база, репозитории в `packages/db`), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) (каждая ссылка — внешний ключ)

**Out of scope**

- Список с закреплёнными и разделами, экран архива, строка «В архиве», палитра, клавиши, ссылки и вид «Оглавление» строит часть `web` по контракту ниже; палитра и ссылки операций на сервере не добавляют (PRD, Constraints).
- Счётчик ждущих решений `GET /api/agents/awaiting` считает и архивные беседы, как любые другие.
- Ответвление закреплённой, разложенной или архивной беседы даёт беседу в группах по датам и не в архиве.
- Загрузка не переносит разрешения беседы, карточки ожидания, расписания, связи с задачами трекера, истории сабагентов и список задач сессии (PRD, FR-04, Won't Have).
- Операции с разделами не шлют живых событий (KD-4).
- Массовые действия, автоархив и ручной порядок бесед внутри раздела (PRD, Won't Have).

**Constraints**

- **Архив не останавливает работу** (AC-02.2 – AC-02.4). Проверка владельца, отправка, срабатывание расписания и трекера, чтение агентов и уведомления не смотрят на архив: условия архива стоят только в запросах списка, архива и поиска.
- **Одинаковый ответ чужому** (NFR-01). Каждая новая операция с беседой проходит проверку владельца живой беседы и отвечает 404 `THREAD_NOT_FOUND` на чужую, удалённую и несуществующую; операция с разделом отвечает 404 `SECTION_NOT_FOUND` так же. Права администратора обхода не дают. Это проверяет e2e-тест с двумя сотрудниками на каждую новую операцию.
- **Лог без содержимого** (NFR-02). Выгрузка и загрузка пишут в лог сотрудника, беседу, размер файла выгрузки, число записей, документов и файлов и исход; текст записей, документов и байты файлов в лог не идут.
- **Оглавление за 2 с на 1 000 сообщений** (NFR-03) — один запрос по диапазону первичного ключа корня без чтения содержимого других записей (KD-7).
- **Список за 300 мс на 200 бесед** (project-context) — страница по датам идёт индексом владельца; закреплённые и разделы — два запроса, а состояния бесед всех трёх групп читаются одним запросом.
- **Пределы тела.** Переписывание адресов Next пропускает тело до 30 МБ, поэтому загрузка принимает не больше `MAX_FILE_MB_MAX`, а выгрузка такого файла не создаёт (KD-5). Общий разборщик JSON на 2 МБ загрузки не касается: файл идёт частью `multipart/form-data`.
- **Без русского на сервере.** Отметку «(импорт)» в названии присылает веб (KD-6).
- **Схема и база.** Миграция только меняет схему: базовая миграция генерируется заново, базы разработки и тестов пересоздаются. Новых переменных окружения и настроек нет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Колонки места и архива корня `conversations` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | пробовали `runtime_tasks.deleted_at`: она стоит на всём дереве и прячет беседу везде (KD-1) |
| Таблица `conversation_sections`, её репозиторий и служба | [owner-ordered-list.md](../../code-system/patterns/owner-ordered-list.md) — новый паттерн, KD-2 | new | пробовали записи библиотеки (PRD, Constraints) и `send_keys`; упорядоченного списка сотрудника в коде нет |
| Маршруты `/api/sections` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | reused | свой контроллер: у разделов нет беседы, к которой их привязать |
| Чтения списка: даты без места, места целиком, архив | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | отдельные запросы рядом с общим чтением корней, которое зовут список агентов и счётчик (KD-3) |
| Маршрут `GET /api/archive` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | reused | свой контроллер, как у поиска: путь под `threads` попал бы в `:threadId` |
| Фильтр архива в поиске | [full-text-read.md](../../code-system/patterns/full-text-read.md) | extended | одно условие на корень найденного места для трёх видов совпадений |
| Выгрузка и загрузка | [binary-route.md](../../code-system/patterns/binary-route.md) | extended | ответ-вложение; приём `multipart` с пределом `MAX_FILE_MB_MAX` и одним полем отметки |
| Загрузка беседы | [root-from-history.md](../../code-system/patterns/root-from-history.md) — новый паттерн, KD-6 | extended | хвост ответвления (`copyHistory`) после вставки присланных записей с их `seq` и временем |
| Время первой записи нового корня | [agent-launch.md](../../code-system/patterns/agent-launch.md) | extended | запуск сессии пишет `task` со временем из файла, а не текущим |
| Чтение оглавления | — | new | окно `history` тяжелее в разы: несёт весь вид беседы (KD-7) |

## Acceptance Criteria

Критерии DC-n — критерии этого дизайна. Элементы UXRD цитируются с префиксом «UXRD», потому что у UXRD свои KD-n.

### FR-01: Место беседы и разделы хранятся у сотрудника

- From the PRD: AC-01.1, AC-01.2, AC-01.3
- Закреплённой беседы, беседы в разделе и архивной беседы нет на страницах по датам; закреплённые и разделы с их беседами приходят целиком только в ответе без курсора (DC-1).
- Беседа, которую кладут в чужой или несуществующий раздел, остаётся на прежнем месте, а ответ — 404 `SECTION_NOT_FOUND` (DC-2).
- Новый раздел встаёт последним. После `PUT /api/sections/order` перечисленные разделы стоят в присланном порядке, остальные — после них в прежнем порядке, а чужие и неизвестные id ничего не меняют (DC-3).
- Пустой раздел приходит в списке с пустым списком бесед (UXRD HO-02) (DC-4).

### FR-02: Архив

- From the PRD: AC-02.1, AC-02.2, AC-02.3, AC-02.4, AC-02.5, AC-02.6
- Архивная беседа стоит в `GET /api/archive` по времени архивации от новых и не стоит ни среди закреплённых, ни в разделах, ни на страницах по датам (DC-5).
- Сообщение сотрудника, расписания или ответ агента в архивной беседе двигают её `updatedAt`, но не время архивации (DC-6).
- Поиск с `archived=true` находит совпадения только в архивных беседах, а каждое совпадение любого поиска несёт `archivedAt` (DC-7).
- Список агентов и счётчик ждущих решений учитывают архивные беседы (DC-8).

### FR-03: Выгрузка беседы в файл

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5
- Файл выгрузки — JSON с отступами: отметка формата, название, все записи корня в форме хранения по `seq`, полные результаты вызовов корня, документы и файлы дерева с байтами в base64 (DC-9).
- Беседа, файл выгрузки которой был бы больше `MAX_FILE_MB_MAX`, не выгружается: ответ 422 `EXPORT_TOO_LARGE` с пределом (DC-10).

### FR-04: Загрузка беседы из файла

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7, AC-04.8, AC-04.9
- Записи новой беседы до события `forked` совпадают с записями файла видом, `seq`, временем и содержимым, кроме id файлов и документов и снятых связей с источником (KD-6) (DC-11).
- Id файлов и документов в записях указывают на новые строки новой беседы: вложение скачивается, а отчёт открывает документ новой беседы (DC-12).
- Неоконченные вызовы файла закрыты прерванными результатами, и беседа ждёт сообщения сотрудника (DC-13).
- Сводка новой беседы несёт `forkedFrom` с `threadId: null`, `title: null` и `throughSeq` — номером последней записи из файла (DC-14).
- Файл больше `MAX_FILE_MB_MAX` отклоняется 413 `FILE_TOO_LARGE` с пределом, до разбора (DC-15).
- Название — название источника, пробел и присланная отметка; у беседы без названия оно остаётся пустым (DC-16).

### FR-14: Список сообщений для оглавления

- From the PRD: AC-14.1, AC-14.2
- Строку агента даёт ответ модели с текстом или без вызовов; ответ только с вызовами строки не даёт (DC-17).
- Текст строки — первые 200 символов текста сообщения; у сообщения без текста он пуст, а у сообщения сотрудника строка несёт имена его вложений (DC-18).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — место, архив, выгрузка"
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
    @keyframes lit_hos2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_hos2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник наводит порядок"])
    subgraph os["Overture OS"]
        web["1 · web<br/>список, архив, оглавление"]
        api["2 · api<br/>беседы и разделы"]
        pg[("Postgres<br/>беседы, разделы, история")]
    end
    entry --> web
    web e1@-->|"место, архив, файл"| api
    api e2@-->|"отметки, новая беседа"| pg
    pg e3@-->|"строки и байты"| api
    api e4@-->|"списки, файл выгрузки"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_hos2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_hos2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_hos2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_hos2 4.8s linear 3.6s infinite
    class entry entry
    class api,pg changed
    class web unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Контейнеры — `api`, `web` и Postgres. Файл выгрузки идёт через переписывание адресов `/api/*` веба тем же путём, что вложения беседы, поэтому его размер держит тот же предел (KD-5). В Postgres место беседы держат таблица `conversation_sections` и три колонки корня беседы.

#### C3 · Components: api

**api — место беседы, архив и разделы**

```mermaid
---
title: "C3 · Components — api, место и архив"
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
    @keyframes lit_hoc3a{0%,30%{stroke:#991b1b;stroke-width:6px}33.3%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ web: место, архив"])
    subgraph apiBox["api"]
        thr["1 · ThreadsController<br/>место и архив беседы"]
        conv["2 · ConversationsService<br/>владелец, запись, сигнал"]
        crepo["3 · ConversationsRepository<br/>колонки корня"]
        live["LiveHub<br/>события владельца"]
    end
    pg[("Postgres")]
    entry --> thr
    thr e1@-->|"место, архив"| conv
    conv e2@-->|"колонки места"| crepo
    crepo e3@-->|"строка корня"| pg
    conv -->|"summary после коммита"| live
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3a 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3a 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3a 3.6s linear 2.4s infinite
    class entry entry
    class thr,conv,crepo changed
    class live,pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
```

`ConversationsService` пишет место и архив так же, как уровень уведомлений: запись идёт через проверку «своя живая беседа» репозитория, и на чужую или удалённую беседу запись не находит строки, а служба отвечает «не найдено». В той же транзакции служба шлёт `summary` (KD-4). Раздел для места служба ищет по id и владельцу, поэтому беседу нельзя положить в чужой раздел.

**api — разделы**

```mermaid
---
title: "C3 · Components — api, разделы"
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
    @keyframes lit_hoc3s{0%,30%{stroke:#991b1b;stroke-width:6px}33.3%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ web: раздел"])
    subgraph apiBox["api"]
        sec["1 · контроллер разделов<br/>/api/sections"]
        ssvc["2 · служба разделов<br/>порядок и владелец"]
        srepo["3 · репозиторий разделов<br/>строки разделов"]
    end
    pg[("Postgres")]
    entry --> sec
    sec e1@-->|"название, порядок"| ssvc
    ssvc e2@-->|"номера в порядке"| srepo
    srepo e3@-->|"строки разделов"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3s 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3s 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3s 3.6s linear 2.4s infinite
    class entry entry
    class sec,ssvc,srepo new
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
```

Служба разделов создаёт, переименовывает, удаляет и переставляет разделы сотрудника; перестановка переписывает номера всех его разделов в одной транзакции (KD-2). Удаление обнуляет ссылку у бесед раздела внешним ключом.

**api — список бесед и архив**

```mermaid
---
title: "C3 · Components — api, список бесед"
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
    @keyframes litr_hoc3b{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/threads"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController<br/>страница списка"]
        arch["контроллер архива<br/>GET /api/archive"]
        svc["2 · ConversationsService<br/>места и состояния"]
        crepo["3 · ConversationsRepository<br/>корни по местам"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"владелец, курсор"| svc
    svc e2@-->|"закреплённые, разделы, даты"| crepo
    crepo e3@-->|"чтение"| pg
    pg e4@-->|"строки корней"| crepo
    crepo e5@-->|"строки корней"| svc
    svc e6@-->|"группы и состояния"| ctl
    arch -->|"страница архива"| svc
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3b 7.2s linear 6s infinite
    class entry entry
    class svc,crepo changed
    class arch new
    class ctl,pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`ConversationsService` читает группы прямо из `ConversationsRepository`, тремя запросами рядом с общим `roots`: страницу по датам без бесед с местом и без архивных (`datePage`), все закреплённые и разложенные беседы вне архива (`placedRoots`) и страницу архива по времени архивации (`archivePage`). Все три читают только живые корни владельца. Без курсора `ConversationsService` читает ещё разделы сотрудника в его порядке репозиторием разделов, раскладывает беседы по разделам и читает состояния бесед всех групп одним запросом. Поиск остаётся в `ConversationSearchService` и получает одно условие на корень найденного места: оно действует для совпадений в названии, в сообщении и в сохранённом результате (KD-3).

**api — загрузка беседы**

```mermaid
---
title: "C3 · Components — api, загрузка беседы"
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
    @keyframes lit_hoc3c{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST /api/threads/import"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController<br/>приём тела до предела"]
        svc["2 · ConversationsService<br/>владелец и лог"]
        start["3 · ConversationCopies<br/>разбор и главный чат"]
        files["ConversationFiles<br/>вид по байтам"]
        repos["4 · репозитории db<br/>корень, записи, документы"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"байты, отметка"| svc
    svc e2@-->|"файл выгрузки"| start
    start e3@-->|"строки новой беседы"| repos
    repos e4@-->|"одна транзакция"| pg
    start -->|"байты файлов"| files
    files -->|"строки files"| pg
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3c 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3c 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3c 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_hoc3c 4.8s linear 3.6s infinite
    class entry entry
    class ctl,svc,start,files,repos changed
    class pg unchanged
    class apiBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
```

`ConversationCopies` держит загрузку рядом с ответвлением: обе создают корень из готовой истории. До транзакции операция разбирает файл схемой файла выгрузки из пакета `agents`, сверяет каждый файл внутри с текущим пределом файла беседы и выбирает версию и модель главного чата через `AgentStarts.startRun` (`resolveStart`), как первое сообщение. В транзакции она создаёт корень, пишет файлы через `ConversationFiles` (вид решают байты, как при загрузке вложения), документы, записи и полные результаты, а затем идёт хвост ответвления (KD-6). Беседа появляется целиком или не появляется совсем.

**api — выгрузка беседы**

```mermaid
---
title: "C3 · Components — api, выгрузка беседы"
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
    @keyframes litr_hoc3d{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/threads/:threadId/export"])
    subgraph apiBox["api"]
        ctl["1 · ThreadsController<br/>ответ-вложение"]
        svc["2 · ConversationsService<br/>владелец и лог"]
        view["3 · ConversationOperations<br/>сборка файла"]
        repos["4 · репозитории db<br/>записи, результаты, документы, файлы"]
    end
    pg[("Postgres")]
    entry --> ctl
    ctl e1@-->|"беседа"| svc
    svc e2@-->|"своя беседа"| view
    view e3@-->|"строки дерева"| repos
    repos e4@-->|"чтение"| pg
    pg e5@-->|"строки и байты"| view
    view e6@-->|"текст JSON"| svc
    svc e7@-->|"файл выгрузки"| ctl
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_hoc3d 8.4s linear 7.2s infinite
    class entry entry
    class ctl,svc,view,repos changed
    class pg unchanged
    class apiBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

`ConversationOperations.exportFile` собирает файл выгрузки. Строки оглавления `ConversationsService` читает прямо из `MessagesRepository.outline` (KD-7). Перед чтением байтов сборка складывает размеры файлов дерева: если их base64 уже больше предела, байты не читаются. Готовый текст сверяется с пределом ещё раз, потому что история и результаты тоже занимают место (KD-5). `ThreadsController` отдаёт файл ответом-вложением без имени: имя файла даёт веб (`uxrd.md` MC-10).

### Runtime Flows

#### Flow 1: Беседа ложится в новый раздел, другое устройство видит порядок

**Starts when:** сотрудник выбирает «Переложить в раздел» → «Новый раздел» и вводит название, for AC-01.1, AC-01.2

```mermaid
---
title: "Беседа в новом разделе"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_hof1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_hof1 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_hof1 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_hof1 12s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_hof1 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_hof1 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_hof1 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_hof1 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_hof1 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_hof1 12s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_hof1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: POST /api/sections, название
    API->>DB: раздел последним в порядке
    API-->>E: 201 раздел
    E->>API: PUT /api/threads/:threadId/place, раздел
    alt раздел чужой или его нет
        API-->>E: 404 SECTION_NOT_FOUND
    else свой раздел
        API->>DB: раздел беседы, закрепление снято, summary
        API-->>E: 204
        API->>E: change summary на другие вкладки
        E->>API: GET /api/threads
        Note over API,DB: закреплённые, разделы и страница по датам
        API-->>E: pinned, sections, threads
    end
```

Раздел и место беседы — два запроса: если второй не прошёл, пустой раздел остаётся, а веб показывает ошибку места (`uxrd.md` MC-6). Закрепление идёт тем же маршрутом места и снимает раздел; «Убрать из раздела» и «Открепить» ставят место «по датам» (AC-01.2). Удаление раздела обнуляет ссылку у всех его бесед, в том числе архивных, и не шлёт событий (AC-01.3, KD-4).

#### Flow 2: Беседа уходит в архив, агент дописывает ответ, беседа возвращается

**Starts when:** сотрудник архивирует беседу, в которой работает агент, for AC-02.1, AC-02.2, AC-02.3

```mermaid
---
title: "Архив и возврат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_hof2{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_hof2 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_hof2 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_hof2 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_hof2 12s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_hof2 12s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_hof2 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_hof2 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_hof2 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_hof2 12s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_hof2 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: PUT /api/threads/:threadId/archived, true
    API->>DB: время архивации, место не тронуто, summary
    API-->>E: 204
    Note over API,DB: агент дописывает ответ, updated_at растёт, архив остаётся
    E->>API: GET /api/archive
    Note over API,DB: архивные корни по времени архивации
    API-->>E: архивные беседы, новые сверху
    E->>API: PUT /api/threads/:threadId/archived, false
    API->>DB: время архивации убрано, summary
    API-->>E: 204
    E->>API: GET /api/threads
    Note over API,DB: беседа снова в разделе или в датах
    API-->>E: беседа на прежнем месте
```

Агент, расписание и трекер пишут в архивную беседу прежним путём: их запросы проверяют только, что беседа своя и живая (AC-02.2, AC-02.3). Ожидающая карточка архивной беседы уведомляет по прежним правилам, потому что счётчик и события внимания архив не видят (AC-02.4). Удаление архивной беседы — прежнее `DELETE /api/threads/:threadId`: отметка удаления прячет её и из архива, и из поиска (AC-02.6).

#### Flow 3: Выгрузка беседы

**Starts when:** сотрудник выбирает «Выгрузить в файл» в меню беседы, for AC-03.1, AC-03.2, AC-03.3, AC-03.4, AC-03.5

```mermaid
---
title: "Выгрузка беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_hof3{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_hof3 4.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_hof3 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_hof3 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_hof3 4.8s linear 3.6s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/threads/:threadId/export
    alt беседы нет, она чужая или удалена
        API-->>E: 404 THREAD_NOT_FOUND
    else файл был бы больше предела
        Note over API,DB: размеры файлов дерева или готового текста
        API-->>E: 422 EXPORT_TOO_LARGE с пределом
    else своя беседа
        Note over API,DB: записи корня, полные результаты, документы и файлы дерева
        API-->>E: файл выгрузки вложением
    end
```

Выгрузка ничего не пишет и никого не ждёт: идущий ход агента продолжается, а в файл попадают записи, которые уже закоммичены (AC-03.4). Полные результаты, документы и файлы читаются отдельными запросами после записей, поэтому документ или файл, записанный в эти миллисекунды, может войти в файл без записи, которая на него ссылается; загрузке это не мешает.

#### Flow 4: Загрузка беседы из файла

**Starts when:** сотрудник выбирает файл кнопкой загрузки у «Нового чата», for AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5, AC-04.6, AC-04.7, AC-04.8, AC-04.9

```mermaid
---
title: "Загрузка беседы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_hof4{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_hof4 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_hof4 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_hof4 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_hof4 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_hof4 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_hof4 8.4s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_hof4 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: POST /api/threads/import, файл и отметка
    alt тело больше MAX_FILE_MB_MAX
        API-->>E: 413 FILE_TOO_LARGE с пределом
    else не файл выгрузки или повреждён
        API-->>E: 400 IMPORT_INVALID
    else файл внутри больше предела файла беседы
        API-->>E: 413 IMPORT_FILE_TOO_LARGE с именем
    else файл принят
        API->>DB: корень главного чата, файлы, документы, записи
        Note over API,DB: одна транзакция, модель не вызывается
        API->>E: change state
        API-->>E: 201 сводка новой беседы
    end
```

В одной транзакции пишутся корень и сессия главного чата с первой записью из файла, строки файлов и документов нового владельца, записи 2…N со своими `seq` и временем и полные результаты корня. Затем идёт хвост ответвления: прерванные результаты для неоконченных вызовов, событие `forked` с причиной загрузки, `forked_through_seq` на последней записи из файла и отметка «прочитано» на событии, чтобы беседа не показалась новым ответом. Сообщение, которое ждало в очереди исходной беседы, в файл не попадает: очередь — не история. Если главный чат сотруднику недоступен, ответ — 409 `START_REFUSED`, как у первого сообщения, и ничего не пишется. Событие `state` шлёт создание корня, как у ответвления, и новая беседа встаёт первой в «Сегодня» (AC-04.1).

#### Flow 5: Строки оглавления

**Starts when:** веб открывает вид «Оглавление» или получает `entries` корня при открытом виде, for AC-14.1, AC-14.2

```mermaid
---
title: "Строки оглавления"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_hof5{0%,30%{stroke:#1d4ed8;stroke-width:6px}33.3%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_hof5 3.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_hof5 3.6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_hof5 3.6s linear 2.4s infinite}
---
sequenceDiagram
    actor E as сотрудник в web
    box Overture OS
        participant API as api
        participant DB@{ "type": "database" } as Postgres
    end
    E->>API: GET /api/threads/:threadId/outline
    alt беседы нет, она чужая или удалена
        API-->>E: 404 THREAD_NOT_FOUND
    else своя беседа в списке или в архиве
        Note over API,DB: записи корня трёх видов по seq, начало текста и имена файлов
        API-->>E: строки оглавления
    end
```

Архивная беседа проходит ту же проверку владельца, что и любая живая (AC-14.2). Записи сабагентов в оглавление не попадают: запрос читает только корень, а его отчёты сабагентов — записи `child_report`, которых оглавление не берёт.

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Чужая, удалённая и несуществующая беседа отвечают 404 `THREAD_NOT_FOUND`, чужой и несуществующий раздел — 404 `SECTION_NOT_FOUND`; id не в форме uuid отвечает так же.

**Список и место беседы**

- **`GET /api/threads`** — без `cursor` ответ несёт `threads` — первую страницу групп по датам, `pinned` — все закреплённые беседы от последней закреплённой к первой и `sections` — все разделы сотрудника в его порядке. С `cursor` ответ несёт следующую страницу `threads`, а `pinned` и `sections` — `null`. В `threads` нет закреплённых, разложенных и архивных бесед; страница — `THREAD_PAGE_SIZE` бесед по времени активности. Каждая беседа трёх групп — сводка беседы с `state`.
- **`PUT /api/threads/:threadId/place`** — ставит беседу на место. Тело — одно из трёх: `{ place: "pinned" }` закрепляет беседу с текущим временем и убирает её из раздела; `{ place: "section", sectionId }` кладёт её в раздел и снимает закрепление; `{ place: "dates" }` ставит её в группы по датам. Архив место не трогает: у архивной беседы меняется место, куда она вернётся. Возвращает 204 и шлёт `summary`. Ошибки: 404 `THREAD_NOT_FOUND`, 404 `SECTION_NOT_FOUND`, 400 `VALIDATION_FAILED`.
- **`PUT /api/threads/:threadId/archived`** — тело `{ archived }`. `true` ставит время архивации на текущее, `false` убирает его. Место беседы не меняется. Возвращает 204 и шлёт `summary`. Ошибки: 404 `THREAD_NOT_FOUND`, 400 `VALIDATION_FAILED`.
- **`GET /api/archive`** — query `cursor`, как у списка. Возвращает `{ threads, nextCursor }`: сводки архивных бесед по времени архивации от новых, не больше `THREAD_PAGE_SIZE`, без `state`. Ошибка: 400 `INVALID_CURSOR` на испорченный курсор, в том числе с id строки не в форме uuid, как у списка.
- **`GET /api/search`** — необязательный `archived` со значением `true` в query оставляет только совпадения в архивных беседах; без него поиск идёт по всем беседам. Каждое совпадение несёт `archivedAt` своей беседы.

**Разделы**

- **`POST /api/sections`** — тело `{ name }`. Создаёт раздел последним в порядке сотрудника. Возвращает 201 и раздел `{ id, name }`. Ошибка: 400 `VALIDATION_FAILED`.
- **`PATCH /api/sections/:sectionId`** — тело `{ name }`. Возвращает раздел. Ошибки: 404 `SECTION_NOT_FOUND`, 400 `VALIDATION_FAILED`.
- **`DELETE /api/sections/:sectionId`** — удаляет раздел. Его беседы, в том числе архивные, переходят в группы по датам. Возвращает 204. Ошибка: 404 `SECTION_NOT_FOUND`.
- **`PUT /api/sections/order`** — тело `{ sectionIds }`. Перечисленные разделы сотрудника встают в присланном порядке, остальные — после них в прежнем порядке; чужие и неизвестные id пропускаются. Возвращает 204. Ошибка: 400 `VALIDATION_FAILED`.

Название раздела после обрезки пробелов — от 1 до `THREAD_TITLE_MAX_LENGTH` символов, как название беседы. Операции с разделами живых событий не шлют (KD-4).

**Выгрузка, загрузка, оглавление**

- **`GET /api/threads/:threadId/export`** — файл выгрузки беседы. Заголовки: `Content-Type: application/json; charset=utf-8`, `Content-Disposition: attachment` без имени, `X-Content-Type-Options: nosniff`. Ошибки: 404 `THREAD_NOT_FOUND`; 422 `EXPORT_TOO_LARGE` с `limitMb` — файл был бы больше `MAX_FILE_MB_MAX`.
- **`POST /api/threads/import`** — тело `multipart/form-data`: часть `file` — файл выгрузки и текстовое поле `titleSuffix` — отметка к названию, от 1 до 40 символов после обрезки пробелов. Других частей и полей тело не несёт. Создаёт беседу главного чата сотрудника и возвращает 201 со сводкой беседы. Название — название источника, пробел и отметка, обрезанное до `THREAD_TITLE_MAX_LENGTH`; у источника без названия название остаётся пустым. Ошибки:
  - 413 `FILE_TOO_LARGE` с `limitMb` — тело больше `MAX_FILE_MB_MAX`;
  - 400 `IMPORT_INVALID` — файл не разбирается как файл выгрузки: нет отметки формата, не JSON или JSON вложен слишком глубоко, в нём есть символ U+0000, запись или файл не по схеме, номера записей не растут, первая запись не `task`, повторяются id вызова инструмента, запись одного вида у одного вызова или полный результат одного вызова;
  - 413 `IMPORT_FILE_TOO_LARGE` с `fileName` и `limitMb` — файл беседы внутри больше текущего предела `file_settings.maxFileMb`; называется первый такой файл;
  - 409 `START_REFUSED` — главный чат сотруднику сейчас недоступен, тело как у первого сообщения;
  - 400 `VALIDATION_FAILED` — нет части `file` или поля `titleSuffix`.
- **`GET /api/threads/:threadId/outline`** — возвращает `{ rows }`: строки оглавления по возрастанию `seq`, все сразу. Ошибка: 404 `THREAD_NOT_FOUND`.

**Сводка беседы** (`ThreadSummary`) — добавлены поля, а одно поле изменено:

- `pinned` — беседа закреплена.
- `sectionId` — id раздела беседы или `null`. У архивной беседы — раздел, куда она вернётся.
- `archivedAt` — время архивации, ISO 8601, или `null`, если беседа не в архиве.
- `forkedFrom.threadId` — `null`, когда история беседы пришла из файла выгрузки. Тогда `title` тоже `null`, а `throughSeq` — номер последней записи из файла. Существующие потребители — разделитель ответвления в ленте, вкладка сабагента и значок ответвления в списке — получают `null` только у загруженной беседы; как её показать, решает часть `web`.

**Раздел списка** (элемент `sections`)

- `id` — uuid раздела.
- `name` — название раздела.
- `threads` — беседы раздела вне архива, сводки с `state`, по `updatedAt` от новых; пустой список у пустого раздела.

**Строка оглавления**

- `seq` — номер записи; по нему веб прокручивает ленту, как к совпадению поиска.
- `author` — `user` у первой записи беседы и сообщений сотрудника, включая сообщения расписания и трекера, или `agent` у ответа главного агента.
- `text` — первые 200 символов текста сообщения как он хранится, с разметкой; пустая строка у сообщения без текста.
- `files` — имена вложений сообщения сотрудника по порядку, без скрытых файлов снимков ([conversation-files design-server.md](../conversation-files/design-server.md#contract-definitions)); у строки агента пустой список. Непустой список — отметка вложения.
- `at` — время записи, ISO 8601.

**Файл выгрузки** — JSON с отступами в два пробела, в UTF-8:

- `format` — всегда `"overture-os.conversation"`; без неё загрузка отвечает `IMPORT_INVALID`. Формат существует в одной версии (PRD, Constraints).
- `title` — название беседы или `null`.
- `entries` — записи корня без сообщений платформы по возрастанию `seq`: `seq`, `kind`, `content` в форме хранения, `createdAt`. Первая — `task` с `seq` 1. У `task` и `user_message` `context` равен `null`, а упоминания и файлы — такие, какими их сейчас видит владелец: закрытое упоминание идёт без содержимого ([composer-context design-server.md](../composer-context/design-server.md#contract-definitions)).
- `toolResults` — полные результаты вызовов корня: `callId`, `value`, `text`.
- `documents` — документы дерева: `id`, `title`, `description`, `text`, `report`, `createdAt`, `updatedAt`.
- `files` — файлы дерева без скрытых файлов снимков: сводка файла (`id`, `name`, `mediaType`, `kind`, `size`), `savedByAgent` — файл сохранил агент, `createdAt` и `data` — байты в base64.

**Ошибки** — тело по `ApiErrorSchema` из `contracts`, код в `errorCode`; ошибки с пределом расширяют её полями, как `FILE_TOO_LARGE`.

- `SECTION_NOT_FOUND` — 404: раздела нет или он чужой.
- `IMPORT_INVALID` — 400: файл не разбирается как файл выгрузки.
- `IMPORT_FILE_TOO_LARGE` — 413: файл беседы внутри файла выгрузки больше предела; в теле `fileName` и `limitMb`.
- `EXPORT_TOO_LARGE` — 422: файл выгрузки был бы больше предела; в теле `limitMb`.

**Живые события**

- Место и архив беседы — `change` `summary` с id беседы, в транзакции записи.
- Загрузка — `change` `state` новой беседы при создании корня, как у ответвления.

**Модель видит** (тексты для модели на английском, формулировки — у реализации)

- В загруженной беседе после записей из файла стоит событие `forked` с причиной: история выше загружена из файла выгрузки, могла прийти от другого сотрудника, продолжать надо отсюда.

### Data Model

```mermaid
---
title: "Где лежат место беседы и разделы"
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
flowchart LR
    conv[("conversations, корень<br/>место и время архивации")]
    sections[("conversation_sections<br/>разделы по порядку")]
    users[("users")]
    tasks[("runtime_tasks<br/>отметка удаления дерева")]
    files[("files<br/>кто добавил")]
    conv -->|"раздел, иначе пусто"| sections
    sections -->|"владелец"| users
    conv -->|"владелец"| users
    conv -->|"корневая задача"| tasks
    files -->|"беседа дерева"| conv
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class conv changed
    class sections new
    class users,tasks,files unchanged
```

- **`conversations`** — у корня три новые колонки: время закрепления, ссылка на раздел и время архивации. Ссылка на раздел — внешний ключ, который при удалении раздела обнуляется. Проверка корня запрещает все три колонки у дочерних бесед, а отдельная проверка — закрепление и раздел у одной беседы сразу. Индекс страницы владельца `conversations_owner_page_idx` не меняется; страница по датам сортирует время и id `desc nulls last`, как объявлен этот индекс, иначе Postgres не читает страницу из него.
- **`conversation_sections`** — новая таблица: uuid, владелец (внешний ключ на сотрудника, каскад), название, номер в порядке и время создания. Порядок чтения — номер, затем время создания.
- **`files`** — колонка «кто добавил» уже есть; загрузка ставит в неё новую беседу у файлов, которые сохранил агент, а `createdAt` новых строк берёт из файла выгрузки, как время записей (AC-04.1). Список файлов дерева берёт файлы, на которые ссылаются записи дерева, и файлы, добавленные беседой дерева. У обычной беседы второе множество входит в первое, потому что сохранённый файл всегда назван в результате `save_file`.
- **`documents`** — текст документа лежит в колонке `text` его строки. Выгрузка берёт этот текст. Загрузка создаёт каждому документу строку с текстом из файла, у которой беседа запуска и автор последней правки — новый корень. Признак «пишется» список документов ставит только документу, беседа запуска которого — не корень и ещё работает: корень не заканчивается, поэтому документ корня, в том числе загруженный, список отдаёт с `writing: false`. Загрузка сохраняет `createdAt` и `updatedAt` документов из файла выгрузки, как время записей (AC-04.1).
- **`messages`**, **`tool_results`** — загрузка пишет строки с присланными номерами и временем; первую запись `task` пишет запуск сессии с временем из файла.

Все изменения — только схема: базовая миграция генерируется заново, базы разработки и тестов пересоздаются, сохранять старые строки не нужно.

### State Transitions and Invariants

Состояния места беседы и переходы между ними — на схеме PRD [«Место беседы в списке и в архиве»](./prd.md#где-стоит-беседа): место задают время закрепления и раздел, архив — время архивации, удаление — прежняя отметка дерева.

**Invariants**

1. У корня одно место: закреплён, в разделе или в группах по датам. У закреплённой беседы раздела нет; у дочерних бесед нет ни места, ни архива.
2. Архив не меняет места: возврат ставит беседу туда, где она стояла, а если её раздел удалён — в группы по датам.
3. Беседа лежит только в разделе своего владельца, и раздел видит и меняет только его владелец.
4. Место и архив меняют только маршруты сотрудника. Отправка, ответ агента, срабатывание расписания и трекера, ответвление и удаление их не меняют.
5. Записи загруженной беседы до события `forked` хранят вид, `seq`, время и содержимое файла; другим в них стали только id файлов и документов, а связи с источником сняты (KD-6).

## Security Considerations

- **Authentication & Authorization**: все новые маршруты стоят под входом сотрудника. Место, архив, выгрузка и оглавление проходят проверку «своя живая беседа» и отвечают одинаково на чужую и несуществующую (NFR-01). Разделы ищутся по id вместе с владельцем, а `PUT /api/sections/order` молча пропускает чужие id. Загрузка пишет владельцем сотрудника сеанса, поэтому у автора файла ничего не меняется (AC-04.3). Права администратора обхода не дают.
- **Input Validation**: файл выгрузки разбирается строгой схемой пакета `agents`, где содержимое каждой записи проверяет схема своего вида (`HistoryContentSchemas`), и любое несовпадение даёт `IMPORT_INVALID`. Тот же отказ до записи получают файл с символом U+0000, который Postgres не принимает, и файл с повторённым id вызова инструмента. Имя файла внутри проверяет правило имени файла беседы. Вид и тип файла решают байты, как при загрузке вложения, а не поля файла выгрузки. Размер тела ограничен при приёме, размер каждого файла внутри — текущим пределом файла беседы.
- **Подделанный файл** (PRD, Assumptions and Risks): записи из файла агент читает как свою историю. Событие `forked` с причиной говорит модели, что история загружена из файла. Разрешения беседы не переходят, поэтому изменяющий вызов в новой беседе снова требует подтверждения (AC-04.5). Отметки расписаний загрузка снимает (KD-6), а чипы записей остаются только текстом: права на запись проверяются при отправке, а не при чтении истории.
- **Sensitive Data Handling**: лог выгрузки и загрузки несёт сотрудника, беседу, размер, счётчики и исход (NFR-02). Ответ выгрузки — вложение с `nosniff`, поэтому браузер не открывает его страницей продукта.

## Risks and Mitigation

- **Беседа с большими файлами не выгружается** — base64 прибавляет треть, поэтому файлы беседы суммой больше примерно 18 МБ дают отказ `EXPORT_TOO_LARGE`. Вероятность средняя для бесед с вложениями. Поднять `MAX_FILE_MB_MAX` можно только вместе с пределом тела Next (conversation-files, Risks).
- **Выгрузка и загрузка держат файл в памяти** — до 25 МБ текста и его разбор на каждый запрос. Сотрудников мало, и это принято для PoC.
- **Изменения разделов не доходят до другого открытого устройства сразу** — низкое влияние. Новый, переименованный или переставленный раздел появляется при следующем чтении списка (KD-4).
- **Записи из файла ссылаются на то, чего в новой беседе нет** — id сабагентов, вопросов и задач источника и чипы чужих записей. Веб рисует записи из файла как унаследованные (KD-6), а неоконченные вызовы закрыты прерванными. Чип, который ведёт на недоступную запись, открывается как недоступная запись.
- **Страница по датам пропускает много строк с местом** — у сотрудника с сотнями архивных бесед индекс страницы отдаёт и их, а запрос их отбрасывает. Для сотен бесед это незаметно; при десятках тысяч понадобится частичный индекс.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | Предел файла выгрузки принят PRD (AC-03.5, AC-04.9); открытый вопрос снят |
| 1.2 | 2026-12-02 | Загрузка явно ставит документам `writing: false` и сохраняет время документов и файлов из файла выгрузки |
| 1.3 | 2026-12-03 | Приведён к построенному коду: документ — строка `documents` с текстом; `callId` в файле выгрузки нет; загрузка снимает связи с источником, отклоняет повтор записи вызова и пишет пачками; курсор архива — `INVALID_CURSOR`; страница по датам — `nulls last` под индекс |
| 1.4 | 2026-12-06 | Чистка от устаревших описаний |
| 1.5 | 2026-12-06 | Сверка с кодом: группы списка и оглавление читаются репозиториями, выгрузку собирает `ConversationOperations` |
| 1.6 | 2026-12-24 | Загрузка отклоняет с `IMPORT_INVALID` повторённый id вызова инструмента и символ U+0000 |
| 1.7 | 2026-12-26 | По коду: из маршрутов агентов по всем беседам есть только счётчик ждущих решений |
| 1.8 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели, а не экран |
| 1.9 | 2026-12-29 | По коду: оглавление и файл выгрузки не несут скрытых файлов снимков и закрытых упоминаний |
| 1.10 | 2026-12-30 | Загрузка беседы — в `ConversationCopies` рядом с ответвлением |
