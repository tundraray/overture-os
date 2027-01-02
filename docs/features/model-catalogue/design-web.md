# Каталог моделей, загрузка у провайдера и выбор модели — дизайн части `web`

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-catalogue.md#contract-definitions](./design-catalogue.md#contract-definitions), [design-runtime.md#contract-definitions](./design-runtime.md#contract-definitions)

## Snapshot

**Overview.** Части `catalogue` и `runtime` научили сервер загружать список моделей провайдера, добавлять модели списком, хранить у модели уровни рассуждения, предел ответа, отметки и описание и присылать текст рассуждения частями. Эта часть показывает всё это на экране. На странице «Модели» у провайдера появляется окно загрузки из двух шагов, а каталог получает новые колонки, переключатели «Основная» и «Включена» и новые поля в диалоге модели. Выбор модели в поле ввода беседы — меню: рекомендованные модели с пояснением в одну строку, все модели по провайдерам в подменю, подменю «Глубина размышления» и с девятой модели один поиск по всем; выбор закрывает меню. Все поля «Модель» панели и редактора агента строятся одним компонентом списка моделей с поиском и группами. Строка рассуждения в ленте получает текст частями, пока модель рассуждает.

- **Не меняется**: место выбора модели в поле ввода и сохранение выбора сразу, «Мой доступ», диалог провайдера и проверка подключения, путь чтения данных экранами.
- **Главный риск**: шаг «Проверка» с десятками моделей тормозит при вводе цен ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Меню беседы и поле формы — два компонента, `ChatModelMenu` и `ModelFieldList`; до восьми моделей список читают глазом, с девятой в нём есть поиск

Одно поведение выбора во всех местах требует PRD (Constraints) и UXRD (KD-4). Меню беседы и поле формы раскладывают модели по-разному, поэтому в `packages/ui` два компонента: `ChatModelMenu` по спецификации [выбора модели беседы](../../../apps/storybook/src/conversation/model-picker.stories.tsx) и `ModelFieldList` по спецификации [списка моделей](../../../apps/storybook/src/conversation/model-list.stories.tsx). Оба получают модели от вызывающего и сами решают по числу моделей, нужен ли поиск.

`ModelFieldList` до восьми строк — существующий `Select`, с девятой — `Combobox` из `@base-ui/react` под кнопкой поля: поле поиска стоит в окне сверху, строки стоят группами по провайдерам. Отбор и порядок строк считает чистая функция `modelListView` в `lib`.

`ChatModelMenu` — `DropdownMenu`. С девятой модели поиск получает само меню (`DropdownMenuSearchable`, `DropdownMenuSearchInput`): пока набран запрос, на месте частей меню стоят найденные модели группами по провайдерам, первая выделена, и Enter выбирает её. Функция `findModels` ищет по названию, ID и названию провайдера. Пауза в наборе объявляет число найденных.

Оба отбора сравнивают строки через `foldForMatch` — без регистра и без разницы «е» и «ё»; эта же функция служит палитре команд. На 300 моделях отбор — проход по 300 строкам на каждый знак, поэтому список не виртуализуется (NFR-03).

Почему модель недоступна, считает одно правило `choiceReason` в `packages/client`: провайдер и выключатель модели везде, квота — там, где запуск идёт на деньги пользователя, инструменты — везде, кроме выдачи права. Поле «Модель» получает строки от `modelOptions` (model-providers MP-08), меню беседы — от `modelMenu`. Компоненты показывают причину словами, а названия провайдеров даёт `providerTitle`: известные пишутся, как пишут себя сами, остальные — под заведённым именем.

#### KD-2: Меню беседы — рекомендованные, провайдеры в подменю и глубина; выбор закрывает меню, а показывает он отправляемый уровень рассуждения

Сотрудник выбирает из короткого списка рекомендованных моделей, а глубина и остальные модели не удлиняют меню (`uxrd.md` KD-3). `ModelPicker` читает `GET /api/access/models`, когда появляется поле ввода и при каждом открытии меню, отдаёт список `ChatModelMenu` и сохраняет выбор: в начатой беседе командой `FeedStore`, в новой — в `composerSeed`.

Части меню строит `modelMenu`:

- модель беседы, которая не работает, стоит первой, вне частей, отмеченная и с причиной; модель, которой в списке нет, стоит так же с меткой «Выключено»;
- «Рекомендованные» — модели с отметкой `main`: сначала доступные, по названию, с описанием в одну строку;
- «Все модели» — подменю на каждого провайдера со всеми его моделями, основные тоже; пункт провайдера показывает выбранную в нём модель, если она не основная. Когда все модели основные, этой части нет (AC-18.3);
- «Глубина размышления» — подменю только у рассуждающей модели; его же ставит меню модели CLI.

