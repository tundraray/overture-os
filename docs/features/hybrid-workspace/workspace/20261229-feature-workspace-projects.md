---
feature: hybrid-workspace
part: workspace
design: design-workspace.md
temporary: true
---

# Work Plan: Гибридное рабочее пространство — workspace, проекты и контекст обращения

## Snapshot

**Overview.** План даёт сотруднику проекты в Web и Desktop и отправляет агенту выбранный документ или файл (FR-01 – FR-03, FR-41). Сначала одним шагом меняются схема базы и общие контракты (фаза 1), чтобы дальше сервер и клиенты шли рядом. Затем строятся операции проекта и закрытие тредов (2–4), потом срезами от списка проектов до пилюли в поле (5–10), папка и настройки панели (11) и общая проверка (12). Подход смешанный: общие данные идут слоем, остальное — вертикальными срезами. Интерфейс проекта пишется один раз в общих пакетах `ui` и `client` и появляется сразу в обоих клиентах.

«DD» — [design-workspace.md](../design-workspace.md), «UXRD» — [uxrd-project.md](../uxrd-project.md), критерии AC — в [PRD](../prd.md#functional-requirements).

- **Начало**: после коммита части `desktop`; она построена, осталась только проверка установщика Windows. Эта часть строится одновременно с `sections` в отдельном дереве git; серверные фазы 1–5 и 7 её не ждут, клиентские начинаются с её коммита. Порядок и общие файлы — в [Notes](#рядом-с-частью-sections).
- **Группы фаз**: 1 → 2 ‖ 3 ‖ 4 → 5 → 6 ‖ 7 → 8 → 9 ‖ 10 → 11 → 12. Если `sections` к концу фазы 5 ещё не закоммичена, фаза 7 идёт одна, а фаза 6 — после коммита.
- **Open questions**: none.
- **Design items no phase covers**:
  - Строка связи Web и экран переподключения Desktop (UXRD PJ-18, MC-12, первая часть S-18) — уже есть в клиентах и не меняются. Повторное чтение после возврата связи строит фаза 6, ошибки действий без связи — фазы 6, 8, 9 и 11.
  - Сверка сотрудника после возврата связи (DD §Risks and Mitigation) — её уже делают Web и Desktop.
  - `screen` для приложения (DD §Contract Definitions) — часть `extensions`.
  - Связь обращения с Desktop, упомянутая в DD §Part, — часть `local-runs`; чтение чужих тредов проекта и содержимое форка для других читателей — `sharing`; проект для действия экземпляра по расписанию — `instances`.
  - UXRD OQ-3, версия в уже отправленном сообщении, — часть `capture`.
  - Вход без сессии и возврат после истёкшей сессии (AC-01.2) уже построены штатным входом Web и частью `desktop`; фаза 12 проверяет их на проекте.

## Implementation Phases

### Phase 1: Данные проекта и общие контракты
**Purpose**: в базе есть проекты, а оба клиента и сервер знают одни и те же формы данных. Следующие фазы схему и контракты не меняют.
**Change Category**: boundary-change

#### Patterns
- docs/code-system/patterns/repository-over-transaction.md — репозиторий проектов

#### Work Items
- [x] 1. База хранит проект, его держателей, проект корневой беседы и отмеченные настройки сотрудника; подзадача собственного проекта иметь не может, держатель связан ровно с одним предметом — covers DD §Data Model, DD §Building-block Inventory («Проект», «Настройки»), KD-2
- [x] 2. Новая схема с данными базы разработки стоит на отдельной базе, сама база разработки не изменена: с неё только снят дамп — covers DD §Data Model:
  1. дамп лежит вне репозитория и читается: он полностью восстановлен в базу `overture_before` своего контейнера `overture-projects-db` (127.0.0.1:5490);
  2. к миграциям `0000`–`0002`, одинаковым с `main`, добавлены миграция схемы `0003_desktop_sign_in_and_projects` и миграция данных `0004_message_context`. Рабочая база `overture_os` — копия `overture_before`, обновлённая этими двумя миграциями; существующие сеансы входа получили источник `web`;
  3. число строк и содержимое всех таблиц до и после совпали, кроме новых полей и журнала миграций; внешние ключи целы
- [x] 3. Одно условие в репозиториях отвечает, виден ли проект сотруднику: владелец или держатель сам, через роль или через доступ для всех. Роли условие узнаёт в базе, потому что чтения бесед получают только идентификатор сотрудника. Этим условием сразу отбираются прошлые задачи агента и запуски для ночного разбора: в первом случае доступ проверяется у начавшего обучение, во втором — у владельца запуска. Отбор лежит рядом с чтениями бесед, поэтому входит сюда, а не в параллельную фазу 4 — covers DD KD-2, DD §Где стоит проверка («Прошлые задачи агента»), DD §Data Model
- [x] 4. Контракты описывают операции проекта, `projectId` в строках бесед, совпадениях поиска, истории и отправке, `screen` в отправке, отложенном сообщении и правке, новый код отказа; пределы ширины боковой панели лежат там же, одной копией для сервера и клиентов. Хранимая форма контекста обращения вводится здесь же; у нынешних сообщений и отложенных он пуст — covers DD §Contract Definitions, DD §Data Model, KD-3
- [x] 5. История, поиск и чтение беседы возвращают `projectId` корня, строки списка в клиенте его несут; у всех нынешних бесед это `null`. Тестовые данные и существующие проверки схемы приведены к новой форме — covers DD KD-2, DD §Contract Definitions

#### Proof Obligations
- Условие видимости проекта доказывают интеграционные тесты фазы 12; своего теста у фазы нет.

#### Operational Verification
- API запускается на базе `overture_os`, прежние беседы открываются в Web, отправка работает. Тренер агента, у которого есть прошлые задачи, видит тот же их список, что и до фазы.

#### Investigation Notes
- В базе разработки нет миграций `0003` и `0004`, поэтому API этой ветки на ней не запустится. Владелец обновляет её на месте, без пересоздания: `pnpm --filter api build`, затем `pnpm db:migrate`. Данные остаются.
- Запуск на отдельной базе: API 4010, Web 3010. Web без `API_INTERNAL_URL` пересылает `/api` на порт 4000, то есть чужому серверу; адрес задан в `apps/web/.env.local` и читается при сборке. Расписаний и отложенных сообщений в копии нет, ночной разбор выключен, подписки на уведомления удалены.
- `screen` и `projectId` в запросах уже принимаются, но пока не действуют: контекст пишется пустым до фазы 7, проект беседы — до фазы 5. Контекст в историю для клиента не отдаётся.
- Условие видимости — `seesRootProject` в `packages/db`, роли — `isHeldBy`. Класса репозитория проектов ещё нет: ему в этой фазе нечего читать, его создаёт фаза 2.
- LSP в этом дереве не находит использования между пакетами; они искались текстом и проверены typecheck.

**Files changed:**
- apps/api/src/chat/delayed/delayed-messages.service.ts
- apps/api/src/chat/mentions/mention-rules.spec.ts
- apps/api/src/chat/mentions/mentions.service.spec.ts
- apps/api/src/chat/search/conversation-search.service.ts
- apps/api/src/chat/threads/attention-page.spec.ts
- apps/api/src/chat/threads/conversation-view.ts
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/src/common/api-error.ts
- apps/api/test/verify/conversation-search.verify.ts
- apps/web/src/test/int/composer-context-web.int.test.tsx
- apps/web/src/test/int/history-organisation-web.int.test.tsx
- packages/agents/src/access-gate.spec.ts
- packages/agents/src/agent/agent-state.spec.ts
- packages/agents/src/agent/rules/refused-turn.spec.ts
- packages/agents/src/agent/rules/refused-turn.ts
- packages/agents/src/agent/rules/tail-boundary.spec.ts
- packages/agents/src/agent/rules/turn-rules.spec.ts
- packages/agents/src/agent/step/deliver.spec.ts
- packages/agents/src/agent/step/deliver.ts
- packages/agents/src/agent/step/offered-tools.spec.ts
- packages/agents/src/agent/step/step-common.spec.ts
- packages/agents/src/agent/step/step-request.spec.ts
- packages/agents/src/deep/deep-agent-run.spec.ts
- packages/agents/src/files/agent-files.spec.ts
- packages/agents/src/files/conversation-files.spec.ts
- packages/agents/src/model/provider-messages-preview.spec.ts
- packages/agents/src/model/provider-messages.spec.ts
- packages/agents/src/operations/control-operations.ts
- packages/agents/src/operations/conversation-operations.ts
- packages/agents/src/session/history-entries.ts
- packages/agents/src/session/import-file.spec.ts
- packages/agents/src/session/import-file.ts
- packages/agents/src/session/sessions.ts
- packages/agents/src/training/trainer-revival.spec.ts
- packages/agents/src/training/trainer-step.ts
- packages/agents/src/training/trainer.spec.ts
- packages/agents/src/training/training-reads.spec.ts
- packages/agents/src/training/training-reads.ts
- packages/client/src/history-groups.test.ts
- packages/client/src/history-selection.test.ts
- packages/client/src/history-selection.ts
- packages/client/src/list-entries.ts
- packages/client/src/thread-list-adapter.test.ts
- packages/client/src/thread-list-adapter.ts
- packages/contracts/src/conversations/chat.ts
- packages/contracts/src/conversations/projects.ts
- packages/contracts/src/conversations/screen.ts
- packages/contracts/src/conversations/space.ts
- packages/contracts/src/conversations/threads.ts
- packages/contracts/src/index.ts
- packages/contracts/src/testing.ts
- packages/db/src/migrations/0003_desktop_sign_in_and_projects.sql
- packages/db/src/migrations/0004_message_context.sql
- packages/db/src/migrations/meta/0003_snapshot.json
- packages/db/src/migrations/meta/0004_snapshot.json
- packages/db/src/migrations/meta/_journal.json
- packages/db/src/repositories/conversation-search.repository.ts
- packages/db/src/repositories/conversations.repository.ts
- packages/db/src/repositories/identity-roles.repository.ts
- packages/db/src/repositories/project-visibility.ts
- packages/db/src/repositories/shares.repository.ts
- packages/db/src/schema/agent-shares.ts
- packages/db/src/schema/conversations.ts
- packages/db/src/schema/index.ts
- packages/db/src/schema/project-preferences.ts
- packages/db/src/schema/projects.ts
- packages/ui/src/features/shell/history/send-to-selected-dialog.test.tsx
- packages/ui/src/features/shell/history/thread-history-item.test.tsx
- packages/ui/src/features/shell/history/thread-history-list.test.tsx
- packages/ui/src/shell.ts
- packages/ui/src/sidebar.tsx
- packages/ui/src/workspace-panel.tsx

### Phase 2: Операции проекта на сервере
**Purpose**: сервер создаёт, показывает, переименовывает проекты, меняет круг держателей и хранит отмеченные настройки.
**Parallel with**: Phase 3, Phase 4

#### Patterns
- docs/code-system/patterns/repository-over-transaction.md — запись проекта, держателей и настроек

#### Work Items
- [x] 1. Сотрудник создаёт проект и видит в списке свои и открытые ему проекты с владельцем — covers DD §Contract Definitions (`POST/GET /api/projects`), AC-01.1
- [x] 2. Чтение проекта отдаёт его строку, отмеченные настройки и только владельцу держателей с именами; треды и документы добавляет фаза 5 — covers DD §Contract Definitions (`GET /api/projects/:projectId`)
- [x] 3. Владелец заменяет круг держателей. Имена держателей и проверка «только `view`» — общие с Space, одна копия; текст отказа не говорит о файле. Смена круга и её запись в аудит — одна транзакция, запись той же формы, что `space_audience` у Space — covers DD §Contract Definitions (`PUT …/shares`), DD §Security Considerations, AC-02.1
- [x] 4. Владелец переименовывает проект; держатель получает отказ, для остальных проекта нет — covers DD §Runtime Flows «Переименование проекта», AC-41.1, AC-41.2
- [x] 5. Полный набор отмеченных настроек заменяет прежний, пустой удаляет строку, лишние поля отклоняются — covers DD §Contract Definitions (`PUT …/preferences`), DD §State Transitions and Invariants, AC-02.2

#### Proof Obligations
- Отказы держателю и постороннему и запись аудита доказывает интеграционный тест 1 фазы 12.

#### Operational Verification
- Два сотрудника вызывают API напрямую: создание, доступ роли и сотруднику, переименование, отзыв. Ответы и коды — как в таблице DD §Contract Definitions. Удачная смена держателей видна в аудите, отказ записи не даёт. Space показывает и меняет своих держателей, как раньше.

#### Investigation Notes
- `GET /api/projects/:projectId` пока отвечает без `threads` и `documents`: тип ответа сервиса — `ProjectView` без этих двух полей. Фаза 5 добавляет поля и убирает `Omit` в `ProjectsService.view`.
- `PUT …/preferences` отвечает 204 без тела: DD ответа не называет, а полный набор у клиента уже есть.
- Список приходит по алфавиту. Проект, закрытый администратору, для него тоже 404.
- Уровень выше `view` в круге проекта даёт 400 раньше проверки владельца, то есть и постороннему: по DD этот отказ идёт до обращения к базе.
- Имена держателей — `Audiences.named`, проверка «только `view`» — `assertViewOnly` рядом с `Audiences`, поля журнала — `audienceFields`.

**Files changed:**
- apps/api/src/app.module.ts
- apps/api/src/library/library.module.ts
- apps/api/src/library/records/audience-fields.ts
- apps/api/src/library/records/audience-rules.ts
- apps/api/src/library/records/audiences.ts
- apps/api/src/projects/projects.controller.ts
- apps/api/src/projects/projects.module.ts
- apps/api/src/projects/projects.service.ts
- apps/api/src/space/space.controller.ts
- apps/api/src/space/space.service.ts
- packages/db/src/repositories/index.ts
- packages/db/src/repositories/project-visibility.ts
- packages/db/src/repositories/projects.repository.ts

### Phase 3: Тред закрытого проекта
**Purpose**: пока сотруднику не виден проект, его треды для него не открываются, не находятся и не присылают событий, в том числе созданные им самим.
**Parallel with**: Phase 2, Phase 4
**Change Category**: state-change

#### Patterns
- docs/code-system/patterns/due-row-pass.md — отложенное сообщение и расписание, чей срок пришёлся на закрытый проект

#### Work Items
- [x] 1. Закрытого треда нет в истории, архиве, закреплённых, поиске, «Моих промптах», центре уведомлений и счётчиках; в списке после `@` нет ни его, ни его документов — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Списки, поиск…», «Чтение корня…»), KD-2
- [x] 2. Чтение, отправка, форк, настройки беседы и отложенные отвечают 404 `THREAD_NOT_FOUND`, маршруты сабтредов, включая сообщение, остановку и перезапуск, — 404 `AGENT_NOT_FOUND`, ответ на решение — 404 `DECISION_NOT_FOUND`. Проверяется корень дерева на входе запроса сотрудника; чтения задач в рантайме не меняются — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Маршруты сабтреда…»), KD-2
- [x] 3. Перед отправкой каждого события треда и каждой части ответа проверяется корень, push-уведомление читает его само; без проверки уходят только `deleted` и `notice` — covers DD KD-4, DD §Security Considerations
- [x] 4. Отложенное сообщение остаётся с причиной `conversation_closed`, расписание с отправкой в закрытый тред приостанавливается; после возврата доступа сотрудник запускает их сам — covers DD §Тред закрытого проекта, UXRD S-17
- [x] 5. Отзыв доступа не останавливает работающую задачу, её результат сохраняется — covers DD §Тред закрытого проекта

