# Overture OS — сетап

Короткая инструкция по развёртыванию каркаса. Все решения ниже обсуждены и зафиксированы; альтернативы вынесены в конец. Рядом с каждой частью — ссылка на официальную инструкцию.

## Решения

| Слой | Выбор | Почему |
|---|---|---|
| Монорепо | pnpm workspaces + Turborepo | Один lockfile, общие пакеты; Turborepo даёт граф задач и кэш сборок почти без конфигурации |
| Фронт | Next.js (App Router) + assistant-ui | Примитивы чата под MIT: вложения, ветки, редактирование, tool UI, approvals |
| Бэкенд | NestJS (Express-платформа) | Guards, interceptors, модули для входа, прав и аудита |
| Агенты | `packages/agents` поверх `packages/runtime` | Каждый агент — задача durable runtime; Nest только собирает пакеты |
| Транспорт | HTTP-команды и SSE (`GET /api/events`) | Команда отвечает сразу, ответ агента идёт живым потоком |
| Хранилище | Postgres (схема `app`, `packages/db`) | Задачи, сессии агентов, беседы, расход и аудит в одной БД |
| Инфра | Свой сервер, Docker Compose; веб пересылает `/api` в API | Без serverless-лимитов на стримы; наружу открыт один порт |

## Структура

```
overture-os/
  apps/
    web/              Next.js + assistant-ui
    api/              NestJS: API чата, SSE, сборка runtime и agents
    desktop/          Electron: тот же чат в окне на компьютере, ведёт Codex и Claude Code
    storybook/        каталог интерфейса
  packages/
    common/           логгер и маскировка секретов
    contracts/        общие типы и zod-схемы: API, задачи, записи библиотеки
    db/               модель схемы `app` (Drizzle), миграции, мигратор, репозитории
    runtime/          durable runtime: задачи по шагам, очередь сообщений, восстановление; модуль NestJS
    agents/           агенты и глубокие агенты поверх runtime: сессии, инструменты, MCP, провайдеры моделей; модуль NestJS
    code-runner/      исполнитель кода для `run_code`: отдельный процесс с QuickJS
    client/           клиент API и сторы чата без React
    ui/               общая оболочка web и desktop: чат, разделы, компоненты, тексты
    mcp-fixture/      HTTP-процесс с фикстурными MCP-серверами `logs`, `backoffice`, `tracker` для разработки и тестов
  infra/
    docker-compose.yml       стек из образов: postgres, migrate, api, web
    docker-compose.dev.yml   порт Postgres для запуска из исходников (pnpm db:up)
  pnpm-workspace.yaml
  turbo.json
  package.json
```

## Шаг 0. Инструменты

