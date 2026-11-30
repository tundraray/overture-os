# Плагины — Design Document — plugins

**Status:** На утверждении · **Date:** 2026-11-29 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-skills.md](./design-skills.md)

## Snapshot

**Overview.** Плагин — запись библиотеки нового вида `plugin` в той же таблице `agents`, что агенты и скиллы. Его записи — обычные скиллы, агенты и глубокие агенты, у которых проставлен плагин-хозяин: их правит ведущий тем же редактором и теми же версиями. Версия записи-плагина — выпуск: она называет каждую запись плагина вместе с id её версии и серверы реестра плагина. Ведущий выпускает новую версию и откатывает плагин активацией прежней. «Поделиться» остаётся только у плагина: администратор делится им с ролями и сотрудниками, ведущий — с сотрудниками по имени. Сотрудник сам включает плагин. Список доступного, который часть `skills` сделала единственным для всех читателей, получает третий источник: записи включённых и выданных плагинов в версии из активного выпуска, с именем `плагин:имя`. Читатели этого списка не меняются.

- **Не меняется**: читатели списка доступного (каталог, `read_skill`, запуск по имени, предзагрузка, меню «+»), права в запуске — права владельца задачи, неизменные версии с активной, копирование записи, аудит.
- **Главный риск**: ошибка в одном условии видимости открыла бы черновик или чужую запись во всех местах сразу; её ловит один e2e-тест ([Тесты](#тесты)).
- **Открытые вопросы**: нет. Дизайн идёт на вариантах PRD (Undetermined Items): «Глубокий ресерч» — встроенная запись, ссылки копии на личные записи выпадают, первая версия плагина пустая, имя, описание и автовызов записи плагина доходят без выпуска.

### Key Decisions

#### KD-1: Плагин — запись вида `plugin`, его версия — выпуск

Плагин — строка `agents` вида `plugin`: имя, описание, владелец-ведущий, отметка удаления, держатели в `agent_shares` и указатель на активную версию — те же столбцы, что у любой записи. Содержимое версии плагина — `records` (пары «id записи плагина, id её версии») и `servers` (имена серверов реестра, которые ведущий добавил сам). Активная версия — текущий выпуск; номер версии — номер выпуска.

Почему не иначе. Агент уже называет других агентов в содержимом, но не отдаёт их получателю: держать набор и выдавать его может только запись, у которой есть держатели. Отдельные таблицы «плагин» и «выпуск» повторили бы версии, указатель, удаление и аудит, которые у записи уже есть ([library-record.md](../../code-system/patterns/library-record.md)). Id записей и версий лежат в содержимом, как `agents` и `skills` агента: это id внутри определения, для которых [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) допускает ссылку без ключа.

#### KD-2: Запись плагина — та же запись библиотеки с колонкой `plugin_id`; строкой владеет ведущий

Запись плагина отличается от личной одной колонкой `agents.plugin_id` — id записи-плагина. `owner_id` у неё — владелец плагина. Поэтому удаление учётной записи ведущего уносит записи плагина каскадом, как его плагин, а автор в строке списка — ведущий. Владельцем по смыслу считается плагин: запись плагина не входит в «свои записи» ведущего ни в списке доступного, ни в правиле имени, ни в «Поделиться».

Имя уникально в трёх группах, каждая — частичный индекс без учёта регистра среди неудалённых: личные записи и плагины одного владельца по-прежнему отдельно (`agents_owner_name_idx` без записей плагина и без вида `plugin`), записи одного плагина (`agents_plugin_member_name_idx`), плагины компании (`agents_plugin_name_idx`). Внутри плагина имя не повторяется между видами, как у личных записей. Двоеточие запрещено в имени любой записи: оно отделяет имя плагина от имени записи (KD-3).

Почему не иначе. Ведущий как обычный владелец без `plugin_id` сделал бы копию его личной записью: она стояла бы в его «своих» в активной версии, то есть черновиком. Пустой `owner_id`, как у встроенных, потерял бы каскад и автора. Отдельная таблица членства — второй путь к записи рядом со строкой.

#### KD-3: Третий источник списка доступного — записи включённых плагинов в версии из выпуска

Одно чтение `AgentsRepository.findVisible` отдаёт три источника ([design-skills.md](./design-skills.md), KD-1):

- встроенные записи — строки без владельца — видят все включённые сотрудники;
- свои записи — строки сотрудника без `plugin_id`, включая его плагины, — в активной версии;
- записи плагина — видит сотрудник, которому плагин виден (он владелец или держатель: он сам, его роль, «все» при хотя бы одной роли) и который его включил. Чтение разворачивает `records` активной версии плагина и отдаёт каждую запись в версии, которую выпуск называет.

Плагин сам, как запись вида `plugin`, видят его владелец и держатели — включён он или нет. Ветки «запись сотрудника по его роли» и «системная запись по держателю» уходят: личной записи не видит никто, кроме владельца, а записей без владельца, кроме встроенных, нет.

Запись плагина в строке списка называется `плагин:имя` и несёт поле `plugin` (id и имя плагина). Составное имя вычисляет `LibraryService` при построении строк из имени плагина и имени записи; в таблице лежит обычное имя записи. Читатели сравнивают и показывают `name` ([design-skills.md](./design-skills.md#contract-definitions), порт `RecordLibrary`), поэтому `read_skill("sre-tools:Отчёт")`, `start_agent` с таким именем и строка каталога различают одноимённые записи разных плагинов и личные без своего кода (AC-18.1). Порт `listVisible` строк вида `plugin` не отдаёт: агенту плагин как запись не нужен.

Какие записи плагина видит получатель, решает только активный выпуск: имя, описание и `offerInChat` берутся со строки записи (AC-12.2), текст — из версии выпуска (AC-12.1), а отметка удаления записи плагина на список не влияет. Если выпуск называет удалённую и неудалённую запись плагина с одним именем — после переименования или отката, — список отдаёт только неудалённую, поэтому составное имя остаётся однозначным. Удалённый плагин не отдаёт ни себя, ни своих записей.

Почему не иначе. Свой список у плагина рядом с `findVisible` — второе условие видимости, которое читатели должны были бы помнить. Разделение имени и плагина на два поля для модели дало бы читателям новый поиск по паре; составное имя проходит через `name`, которое они уже сравнивают.

#### KD-4: Выпуск — новая версия плагина, откат — активация прежней; черновик выводится

Выпуск — существующее сохранение записи `PUT /api/library/:id` с видом `plugin`, то есть те же `createVersion` и `activateVersion` в одной точке сохранения. Тело несёт имя, описание и серверы, добавленные вручную; список `records` собирает сервер из текущей активной версии каждой неудалённой записи плагина. Указатель переходит на новую версию, только если активна версия, которую видел ведущий. Откат — одна новая операция `POST /api/library/:id/rollback`: `activateVersion` на версию с наибольшим номером ниже активного (UXRD PL-03); номер следующего выпуска продолжает счёт (AC-14.2). Отдельного маршрута выпуска нет, а маршрута активации прежней версии у записи нет, поэтому откат — единственный новый маршрут версий.

Черновик ничем не хранится: страница плагина сравнивает записи плагина в их активных версиях с активным выпуском. Запись, чья активная версия отличается от версии в выпуске, — «есть невыпущенные правки»; запись, которой нет в выпуске, — «не выпущена»; удалённая запись, которая есть в выпуске, — «будет убрана при выпуске».

«Убрать из плагина» — существующая отметка удаления записи (`DELETE /api/library/:id`). Получатели видят запись, пока её называет активный выпуск (KD-3), поэтому уборка ждёт выпуска, а откат на выпуск с этой записью возвращает её получателям целиком (UXRD KD-6). «Вернуть в плагин» снимает отметку (`POST /api/library/:id/restore`). Без этого маршрута убранное не вернуть: откат показывает запись получателям, но следующий выпуск снова её исключит, а новая копия — другая запись без памяти и с отказом её расписаний (AC-20.5).

Поэтому каждое сохранение плагина — выпуск: и правка имени, описания или серверов выпускает невыпущенные правки записей. Экран части `web` отдаёт имя, описание и список серверов в теле этого сохранения.

Почему не иначе. Отметка «невыпущено» на записи — второе состояние рядом с версиями, которое надо держать в согласии с ними. Отдельная колонка «убрана» повторила бы `deleted_at`. Отдельный маршрут выпуска повторил бы сохранение записи.

#### KD-5: Отметка включения — таблица `plugin_enablements`

Строка «сотрудник включил плагин» — ключ `(user_id, plugin_id)`, оба внешние ключи с каскадом. Включение вставляет строку, выключение удаляет; список доступного соединяется с ней (KD-3).

Почему не иначе. `agent_shares` пишут ведущий и администратор, а снятие держателя удаляет его строку, тогда как включение должно пережить конец и возврат «Поделиться» (AC-16.3), а роль-держатель отдельной строки сотрудника вообще не имеет. Флаг `offer_in_chat` общий для всех на записи, `settings` — значения платформы, а массив id на `identity_users` не держит внешний ключ ([ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md)).

#### KD-6: «Поделиться» только у плагина, одним маршрутом и одной функцией решения

`PUT /api/library/:id/audience` принимает держателей плагина — «все», роли, сотрудники — от ведущего и от администратора. Чистая функция `decidePluginAudience` ([pure-decision.md](../../code-system/patterns/pure-decision.md)) заменяет `decideEmployeeAudience` и `decideSystemAudience`: администратор задаёт любой круг из существующих ролей и сотрудников; ведущий без права администратора меняет только сотрудников, а «все» и роли должны остаться ровно такими, какие есть (AC-15.2, AC-15.3); роль «Все сотрудники» держателем не бывает, её выбор администратором записывается как «все» (AC-15.4). Вид, кроме `plugin`, маршрут отклоняет.

У скиллов, агентов и глубоких агентов «Поделиться», `closedAt`, запреты и системные записи вне встроенных удаляются с их маршрутами, правилами, полями контракта и тестами ([Что убирается](#что-убирается-вместе-с-изменением)).

#### KD-7: Право «вести плагины» — колонка роли, правило «ведёт» — одна функция

`identity_roles.manage_plugins` стоит рядом с `train_own` и `train_any` и доходит до `req.user` тем же путём: роль → сессия → `AuthUser.managePlugins` → `GET /api/auth/me`. «Супер-администратор» несёт его в миграции встроенных строк, а роль «Все сотрудники» не получает, как и права обучать.

Сотрудник ведёт плагин, когда он администратор или владелец плагина с этим правом. Одна функция `leadsPlugin` отвечает это для плагина и его записей, и её зовут правка, выпуск, откат, «Поделиться», удаление, возврат, копия в плагин, обучение и экран памяти. В правиле обучения `leadsPlugin` заменяет «автор записи»: ведущему по-прежнему нужно право обучать своих агентов, а обладателю права обучать любых агентов запись плагина открывает условие панели. Создать плагин может обладатель права или администратор. Ведущий, потерявший право, плагин не ведёт, а получатели его не теряют (AC-09.4).

Почему не иначе. Право администратора шире, права обучать говорят об обучении. Проверка владельца без права оставила бы ведущему плагин после снятия права, а AC-09.4 отдаёт его администратору.

#### KD-8: Администратор ведёт плагины теми же маршрутами библиотеки через условие панели

Условие панели (`inPanel`) теперь находит встроенные записи, плагины и записи неудалённых плагинов; личных записей оно по-прежнему не находит. Маршруты ведущего на `/api/library/:id` ищут плагин и его записи этим условием и пропускают того, кого `leadsPlugin` признаёт ведущим. Держатель, который плагин не ведёт, получает 403 `RECORD_READ_ONLY`, а тот, кто плагин не видит и не ведёт, — 404 `RECORD_NOT_FOUND`, так что маршрут не выдаёт существование чужого плагина. Поэтому администратор работает на той же странице плагина, что ведущий (UXRD KD-7), а существующий список панели `GET /api/admin/library/system` отдаёт вместе со встроенными записями все плагины. Тем же условием ведущий открывает запись плагина в редакторе в её активной версии, а не в версии выпуска.

Почему не иначе. Вторая копия маршрутов в панели повторила бы каждое действие ведущего.

#### KD-9: Копия в плагин — то же копирование, получатель копии — плагин

`POST /api/library/:id/copy` получает `pluginId`. Источник — своя личная запись копирующего (AC-10.4). Копию строит тот же `planCopy` ([copy-rules.ts](../../../apps/api/src/library/copy-rules.ts)): серверы и модель — по правам копирующего, а ссылки на агентов и скиллы остаются только на записи этого плагина и встроенные, остальные выпадают и возвращаются списками `removedAgents` и `removedSkills` (AC-10.2). Имя копии — имя источника без отметки «копия»; занятое в плагине имя — отказ (AC-10.3).

Правило сохранения агента плагина — тот же `decideSave`: «видимые» агенты и скиллы для него — записи этого плагина и встроенные, а не список автора (AC-10.5). Сохранение записи плагина идёт областью `plugin` в `LibrarySave`: запись читает условие панели, право решает `leadsPlugin`, серверы и модели — права ведущего как сотрудника.

## Terms

- **Плагин** — запись библиотеки вида `plugin`, которая держит записи плагина и ссылки на серверы реестра.
- **Запись плагина** — скилл, агент или глубокий агент с `plugin_id` этого плагина.
- **Выпуск** — версия записи-плагина; активная версия — текущий выпуск.
- **Черновик** — активные версии записей плагина, которых нет в активном выпуске; хранится не отдельно, а выводится сравнением.
- **Ведущий** — владелец плагина с правом «вести плагины» или администратор (KD-7).
- **Держатель** — роль, сотрудник или «все» в `agent_shares` плагина.
- **Включённый плагин** — плагин со строкой `plugin_enablements` смотрящего.
- **Встроенная запись** — строка `agents` без владельца: агенты по умолчанию и «Глубокий ресерч».
- **Список доступного** — строки `listVisible` владельца задачи ([design-skills.md](./design-skills.md#terms)).

## Part

- **Covers**: PRD FR-08 – FR-21.
- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (записи и видимость; обновлён этой частью), [ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md) (запуск на неизменной версии), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md) (вид записи), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (права читаются на каждом шаге), [ADR-0024](../../adr/ADR-0024-every-reference-is-a-foreign-key.md) (ссылки и ключи).

**Out of scope**

- Экраны: библиотека с группами, страница плагина, окна «Новый плагин», «Добавить в плагин», «Поделиться», панель и право в редакторе роли — часть `web`. В этом изменении из веба удаляется только код удалённых маршрутов и полей.
- Перед выключением плагина список расписаний на его агентов (FR-27) — часть `web` по существующему списку расписаний и составу плагина.
- Встроенную запись в плагин не кладут, плагины друг от друга не зависят, у плагина один ведущий (PRD, Won't Have).
- Серверы, имя и описание плагина меняются только выпуском; переименовать плагин, не выпустив невыпущенные правки, нельзя.
- Ведущий не видит, у кого из получателей нет доступа к серверу плагина: недоступное видит только сам сотрудник (`missingRights`).
- Удалённая запись плагина видна получателям, пока её называет активный выпуск (KD-4).
- Переименование плагина меняет составные имена его записей со следующего шага; вызов по прежнему имени отвечает как неизвестное имя.

**Constraints**

- Схема базы меняется: миграция схемы перегенерируется, встроенные строки — в своей миграции, dev-база пересоздаётся; миграций записей нет.
- Новое по PRD — четыре вещи: вид `plugin`, `plugin_id`, `manage_plugins`, `plugin_enablements`. Остальное — расширение существующих маршрутов, правил и контрактов с одной строкой причины ([Building-block Inventory](#building-block-inventory)).
- Один запрос списка на шаг ([design-skills.md](./design-skills.md), KD-2): третий источник — ветвь того же запроса, поэтому время до первого токена держит NFR-03.
- Лог по NFR-04 — [Логи](#логи).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| вид `plugin`, схема его содержимого | [library-record.md](../../code-system/patterns/library-record.md) | extended | новое значение `RecordKindSchema`; `plugin` не стартует и не входит в `StartableKindSchema` (KD-1) |
| `agents.plugin_id`, три индекса имени | [library-record.md](../../code-system/patterns/library-record.md) | extended | принадлежность записи плагину (KD-2) |
| `identity_roles.manage_plugins` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | право рядом с правами обучать, тем же путём до сессии (KD-7) |
| `plugin_enablements` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | искали место в `agent_shares`, `offer_in_chat`, `settings`, `identity_users` — не подходит ни одно (KD-5); строки пишет `AgentsRepository` |
| `AgentsRepository.findVisible`, `inPanel` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | три источника в одном чтении; панель — встроенные, плагины и их записи (KD-3, KD-8) |
| `LibraryRecords`, `LibraryService`, `LibrarySave` | [port-module-split.md](../../code-system/patterns/port-module-split.md) | extended | `leadsPlugin`, область сохранения `plugin`, выпуск, откат, включение, возврат, копия в плагин |
| `createVersion`, `activateVersion` | [immutable-versions.md](../../code-system/patterns/immutable-versions.md) | reused | выпуск — сохранение плагина, откат — активация прежней версии (KD-4) |
| `decidePluginAudience` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | одна функция вместо двух правил аудитории (KD-6) |
| `planCopy`, `decideSave` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | reused | списки допустимых ссылок — записи плагина и встроенные (KD-9) |
| миграция встроенных строк | [builtin-record.md](../../code-system/patterns/builtin-record.md) | extended | «Глубокий ресерч» — встроенная запись без доли, право у «Супер-администратора», строка промпта чата (AC-15.7) |

## Acceptance Criteria

### FR-08: Плагин — запись библиотеки

- Из PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4.
- Занятое имя плагина — 409 `RECORD_NAME_TAKEN`, причина `own`.
- Удалённый плагин отвечает 404 `RECORD_NOT_FOUND` на каждом маршруте, а его записи пропадают из списка доступного каждого сотрудника со следующего чтения.

### FR-09: Право «вести плагины»

- Из PRD: AC-09.1, AC-09.2, AC-09.3, AC-09.4, AC-09.5.
- Создание плагина без права «вести плагины» и без права администратора — 403 `RECORD_READ_ONLY`. Действие ведущего от держателя, который не ведёт плагин, — 403 `RECORD_READ_ONLY`; от того, кто плагина не видит, — 404 `RECORD_NOT_FOUND`. Ничего не меняется.

### FR-10: Записи плагина

- Из PRD: AC-10.1, AC-10.2, AC-10.3, AC-10.4, AC-10.5, AC-10.6.
- Источник копии в плагин — только своя личная запись; иная отвечает 404 `RECORD_NOT_FOUND`. Имя, занятое в плагине, — 409 `RECORD_NAME_TAKEN`, причина `own`.
- Агент плагина со скиллом или агентом не из плагина и не встроенным — 422 `RECORD_REJECTED`, причина `skill_not_visible` или `agent_not_visible`.

### FR-11: Серверы плагина

- Из PRD: AC-11.1, AC-11.2, AC-11.3.
- Сервер вне реестра в теле выпуска — 422 `RECORD_REJECTED`, причина `server_not_allowed`.

### FR-12: Черновик не доходит до получателей

- Из PRD: AC-12.1, AC-12.2, AC-12.3.

### FR-13: Выпуск — новая версия плагина

- Из PRD: AC-13.1, AC-13.2, AC-13.3.
- Выпуск от устаревшей версии — 409 `RECORD_VERSION_CONFLICT`, новой версии не остаётся.

### FR-14: Откат

- Из PRD: AC-14.1, AC-14.2.
- Откат, когда активна первая версия, — 404 `RECORD_NOT_FOUND`.

### FR-15: «Поделиться» есть только у плагина

- Из PRD: AC-15.1 – AC-15.7.
- Ведущий без права администратора, который меняет «все» или роли, — 403 `ADMIN_REQUIRED`. Держатели у записи не вида `plugin` — 404 `RECORD_NOT_FOUND`.

### FR-16: Включение сотрудником

- Из PRD: AC-16.1 – AC-16.5.
- Включение плагина, которого сотрудник не видит, — 404 `RECORD_NOT_FOUND`.

### FR-17: Что доступно сотруднику с плагинами

- Из PRD: AC-17.1, AC-17.2, AC-17.3.

### FR-18: Одноимённые записи различимы

- Из PRD: AC-18.1, AC-18.2.
- Имя записи с двоеточием — 400 `VALIDATION_FAILED`.

### FR-19: Права в запуске — права сотрудника

- Из PRD: AC-19.1, AC-19.3. AC-19.2 покрыт для самого держателя: недоступные серверы плагина ему показывает `missingRights`; ведущий и администратор чужих прав не видят.

### FR-20: Когда плагин пропал у сотрудника

- Из PRD: AC-20.1 – AC-20.5.

### FR-21: Обучение агента плагина

- Из PRD: AC-21.1, AC-21.2.

## Design

### Как работает сейчас

```mermaid
---
title: "Сейчас: запись доходит до коллеги через её держателей"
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
    own["личная запись Ани<br/>активная версия"]
    aud["PUT audience<br/>роли Ани"]
    sh[("agent_shares<br/>держатели")]
    vis["findVisible<br/>одно условие"]
    list["список Бориса<br/>listVisible"]
    own --> aud
    aud --> sh
    sh --> vis
    vis --> list
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class own,aud,sh,vis,list unchanged
```

Аня открывает свою запись роли, и Борис из этой роли получает её в активной версии со следующего чтения. Администратор держит системные записи без владельца с любыми держателями и закрывает чужие записи запретом. Список доступного, который часть `skills` сделала единственным, строит одно чтение `findVisible`; читатели берут из него имя и id версии.

### Куда встаёт изменение

```mermaid
---
title: "После: третий источник того же списка"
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
    own["свои записи<br/>активная версия"]
    built["встроенные<br/>без владельца"]
    plug["записи плагина<br/>версия из выпуска"]
    rel[("версия плагина<br/>выпуск")]
    en[("plugin_enablements<br/>включил сам")]
    vis["findVisible<br/>одно чтение"]
    list["список доступного<br/>имя плагин:имя"]
    readers["каталог, read_skill,<br/>запуск, меню «+»"]
    rel --> plug
    en --> plug
    own --> vis
    built --> vis
    plug --> vis
    vis --> list
    list --> readers
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class plug,rel,en new
    class own,built,vis,list changed
    class readers unchanged
```

Своих записей у сотрудника столько же, но без держателей. Встроенные — все строки без владельца, вместе с «Глубоким ресерчем». Записи плагина приходят в список, только когда плагин виден сотруднику и включён им, и в той версии, которую называет активный выпуск. Читатели получают те же строки, что раньше, — с составным именем у записей плагина.

### Architecture (C1–C4)

C1 и C2 не меняются: те же `web`, `api` и Postgres. Меняются компоненты `api`.

#### C3 · Components: api

**api — выпуск плагина**

```mermaid
---
title: "C3 · Components — api, выпуск плагина"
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
    @keyframes lit_pg3{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_pg3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ведущий жмёт «Выпустить»"])
    subgraph apibox["api"]
        ctl["1 · LibraryController"]
        svc["2 · LibraryService<br/>leadsPlugin, состав"]
        repo["3 · AgentsRepository<br/>версия и указатель"]
    end
    db[("Postgres")]
    entry --> ctl
    ctl e1@-->|"PUT плагина, version"| svc
    svc e2@-->|"версия плагина"| repo
    repo e3@-->|"insert, указатель"| db
    db e4@-->|"строка плагина"| repo
    repo e5@-->|"плагин"| svc
    svc e6@-->|"активна новая версия"| ctl
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_pg3 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_pg3 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_pg3 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_pg3 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_pg3 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_pg3 7.2s linear 6s infinite
    class entry entry
    class ctl,svc,repo changed
    class db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
    style apibox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`LibraryService` находит плагин условием панели, проверяет `leadsPlugin`, читает записи плагина в их активных версиях и зовёт `createVersion` и `activateVersion` в одной транзакции с событием аудита. Откат идёт тем же путём без `createVersion`, а включение — вставкой или удалением строки `plugin_enablements`.

**api — список доступного**

```mermaid
---
title: "C3 · Components — api, список доступного"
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
    @keyframes litr_pv3{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента читает список"])
    port["agents<br/>RecordLibrary.listVisible"]
    subgraph apibox["api"]
        svc["1 · LibraryService<br/>имена плагин:имя"]
        rec["2 · LibraryRecords.visible"]
        repo["3 · AgentsRepository<br/>findVisible, три источника"]
    end
    db[("Postgres")]
    entry --> port
    port e1@-->|"владелец задачи"| svc
    svc e2@-->|"смотрящий"| rec
    rec e3@-->|"роли смотрящего"| repo
    repo e4@-->|"одно чтение"| db
    db e5@-->|"строки, версии выпуска"| repo
    repo e6@-->|"строки"| rec
    rec e7@-->|"записи с плагином"| svc
    svc e8@-->|"строки списка"| port
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_pv3 9.6s linear 8.4s infinite
    class entry entry
    class svc,rec,repo changed
    class port,db unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    style apibox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`findVisible` объединяет две выборки одного запроса: строки записей с их активной версией по условию видимости и строки записей плагина с версией, которую называет активная версия плагина, — по видимости плагина и строке включения. Строка записи плагина несёт имя плагина. `LibraryRecords` превращает строки в записи с полем `plugin`, а `LibraryService.listVisible` для порта составляет имя `плагин:имя` и не отдаёт строк вида `plugin`. Те же записи читают `GET /api/library`, чтение по id, запуск по id и правило сохранения: у всех один `LibraryRecords.visible`.

### Runtime Flows

#### Flow 1: Выпуск и откат

**Starts when:** ведущий выпускает плагин, а потом откатывает его, for AC-09.2, AC-12.1, AC-13.1, AC-14.1, AC-14.2

```mermaid
---
title: "Flow 1 · выпуск и откат"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf1{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_pf1 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_pf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_pf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_pf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_pf1 12s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_pf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_pf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_pf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_pf1 12s linear 10.8s infinite}
---
sequenceDiagram
    participant Web as web
    box api
        participant Svc as LibraryService
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Svc: PUT плагина, version 3, servers
    Svc->>DB: плагин по условию панели и по списку ведущего
    alt не видит и не ведёт
        Svc-->>Web: 404 RECORD_NOT_FOUND
    else видит, но не ведёт
        Svc-->>Web: 403 RECORD_READ_ONLY
    else ведёт
        Svc->>DB: версия 4 с активными версиями записей и серверами
        Svc->>DB: указатель с версии 3 на 4, событие аудита
        Note over Svc,DB: указатель уже ушёл — 409, версия 4 не остаётся
        Svc-->>Web: плагин, активна версия 4
    end
    Web->>Svc: POST rollback, version 4
    Svc->>DB: указатель с версии 4 на 3, событие аудита
    Svc-->>Web: плагин, активна версия 3
```

Выпуск и откат меняют один указатель строки плагина, поэтому получатель видит ровно один выпуск: со следующего чтения списка — новый. Идущий агент получателя доходит до конца на версии, с которой стартовал ([immutable-versions.md](../../code-system/patterns/immutable-versions.md)), а каталог и предзагрузка его сессий берут версии нового выпуска со следующего шага (AC-13.2). После отката записи плагина остаются в своих активных версиях и снова становятся черновиком; следующий выпуск получает номер 5.

#### Flow 2: Включение и шаг получателя

**Starts when:** сотрудник включает плагин, который ему выдали, и пишет следующее сообщение, for AC-01.1, AC-16.1, AC-16.2, AC-17.2, AC-18.1, AC-19.1

```mermaid
---
title: "Flow 2 · включение и шаг получателя"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_pf2{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_pf2{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_pf2 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_pf2 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_pf2 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_pf2 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_pf2 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_pf2 9.6s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_pf2 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_pf2 9.6s linear 8.4s infinite}
---
sequenceDiagram
    participant Web as web
    box api
        participant Svc as LibraryService
        participant Step as шаг агента
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Svc: PUT enabled true
    Svc->>DB: плагин из списка сотрудника
    alt плагина нет в списке
        Svc-->>Web: 404 RECORD_NOT_FOUND
    else плагин виден
        Svc->>DB: строка включения, событие аудита
        Svc-->>Web: enabled true
    end
    Note over Step,DB: следующее сообщение будит шаг
    Step->>Svc: listVisible владельца задачи
    Svc->>DB: одно чтение трёх источников
    Svc-->>Step: строки, записи плагина как плагин:имя
```

Шаг дальше работает по [design-skills.md](./design-skills.md#runtime-flows): каталог, `read_skill`, предзагрузка и запуск по имени берут строки этого списка и тексты версий по их id. Права на модели и MCP-инструменты в шаге — права владельца задачи через `AccessGate`, поэтому агент плагина не получает инструментов сервера, на который у сотрудника нет права (AC-19.1). Выключение удаляет строку включения, и записи плагина уходят из списка со следующего чтения.

#### Что происходит, когда плагин пропал

Выключение, конец «Поделиться», откат и удаление плагина действуют одинаково: записи плагина или их прежние версии пропадают из списка доступного со следующего чтения. Нового состояния нет — работает существующий путь «записи нет в списке»:

- идущий агент доходит до конца на своей версии; скиллы плагина уходят из каталога и предзагрузки со следующего шага (AC-20.2, [design-skills.md](./design-skills.md), KD-4);
- расписание и задача трекера на агента плагина остаются; отправка получает отказ, как при потере доступа к агенту, а когда агент вернулся в список, отправка идёт на версии нового выпуска (AC-20.1, AC-20.3);
- память агента плагина привязана к id записи, поэтому общая для всех получателей и переживает выпуски, откаты и выключения (AC-20.4); новая копия — новая запись со своей памятью (AC-20.5);
- экран памяти агента плагина открывает тот, кого `leadsPlugin` признаёт ведущим; обучение — ведущий с правом обучать своих агентов и обладатель права обучать любых агентов через условие панели (KD-7); получатель с правом обучать своих агентов автором записи не считается и получает отказ (AC-20.4, AC-21.1, AC-21.2). Принятая версия обучения становится активной версией записи плагина, то есть черновиком.

### Contract Definitions

Маршруты требуют сессию; запись, которую смотрящий не видит и не ведёт, отвечает 404 `RECORD_NOT_FOUND`. Порт `RecordLibrary` и его форма строки — [design-skills.md](./design-skills.md#contract-definitions); эта часть меняет только то, что в строку попадает.

**Записи плагина и плагин в существующих маршрутах**

- **`POST /api/library`** — тело вида `plugin` несёт `name` и `description` без содержимого; создаёт плагин с первой пустой версией (`records` и `servers` пусты), владелец — автор. Без права «вести плагины» и без права администратора — 403 `RECORD_READ_ONLY`; занятое имя плагина — 409 `RECORD_NAME_TAKEN`, причина `own`.
- **`PUT /api/library/:id`** — для плагина это выпуск (KD-4): тело несёт `version` — номер активной версии, которую видел ведущий, `name`, `description` и `content.servers` — серверы, добавленные вручную, имена реестра; `content.records` строит сервер. Ответ — `RecordDetail` плагина. Ошибки: 403 `RECORD_READ_ONLY`, 409 `RECORD_VERSION_CONFLICT`, 409 `RECORD_NAME_TAKEN` с причиной `own`, 422 `RECORD_REJECTED` с причиной `server_not_allowed`. Для записи плагина — обычное сохранение области `plugin` (KD-9): новая активная версия записи, до получателей — со следующим выпуском.
- **`DELETE /api/library/:id`** — плагин: отметка удаления, получатели теряют его записи сразу. Запись плагина: отметка удаления, получатели теряют её со следующим выпуском (KD-4). Не ведущий — 403 `RECORD_READ_ONLY`.
- **`POST /api/library/:id/copy`** — тело `{ language, pluginId? }`. С `pluginId` — копия своей личной записи в плагин, который копирующий ведёт: имя источника, ссылки только на записи плагина и встроенные; ответ — тот же `CopyResult`. Источник не своя личная запись — 404; плагин не ведёт — 403 `RECORD_READ_ONLY`; имя занято в плагине — 409 `RECORD_NAME_TAKEN`, причина `own`.
- **`PUT /api/library/:id/audience`** — тело `{ everyone, roleIds, userIds }`, только для плагина (KD-6); ответ — `RecordDetail` плагина. Ошибки: 404 — запись не плагин или не видна, 403 `RECORD_READ_ONLY` — не ведёт, 403 `ADMIN_REQUIRED` — ведущий без права администратора поменял «все» или роли, 422 `RECORD_REJECTED` с причиной `holder_not_found`.
- **`GET /api/library`** — записи из списка доступного и плагины, которые смотрящий видит, включённые или нет, в порядке имени. Записи плагина приходят в версии выпуска.
- **`GET /api/library/:id`** — тому, кто ведёт плагин записи, — запись в её активной версии; остальным — запись из списка доступного. Плагин — с составом (ниже).
- **`GET /api/admin/users`** — тот же список сотрудников с поиском по имени, почте и логину, которым окно «Поделиться» администратора выбирает сотрудников; открыт ещё и обладателю права «вести плагины». Остальные маршруты `/api/admin/users` — только администратору.
- **`GET /api/admin/library/system`** — встроенные записи и все неудалённые плагины компании; вкладки панели делят их по `kind`. `GET /api/admin/library/:id` и `PUT /api/admin/library/:id` — только встроенные записи; `GET/PUT /api/admin/library/settings` — как есть.

**Поля строки и записи** (`RecordSummary`, `RecordDetail`, строка `listVisible`)

- `kind` — ещё и `plugin`.
- `name` — у записи плагина в строке `listVisible` и в `GET /api/library` для получателя — `плагин:имя`, которое строит `LibraryService`; у ведущего в его чтении записи — собственное имя записи, которое он правит.
- `plugin` — `{ id, name }` плагина, которому принадлежит запись; `null` у остальных.
- `enabled` — у плагина: включил ли его смотрящий; `null` у остальных.
- `audience` — держатели плагина: ведущему и администратору — целиком, держателю — только его роли; у других видов держателей нет.
- `missingRights` — у записи плагина, как у любой записи, по её содержимому; у плагина — серверы плагина (серверы записей выпуска и добавленные вручную), которых смотрящему не хватает, одной строкой без сабагента и модели (AC-19.3).
- `canEdit`, `canDelete` — своя личная запись, или плагин и его записи для того, кто ведёт плагин, или встроенная запись для администратора (`canDelete` — нет). `canShare` — только у плагина для того, кто его ведёт.
- `ban` удаляется.

**Состав плагина** (`composition` у плагина в `RecordSummary` и `RecordDetail`, `null` у остальных)

- `records` — записи плагина по одной строке: id, вид, имя, описание, номер версии. Получателю и в `GET /api/library` — записи активного выпуска в версиях выпуска. Тому, кто ведёт, в `GET /api/library/:id` — ещё и записи, которых в выпуске нет, с отметкой `draft`: `changed` (активная версия не та, что в выпуске), `new` (нет в выпуске), `removed` (удалена, но есть в выпуске), иначе `null`.
- `servers` — серверы плагина: серверы агентов и глубоких агентов из `records` с именами записей, которым они нужны, и серверы, добавленные вручную, с отметкой `manual`.
- `versions` — только тому, кто ведёт: номер, дата, автор и отметка активной у каждой версии плагина, новые сверху.

**Новые маршруты**

- **`POST /api/library/:id/rollback`** — тело `{ version }`, номер активной версии; делает активной версию с наибольшим номером ниже неё. Ответ — `RecordDetail` плагина. Ошибки: 403 `RECORD_READ_ONLY`, 404 — активна первая версия, 409 `RECORD_VERSION_CONFLICT`. Почему новый: у записи нет маршрута, который переводит указатель на прежнюю версию.
- **`POST /api/library/:id/restore`** — снимает отметку удаления с записи плагина, которую ведущий убрал; ответ — `RecordDetail` записи. Ошибки: 403 `RECORD_READ_ONLY`, 404 — запись не плагина, не удалена или её плагин удалён, 409 `RECORD_NAME_TAKEN` с причиной `own`. Почему новый: снять отметку удаления у записи нечем, а откат и новая копия убранного не возвращают (KD-4).
- **`PUT /api/library/:id/enabled`** — тело `{ enabled }`; включает или выключает видимый смотрящему плагин у самого смотрящего. Ответ — `{ enabled }`; повтор того же значения ничего не меняет. Ошибка: 404 — плагина нет в списке смотрящего. Почему новый: маршруты записи меняют саму запись, а это отметка одного сотрудника (KD-5).

**Права в сессии и роли**

- `AuthUser` и `GET /api/auth/me` — поле `managePlugins`. Тело правки роли и её ответ — поле `managePlugins` рядом с `trainOwn` и `trainAny` с теми же отказами для встроенных ролей.

**Значения контракта**

- Содержимое версии плагина: `records` — 0–50 пар `{ recordId, versionId }` без повторов `recordId`; `servers` — 0–20 имён серверов без повторов.
- Имя любой записи — без двоеточия.
- Причины и коды отказа — существующие. `RECORD_NAME_TAKEN` с причиной `own` значит «имя занято в группе, где запись называется»: свои записи, записи плагина или плагины; какой текст показать, экран знает по своему окну. Отказ создать плагин без права — `RECORD_READ_ONLY`, круг ролей от ведущего — `ADMIN_REQUIRED`, держатели у записи не плагина — 404. Уходят причины `role_not_member`, `sharing_banned`, `audience_fixed`.
- Событие аудита `library_update` пишет и выпуск, `library_audience` остаётся; новые — `library_rollback`, `library_restore`, `library_enable` (образец — плагин, номер версии или `enabled`); уходят `library_close` и `library_unban`.

**Инструменты главного чата**

- Инструменты записей меняют только личные записи сотрудника. Аргумент `system` и отказы `shared` и `admin_only` уходят; запись плагина и плагин отвечают отказом `read_only`, как запись коллеги (AC-10.6). `list_records` называет запись плагина её составным именем и чьей — «плагин», а плагинов не называет.
- Промпт встроенного чата получает строку: до коллег записи доходят только в плагине, а поделиться им можно на странице плагина (AC-15.7).

### Data Model

```mermaid
---
title: "Таблицы библиотеки после изменения"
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
    identity_users ||--o{ agents : "owner_id"
    agents ||--o{ agents : "plugin_id"
    agents ||--|{ agent_versions : "версии, active_version_id"
    agents ||--o{ agent_shares : "держатели плагина"
    identity_roles ||--o{ agent_shares : "role_id"
    agents ||--o{ plugin_enablements : "plugin_id"
    identity_users ||--o{ plugin_enablements : "user_id"
```

- `agents.plugin_id` — ключ на `agents.id` с каскадом; не пуст только у записи с владельцем, без `builtin_key` и не вида `plugin`. Индекс по `plugin_id` для чтения записей плагина. Колонка `closed_at` и её проверка удаляются.
- Индексы имени — KD-2; `agents_system_name_idx` остаётся для встроенных.
- `agent_shares` — без изменений; строки бывают только у записей вида `plugin`, это держит сервис.
- `plugin_enablements` — ключ `(user_id, plugin_id)`, `created_at`; оба ключа с каскадом. Вид записи `plugin_id` держит сервис.
- `identity_roles.manage_plugins` — boolean, по умолчанию `false`.
- Миграция встроенных строк: «Глубокий ресерч» — встроенная запись без доли «все»; у «Супер-администратора» `manage_plugins`; строка промпта чата AC-15.7. Других строк данных нет.

### Логи

Каждая запись — через `LibraryRecords.logged`: операция, id сотрудника, плагина и записи, номера версий, исход или код и причина отказа, длительность. Тексты записей, описания и имена держателей в лог не попадают.

| Событие | Что называет |
|---|---|
| список прочитан | число строк по источникам (встроенные, свои, плагины), id включённых плагинов и номер выпуска каждого |
| плагин создан, переименован, удалён | id плагина, номер активной версии |
| выпуск | id плагина, номер прежней и новой версии, число записей и серверов, число записей черновика, которые вошли |
| откат | id плагина, номер прежней и новой активной версии |
| копия в плагин | id источника, плагина и копии, число выпавших ссылок |
| запись плагина убрана, возвращена | id записи и плагина |
| «Поделиться» | id плагина, `everyone`, число ролей и сотрудников до и после, кто: ведущий или администратор |
| включение, выключение | id сотрудника и плагина, новое значение |
| отказ действия ведущего | операция, id плагина, код и причина |

### Что убирается вместе с изменением

- **Маршруты**: `PUT /api/library/:id/audience` для личных записей (маршрут остаётся только для плагина), `GET /api/admin/library/shared`, `GET /api/admin/library/bans`, `POST /api/admin/library`, `PUT /api/admin/library/:id/audience`, `DELETE /api/admin/library/:id`, `POST /api/admin/library/:id/close`, `DELETE /api/admin/library/:id/ban`.
- **Колонки и условия**: `agents.closed_at`, проверка `agents_closed_at_check`; ветки `visibleTo` «запись сотрудника по роли» и «системная запись по держателю»; в `inPanel` — записи сотрудников, открытые ролям; список панели `shared` в `AgentPanelQuery`.
- **Репозиторий**: `AgentsRepository.closeSharing`, `liftBan`, `listBans`, `findBan`, `bansWhere`, тип `AgentBanRow`.
- **api**: `decideEmployeeAudience`, `decideSystemAudience` и `audience-rules.spec.ts` (заменяет `decidePluginAudience` со своим табличным тестом); `LibraryPanelService.bans`, `createSystem`, `setSystemAudience`, `deleteSystem`, `close`, `unban`; `LibraryRecords.bans`, `ban`, `namedBans`, `systemSkillIds`; `StoredBan`, `toStoredBan`, `BannedRecordRow`, `banAuditSample`; `closedAt` в `StoredRecord`; ветка `system` в правилах чата и вид собственности `role` в `record-listing.ts`.
- **contracts**: `SystemRecordAudienceBodySchema`, `BannedRecordSchema`, `offerInChat` и `roleIds` прежнего `RecordAudienceBodySchema`, поле `ban`, причины `role_not_member`, `sharing_banned`, `audience_fixed`, отказы чата `shared` и `admin_only`, аргумент `system` инструмента создания записи.
- **Миграция встроенных строк**: строка `agent_shares` «все» у «Глубокого ресерча».
- **Тесты**: случаи «Поделиться» личной записью, запретов и системных записей в `custom-agents-library.int.e2e-spec.ts` и `custom-agents-runtime.int.e2e-spec.ts`, отказы `shared` и `admin_only` в `deep-agents-agent-types.int.e2e-spec.ts`, строки причин в `library-errors.test.ts` веба.
- **web**: вызовы удалённых маршрутов и полей — `liftBan`, вкладки «Открытые ролям» и «Запреты», страница записи сотрудника в панели, «Поделиться» у личных записей; новые экраны делает часть `web`.

### Тесты

Перечень критичных тестов — вход для одного захода, который пишет все тесты фичи после реализации всех трёх частей; в шагах сборки тестов нет.

- **Изоляция и права, e2e после проверки владельцем.** Аня ведёт «sre-tools», Борис — в роли-держателе и включил плагин, Дина — держатель и не включала, Галя — не держатель с правом «вести плагины», Вера — администратор. Запись плагина есть у Бориса в каждом месте AC-01.1 в версии выпуска и под именем `sre-tools:имя`; у Дины и Гали её нет ни в одном месте, и `GET /api/library/:id` отвечает 404; у Ани, пока она не включила плагин, её нет в списке доступного, а `GET /api/library/:id` отдаёт ей запись в активной версии; невыпущенной версии нет ни у кого в списке. От Бориса без права и от Гали создание, правка, выпуск, откат, «Поделиться», удаление и копия в плагин отклоняются без изменений; Аня с ролью в теле «Поделиться» получает 403 `ADMIN_REQUIRED`. Ловит открытую запись мимо выпуска или включения и действие ведущего без права (NFR-01, NFR-02, AC-15.2, AC-16.1).
- **Выпуск и откат, тот же e2e.** Аня правит промпт агента плагина после выпуска 2: Борис запускает агента на версии выпуска 2. Выпуск 3 — следующий запуск на новой версии; откат на 2 — снова на прежней; следующий выпуск получает номер 4. Ловит список, который берёт активную версию записи вместо версии выпуска (AC-12.1, AC-13.1, AC-14.1, AC-14.2).
- **Основной путь, тот же e2e.** Создание плагина, копия агента и скилла Ани, выбор скилла плагина в агенте плагина, выпуск, «Поделиться» Веры с ролью, включение Борисом, `read_skill("sre-tools:…")` и запуск агента по составному имени (UC-4, UC-5).
- **`decidePluginAudience`, табличный тест.** Ведущий меняет роли или «все» — отказ; ведущий добавляет и убирает сотрудников — да; администратор — любой круг; роль «Все сотрудники» в ролях от администратора записывается как `everyone`; несуществующий держатель — `holder_not_found` (AC-15.2 – AC-15.4).

### Порядок сборки

1. **contracts** — вид `plugin` и содержимое его версии, запрет двоеточия в имени, поля `plugin`, `enabled`, `composition`, тела выпуска, отката, включения и «Поделиться», `pluginId` копии, право роли, новые причины и код; удаление полей и схем «Поделиться» личной записью и запретов.
2. **db** — `plugin_id` и индексы имени, удаление `closed_at`, `plugin_enablements`, `manage_plugins`; перегенерация миграции схемы; миграция встроенных строк; пересоздание dev-базы.
3. **Репозиторий** — три источника `findVisible`, условие панели, чтение записей плагина с удалёнными, версии плагина с датой и автором, версии по id, строки включения; удаление запретов.
4. **identity** — `managePlugins` в роли, сессии, `AuthUser` и `/api/auth/me`.
5. **library** — `leadsPlugin`, область сохранения `plugin`, создание плагина, выпуск в его сохранении, откат, возврат, включение, `decidePluginAudience`, копия в плагин, состав в чтениях, составное имя в `listVisible`; удаление веток системных записей, запретов и личной аудитории; инструменты чата.
6. **Маршруты** — `rollback`, `restore`, `enabled`, выпуск в сохранении плагина, плагины в списке панели, доступ к списку сотрудников для права «вести плагины»; удаление маршрутов панели; удаление их веб-вызовов.
7. **Обучение и память** — цели обучения и памяти зовут `leadsPlugin` для записи плагина.

## Security Considerations

- **Authentication & Authorization**: каждое чтение записи для сотрудника и запуска идёт через одно условие видимости, а каждое действие ведущего — через условие панели и `leadsPlugin`; оба проверяет сервер на каждом маршруте (NFR-02). Плагин не даёт прав: модели и MCP-инструменты в запуске проверяет `AccessGate` по владельцу задачи ([ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md)). Невыпущенную версию получает только тот, кто ведёт плагин, и только своим чтением записи.
- **Права коллег**: ведущий не видит, к каким серверам у держателя нет доступа; недоступное видит только сам сотрудник.
- **Список сотрудников**: `GET /api/admin/users` открыт обладателю права «вести плагины» с теми же полями, что видит администратор; остальные маршруты `/api/admin/users` — только администратору.
- **Input Validation**: тела маршрутов проверяют схемы контракта; держатели проверяются на существование функцией решения; серверы выпуска — по реестру.
- **Sensitive Data Handling**: тексты записей и имена держателей в лог не попадают ([Логи](#логи)).

## Risks and Mitigation

- **Ошибка в одном условии видимости открыла бы черновик или чужую запись во всех местах** — вероятность низкая, ущерб высокий. Третий источник — ветвь того же запроса, и его проверяет e2e с пятью сотрудниками ([Тесты](#тесты)).
- **Ведущий выпускает сломанного агента** — он доходит до всех, кто включил плагин, со следующего запуска. Откат возвращает прежний выпуск одним действием (FR-14).
- **Двадцать включённых плагинов по двадцать записей** — в одном чтении списка до 400 строк записей плагина и строка каталога на каждый скилл. Индексы по `plugin_id` и ключ `plugin_enablements` по сотруднику держат чтение в пределе NFR-03, а бюджет каталога отбрасывает описания ([design-skills.md](./design-skills.md), FR-02).
- **Удалённая учётная запись ведущего уносит плагин** — получатели его теряют (PRD, Risks); администратор собирает плагин заново.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-29 | Initial version |