Пока выбор сохраняется, на строке крутится значок, а остальные не нажимаются. Принятый выбор закрывает меню, и фокус переходит в поле сообщения; любое другое закрытие возвращает фокус на кнопку. Отказ оставляет меню открытым, ставит строку ошибки внизу той части, где выбирали (меню, подменю провайдера или глубины), и перечитывает список. Ниже 768 px подменю занимает нижний лист вместо меню, сверху — «назад» и название пункта (`MenuSub`). Пока список не прочитан, в меню стоят скелетоны, при отказе чтения — причина и «Повторить». Без разрешённых моделей кнопка недоступна и объясняет это подсказкой.

Подменю «Глубина размышления» показывает только уровни `reasoningLevels` модели по возрастанию. Метку «рекомендуется» получает уровень, который возвращает `recommendedReasoningLevel` из `contracts`; метку «дороже всего» получает последний уровень списка, если уровней больше одного (AC-18.5). Отказ от собственного правила в вебе: правило рекомендуемого уровня одно на платформу, и `runtime` уже кладёт его в `contracts` (design-runtime KD-3).

Правило уровня при выборе модели — `choiceFor` в `model-choice.ts` пакета `packages/client`. Если текущий уровень беседы есть среди уровней новой модели, он остаётся. Иначе уходит `recommendedReasoningLevel` новой модели, а для модели без уровней это `off` (AC-09.3). Тем же правилом новая беседа до первого сообщения показывает модель `startModel` с её рекомендуемым уровнем: сервер создаёт беседу на нём, когда первое сообщение уровня не несёт (design-runtime, Contract Definitions). Так сервер всегда получает выбор, который он принимает.

Хранимый уровень беседы может не входить в уровни модели: беседа стоит на `off` с прежней модели без рассуждения или администратор убрал уровень. Спецификация требует показать тогда на кнопке, в пункте «Глубина размышления» и отметкой в подменю уровень, на котором пойдёт вызов (`model-picker.stories.tsx`, состояние «Глубины беседы нет у модели»). Поэтому выбор всегда показывает отправляемый уровень. Его считает правило отправляемого уровня из `contracts`, которое лежит рядом с `recommendedReasoningLevel` и которым `agents` выбирает уровень запроса (design-runtime KD-1): вход — хранимый уровень беседы и уровни модели. Когда хранимый уровень есть у модели, правило возвращает его же. Отказ от своего правила в вебе: показанный и отправленный уровни разошлись бы при первой правке одного из двух правил. У модели без уровней глубины на кнопке и в меню нет (`model-picker.stories.tsx`, Anatomy), а у рассуждающей модели правило не возвращает `off`, поэтому выбор никогда не показывает `off`.

#### KD-3: Загрузка моделей — новое окно `ProviderModelsDialog` с шагом в своём состоянии; список читается при каждом открытии и нигде не хранится

Модели загружаются у конкретного провайдера, а список живёт только на экране (AC-01.6, `uxrd.md` KD-1). Поэтому кнопка «Загрузить модели» стоит в строке таблицы провайдеров и открывает новый компонент окна на общем `Dialog`, который сам становится нижним листом на экране шириной меньше 768 px. Окно монтируется при открытии и размонтируется при закрытии: отметки, правки и загруженный список уходят вместе с ним, и следующее открытие снова спрашивает провайдера. Список читает `useResource` над новой функцией `adminApi.modelProviders.models` ([shell-route.md](../../code-system/patterns/shell-route.md)); ошибку `result` окно показывает состоянием Error таблицы с «Повторить», а «Повторить» зовёт `reload()` (AC-16.2).

Шаг («Выбор» или «Проверка») — состояние окна. Многошагового окна в вебе нет, а маршрута для шага не нужно: шаг не переживает закрытия окна. Отметки — набор id, правки — значения строк по id. При «Далее» отмеченная модель без значений получает их из `ProviderModel`, а модель с правками сохраняет правки, поэтому «Назад» и снова «Далее» ничего не теряют.

Значения строки проверки — те же `ModelValues`, что у диалога модели, с теми же правилами `modelRules` и тем же построением тела создания. Ячейки строки и её раскрытая часть рисуются полями диалога модели. Пробовали держать проверку на `AdminForm`: эта форма держит одну запись, а шаг правит несколько строк и сообщает ошибку строки и поля. Поэтому шаг держит строки сам и показывает общую ошибку через `FormError`.

«Добавить» сначала проверяет обязательные поля правилами на экране и ничего не шлёт, пока пусто хоть одно. Потом окно шлёт один `POST /api/admin/models` со всеми строками. Ответ ошибки переводит в строку и поле новая чистая функция рядом с окном. `VALIDATION_FAILED` даёт номер строки и поле из пути `models.<номер>.<поле>`, `MODEL_ID_TAKEN` даёт строку по `model` из ошибки, `MODEL_PROVIDER_INVALID` и остальные ошибки дают ошибку формы (AC-16.4). После 201 окно закрывается, а экран перечитывает каталог, провайдеров и модели по умолчанию через `reloadAll`.

#### KD-4: Переключатели «Основная» и «Включена» — `SavingSwitch` в строке каталога с `PATCH /api/admin/models/:id`; диалог модели получает поля фичи