#### Proof Obligations
- Исчезновение и возврат треда, тишину событий и сохранение результата доказывает интеграционный тест 3 фазы 12.

#### Operational Verification
- Беседе в базе разработки задан проект другого владельца: она пропала из истории, поиска, «Моих промптов» и `@`-списка, прямая ссылка и страница её помощника дают «не найдено». Во время ответа агента доступ отозван: части перестали приходить, задача дошла до конца. После выдачи доступа всё на месте. Обычные беседы работают, как раньше.

#### Investigation Notes
- Чтение корня готово: `ConversationsRepository.root`, `rootOwner`, `forks`, списки и запись в живой корень не видят тред закрытого проекта. Пауза расписания и пробный запуск получают это через `ConversationOperations.root`.
- `seenByOwner` теперь берёт ещё и корень дерева: `{ conversation, task, root }`. В `documents.repository.ts` изменён только его вызов для списка после `@`.
- Отправка сначала смотрит, занят ли идентификатор. Без этого закрытый тред отвечал бы отказом модели или файла, а отложенное сообщение получало бы не ту причину.
- «Отправить сейчас» и удаление отложенного в чужом, удалённом или закрытом треде отвечают `THREAD_NOT_FOUND`; `DELAYED_NOT_FOUND` остался для ненайденной строки в видимом треде.
- Карточка подключения MCP из закрытого треда не даёт адрес возврата в него: этого места нет в перечне DD §Где стоит проверка.

**Files changed:**
- apps/api/src/chat/agent-control.service.ts
- apps/api/src/chat/delayed/delayed-messages.service.ts
- apps/api/src/chat/live/live-hub.ts
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/test/composer-context-delayed.int.e2e-spec.ts
- packages/agents/src/mcp/mcp-accounts.ts
- packages/db/src/repositories/conversation-search.repository.ts
- packages/db/src/repositories/conversations.repository.ts
- packages/db/src/repositories/documents.repository.ts
- packages/db/src/repositories/seen-by-owner.ts

### Phase 4: Следы закрытого треда в других разделах
**Purpose**: расписания, Space, трекер, обучение агента и пробные запуски не показывают закрытый тред и его содержимое.
**Parallel with**: Phase 2, Phase 3

#### Work Items
- [x] 1. У расписания и его прошлых запусков, элемента Space, документа и файла нет ссылки на закрытый тред; расписание отдаёт его как удалённый, с пустым названием. Сам документ и файл автор видит в Space — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Ссылка на тред…», «Соединение расписания…»)
- [x] 2. Страница задачи трекера не показывает закрытую беседу ни среди бесед, ни среди адресатов пересылки, ни записью о поручении. Комментарии и смены статуса от агента остаются без номера беседы. Если другой живой беседы нет, комментарий с пересылкой получает 409 `TRACKER_NO_CONVERSATION`. Удалённая беседа по-прежнему стоит с названием — covers DD §Тред закрытого проекта, DD §Где стоит проверка («…связь задачи трекера с беседами»)
- [x] 3. Тренер без доступа к проекту не видит его прошлых задач в списке, не читает ни их, ни их документы и не берёт в новый раунд; когда задач не хватает, старт отвечает `TRAINING_NO_PAST_TASKS`. Задачи вне проектов он видит по праву на обучение — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Прошлые задачи агента»)
- [x] 4. Задача, которая уже вошла в раунд и закрылась, не повторяется и не идёт судье, её текста нет на странице обучения. Причина исключения одна для удалённой и закрытой задачи: задача недоступна. Готовые повторы остаются — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Прошлые задачи агента»)
- [x] 5. Новый ночной разбор не берёт запуски из закрытого треда, а если других нет, не начинается; уже начатый дочитывает свой список — covers DD §Тред закрытого проекта
- [x] 6. Страница и действия пробного запуска из закрытого треда отвечают 404 `TRAINING_NOT_FOUND` — covers DD §Тред закрытого проекта, DD §Где стоит проверка («…пробные запуски»)
- [x] 7. Инструменты глубокого агента для прошлых документов не показывают в списке и не читают документы запусков из закрытого треда — covers DD §Тред закрытого проекта
- [x] 8. Незаконченный пробный запуск в закрытом треде не считается идущим: он не мешает начать новый пробный запуск, оживить тренера и начать обучение. Доступ проверяется у того, кто начинает. Сам закрытый запуск работает дальше — covers DD §Тред закрытого проекта, DD §Где стоит проверка («Поиск незаконченного пробного запуска…»)

