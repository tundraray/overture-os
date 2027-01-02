# Подсказки агенту — вопрос, инструкции, скиллы — Design Document — web

**Status:** Draft · **Date:** 2026-11-28 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions), [chat-forms design.md#contract-definitions](../chat-forms/design.md#contract-definitions) (форма вопроса и ответы формы)

## Snapshot

**Overview.** Часть `server` уже умеет задать вопрос карточкой, хранить две инструкции и держать скилл записью библиотеки; эта часть показывает всё это в вебе, опираясь на экраны, которые уже работают. Вопрос приходит в ленту так же, как любая карточка решения, и для него рядом с карточкой решения встаёт новая карточка вопроса. Она показывает форму вопроса — шаги с вариантами или полями и шаг «Проверка» перед отправкой; ту же карточку получает запрос данных от MCP-сервера. Рамку карточка берёт у общих частей карточек (`card-parts.tsx`), шапку ей даёт стопка ожидания, а в стопку её ставит реестр `FEED_WIDGETS` по виду карточки. Строка вызова `ask_user` в ленте после ответа становится квитанцией с ответами. Личная инструкция приходит в ленту главного чата так же — карточкой своего вида: новая карточка показывает текст, который предложил чат, и правит его тем же кодом правки, что задание глубокого агента. Счётчик знаков ей и разделу панели даёт одно новое поле инструкции; в панели оно само читает и пишет текст организации и держит несохранённые правки через уже готовую защиту ухода. Скилл — третий вид записи в тех же экранах библиотеки: редактор записи показывает поля скилла вместо полей агента, страница читателя — строки скилла. Поле «Скиллы» в редакторе агента и в окне глубокого агента — то же поле, что «Может запускать», с видом записи «скилл»; «Может запускать» остаётся как есть.

- **Не меняется**: карточка решения и её варианты, лоток очереди (он уже держит любую открытую карточку), состояние «Ждёт вас» в списке бесед.
- **Главный риск**: экран, до которого доходит скилл, назовёт его «глубоким агентом», если в его сообщении нет случая вида `skill` (KD-6).

### Key Decisions

#### KD-1: Карточка вопроса — отдельный компонент рядом с карточками решения, с шагами и полями формы; запрос MCP-сервера — её вариант

Реестр `FEED_WIDGETS` (`shell-slots.tsx`) по виду карточки выбирает компонент ожидания: `QuestionCard` для `agents.question` и `agents.elicitation`, `ActionCard` для вызова, `BriefCard` для брифа, `RecordCard` для записи и `StepsCard` для шагов. Карточка вопроса стоит в общей рамке `WaitingCard` из `card-parts.tsx`: шапку рамке даёт стопка ожидания, а тело и ряд действий — сама карточка. Строки источника она берёт у `OriginLabel`, отправку решения — у общего хука `useDecisionSend` (KD-8); фокус после ответа переносит стопка.

Тело карточки — форма из `content` ([chat-forms](../chat-forms/design.md) KD-1): от одного до четырёх шагов, каждый — вопрос с вариантами и полем «Другое» или группа полей по секциям. Ход по шагам и строки вариантов дают вендоренные элементы `question-flow` и `option-list`, а поля каждого вида рисуют общие компоненты полей формы ([chat-forms](../chat-forms/design.md) KD-3). Несколько шагов карточка показывает по одному, а после последнего — шаг «Проверка» со всеми ответами; «Ответить» на «Проверке» отправляет ответы всех шагов одним решением. Форма из одного шага отправляется прямо из него, и шаг полей с несколькими секциями показывает все поля сразу. Каждый шаг перед переходом проверяет общая функция проверки формы из `@overture-os/contracts` ([chat-forms](../chat-forms/design.md) KD-2): шаг с нарушением дальше не идёт, и нарушение стоит под своим полем.

Карточка `agents.elicitation` — та же `QuestionCard` с той же формой ([chat-forms](../chat-forms/design.md) KD-4). Её голова называет сервер и показывает его сообщение, а вместо «Пропустить» стоит «Не отправлять» — решение `approve: false`, после которого сервер получает `decline`.

Отвергнуто: новая ветка внутри карточек решения — тело вопроса не делит с другими видами ничего, кроме рамки. Отвергнута и общая база для всех карточек: у неё был бы один новый потребитель. Отдельная карточка запроса сервера отвергнута: тело, проверка и отправка у неё те же, отличаются только голова и кнопка отказа.

#### KD-2: Строка вызова `ask_user` ждёт, пока открыта карточка, а после ответа становится квитанцией

Пока карточка вопроса открыта, лента рисует строку вызова `ask_user` в состоянии ожидания (у части вызова есть `approval` без ответа, [feed-widgets](../feed-widgets/design-web.md) KD-8), а сама карточка стоит в стопке ожидания над полем ввода. Закрытая карточка уходит из стопки, и итог показывает квитанция — строка вызова `ask_user` с ответами ([chat-forms](../chat-forms/design.md) FR-03). Её рисует запись `FEED_WIDGETS` `ask_user` класса `row`: форму она берёт из аргументов вызова, а ответы — из закрытого решения с тем же `callId` в `view.decisions`. Свёрнутая квитанция показывает ответы одной строкой, раскрытая — пары «вопрос или подпись поля — ответ». После пропуска квитанция говорит, что вопрос пропущен, после остановки агента — что ответ не понадобился. Без карточки (вызов отклонён, ответить некому) запись отдаёт вызов общей строке, и та показывает исход вызова (UXRD KD-2, QC-04).

#### KD-3: Ожидание сотрудника — один статус «Ждёт вас»; меняется только его текст

Агент, который ждёт подтверждения или ответа на `ask_user`, имеет статус контракта `awaiting_confirmation`, и веб показывает его везде одним словом (UXRD KD-4, MC-5). Поэтому меняется одна строка `awaiting_confirmation` каталога `agents` — на «Ждёт вас» в ru и в en. Выводить из открытых карточек отдельный статус не нужно: слово одно для обоих случаев.

#### KD-4: Поле инструкции — часть раздела организации и часть карточки личной инструкции; несохранённое в панели держит `leaveGuard` новым видом предмета

Поле организации — часть раздела панели `instructions` (`InstructionsSection` в Web). Текст раздел читает при монтировании хуком `useResource` ([shell-route.md](../../code-system/patterns/shell-route.md)), а после сохранения берёт текст из ответа `PUT`. Ошибку формы и предупреждение он показывает готовыми `FormError` и `FormWarning`, поле — `Textarea` с ошибкой поля, как у `AdminTextField`. Счётчик считает длину строки так же, как схема `contracts`, из которой берётся предел, поэтому счётчик и сервер не расходятся.

Карточка личной инструкции рисует свой вариант поля — только текст или поле и счётчик (instruction-field.stories.tsx, Variants). Текст, черновик и ошибку поля держит сама карточка (KD-8), а чтения, ряда сохранения и `leaveGuard` у неё нет. Счётчик `Counter` у раздела и у карточки общий, иначе счёт знаков и слова «Осталось» и «Больше предела» разошлись бы в двух местах.

`AdminForm` отвергнута: после сохранения она показывает уведомление и переводит фокус на заголовок страницы, а у неё нет состояния «Изменено», «Отменить правки» и защиты ухода. Спецификация поля требует обратного: «Сохранено» в ряду на 4 s и фокус на «Сохранить» (instruction-field.stories.tsx, States). Защита ухода — это `leaveGuard`, которым уже пользуются редактор записи и уровни доступа: он спрашивает при ссылке, «Назад» и закрытии вкладки. Предмет удержания получает третий вид, «инструкция» с заголовком секции, и диалог показывает для него текст MC-9.

#### KD-5: Скилл открывается тем же `RecordEditor`, у которого поля скилла стоят вместо полей агента

Путь сохранения редактора от вида не зависит: создание, сохранение с версией, конфликт с «Сохранить мои правки» и «Взять сохранённое», передача «Сохранено» новой странице и `leaveGuard`. От вида зависят только поля, проверка перед отправкой и действия чата. Поэтому форма редактора (`useRecordForm`) хранит определение агента или скилла, `definitionOf` и `changedFields` получают ветку скилла с полем «Шаги», а `agentOf` пропускает оба вида. Тело формы показывает поля скилла (имя, «Когда применять», «Шаги» со счётчиками), проверку берёт по виду. У скилла нет «Использовать в чате», а под шапкой сохранённого скилла стоит подсказка MC-11 вместо подсказки запуска.

Отдельный редактор скилла отвергнут: он повторил бы около ста строк сохранения и конфликта, а отличие — один блок полей. Общий редактор с параметрами для каждого вида отвергнут тоже: вид у записи один на всю жизнь, и одной ветки по нему достаточно.

#### KD-6: Слово вида — случай `skill` в каждом сообщении, до экрана которого доходит скилл; запуск исключает `canUseInChat`

Около 45 сообщений в каждом языке выбирают слово вида ICU-конструкцией `select` со случаями `agent` и `other`, где `other` — глубокий агент. Без нового случая скилл молча назвался бы глубоким агентом. Сообщения не ссылаются друг на друга, поэтому каждое, до экрана которого доходит скилл, получает случай `skill`. Это строка и меню библиотеки, таблицы панели, редактор и его уведомления, страница читателя, «Поделиться», копия, удаление и ошибки сохранения и доступа. Сообщения о запуске, чате, ходе и вкладке сабагента скилл не видит: он не запускается (часть `server`, KD-5), и они остаются как есть. `RECORD_KIND_ICON` получает свиток: тип отображения требует значение для каждого вида.

`canUseInChat` получает вид записи и отвечает «нет» для скилла. Через неё одну скилл уходит из «Использовать в чате» строки и редактора, из меню «+» поля ввода, из списка `@` и из выбора записи расписания. Общее слово вида, подставляемое значением в каждое сообщение, отвергнуто: это переписало бы все 45 сообщений, а не только те, что видят скилл.

#### KD-7: Поле «Скиллы» — `AgentsField` с видом записи; скрытые скиллы — по `connectedSkills` против списка библиотеки

`AgentsField` уже делает то, что требуют AC-13.1 и AC-13.2: ищет по записям, которые автор видит в `libraryIndex`, показывает выбранные чипами подписи записи и оставляет до удаления выбранную запись, которой в списке больше нет. Поле получает вид записи, который выбирает кандидатов, подписи и текст чипа недоступной записи («скилл недоступен»); виды `agent` и `skill` — два реальных потребителя. Описаний в списке нет. Предел в 20 скиллов проверяется перед отправкой ошибкой поля, как остальные поля, с текстом MC-14 ([skill-picker.stories.tsx](../../../apps/storybook/src/library/skill-picker.stories.tsx)). Глубокий агент формы не имеет, поэтому у владельца на его карточке под строкой «Скиллы» стоит «Изменить»: окно с тем же полем сохраняет список через `saveContent` карточки, как другие её поля (SP-02).

Строка «Скиллы» на странице агента и в карточке глубокого агента строится из `connectedSkills` ответа чтения. Скилл виден смотрящему, когда он есть в `libraryIndex`: тогда имя — ссылка на его страницу, иначе имя и описание без ссылки (AC-06.7). Тем же сравнением окно копии называет скиллы, которые копия потеряет, рядом с выпавшими системами, а уведомление после копии называет `removedSkills` ответа по именам из `connectedSkills` (AC-06.8). Строка библиотеки несёт только сводку без `connectedSkills`, поэтому копия агента или глубокого агента, начатая со строки, сначала читает запись (`GET /api/library/:id`), как планирование копии уже читает запись компании.

#### KD-8: Карточка личной инструкции — свой файл рядом с `QuestionCard`; правку и отправку она берёт из `card-parts.tsx` общими хуками

Реестр `FEED_WIDGETS` по виду `identity.instructions` ставит в стопку ожидания `InstructionsCard` из её собственного файла, как `QuestionCard` по виду `agents.question` (KD-1); ветка внутри карточек решения отвергнута по той же причине. Она стоит в той же рамке `WaitingCard`, берёт строку ошибки `ErrorLine` и кнопки `ApprovalButton`. Карточка показывает `content.text` в поле инструкции; после решения она уходит из стопки, а чем кончилось сохранение, показывает строка вызова в ленте.

В `card-parts.tsx` живут два общих хука, у каждого больше одного потребителя:

- **Правка карточки** — `useCardEdit`: черновик любого вида (`null` вне «Правки»), «Изменить» с фокусом в поле, «Отмена» и Esc с фокусом обратно на «Изменить». Проверку черновика каждая карточка делает сама: пустой вопрос у брифа, предел у инструкции. Потребители — бриф и карточка инструкции. Хук, который знает поля брифа, пришлось бы копировать в каждую карточку вместе с фокусом и Esc.
- **Отправка решения** — `useDecisionSend`: нажатая кнопка и флаг сбоя. Потребители — карточки решения, `QuestionCard` и карточка инструкции; без общего хука получились бы три копии двух состояний.

Поля брифа, его заголовок, строка самообучения и сборка аргументов брифа остаются в `BriefCard`.

Строку вызова `set_personal_instructions` лента рисует как любой вызов: пока карточка открыта, строка ждёт и стоит под цепочкой хода, а после решения показывает исход — успех, `rejected`, `invalid_arguments` у длинного текста или `refused` в ходе расписания.

## Terms

- **`FEED_WIDGETS`** — реестр виджетов ленты в `shell-slots.tsx`: по виду карточки решения даёт компонент стопки ожидания.
- **`libraryIndex`** — стор оболочки со списком библиотеки сотрудника (`GET /api/library`): все записи, которые он видит.
- **`leaveGuard`** — служба оболочки, которая держит несохранённые правки экрана и спрашивает перед уходом.
- **Предмет удержания** — то, что `leaveGuard` называет в вопросе: запись по имени, уровни доступа по числу правок, секция инструкции по заголовку.

## Part

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md) (записи библиотеки и видимость), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (тексты через каталоги next-intl), [ADR-0021](../../adr/ADR-0021-deep-agent-record-kind.md) (виды записей).