Отметки меняют часто и по одной, поэтому они сохраняются на месте (`uxrd.md` KD-7). `SavingSwitch` уже так работает в строке провайдера: он шлёт `PATCH` с одним полем `main` или `enabled`, на время запроса крутит индикатор, при отказе возвращает положение и пишет причину под строкой, а после ответа экран перечитывает каталог (AC-17.3). Выключение модели, которая стоит моделью по умолчанию, идёт через `confirmOff` того же компонента. `confirmOff` открывает `ConfirmDialog` с текстом MC-5, и только «Выключить» в нём сохраняет. Модель по умолчанию экран знает из уже прочитанных моделей по умолчанию.

Диалог модели получает поля чата: описание, три отметки способностей, шесть уровней рассуждения, предел ответа (MK-04). Отметка «Умеет рассуждать» уходит вместе с промежуточным набором `low`, `medium`, `high`, который часть `catalogue` ставила за неё, чтобы экраны собирались. Создание шлёт список из одной модели, как это уже делает промежуточная сборка. Смена назначения стирает поля чата тем же путём, что стирает рассуждение и картинки.

#### KD-5: Черновик ленты держит текст двух видов; смещение 0 перезапускает только свой вид

Сервер шлёт в одном потоке части ответа и части рассуждения, и у каждого вида своё смещение (design-runtime, событие `delta`). Черновик стора ленты — пара текстов, ответа и рассуждения; `applyDraftPart` применяет к каждому виду одно правило: смещение 0 начинает свой вид заново, смещение, равное длине, дописывает, остальное отбрасывается. Так первая часть ответа со смещением 0 не стирает рассуждение того же вызова (AC-20.1).

`draftMessage` ставит перед частью текста часть рассуждения, когда она есть. Строка рассуждения ленты уже умеет идти: `ReasoningRoot` со `streaming` держит её раскрытой и прижатой к низу, а `ReasoningTrigger` с `active` мерцает подписью. Черновик нарочно помечен завершённым, чтобы assistant-ui не выключал «Отправить», поэтому статус части здесь не годится. Строка рассуждения черновика считается идущей, пока у черновика нет текста ответа. Длительность «Рассуждения ({N} с)» до коммита шага считается по времени первой части рассуждения и первой части ответа, а после коммита её даёт история. Правило «история заменяет черновик» не меняется, только сравнивает оба вида.

#### KD-6: Выключенная модель и модель без инструментов в записях показаны существующими предупреждениями

Запись, где модель уже стоит, сохраняется без замены модели (AC-04.2, AC-06.2), а человек видит, почему агент не запустится. Поле «Модель» показывает такую модель первой, отмеченной и недоступной с меткой — это уже делает правило выбора модели для неработающей модели. Баннер редактора агента `ModelBanner` с «Заменить на {модель}» получает две причины MC-7, а предупреждение формы моделей по умолчанию `warningOf` — причину «модель выключена» (MK-07). Отказ сервера при сохранении записи с новой моделью без инструментов (`RECORD_REJECTED` и `MODEL_DEFAULT_INVALID` с причиной `tools_not_supported`) становится ошибкой формы MC-7 через существующие разборы ошибок. Сбой хода с причинами `model_disabled` и `tools_not_supported` получает тексты MC-8 в блоке ошибки ответа и в строке события (MK-09).

## Terms