#### Proof Obligations
- Видимость прошлых задач для тренера доказывает интеграционный тест 4 фазы 12.

#### Operational Verification
- Беседе с документом, расписанием, задачей трекера и прошлым запуском обучаемого агента задан проект другого владельца. Ссылки в Space и расписании пропали, задача трекера беседу не показывает, у тренера стало на одну прошлую задачу меньше, страница пробного запуска не открывается, незаконченный пробный запуск в ней не мешает начать новый, агент в новом запуске не находит прошлый документ. После выдачи доступа всё на месте. Обычные расписания, Space, задачи и обучение работают, как раньше.

#### Investigation Notes
- Условие для задачи любой глубины — `seesTree` рядом с `seesRootProject`: оно берёт проект из корня дерева.
- Пробный запуск проверяет корень только в маршрутах. Инструменты тренера `list_versions` и `activate_version` его не спрашивают: иначе закрытие проекта сорвало бы работающий запуск.
- У документа и файла чтение отдаёт `rootSeen`, а `rootId` остаётся: по нему считается `writing` и запрет правки. Ссылку прячет `liveThreadId`.
- Имя агента у комментария закрытой беседы в тексте задачи для агента не выводится: связь с беседой скрыта, комментарий подписан как чат.
- Комментарий к `task` в `TrainingViewSchema` (`packages/contracts/src/agents/training.ts`) говорит только об удалённой задаче; `null` теперь и у закрытой.

**Files changed:**
- apps/api/src/chat/documents/document-comments.service.ts
- apps/api/src/chat/documents/document-view.spec.ts
- apps/api/src/schedules/schedules.service.ts
- apps/api/src/space/item-access.ts
- apps/api/src/training/test-run.service.ts
- apps/api/src/training/training.service.ts
- packages/agents/src/mcp/server-schedules.spec.ts
- packages/agents/src/training/trainer-step.ts
- packages/agents/src/training/trainer.ts
- packages/db/src/repositories/documents.repository.ts
- packages/db/src/repositories/files.repository.ts
- packages/db/src/repositories/project-visibility.ts
- packages/db/src/repositories/schedules.repository.ts
- packages/db/src/repositories/space.repository.ts
- packages/db/src/repositories/tracker-tasks.repository.ts
- packages/db/src/repositories/trainings.repository.ts

### Phase 5: Беседа проекта на сервере
**Purpose**: первое сообщение начинает беседу в проекте, форк остаётся в проекте источника, а проект показывает свои треды и документы.
**Depends on**: Phase 2, Phase 3

#### Patterns
- docs/code-system/patterns/platform-send.md — расписание, трекер и передача комментария отправляют без проекта и экрана

#### Work Items
- [x] 1. Первое сообщение создаёт корень в указанном проекте, если сотрудник его видит; иначе беседы нет. Повтор с тем же ключом отправки второй беседы не создаёт — covers DD §Отправка из вкладки (шаги 1, 2), AC-01.1
- [x] 2. Проект корня не меняется; попытка сменить его при отправке отклоняется — covers DD §State Transitions and Invariants
- [x] 3. Форк всей беседы, форк от сообщения, «Спросить в стороне» и правка получают проект исходного корня — covers DD §Отложенное сообщение, правка и форк
- [x] 4. Беседы расписания и трекера и беседа из файла выгрузки создаются вне проекта — covers DD §Отложенное сообщение, правка и форк
- [x] 5. Чтение проекта отдаёт все видимые сотруднику треды вне архива и все доступные ему документы проекта; чужие закрытые материалы в ответ не попадают — covers DD §Contract Definitions (`GET /api/projects/:projectId`), DD §Security Considerations, UXRD PJ-09, PJ-10

#### Operational Verification
- Через API: первое сообщение в проекте, повтор ключа, форк и правка, список тредов и документов у владельца и держателя. Чат вне проекта из Web работает, как раньше.

#### Investigation Notes
- `projectId` у существующей беседы даёт 400, только если отличается от её проекта: повторная или одновременная первая отправка с тем же проектом проходит. Скрытый и отсутствующий проект у новой беседы — 404 `PROJECT_NOT_FOUND`.
- `sendWithoutKey` берёт `projectId` из параметров новой беседы, а не из сообщения. Расписание, трекер и загрузка файла его не передают.
- Документы проекта собирает `SpaceService.projectDocuments` по правилам Space. Поэтому документ удалённой беседы в списке остаётся, но без ссылки на неё, как и в самом Space.
- `ProjectsModule` импортирует `ChatModule`; сам `ChatModule` проверяет проект через `ProjectsRepository` и `ProjectsModule` импортировать не может.
- `screen` из запроса отправки сейчас доходит до `sendWithoutKey` в составе `message`, но не читается: его берёт фаза 7.

**Files changed:**
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/src/chat/threads/threads.controller.ts
- apps/api/src/projects/projects.controller.ts
- apps/api/src/projects/projects.module.ts
- apps/api/src/projects/projects.service.ts
- apps/api/src/space/space.module.ts
- apps/api/src/space/space.service.ts
- packages/agents/src/operations/agent-sessions.ts
- packages/agents/src/operations/conversation-operations.ts
- packages/agents/src/operations/start-operations.ts
- packages/agents/src/session/sessions.ts
- packages/db/src/repositories/conversations.repository.ts
- packages/db/src/repositories/space.repository.ts

### Phase 6: Список проектов и страница проекта в клиентах
**Purpose**: сотрудник находит проект в списке, создаёт новый и открывает его страницу в Web и Desktop.
**Depends on**: Phase 2, коммит части `sections`
**Parallel with**: Phase 7

#### Patterns
- docs/code-system/patterns/read-on-open.md — чтение при открытии и после возврата связи
- docs/code-system/patterns/shell-route.md — адреса списка и проекта в общей карте экранов
- docs/code-system/patterns/app-platform.md — правило вкладок и название вкладки
- docs/code-system/patterns/web-api-client.md — запросы проекта
- docs/code-system/patterns/shell-store.md — список доступных проектов
- docs/code-system/patterns/page-container.md — ширина списка и страницы
- docs/code-system/patterns/interface-text.md — каталог текстов проекта

#### Work Items
- [x] 1. «Проекты» открываются из сайдбара и палитры; строка отмечена текущей в списке и на странице — covers UXRD KD-1, PJ-01, MC-1
- [x] 2. Список показывает проекты с владельцем и состояниями загрузки, пустоты и ошибки — covers UXRD экран 1, PJ-02, PJ-03, S-1 – S-3, MC-2, «Сколько помещается»
- [x] 3. Окно «Новый проект» создаёт проект и открывает его; отказ оставляет окно с названием — covers UXRD PJ-04, S-4, MC-3
- [x] 4. Страница проекта показывает название, владельца и состояния загрузки; закрытый и несуществующий проект выглядят одинаково — covers UXRD PJ-05 (название), PJ-07, PJ-19, S-3, S-5, S-7, MC-4, MC-13, KD-6
- [x] 5. В Web список и проект открываются по адресу и кнопкой «Назад», в Desktop — вкладками с названием и значком; открытый проект выбирается, а не открывается второй раз. Название проекта в Desktop стоит на вкладке, второй строки шапки у его страницы нет — covers UXRD экран 1 Flow, PJ-05, Accessibility, DD KD-1, DD §Первое сообщение со страницы проекта («Разбор адреса»)
- [x] 6. Список доступных проектов — один на оболочку; если идентификатора в нём нет, он перечитывается один раз — covers DD §Доступ к рабочему пространству
- [x] 7. После возврата связи список проектов и открытый проект перечитываются в обоих клиентах, набранный текст и вкладки остаются — covers AC-01.3, UXRD KD-7, S-19, DD §Building-block Inventory («Доступность работы»)
- [x] 8. Каталог содержит и тексты MC-9 для фазы 9 — covers UXRD MC-9

#### Operational Verification
- Проект, созданный в Web, виден в Desktop при следующем открытии списка, и наоборот. Чужой и выдуманный адрес дают один экран. Обрыв связи на списке и на странице: пока связи нет, проект переименован через API, после возврата название новое. Рядом в двух клиентах при 1280 и 360 px.

#### Investigation Notes
- Список проектов — `services.projects` (`ListIndex<Project>`, общий с библиотекой код в `list-index.ts`): `records` по алфавиту, `refresh()` после создания, переименования и удаления, `refreshMissing(id)` — один раз на идентификатор. Хранилище само перечитывается при каждом открытии потока событий, поэтому при первой загрузке списка в Web уходят два запроса.
- Страница — `features/projects/project-screen.tsx` на `useResource(projectsApi.get)`. Ответ уже содержит `threads`, `documents`, `preferences` и `shares`; у того, кому проект открыт, `shares` нет — по этому признаку показан владелец и должны прятаться действия владельца. Адрес `project` сейчас в `isPageRoute` (фокус на заголовке, нет правой панели): фазам 8 и 11 это менять.
- Название и действия — в `PageHeader`: в Web это шапка, в Desktop действия попадают в строку вкладок (`titleOnTab` в `chat-header.tsx`), а строка названия видна только программам чтения с экрана. Поле переименования фазы 9 в Desktop надо рисовать в колонке страницы. Кнопки проверить при 360 px: без `oneLine` они уходят на вторую строку.
- Для следующих фаз готовы: `LinkRow` (строка-ссылка), `FULL_SCREEN_DIALOG` (окно на весь экран до 768 px), `projects.ofChat` (MC-9), `projectPath(id)`. Кнопка копирования текста на экране «Такого проекта нет» — фаза 8.
- В дереве нет исполняемого файла Electron: Desktop проверялся сборкой этого дерева на `electron.exe` из `main`, с временным профилем.

