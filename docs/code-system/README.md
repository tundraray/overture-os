# Code System

Карта кода Overture OS: из чего состоит система, какие правила действуют везде и где искать подробности. Начните с этого файла, затем откройте файл пакета, в котором работаете, и паттерн своей задачи.

## Source

| Source | Link | Covers |
|---|---|---|
| Выведено из кода | `packages/*`, `apps/api`, `apps/web`, прочитаны 2026-11-23 | слои, раскладка пакетов, репозиторий и сервис, модули NestJS, объект агента на один шаг |
| Решения владельца | [agent-platform/prd.md](../features/agent-platform/prd.md), Constraints; [CLAUDE.md](../../CLAUDE.md), Code rules и Logging | слои `runtime ← agents ← приложения`, общий пакет `common`, логирование |
| ADR | [ADR-0001](../adr/ADR-0001-durable-runtime-owner.md), [ADR-0003](../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../adr/ADR-0004-agent-framework-packages.md), [ADR-0022](../adr/ADR-0022-one-database-and-nestjs-modules.md), [ADR-0023](../adr/ADR-0023-live-task-objects-one-stepping-process.md) | runtime — владелец состояния задач; Drizzle и миграции; правила приватных пакетов; одна база и модули NestJS; один процесс шагов, объект агента живёт один шаг |
| Design Docs | раздел Used In каждого паттерна | паттерны каталога |

## Style

Стиль задают правила кода корневого [CLAUDE.md](../../CLAUDE.md). Пакет — граница логики: правила своей области он держит в своих сервисах и отдаёт их через свой модуль NestJS. Данные лежат в одной базе, и все запросы к ней — в `packages/db`. Источник правды — Postgres. Шаги задач исполняет один процесс и между шагами ничего о задаче не держит: каждый шаг читает её состояние из базы, поэтому шаг после рестарта идёт тем же путём, что и любой другой.

## Layer Map

```mermaid
---
title: "Пакеты и направление зависимостей"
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
    web["apps/web<br/>экраны"]
    api["apps/api<br/>HTTP API, точка сборки"]
    agents["agents<br/>агенты и инструменты"]
    runner["code-runner<br/>исполнитель кода"]
    runtime["runtime<br/>durable-задачи"]
    db["db<br/>одна база"]
    contracts["contracts<br/>zod-схемы"]
    common["common<br/>логгер"]
    api --> agents
    agents --> runtime
    agents --> runner
    runtime --> db
    db --> contracts
    db --> common
    runner --> common
    web --> contracts
    web --> common
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class web,api,agents,runner,runtime,db,contracts,common unchanged
```

Стрелка значит «зависит от». Пакет может зависеть от любого пакета ниже себя по стрелкам; `apps/web` — только от `contracts` и `common`.

| Слой | Что держит | Где | NestJS |
|---|---|---|---|
| Приложения | HTTP API, вход, права, библиотека записей, аудит, чат; экраны | `apps/api`, `apps/web` | `apps/api` — да; `apps/web` — Next |
| Агенты | агенты и глубокие агенты, инструменты, MCP, провайдеры моделей, память | `packages/agents` | да |
| Исполнитель кода | процесс QuickJS на один скрипт | `packages/code-runner` | нет |
| Runtime | durable-задачи шагами, сообщения, ждущие дети, вопросы человеку, крючки конца задачи, сигнал изменения дерева, журнал токенов | `packages/runtime` | да |
| Данные | пул, схема `app`, миграции, репозитории всех таблиц | `packages/db` | да |
| Контракты | zod-схемы данных, пересекающих границу, и наборы значений для CHECK | `packages/contracts` | нет |
| Общее | логгер и маска секретов | `packages/common` | нет |

## Правила для всего кода

