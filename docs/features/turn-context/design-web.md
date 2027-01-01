# Контекст хода и управление ходом — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-01 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть показывает на экране то, что часть `server` уже умеет, и зовёт её маршруты. В нижнем ряду поля ввода главной беседы появляются переключатель «Сначала согласовать» и кнопка выбора модели. Кнопка показывает модель и уровень рассуждения, которые сервер возвращает вместе с беседой, и сохраняет выбор отдельным запросом, а в новой беседе держит выбор до первого сообщения и отправляет его вместе с ним. Карточка «Порядок действий» встаёт в стопку ожидания как ещё один вид решения, у блока ошибки ответа появляется «Повторить», а агент, который ждёт места из-за предела, показан «В очереди». В панели администратора появляются отметка «Умеет рассуждать» в диалоге модели и форма предела работающих агентов, а пояс браузера сотрудника уходит на сервер один раз за загрузку страницы.

- **Не меняется**: стопка ожидания, лоток очереди и дерево агентов, путь ответа на карточку решения, поле ввода вкладки сабагента.
- **Главный риск**: «+», переключатель, кнопка модели, голосовой ввод и «Отправить» должны уместиться в одном ряду на 360 px ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Выбор модели читает вид беседы и список разрешённых моделей; в начатой беседе сохраняется сразу командой стора ленты, в новой — едет с первым сообщением

Сотрудник должен видеть в поле ввода, на чём пойдёт следующий ответ, и менять это одним меню (`uxrd.md` KD-1, TC-01). Кнопка показывает `chat.model` и `chat.reasoning` вида беседы: по контракту части `server` это модель и уровень следующего хода. Название, провайдер, причину недоступности и отметку `reasoning` даёт список `GET /api/access/models`. Выбор модели читает его хуком `useResource` при монтировании и перечитывает при каждом открытии меню, потому что администратор мог поменять каталог, а после отказа меню должно показать актуальный список (TC-01). Если список прочитать не удалось, кнопка не ставит пометку «Модель не работает», меню показывает только то, что известно, а открытие меню список не перечитывает. Модель беседы, которой в списке нет, меню показывает первой строкой: недоступной, с меткой «Off» и id модели вместо названия.

В начатой беседе выбор пункта зовёт команду стора ленты `FeedStore`, которая шлёт `PUT /api/threads/:threadId/model` и затем перечитывает вид беседы, как уже делают `decide` и `interrupt`. Пока команда идёт, у пункта крутится индикатор (состояние «Сохраняем» [выбора модели](../../../apps/storybook/src/conversation/model-picker.stories.tsx)). Команда заканчивается после перечитывания, поэтому кнопка сразу показывает новый выбор. Отказ `MODEL_REFUSED` оставляет отметку на прежнем пункте и показывает строку ошибки с причиной (MC-2). Подставить ответ 200 в вид беседы без чтения отвергнуто: экран не склеивает ответ изменения со старыми данными ([read-on-open.md](../../code-system/patterns/read-on-open.md)), а перечитывание уже есть в команде. Выбор модели уходит вместе с уровнем: у модели с пустым `reasoningLevels` уровень `off`, у остальных — текущий уровень, если модель его принимает. Иначе сервер отклонил бы смену модели причиной `reasoning_not_supported` (AC-02.5). То же правило действует для выбора новой беседы.

У новой беседы вида ещё нет. Выбор лежит в `composerSeed` под целью новой беседы и уходит полями `model` и `reasoning` в теле первого сообщения; после принятого сообщения он стирается, а дальше кнопку ведёт вид беседы. Пока сотрудник ничего не выбрал, поля не отправляются, и сервер берёт модель по своей цепочке (AC-02.3). До первого сообщения кнопка показывает модель из поля `startModel` того же списка `GET /api/access/models` с уровнем «выключено»: сервер считает её той же цепочкой, что старт беседы (TC-01). Модель `startModel`, которой нет среди работающих моделей списка, кнопка показывает в состоянии «Модель не работает». Пустое `startModel` кнопка показывает так же, но вместо названия стоит подпись «Модель беседы» (MC-2).

#### KD-2: Переключатель — кнопка с `aria-pressed` сразу за «+» только в поле главной беседы; выбор модели — новый узел в начале правой группы каждого поля, куда пишет сотрудник