**Files changed:**
- apps/web/src/app/(chat)/projects/[[...path]]/page.tsx
- packages/client/src/index.ts
- packages/client/src/library-index.ts (переименован в list-index.ts)
- packages/client/src/list-index.ts
- packages/client/src/message-path.ts
- packages/client/src/projects-api.ts
- packages/client/src/shell-route.test.ts
- packages/client/src/shell-route.ts
- packages/ui/.oxlintrc.json
- packages/ui/src/chat-sidebar.tsx
- packages/ui/src/data-table.tsx
- packages/ui/src/dialog.tsx
- packages/ui/src/features/library/share-dialog.tsx
- packages/ui/src/features/projects/new-project-dialog.tsx
- packages/ui/src/features/projects/project-screen.tsx
- packages/ui/src/features/projects/projects-screen.tsx
- packages/ui/src/features/shell/app-sidebar.tsx
- packages/ui/src/features/shell/chat-header.tsx
- packages/ui/src/features/shell/create-shell-services.ts
- packages/ui/src/features/shell/nav-rail.tsx
- packages/ui/src/features/shell/palette/palette-choice.ts
- packages/ui/src/features/shell/palette/palette-commands.ts
- packages/ui/src/features/shell/section-list.ts
- packages/ui/src/features/shell/section-screens.tsx
- packages/ui/src/features/space/item-share-dialog.tsx
- packages/ui/src/features/tracker/task-conversations.tsx
- packages/ui/src/lib/shell/shell-services.ts
- packages/ui/src/link-row.tsx
- packages/ui/src/page-header.tsx
- packages/ui/src/project-icon.ts
- packages/ui/src/thread-notice.tsx
- packages/ui/src/translations.ts
- packages/ui/src/translations/en/projects.json
- packages/ui/src/translations/en/shell.json
- packages/ui/src/translations/ru/projects.json
- packages/ui/src/translations/ru/shell.json

### Phase 7: Контекст обращения на сервере
**Purpose**: агент получает документ в той версии или файл, которые сотрудник выбрал при отправке, и держит их до следующего обращения.
**Depends on**: Phase 5
**Parallel with**: Phase 6

#### Patterns
- docs/code-system/patterns/message-mark.md — контекст хранится в записи сообщения и читается шагом
- docs/code-system/patterns/step-prompt-block.md — как контекст попадает в запрос к модели

#### Work Items
- [x] 1. Обычная отправка с документом строит снимок запрошенной версии по правилам упоминаний, с файлом — передаёт ссылку и сведения без содержимого и вложения — covers DD §Отправка из вкладки (шаги 3, 4), KD-3, AC-03.1
- [x] 2. Недоступный материал или несуществующая версия останавливают отправку до записи сообщения; последний текст не подставляется — covers DD §Отправка из вкладки (шаг 3), UXRD S-14
- [x] 3. Контекст закреплён за сообщением и действует до следующего обращения, включая шаги после восстановления задачи; сообщения без экрана несут только тред и проект — covers DD §Отправка из вкладки (шаг 5), DD §Contract Definitions (`screen`), DD §Terms
- [x] 4. Отложенное сообщение хранит выбранный экран, а доступ проверяет и снимок делает в момент отправки, по сроку и по «Отправить сейчас»; отказ оставляет его с причиной `not_accepted` — covers DD §Отложенное сообщение, правка и форк, UXRD S-16
- [x] 5. Правка несёт экран своей отправки; при отказе форка нет — covers DD §Отложенное сообщение, правка и форк, UXRD S-15

#### Proof Obligations
- AC-03.1 — `unit` — turns red when шаг берёт экран соседнего обращения либо после восстановления задачи теряет его
- Отказ на подставленный `screen` доказывает интеграционный тест 2 фазы 12.

#### Operational Verification
- Через API: два сообщения с разными версиями одного документа, пока его текущий текст изменён, — каждый ответ опирается на свою версию. Отложенная отправка с версией, доступ к которой закрыт до срока. В журнале нет текста снимка.

#### Investigation Notes
- Версию документа сервер отдаёт тому, кто может её читать: владельцу и держателю с уровнем `edit`. С уровнем `view` или `comment` отправка с номером версии получает 403 `ITEM_FORBIDDEN`, закрытый материал и несуществующая версия — 404 `DOCUMENT_NOT_FOUND` или `FILE_NOT_FOUND`. Полю в фазе 10 нужны оба отказа.
- Материал стоит в тексте своего сообщения, как упоминание. Если сжатие истории укрыло это сообщение посреди работы, он приходит разделом состояния `open` и уходит со следующим сообщением. Сам этот раздел проверен только модульным тестом (написан, не запускался).
- Файл со снимком длинного открытого документа читает только агент: сервер не отдаёт его ни в истории, ни в списке файлов, ни в оглавлении, ни в выгрузке, ни по адресу.
- У форка скопированные сообщения хранят в контексте исходный тред; первое сообщение и правка — новый. Поле `threadId` пока никто не читает.
- В `screen.ts` контрактов добавлен только тип `MessageContext`, форма данных прежняя.

**Files changed:**
- apps/api/src/chat/chat.module.ts
- apps/api/src/chat/delayed/delayed-messages.service.ts
- apps/api/src/chat/mentions/mentions.service.ts
- apps/api/src/chat/mentions/stored-snapshot.ts
- apps/api/src/chat/screens/screens.service.ts
- apps/api/src/chat/threads/conversation-view.spec.ts
- apps/api/src/chat/threads/conversation-view.ts
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/src/chat/threads/message-tools.spec.ts
- packages/agents/src/agent/rules/request-start.ts
- packages/agents/src/agent/step/message-materials.spec.ts
- packages/agents/src/agent/step/message-materials.ts
- packages/agents/src/agent/step/offered-tools.spec.ts
- packages/agents/src/agent/step/offered-tools.ts
- packages/agents/src/agent/step/step-common.ts
- packages/agents/src/agent/step/step-request.ts
- packages/agents/src/index.ts
- packages/agents/src/operations/agent-sessions.ts
- packages/agents/src/operations/control-operations.ts
- packages/agents/src/operations/conversation-operations.ts
- packages/agents/src/operations/start-operations.ts
- packages/agents/src/session/history-entries.ts
- packages/agents/src/session/import-file.ts
- packages/agents/src/session/sessions.ts
- packages/contracts/src/conversations/screen.ts

#### Investigation Notes: правки после проверки безопасности
- Упоминание закрытого треда или его документа приходит как `{kind, id: null, title: null, text: null, fileId: null}`, в отложенном сообщении — `{kind, id: null}`. Запись в базе не меняется, с доступом всё возвращается. Удалённый тред свои снимки не прячет.
- У файла два новых поля: `open_document` и `mentioned_root_id`. По ним одно условие `isHiddenSnapshot` прячет снимок от человека; чтение агента этого условия не знает. Новому чтению файлов для человека оно тоже нужно.
- Выгрузка не несёт контекста сообщений и скрытых снимков. `conversations.project_id` и `projects.owner_id` — `restrict`.
- `ScheduleView.conversation.id` и `Document.agentId` пусты, пока тред закрыт. Такое расписание клиент показывает как расписание удалённого разговора.
- Название треда строится только по приложенным файлам, без снимков. Скрываются только собственные треды читателя: чужой выглядит как отсутствующий, его упоминание остаётся таким, как было отправлено.
- Миграция 0000 пересобрана, рабочая база приведена к новой форме; числа строк совпали.

**Files changed:**
- apps/api/src/chat/agent-control.service.ts
- apps/api/src/chat/delayed/delayed-message.ts
- apps/api/src/chat/delayed/delayed-messages.service.ts
- apps/api/src/chat/documents/document-view.ts
- apps/api/src/chat/mentions/mentions.service.ts
- apps/api/src/chat/mentions/stored-snapshot.ts
- apps/api/src/chat/screens/screens.service.ts
- apps/api/src/chat/threads/conversation-view.ts
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/src/chat/threads/title.service.ts
- apps/api/src/schedules/schedule-tools.ts
- apps/api/src/schedules/schedules.service.ts
- apps/web/src/features/schedules/schedule-screen.tsx
- packages/agents/src/agents.module.ts
- packages/agents/src/files/conversation-files.ts
- packages/agents/src/index.ts
- packages/agents/src/operations/conversation-operations.ts
- packages/agents/src/operations/view-operations.spec.ts
- packages/agents/src/operations/view-operations.ts
- packages/agents/src/session/export-file.spec.ts
- packages/agents/src/session/export-file.ts
- packages/agents/src/session/history-entries.ts
- packages/agents/src/session/import-file.ts
- packages/agents/src/session/shown-messages.ts
- packages/client/src/feed.ts
- packages/contracts/src/conversations/chat.ts
- packages/contracts/src/conversations/schedules.ts
- packages/contracts/src/conversations/threads.ts
- packages/db/src/migrations/0003_desktop_sign_in_and_projects.sql
- packages/db/src/migrations/0004_message_context.sql
- packages/db/src/migrations/meta/0003_snapshot.json
- packages/db/src/migrations/meta/0004_snapshot.json
- packages/db/src/migrations/meta/_journal.json
- packages/db/src/repositories/conversation-search.repository.ts
- packages/db/src/repositories/conversations.repository.ts
- packages/db/src/repositories/files.repository.ts
- packages/db/src/repositories/message-stars.repository.ts
- packages/db/src/repositories/messages.repository.ts
- packages/db/src/repositories/project-visibility.ts
- packages/db/src/repositories/starred-text.ts
- packages/db/src/schema/conversations.ts
- packages/db/src/schema/files.ts
- packages/db/src/schema/message-stars.ts
- packages/db/src/schema/projects.ts
- packages/ui/src/features/chat/thread/mention-pill.tsx
- packages/ui/src/features/chat/thread/message-edit.tsx
- packages/ui/src/mention-pill.tsx

### Phase 8: Страница проекта как новый чат
**Purpose**: сотрудник видит на странице проекта свои беседы и документы и первым сообщением начинает беседу проекта.
**Depends on**: Phase 5, Phase 6

#### Patterns
- docs/code-system/patterns/shell-store.md — черновик и панель до появления беседы