1. **Зависимость идёт только вниз** и объявлена в `package.json`. Цикл отвергает turbo, необъявленный импорт отмечает knip.
2. **У пакета один вход `.`**, а подпути закрыты; вход `./testing` допустим только для тестовых двойников. Пакеты потребляются исходным TypeScript ([ADR-0004](../adr/ADR-0004-agent-framework-packages.md), Implementation Guidance).
3. **Одна база** в `packages/db`, и любой модуль бэкенда внедряет любой репозиторий ([packages/db.md](./packages/db.md)).
4. **Репозиторий — запросы, сервис — логика.** В открытую транзакцию репозиторий входит сам, параметра транзакции и блокировок строк у него нет; несколько записей сервис оборачивает в `db.transaction` ([repository-over-transaction.md](./patterns/repository-over-transaction.md)).
5. **Правило области живёт в одном месте** — в сервисе или чистой функции ([pure-decision.md](./patterns/pure-decision.md)). Другой код зовёт этот сервис и не повторяет его запрос с тем же условием: видимость записи, переход задачи, право сотрудника. Вызывающий берёт готовый список у сервиса и своей логики видимости не держит.
6. **Бэкенд связан через NestJS DI.** Потребитель внедряет сервис, который зовёт; пакетам без NestJS lint запрещает `@nestjs/*` ([composition-root.md](./patterns/composition-root.md)).
7. **Чужой домен приходит портом.** Пакет объявляет интерфейс порта и токен внедрения, а `apps/api` привязывает токен к своему сервису. Пакеты не импортируют `apps/api` ([composition-root.md](./patterns/composition-root.md)).
8. **Настройки пакета** приходят из фабрики его `forRootAsync`: окружение читает только `apps/api`.
9. **Sentry импортируют только приложения**; лог пишет обёртка из `common` ([logging.md](./patterns/logging.md)).
10. **Mastra импортирует только `agents`**: lint запрещает `@mastra/*` остальным пакетам и `apps/api`. Зависимости `apps/api` всё же перечисляют `@mastra/core`: сборщик кладёт код пакетов workspace в бандл приложения, а их сторонние зависимости берёт при запуске из зависимостей `apps/api`.
11. **Шаги задач исполняет один процесс** и между шагами ничего о задаче не держит; объект агента живёт один шаг ([ADR-0023](../adr/ADR-0023-live-task-objects-one-stepping-process.md), [step-handler.md](./patterns/step-handler.md)).
12. **Код области живёт в её папке**, другие папки зовут его и своей логики этой области не держат. Пример — обучение в `packages/agents/src/training/` ([packages/agents.md](./packages/agents.md), Слои).

## Module Boundaries

| Модуль | Отдаёт | Кто зовёт |
|---|---|---|
| `db` | `DbModule`: `Db` — вход в базу с транзакциями, все репозитории и типы строк, функции миграций | все модули бэкенда |
| `runtime` | `RuntimeModule`: сервисы задач и сообщений, реестры крючков конца задачи и фоновых проходов, журнала токенов и контракт обработчика шага | `agents`, `apps/api` |
| `agents` | `AgentsModule`: операции агентов (`StartOperations`, `ControlOperations`, `ViewOperations`) и бесед (`ConversationOperations`), реестр инструментов, сервисы MCP, провайдеров моделей, эмбеддингов и больших результатов; интерфейсы и токены портов, которые реализует `apps/api` | `apps/api` |
| `code-runner` | `createCodeRunner` и операция `CodeRunner.run` | только `agents` |
| `common` | логгер, токен `LOGGER`, маска и память секретов | все |
| `contracts` | zod-схемы и наборы значений | все, включая `apps/web` |
| `apps/api` | маршруты `/api/...` | `apps/web` через клиент API |

Как устроен каждый модуль внутри и какие правила действуют на его границе — в файле пакета.

## Index

### Пакеты

