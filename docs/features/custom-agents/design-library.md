# Библиотека агентов — Design Document — library

**Status:** Approved · **Date:** 2026-11-22 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** ничего — первая часть

## Snapshot

**Overview.** Агенты, глубокие агенты, скиллы и плагины, которые делают сотрудники и администраторы, — записи библиотеки: строки каталога `agents` с неизменными версиями в `agent_versions` ([data-model design-agents.md](../data-model/design-agents.md), KD-1). Эта часть — модуль `library` в `apps/api`: маршруты сотрудника и панели, проверки сохранения, копия и аудит. Она отдаёт записи трём потребителям: экранам — через HTTP, запуску агентов — через порт `RecordLibrary`, инструментам записей главного чата — через `LibraryChatService`. Кто видит запись, решает одно условие репозитория: личную — владелец и её адресаты, системную — каждый, запись плагина — тот, кто ведёт плагин или держит его и включил ([plugins design-plugins.md](../plugins/design-plugins.md), KD-3). Невидимая запись отвечает так же, как несуществующая. При сохранении сервер сверяет серверы и модели с действующими правами автора, отклоняет правку, начатую на старой версии, и пишет событие аудита без текста промпта.

- **Не меняется**: права на серверы и модели (`access_grants`) и их проверка перед каждым вызовом (`AccessGate`). Запуск записей — часть `runtime`; глубокий агент и инструменты записей главного чата — [deep-agents design-agent-types.md](../deep-agents/design-agent-types.md); плагины и их выпуски — [plugins design-plugins.md](../plugins/design-plugins.md). «Поделиться» у личной записи и плагина — KD-10; у плагина круг меняет ведущий ([plugins](../plugins/design-plugins.md), KD-6).
- **Главный риск**: ошибка в условии видимости открывает чужую личную запись. Защита — одно условие в одном запросе и один тест по всем маршрутам ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Библиотека — модуль `library` в `apps/api` над таблицами каталога `agents`, `agent_versions` и `agent_shares`