#### Work Items
- [x] 1. Секции «Беседы» и «Документы» стоят над полем: порядок, числа, «Показать ещё», пустое состояние — covers UXRD PJ-09, PJ-10, S-6, MC-8, «Сколько помещается»
- [x] 2. Документ открывается в правой панели страницы проекта с действиями его уровня, в том числе чужой документ, у которого сотрудник не видит беседу — covers UXRD PJ-10, экран 2, DD §Первое сообщение со страницы проекта («Панель», «Документ коллеги»), AC-02.1
- [x] 3. Поле страницы — композер нового чата: первая отправка создаёт беседу проекта, адрес и вкладка становятся её адресом, панель остаётся с ней. Сообщение, не дошедшее до сервера, остаётся в поле с ошибкой под ним — covers DD §Первое сообщение со страницы проекта («Адрес после отправки»), UXRD KD-2, PJ-11, S-18, экран 2 Flow, AC-01.1
- [x] 4. Текст, файлы, модель и режим плана хранятся за своим проектом и не попадают в «Новый чат», который всегда начинает беседу вне проекта — covers DD §Первое сообщение со страницы проекта («Черновик»), UXRD KD-3, PJ-11
- [x] 5. В Desktop новая беседа из проекта в неактивной вкладке получает свой адрес, а «Новый чат» в соседней остаётся нетронутым — covers DD §Первое сообщение со страницы проекта («Вкладка Desktop»), DD §Risks and Mitigation
- [x] 6. Во всех чатах, и в проекте, и вне его, любой ответ 404 `THREAD_NOT_FOUND`, в том числе на отправку, сменяет ленту экраном «Беседа не найдена» с кнопкой копирования набранного текста. После `AGENT_NOT_FOUND`, `DECISION_NOT_FOUND` и `TRAINING_NOT_FOUND` клиент перечитывает историю открытого треда, и лента уходит, только если это чтение ответило `THREAD_NOT_FOUND`. Вид «Беседа удалена» с оставшейся лентой есть только у события `deleted` — covers DD KD-5, UXRD KD-9, S-21, S-22, PJ-19
- [x] 7. Когда закрылся проект, при первом ответе сервера его страницу сменяет «Такого проекта нет» с той же кнопкой копирования — covers UXRD KD-9, S-21, S-22, PJ-19, MC-13

#### Proof Obligations
- UXRD KD-3, PJ-11 — `unit` — turns red when черновик проекта виден в «Новом чате» или другом проекте либо первая отправка уходит без проекта
- DD KD-5 — `unit`, строки: `THREAD_NOT_FOUND` на отправку; `AGENT_NOT_FOUND` при открытом и при закрытом треде; событие `deleted` — turns red when лента закрытого треда остаётся на экране либо лента открытого треда пропадает из-за ненайденного сабагента, а также когда она пропадает после `deleted`

#### Operational Verification
- В обоих клиентах: первое сообщение из проекта, документ открыт до отправки, продолжение беседы в другом клиенте (AC-01.1). Два проекта и «Новый чат» с разными черновиками. Отзыв доступа при набранном тексте. Обычный новый чат. Открытая беседа вне проекта удалена в другом окне: по событию остаётся лента с «Беседа удалена», отправка без события даёт «Беседа не найдена».

#### Investigation Notes
- Страница проекта — тот же `ConversationView`, что и беседа (`main-view.tsx`), поле не перемонтируется. Шапку рисует `ProjectPageProvider` в `features/projects/project-page.tsx` через `PageHeader`: действия фазы 9 — его `children`. Кнопка проекта в шапке беседы — первая в `action` файла `chat-header.tsx`. Поле переименования в Desktop — первой строкой `ProjectOverview`.
- Место экрана — `useChatPlace()` в `main-view-state.ts`: беседа, `new` или `project:<id>`. По нему живут черновик, выбор и правая панель; у `panel` теперь `place`, а `threadId` пуст до первой отправки. Панель нового чата держится в памяти, вкладка документа — `document:<id>` без `threadId`.
- Фазе 10: первую отправку собирает `sendFirst` в `use-feed-runtime.ts`, следующие — `sendFromSeat`; поля запроса складывает `sendCall` в `feed-store.ts` (там же `projectId`), туда и встаёт `screen`. Открытая вкладка — `selectedTabOf(panel.getState())` при `open: true`. На страницах с полем пилюля берёт место из `useChatPlace()`.
- Общие для фаз 9 и 10: `translations/{en,ru}/projects.json` и `shell.json`, `chat-shell.tsx`, `create-shell-services.ts`, `shell-services.ts`, `client/src/index.ts`. `createdCustom(id).projectId` известен сразу после создания, это нужно значку в истории.
- Любой 404 слышит `onNotFound` (`api-request.ts`), решение об экране — `not-found-watch.ts`. Ограничение: если во время самого создания беседы уйти в «Новый чат» и сразу печатать, набранное до ответа `POST /api/threads` теряется. Проект, открытый коллегой, появляется в списке только после переподключения. Desktop на время обрыва закрывает всё окно.

**Files changed:**
- apps/desktop/src/renderer/window-tabs.test.ts
- apps/desktop/src/renderer/window-tabs.ts
- apps/web/src/test/int/shell.deleted-thread.int.test.tsx
- packages/client/src/api-request.ts
- packages/client/src/composer-seed.ts
- packages/client/src/feed-store.ts
- packages/client/src/index.ts
- packages/client/src/new-chat-target.ts
- packages/client/src/not-found-watch.test.ts
- packages/client/src/not-found-watch.ts
- packages/client/src/panel-store.test.ts
- packages/client/src/panel-store.ts
- packages/client/src/projects-api.ts
- packages/client/src/shell-route.ts
- packages/client/src/shell-status-store.ts
- packages/client/src/thread-list-adapter.ts
- packages/ui/src/conversation-overview.tsx
- packages/ui/src/documents/edit-drafts.test.ts
- packages/ui/src/documents/leave-guard.test.ts
- packages/ui/src/features/apps/app-tab.tsx
- packages/ui/src/features/chat/cards/launch-context.tsx
- packages/ui/src/features/chat/cards/notepad-document.tsx
- packages/ui/src/features/chat/feed/feed-context.tsx
- packages/ui/src/features/chat/feed/use-feed-runtime.ts
- packages/ui/src/features/chat/thread/agent-mention.tsx
- packages/ui/src/features/chat/thread/composer-actions.tsx
- packages/ui/src/features/chat/thread/composer-field.ts
- packages/ui/src/features/chat/thread/conversation-meter.tsx
- packages/ui/src/features/chat/thread/mention-pill.tsx
- packages/ui/src/features/chat/thread/model-picker.tsx
- packages/ui/src/features/chat/thread/quota-line.tsx
- packages/ui/src/features/chat/thread/seeded-composer.aui.tsx
- packages/ui/src/features/chat/thread/thread-context.ts
- packages/ui/src/features/chat/thread/thread.aui.tsx
- packages/ui/src/features/projects/project-lists.tsx
- packages/ui/src/features/projects/project-page.tsx
- packages/ui/src/features/projects/project-screen.tsx (удалён)
- packages/ui/src/features/schedules/chat-scheduling.test.tsx
- packages/ui/src/features/shell/cancelled-edits.test.tsx
- packages/ui/src/features/shell/cancelled-edits.tsx
- packages/ui/src/features/shell/chat-header.tsx
- packages/ui/src/features/shell/chat-runtime-provider.tsx
- packages/ui/src/features/shell/chat-shell.tsx
- packages/ui/src/features/shell/create-shell-services.ts
- packages/ui/src/features/shell/main-view.tsx
- packages/ui/src/features/shell/new-chat-drafts.test.tsx
- packages/ui/src/features/shell/palette/command-palette.tsx
- packages/ui/src/features/shell/section-screens.tsx
- packages/ui/src/features/shell/shell-actions-provider.tsx
- packages/ui/src/features/shell/shell-slots.tsx
- packages/ui/src/features/shell/url-sync.test.ts
- packages/ui/src/features/shell/url-sync.ts
- packages/ui/src/features/shell/workspace/overview-tab.tsx
- packages/ui/src/lib/shell/main-view-state.ts
- packages/ui/src/lib/shell/shell-services.ts
- packages/ui/src/link-row.tsx
- packages/ui/src/thread-notice.tsx
- packages/ui/src/translations/en/projects.json
- packages/ui/src/translations/en/shell.json
- packages/ui/src/translations/ru/projects.json
- packages/ui/src/translations/ru/shell.json

### Phase 9: Проект у беседы, доступ и название
**Purpose**: сотрудник видит, к какому проекту относится беседа, и переходит к нему; владелец открывает проект коллегам и исправляет его название.
**Depends on**: Phase 5, Phase 6, Phase 8
**Parallel with**: Phase 10

#### Work Items
- [x] 1. В шапке беседы проекта первой стоит кнопка с его названием, на узком экране — иконка — covers UXRD PJ-12, KD-4, Responsive Behavior
- [x] 2. В истории у беседы проекта значок папки, подсказка и слова для скринридера; только что созданная беседа получает его сразу — covers UXRD PJ-16, Accessibility
- [x] 3. В поиске сайдбара, архива и палитры под названием беседы стоит проект — covers UXRD PJ-17, MC-9, KD-4
- [x] 4. Прямая ссылка на беседу проекта, которого нет в прочитанном списке, показывает имя после повторного чтения списка — covers DD §Доступ к рабочему пространству, DD §Building-block Inventory («Прямое открытие треда»)
- [x] 5. «Поделиться» и «⋯» стоят в Web в шапке, в Desktop — в ряду вкладок. «Поделиться» есть только у владельца, каждый раз читает держателей заново и показывает последствие для проекта, уровня не предлагает. Форма доступа — та же, что у Space и Библиотеки; в `ui` её перенесла часть `sections` — covers UXRD PJ-05, PJ-06, S-7, S-8, MC-5, AC-02.1
- [x] 6. «⋯» → «Переименовать» открывает поле: в Web в шапке, в Desktop первой строкой колонки; сохранение, отмена и отказ — как у беседы — covers UXRD PJ-06, PJ-20, S-23, S-24, MC-14, AC-41.1
- [x] 7. Новое название сразу стоит в шапке, на вкладке и на своём месте в списке; коллега видит его при следующем открытии списка — covers AC-41.1, DD §Переименование проекта
- [x] 8. Держатель не видит ни «Поделиться», ни «Переименовать», ни круга держателей — covers AC-41.2, UXRD S-7