| Инструмент | Установка | Инструкция |
|---|---|---|
| Node.js 26 | скачать установщик или через менеджер версий | [nodejs.org/en/download](https://nodejs.org/en/download) |
| pnpm 10 | `npm install --global pnpm@10.9.0` | [pnpm.io/installation](https://pnpm.io/installation) |
| Docker + Compose | Docker Desktop или пакет дистрибутива | [docs.docker.com/compose/install](https://docs.docker.com/compose/install/) |

Проверка: `node -v`, `pnpm -v`, `docker compose version`.

## Шаг 1. Монорепо

Инструкции: [pnpm workspaces](https://pnpm.io/workspaces), [Turborepo installation](https://turborepo.com/docs/getting-started/installation).

Состав рабочего пространства задаёт `pnpm-workspace.yaml`, задачи — `turbo.json`, команды — корневой `package.json`.

```bash
pnpm install
```

Собираются только приложения (`apps/api`, `apps/web`, `apps/desktop`, `apps/storybook`). Пакеты в `packages/` сборки не имеют: приложения и тесты берут их исходный TypeScript (ADR-0004). Удалённый кэш не нужен, локального достаточно.

## Шаг 2. Общие типы `packages/contracts`

Инструкция: [zod.dev](https://zod.dev).

Здесь живут zod-схемы и типы данных, которые пересекают границу: тела запросов и ответов API, входы и выходы задач, содержимое записей библиотеки. Их используют и фронт, и бэкенд.

## Шаг 3. Бэкенд `apps/api`

Инструкции: [NestJS first steps](https://docs.nestjs.com/first-steps), [NestJS configuration](https://docs.nestjs.com/techniques/configuration), [NestJS SSE](https://docs.nestjs.com/techniques/server-sent-events).

`apps/api` — NestJS-приложение, которое собирает пакеты `runtime` и `agents` и отдаёт API чата:

- `src/runtime/`, `src/agents/` — модули-сборщики пакетов: читают переменные окружения.
- `src/chat/` — беседы, агенты, решения, расход (HTTP-команды) и живой поток `GET /api/events` (SSE поверх `LISTEN/NOTIFY` Postgres).
- `src/audit/` — interceptor, пишущий события в Postgres.
- `src/identity/`, `src/access/` — вход, сессии, роли и права на MCP-серверы и модели.
- `src/library/` — записи агентов и глубоких агентов.

Переменные окружения и запуск — `apps/api/README.md` («How to run locally») и `apps/api/.env.example`.

## Шаг 4. Фронт `apps/web`

Инструкции: [Next.js installation](https://nextjs.org/docs/app/getting-started/installation), [assistant-ui installation](https://www.assistant-ui.com/docs/installation), [shadcn Resizable](https://ui.shadcn.com/docs/components/resizable).

Чат и разделы пользователя лежат в `packages/ui` и общие с `apps/desktop`; в `apps/web` — то, что есть только в браузере: панель администратора и вход.

Лента — assistant-ui с внешним хранилищем (`useExternalStoreRuntime`): команды уходят HTTP-запросами, живые обновления приходят одним потоком SSE `GET /api/events`.

Переменные (`apps/web/.env.local`, образец — `apps/web/.env.example`), запуск и маршруты — `apps/web/README.md`:

```
# необязательно: куда веб пересылает /api (по умолчанию http://localhost:4000)
# API_INTERNAL_URL=http://localhost:4000
```

Карточки вызовов инструментов рендерятся через Tool UI assistant-ui; полный вид открывается вкладкой правой панели (`ResizablePanel`).

## Шаг 5. Инфра

Инструкции: [образ postgres](https://hub.docker.com/_/postgres), [Docker Compose](https://docs.docker.com/compose/).

`infra/docker-compose.yml` поднимает платформу из образов `ghcr.io/tundraray/overture-os/api:latest` и `ghcr.io/tundraray/overture-os/web:latest`. Сервисы: `postgres`, `migrate` (разовый запуск миграций образом API), `api` (стартует после успешного `migrate`) и `web`. Наружу открыт только порт `3000` веба; браузер достаёт API через пересылку `/api` веба, nginx не нужен.

```bash
cat > infra/.env <<'EOF'        # не коммитится
FRONTEND_ORIGIN=http://localhost:3000   # адрес, на котором браузер открывает веб; по умолчанию этот
SENTRY_DSN=                              # необязательно: проект Sentry для API и веба
EOF
docker compose -f infra/docker-compose.yml up -d
docker compose -f infra/docker-compose.yml ps -a   # migrate — Exited (0), api и web — Up
```

Первая учётная запись — один раз, пароль (12 символов и больше) идёт на стандартный ввод:

```bash
read -rs PW   # пароль вводится без эха и не попадает в историю оболочки
printf '%s' "$PW" | docker compose -f infra/docker-compose.yml run --rm -T api \
  node dist/super-admin-cli.js --login admin --name Admin --email admin@example.com
unset PW
```

Веб — `http://localhost:3000`. Провайдеры моделей и их ключи задаются в панели администратора. Стек на сборке одного коммита: скачать оба образа с тегом `sha-<short sha>` и поставить им локально тег `latest` (`docker tag`); compose скачивает образ, только когда его нет на машине.

Для запуска из исходников (шаг 6) `pnpm db:up` поднимает только `postgres` и публикует его порт `${POSTGRES_PORT:-5432}` наложением `infra/docker-compose.dev.yml`.

Образ — `pgvector/pgvector:pg16-trixie`: PostgreSQL 16 с расширением `vector` на Debian 13 (trixie).

## Шаг 6. Запуск

Порядок команд, нужные переменные и проверка curl'ом — `apps/api/README.md`, раздел «How to run locally»:

```bash
pnpm install
pnpm db:up
cp apps/api/.env.example apps/api/.env       # провайдеры и ключ задаются посевом seed:access или в панели
pnpm --filter api build
pnpm --filter api db:migrate
pnpm --filter api dev
```

Хост-порт Postgres задаётся переменной `POSTGRES_PORT` (по умолчанию 5432). Если 5432 занят, поднимите базу на другом порту и укажите тот же порт в `DATABASE_URL` в `apps/api/.env`:

```bash
POSTGRES_PORT=5433 pnpm db:up
# apps/api/.env: DATABASE_URL=postgres://agent:agent@localhost:5433/overture_os
```

Проверка: шаги с curl из `apps/api/README.md` — сообщение отвечает 202, в потоке `GET /api/events` идут `ready`, `delta` и `tree`.

Каталог интерфейса (`apps/storybook`) запускается командой `pnpm storybook` и открывается на http://localhost:4400; база данных и `apps/api` ему не нужны.

## База данных, миграции и runtime

Таблицы приложения живут в схеме `app`; модель и миграции — в пакете `@overture-os/db` (ADR-0003, ADR-0004). Приложение при старте миграции не применяет и не проверяет: после обновления кода с новой миграцией сначала запустите `pnpm db:migrate`.

| Команда | Что делает |
|---|---|
| `pnpm db:migrate` | применяет миграции из `packages/db/src/migrations/` к базе `DATABASE_URL` из `apps/api/.env`; нужна собранная `apps/api` (`pnpm --filter api build`: сборка кладёт миграции в `apps/api/dist/migrations`) |
| `pnpm db:generate` | генерирует миграцию из модели `packages/db/src/schema/` (drizzle-kit); после правки модели — затем `pnpm db:migrate` |

Тесты с Postgres берут базу только из переменной окружения `DATABASE_URL` (без неё падают сразу; адрес из `apps/api/.env` они не берут — укажите тестовую базу, не базу разработки) и сами применяют миграции один раз до набора. Запускайте их **по одному**, не параллельно против одной базы: воркеры runtime (выполнение задач, восстановление) трогают чужие строки.

| Команда | Что проверяет |
|---|---|
| `pnpm --filter @overture-os/db test:e2e` | миграции и домены CHECK схемы `app` |
| `pnpm --filter @overture-os/runtime test:e2e` | интеграционные тесты runtime и восстановление после убийства процесса (дочерний процесс запускается из исходников через `tsx`) |
| `pnpm --filter @overture-os/agents test:e2e` | интеграционные тесты агентов и глубоких агентов |
| `pnpm --filter api test:e2e` | весь e2e-набор `apps/api` (беседы, агенты, решения, живой поток); нужна собранная `apps/api` |
| `pnpm --filter @overture-os/code-runner test:e2e` | процесс исполнителя кода; база не нужна |

Настройки runtime — переменные окружения `apps/api` (`apps/api/.env.example`, смысл и правила — [`design-runtime.md`](docs/features/agent-platform/design-runtime.md#runtime-settings)). Неверное значение останавливает старт с именем переменной. Настройки агентов (`AGENT_*`, `MCP_*`, `CODE_RUN_*`) — там же, в `.env.example`.

| Переменная | По умолчанию |
|---|---|
| `RUNTIME_WORKERS` | `on` (`off` — без воркеров) |
| `RUNTIME_CONCURRENCY` | 16 |
| `RUNTIME_POLL_MS` | 500 |
| `RUNTIME_REAPER_MS` | 5000 |
| `RUNTIME_MAX_RECOVERIES` | 3 |
| `RUNTIME_SHUTDOWN_GRACE_MS` | 5000 |
| `RUNTIME_STEP_MS` | 900000 (не меньше 1000; предел длительности одного шага) |
| `DB_POOL_MAX` | 10 |
| `INBOX_PAYLOAD_MAX_BYTES` | 1048576 |

## Проверки качества

| Команда | Что делает |
|---|---|
| `pnpm lint` | oxlint (всё, кроме `web`) и ESLint (`web`); любое предупреждение — ошибка |
| `pnpm typecheck` | `tsc --noEmit` по всем пакетам, включая тесты (`web` сначала генерирует типы роутов `next typegen`) |
| `pnpm build` | сборка приложений: `apps/api` (бандл Nest CLI на rspack, исходники пакетов внутри), `apps/web` (Next), `apps/desktop` и `apps/storybook`; у пакетов в `packages/` сборки нет |
| `pnpm format:check` | prettier (`.prettierrc` в корне, один на весь репозиторий) сообщает о файлах не по формату; `pnpm format` их переписывает. В `pnpm check` не входит, CI проверяет его первым |
| `pnpm knip` | неиспользуемые файлы, экспорты и зависимости ([knip](https://knip.dev)); настройки в `knip.json` |
| `pnpm knip:production` | то же без тестов: находит экспорты рабочего кода, которые нужны только тестам |
| `pnpm duplicates` | повторы кода длиной от 100 токенов ([jscpd](https://jscpd.dev)); настройки в `.jscpd.json` |
| `pnpm check` | `lint`, `typecheck`, `build`, `pnpm test`, `knip`, `knip:production` и `duplicates`; CI (`.github/workflows/ci.yml`) сверх того проверяет формат, миграции и запускает e2e |

Сообщения коммитов пишутся на английском и проверяются [commitlint](https://commitlint.js.org) по [Conventional Commits](https://www.conventionalcommits.org): `type(scope): subject`, например `feat(web): add new chat button` или `fix(api): keep thread title after delete`. Хук `commit-msg` ставит husky при `pnpm install`; в CI проверяются все коммиты PR.

## Альтернативы, которые отложены

- **CopilotKit + AG-UI** вместо assistant-ui: даёт общее состояние агент↔приложение и готовый сайдбар, но вложения и переподключение стрима в платном слое.