| Файл | О чём |
|---|---|
| [packages/db.md](./packages/db.md) | схема, репозитории, миграции, `DbModule` |
| [packages/runtime.md](./packages/runtime.md) | задачи и шаги, сообщения, вопросы, сигнал, воркеры, `RuntimeModule` |
| [packages/agents.md](./packages/agents.md) | классы агентов, шаг агента, инструменты, MCP, провайдеры, память |
| [packages/base.md](./packages/base.md) | нижние пакеты без NestJS: `common`, `contracts`, `code-runner` |
| [packages/api.md](./packages/api.md) | модули `apps/api`: вход, права, библиотека, аудит, чат, связывание пакетов |
| [packages/web.md](./packages/web.md) | устройство `apps/web`: оболочка, клиент API, сторы, текст |

### Паттерны

**Сборка и границы**

| Pattern | Problem | Spec |
|---|---|---|
| Модуль пакета | как пакет встраивается в DI, получает настройки и порты и стартует вместе с сервером | [composition-root.md](./patterns/composition-root.md) |
| Модуль порта и модуль маршрутов | как модуль `apps/api` реализует порт для `AgentsModule` и при этом зовёт его сервисы из своих маршрутов | [port-module-split.md](./patterns/port-module-split.md) |
| Граница аутентификации API | как маршрут узнаёт сотрудника и не открывается по забывчивости | [auth-boundary.md](./patterns/auth-boundary.md) |
| Логирование через `common` | как любой код пишет лог в консоль и Sentry, не утекая секретами | [logging.md](./patterns/logging.md) |
| Маршрут с файлом | как маршрут `apps/api` принимает файл с пределом из настроек и отдаёт его на скачивание | [binary-route.md](./patterns/binary-route.md) |
| Внешний вызов с таймаутом и исходом | как сервер зовёт чужую систему, не зависая на её молчании и не выдавая секрет в лог, и как тест подменяет этот вызов | [outbound-call.md](./patterns/outbound-call.md) |

**Данные**

| Pattern | Problem | Spec |
|---|---|---|
| Репозиторий над `Db` | где лежат запросы к таблицам и как несколько записей ложатся в одну транзакцию | [repository-over-transaction.md](./patterns/repository-over-transaction.md) |
| Настройки по ключу | где живут значения, которые администратор меняет в панели для всей платформы | [keyed-settings.md](./patterns/keyed-settings.md) |
| Секрет только на запись | как администратор задаёт секрет чужой системы, который никто не может прочитать обратно | [write-only-secret.md](./patterns/write-only-secret.md) |
| Встроенная запись | где лежат строки, без которых система не работает, и как до базы доходит их новое содержимое | [builtin-record.md](./patterns/builtin-record.md) |
| Неизменные версии с активной | как идущая работа не замечает правки и удаления агента, с которым стартовала, и как запись памяти хранит историю и не теряет правку одного писателя под правкой другого | [immutable-versions.md](./patterns/immutable-versions.md) |
| Новый вид записи библиотеки | где живёт новая сущность, у которой есть владелец, версии и выдача другим людям | [library-record.md](./patterns/library-record.md) |
| Отметка сотрудника на записи истории | где хранится отметка, которую сотрудник ставит и снимает на уже записанном сообщении | [history-side-mark.md](./patterns/history-side-mark.md) |
| Полнотекстовое чтение истории | как запрос находит слова в текстах бесед сотрудника в любой форме по общему индексу | [full-text-read.md](./patterns/full-text-read.md) |
| Список сотрудника в его порядке | где живут записи сотрудника, которые он сам расставляет по порядку, и как этот порядок меняется одним запросом | [owner-ordered-list.md](./patterns/owner-ordered-list.md) |

**Логика и durable-работа**