**Out of scope**

- Вариант «Правка» строки «Скиллы» с метками «новый» и «Убрано»: чат не правит скиллы агента (часть `server`, KD-5), обучение их не меняет, поэтому карточка правки записи и сравнение обучения скиллов не показывают.
- Вызов скилла из поля сообщения — PRD, Won't Have.
- Подсказка поля ввода вкладки сабагента: её текст при ожидании совпадает с текстом при работе.

**Constraints**

- Контракт `server` и форма с ответами формы из [chat-forms](../chat-forms/design.md#contract-definitions) берутся как есть: «Пропустить» — решение `approve: true` без `answers`, а `approve: false` карточка шлёт только кнопкой «Не отправлять» запроса сервера.
- Пределы длины — константы схем `contracts`; веб их не повторяет, а импортирует.
- Тексты en и ru под одинаковыми ключами, в областях их экранов ([interface-text.md](../../code-system/patterns/interface-text.md)); подписи `ask_user`, `read_skill` и `set_personal_instructions` («Личная инструкция») в строке вызова — в `tools.json`, как у остальных встроенных инструментов.
- Без обратной совместимости: раздел панели «Агенты и глубокие агенты» переименовывается в «Библиотеку» на месте.

## Building-block Inventory

Follows the [code system](../../code-system/README.md). Искали в `features/agents`, `features/library`, `features/account`, `features/admin` и `elements` карточку с вопросами, длинное поле со счётчиком и выбор записей.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `QuestionCard` | — | new | у карточки решения тело — одно действие с кнопками, формы с шагами и полями нет нигде; шаги — на вендоренных `question-flow` и `option-list`, поля — общие компоненты полей формы ([chat-forms](../chat-forms/design.md) KD-3) (KD-1) |
| `InstructionsCard` | — | new | тело — одно поле со счётчиком, которого нет ни у одной карточки решения (KD-8) |
| правка и отправка в `card-parts.tsx` | — | extended | `useCardEdit` и `useDecisionSend` — общие хуки карточек (KD-8) |
| поле инструкции в разделе организации | [shell-route.md](../../code-system/patterns/shell-route.md) | new | `AdminForm` не держит «Изменено» и уход, а `TextField` редактора записи считает «N / предел» и закрыт в своём файле (KD-4) |
| раздел панели `instructions` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | новый id раздела без страниц записей |
| адрес `/library/new/skill` и `/admin/library/new/skill` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | новая страница записи по виду |
| `adminApi`, `libraryApi` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | маршрут инструкции организации; вид `skill` и `answers` приходят из схем `contracts` |
| каталоги текста | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | MC-1 – MC-16 UXRD, случаи `skill` (KD-6) |

## Acceptance Criteria

### FR-09: Карточка вопроса

- From the PRD: AC-09.1, AC-09.2, AC-09.3.
- Форму из нескольких шагов карточка показывает по одному шагу, затем шаг «Проверка» со всеми ответами; «Ответить» на «Проверке» отправляет одно решение с ответами всех шагов. Форма из одного шага отправляется из него, а все поля шага с секциями стоят сразу (chat-forms AC-01.2, AC-02.1).
- Ответы уходят ответами формы: значения по `id` шага или поля и текст «Другое» по `id` шага; поле без ответа — `null`. «Пропустить» отправляет решение без `answers` (DC-1).
- Шаг с пустым обязательным полем или значением вне пределов дальше не идёт, и нарушение стоит под полем. 400 `VALIDATION_FAILED` сервера карточка показывает так же: нарушения под полями по `id`, карточка открыта с введённым (chat-forms AC-01.4).
- Ответ не ушёл из-за связи: карточка открыта с введённым во всех шагах и показывает строку ошибки MC-3 (DC-2).
- Карточка, закрытая в другой копии или вкладке, после перечитывания уходит из стопки без строки ошибки (DC-3).
- Карточка запроса сервера `agents.elicitation` называет сервер и его сообщение и вместо «Пропустить» показывает «Не отправлять», которое шлёт `approve: false` (chat-forms AC-04.1, AC-04.3).
- Пока карточка открыта, строка вызова `ask_user` в ленте ждёт. После ответа строка — квитанция: свёрнутая показывает ответы одной строкой, раскрытая — пары «вопрос или подпись поля — ответ»; после пропуска — что вопрос пропущен, после остановки агента — что ответ не понадобился (chat-forms AC-03.1, AC-03.2). При отказе вызова и когда ответить некому стоит общая строка «Вопрос пользователю» с исходом (DC-4).
- «К запросу» лотка и «Ждёт вас» «Обзора» ведут к карточке вопроса, как к карточке решения; имя агента в дереве открывает его вкладку, где та же карточка стоит в стопке (DC-6).

### FR-10: Карточка личной инструкции

- From the PRD: AC-10.1, AC-10.2.
- «Сохранить с правками» с текстом длиннее предела решения не отправляет: счётчик и ошибка поля называют, на сколько сократить, фокус в поле, карточка остаётся в «Правке» (DC-7).
- «Сохранить» отправляет `approve: true` с `args: {text}` — текстом карточки или правки; «Отклонить» — `approve: false`. 400 `INVALID_ARGUMENTS` или сбой связи: карточка остаётся открытой с введённым текстом и строкой ошибки (DC-12).
- Пока карточка ждёт, отклонена или сохранила текст, строки вызова нет; строка «Личная инструкция» видна без карточки — длинный текст от чата или ход расписания — и при итоге «Не сохранено» (DC-13).

### FR-11: Инструкция организации в панели

- From the PRD: AC-11.1 — раздел стоит только в панели, которую `AdminGate` уже не открывает сотруднику без права администратора.
- Текст длиннее предела не отправляется: счётчик и ошибка поля называют, на сколько сократить (DC-14).
- Уход из раздела ссылкой, «Назад» или закрытием вкладки при несохранённых правках спрашивает «Уйти без сохранения?» (DC-8).

### FR-12: Скиллы в библиотеке

- From the PRD: AC-12.1.
- Скилла нет в «Использовать в чате», в меню «+» поля ввода, в списке `@` и в выборе записи расписания (DC-9).
- Строка, редактор, уведомления, «Поделиться», копия и удаление называют вид словом «скилл» (DC-10).

### FR-13: Выбор скиллов в редакторе агента

- From the PRD: AC-13.1, AC-13.2.
- Страница агента показывает скилл, которого смотрящий не видит, именем и описанием без ссылки, а окно копии называет такие скиллы (AC-06.7, AC-06.8 части `server`; DC-11).

## Design

### Architecture (C1–C4)

Акторы и внешние системы не меняются, поэтому C1 не нарисован.

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — подсказки агенту, web"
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
    @keyframes lit_wc2{0%,45%{stroke:#991b1b;stroke-width:6px}50%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_wc2{0%,45%{stroke:#1d4ed8;stroke-width:6px}50%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник или администратор"])
    subgraph aos["Overture OS"]
        web["web<br/>экраны"]
        api["api<br/>контракт server"]
    end
    entry --> web
    web e1@-->|"ответ, текст, скилл"| api
    api e2@-->|"карточки и записи"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_wc2 2.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_wc2 2.4s linear 1.2s infinite
    class entry entry
    class web changed
    class api unchanged
    class e1 w1
    class e2 r2
    style aos fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Веб зовёт только маршруты, которые описывает часть `server`; новых связей между контейнерами нет. Карточки вопросов веб читает в том же ответе беседы, что и карточки решений, а о новой карточке узнаёт из того же потока событий.

#### C3 · Components: web

**web — решение на карточке вопроса или личной инструкции**

```mermaid
---
title: "C3 · Components — web, карточки вопроса и инструкции"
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
    @keyframes lit_wq{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_wq{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Ответить» или «Сохранить»"])
    subgraph webbox["web"]
        card["1 · QuestionCard<br/>или карточка инструкции"]
        store["2 · стор ленты<br/>решение и перечитывание"]
        feed["3 · сборка ленты<br/>settledFeed, waitingDecisions"]
        part["4 · стопка ожидания<br/>FEED_WIDGETS по виду"]
    end
    api["api"]
    entry --> card
    card e1@-->|"answers или args"| store
    store e2@-->|"POST решения"| api
    api e3@-->|"беседа заново"| store
    store e4@-->|"view"| feed
    feed e5@-->|"ждущие карточки"| part
    part e6@-->|"карточка по виду"| card
    part ~~~ api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_wq 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_wq 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_wq 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_wq 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_wq 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_wq 7.2s linear 6s infinite
    class entry entry
    class card new
    class store,feed,part changed
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

`QuestionCard` держит текущий шаг и введённое во всех шагах в своём состоянии, проверяет шаг общей функцией проверки формы и отправляет решение через `decide` стора ленты, как карточка решения; из стопки карточка уходит только по перечитанной карточке, а не по нажатой кнопке. Стор ленты объявляет каждую новую карточку вопроса своей фразой MC-5, по одной на карточку, и тогда, когда за одно перечитывание открылось несколько: общая фраза с числом карточек скрыла бы, кто спрашивает (UXRD, Accessibility). Остальные карточки объявляются своими фразами. Стопка ожидания берёт карточку из `view.decisions` функцией `waitingDecisions`, как любую открытую карточку, а строку её вызова строит `settledFeed` по решению этого вызова: пока карточка открыта, строка ждёт, после ответа становится квитанцией (KD-2). «К запросу» лотка и «Ждёт вас» «Обзора» называют карточку по `decisionId`, а стопка раскрывает её и переводит фокус на её голову: лоток берёт самую раннюю открытую карточку, «Обзор» — ту, чью строку нажали, какого бы вида она ни была. Та же часть ленты стоит во вкладке спросившего агента, поэтому копия в его истории получается без отдельного кода (QC-03).

Карточка личной инструкции идёт тем же путём: `decide` с `args: {text}` или отказом, итог — из перечитанной карточки (KD-8). Она стоит только в ленте главного чата: инструмент есть только у корня беседы.

**web — инструкция организации**

```mermaid
---
title: "C3 · Components — web, инструкция организации"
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
    @keyframes lit_wi{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_wi{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Сохранить» в разделе"])
    subgraph webbox["web"]
        page["AdminScreen<br/>раздел instructions"]
        field["1 · InstructionsSection<br/>текст, счётчик, сохранение"]
        area["2 · adminApi"]
        guard["leaveGuard<br/>держит несохранённое"]
    end
    api["api"]
    entry --> field
    page --> field
    field -->|"есть правки"| guard
    field e1@-->|"текст"| area
    area e2@-->|"PUT инструкции"| api
    api e3@-->|"сохранённый текст"| area
    area e4@-->|"текст"| field
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_wi 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_wi 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_wi 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_wi 4.8s linear 3.6s infinite
    class entry entry
    class field new
    class page,area,guard changed
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Панель получает раздел `instructions` после «Библиотеки»: id в списке разделов `shell-route.ts` без страниц записей, иконку в `admin-sidebar-nav.tsx`, ветку в `AdminScreen` и тексты `admin.section.instructions`. В разделе стоит поле в варианте «Организация» с функциями `adminApi` и предупреждением MC-7. Пока чтение идёт или упало, поле показывает скелетон или ошибку с «Повторить» только в своей секции; пустого поля до ответа нет (instruction-field.stories.tsx, States).

**web — скилл в библиотеке и у агента**

```mermaid
---
title: "C3 · Components — web, скилл"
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
    @keyframes lit_ws{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ws{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ автор сохраняет скилл или агента"])
    subgraph webbox["web"]
        recpage["RecordPage<br/>свой в редактор, чужой на просмотр"]
        editor["1 · RecordEditor<br/>поля скилла или агента"]
        lapi["2 · libraryApi"]
        index["3 · libraryIndex<br/>список библиотеки"]
        picker["4 · AgentsField<br/>вид agent или skill"]
        view["5 · DefinitionView<br/>строки скилла, «Скиллы»"]
    end
    api["api"]
    entry --> recpage
    recpage --> editor
    recpage --> view
    editor e1@-->|"определение"| lapi
    lapi e2@-->|"POST или PUT записи"| api
    api e3@-->|"новая версия"| lapi
    lapi e4@-->|"запись"| editor
    index e5@-->|"GET /api/library"| api
    api e6@-->|"список"| index
    index e7@-->|"скиллы на выбор"| picker
    index e8@-->|"виден ли скилл"| view
    picker ~~~ api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ws 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ws 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_ws 9.6s linear 8.4s infinite
    class entry entry
    class recpage,editor,picker,view changed
    class lapi,index,api unchanged
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    style webbox fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

- `RecordPage` открывает свой скилл в `RecordEditor`, как агента, а чужой — на просмотр; глубокий агент идёт на свою карточку. Адрес `/library/new/skill` открывает редактор с пустым скиллом, и меню «Создать» получает пункт «Новый скилл» (MC-10); в панели «Создать» на «Системных» предлагает агента и скилл.
- `DefinitionView` показывает у скилла «Когда применять» строкой и «Шаги» длинным текстом с раскрытием, как промпт агента, а у агента и глубокого агента — строку «Скиллы» после «Системы» (KD-7). Текст скилла выводится как текст, с переносами строк, без разметки.
- `AgentsField` с видом `skill` стоит в редакторе агента сразу после «Системы», не под «Дополнительно» (UXRD KD-7).
- `libraryIndex` перечитывается после каждого сохранения, как сейчас, поэтому новый скилл сразу появляется в поиске поля «Скиллы».

### Runtime Flows

#### Flow 1: Ответ на карточку вопроса

**Starts when:** сотрудник нажал «Ответить» на «Проверке» или в форме из одного шага, «Пропустить» или «Не отправлять» на открытой карточке, for AC-09.1, AC-09.2, AC-09.3

```mermaid
---
title: "Flow 1 · ответ на карточку вопроса"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.1%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.1%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_wf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_wf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_wf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    participant Emp as сотрудник
    box web
        participant Card as QuestionCard
        participant Store as стор ленты
    end
    participant Api as api
    Emp->>Card: проходит шаги, «Ответить» на «Проверке»
    Card->>Store: approve и answers по id шагов и полей
    Store->>Api: POST /api/decisions/:decisionId
    alt 400 VALIDATION_FAILED или нет связи
        Api-->>Store: отказ
        Store-->>Card: нарушения под полями или ошибка, введённое остаётся
    else resolved или already_resolved
        Api-->>Store: outcome
        Store->>Api: перечитать беседу
        Api-->>Store: карточка resolved с answers
        Store-->>Card: карточка уходит из стопки, квитанция в ленте
    end
```

«Пропустить» идёт тем же путём без `answers`, а «Не отправлять» запроса сервера — с `approve: false`. Итог показывает квитанция в ленте по перечитанной карточке (KD-2): `resolution` с `answers` — ответы, без них — «вопрос пропущен», `cancelled` — «ответ не понадобился». Введённое не сохраняется нигде, кроме состояния карточки, поэтому после перезагрузки карточка снова пуста и начинает с первого шага. Ответ в другой копии приходит в эту ленту перечитыванием по потоку событий, и карточка уходит из стопки без строки ошибки.

#### Flow 2: Сохранение инструкции организации

**Starts when:** администратор нажал «Сохранить» или Ctrl+S в разделе «Инструкция для агентов», for AC-11.1

```mermaid
---
title: "Flow 2 · сохранение инструкции организации"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf2{0%,12.85%{stroke:#991b1b;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf2{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf2 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_wf2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_wf2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_wf2 8.4s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant Emp as администратор
    box web
        participant Field as InstructionsSection
    end
    participant Api as api
    Emp->>Field: «Сохранить»
    alt текст длиннее предела
        Field-->>Emp: ошибка поля, запрос не ушёл
    else в пределе
        Field->>Api: PUT инструкции
        alt 400, 403 или нет связи
            Api-->>Field: отказ
            Field-->>Emp: ошибка формы, текст остаётся
        else сохранено
            Api-->>Field: сохранённый текст
            Field-->>Emp: «Сохранено», правки отпущены
        end
    end
```

Сохранённый текст из ответа становится основой сравнения, и `leaveGuard` отпускает секцию. Стёртый и сохранённый текст — пустая инструкция (AC-03.2 части `server`).

#### Flow 3: Сохранение агента со скиллами

**Starts when:** автор нажал «Сохранить» в редакторе агента или в окне скиллов глубокого агента, for AC-13.1, AC-13.2

```mermaid
---
title: "Flow 3 · сохранение агента со скиллами"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf3{0%,15%{stroke:#991b1b;stroke-width:6px}16.7%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf3{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.7%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf3 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_wf3 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_wf3 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_wf3 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_wf3 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf3 7.2s linear 6s infinite}
---
sequenceDiagram
    participant Emp as автор
    box web
        participant Ed as RecordEditor
    end
    participant Api as api
    Emp->>Ed: добавил скилл в «Скиллы», «Сохранить»
    Ed->>Api: PUT /api/library/:id со skills
    alt 422 RECORD_REJECTED skill_not_visible
        Api-->>Ed: отказ с путём skills
        Ed-->>Emp: ошибка у поля «Скиллы»
    else сохранено
        Api-->>Ed: новая версия с connectedSkills
        Ed-->>Emp: «Сохранено», скиллы на странице
    end
```

Отказ `skill_not_visible` возможен, только если автор скилла сузил аудиторию между чтением списка и сохранением: поиск поля предлагает лишь видимые скиллы. Веб показывает его у поля «Скиллы» тем же запасным текстом, что `agent_not_visible` у поля «Может запускать». Окно глубокого агента сохраняет через `saveContent` и при успехе закрывается с уведомлением «Скиллы сохранены» (MC-16).

#### Flow 4: Решение на карточке личной инструкции

**Starts when:** сотрудник нажал «Сохранить с правками» на карточке личной инструкции в «Правке», for AC-10.1

```mermaid
---
title: "Flow 4 · решение на карточке личной инструкции"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_wf4{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_wf4{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_wf4 12s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_wf4 12s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_wf4 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_wf4 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_wf4 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_wf4 12s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_wf4 12s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_wf4 12s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_wf4 12s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_wf4 12s linear 10.8s infinite}
---
sequenceDiagram
    participant Emp as сотрудник
    box web
        participant Card as карточка инструкции
        participant Store as стор ленты
    end
    participant Api as api
    Emp->>Card: «Сохранить с правками»
    alt текст длиннее предела
        Card-->>Emp: ошибка поля, запрос не ушёл
    else в пределе
        Card->>Store: approve и args с текстом
        Store->>Api: POST /api/decisions/:decisionId
        alt 400 INVALID_ARGUMENTS или нет связи
            Api-->>Store: отказ
            Store-->>Card: ошибка, «Правка» с текстом
        else resolved или already_resolved
            Api-->>Store: outcome
            Store->>Api: перечитать беседу
            Api-->>Store: карточка resolved с args
            Store-->>Card: итог «Сохранено» с текстом
        end
    end
```

«Сохранить» без правки идёт тем же путём с текстом, который предложил чат, «Отклонить» — с `approve: false` и итогом «Отклонено». Черновик живёт только в состоянии карточки, пока она в «Правке», как у брифа. Если вызов после подтверждения закончился не `success`, «Сохранено» сменяется на «Не сохранено» с причиной (KD-8).

### Contract Definitions

Часть не отдаёт контрактов другим частям. Она берёт [контракт `server`](./design-server.md#contract-definitions) и форму с ответами формы [chat-forms](../chat-forms/design.md#contract-definitions) как есть; ниже — как веб показывает каждый ответ.

- **`POST /api/decisions/:decisionId`** на карточке вопроса — `approve: true` с ответами формы в `answers` или без них; на карточке `agents.elicitation` ещё `approve: false` от «Не отправлять». `resolved` и `already_resolved` ведут к перечитыванию: карточка уходит из стопки, строка вызова становится квитанцией. 400 `VALIDATION_FAILED` — нарушения под своими полями по `id`; сбой связи — строка ошибки MC-3. В обоих случаях введённое остаётся.
- **`POST /api/decisions/:decisionId`** на карточке `identity.instructions` — `approve: true` с `args: {text}` или `approve: false`. 400 `INVALID_ARGUMENTS` и сбой связи — строка ошибки, карточка открыта с введённым текстом. Карточка показывает `content.text`; итог сохранения — на строке вызова. Предел счётчика — константа 4 000 знаков из `contracts`.
- **`GET` и `PUT /api/admin/instructions`** — ошибка чтения — состояние «Ошибка загрузки» с «Повторить»; отказ записи — ошибка формы MC-8 с причиной или «нет связи с сервером». 403 на маршрутах панели виден только сотруднику, у которого отняли право при открытой панели, и показывается той же ошибкой формы.
- **Записи вида `skill`** в `/api/library` и `/api/admin/library` — отказы сохранения показывает редактор записи: пустые и длинные поля — у своих полей (MC-12), занятое имя — MC-12, `skill_not_visible` — у поля «Скиллы».
- **`connectedSkills`** — строка «Скиллы» страницы и карточки и имена в окне копии (KD-7). **`removedSkills`** — имена в уведомлении после копии.

### State Transitions and Invariants

```mermaid
---
title: "Состояния карточки вопроса"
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
    [*] --> Шаг
    Шаг --> Шаг: следующий шаг, шаг прошёл проверку
    Шаг --> Проверка: последний из нескольких шагов прошёл проверку
    Шаг --> Отправка: «Ответить» в форме из одного шага
    Проверка --> Отправка: «Ответить»
    Шаг --> Отправка: «Пропустить» или «Не отправлять»
    Отправка --> Ошибка: отказ или нет связи
    Ошибка --> Отправка: повтор
    Отправка --> Закрыта: перечитана закрытой
    Шаг --> Закрыта: ответ в другой копии или агента остановили
    Проверка --> Закрыта: ответ в другой копии или агента остановили
    Закрыта --> [*]
```

**Invariants**

1. Карточка уходит из стопки только по перечитанной карточке сервера, никогда по нажатой кнопке; итог показывает квитанция в ленте.
2. Введённое во всех шагах живёт только в состоянии карточки; отказ сервера его не трогает, а перезагрузка теряет.
3. Шаг с нарушением общей проверки формы не пропускает дальше, а «Проверка» не отправляет ответ с нарушением.
4. Закрытая карточка не меняется и не шлёт решений.

## Test Strategy

Тесты — только там, где ошибка испортит данные, которые получает модель, или откроет запуск скилла.

- **Ответы карточки** — чистое преобразование введённого в ответы формы: один и несколько вариантов шага с вариантами, «Другое» вместо варианта, поле каждого вида и поле без ответа как `null`; covers AC-09.2 и через сервер AC-01.1 – AC-01.3. Саму проверку ответа держит тест общей функции в `@overture-os/contracts` ([chat-forms](../chat-forms/design.md)).
- **Строка вызова `ask_user`** — при открытой карточке строка ждёт, без карточки показывает исход; таблица случаев в тесте `settledFeed`. Квитанцию проверяет [chat-forms](../chat-forms/design.md) (FR-03).
- **`canUseInChat`** — для скилла «нет»; строка в таблице существующего теста правил.
- **Поле инструкции** — текст длиннее предела не уходит, а несохранённые правки держит `leaveGuard`.
- **Карточка личной инструкции** — «Сохранить с правками» отправляет `args: {text}` с правленым текстом, а за пределом не отправляет ничего; covers AC-10.1 и через сервер AC-04.6.

Тесты, которые перечисляют разделы панели, виды записей и адреса библиотеки, обновляются вместе с кодом.

### Проверка в браузере

jsdom не показывает раскладку, фокус и уход со страницы, поэтому экраны проверяют на `next build && next start` против настоящего API по навыку `browser-check`, на 360 px, 768 px и 1280 px в обоих режимах.

| Сценарий | Шаги | Что должно быть видно |
|---|---|---|
| Вопрос чата | Попросить чат о неоднозначном отчёте; пройти шаги вариантом и «Другое», на «Проверке» «Ответить» | Карточка «Ждёт вас», строка вызова ждёт; шаги по одному, затем «Проверка» со всеми ответами; после ответа карточка уходит из стопки, строка вызова — квитанция с ответами; в Network одно `POST /api/decisions/…` с `answers` |
| Форма с полями | Попросить чат собрать данные формой; оставить обязательное поле пустым, затем заполнить и отправить | Поле каждого вида с подписью и значением по умолчанию; с пустым обязательным полем шаг не идёт дальше, нарушение под полем, запроса нет |
| Два вопроса сабагентов | Запустить глубокий агент, чьи сабагенты спрашивают; ответить на одну карточку | Две карточки с именами сабагентов; вторая открыта; в плашке агентов и в сайдбаре «Ждёт вас» |
| Пропуск и другая копия | Пропустить карточку; другую ответить во вкладке сабагента | Квитанция «вопрос пропущен»; в беседе карточка уходит из стопки без строки ошибки |
| Ответить некому | Ход расписания, где агент спрашивает | Карточки нет, строка «Вопрос пользователю» с ответом платформы |
| Личная инструкция | Написать чату «отвечай коротко и по-русски»; «Изменить», ввести текст больше предела, затем в пределе, «Сохранить с правками»; снова попросить и «Отклонить» | Карточка с текстом и счётчиком, строки вызова нет; за пределом ошибка поля и запроса нет; итог «Сохранено» с правкой, в Network одно `POST /api/decisions/…` с `args.text`; новая карточка и итог «Отклонено» |
| Инструкция без карточки | Ход расписания, где чат меняет инструкцию | Карточки нет, строка «Личная инструкция» с отказом |
| Инструкция организации | Ввести текст больше предела, затем в пределе; уйти ссылкой, «Назад», закрыть вкладку | Счётчик за пределом, запроса нет; «Сохранено» в ряду; вопрос «Уйти без сохранения?» в каждом случае |
| Раздел панели | Открыть панель администратором и сотрудником | Раздел седьмым после «Библиотеки», фокус на заголовке; сотрудник панели не видит |
| Слово вида | Создать, поделиться, скопировать и удалить скилл; открыть таблицу панели | Везде «скилл», нигде «глубокий агент»; нет «Использовать в чате», скилла нет в «+», `@` и расписании |
| Скиллы агента | Подключить два скилла и сохранить; открыть агента вторым сотрудником без доступа к личному скиллу | Новая версия, оба скилла на странице; у второго — имя и описание без ссылки; окно копии называет скилл |

## Security Considerations

- **Authentication & Authorization**: новых маршрутов веб не вводит. Раздел инструкции организации стоит в панели, которую уже закрывает `AdminGate`; личный текст веб видит только в карточке беседы самого сотрудника и пишет только её решением.
- **Input Validation**: вопросы, варианты, подписи и подсказки полей, сообщение MCP-сервера, имена и тексты скиллов пишут модель, сервер и коллеги, поэтому веб выводит их как текст, без разметки и HTML. Длину инструкции и полей скилла веб проверяет по константам `contracts`, но решает сервер.
- **Sensitive Data Handling**: лог веба не пишет текст инструкций, ответов карточки и скиллов — только id карточки, вид и исход запроса.

## Risks and Mitigation

- **Скилл назван «глубоким агентом» на экране, где сообщение без случая `skill`** — среднее влияние, ошибка видна только глазами. Список экранов в KD-6 и строка «Слово вида» проверки в браузере.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-28 | Первая версия |
| 1.1 | 2026-11-28 | PRD v1.2, UXRD v1.1, `server` v1.2: личная инструкция — карточка `identity.instructions` в ленте главного чата на общих хуках правки и отправки (KD-8, Flow 4); секция на «Мой доступ» и маршруты `/api/auth/me/instructions` убраны |
| 1.2 | 2026-11-28 | UXRD v1.2: одно слово «Ждёт вас» вместо выводимого статуса (KD-3); поле «Скиллы» — `AgentsField` с видом «скилл» по упрощённой спецификации (KD-7); открытые вопросы закрыты |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-12 | Фича chat-forms: карточка вопроса показывает форму с шагами, полями и шагом «Проверка» и служит карточкой запроса сервера `agents.elicitation` с «Не отправлять» (KD-1, FR-09); строка вызова `ask_user` после ответа — квитанция, закрытая карточка уходит из стопки (KD-2, Flow 1, состояния карточки) |
| 1.5 | 2026-12-23 | По коду: строку вызова строит `settledFeed`, стопка берёт карточку из `view.decisions` |
| 1.6 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели, над полем ввода — дерево агентов |
| 1.7 | 2026-12-30 | По коду: карточки решения — по видам; поле инструкции организации — часть раздела панели, поле карточки — часть карточки |
| 1.8 | 2026-12-31 | По коду: «К запросу» и «Ждёт вас» раскрывают карточку стопки по `decisionId` |
| 1.9 | 2027-01-02 | По коду: общая рамка карточек ожидания `WaitingCard`, ждущая строка вызова — по `approval` без ответа |