Таблицы, версии и удаление отметкой описывает [data-model design-agents.md](../data-model/design-agents.md) (KD-1, KD-2, KD-7); читает и пишет их только `AgentsRepository` в `packages/db`. Видимость записи зависит от ролей сотрудника, а роли и сотрудники живут в `apps/api` (`identity_*`), поэтому сервисы библиотеки стоят рядом с ними. Общие поля всех видов — столбцы строки агента, а содержимое вида — `content` версии, который проверяет схема этого вида. Доступ, копия, версия и аудит у всех видов общие (FR-01, [library-record.md](../../code-system/patterns/library-record.md)). Пакеты таблиц не читают: запуск получает записи через порт `RecordLibrary` ([Contract Definitions](#contract-definitions)). Решение записано в [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md).

#### KD-2: Кто видит запись, решает одно условие репозитория; невидимая запись отвечает как несуществующая

Условие — `visibleTo` в `AgentsRepository.findVisible`, его три источника описывает [plugins design-plugins.md](../plugins/design-plugins.md), KD-3. Вход условия — смотрящий: включён ли он и в каких ролях состоит сейчас (`IdentityDirectory.viewerOf`). Выключенный смотрящий не видит ничего. Все маршруты сотрудника, порт `RecordLibrary` и `LibraryChatService` читают записи через это условие. Маршруты панели читают через условие панели `findInPanel` ([plugins](../plugins/design-plugins.md), KD-8): системные записи, плагины и записи плагинов, без удалённых; личной записи сотрудника оно не находит никогда.

Право администратора видимость не расширяет (NFR-01). Так «чужое = нет» из [auth-boundary.md](../../code-system/patterns/auth-boundary.md) расширяется с поиска по владельцу на поиск по видимости. Узкое чтение имён (`names`) нужно правилу имён и выбору имени копии и не отдаёт ни описания, ни содержимого.

#### KD-3: Содержимое записи хранится в форме своего вида; имя записи — свободный текст, а другие записи содержимое называет по id

Схемы видов живут в `packages/contracts`, потому что их читают сервер при сохранении, веб в редакторе и `runtime` при запуске: `AgentContentSchema` и `DeepAgentContentSchema` ([design-agent-types.md](../deep-agents/design-agent-types.md#contract-definitions)), `SkillContentSchema` ([agent-guidance design-server.md](../agent-guidance/design-server.md), KD-5), `PluginContentSchema` ([plugins](../plugins/design-plugins.md), KD-1). Имя и описание — столбцы строки агента, в содержимом их нет. Агентов, которых агент может запускать, и скиллы содержимое называет id записей, поэтому переименование их не ломает.

#### KD-4: При сохранении сервер проверяет только то, что автор добавил: новые серверы — среди доступных автору, новые агенты и скиллы — среди видимых ему; выбранную модель — среди разрешённых автору, если у него есть хоть одна разрешённая

Сервер доступен автору, если он включён и автору разрешён хотя бы один его инструмент. Это правило есть в пакете `agents`, и `Agents.mcp.usable(ownerId)` отдаёт его итог наружу, а не повторяет его в `apps/api`. Сервер, который уже был в записи, остаётся при любом сохранении, даже если автор потерял на него право (AC-07.2).

Модель записи — id модели или `null`. `null` значит, что модель решает старт по цепочке ([data-model](../data-model/design-agents.md), KD-3); сохранение её не проверяет. Выбранную модель, которая автору не разрешена, сохранение отклоняет, если у автора есть другая разрешённая. Если разрешённых моделей нет ни одной, модель не проверяется: копия по AC-05.5 сохраняет модель оригинала. Модель, новая для записи, должна уметь вызывать инструменты (`tools_not_supported`, [model-catalogue design-catalogue.md](../model-catalogue/design-catalogue.md), KD-5).

Проверка идёт по каждой части содержимого: у агента — по самой записи, у глубокого агента — по нему и по каждому сабагенту. Отказ называет часть и значения, которые нарушили правило ([design-agent-types.md](../deep-agents/design-agent-types.md), KD-4).

«Разрешённые модели» — разрешённые правами и есть в каталоге, без учёта квоты, в порядке списка «Мой доступ»; их отдаёт `AccessService.allowedModels`. Администратор, который правит системную запись, выбирает из всего реестра и каталога (FR-07), в том числе «все серверы»; сотруднику «все серверы» недоступны.

Проверки сохранения не защищают права: агент получает только инструменты и модели запускающего, и это держит `AccessGate` перед каждым вызовом. Проверки держат согласие записи с тем, что автор видит в редакторе.

#### KD-5: Сохранение создаёт новую версию, только если активная версия записи — та, с которой начата правка

Правило и его транзакцию описывает [data-model design-agents.md](../data-model/design-agents.md), KD-2: при другой активной версии ответ — 409 `RECORD_VERSION_CONFLICT`, и версия не остаётся (AC-08.1). «Предлагать в главном чате», включение плагина и «Поделиться» версию не меняют.

#### KD-6: Модуль делится на два: `LibraryModule` — сервисы без импорта модуля агентов; `LibraryApiModule` — маршруты и регистрация инструментов записей, он импортирует оба

`AgentsModule` импортирует `LibraryModule`: пакет `agents` получает записи через порт `RecordLibrary`, который реализует `LibraryService`. Если бы `LibraryModule` импортировал `AgentsModule` ради реестра серверов, Nest упал бы на круговом импорте при старте. Поэтому серверы реестра сервису передаёт вызывающий: маршруты и инструменты записей берут их из `Agents.mcp`. Тот же разрез сделан для прав и записан паттерном [port-module-split.md](../../code-system/patterns/port-module-split.md).

#### KD-7: Аудит — свой вид события на каждое действие с записью, в транзакции этого действия; «было» и «стало» — выборка полей без содержимого и описания

Виды: `library_create`, `library_update`, `library_audience`, `library_copy`, `library_delete`, `library_rollback`, `library_restore`, `library_enable`; тип объекта `library_record`. Создание и удаление системной записи пишут те же `library_create` и `library_delete`: действует администратор, а владелец в выборке — `null`. Выборка (`auditSample`): вид записи, имя, владелец, версия, переключатель, держатели номерами и то, что добавляет действие: у копии — id оригинала, у включения — новое значение. Текст промпта не попадает в аудит потому, что его нет в выборке (FR-10). Событие пишется в той же транзакции, что изменение, поэтому откаченное изменение не оставляет события.

#### KD-9: «Максимум шагов» новой записи — ключ `library_settings` хранилища настроек

Хранилище — таблица `settings` по паттерну [keyed-settings.md](../../code-system/patterns/keyed-settings.md); миграция встроенных строк ставит `defaultMaxTurns` = 40. Веб получает значение полем `defaultMaxTurns` в `GET /api/library/choices` и ставит его в форму новой записи; панель читает и меняет его маршрутами `/api/admin/library/settings`. Поле `maxTurns` в теле записи обязательно, и сервер его не подставляет; сохранённые записи смена настройки не меняет. Сохранение настройки пишет `SettingsService`: общий вид `admin_change` с типом объекта `library_settings`.

#### KD-10: «Поделиться» у личной записи и у плагина — один маршрут и одно решение `decideAudience`

Владелец открывает свою личную запись — агента, глубокого агента или скилл — тем же маршрутом `PUT /api/library/:id/audience`, которым ведущий открывает плагин. Адресаты — те же строки `agent_shares`: роль, сотрудник или «все». Условие видимости открывает личную запись каждому её держателю так же, как плагин ([plugins](../plugins/design-plugins.md), KD-3).

Чистая функция `decideAudience` ([pure-decision.md](../../code-system/patterns/pure-decision.md)) решает за всех одинаково. На входе — администратор ли тот, кто задаёт круг. Администратор задаёт любой круг из существующих ролей и сотрудников. Владелец или ведущий без права администратора меняет только сотрудников, а «все» и роли должны остаться прежними, иначе ответ — 403 `ADMIN_REQUIRED`. Роль «Все пользователи» держателем не бывает: её выбор записывается как «все».

Решение сравнивает держателей вместе с уровнем доступа, потому что им же пользуются документы и файлы ([space design-sharing.md](../space/design-sharing.md), KD-2): без права администратора роль и «все» нельзя и перевести на другой уровень. У записи каждый держатель имеет уровень `view`.

Кто вообще может менять круг, решает охрана по виду записи. У плагина это ведущий ([plugins](../plugins/design-plugins.md), KD-6). У личной записи — только её владелец, а держатель получает 403 `RECORD_READ_ONLY`. У системной записи и у записи плагина круг не меняет никто (403 `RECORD_READ_ONLY`): системную видит каждый, а запись плагина доходит до людей только выпуском плагина.

Адресат личной записи видит её, читает, запускает со своими правами и копирует себе. Править, удалять и менять адресатов он не может. Правка владельца создаёт новую активную версию, и адресаты сразу запускают её. Из чата своя запись с адресатами не меняется ([design-agent-types.md](../deep-agents/design-agent-types.md), KD-3).

Почему не своё решение для личной записи: правила те же, что у плагина, а вторая функция повторила бы их.

#### KD-11: Системную запись администратор создаёт и удаляет маршрутами панели

Системная запись — строка `agents` без владельца. Встроенная запись — системная с ключом `builtin_key`; её вставляет миграция встроенных строк, и удалить её нельзя. Остальные системные записи, «Глубокий ресерч» среди них, администратор создаёт, правит и удаляет.

Создание идёт тем же сохранением `LibrarySave` в области `system`, что правка в панели: весь реестр серверов, «все серверы» и модели каталога, а имя сверяется только с системными записями. В области `system` у сохранения нет цели (`target`), строка пишется с `owner_id = null`, а автором первой версии остаётся администратор. Удаление идёт через `deleteChecked`, как у сотрудника: встроенная запись даёт отказ `builtin`.

Почему новые маршруты панели: `POST /api/library` всегда создаёт личную запись, а `DELETE /api/library/:id` пускает только владельца. Если научить их системной области, в маршрут сотрудника попадёт ветка администратора. Маршруты панели уже стоят под `@AdminOnly()`.

## Terms

- **Запись** — агент, глубокий агент, скилл или плагин в библиотеке: строка `agents` и её версии.
- **Запись сотрудника** — у записи есть владелец; **системная** — владельца нет; **встроенная** — системная с ключом `builtin_key` (KD-11).
- **Держатель**, или **адресат**, — строка `agent_shares`: роль, сотрудник или «все». Держателей задают у личной записи и у плагина (KD-10); у встроенных записей строки «все» пишет миграция встроенных строк.
- **Смотрящий** — сотрудник, от имени которого идёт чтение: автор запроса HTTP, запускающий в `runtime` или сотрудник беседы, чей чат вызвал инструмент записей.
- **Видимая запись** — запись, которую условие видимости открывает смотрящему.
- **Доступный сервер** — включённый сервер реестра, у которого сотруднику разрешён хотя бы один инструмент.
- **Разрешённые модели** — модели каталога, разрешённые сотруднику правами, без учёта квоты, в порядке списка «Мой доступ».
- **Модель чата по умолчанию** — `chatModel` ключа `model_defaults`; её читает `AccessService.defaultChatModel`.

## Part

- **Part**: `library`
- **Covers**: FR-01, FR-02, FR-05, FR-06, FR-07, FR-08, FR-10, FR-11
- **Depends on**: нет — первая часть
- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md), [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md), [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md)
- **Sibling parts**: `runtime` ([design-runtime.md](design-runtime.md)) получает порт `RecordLibrary`; `web` ([design-web.md](design-web.md)) строит экраны над маршрутами HTTP

**Out of scope**

- Таблицы каталога, версии, агенты по умолчанию, удаление отметкой — [data-model design-agents.md](../data-model/design-agents.md).
- Плагины: состав, выпуск и откат, «Поделиться», включение, копия в плагин — [plugins design-plugins.md](../plugins/design-plugins.md).
- Запуск записей и список записей в главном чате — часть `runtime`.
- Схема содержимого глубокого агента, пять инструментов записей главного чата и их карточка — [design-agent-types.md](../deep-agents/design-agent-types.md).
- Память глубокого агента и маршруты `/api/library/:agentId/memory` — [self-learning design-memory.md](../self-learning/design-memory.md); обучение записи — [self-learning design-training.md](../self-learning/design-training.md).
- Экраны — часть `web`. Права на серверы и модели и их проверка перед вызовом.

**Constraints**

- Изоляция данных (бизнес-ограничение 2, NFR-01): каждый маршрут библиотеки покрыт тестом с двумя сотрудниками и администратором (UC-E1).
- Аудит (FR-10) пишется в транзакции изменения и без текста промпта (KD-7).
- Настройки живут в базе: «Максимум шагов» — ключ `library_settings` (KD-9).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `LibraryModule`: `LibraryService` (сотрудник и порт `RecordLibrary`), `LibraryPanelService` (панель), `LibraryChatService` (инструменты записей) над общими `LibraryRecords` и `LibrarySave` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | сервис открывает транзакцию, пишет запись и аудит (KD-1) |
| `AgentsRepository.findVisible`, `findInPanel` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | поиск по видимости вместо поиска по владельцу (KD-2) |
| Правила сохранения и копии (`decideSave`, `decideDelete`, `planCopy`) | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | по таблице тестов на каждое |
| `LibraryApiModule`: `LibraryController`, `AdminLibraryController`, регистрация инструментов записей | [port-module-split.md](../../code-system/patterns/port-module-split.md) | new | KD-6 |
| `LibrarySettingsService` | [keyed-settings.md](../../code-system/patterns/keyed-settings.md) | new | ключ `library_settings` (KD-9) |
| `decideAudience`, `LibraryService.setAudience` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | решение о держателях плагина отдано и личной записи; охрана по виду записи (KD-10) |
| `LibrarySave` в области `system`, `LibraryPanelService` | [library-record.md](../../code-system/patterns/library-record.md) | extended | создание системной записи без владельца и удаление системной записи (KD-11) |
| `packages/contracts/src/agents/library.ts` | — | new | схемы тел, ответов и содержимого, коды ошибок |
| `IdentityDirectory` | — | extended | `viewerOf` — вход условия видимости; `existing` — проверка держателей; `roleNames` и `userNames` — имена держателей и автора |
| `AccessService` | — | extended | `allowedModels(ownerId)` |
| `Agents.mcp` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | `usable(ownerId)` |
| `AuditLog`, `SessionGuard` с `@AdminOnly()`, `apiError`, `ZodValidationPipe` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md), [logging.md](../../code-system/patterns/logging.md) | reused | — |

## Acceptance Criteria

### FR-01: Запись библиотеки

- From the PRD: AC-01.1, AC-01.2
- Новая запись — личная, в версии 1, с включённым «предлагать в главном чате» (DC-1).
- Запись, которую администратор создаёт маршрутом панели, — системная: владельца у неё нет, её видит каждый сотрудник, а автор версии 1 — администратор (DC-14).

### FR-02: Кто видит запись

- From the PRD: AC-02.1, AC-02.2
- Удалённая, невидимая и несуществующая запись и id не в формате UUID дают один и тот же ответ 404 `RECORD_NOT_FOUND` на каждом маршруте сотрудника (DC-2).
- Право администратора не открывает записей сверх условия видимости; личных записей сотрудников панель не находит (DC-3).
- Адресат личной записи видит её в списке и по id, читает, запускает и копирует; правка, удаление и смена адресатов от него — 403 `RECORD_READ_ONLY`. Владелец без права администратора, который меняет «все» или роли, получает 403 `ADMIN_REQUIRED` (DC-12).

### FR-05: Копия

- From the PRD: AC-05.1, AC-05.2, AC-05.3, AC-05.4, AC-05.5
- Копия называется «{имя} — копия» на языке страницы копирующего, а если имя занято — «{имя} — копия {N}» с наименьшим свободным N; если имя копии длиннее 80 знаков, имя оригинала обрезается так, чтобы суффикс поместился (DC-5).
- Копия записи со «всеми серверами» получает список серверов, доступных копирующему (DC-6).
- Агенты и скиллы, которых запись называет, остаются в копии, только если копирующий их видит; ответ копии перечисляет выпавшее и заменённое (DC-7).

### FR-06: Имя и описание

- From the PRD: AC-06.1, AC-06.2, AC-06.3
- Имя — от 1 до 80 знаков без пробелов по краям, без управляющих символов и переводов строки; уникально в своей группе без учёта регистра и вида ([data-model](../data-model/design-agents.md#contract-definitions), «Таблицы каталога»); описание — от 1 до 300 знаков. Проверка «имя системной записи» идёт, только когда имя меняется (DC-8).

### FR-07: Инструменты и модель из своих прав

- From the PRD: AC-07.1, AC-07.2, AC-07.3
- Сохранение записи сотрудника с выбранной моделью, которая автору не разрешена, отклоняется с причиной `model_not_allowed`, если у автора есть хоть одна разрешённая модель; без разрешённых моделей и у модели `null` модель не проверяется (DC-9).
- «Все серверы» в записи сотрудника отклоняются с причиной `all_servers_not_allowed` (DC-10).

### FR-08: Версия и конфликт сохранения

- From the PRD: AC-08.1
- Переключатель «предлагать в главном чате» и «Поделиться» версию не меняют (DC-11).

### FR-10: Аудит записей

- From the PRD: AC-10.1

### FR-11: Удаление

- From the PRD: AC-11.2
- Удаление ставит отметку ([data-model](../data-model/design-agents.md), KD-7); встроенную запись удалить нельзя (`builtin`).
- Системную запись без `builtin_key` администратор удаляет маршрутом панели; встроенная запись на нём даёт 422 `RECORD_REJECTED` с причиной `builtin` (DC-13).

## Design

### Architecture (C1–C4)

C1 не меняется: новых людей и внешних систем нет.

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — library"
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
    @keyframes lit_c2lib{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2lib{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник или администратор"])
    subgraph os["Overture OS"]
        web["web<br/>экраны библиотеки"]
        api["api<br/>модуль library"]
        db[("Postgres<br/>каталог агентов")]
    end
    entry --> web
    web e1@-->|"сохранить запись"| api
    api e2@-->|"версия и аудит"| db
    db e3@-->|"видимые записи"| api
    api e4@-->|"список"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2lib 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2lib 4.8s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2lib 4.8s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2lib 4.8s linear 3.6s infinite
    class entry entry
    class api,db changed
    class web unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- `api` держит модуль `library`: маршруты библиотеки и панели, проверки сохранения, копию и аудит, а также операции, которые вызывают пакет `agents` и инструменты записей внутри того же процесса.
- `Postgres` держит таблицы каталога `agents`, `agent_versions`, `agent_shares` ([data-model](../data-model/design-agents.md#data-model)) и ключ `library_settings` в `settings`.
- `web` строит экраны над маршрутами из [Contract Definitions](#contract-definitions).

#### C3 · Components: api

**api — сохранение записи**

```mermaid
---
title: "C3 · Components — api, сохранение записи"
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
    @keyframes lit_c3w{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ PUT /api/library/:id"])
    subgraph apiw["api"]
        ctl["1 · LibraryController<br/>автор из сеанса"]
        mcp["Agents.mcp<br/>доступные серверы"]
        svc["2 · LibrarySave<br/>видимость и право менять"]
        idn["IdentityDirectory<br/>статус и роли"]
        acc["AccessService<br/>разрешённые модели"]
        rules["3 · decideSave<br/>чистая функция"]
        repo["4 · AgentsRepository<br/>версия и указатель"]
        audit["AuditLog<br/>событие в транзакции"]
    end
    db[("Postgres")]
    entry --> ctl
    ctl --> mcp
    ctl e1@-->|"правка и серверы"| svc
    svc --> idn
    svc --> acc
    svc e2@-->|"данные проверки"| rules
    rules e3@-->|"можно"| repo
    repo e4@-->|"новая версия"| db
    svc --> audit
    audit --> db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3w 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3w 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3w 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3w 4.8s linear 3.6s infinite
    class entry entry
    class ctl,svc,rules,repo new
    class mcp,acc,db changed
    class idn,audit unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    style apiw fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- `LibraryController` берёт автора и его право администратора из `req.user`, спрашивает `Agents.mcp.usable` о доступных ему серверах и передаёт их дальше вместе с телом.
- `LibrarySave` находит запись через условие видимости, решает, может ли автор её менять, и собирает вход правил: статус и роли, разрешённые модели, прежнее содержимое, видимых автору агентов и скиллы.
- `decideSave` — чистая функция: по входу она отвечает «можно» или отказом с причиной, частью записи и значениями (KD-4).
- `AgentsRepository` вставляет версию и переводит указатель, только если активна версия из тела, и в той же транзакции `AuditLog` пишет событие (KD-5, KD-7).

Сохранение из чата идёт тем же путём: инструмент записей берёт серверы из `Agents.mcp` и зовёт операции `LibraryChatService` ([Contract Definitions](#contract-definitions)).

**api — список и чтение записи**

```mermaid
---
title: "C3 · Components — api, список записей"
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
    @keyframes litr_c3r{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ GET /api/library"])
    subgraph apir["api"]
        ctl["1 · LibraryController<br/>смотрящий из сеанса"]
        mcp["Agents.mcp<br/>доступные серверы"]
        svc["2 · LibraryService<br/>чего не хватает смотрящему"]
        idn["IdentityDirectory<br/>статус и роли"]
        acc["AccessService<br/>разрешённые модели"]
        repo["3 · AgentsRepository<br/>условие видимости"]
    end
    db[("Postgres")]
    entry --> ctl
    ctl --> mcp
    ctl e1@-->|"смотрящий и серверы"| svc
    svc --> idn
    svc --> acc
    svc e2@-->|"профиль смотрящего"| repo
    repo e3@-->|"запрос с условием"| db
    db e4@-->|"видимые строки"| repo
    repo e5@-->|"записи и держатели"| svc
    svc e6@-->|"строки с пометками"| ctl
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3r 7.2s linear 6s infinite
    class entry entry
    class ctl,svc,repo new
    class mcp,acc,db changed
    class idn unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    style apir fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- `AgentsRepository.findVisible` строит один запрос с условием видимости; чтение по id, копия и операции для `runtime` и чата зовут тот же запрос с id.
- Сервис помечает у каждой записи, каких серверов и моделей смотрящему не хватает (`missingRights`), и проецирует держателей: кто не может менять запись, видит только свои роли.
- Пакет `agents` вызывает `LibraryService` напрямую через порт `RecordLibrary`, минуя контроллер.

#### Как решается видимость

Условие видимости и его три источника — свои записи, системные записи, личные записи и плагины, которые смотрящий держит, и записи включённых плагинов в версии из выпуска — описывает [plugins design-plugins.md](../plugins/design-plugins.md), KD-3. Роли смотрящего читаются в момент запроса, поэтому снятие с роли закрывает запись или плагин этой роли со следующего чтения. Право администратора в условии не участвует (DC-3).

### Runtime Flows

Все потоки идут одним путём: сотрудник или администратор — веб — API — база.

#### Flow 1: Сохранение правки и конфликт версии

**Starts when:** автор нажимает «Сохранить» в редакторе, для AC-08.1, AC-07.1, AC-06.1

```mermaid
---
title: "Flow 1 · Сохранение правки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f1 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_f1 9.6s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor E as Аня
    box Overture OS
    participant W as web
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    E->>W: Сохранить, правка начата на версии 3
    W->>A: PUT /api/library/id с версией 3
    Note over A: видимость, право менять, правила сохранения
    alt активна версия 3
        A->>DB: версия 4, указатель на неё, событие library_update
        Note over A,DB: одна транзакция
        A-->>W: запись в версии 4
        W-->>E: Сохранено
    else активна уже версия 4
        A->>DB: перевод указателя при версии 3
        Note over A,DB: указатель не сдвинулся, версия не осталась
        A-->>W: 409 RECORD_VERSION_CONFLICT
        W-->>E: блок конфликта, правка в форме
    end
```

**Outcome:** запись в версии 4, одно событие `library_update`; вторая вкладка получает конфликт, и запись остаётся в версии 4.

**Failure handling:**

- Правила сохранения отклонили правку (сервер недоступен автору, модель не разрешена или не вызывает инструменты, «все серверы» у сотрудника, агент или скилл не виден) → 422 `RECORD_REJECTED` с причиной; база не меняется.
- Имя занято в группе автора или совпадает с именем системной записи → 409 `RECORD_NAME_TAKEN` с причиной `own` или `system`; база не меняется. Одновременное создание двух записей с одним именем отклоняет уникальный индекс, и вторая получает тот же ответ.
- Тело не прошло схему своего вида или его вид не совпадает с видом записи → 400 `VALIDATION_FAILED`.
- Запись не видна автору → 404 `RECORD_NOT_FOUND`; видна, но менять её он не может → 403 `RECORD_READ_ONLY`.

#### Flow 3: Копия

**Starts when:** смотрящий выбирает «Скопировать себе», для AC-05.1, AC-05.3, AC-05.4, AC-05.5

```mermaid
---
title: "Flow 3 · Копия записи"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f3{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f3 6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f3 6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f3 6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f3 6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f3 6s linear 4.8s infinite}
---
sequenceDiagram
    actor E as Борис
    box Overture OS
    participant W as web
    participant A as api
    participant DB@{ "type": "database" } as Postgres
    end
    E->>W: Скопировать себе
    W->>A: POST /api/library/id/copy
    Note over A: видимость, серверы и модели Бориса, свободное имя
    A->>DB: новая личная запись Бориса с версией 1 и событие library_copy
    Note over A,DB: оригинал не меняется
    A-->>W: копия, выпавшие серверы, агенты и скиллы, заменённые модели
    W-->>E: уведомление о копии
```

**Outcome:** у Бориса личная запись в версии 1 из активной версии оригинала, с серверами, доступными ему, и моделями по правилу замены; оригинал не меняется, и его правки копию не трогают (AC-05.2). Копию своей записи в плагин описывает [plugins](../plugins/design-plugins.md), KD-9.

**Failure handling:**

- Запись не видна или это плагин → 404 `RECORD_NOT_FOUND`, копии нет.

Правило замены модели (`replaceModel`) действует на каждую выбранную модель содержимого: у агента — одну, у глубокого агента — его собственную и модель каждого сабагента. Модель `null` копируется как есть.

1. Модель разрешена копирующему → остаётся.
2. Иначе модель чата по умолчанию выбрана и разрешена ему → она.
3. Иначе у него есть разрешённые модели → первая из них в порядке «Мой доступ».
4. Иначе модель остаётся, а `missingRights` копии её помечает (AC-05.5).

### Contract Definitions

Все маршруты — под глобальной проверкой сеанса; сотрудник берётся только из `req.user.id`. Тела проверяет `ZodValidationPipe` схемами из `packages/contracts/src/agents/library.ts`. Маршруты `/api/admin/library/...` помечены `@AdminOnly()`.

**Маршруты сотрудника**

- **`GET /api/library`** — видимые смотрящему записи, по имени без учёта регистра. Returns список `RecordSummary`.
- **`GET /api/library/:id`** — одна видимая запись с содержимым. Returns `RecordDetail`. 404 `RECORD_NOT_FOUND`, если записи нет, она не видна или id не UUID.
- **`POST /api/library`** — создаёт личную запись смотрящего или его плагин из вида, имени, описания и содержимого. Returns `RecordDetail` (DC-1). 400 `VALIDATION_FAILED`, 403 `RECORD_READ_ONLY`, 409 `RECORD_NAME_TAKEN`, 422 `RECORD_REJECTED`.
- **`PUT /api/library/:id`** — сохраняет имя, описание и содержимое записи, которую смотрящий может менять; тело несёт `version`, с которой начата правка. Returns `RecordDetail` с новой версией. Ошибки — как у создания, плюс 404 `RECORD_NOT_FOUND` и 409 `RECORD_VERSION_CONFLICT`. Сохранение плагина — его выпуск ([plugins](../plugins/design-plugins.md), KD-4).
- **`POST /api/library/:id/copy`** — копирует видимую запись в новую личную запись смотрящего (Flow 3). Тело — `language`: язык пометки «копия»; с `pluginId` — копия в плагин ([plugins](../plugins/design-plugins.md), KD-9). Returns `CopyResult`. 404 `RECORD_NOT_FOUND`.
- **`DELETE /api/library/:id`** — ставит отметку удаления на запись, которую смотрящий может менять. Returns 204. 404, 403 `RECORD_READ_ONLY`.
- **`GET /api/library/choices`** — что сотрудник может выбрать в своей записи. Returns `servers` — имена доступных ему серверов, `defaultModel` — модель новой записи по правилу замены из Flow 3 или `null`, пока администратор её не выбрал, и `defaultMaxTurns` (KD-9). Список разрешённых моделей с именами веб берёт из `GET /api/access/models`.
- **`PUT /api/library/:id/audience`** — держатели своей личной записи или плагина (KD-10). Тело `{ everyone, roleIds, userIds }`; версия записи не меняется, событие — `library_audience`. Returns `RecordDetail`. 404 `RECORD_NOT_FOUND` — запись не видна; 403 `RECORD_READ_ONLY` — смотрящий не владелец личной записи и не ведущий плагина, или запись системная, или это запись плагина; 403 `ADMIN_REQUIRED` — не администратор поменял «все» или роли; 422 `RECORD_REJECTED` с причиной `holder_not_found`.
- **`POST /api/library/:id/rollback`**, **`POST /api/library/:id/restore`**, **`PUT /api/library/:id/enabled`** — маршруты плагина: [plugins design-plugins.md](../plugins/design-plugins.md#contract-definitions). `rollback` принимает и личное приложение владельца: [app-builder design-api.md](../app-builder/design-api.md#contract-definitions).

**Маршруты панели**

- **`GET /api/admin/library/system`** — системные записи и плагины без удалённых. Returns список `RecordSummary` с полной аудиторией и `builtinKey`.
- **`GET /api/admin/library/:id`**, **`PUT /api/admin/library/:id`** — чтение и сохранение системной записи с `version`, как у сотрудника; другая запись — 404 `RECORD_NOT_FOUND`. Новые серверы и модель администратор выбирает из всего реестра и каталога (KD-4).
- **`POST /api/admin/library`** — создаёт системную запись (KD-11). Тело — `CreateLibraryBodySchema`, как у `POST /api/library`, вида `agent`, `deep_agent` или `skill`; вид `plugin` — 400 `VALIDATION_FAILED`. Returns `RecordDetail` записи без владельца в версии 1. 400 `VALIDATION_FAILED`, 409 `RECORD_NAME_TAKEN` — имя есть у другой системной записи, 422 `RECORD_REJECTED`.
- **`DELETE /api/admin/library/:id`** — ставит отметку удаления на системную запись (KD-11). Returns 204. 404 `RECORD_NOT_FOUND` — запись не системная; 422 `RECORD_REJECTED` с причиной `builtin` — встроенная запись.
- **`GET /api/admin/library/settings`**, **`PUT /api/admin/library/settings`** — `LibrarySettings`: `defaultMaxTurns` в границах `maxTurns` записи (от 1 до 200) и `updatedAt` — дата последнего сохранения или `null`, пока стоит значение миграции. Значение вне границ — 400 `VALIDATION_FAILED`, и ничего не меняется.

Не администратор на маршрутах панели получает 403 `ADMIN_REQUIRED` и запись `access_denied` от `SessionGuard`.

**`RecordSummary`** — строка списка

- `id`, `kind`, `name`, `description`, `version` (номер активной версии), `updatedAt`, `offerInChat`, `builtinKey`.
- `mine` — смотрящий — владелец; `author` — `{ id, name }` владельца или `null` у системной записи.
- `audience` — держатели: `everyone`, `roles` (`{ id, name, member }`), `users`. Кто может менять запись, и панель видят их целиком; остальные — только роли, где `member` истинно.
- `plugin`, `enabled`, `composition` — поля плагина ([plugins](../plugins/design-plugins.md#contract-definitions)); у других записей `null`.
- `missingRights` — список `{ subagent, servers, model }`: чего смотрящему не хватает для запуска. `subagent` — имя сабагента или `null` для самой записи. Пустой список — хватает всего. «Все серверы» и модель `null` пропусков не дают.
- `canEdit`, `canShare`, `canDelete` — может ли смотрящий править, делиться и удалять. Править может владелец личной записи, ведущий плагина — плагин и его записи, администратор — системную запись маршрутами панели. Делиться может владелец своей личной записью и ведущий плагином (KD-10). Удалять может владелец личной записи, ведущий плагина и администратор — системную запись без `builtin_key`.

**`RecordDetail`** — `RecordSummary` и `content` по виду; у агента и глубокого агента ещё `connectedSkills` — скиллы его списка без текста.

**`AgentContent`** (`AgentContentSchema`)

- `prompt` — непустой, без верхнего предела.
- `servers` — имена серверов реестра без повторов; `*` — «все серверы», только в системной записи.
- `model` — id модели с префиксом провайдера или `null`.
- `maxTurns` — от 1 до 200.
- `agents` — id записей-агентов, которых агент может запускать; без повторов.
- `tools` — встроенные инструменты платформы из закрытого набора `RecordToolSchema`.
- `skills` — id скиллов ([agent-guidance](../agent-guidance/design-server.md), KD-5).

**`CopyResult`** — `record` (`RecordDetail` копии), `removedServers` (`{ subagent, servers }`), `replacedModels` (`{ subagent, from, to }`), `removedAgents` и `removedSkills` — id записей, которых копирующий не видит.

**Для части `runtime`**

Порт `RecordLibrary` объявлен в `packages/agents/src/start/record-library.ts`, его операции описывает [data-model design-agents.md, «Порт `RecordLibrary`»](../data-model/design-agents.md#contract-definitions). Реализует его `LibraryService`: `listVisible`, `resolve` и `skills` читают через условие видимости от имени запускающего, `resolveBuiltin` — агента по умолчанию по ключу, `version` — версию по id без проверки видимости.

**Для инструментов записей главного чата**

Пять инструментов записей и их отказы описывает [design-agent-types.md](../deep-agents/design-agent-types.md), KD-3. Им `LibraryChatService` даёт операции, которые идут по тем же правилам сохранения, видимости и аудита, что маршруты:

- **`chatContext(userId, servers)`** собирает данные для изменения записи до транзакции шага. К сведениям о доступных серверах и реестре добавляет данные сотрудника, его права администратора и разрешённые модели. Для администратора также читает модели каталога.
- **`chatRecords(userId)`**, **`chatRecord(userId, recordId)`** читают от лица сотрудника видимые ему записи агентов и приложений. При чтении одной записи отсутствующая, недоступная или неподдерживаемая запись даёт `null`. Тренер выбирает доступных для запуска агентов из одного списка `chatRecords(userId)`.
- **`reviewChatChange(context, change)`** — проверка создания, правки или удаления без записи; отвечает отказом или содержимым карточки.
- **`saveChatChange(context, card)`** — сохраняет одобренную карточку в точке сохранения транзакции шага: повторяет проверки на версии, которую показала карточка, и пишет версию с событием аудита.

**Error handling**

Коды — объект `LibraryErrorCode`; тело ответа — общее `{ statusCode, error, errorCode, message, reason? }` от `apiError`, одно постоянное сообщение на код.

- `RECORD_NOT_FOUND` — 404: записи нет, она удалена, не видна, id не UUID; на маршруте панели — запись не системная. Тело одно на все случаи (AC-02.1).
- `RECORD_READ_ONLY` — 403: запись видна, но смотрящий не может её менять.
- `RECORD_VERSION_CONFLICT` — 409: активна уже не та версия, с которой начата правка.
- `RECORD_NAME_TAKEN` — 409, `reason`: `own` — имя есть в группе автора; `system` — так называется системная запись.
- `RECORD_REJECTED` — 422, `reason` из `LibraryRejectReasonSchema`: `server_not_allowed`, `all_servers_not_allowed`, `model_not_allowed`, `tools_not_supported`, `agent_not_visible`, `skill_not_visible`, `holder_not_found`, `builtin`.
- `MEMORY_FORBIDDEN` — 403 маршрутов памяти глубокого агента ([self-learning design-memory.md](../self-learning/design-memory.md)).
- `VALIDATION_FAILED` — 400 от `ZodValidationPipe`: тело не прошло схему своего вида (AC-06.3). Тот же ответ даёт сервис на сохранение, где `kind` тела не совпадает с видом записи.

### Data Model

Таблицы `agents`, `agent_versions`, `agent_shares`, их ключи и правила уникальности имён описывает [data-model design-agents.md, Data Model](../data-model/design-agents.md#data-model). Колонку `plugin_id` и таблицу `plugin_enablements` — [plugins design-plugins.md, Data Model](../plugins/design-plugins.md#data-model). Настройка «Максимум шагов» — ключ `library_settings` таблицы `settings` (KD-9).

### State Transitions and Invariants

Версии записи — создана, активна, прежняя — описывает [data-model design-agents.md](../data-model/design-agents.md), KD-2; жизнь плагина и его выпусков — [plugins](../plugins/design-plugins.md), KD-4.

**Invariants**

1. Владелец записи не меняется за всю её жизнь; у системной записи владельца нет.
2. Записи целиком читаются только через два условия (KD-2): маршруты сотрудника, порт `RecordLibrary` и инструменты записей — через условие видимости, и невидимая запись отвечает как несуществующая; маршруты панели — через условие панели. Узкое чтение имён не отдаёт ни описания, ни содержимого.
3. Право администратора не открывает содержимое личной записи сотрудника: администратор видит её, только когда сам её держатель.
4. Сохранение со старой версией ничего не меняет.
5. Встроенная запись всегда системная и не удаляется.
6. Каждое изменение записи через операции библиотеки пишет одно событие аудита в своей транзакции, и в событии нет содержимого.
7. Держателей личной записи меняет только её владелец, держателей плагина — только его ведущий.

## Test Strategy

Правила — чистые функции сохранения и копии; каждую проверяет одна таблица. Остальные случаи идут через HTTP на настоящей базе, с двумя сотрудниками и администратором; модель не вызывается ни разу. Плагины проверяет [plugins](../plugins/design-plugins.md#тесты).

### Main Use Cases

- **UC-1: Создать и открыть снова** — covers AC-01.2
  - Given: у Ани нет записей.
  - When: она создаёт агента и открывает его по id.
  - Then: имя, описание, переключатель и содержимое те же; версия 1, переключатель включён, запись личная.
- **UC-4: Копия с заменой** — covers AC-05.1, AC-05.2, AC-05.3
  - Given: в системном агенте серверы Jira и Sentry и модель, которая Борису не разрешена; Борису доступен только Sentry и разрешена модель чата по умолчанию.
  - When: Борис копирует агента, потом администратор сохраняет новую версию оригинала.
  - Then: в копии только Sentry и модель чата по умолчанию; ответ называет выпавший Jira и замену модели; копия Бориса после правки не изменилась.
- **UC-6: Аудит без промпта** — covers AC-10.1
  - Given: у Ани нет записей.
  - When: Аня создаёт агента, правит его, Борис копирует системного агента, Аня удаляет своего.
  - Then: в аудите ровно четыре события библиотеки этого сценария — создание, правка, копия (с id оригинала), удаление, — и ни одно не содержит текста промпта.
- **UC-7: Системная запись из панели** — covers DC-13, DC-14
  - Given: администратор, сотрудник Борис, встроенный агент по умолчанию.
  - When: администратор создаёт агента маршрутом `POST /api/admin/library`, Борис читает список, администратор удаляет нового агента и агента по умолчанию маршрутом `DELETE /api/admin/library/:id`.
  - Then: у нового агента нет владельца, Борис видит его в списке; удаление нового агента — 204, и запись пропадает из списка Бориса; удаление агента по умолчанию — 422 `RECORD_REJECTED` с причиной `builtin`, запись на месте.

### Error and Edge Use Cases

- **UC-E1: Чужая личная запись — как несуществующая** — covers AC-02.1
  - Given: личный агент Ани без держателей, Борис, администратор и id, которого нет.
  - When: Борис и администратор зовут каждый маршрут сотрудника и панели с id агента Ани и с несуществующим id.
  - Then: каждый ответ по агенту Ани равен ответу по несуществующему id; списки Бориса и администратора агента не содержат; запись не изменилась.
- **UC-E2: Правила сохранения** — covers AC-06.1, AC-06.2, AC-06.3, AC-07.1, AC-07.2, AC-07.3
  - Given: строки таблицы правил: имя уже есть у автора; имя системной записи; описание в 301 знак; новый сервер без права; сервер в записи, на который право потеряно; «все серверы» у сотрудника; модель не разрешена при другой разрешённой; у автора нет разрешённых моделей; администратор добавляет сервер, на который у него нет права.
  - When: правило решает по каждой строке; через HTTP — одна строка отказа и одна строка «прошло».
  - Then: отказы с причинами из [Error handling](#contract-definitions), а потерянный сервер, отсутствие моделей и выбор администратора проходят; после отказа запись не изменилась.
- **UC-E3: Право менять** — covers DC-3
  - Given: системный агент; сотрудник без права администратора.
  - When: сотрудник правит и удаляет системного агента маршрутами сотрудника и панели и сохраняет настройку библиотеки; администратор сохраняет настройку со значением 201.
  - Then: 403 `RECORD_READ_ONLY` на маршрутах сотрудника и 403 `ADMIN_REQUIRED` на маршрутах панели, в том числе у настройки; значение 201 — 400 `VALIDATION_FAILED`; запись не изменилась.
- **UC-E4: Замена модели в копии** — covers AC-05.4, AC-05.5
  - Given: строки таблицы замены: модель разрешена; разрешена только модель чата по умолчанию; разрешены две другие; не разрешено ничего.
  - When: правило замены решает по каждой строке.
  - Then: модель остаётся; модель чата по умолчанию; первая из двух в порядке «Мой доступ»; модель остаётся и отмечена в `missingRights`.
- **UC-E5: Конфликт версии** — covers AC-08.1
  - Given: запись в версии 3.
  - When: два сохранения с версией 3 одно за другим.
  - Then: первое даёт версию 4, второе — 409 `RECORD_VERSION_CONFLICT`; активна версия 4 с содержимым первого.
- **UC-E6: Учётная запись удалена из базы** — covers AC-11.2
  - Given: личный агент Ани.
  - When: строку Ани удаляют из базы.
  - Then: строк каталога Ани в базе нет.
- **UC-E7: Адресат личной записи** — covers DC-12
  - Given: личный агент Ани; Борис, Галя; Аня без права администратора.
  - When: Аня открывает агента Борису маршрутом `PUT /api/library/:id/audience`, затем пробует добавить роль; Борис и Галя читают список и агента по id; Борис правит, удаляет агента и меняет его держателей.
  - Then: Борис видит агента, Галя получает 404 `RECORD_NOT_FOUND`; роль от Ани — 403 `ADMIN_REQUIRED`; каждое действие Бориса — 403 `RECORD_READ_ONLY`, запись и держатели не изменились.

## Security Considerations

- **Authentication & Authorization**: все маршруты закрыты сеансом; маршруты панели — `@AdminOnly()`. Владелец новой записи и автор правки — только `req.user.id`, тело его не несёт. Право менять решает сервис по владельцу записи, ведущему плагина и `req.user.isAdmin`, а видимость — одно условие репозитория (KD-2). Держателей меняют только владелец личной записи и ведущий плагина; роли и «все» — только администратор (KD-10). Системную запись создают, меняют и удаляют только маршруты панели и инструменты записей у администратора (KD-11).
- **Input Validation**: тела проверяют схемы `contracts` (длины, формы содержимого, закрытый набор инструментов, `*` без повторов). Права автора и видимость агентов и скиллов проверяет сервис до записи; id не в формате UUID не доходит до базы.
- **Sensitive Data Handling**: содержимое записи получают только те, кому она видна. В аудит и лог не попадают ни промпт, ни описание, ни содержимое: только id, имена записей, версии и держатели. Тела ошибок постоянные и не говорят, существует ли невидимая запись.
- **Известное и принятое следствие**: ответ 409 `RECORD_NAME_TAKEN` с причиной `system` говорит сотруднику, что системная запись с таким именем есть: имя системной записи сотрудник занять не может (AC-06.2).

## Risks and Mitigation

- **Ошибка в условии видимости открывает чужую личную запись** — высокое влияние, низкая вероятность. Условий чтения записей два — видимость и условие панели, узкое чтение имён не отдаёт описания и содержимого, а UC-E1 проходит каждый маршрут сотрудника и панели с двумя сотрудниками и администратором.
- **Проверки сохранения примут за защиту прав** — высокое влияние, низкая вероятность. KD-4 говорит прямо: права держит `AccessGate` при каждом вызове, а сохранение только согласует запись с редактором.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0–1.5 | 2026-11-17 – 2026-11-18 | Первая версия, утверждение, ADR-0016, сверка с кодом после сборки |
| 1.6 | 2026-11-22 | Сверка с кодом: виды `agent` и `deep_agent`, операции для инструментов записей главного чата |
| 1.7 | 2026-11-30 | Решение владельца о списке задач: у `AgentContent` нет флажка `taskList` |
| 1.8 | 2026-12-06 | Чистка от устаревших описаний |
| 1.9 | 2026-12-06 | По коду: каталог `agents` и `agent_versions`, видимость по plugins KD-3, настройка в `settings`; таблицы, версии, плагины и порт — ссылками на data-model и plugins |
| 1.10 | 2026-12-06 | Решения владельца: держатели у личной записи тем же маршрутом и решением `decideAudience`, что у плагина (KD-10, DC-12, UC-E7); администратор создаёт и удаляет системную запись маршрутами панели `POST /api/admin/library` и `DELETE /api/admin/library/:id` (KD-11, DC-13, DC-14, UC-7) |
| 1.11 | 2026-12-23 | `rollback` принимает и личное приложение владельца |
| 1.12 | 2026-12-26 | `decideAudience` сравнивает держателей вместе с уровнем (KD-10) |
| 1.13 | 2026-12-31 | По коду: смотрящего с ролями отдаёт `IdentityDirectory.viewerOf` (KD-2) |
| 1.14 | 2026-12-31 | По коду: поля `author` |