#### Operational Verification
- Рядом в двух клиентах: беседа в проекте и вне его в шапке, истории, поиске и палитре. Доступ выдан, пока клиент открыт: новая беседа проекта открыта по ссылке, имя видно.
- Владелец в Web, коллега в Desktop, затем наоборот: доступ сотруднику и роли, отказ выдать роль без прав администратора, переименование, отзыв. Окна доступа документа, файла и записи Библиотеки работают, как раньше.

#### Investigation Notes
- Имя проекта по идентификатору даёт `useProjectName(projectId)` в `lib/shell`: он же перечитывает список, когда проекта в нём нет. Идентификатор открытой беседы — `projectId` в виде ленты, а до первого чтения — `createdCustom`.
- Фазе 11: действия владельца — `features/projects/project-actions.tsx`, меню «⋯» сейчас есть только у него; пункты с отметками нужны и держателю. `useTitleOnTab()` в `page-header.tsx` говорит, что название стоит на вкладке. Поле переименования — первая строка `ProjectOverview`, строка папки идёт под ним.
- Окно доступа Space и проекта — `ItemAudienceDialog` в `features/library`, `ItemShareDialog` передаёт ему своё чтение, запись и тексты. Общая форма исправлена в двух местах: после отказа `ADMIN_REQUIRED` выбор и причина остаются (раньше форма открывалась заново пустой), у держателей файла нет списка уровней, который сервер всё равно не принимал.
- Отдельного чтения держателей у API нет, окно читает их из `GET /api/projects/:projectId`. При повторном нажатии «Проекты» на уже открытом списке он не перечитывается.
- При открытии окна «Поделиться» фокус встаёт на «Закрыть», а не на поиск, как требует его спецификация: пока держатели читаются, поля ещё нет. Так во всех окнах с чтением, не менялось.

**Files changed:**
- packages/client/src/projects-api.ts
- packages/client/src/to-feed.ts
- packages/ui/src/archive-row.tsx
- packages/ui/src/features/library/item-audience-dialog.tsx
- packages/ui/src/features/library/share-dialog.tsx
- packages/ui/src/features/projects/project-actions.tsx
- packages/ui/src/features/projects/project-page.tsx
- packages/ui/src/features/shell/chat-header.tsx
- packages/ui/src/features/shell/history/thread-history-item.tsx
- packages/ui/src/features/shell/palette/palette-list.tsx
- packages/ui/src/features/space/item-share-dialog.tsx
- packages/ui/src/lib/shell/use-project-name.ts
- packages/ui/src/page-header.tsx
- packages/ui/src/search-result.tsx
- packages/ui/src/translations/en/projects.json
- packages/ui/src/translations/ru/projects.json

### Phase 10: Открытый материал в поле
**Purpose**: сотрудник видит до отправки, какой документ или файл получит агент.
**Depends on**: Phase 7, Phase 8
**Parallel with**: Phase 9

#### Work Items
- [x] 1. Пилюля следует последнему выбранному в панели документу или файлу по таблице UXRD, своя у каждой беседы; беседа рядом материалов не передаёт — covers UXRD KD-5, PJ-13, S-13, «Когда меняется пилюля»
- [x] 2. Отправка, «Отправить позже» и правка передают экран, зафиксированный до первого запроса; смена вкладки его не меняет, ответ приходит в исходный тред — covers DD KD-3, DD §Отправка из вкладки (шаги 1, 5), DD §Risks and Mitigation, AC-03.1
- [x] 3. У документа, где сотруднику виден только текущий текст, вместо пилюли стоит пояснение; о несохранённой правке говорит отдельная строка — covers UXRD PJ-14, S-13, MC-10
- [x] 4. Отказ оставляет текст и пилюлю в поле и в поле правки, у отложенного называет причину — covers UXRD PJ-15, S-14 – S-16, MC-11

#### Proof Obligations
- UXRD KD-5 — `unit`, строки таблицы «Когда меняется пилюля» — turns red when пилюля показывает не тот материал или версию либо переходит в другую беседу
- AC-03.1 — `unit` — turns red when смена вкладки между нажатием и запросом меняет переданный экран

#### Operational Verification
- В обоих клиентах: две беседы с разными версиями одного документа, быстрые переключения во время отправки; прежняя редакция из «Версий»; файл; отзыв доступа перед отправкой, правкой и сроком отложенного. При 900 и 360 px пилюля видна после закрытия панели.

#### Investigation Notes
- Материал поля живёт в `PanelStore` в памяти: вкладка документа сообщает показанную версию через `showDocument`, `screenOf(state, place)` даёт экран в момент нажатия. Фазе 11: `change()` по умолчанию снова предлагает материал, поэтому изменение панели без выбора вкладки передаёт вторым аргументом текущее `material`.
- `visit` в `PanelStore` меняется при показе другой беседы и не меняется, когда новый чат становится беседой. Он — `key` вкладки документа: без него прежняя редакция, открытая в одной беседе, показывалась и в другой с тем же документом. Вернувшись в беседу, сотрудник видит текущую редакцию.
- Потеря текста «Нового чата»: пока создаётся беседа, библиотека оставляет на экране её поле, а затем подставляет пустое. Черновик теперь записан за элементом списка бесед (`composerSeed.takeField`), а пустое подставленное поле его не затирает.
- Закрытие вкладки материала выбирает соседнюю; если там документ или файл, пилюля показывает его.
- Режим плана и выбор модели у каждого проекта свои, но перезагрузку страницы не переживают: их хранит только память. Текст и файлы остаются.

**Files changed:**
- packages/client/src/chat-api.ts
- packages/client/src/composer-seed.ts
- packages/client/src/feed-store.ts
- packages/client/src/panel-store.ts
- packages/client/src/panel-store.test.ts
- packages/ui/src/chip.tsx
- packages/ui/src/delayed-errors.ts
- packages/ui/src/delayed-errors.test.ts
- packages/ui/src/documents/conversation-documents.tsx
- packages/ui/src/documents/document-view.tsx
- packages/ui/src/features/chat/cards/delayed-tray.tsx
- packages/ui/src/features/chat/cards/notepad-document.tsx
- packages/ui/src/features/chat/feed/use-feed-runtime.ts
- packages/ui/src/features/chat/send-later-dialog.tsx
- packages/ui/src/features/chat/thread/composer-field.ts
- packages/ui/src/features/chat/thread/composer.aui.tsx
- packages/ui/src/features/chat/thread/message-edit.tsx
- packages/ui/src/features/chat/thread/open-material.tsx
- packages/ui/src/features/chat/thread/seeded-composer.aui.tsx
- packages/ui/src/features/chat/thread/use-open-branch.ts
- packages/ui/src/features/library/agent-fields.tsx
- packages/ui/src/features/library/record-label.tsx
- packages/ui/src/features/shell/new-chat-drafts.test.tsx
- packages/ui/src/send-refusal.ts
- packages/ui/src/translations/en/chat.json
- packages/ui/src/translations/en/errors.json
- packages/ui/src/translations/ru/chat.json
- packages/ui/src/translations/ru/errors.json

### Phase 11: Папка и настройки панели проекта
**Purpose**: у каждого сотрудника своя папка проекта на этом компьютере, а на другой переходят только отмеченные настройки.
**Depends on**: Phase 9

#### Patterns
- docs/code-system/patterns/pre-paint-preference.md — боковая панель встаёт на место без скачка

#### Work Items
- [x] 1. В Desktop сотрудник выбирает и меняет папку проекта системным окном; путь хранится в личном профиле по проекту, отказ от выбора его не меняет, в Web строки нет — covers DD §Папка и настройки проекта, DD §Data Model, UXRD PJ-08, S-9, S-10, MC-7, AC-02.1
- [x] 2. Путь не попадает на сервер, в контекст обращения и в журнал; страница получает его только через мост — covers DD §Security Considerations, AC-02.2
- [x] 3. Отметки «Одинаково на моих компьютерах» стоят в «⋯» обоих клиентов; отказ возвращает галочку. Уже 768 px отметок нет, а у держателя нет и кнопки — covers UXRD KD-8, PJ-06, S-11, MC-6, Responsive Behavior
- [x] 4. Отмеченные ширина и открытость действуют на странице проекта и в его беседах на всех компьютерах; изменение отмеченного значения сохраняется на сервере — covers UXRD экран 2 «Отметки», S-12, AC-02.2
- [x] 5. Неотмеченное значение остаётся на компьютере: в Desktop своё у каждого проекта и сотрудника, в Web — обычная настройка браузера. Вне проекта возвращаются обычные настройки — covers DD §Папка и настройки проекта, DD §Data Model, UXRD S-12

#### Proof Obligations
- AC-02.2 — `unit`, строки: клиент × отмечено или нет × в проекте или вне — turns red when неотмеченное значение уходит на сервер либо действует не в той области

#### Operational Verification
- Desktop: два сотрудника на одном компьютере с разными папками, перезапуск, смена сотрудника. Ширина отмечена, открытость нет: на втором профиле применена только ширина. Web: ширина, изменённая в проекте без отметки, осталась и вне его. В журналах и запросах пути нет.

#### Investigation Notes
- «Боковая панель» здесь — левый сайдбар (240–460 px), а не правая панель: `PanelStore` фаза не трогает. Правило, где живёт каждое значение, — `packages/client/src/sidebar-store.ts`; хранилище создаёт `SidebarProvider`, проект экрана ему сообщает `ProjectSidebarWatch`.
- Страница проекта передаёт отметки из своего ответа, беседа читает `GET /api/projects/:projectId` сама, один раз при входе в проект. Пока идёт сохранение, прочитанные отметки не принимаются: иначе старый ответ вернул бы прежнюю ширину.
- В Web отмеченные значения открытого проекта лежат ещё и в cookie `sidebar_project` с путём этого адреса: после перезагрузки сайдбар стоит верно с первого кадра. При первом входе в проект он один раз меняет ширину без анимации, когда придёт ответ. Cookie нужно назвать в `pre-paint-preference.md`.
- В Desktop папка и неотмеченные значения — в `profiles/<userId>/projects/<projectId>.json` профиля (`employee-projects.ts`). Ошибки чтения и записи этого файла уходят в журнал без пути и содержимого.
- Если не сохранилось новое значение уже отмеченной настройки, сайдбар остаётся, как его поставил сотрудник, и видно MC-6; возвращается только галочка.