В нижнем ряду `ComposerAction` у левой группы есть узел `actions` с меню «+», а у правой группы узла нет (TC-01, TC-02). Переключатель встаёт в тот же узел `actions` после «+», а для выбора модели `ComposerAction` получает второй узел перед голосовым вводом. Так порядок Tab совпадает с `uxrd.md` (Accessibility), и разметка ряда не меняется. Переключатель передаёт только `SeededComposer`: это поле ввода главной беседы, новой беседы и ветки, открытой по адресу (AC-03.7). Выбор модели стоит ещё в поле «Беседы рядом», беседы обучения и беседы прогона ([trainer-continue design-web.md, KD-4](../trainer-continue/design-web.md#kd-4-выбор-модели--тот-же-modelpicker-в-каждом-поле-куда-пишет-сотрудник-вариант-беседа-тренера-он-узнаёт-по-виду-беседы)). Во вкладке сабагента кнопки выбора модели нет, и скелетона на её месте тоже.

Компонента переключателя в `components/ui` нет. Существующая `Button` с `aria-pressed` даёт ту же роль и те же два состояния, что shadcn `toggle` в UXRD, поэтому новый примитив ради одного места не заводится. Отметка «сначала согласовать» хранится в `composerSeed` по цели поля ввода и живёт как чип записи: `move` переносит её с цели новой беседы на созданную, принятая отправка её стирает, неудачная оставляет (AC-09.1). Состояние внутри компонента не годится: путь первого сообщения читает `composerSeed` до создания беседы, а компонент он не видит. Сообщение в лоток уходит на сервер в момент принятия, поэтому поле `plan` несёт и оно. Пока в поле стоит чип «Создать и проверить агента», переключателя нет.

#### KD-3: «Порядок действий» — запись вида `agents.action_plan` в `FEED_WIDGETS` с `StepsCard`; исход «одобрено» — значение веба

Карточка ждёт ответа сотрудника, поэтому стоит в стопке над полем ввода, а в ленте от неё остаётся строка вызова (`uxrd.md` KD-4; [feed-widget.md](../../code-system/patterns/feed-widget.md)). Вид решения `agents.action_plan` получает в `FEED_WIDGETS` свою карточку ожидания `StepsCard`, как бриф — `BriefCard`. Тело — шаги `content.steps` нумерованным списком и подсказка MC-5, кнопки «Одобрить» и «Отклонить» шлют `decide` с `approve: true` или `approve: false`. Обе функции `to-feed.ts` над видами решений получают свой случай. `waitingTitleOf` возвращает встроенный инструмент `propose_steps`, и заголовок головы, строки вызова и имени группы для чтения с экрана берётся из одной подписи в `tools.json`. `waitingSourceOf` возвращает новые ключи «Чат предлагает:» и «Агент «{имя}» предлагает:». Объявление новой карточки остаётся общим объявлением стора ленты.

По контракту одобренный вызов `propose_steps` заканчивается исходом `success`, а отклонённый — `rejected`. Строка вызова получает исход в `tool-fallback.aui.tsx`. Там к исходам веба добавляется `approved`: так называется успешный вызов `propose_steps`. Он выглядит как `success` со словом «одобрено» (MC-6, [tool-call.stories.tsx](../../../apps/storybook/src/feed/tool-call.stories.tsx)). Новое значение исхода в contracts отвергнуто: исход вызова решает сервер, а слово нужно только экрану.

#### KD-4: «Повторить» стоит в блоке ошибки последнего сообщения, пока `chat.retryable`; повтор — команда стора ленты, а его итог — состояние блока

Кнопка нужна только там, где сервер примет повтор (FR-10). Поэтому `ReplyErrorBlock` показывает её, когда сообщение последнее в ленте и `chat.retryable` вида беседы истинно. Отказ по квоте и отключённой учётной записи, ход сабагента и вкладка сабагента кнопку не получают: на них сервер ставит `retryable` в `false` или вида беседы нет (AC-10.3). Новое сообщение делает `retryable` ложным, и кнопка уходит (AC-10.2). После перезагрузки тот же вид возвращает её, пока упавший ответ последний.

Новая команда `FeedStore.retry` шлёт `POST /api/threads/:threadId/retry` и перечитывает вид беседы, как `interrupt`. Остальное блок держит у себя: «Повторяем» на время запроса, «Беседу уже продолжили» после `RETRY_NOT_AVAILABLE`, «Не удалось повторить» после другой ошибки (TC-04, MC-7). Принятый повтор убирает кнопку перечитанным видом, и фокус уходит на текст блока; после `RETRY_NOT_AVAILABLE` кнопка тоже уходит, и фокус так же переходит на текст блока. В момент нажатия объявление оболочки один раз говорит «Повторяем ответ». В каталоге `en` доступное имя кнопки — «Try again: retry the answer»: видимая подпись входит в имя (WCAG 2.5.3). Механизм assistant-ui `ActionBarPrimitive.Reload` отвергнут: он перезапускает ответ на стороне клиента, а ход ведёт сервер.

Текст блока называет модель, которая упала. `settledFeed` кладёт в `ReplyErrorData` рядом с причиной поле `model` из события `failed` ([design-server.md, KD-8](./design-server.md#kd-8-событие-истории-называет-модель-вызова-и-блок-ошибки-берёт-её-из-события-failed)), а `replyErrorText` передаёт его в `replyFailureText`. Так блок показывает формы текстов с именем модели, которые `replyFailureText` уже умеет, в том числе model-providers UXRD MC-11. `chat.model` вида беседы не годится: это модель следующего хода, и она может отличаться от упавшей. Событие с `model: null` блок показывает формой без имени. Строка сбоя по квоте или отключённой учётной записи (QS-01) берёт модель из того же события `failed`, а не из `chat.model` или модели агента: по ней она называет модель и находит расход месяца. Событие с `model: null` даёт строку без модели и без сумм.

#### KD-5: «В очереди» — вид компонента статуса, выведенный из `status` и `waitReason`; главный агент показан строкой ленты `queued`

Агент в очереди — это `working` с причиной ожидания, а не седьмой статус ([agent-status.stories.tsx](../../../apps/storybook/src/layout/agent-status.stories.tsx)). `AgentStatus` получает вид `queued` рядом с шестью статусами. Одна чистая функция модуля статуса превращает пару `status` и `waitReason` в вид: `working` с `agent_limit` даёт `queued`. Её зовут все места, где есть данные `AgentView`: строка хода, дерево над полем ввода и виджет «Агенты» «Обзора» (`AgentRow`), шапка вкладки сабагента и сведения. `AgentRow` берёт `waitReason` своего узла, поэтому «В очереди» в дереве показан, только когда места ждёт сам агент, а не его сабагенты. Перечисление статусов в contracts не меняется, и таблицы по `AgentStatusValue` в шапке, строке события и строке хода остаются как есть.

Без текста ответа лента главного агента пуста, поэтому при `chat.waitReason`, равном `agent_limit`, и без черновика `liveTail` ставит в конец ленты сообщение ассистента с одной частью `queued`. Это лёгкая строка без раскрытия в `FEED_WIDGETS`: метка «В очереди» и пояснение MC-8. Сообщение помечено завершённым, как черновик, поэтому «Отправить» и «Прервать» работают. Когда место освобождается, перечитанный вид даёт `null`, строка уходит, и начинается черновик ответа. Стор ленты один раз объявляет MC-8 при переходе `waitReason` из `null` в `agent_limit`. Строка в области над полем ввода отвергнута: UXRD ставит метку в новый ответ (TC-05).

#### KD-6: Уровни рассуждения — поле диалога модели из model-catalogue; предел — своя форма на вкладке «Системные»

Обе настройки стоят там, где администратор уже правит модели и запуск агентов (`uxrd.md` KD-7). Уровни рассуждения модели ведёт диалог модели ([model-catalogue design-web.md](../model-catalogue/design-web.md)); каталог для модели с уровнями пишет в колонке «Назначение» «Чат · рассуждает» (MC-9).

Предел — новая форма `RunningAgentsSettingsForm` между «Настройками новых записей» и «Самообучением глубоких агентов». Она устроена как форма самообучения: `useResource` над новой группой `adminApi.runningAgents`, `AdminForm` страницы, правило поля «целое не меньше нуля» с новым ключом ошибки (MC-10). Ошибку загрузки с «Повторить» уже даёт `resourceTableState`. Пробовали поле в `LibrarySettingsForm`: у предела другой ключ настроек и свой маршрут.

#### KD-7: Пояс браузера уходит один раз за загрузку страницы, когда он отличается от `me.timeZone`

Серверу нужен пояс сотрудника, а экрана для него нет (FR-07). Оболочка чата уже держит две разовые синхронизации после чтения текущего пользователя, `ThemeSync` и `LocaleSync`. Третья, `TimeZoneSync`, сравнивает пояс браузера с `timeZone` из `GET /api/auth/me` и при расхождении шлёт `PUT /api/auth/me/time-zone`. Поэтому сотрудник, открывший Overture OS в другом поясе, отправляет следующее сообщение уже с новым поясом (AC-07.2). Ошибку запроса синхронизация пишет в лог, сотрудник её не видит. Отправлять пояс с каждым запросом или сообщением отвергнуто: такого поля в контракте нет, сервер выбрал отдельный маршрут.

## Terms

- **Вид беседы** — ответ `GET /api/threads/:threadId/history`, который держит стор ленты `FeedStore`; в нём `chat` с моделью, уровнем, `retryable` и `waitReason` корня.
- **Цель поля ввода** — ключ `composerSeed`: id беседы или цель новой беседы `NEW_THREAD_TARGET`. Под ней лежит то, что поле ввода несёт до отправки.
- **Нижний ряд** — ряд кнопок под полем сообщения (`uxrd.md`, Terms).
- **Команда стора ленты** — метод `FeedStore`, который зовёт API и затем перечитывает вид беседы.
- **Синхронизация после входа** — компонент оболочки, который один раз сверяет значение из `GET /api/auth/me` с браузером.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги; [ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md) — провайдер модели берётся из её id.

**Out of scope**

- Сервер и контракты: часть только читает и зовёт то, что определено в [design-server.md](./design-server.md#contract-definitions).
- Поле ввода вкладки сабагента: выбора модели и переключателя в нём нет. В поле «Беседы рядом», обучения и прогона нет переключателя, а выбор модели в них ставит [trainer-continue design-web.md](../trainer-continue/design-web.md).
- Время отправки и отметка согласования в записях истории (`sentAt`, `plan`): лента их не показывает (PRD, Won't Have).
- Окно расписания: его пояс по умолчанию — пояс браузера.
- Строка рассуждения: компонент `Reasoning` получает от `settledFeed` текст `model_answer.reasoning` (AC-02.6).

**Constraints**

- Контракт части `server` не переопределяется. Где его не хватает, часть берёт ближайший существующий маршрут и называет риск: модель старта новой беседы (KD-1).
- Тексты MC-1…MC-10 и model-providers MC-11 лежат в каталогах `en` и `ru` с одинаковыми ключами; код вне React отдаёт ключ со значениями ([interface-text.md](../../code-system/patterns/interface-text.md)).
- Вид, состояния и доступность элементов — по спецификациям дизайн-системы, которые цитирует UXRD; дизайн их не повторяет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `components/ui`, `features/chat`, `features/admin`, `features/auth`, `features/shell`: кнопки выбора в нижнем ряду, переключателя, повтора ответа и вида статуса из причины ожидания в вебе нет.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| выбор модели `ModelPicker` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали поле модели форм (model-providers MP-08): его сохраняет кнопка формы, а неработающих моделей в нём нет (model-picker.stories.tsx, Purpose) |
| переключатель согласования | — | reused | `Button` с `aria-pressed`; новый примитив `toggle` не заводится (KD-2) |
| `ComposerAction`, `SeededComposer` | — | extended | Узел правой группы, отметка и плейсхолдер MC-4 (KD-2) |
| `composerSeed` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Отметка согласования по цели и выбор новой беседы (KD-1, KD-2) |
| `FeedStore`, `useThreadFeedRuntime` | — | extended | Команды выбора модели и повтора, поля отправки, объявление очереди |
| `threadsApiClient`, `authApi`, `adminApi` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Маршруты выбора, повтора, пояса и предела; поля тела сообщения |
| `accessApi.models` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | reused | Список моделей выбора и модель старта новой беседы `startModel` (KD-1) |
| текст отказа выбора модели | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Функция области доступа переводит `reason` из `MODEL_REFUSED` в MC-2; ей же пользуется `describeLibraryError` для MC-3 |
| `FEED_WIDGETS`, `to-feed.ts` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Карточка ожидания `agents.action_plan`, строка `queued`, часть рассуждения, модель события `failed` в `ReplyErrorData` и в строке сбоя по квоте (KD-3, KD-4, KD-5) |
| `StepsCard`, строка вызова | — | extended | Вариант «Порядок действий», исход `approved` (KD-3) |
| `ReplyErrorBlock` | — | extended | «Повторить», состояния повтора и имя упавшей модели из `ReplyErrorData` (KD-4); `chat.model` — модель следующего хода |
| `AgentStatus` | — | extended | Вид `queued` (KD-5) |
| диалог и каталог моделей | — | extended | Подпись назначения «Чат · рассуждает» (KD-6) |
| `RunningAgentsSettingsForm` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали поле в `LibrarySettingsForm`: другой ключ настроек и маршрут (KD-6) |
| `TimeZoneSync` | — | new | Пробовали чтение пояса в `intl-provider.tsx`: оно только для показа дат и пользователя не знает (KD-7) |

## Acceptance Criteria

### FR-07: Интерфейс сообщает пояс сотрудника

- From the PRD: AC-07.1, AC-07.2
- Когда сохранённый пояс сотрудника совпадает с поясом браузера, веб пояс не отправляет.
- Когда сохранить пояс не удалось, сотрудник ничего не видит, а ошибка записана в лог.

### FR-08: Выбор модели и уровня в беседе

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4
- Модель с отметкой рассуждения на уровне выше «выключено» показывает рассуждение ответа строкой рассуждения перед его текстом (AC-02.6).
- Когда сервер отклонил выбор, отметка в меню стоит на прежнем пункте, а под группами — строка с причиной (MC-2).
- Когда сервер отклонил первое сообщение из-за выбора, под полем ввода стоит строка MC-3, а текст, отметка согласования и выбор остаются (AC-02.10).
- До первого сообщения новой беседы кнопка показывает модель `startModel` и уровень «выключено» (KD-1).

### FR-09: Переключатель согласования и карточка «Порядок действий»

- From the PRD: AC-09.1, AC-09.2, AC-09.3, AC-09.4
- Когда отправка не прошла, переключатель остаётся включённым.
- Сообщение, которое встало в лоток, уходит с отметкой согласования.
- Во вкладке сабагента и пока в поле стоит чип «Создать и проверить агента», переключателя нет.

### FR-10: Кнопка «Повторить» у упавшего хода

- From the PRD: AC-10.1, AC-10.2, AC-10.3
- Когда сервер ответил `RETRY_NOT_AVAILABLE`, кнопки нет, а под текстом блока — строка «Беседу уже продолжили» (MC-7).
- Когда запрос повтора не прошёл по другой причине, кнопка снова доступна, а под ней — строка «Не удалось повторить» (MC-7).
- Блок ошибки называет модель упавшего вызова из события `failed`, а не модель следующего хода: для провайдера, который не отвечает, — текст model-providers MC-11 с именем этой модели.

### FR-11: Сотрудник видит ожидание из-за лимита

- From the PRD: AC-11.1, AC-11.2, AC-11.3
- Когда главный агент встаёт в очередь, экранный диктор один раз объявляет MC-8.

### FR-12: Лимит и рассуждение модели в панели администратора

- From the PRD: AC-12.1, AC-12.2, AC-12.3, AC-12.4
- В каталоге моделей модель чата с уровнями рассуждения показана в колонке «Назначение» как «Чат · рассуждает» (MC-9).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web зовёт маршруты части server"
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
    @keyframes lit_twc2{0%,45%{stroke:#991b1b;stroke-width:6px}50%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_twc2{0%,45%{stroke:#1d4ed8;stroke-width:6px}50%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник или администратор"])
    subgraph os["Overture OS"]
        web["web<br/>поле ввода, лента, панель"]
        api["api<br/>часть server"]
    end
    entry --> web
    web e1@-->|"выбор, сообщение, повтор"| api
    api e2@-->|"вид беседы"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc2 2.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc2 2.4s linear 1.2s infinite
    class e1 w1
    class e2 r2
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class web,api changed
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Новых контейнеров и хранилищ нет. Веб пишет выбор модели, сообщение с полями `plan`, `model` и `reasoning`, повтор, пояс сотрудника, отметку модели и предел. Читает он вид беседы, вид агента, список моделей, текущего пользователя и настройку предела.

#### C3 · Components: web

**web — поле ввода: выбор, согласование, отправка**

```mermaid
---
title: "C3 · Components — web, поле ввода отправляет выбор и сообщение"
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
    @keyframes lit_twc3a{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_twc3a{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник отправляет сообщение"])
    subgraph web["web"]
        comp["1 · SeededComposer<br/>переключатель и ModelPicker"]
        seed["2 · composerSeed<br/>отметка и выбор по цели"]
        rt["3 · useThreadFeedRuntime<br/>первое сообщение"]
        feed["4 · FeedStore<br/>send, выбор модели"]
        client["5 · threadsApiClient"]
        lists["accessApi<br/>список и модель старта"]
    end
    api["api"]
    entry --> comp
    comp e1@-->|"отметка, выбор"| seed
    seed e2@-->|"при отправке"| rt
    rt e3@-->|"текст, plan, модель"| feed
    feed e4@-->|"запрос"| client
    client e5@-->|"POST, PUT"| api
    api e6@-->|"202, 200"| client
    client e7@-->|"ответ"| feed
    feed e8@-->|"вид беседы"| comp
    comp -->|"меню открыто"| lists
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3a 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3a 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3a 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3a 9.6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3a 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3a 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r6
    class e7 r7
    class e8 r8
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class comp,seed,rt,feed,client changed
    class lists,api unchanged
    class web boundary
```

- `SeededComposer` держит переключатель в узле `actions` после «+» и `ModelPicker` в новом узле правой группы (KD-2). Плейсхолдер MC-4 — его третий случай рядом с плейсхолдером чипа.
- `ModelPicker` в начатой беседе зовёт команду выбора модели `FeedStore` напрямую, мимо `composerSeed`. В новой беседе он пишет выбор в `composerSeed` (KD-1). Строка о текущем ответе стоит в меню, пока корень работает: то же условие, что у «Прервать».
- `useThreadFeedRuntime` для новой беседы читает из `composerSeed` чип, отметку и выбор до создания беседы, отдаёт их первому `send` и переносит отметку на созданную беседу вместе с чипом. Отказ первого сообщения возвращает их на цель новой беседы вместе с чипом.
- `FeedStore.send` получает отметку и выбор в параметрах отправки и кладёт их в тело `POST /api/threads/:threadId/messages`. После принятия отправки поле ввода стирает отметку, как стирает чип.

**web — вид беседы: повтор, очередь, карточка**

```mermaid
---
title: "C3 · Components — web, повтор и вид беседы"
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
    @keyframes lit_twc3b{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_twc3b{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник жмёт «Повторить»"])
    subgraph web["web"]
        block["1 · ReplyErrorBlock<br/>«Повторить»"]
        feed["2 · FeedStore<br/>retry, перечитывание"]
        client["3 · threadsApiClient"]
        tofeed["4 · settledFeed, liveTail<br/>рассуждение, строка queued"]
        reg["5 · FEED_WIDGETS<br/>строки и карточки"]
        status["6 · AgentStatus<br/>вид queued"]
        card["StepsCard<br/>порядок действий"]
    end
    api["api"]
    entry --> block
    client ~~~ api
    block e1@-->|"повторить"| feed
    feed e2@-->|"запрос"| client
    client e3@-->|"POST retry, GET history"| api
    api e4@-->|"202, вид беседы"| client
    client e5@-->|"вид"| feed
    feed e6@-->|"вид беседы"| tofeed
    tofeed e7@-->|"части ленты"| reg
    reg e8@-->|"строка queued"| status
    reg -->|"agents.action_plan"| card
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3b 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3b 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_twc3b 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3b 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3b 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3b 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3b 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_twc3b 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class block,feed,client,tofeed,reg,status,card changed
    class api unchanged
    class web boundary
```

- `settledFeed` ставит часть рассуждения ассистента перед текстом ответа, когда `model_answer.reasoning` не пустое; её рисует строка рассуждения `Reasoning`. Строку `queued` в конец ленты ставит `liveTail` по правилу KD-5.
- Дерево агентов и строки хода берут вид статуса из `status` и `waitReason` узла дерева через функцию модуля статуса (KD-5). Вкладка сабагента делает то же со своим видом агента.
- Стопка ожидания берёт карточку `agents.action_plan` из реестра, как другие виды решений (KD-3).

**web — панель администратора и пояс**

Диалог модели, каталог и форма предела зовут `adminApi` по [read-on-open.md](../../code-system/patterns/read-on-open.md): форма читает значение при открытии вкладки и перечитывает его после сохранения. Отказ сохранения переводит `describeAdminError` (KD-6). `TimeZoneSync` стоит в оболочке чата рядом с `ThemeSync` и `LocaleSync` и зовёт `authApi` (KD-7).

### Runtime Flows

#### Flow 1: выбор модели в начатой беседе

**Starts when:** сотрудник отмечает модель или уровень в меню, for AC-08.1, AC-08.2, AC-08.3, AC-02.4, AC-02.5

```mermaid
---
title: "Flow 1 · Выбор модели в начатой беседе"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_twf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_twf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_twf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_twf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_twf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_twf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_twf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_twf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_twf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_twf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_twf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Picker as ModelPicker
        participant Feed as FeedStore
    end
    participant API as api
    E->>Picker: пункт модели или уровня
    Picker->>Feed: выбор модели
    Feed->>API: PUT /api/threads/:threadId/model
    alt выбор принят
        API-->>Feed: 200 с выбором
        Feed->>API: GET /api/threads/:threadId/history
        API-->>Feed: вид беседы с новой моделью
        Feed-->>Picker: отметка и кнопка на новом выборе
    else MODEL_REFUSED
        API-->>Feed: 409 с причиной
        Feed-->>Picker: прежняя отметка, строка MC-2
    end
```

Меню остаётся открытым, поэтому сотрудник следом выбирает уровень тем же путём. Для модели без рассуждения выбор уходит с уровнем `off`, и перечитанный вид убирает группу уровня (AC-02.5). Любой другой отказ показывает «Не удалось сохранить выбор» (MC-2).

#### Flow 2: первое сообщение новой беседы с выбором и согласованием

**Starts when:** сотрудник отправляет первое сообщение после выбора модели или включения переключателя, for AC-08.4, AC-09.1, AC-02.10

```mermaid
---
title: "Flow 2 · Первое сообщение с выбором и согласованием"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_twf2{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_twf2 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_twf2 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_twf2 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_twf2 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_twf2 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_twf2 13.2s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_twf2 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_twf2 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_twf2 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_twf2 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_twf2 13.2s linear 12s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Comp as поле ввода
        participant Rt as useThreadFeedRuntime
    end
    participant API as api
    E->>Comp: отправить
    Comp->>Rt: текст, отметка и выбор из composerSeed
    Rt->>API: POST /api/threads
    API-->>Rt: id беседы
    Rt->>API: POST сообщения с plan, model, reasoning
    alt сообщение принято
        API-->>Rt: 202
        Rt-->>Comp: переключатель выключен, выбор стёрт
    else MODEL_REFUSED
        API-->>Rt: 409 с причиной
        Rt->>API: DELETE пустой беседы
        API-->>Rt: беседа удалена
        Rt-->>Comp: строка MC-3, текст, отметка и выбор остаются
    end
```

Создание и удаление пустой беседы — путь первого сообщения с полями тела `model`, `reasoning`, `plan` и текстом отказа MC-3. Строку MC-3 строит `describeLibraryError` для первого сообщения: код `MODEL_REFUSED` получает фразу причины из той же функции области доступа, что MC-2. В начатой беседе сообщение несёт только `plan`, а отказ отправки показывает «Сообщение не отправилось».

#### Flow 3: повтор упавшего хода

**Starts when:** сотрудник жмёт «Повторить» в блоке ошибки последнего ответа, for AC-10.1, AC-10.2, AC-04.3, AC-04.4, AC-04.5

```mermaid
---
title: "Flow 3 · Повтор упавшего хода"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_twf3{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_twf3{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_twf3 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_twf3 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_twf3 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_twf3 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_twf3 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_twf3 13.2s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_twf3 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_twf3 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_twf3 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_twf3 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_twf3 13.2s linear 12s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Block as ReplyErrorBlock
        participant Feed as FeedStore
    end
    participant API as api
    E->>Block: «Повторить»
    Block->>Feed: retry, объявление MC-7
    Feed->>API: POST /api/threads/:threadId/retry
    alt повтор принят
        API-->>Feed: 202
        Feed->>API: GET /api/threads/:threadId/history
        API-->>Feed: retryable false, корень работает
        Feed-->>Block: кнопки нет, фокус на тексте блока
    else RETRY_NOT_AVAILABLE
        API-->>Feed: 409
        Feed-->>Block: кнопки нет, фокус на тексте, строка «Беседу уже продолжили»
    else другая ошибка
        API-->>Feed: ошибка запроса
        Feed-->>Block: кнопка доступна, строка «Не удалось повторить»
    end
```

Повтор не пишет сообщения сотрудника, поэтому лента получает только новый ответ ниже упавшего (AC-04.2). Если повтор снова упал, новый блок ошибки последнего сообщения получает свою кнопку по тому же правилу (AC-04.5).

### Contract Definitions

Часть ничего не отдаёт другим частям. Маршруты, поля и коды ошибок, которые она зовёт и читает, определены в [design-server.md](./design-server.md#contract-definitions). Здесь записано, на что опирается разработчик следующего вида виджета и как ошибки этих маршрутов доходят до сотрудника.

**Записи `FEED_WIDGETS`**

- `agents.action_plan` — карточка ожидания `StepsCard`; тело и действия по [карточке решения](../../../apps/storybook/src/decisions/decision-card.stories.tsx), вариант «Порядок действий».
- `queued` — лёгкая строка без раскрытия: [статус агента](../../../apps/storybook/src/layout/agent-status.stories.tsx) «В очереди» и пояснение MC-8. Данных у части нет: она ставится по `chat.waitReason`.

**Вид статуса агента**

- Компонент `AgentStatus` принимает шесть статусов контракта и вид `queued`. Для `AgentView` вид `queued` получается только из `working` с `waitReason`, равным `agent_limit`.
- Строку ленты `queued` главного агента `liveTail` ставит прямо по `chat.waitReason`, равному `agent_limit`, и строка `QueuedLine` в строке события передаёт `AgentStatus` вид `queued` сама. Других путей к виду `queued` нет.

**Error handling**

- `MODEL_REFUSED` в начатой беседе — строка ошибки в меню выбора с причиной MC-2; причины `model_not_allowed`, `no_models_allowed` и `owner_disabled` дают «модель вам не разрешена», `model_not_connected` и причины провайдера — «провайдер модели не готов», `quota_exhausted` — «квота на модель исчерпана», `reasoning_not_supported` — «модель не умеет рассуждать».
- `MODEL_REFUSED` на первом сообщении — строка MC-3 под полем ввода с той же фразой причины.
- `RETRY_NOT_AVAILABLE` — строка «Беседу уже продолжили» в блоке ошибки; другой отказ повтора — «Не удалось повторить».
- `THREAD_NOT_FOUND` от выбора модели и повтора — беседа показана удалённой, как после других команд стора ленты.
- `VALIDATION_FAILED` от предела — ошибка формы по [форме настроек](../../../apps/storybook/src/controls/settings-form.stories.tsx); правило поля ловит отрицательное и дробное число до запроса (MC-10).
- Отказ `PUT /api/auth/me/time-zone` — только запись в лог.

### State Transitions and Invariants

Блок ошибки последнего ответа с кнопкой повтора:

```mermaid
---
title: "Состояния повтора в блоке ошибки"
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
    [*] --> canRetry: retryable и сообщение последнее
    canRetry --> retrying: «Повторить»
    retrying --> started: 202 и перечитанный вид
    retrying --> movedOn: RETRY_NOT_AVAILABLE
    retrying --> failed: другая ошибка
    failed --> retrying: «Повторить»
    canRetry --> started: новое сообщение
    canRetry: текст причины и кнопка
    retrying: индикатор, кнопка недоступна
    started: кнопки нет
    movedOn: кнопки нет, строка о продолжении
    failed: кнопка и строка ошибки
```

**Invariants**

1. Кнопка «Повторить» видна только у последнего сообщения ленты и только при `chat.retryable`, равном `true`.
2. Отметка согласования и выбор новой беседы уходят только с принятым сообщением; при отказе они остаются в поле ввода.
3. Вид «В очереди» показан только у агента в `working` с `waitReason`, равным `agent_limit`, и в строке ленты `queued` главного агента, пока `chat.waitReason` равен `agent_limit`; остальные статусы показаны по своим правилам.
4. Кнопка выбора модели в начатой беседе показывает только то, что вернул сервер в виде беседы.

## Security Considerations

- **Authentication & Authorization**: новых входов у веба нет. Форма предела и уровни рассуждения стоят за `AdminGate` панели и общим обработчиком `ADMIN_REQUIRED` (AC-12.4); права на выбор модели и повтор проверяет сервер (NFR-01).
- **Input Validation**: число предела проверяет правило формы до запроса, остальное проверяет сервер. Пояс берётся из браузера, а не из ввода сотрудника.
- **Sensitive Data Handling**: лог веба пишет метод, путь, статус, код и причину отказа через `describeApiError`; текст сообщений, шаги порядка действий и рассуждение в лог не попадают.

## Risks and Mitigation

- **Строка `queued` — сообщение, которого нет в истории** — сообщение в конце ленты появляется и исчезает при каждом чтении вида, и assistant-ui может сдвинуть прокрутку. Вероятность низкая: черновик ответа уже живёт так же. Сообщение помечено завершённым, как черновик.
- **Нижний ряд на 360 px** — «+», переключатель, кнопка модели, голосовой ввод и «Отправить» в одном ряду. Вероятность средняя. Правила ширины меньше 480 px из UXRD сужают кнопку модели и убирают подпись переключателя. Там же «Прервать» остаётся только иконкой, а подпись уходит в имя для чтения с экрана: с подписью ряд выходил за правый край поля на 360 px. Проверка в браузере на 360 px входит в визуальную проверку части.
- **Пункт-радио меню рисует отметку справа** — `RadioItem` в `dropdown-menu` ставит ✓ справа, а спецификация выбора модели — слева, с провайдером справа. Выбор модели собирает свой пункт на тех же примитивах меню; общий `RadioItem` не меняется.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-01 | Первая версия |
| 1.1 | 2026-12-01 | Модель новой беседы до первого сообщения — поле `startModel` списка моделей; документ утверждён |
| 1.2 | 2026-12-01 | Сверка с построенным кодом: путь строки `queued` по `chat.waitReason`, MC-11 без имени модели, решения сборки по выбору модели, повтору и «Прервать» ниже 480 px |
| 1.3 | 2026-12-04 | Выбор модели — и в боковом чате, беседе обучения и беседе прогона (trainer-continue); у сабагента нет ни кнопки, ни скелетона |
| 1.4 | 2026-12-05 | Блок ошибки и строка сбоя по квоте берут упавшую модель из события `failed` (KD-4, FR-10) |
| 1.5 | 2026-12-06 | Чистка от устаревших описаний |
| 1.6 | 2026-12-06 | Название вкладки панели — «Системные» (KD-6) |
| 1.7 | 2026-12-23 | По коду: рассуждение и ошибку ответа из истории ставит `settledFeed`, строку `queued` — `liveTail` (KD-2, KD-5, C3, Contract Definitions) |
| 1.8 | 2026-12-26 | По коду: агенты над полем ввода — дерево, чат сабагента — вкладка правой панели (Snapshot, KD, C3, Contract Definitions) |
| 1.9 | 2026-12-30 | По коду: «Порядок действий» — своя карточка `StepsCard` |