| Pattern | Problem | Spec |
|---|---|---|
| Чистая функция решения | где живёт правило, которое по данным решает «можно ли» или «какой статус» | [pure-decision.md](./patterns/pure-decision.md) |
| Обработчик шага | как долгая работа идёт шагами и переживает рестарт, ничего не держа между шагами | [step-handler.md](./patterns/step-handler.md) |
| Строка со сроком и проход планировщика | как действие случается в заданный момент один раз, даже после простоя сервера | [due-row-pass.md](./patterns/due-row-pass.md) |
| Отправка в беседу не рукой сотрудника | как модуль кладёт сообщение в беседу сотрудника от его имени по событию платформы | [platform-send.md](./patterns/platform-send.md) |

**Агенты**

| Pattern | Problem | Spec |
|---|---|---|
| Инструменты агента | как агент получает инструменты трёх групп — runtime, свои и внешние по правам сотрудника — и собирает их список на каждом шаге | [tool-declaration.md](./patterns/tool-declaration.md) |
| Запуск агента | кто пишет задачу и сессию нового агента и как новый агент и агент после рестарта стартуют одним путём | [agent-launch.md](./patterns/agent-launch.md) |
| Корень беседы из готовой истории | как новая беседа начинается с записей другой беседы или файла, и агент продолжает с них | [root-from-history.md](./patterns/root-from-history.md) |
| Объект агента | как класс агента получает зависимости без конструктора и строится заново на каждый шаг через `ModuleRef.create` | [agent-object.md](./patterns/agent-object.md) |
| Блок промпта шага | как модель на каждом шаге видит живое состояние из таблиц, которое переживает сжатие истории | [step-prompt-block.md](./patterns/step-prompt-block.md) |
| Метка сообщения | как сообщение сотрудника меняет правила инструментов на все шаги своего хода | [message-mark.md](./patterns/message-mark.md) |
| Структурный ответ модели | как код получает от модели данные заданной формы и проверяет их сам | [tool-call-answer.md](./patterns/tool-call-answer.md) |
| Отметка модели каталога | как способность модели, которую отметил администратор, доходит до вызова модели | [model-capability-flag.md](./patterns/model-capability-flag.md) |
| Чтение текста страницами | как агент читает длинный сохранённый текст частями без потери строк | [paged-text-read.md](./patterns/paged-text-read.md) |

**Веб**

| Pattern | Problem | Spec |
|---|---|---|
| Экран в оболочке по адресу | как новый экран веба встаёт в оболочку чата, не перезапуская её | [shell-route.md](./patterns/shell-route.md) |
| Клиент API веба | как код веба зовёт API и получает разобранный ответ или типизированную ошибку | [web-api-client.md](./patterns/web-api-client.md) |
| Чтение при открытии | как экран веба читает свои данные, показывает загрузку и ошибку, держит выбор сотрудника до следующего чтения и перечитывает данные после изменения | [read-on-open.md](./patterns/read-on-open.md) |
| Стор оболочки | как значение, которое кладёт один экран веба, видят другие экраны оболочки после перехода | [shell-store.md](./patterns/shell-store.md) |
| Настройка до первой отрисовки | как тема, язык, свёрнутость и ширина сайдбара действуют с первого кадра страницы через cookie | [pre-paint-preference.md](./patterns/pre-paint-preference.md) |
| Контейнер страницы | как экран встаёт в общую колонку карточки содержимого с прокруткой и затуханием под шапкой | [page-container.md](./patterns/page-container.md) |
| Перетаскивание указателем | как сотрудник переносит мышью строку или карточку на приёмник, а клавиатура и палец делают то же меню или кнопкой | [pointer-drag.md](./patterns/pointer-drag.md) |
| Текст интерфейса | как код веба показывает текст, дату и число на языке сотрудника и как язык доходит до каждой страницы | [interface-text.md](./patterns/interface-text.md) |
| Виджет ленты | как новый вид виджета объявляет класс — строка, карточка содержимого, карточка ожидания — и встаёт в ленту, панель и стопку без их правки | [feed-widget.md](./patterns/feed-widget.md) |
| Service worker | как браузер принимает push и клик по уведомлению без открытых вкладок, а работу делает вкладка | [service-worker.md](./patterns/service-worker.md) |