**Files changed:**
- apps/desktop/src/main/bridge.ts
- apps/desktop/src/main/desktop.ts
- apps/desktop/src/main/employee-projects.ts
- apps/desktop/src/preload/index.ts
- apps/desktop/src/renderer/app-platform.tsx
- apps/desktop/src/shared/desktop.ts
- apps/web/src/app/(chat)/layout.tsx
- apps/web/src/components/ui/sidebar.tsx
- apps/web/src/features/shell/web-chat-shell.tsx
- apps/web/src/lib/shell/sidebar-settings.ts
- packages/client/src/index.ts
- packages/client/src/projects-api.ts
- packages/client/src/sidebar-store.ts
- packages/client/src/sidebar-store.test.ts
- packages/ui/src/app-platform.tsx
- packages/ui/src/dropdown-menu.tsx
- packages/ui/src/index.ts
- packages/ui/src/sidebar.tsx
- packages/ui/src/features/projects/project-actions.tsx
- packages/ui/src/features/projects/project-folder.tsx
- packages/ui/src/features/projects/project-page.tsx
- packages/ui/src/features/projects/project-sidebar.tsx
- packages/ui/src/features/projects/use-conversation-project.ts
- packages/ui/src/features/shell/chat-header.tsx
- packages/ui/src/features/shell/chat-shell.tsx
- packages/ui/src/translations/en/projects.json
- packages/ui/src/translations/ru/projects.json

### Phase 12: Quality Assurance
**Purpose**: доказано, что проект одинаков в двух клиентах и закрыт для тех, кому не открыт; документы описывают построенное.
**Depends on**: Phase 4, Phase 9, Phase 10, Phase 11