Каталог моделей, уровень рассуждения, рассуждающая модель, рекомендуемый уровень, основная и выключенная модель — по [PRD](./prd.md#terms). Вердикт модели и модель провайдера — по [design-catalogue.md](./design-catalogue.md#terms); отправляемый уровень и часть (delta) — по [design-runtime.md](./design-runtime.md#terms).

- **Строка выбора, строка правки** — варианты [таблицы данных](../../../apps/storybook/src/layout/data-table.stories.tsx) для шагов «Выбор» и «Проверка» окна загрузки.
- **Черновик ленты** — текст, который агент пишет сейчас, собранный из частей `delta`; стор ленты держит его до перечитывания истории.
- **Правило выбора модели** — `choiceReason`: почему модель нельзя выбрать в этом месте. Его зовут `modelOptions` для поля «Модель» (model-providers MP-08) и `modelMenu` для меню беседы.

## Part

- **Prerequisite ADRs**: [ADR-0018](../../adr/ADR-0018-model-id-provider-prefix.md) — провайдер модели берётся из её id, по нему список группирует модели; [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер и контракты: часть только читает и зовёт маршруты и событие из [design-catalogue.md](./design-catalogue.md#contract-definitions) и [design-runtime.md](./design-runtime.md#contract-definitions).
- «Мой доступ» показывает модели; новых полей там нет (UXRD, Snapshot).
- Диалог провайдера, проверка подключения и выключение провайдера не меняются.
- Места выбора модели: поле ввода беседы, беседы рядом и бесед тренера, редактор агента и карточка глубокого агента, диалог права, модели по умолчанию.
- Строка события сабагента, статус агента и блок ошибки ответа меняют только тексты причин.

**Constraints**

- **Только финальное состояние.** Промежуточные куски, которые часть `catalogue` ставит в вебе, чтобы экраны собирались на новых контрактах, заменяются целиком: отметка «Умеет рассуждать» и набор `low`, `medium`, `high` за ней, чтение рассуждения как непустого `reasoningLevels` в выборе модели. Создание модели списком из одной модели остаётся как есть.
- **Даты отключения модели нет нигде**: ни поля, ни колонки, ни метки.
- **Тексты** MC-1…MC-8 лежат в каталогах `en` и `ru` с одинаковыми ключами; код вне React отдаёт ключ со значениями ([interface-text.md](../../code-system/patterns/interface-text.md)). Слова глубины получают ключи `minimal`, `xhigh`, `max`, а ключ `off` среди уровней удаляется: выбор показывает только отправляемый уровень рассуждающей модели, и он не бывает `off` (KD-2).
- **Вид, состояния и доступность** — по спецификациям [списка моделей](../../../apps/storybook/src/conversation/model-list.stories.tsx), [выбора модели беседы](../../../apps/storybook/src/conversation/model-picker.stories.tsx), [таблицы данных](../../../apps/storybook/src/layout/data-table.stories.tsx) и [метки состояния](../../../apps/storybook/src/layout/state-badge.stories.tsx) и по UXRD (Accessibility); дизайн их не повторяет.
- **Пригодность при 300 моделях** (NFR-03): отбор — проход по строкам на каждый знак, без запроса к серверу (KD-1).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `ModelFieldList`, `modelListView` | — | new | Поле «Модель»: палитра команд — окно поверх экрана, а `Select` не ищет (KD-1) |
| `ChatModelMenu`, `MenuCheckItem`, `MenuSub`, `findModels` | — | new | Меню беседы: у радио-пункта `DropdownMenuRadioItem` отметка справа и нет ни описания, ни крутящегося значка; `MenuSub` берут и меню «+», и меню модели CLI (KD-1, KD-2) |
| `modelMenu`, `choiceFor`, `choiceReason`, `providerTitle` (`packages/client`) | — | new | Части меню, уровень, причина недоступности и название провайдера (KD-1, KD-2) |
| `foldForMatch` | — | extended | В `lib`: общий у палитры и списков моделей (KD-1) |
| `modelOptions` | — | extended | Причины «выключена», «нет инструментов», «квота исчерпана» по месту (KD-1, KD-6) |
| `ModelPicker` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | Читает список, отдаёт его меню и сохраняет выбор (KD-2) |
| `ProviderModelsDialog` | [shell-route.md](../../code-system/patterns/shell-route.md) | new | Пробовали диалог модели на `AdminForm`: он держит одну запись (KD-3) |
| `adminApi` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | Загрузка моделей провайдера, создание списком, правка новых полей |
| таблица провайдеров, каталог, диалог модели | — | extended | Кнопка загрузки, колонки и переключатели, поля фичи (KD-3, KD-4) |
| `SavingSwitch`, `ConfirmDialog` | — | reused | Переключатели строки каталога и подтверждение выключения модели по умолчанию (KD-4) |
| поля «Модель» редактора, права и моделей по умолчанию | — | extended | `ModelFieldList` вместо `Select`, баннер и предупреждение с новыми причинами (KD-6) |
| `FeedStore`, `to-feed.ts` | — | extended | Черновик двух видов, часть рассуждения в черновике (KD-5) |
| строка рассуждения ленты | — | reused | Готовые состояния `streaming` и `active` (KD-5) |
| тексты отказов и сбоев | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Новые причины MC-6, MC-7, MC-8 |

## Acceptance Criteria

### FR-16: Загрузка моделей в панели

- From the PRD: AC-16.1, AC-16.2, AC-16.3, AC-16.4
- Закрытое окно ничего не оставляет: повторное открытие снова загружает список, без прежних отметок и правок (AC-01.6).
- Пока ничего не отмечено, «Далее» не ведёт на шаг «Проверка» и называет причину MC-2.
- «Добавить» с пустым обязательным полем не шлёт запрос: поле получает ошибку MC-3, его строка раскрыта, фокус стоит в этом поле.
- После добавления окно закрыто, новые модели стоят в каталоге включёнными, а уведомление MC-3 называет их число (AC-02.1, AC-04.6).

### FR-17: Новые поля и отметки в каталоге на экране

- From the PRD: AC-17.1, AC-17.2, AC-17.3
- Диалог модели чата не показывает отметку «Умеет рассуждать»; модель с отмеченными уровнями каталог называет «Чат · рассуждает».
- Выключение модели по умолчанию сначала спрашивает подтверждение MC-5, и «Отмена» оставляет её включённой.
- Когда переключатель не сохранился, он возвращается в прежнее положение, а под строкой стоит причина MC-5.

### FR-18: Компактный выбор модели в беседе

- From the PRD: AC-18.1, AC-18.2, AC-18.3, AC-18.4, AC-18.5, AC-18.7
- При смене модели на модель без текущей глубины выбор уходит на сервер с рекомендуемым уровнем новой модели, а на модель без рассуждения — с `off` (AC-09.3).
- Подменю «Глубина размышления» не предлагает уровней, которых нет у модели, и пункта «Выключено» у рассуждающей модели (AC-09.1).
- После сохранённого выбора меню закрыто, а фокус стоит в поле сообщения.
- Выключенной модели нет среди пунктов меню; модель беседы, которую выключили, стоит первой с меткой «выключена» (AC-04.1, AC-04.2).
- Когда сервер отклонил выбор, отметка стоит на прежнем пункте, а внизу той части меню — строка ошибки MC-6.

### FR-19: Один список выбора модели в панели и редакторе

- From the PRD: AC-19.1, AC-19.2, AC-19.3
- В диалоге права модель без вызова инструментов выбирается (AC-06.3); в редакторе агента и в модели чата по умолчанию она недоступна с причиной «нет инструментов» (AC-06.1).
- Запись, где уже стоит модель без инструментов или выключенная модель, показывает баннер или предупреждение MC-7 и сохраняется без замены модели (AC-04.2, AC-06.2).

### FR-20: Рассуждение в ленте по мере генерации

- From the PRD: AC-20.1
- Первая часть ответа сворачивает строку рассуждения и не стирает её текст; после перечитывания истории строка несёт полный текст рассуждения из истории (AC-11.3).

## Design

### Architecture (C1–C4)

C1 не рисуется: люди, провайдеры и граница платформы не меняются.

#### C2 · Containers

Браузер пишет в `api` добавленные модели, переключатели и выбор модели, а читает список провайдера и части рассуждения.

```mermaid
---
title: "C2 · Containers — экраны каталога, выбора модели и ленты"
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
    @keyframes lit_mwc2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mwc2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ администратор<br/>и сотрудник"])
    subgraph platform["Overture OS"]
        web["1 · web<br/>панель, выбор модели, лента"]
        api["2 · api<br/>каталог и вызов модели"]
    end
    provider(["провайдер модели"])
    entry --> web
    web e1@-->|"модели и выбор"| api
    api e2@-->|"список моделей"| provider
    provider e3@-->|"модели"| api
    api e4@-->|"список и рассуждение"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc2 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc2 4.8s linear 3.6s infinite
    class entry entry
    class web changed
    class api,provider unchanged
    class e1 w1
    class e2 r2
    class e3 r3
    class e4 r4
```

`api` здесь чёрный: его меняют части `catalogue` и `runtime`. Веб зовёт только `/api` на своём адресе, а провайдера спрашивает сервер.

#### C3 · Components: web

**web — загрузка и добавление моделей**

```mermaid
---
title: "C3 · Components — web, загрузка и добавление моделей"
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
    @keyframes lit_mwc3a{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mwc3a{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Загрузить модели»"])
    subgraph webbox["web"]
        table["1 · таблица провайдеров<br/>кнопка в строке"]
        dialog["2 · ProviderModelsDialog<br/>шаги «Выбор» и «Проверка»"]
        fields["поля диалога модели<br/>значения и правила"]
        adminapi["3 · adminApi<br/>загрузка и создание"]
    end
    api(["api"])
    entry --> table
    table -->|"открывает"| dialog
    dialog -->|"строки правки"| fields
    dialog e1@-->|"модели списком"| adminapi
    adminapi e2@-->|"POST моделей"| api
    api e3@-->|"201 модели"| adminapi
    adminapi e4@-->|"добавлены"| dialog
    dialog e5@-->|"загрузить список"| adminapi
    adminapi e6@-->|"GET моделей провайдера"| api
    api e7@-->|"ProviderModelsLoad"| adminapi
    adminapi e8@-->|"модели провайдера"| dialog
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3a 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3a 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3a 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3a 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3a 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3a 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3a 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3a 9.6s linear 8.4s infinite
    class entry entry
    class table,fields,adminapi changed
    class dialog new
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

Таблица провайдеров держит открытое окно по имени провайдера; пока окно этого провайдера открыто, его кнопка показывает загрузку и недоступна (MK-01). Окно читает список при монтировании и на «Повторить». Поля строки правки и раскрытой части — поля диалога модели, вынесенные так, чтобы их рисовали и диалог, и строка; правила полей и построение тела создания тоже общие. После 201 окно зовёт `reloadAll` экрана `ModelsScreen`, который перечитывает каталог, и показывает уведомление MC-3 с «Выбрать по умолчанию», когда модели по умолчанию нужного назначения нет, как диалог модели после одной модели. Каталог моделей в той же странице получает колонку «Ответ, токенов», способности в «Назначении» и переключатели (KD-4).

**web — выбор модели и глубины в беседе**

```mermaid
---
title: "C3 · Components — web, выбор модели и глубины"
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
    defaultRenderer: elk
  themeCSS: |
    @keyframes lit_mwc3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mwc3b{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник открывает выбор модели"])
    subgraph webbox["web"]
        picker["1 · ModelPicker<br/>читает и сохраняет"]
        menu["ChatModelMenu<br/>меню и поиск"]
        choice["2 · model-choice<br/>части меню и уровень"]
        access["models<br/>список сотрудника"]
        feed["3 · FeedStore<br/>команда выбора модели"]
    end
    api(["api"])
    entry --> picker
    picker -->|"список"| menu
    menu e1@-->|"модель"| choice
    choice e2@-->|"модель и уровень"| feed
    feed e3@-->|"PUT модели беседы"| api
    picker e4@-->|"при открытии"| access
    access e5@-->|"GET моделей"| api
    api e6@-->|"MyModels"| access
    access e7@-->|"модели"| picker
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3b 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3b 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3b 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3b 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3b 8.4s linear 7.2s infinite
    class entry entry
    class picker,choice changed
    class menu new
    class feed,access,api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

Правило уровня `choiceFor` зовёт `recommendedReasoningLevel` из `contracts`, а кнопка и подменю «Глубина размышления» показывают уровень, который возвращает правило отправляемого уровня из `contracts` (KD-2). В новой беседе выбор вместо `FeedStore` уходит в `composerSeed` и едет с первым сообщением. В `FeedStore` и `composerSeed` уходит пара «модель и уровень», которую считает правило уровня. Части меню `modelMenu` строит из `MyModels`: выключенная модель в них не входит, кроме модели беседы; квота, провайдер и отсутствие вызова инструментов дают причину недоступности (AC-18.7). Модель беседы без вызова инструментов кнопка показывает с пометкой «не работает», как модель выключенного провайдера: строка `MyModel` несёт `toolCalling`.

**web — поле «Модель» в панели и редакторе**

```mermaid
---
title: "C3 · Components — web, поле «Модель»"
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
    @keyframes lit_mwc3c{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_mwc3c{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ автор открывает поле «Модель»"])
    subgraph webbox["web"]
        field["1 · ModelField, поле права,<br/>поле модели по умолчанию"]
        options["2 · modelOptions<br/>что предлагает место"]
        list["3 · ModelFieldList<br/>поле формы"]
        banner["ModelBanner, warningOf<br/>модель уже стоит"]
    end
    api(["api"])
    entry --> field
    field e1@-->|"сохранить запись"| api
    field e2@-->|"модели и причины места"| options
    options e3@-->|"строки"| list
    list e4@-->|"выбранная модель"| field
    field e5@-->|"модель записи"| banner
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_mwc3c 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3c 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3c 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3c 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3c 6s linear 4.8s infinite
    class entry entry
    class field,options,banner changed
    class list new
    class api unchanged
    class e1 w1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
```

Поля читают модели там же: редактор агента — список сотрудника `GET /api/access/models`, диалог права и модели по умолчанию — каталог администратора. Что место предлагает, задаёт таблица MK-07: редактор агента и модель чата по умолчанию делают модель без `toolCalling` недоступной с причиной «нет инструментов», диалог права её предлагает, поле эмбеддингов берёт только модели эмбеддингов с размерностью в строке (AC-19.2). Строку «Модель по умолчанию · {название}» у записи без своей модели `ModelFieldList` ставит закреплённой строкой над списком. Форма моделей по умолчанию держит на месте закреплённой строки пункт «Не выбрано».

**web — рассуждение в ленте**

```mermaid
---
title: "C3 · Components — web, рассуждение по мере генерации"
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
    @keyframes litr_mwc3d{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ поток GET /events"])
    api(["api"])
    subgraph webbox["web"]
        live["1 · стор живых данных<br/>разбор события"]
        store["2 · FeedStore<br/>черновик двух видов"]
        tofeed["3 · to-feed<br/>часть рассуждения черновика"]
        thread["4 · лента assistant-ui<br/>строка рассуждения идёт"]
        reasoning["Reasoning<br/>раскрыта, прижата к низу"]
    end
    entry --> api
    api e1@-->|"delta с видом"| live
    live e2@-->|"часть"| store
    store e3@-->|"черновик"| tofeed
    tofeed e4@-->|"сообщение draft"| thread
    thread e5@-->|"streaming"| reasoning
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3d 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3d 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3d 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3d 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_mwc3d 6s linear 4.8s infinite
    class entry entry
    class store,tofeed,thread changed
    class live,reasoning,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
```

Стор живых данных разбирает событие схемой из `contracts` и сам не меняется: поле `kind` приходит в схеме. Лента главной беседы и лента вкладки сабагента (части приходят ей вторым потоком) передают части в тот же `applyDelta`, поэтому рассуждение идёт в обеих. Строка рассуждения черновика идёт, пока у черновика нет текста ответа (KD-5); `Reasoning` уже держит её раскрытой и прижатой к низу, пока сотрудник не прокрутил ленту вверх (MK-08).

### Runtime Flows

#### Flow 1: администратор загружает модели провайдера и добавляет выбранные

**Starts when:** администратор нажимает «Загрузить модели» в строке провайдера, for AC-16.1, AC-16.2, AC-16.3, AC-16.4

```mermaid
---
title: "Flow 1 · Загрузка и добавление моделей"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mwf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mwf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mwf1 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mwf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mwf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_mwf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_mwf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_mwf1 10.8s linear 6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_mwf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_mwf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:litr_mwf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    W->>A: GET модели провайдера
    A->>P: GET списка моделей
    alt отказ, сеть или таймаут
        A-->>W: result key_rejected или unreachable
        Note over W: причина и «Повторить» на шаге «Выбор»
    else список получен
        P-->>A: модели
        A-->>W: result works, модели с inCatalogue
        Note over W: отметки и правки живут только в окне
        W->>A: POST /api/admin/models со списком
        alt модель не прошла
            A-->>W: 400, 409 или 422 с моделью
            Note over W: строка и поле с причиной, правки на месте
        else все модели верны
            A->>DB: модели и аудит каждой
            Note over A,DB: одна транзакция
            A-->>W: 201 список CatalogModel
        end
    end
```

Окно ничего не пишет в браузере: ни `localStorage`, ни адреса. После 201 оно закрывается, а экран перечитывает каталог, провайдеров и модели по умолчанию, поэтому у провайдера растёт число моделей. Отказ `MODEL_ID_TAKEN` ставит строке метку «уже в каталоге» и фокус на её «Убрать из списка» (MC-3).

#### Flow 2: сотрудник меняет модель беседы

**Starts when:** сотрудник выбирает модель или глубину в меню начатой беседы, for AC-18.1, AC-18.2, AC-18.4, AC-18.5, AC-18.7

```mermaid
---
title: "Flow 2 · Выбор модели и глубины в начатой беседе"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mwf2{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mwf2{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mwf2 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mwf2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mwf2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_mwf2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_mwf2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_mwf2 10.8s linear 6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_mwf2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_mwf2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_mwf2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    W->>A: GET /api/access/models при открытии меню
    A->>DB: модели и права сотрудника
    Note over A,DB: main, description, reasoningLevels, toolCalling
    A-->>W: MyModels
    Note over W: рекомендованные и провайдеры, уровень новой модели по правилу
    W->>A: PUT модели беседы с моделью и уровнем
    alt отказ
        A-->>W: 409 MODEL_REFUSED с причиной
        Note over W: отметка на прежнем пункте, строка ошибки
    else выбор принят
        A->>DB: выбор на следующий ход
        A-->>W: 200 выбор
        W->>A: GET вида беседы
        A-->>W: модель и уровень беседы
        Note over W: меню закрыто, фокус в поле сообщения
    end
```

Принятый выбор закрывает меню, и фокус переходит в поле сообщения (TC-01). Отказ оставляет меню открытым и перечитывает список моделей, потому что причина могла появиться после открытия меню. Выбор той модели или глубины, что уже стоит, только закрывает меню. В новой беседе запроса нет: выбор ложится в `composerSeed`.

#### Flow 3: модель рассуждает, лента показывает рассуждение

**Starts when:** шаг агента вызывает рассуждающую модель, пока сотрудник смотрит беседу, for AC-20.1, AC-11.2, AC-11.3

```mermaid
---
title: "Flow 3 · Рассуждение в ленте по мере генерации"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_mwf3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_mwf3{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_mwf3 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_mwf3 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_mwf3 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_mwf3 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_mwf3 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_mwf3 9.6s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_mwf3 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_mwf3 9.6s linear 8.4s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant W as web
        participant A as api
        participant DB@{ "type": "database" } as Postgres
    end
    W->>A: GET /events, поток беседы
    A-->>W: delta reasoning со смещением 0
    Note over W: строка рассуждения раскрыта, подпись мерцает
    A-->>W: delta reasoning, следующая часть
    A-->>W: delta text со смещением 0
    Note over W: строка свёрнута, текст рассуждения сохранён
    A->>DB: коммит шага с ответом и рассуждением
    Note over A,DB: полный текст рассуждения в истории
    A-->>W: событие изменения беседы
    W->>A: GET истории беседы
    A-->>W: история с рассуждением
```

Часть, которая потерялась в потоке, лента не просит повторить: её смещение не совпадает с длиной черновика своего вида, часть отбрасывается, и полный текст приходит с историей. Без потока, например после перезагрузки страницы, строка рассуждения сразу берёт текст из истории (AC-11.3).

### Contract Definitions

Часть потребляет маршруты, поля и причины из [design-catalogue.md](./design-catalogue.md#для-части-web) и событие `delta`, правило отправляемого уровня и `recommendedReasoningLevel` из `contracts` по [design-runtime.md](./design-runtime.md#для-части-web). Новых маршрутов и полей она не вводит.

**`ChatModelMenu`** — меню модели беседы; его ставит `ModelPicker` в каждом поле ввода, куда пишет сотрудник. Вид, состояния и доступность — по [выбору модели беседы](../../../apps/storybook/src/conversation/model-picker.stories.tsx).

- Вход: список моделей с его состоянием чтения и повтором, выбранные модель и уровень, новая ли беседа, идёт ли ответ, тренерская ли беседа. Открытие можно держать снаружи: так строка квоты открывает то же меню.
- Событие — выбор пары «модель и уровень». Сохраняет его вызывающий; его отказ меню показывает словами вызывающего и остаётся открытым.
- Само меню ничего не читает: список и повтор чтения даёт вызывающий.

**`ModelFieldList`** — поле «Модель» формы. Вид, состояния и доступность — по [списку моделей](../../../apps/storybook/src/conversation/model-list.stories.tsx).

- Вход: строки моделей, выбранная модель и необязательная закреплённая строка. Строка несёт id модели, название, необязательную вторую подпись (размерность у эмбеддингов) и текст причины недоступности или его отсутствие; провайдера список берёт из id.
- Режим выбирает число строк без закреплённой: до восьми — `Select`, с девятой — поиск и группы по провайдерам.
- Событие — выбор доступной модели или закреплённой строки; он закрывает окно, а сохраняет его кнопка формы.
- Состояния загрузки и ошибки загрузки с «Повторить» передаёт вызывающий.

**Как экраны показывают ошибки сервера**

- `ProviderModelsLoad` с `result` `key_rejected` или `unreachable` — состояние Error шага «Выбор» с текстом проверки подключения (model-providers MC-6) и «Повторить».
- `POST /api/admin/models`: `VALIDATION_FAILED` с путём `models.<номер>.<поле>` — ошибка поля в строке с этим номером; `MODEL_ID_TAKEN` — ошибка формы MC-3 и метка строки `model`; `MODEL_PROVIDER_INVALID` и другие ошибки — ошибка формы MC-3 с причиной. В диалоге модели, который шлёт одну модель, `MODEL_ID_TAKEN` — ошибка поля «Имя модели у провайдера».
- `PATCH /api/admin/models/:id` из переключателя — переключатель возвращается, под строкой причина MC-5.
- 409 `MODEL_REFUSED` с причинами `model_disabled`, `tools_not_supported`, `reasoning_not_supported` — строка ошибки меню MC-6; та же причина в ответе на первое сообщение — строка под полем ввода.
- 422 `RECORD_REJECTED` и `MODEL_DEFAULT_INVALID` с причиной `tools_not_supported` — ошибка формы MC-7.
- `failureReason` `model_disabled` и `tools_not_supported` — тексты MC-8 в блоке ошибки ответа и в строке события.

### State Transitions and Invariants

Окно загрузки моделей переходит между шагами так.

```mermaid
---
title: "Состояния окна загрузки моделей"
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
    [*] --> Загрузка
    Загрузка --> Выбор: список
    Загрузка --> Ошибка: отказ провайдера
    Ошибка --> Загрузка: Повторить
    Выбор --> Проверка: Далее
    Проверка --> Выбор: Назад или убрана последняя строка
    Проверка --> Добавляем: Добавить без пустых полей
    Добавляем --> Проверка: отказ сервера
    Добавляем --> [*]: 201
    Выбор --> [*]: Отмена
    Проверка --> [*]: Отмена
```

**Invariants**

1. Закрытое окно не оставляет ни списка, ни отметок, ни правок: следующее открытие начинает с «Загрузки».
2. Строки шага «Проверка» — ровно отмеченные модели в порядке шага «Выбор»; убранная строка снимает свою отметку.
3. Модель с отметкой «уже в каталоге» нельзя отметить, поэтому её строки на шаге «Проверка» нет, пока сервер не назовёт её отказом `MODEL_ID_TAKEN`.
4. Отказ сервера не стирает ни одной правки.

## Security Considerations

- **Authentication & Authorization**: новых входов нет. Окно загрузки и переключатели стоят на странице «Модели», которая есть только в панели администратора; сервер закрывает маршруты `@AdminOnly()` (design-catalogue, Security Considerations).
- **Input Validation**: обязательные поля и предел ответа проверяют правила формы на экране; окончательно проверяет сервер. Описание и название модели от провайдера выводятся как текст, без разметки.
- **Sensitive Data Handling**: ключ провайдера в браузер не приходит: загрузка идёт по имени провайдера. Лог веба при ошибке пишет метод, путь, статус и код через `describeApiError`, без тел запросов и ответов. Текст рассуждения в лог не попадает.

## Risks and Mitigation

- **Сотня полей в строках правки** — шаг «Проверка» с десятками моделей тормозит при вводе цен; вероятность низкая, администратор отмечает модели десятками, а не сотнями. Раскрытая часть строки рисуется, только пока строка раскрыта.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-05 | Выбор показывает отправляемый уровень по правилу из `contracts` (KD-2), ключ `off` среди уровней удаляется; пункт «Не выбрано» формы моделей по умолчанию остаётся на месте закреплённой строки; открытых вопросов нет |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-26 | По коду: части ответа лента вкладки сабагента получает вторым потоком событий |
| 1.4 | 2026-12-30 | По коду: список моделей — два компонента, `ModelMenuList` и `ModelFieldList` |
| 1.5 | 2027-01-02 | По коду: меню модели беседы — рекомендованные, провайдеры в подменю, один поиск с девятой модели, выбор закрывает меню; компонент меню — `ChatModelMenu` (Snapshot, KD-1, KD-2, C3, Flow 2, Contract Definitions, Building-block Inventory, Risks) |