#### Work Items
- [x] 1. Написаны четыре интеграционных теста сервера из Proof Obligations; в самой фазе они не запускаются — covers DD §Testing
- [x] 2. Сценарий сотрудника пройден в двух клиентах от входа до возврата доступа — covers AC-01.1 – AC-03.1, AC-41.1, AC-41.2, DD §Testing
- [x] 3. Экраны проекта открыты рядом в двух клиентах при 1280, 900 и 360 px в обеих темах; различаются только папка, вкладки, место названия и действий и вид потери связи — covers NFR-04, UXRD Responsive Behavior, Accessibility
- [x] 4. Кода без потребителя не осталось: прежняя копия имён держателей в сервисе Space, экспорты пакетов без импортирующего приложения — covers DD §Building-block Inventory
- [x] 5. **technical-designer** вносит в code system новые экраны по адресу, контекст сообщения и видимость проекта. Перечень мест проверки видимости в DD он правит, только если постройка от него отошла — covers DD §Building-block Inventory
- [x] 6. **ux-designer** сверяет спецификации компонентов проекта с построенным — covers UXRD Elements
- [x] 7. Соседние документы описывают построенное, каждый правит его владелец по [перечню](#соседние-документы) — covers DD KD-4, KD-5, DD §Тред закрытого проекта

#### Proof Obligations
- Тест 1. AC-02.1, AC-41.2 — `integration` — turns red when посторонний видит или переименовывает проект, держатель читает круг или чужой закрытый тред, меняет круг или название либо смена круга не оставляет записи в аудите
- Тест 2. DD KD-3, AC-03.1 — `integration`, строки: отправка, отложенная отправка, правка — turns red when подставленный `screen` с чужим материалом или закрытой версией записывает сообщение либо создаёт форк
- Тест 3. DD §Тред закрытого проекта, KD-4 — `integration` — turns red when после отзыва собственный тред автора остаётся в истории или поиске, отвечает не 404 на чтение, отправку, форк и маршрут сабтреда, присылает события или части ответа, запущенная задача не доходит до результата либо тред не открывается после возврата доступа
- Тест 4. DD §Где стоит проверка («Прошлые задачи агента») — `integration` — turns red when тренер без доступа к проекту видит его прошлые задачи либо не видит задачи вне проектов. Свой дефект: доступ проверен у автора треда, а не у начавшего обучение; тест 3 его не замечает, там это один человек

#### Operational Verification
- **Сценарий**: проект в Web, доступ коллеге, беседа с документом, продолжение в Desktop без выбора компании, обрыв связи во время задачи (в Web — и каждое действие проекта без связи, UXRD S-18), истёкшая сессия, переименование, отзыв и возврат доступа. Результат записан по каждому AC.

#### Investigation Notes
- Тесты 1–3 лежат в `projects-server.int.e2e-spec.ts`, тест 4 — строка TR-6 в `self-learning-training.int.e2e-spec.ts`. По отдельному разрешению они прошли на временной базе, она удалена; остальные интеграционные наборы не запускались.
- `removeRunRows` удаляет и проекты: `projects.owner_id` не даёт удалить пользователя, у которого есть проект.
- Запись `task` или `user_message`, вставленная в базу тестом напрямую, обязана нести `context` (можно `null`), иначе история не читается.
- «Беседа показана» и «проект показан» отвечают `isConversationShown` и `isProjectShown` из `shell-status-store.ts`. Проект каждой прочитанной или показанной в списке беседы лежит там же (`projectOf`), поэтому закрытый проект закрывает и свои беседы. Их читают панель, шапка, палитра, вкладка рядом, вкладки окна, история, поиск и пилюли; новое место с названием беседы или проекта спрашивает их же.
- Вкладки панели хранятся под ключом с id сотрудника и читаются только после `GET /api/auth/me`.
- Пока первое сообщение одной страницы создаёт беседу, поле другой страницы не отправляет, текст остаётся в нём.
- Ловушка Base UI: Esc в закрытом списке с множественным выбором снимает весь выбор. В «Поделиться» и в выборе агентов и навыков записи Библиотеки это закрыто; новому `ComboboxInput` с `multiple` нужна та же проверка `escape-key`.

**Files changed:**
- apps/api/src/chat/agent-control.service.ts
- apps/api/src/chat/threads/conversations.service.ts
- apps/api/test/live-feed-server.int.e2e-spec.ts
- apps/api/test/projects-server.int.e2e-spec.ts
- apps/api/test/self-learning-training.int.e2e-spec.ts
- apps/api/test/space-server.int.e2e-spec.ts
- apps/api/test/support/access.ts
- apps/api/test/support/api.ts
- apps/api/test/support/projects.ts
- apps/api/test/support/record-tools.ts
- apps/desktop/src/renderer/tab-row.tsx
- apps/desktop/src/renderer/workspace.test.ts
- apps/web/src/features/shell/web-chat-shell.tsx
- apps/web/src/lib/shell/sidebar-settings.ts
- apps/web/src/test/panel.ts
- packages/agents/src/files/conversation-files.ts
- packages/agents/src/mcp/mcp-accounts.ts
- packages/agents/src/operations/conversation-operations.ts
- packages/client/src/feed-store.ts
- packages/client/src/list-entries.ts
- packages/client/src/not-found-watch.test.ts
- packages/client/src/not-found-watch.ts
- packages/client/src/panel-store.test.ts
- packages/client/src/panel-store.ts
- packages/client/src/shell-status-store.ts
- packages/client/src/sidebar-store.test.ts
- packages/client/src/sidebar-store.ts
- packages/client/src/thread-list-adapter.ts
- packages/contracts/src/agents/training.ts
- packages/contracts/src/conversations/schedules.ts
- packages/db/src/repositories/seen-by-owner.ts
- packages/db/src/repositories/starred-text.ts
- packages/db/src/schema/index.ts
- packages/ui/src/archive-view.tsx
- packages/ui/src/documents/conversation-documents.tsx
- packages/ui/src/documents/edit-drafts.ts
- packages/ui/src/features/chat/feed/use-feed-runtime.ts
- packages/ui/src/features/chat/thread/mention-pill.tsx
- packages/ui/src/features/chat/thread/seeded-composer.aui.tsx
- packages/ui/src/features/chat/thread/thread.aui.tsx
- packages/ui/src/features/chat/thread/use-open-branch.ts
- packages/ui/src/features/library/agent-fields.tsx
- packages/ui/src/features/library/share-dialog.tsx
- packages/ui/src/features/notification-centre/notification-centre-screen.tsx
- packages/ui/src/features/projects/project-page.tsx
- packages/ui/src/features/projects/project-sidebar.tsx
- packages/ui/src/features/search/conversation-search.tsx
- packages/ui/src/features/shell/chat-header.tsx
- packages/ui/src/features/shell/chat-runtime-provider.tsx
- packages/ui/src/features/shell/chat-shell.tsx
- packages/ui/src/features/shell/create-shell-services.ts
- packages/ui/src/features/shell/history/thread-history-list.tsx
- packages/ui/src/features/shell/main-view.tsx
- packages/ui/src/features/shell/new-chat-drafts.test.tsx
- packages/ui/src/features/shell/palette/command-palette.tsx
- packages/ui/src/features/shell/shell-actions-provider.tsx
- packages/ui/src/features/shell/workspace/beside-tab.tsx
- packages/ui/src/lib/shell/main-view-state.ts
- packages/ui/src/lib/shell/shell-services.ts
- packages/ui/src/lib/shell/use-shown-search.ts
- packages/ui/src/notification-centre.tsx
- packages/ui/src/page-header.tsx
- packages/ui/src/search-result.tsx
- packages/ui/src/tab-state.tsx
- packages/ui/src/thread-notice.tsx
- packages/ui/src/workspace-panel.tsx

## Notes

### Правила темпа (решение владельца)

- Ни один тест не запускается внутри фаз, в том числе модульный. Тесты пишутся вместе с кодом и обязаны компилироваться.
- После фазы 12 — один прогон тестов части, исправления, затем один коммит части и push. Интеграционные наборы, E2E и verify локально не идут, их запускает CI. Pull request один, в конце фичи.
- Фазы коммитов не создают.
- Между фазами — статические проверки, сборка затронутых приложений и короткий запуск из Operational Verification. Тяжёлая команда всегда одна на компьютере, у параллельных фаз и у дерева `sections` тоже.
- Тесты не трогают базу разработки.
- E2E план не добавляет: DD §Testing их не называет, главный путь проверяется вручную в фазе 12.

### Существующие проверки, которые меняются вместе с кодом

Исполнитель находит их поиском по папкам тестов в своей фазе: схема базы, тестовые данные контрактов, отбор прошлых задач (1); Space (2); история, поиск и живые события (3); расписания, трекер, обучение, пробные запуски, ночной разбор и прошлые документы агента (4); отправка, форк и отложенные (5, 7); удалённая открытая беседа и новый чат в Web (8).

### Границы параллельных фаз

- Схему, миграции и контракты меняет только фаза 1. Если дальше чего-то не хватает, исполнитель сообщает об этом, а не правит их рядом с другой фазой.
- 2 ‖ 3 ‖ 4: фаза 2 держит операции проекта, держателей и сервис Space. Фаза 3 — чтения бесед и поиск в `packages/db`, беседы, решения, сабтреды, живые события и push в `apps/api`. Фаза 4 — чтения Space, документов, файлов, расписаний, трекера и обучений в `packages/db`, обучение, ночной разбор и инструменты прошлых документов в `packages/agents`, трекер, расписания и обучение в `apps/api`. Сервис Space фаза 4 не меняет: ссылка на тред пропадает уже в чтении базы.
- Пробный запуск и пауза расписания читают корень беседы, условие в это чтение вносит фаза 3. Поэтому фазы 3 и 4 запускают для проверки вместе, когда готовы обе.
- 6 ‖ 7: клиенты и сервер, общих файлов нет.
- 9 ‖ 10: фаза 9 держит шапку беседы, историю, поиск, страницу проекта и её доступ; фаза 10 — поле, правку, отложенное и вкладку документа. Тексты MC-9 заводит фаза 6, фаза 9 пишет в каталог проектов, фаза 10 — в каталог чата.

### Рядом с частью `sections`

Части строятся одновременно, каждая в своём дереве git (worktree), и коммитятся по одной. Файлы одной не видны другой до коммита. Обе меняют:

- разбор адреса и входы пакетов `client` и `ui`; `packages/ui/src/app-platform.tsx`; общую шапку, сайдбар, палитру и выбор экрана в `packages/ui/src/features/shell/`; сборку каталогов текстов; порядок областей в `packages/ui/.oxlintrc.json`;
- в `apps/desktop` — `window-tabs.ts`, `tab-row.tsx`, `app-platform.tsx`, `desktop-shell.tsx` и мост (`shared/desktop.ts`, `preload`, `main`);
- в `apps/web` — `web-app-platform.tsx` и `section-screens.tsx`;
- `docs/code-system/patterns/shell-route.md`, `app-platform.md` и `packages/web.md`.

Порядок слияния один: сначала коммит [`sections`](../sections/20261229-feature-sections.md), затем эта часть.

| Фазы этого плана | Когда | Что берут у `sections` |
|---|---|---|
| 1–5 и 7: сервер и общие формы данных | сразу, коммита `sections` не ждут | ничего; общие только входы пакетов и тестовые данные |
| 6, затем 8–12: клиенты и проверка | после коммита `sections`, взятого в это дерево | шапку и каркас оболочки, карту экранов, правило вкладок, название вкладки, форму доступа, мост |

- Перед фазой 6 это дерево берёт коммит `sections`. Свои незакоммиченные правки фаз 1–5 и 7 на это время откладываются и ложатся поверх; пересечься могут только входы пакетов и тестовые данные. Фаза 7 в этот момент либо закончена, либо ещё не начата.
- Оба дерева создаются от коммита части `desktop`. Этого плана в git нет: исполнитель читает и отмечает его в основном дереве, по полному пути.
- Серверы двух деревьев не занимают одни и те же порты.
- Повторное чтение после возврата связи у обеих частей одно: событие `ready` общего потока.

### Ловушки

- `sections` ставит шапку страницы раздела второй строкой под вкладками. Страница проекта в Desktop — исключение, как беседа: название на вкладке, «Поделиться» и «⋯» в ряду вкладок.
- Смена сотрудника очищает хранилище окна Desktop, кроме черновиков (фаза 12 плана общей оболочки). Поэтому папка и настройки проекта лежат в профиле сотрудника, а не в хранилище окна.
- Список прошлых задач, их чтение, выбор задач раунда и ночной разбор берут один отбор. Повтор задачи, сведения для судьи и страница обучения идут своими путями, условие отбора до них само не доходит.

### Соседние документы

Перечень для пункта 7 фазы 12. Документ правит указанный агент, текст описывает только текущее состояние.

| Документ | Место | Что должно стоять | Владелец |
|---|---|---|---|
| [live-feed/design-server.md](../../live-feed/design-server.md) | KD-2 | перед отправкой события беседы проверяется корень (DD KD-4) | technical-designer |
| [chat-shell/uxrd.md](../../chat-shell/uxrd.md) | E-8, TH-07 и их строки в таблицах состояний, текстов и критериев | 404 на отправку даёт «Беседа не найдена», «Беседа удалена» — только у события `deleted` (DD KD-5) | ux-designer |
| [chat-shell/design-web-shell.md](../../chat-shell/design-web-shell.md) | AC-08.5e | то же (DD KD-5) | technical-designer-frontend |
| [agent-platform/design-web.md](../../agent-platform/design-web.md) | строка 295, 404 `THREAD_NOT_FOUND` | то же (DD KD-5) | technical-designer-frontend |
| [agent-platform/design-web.md](../../agent-platform/design-web.md) | строка 409, 404 `AGENT_NOT_FOUND` | клиент ещё и перечитывает открытый тред (DD KD-5) | technical-designer-frontend |
| [create-and-test/design-chat-web.md](../../create-and-test/design-chat-web.md) | строка 497, 404 во вкладке пробного запуска | клиент ещё и перечитывает тред (DD KD-5) | technical-designer-frontend |
| [create-and-test/design-trainer-dialog.md](../../create-and-test/design-trainer-dialog.md) | KD-8, строка 57 | незаконченный пробный запуск в закрытом треде не считается идущим | technical-designer |
| [create-and-test/design-test-run.md](../../create-and-test/design-test-run.md) | строка 39 | такой запуск не мешает старту обучения | technical-designer |
| [feed-widgets/design-web.md](../../feed-widgets/design-web.md) | строка 51 | панель есть и на странице проекта | technical-designer-frontend |
| [task-tracker/design-server.md](../../task-tracker/design-server.md) | строка 569, `conversations` | удалённые беседы есть, беседы закрытого проекта — нет | technical-designer |
| [self-learning/design-training.md](../../self-learning/design-training.md) | строки 29 и 438 | отбор прошлых задач учитывает проект; закрытая до повтора задача ведёт себя как удалённая | technical-designer |
| [self-learning/design-notepad.md](../../self-learning/design-notepad.md) | KD-6 | прошлые документы не включают запуски из закрытого треда | technical-designer |
| [trainer-optimizer/design-training.md](../../trainer-optimizer/design-training.md) | строки 107 и 460 | задача выходит из раунда и теряет текст и при закрытии проекта | technical-designer |
| [daily-learning/design-core.md](../../daily-learning/design-core.md) | строка 57 | отбор запусков учитывает проект у владельца запуска | technical-designer |
| [composer-context/design-server.md](../../composer-context/design-server.md) | Contract Definitions: «Ссылка упоминания», «Упоминание», «Отложенное сообщение» (`mentions`) | закрытое упоминание приходит как `{kind, id: null, title: null, text: null, fileId: null}`, ссылка отложенного сообщения — как `{kind, id: null}`, обе без `threadId` (DD KD-6) | technical-designer |
| [conversation-files/design-server.md](../../conversation-files/design-server.md) | строки 115, 619, 628, 629 и 651: вложение, список файлов, байты файла, `FILE_NOT_FOUND` | скрытого файла снимка нет в списке; чтение по адресу и вложение отвечают 404 `FILE_NOT_FOUND` и его владельцу (DD KD-6) | technical-designer |
| [history-organisation/design-server.md](../../history-organisation/design-server.md) | Contract Definitions: «Файл выгрузки» (`entries`, `files`) | сообщения идут с `context: null`, закрытые упоминания — без содержимого, скрытых файлов снимков нет (DD KD-6) | technical-designer |
| [history-organisation/design-server.md](../../history-organisation/design-server.md) | Contract Definitions: «Строка оглавления» (`files`) | имён скрытых файлов снимков нет (DD KD-6) | technical-designer |
| [schedules-search-memory/design-schedules.md](../../schedules-search-memory/design-schedules.md) | Contract Definitions: `ScheduleView.conversation`, `ScheduleRunView.conversationId` | у беседы закрытого проекта `conversation` — `{deleted: true, id: null, title: ""}`, `conversationId` прошлого запуска — `null` (DD KD-6) | technical-designer |
| [chat-scheduling/design-web.md](../../chat-scheduling/design-web.md) | строка 47, пункт «В беседу «{название}»» | беседа закрытого проекта показана как удалённая: этого пункта нет (DD KD-6) | technical-designer-frontend |
| [document-coediting/design-server.md](../../document-coediting/design-server.md) | Contract Definitions: `DocumentSummary.agentId` и абзац **Document** | в `Document` `agentId` равен `null`, пока проект беседы закрыт для владельца (DD KD-6) | technical-designer |
| [space/design-sharing.md](../../space/design-sharing.md) | строки 246 и 269, `threadId` | `null` — беседа удалена или её проект закрыт для владельца (DD §Тред закрытого проекта) | technical-designer |
