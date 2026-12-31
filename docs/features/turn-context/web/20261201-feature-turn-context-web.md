---
feature: turn-context
part: web
design: design-web.md
temporary: true
---

# Work Plan: Контекст хода и управление ходом — web

## Snapshot

**Overview.** План строит часть `web` по `design-web.md` (DD) в шесть вертикальных фаз, в том порядке, в каком серверный план [20261201-feature-turn-context-server.md](../server/20261201-feature-turn-context-server.md) (дальше «серверный план») выдаёт контракты: пояс браузера (фаза 1, после серверной фазы 2), выбор модели и рассуждение в ленте (фаза 2, после серверных 3 и 4), «Повторить» (фаза 3, после 5), «В очереди» (фаза 4, после 7), отметка рассуждения и предел в панели администратора (фаза 5, после 3 и 7), переключатель «Сначала согласовать» и карточка «Порядок действий» (фаза 6, после 8). Подход — vertical slices: каждая фаза заканчивается экраном, который исполнитель проверяет в настоящем браузере. Серверные фазы чинят в `apps/web` только сборку нейтральными значениями; фаза веба заменяет их поведением.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия: заменённое удаляется в той же фазе вместе со своими тестами; без слоёв совместимости и защит сверх DD (корневой `CLAUDE.md`, `apps/web/CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first, строками в уже существующих тестовых файлах. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Существующие `src/test/int/*.int.test.tsx` правятся только так, чтобы веб собирался и тест не утверждал заменённое поведение; локально они не запускаются.
- **Конец фазы.** По одной тяжёлой команде: `pnpm --filter web typecheck`, `pnpm --filter web lint`, `pnpm --filter web exec vitest run <тронутые unit-файлы>`. Затем проверка в браузере (Notes, «Проверка в браузере»). Чего не запускали — одной строкой в Investigation Notes.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки (`docs/features/turn-context/design-server.md`, `design-web.md`, `design-web.md.tmp`). Оркестратор коммитит после каждой фазы явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана; правка DD, UXRD или спецификации — через владельца документа с точным текстом.
- **Платные вызовы** модели в проверке в браузере — только с разрешения оркестратора при запуске фазы: оценка в фазе, фактическая цена в Investigation Notes, стоп при неконтролируемом расходе.
- **План написан раньше серверного кода.** Перед работой прочитать фактические схемы в `packages/contracts` и правки `apps/web` из коммитов серверных фаз (`git log --oneline -- apps/web`); строки из Notes — по имени символа, номера строк уже могли сдвинуться.

- **Does not change**: стопка ожидания, лоток очереди и полоса агентов как механизм, путь ответа на карточку решения, поле ввода страницы агента, бокового чата «В стороне», пробного прогона и обучения, компонент строки рассуждения, пояс по умолчанию в окне расписания (DD §Snapshot, §Part Out of scope).
- **Biggest risk**: нижний ряд поля ввода на 360 px — «+», переключатель, кнопка модели, голосовой ввод и «Отправить» в одну строку (DD §Risks). Фаза 2 проверяет ряд с кнопкой модели, фаза 6 — полный ряд.
- **Open questions**: одна, см. Notes «Открытые вопросы» (`startModel` в серверном плане).
- **Design items no phase covers**: integration/E2E-доказательства FR-07…FR-12 — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Пояс браузера уходит на сервер
**Purpose**: сотрудник, открывший Overture OS в другом поясе, отправляет следующее сообщение уже с поясом браузера; экрана нет.
**Gate**: серверный план, фаза 2 — все пункты отмечены; иначе стоп и отчёт оркестратору.

#### Patterns
- `docs/code-system/patterns/web-api-client.md` — вызов сохранения пояса в клиенте `authApi`

#### Contracts
- DD KD-7, §Acceptance Criteria FR-07, §Contract Definitions «Error handling» (отказ пояса — только лог), §Security — implements
- `design-server.md` §Contract Definitions `GET /api/auth/me` (`timeZone`), `PUT /api/auth/me/time-zone` — consumes; reproduce exactly: тело запроса, коды ответа

#### Work Items
- [x] 1. После чтения текущего пользователя оболочка чата один раз за загрузку страницы сравнивает пояс браузера с `timeZone` сотрудника и при расхождении сохраняет пояс браузера; при совпадении запроса нет; отказ записан в лог, сотрудник ничего не видит — covers KD-7, AC-07.1, AC-07.2, DD §AC FR-07
- [x] 2. Общие ответы MSW тестов оболочки отвечают на сохранение пояса 204: vitest работает в поясе `Europe/Berlin`, пояс фикстуры текущего пользователя с ним не совпадает, и без ответа по умолчанию каждый тест оболочки падает на необработанном запросе — covers KD-7 (тестовая обвязка)

#### Proof Obligations
- AC-07.1, AC-07.2 — `integration`, шаг тестов (Notes). Unit-теста нет: сравнение двух строк тривиально.

#### Operational Verification
- Экранов нет, ширины и темы не проверяются. В браузере (Notes, «Проверка в браузере»): из страницы (`evaluate_script` → `fetch`) сохранить пояс `Asia/Novosibirsk`, перезагрузить — во вкладке сети один `PUT /api/auth/me/time-zone` с поясом браузера, 204; ещё раз перезагрузить — запроса нет; в консоли ошибок нет.

#### Investigation Notes
- `TimeZoneSync` (`features/shell/time-zone-sync.tsx`) повторяет форму `ThemeSync`: решает по первому прочитанному `user`, пояс браузера — `Intl.DateTimeFormat().resolvedOptions().timeZone`; отказ — `logger.error('time zone: save failed', describeApiError(...))`. `authApi.saveTimeZone` берёт тело `TimeZoneBody` из контрактов. Локальное значение `CurrentUser.timeZone` после сохранения не обновляется: решение принимается один раз за монтирование оболочки.
- Браузер (`ui-check`, пояс браузера `Asia/Nicosia`): после `PUT` `Asia/Novosibirsk` из страницы и перезагрузки — один `PUT /api/auth/me/time-zone` с телом `{"timeZone":"Asia/Nicosia"}`, 204; следующая загрузка — запроса нет, ошибок консоли нет. База вернулась к исходному `Asia/Nicosia`. Посторонний сбой: `GET /api/threads/c064f8d6-…/history` на базе разработки отвечает 500 — к фазе не относится.
- Не запускали: unit-тестов у тронутых файлов нет (Proof Obligations — только integration); `src/test/int/*` не запускались по правилам плана.
- Files changed: `apps/web/src/features/shell/time-zone-sync.tsx`, `apps/web/src/features/shell/chat-shell.tsx`, `apps/web/src/features/auth/auth-api.ts`, `apps/web/src/test/msw-server.ts`

### Phase 2: Выбор модели и рассуждение в ленте
**Purpose**: сотрудник видит и меняет модель и уровень рассуждения беседы из нижнего ряда поля ввода, а лента показывает рассуждение ответа.
**Gate**: серверный план, фазы 3 и 4 — все пункты отмечены, и в `MyModelsSchema` есть `startModel` и `reasoning` (Notes, вопрос 1); иначе стоп и отчёт оркестратору.

#### Patterns
- `docs/code-system/patterns/read-on-open.md` — список моделей читается при монтировании и перечитывается при каждом открытии меню
- `docs/code-system/patterns/shell-store.md` — выбор новой беседы в `composerSeed` под целью новой беседы
- `docs/code-system/patterns/web-api-client.md` — маршрут выбора, поля сообщения, функция области доступа для фразы причины `MODEL_REFUSED`
- `docs/code-system/patterns/feed-widget.md` — часть рассуждения ответа идёт в существующую строку рассуждения
- `docs/code-system/patterns/interface-text.md` — MC-1…MC-3 в каталогах `en` и `ru`

#### Contracts
- DD KD-1, KD-2 (узел правой группы, только `SeededComposer`), Flow 1, Flow 2 (выбор), §Contract Definitions «Error handling» (`MODEL_REFUSED` в беседе и на первом сообщении, `THREAD_NOT_FOUND`), Invariants 2 (выбор) и 4, §Risks (360 px; отметка пункта слева — свой пункт на примитивах меню, общий `RadioItem` не меняется), §Part Out of scope (строка рассуждения) — implements
- `design-server.md` §Contract Definitions `PUT /api/threads/:threadId/model`, `POST /api/threads/:threadId/messages` (`model`, `reasoning`), `GET /api/threads/:threadId/history` (`chat.model`, `chat.reasoning`), `GET /api/access/models` (`reasoning`, `startModel`), «Выбор модели и уровня: поля», ошибка `MODEL_REFUSED`, «Записи истории» (`model_answer.reasoning`) — consumes; reproduce exactly: значения `reasoning`, список причин `reason`, коды и статусы
- `uxrd.md` TC-01, Screen 1 (таблица состояний), Accessibility (порядок Tab, меню модели), Responsive Behavior (768 и 480 px), MC-1, MC-2, MC-3; `apps/storybook/src/conversation/model-picker.stories.tsx`, `bottom-sheet.stories.tsx` — reproduce exactly

#### Work Items
- [x] 1. Клиент веба сохраняет выбор маршрутом выбора и несёт `model` и `reasoning` в теле сообщения; функция области доступа переводит причину `MODEL_REFUSED` во фразу MC-2 по группам DD §Error handling, и ей же `describeLibraryError` строит MC-3; лог пишет описание `describeApiError` без текста сообщения — covers DD §Contract Definitions «Error handling», DD §Security, Building-block «текст отказа выбора модели»
- [x] 2. В начатой беседе кнопка в начале правой группы нижнего ряда показывает модель и уровень из вида беседы (MC-1); меню — разрешённые модели, неработающие в конце, недоступны и с причиной, группа уровня только у модели с отметкой `reasoning`; выбор сохраняется командой стора ленты с перечитыванием вида, пункт показывает «Сохраняем», меню остаётся открытым; уровень уходит вместе с моделью по правилу KD-1; отказ оставляет прежнюю отметку и строку MC-2; `THREAD_NOT_FOUND` показывает беседу удалённой; пока корень работает, в меню строка о текущем ответе — covers AC-08.1, AC-08.2, AC-08.3, AC-02.4, AC-02.5, KD-1, Flow 1, Invariant 4
- [x] 3. В новой беседе до первого сообщения кнопка показывает `startModel` (уровень «выключено», слово уровня на кнопке не пишется — model-picker.stories.tsx, Anatomy), «Модель не работает» для модели вне работающих и подпись «Модель беседы» без `startModel`; выбор лежит под целью новой беседы и уходит полями первого сообщения, без выбора поля не уходят; принятое сообщение стирает выбор, отказ `MODEL_REFUSED` оставляет выбор и текст, а под полем ввода стоит строка MC-3 — covers AC-08.4, AC-02.10, KD-1, Flow 2, Invariant 2, DD §AC FR-08
- [x] 4. Состояния кнопки по Screen 1: скелетон при загрузке, недоступна с подсказкой MC-2 при пустом списке; ниже 768 px меню — нижний лист, ниже 480 px — узкая кнопка с иконкой `Brain`; кнопки нет в поле ввода страницы агента, бокового чата, пробного прогона и обучения — covers KD-2, `uxrd.md` Screen 1, Responsive Behavior
- [x] 5. Лента ставит часть рассуждения ответа перед его текстом, когда `model_answer.reasoning` не пусто; её рисует прежняя строка рассуждения — covers AC-02.6, DD §Part Out of scope
- [x] 6. Существующие int-тесты, которые находят кнопки нижнего ряда по позиции или порядку Tab, а также ожидания тела сообщения без новых полей, исправлены только до сборки и текущего поведения (`rg -n "getAllByRole\('button'|\.tab\(|sendKey" apps/web/src/test/int`) — covers KD-2

#### Proof Obligations
- KD-1 (уровень едет с моделью) — `unit`, одна таблица правила для начатой и новой беседы: модель без отметки при текущем «высоком» — `off`; модель с отметкой — текущий уровень; явный выбор уровня — он сам — красная, если модель без отметки уходит с уровнем выше «выключено» (сервер отклонил бы `reasoning_not_supported`).
- AC-02.6 — `unit`, строки в тестах `toFeed`: ответ с рассуждением — часть рассуждения перед текстом; `reasoning: null` — части нет — красная, если рассуждение теряется или встаёт после текста.
- AC-08.1–AC-08.4, AC-02.10 (сторона веба), MC-2, MC-3 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере (Notes) на ≥1280, ~900 и 360 px, светлая и тёмная. До фазы 5 отметку рассуждения у модели ставить запросом из страницы администратора (`evaluate_script` → `fetch` правки модели по `/api/admin/models`). Начатая беседа: кнопка показывает модель; меню на ≥1280 над кнопкой, на 360 — нижний лист; выбрать «Высокий» — меню открыто, кнопка «… · высокий», после перезагрузки выбор на месте; Esc возвращает фокус на кнопку. Новая беседа: кнопка показывает `startModel` без слова уровня; выбрать «Высокий», отправить вопрос, требующий размышления — в ленте строка рассуждения перед ответом (платно, Haiku, оценка < $0.02). 360 px: ряд в одну строку, без горизонтальной прокрутки. Отказ выбора в браузере на одной модели не воспроизводится — его доказывает шаг тестов. В конце снять отметку рассуждения.

#### Investigation Notes
- `ModelPicker` (`features/chat/thread/model-picker.tsx`) стоит только в `SeededComposer` через новый узел `picker` в `ComposerAction`; правило KD-1, порядок строк меню и «модель работает» — чистые функции `features/chat/model-choice.ts` (`choiceFor`, `menuRows`, `isWorking`). Свой пункт меню на `MenuPrimitive.RadioItem` (отметка слева, `closeOnClick={false}`); класс строки меню вынесен экспортом `DROPDOWN_MENU_ROW` из `dropdown-menu.tsx`, общий `RadioItem` не тронут. Нижний лист ниже 768 px даёт сама обёртка `DropdownMenuContent`.
- Команда `FeedStore.chooseModel` (PUT, затем перечитывание; лог и `THREAD_NOT_FOUND` — общий `command`); `send` принимает `options.choice`, `threadsApiClient.sendThreadMessage` принимает поля тела `ThreadMessageFields` и шлёт только заданные. Выбор новой беседы — `composerSeed.choices` / `choose(target, choice|null)`: путь первого сообщения читает его до `initialize()`, не переносит на созданную беседу и стирает после принятого сообщения; при отказе он остаётся на `NEW_THREAD_TARGET`.
- Фразы причины `MODEL_REFUSED` — `modelRefusedReasonText` и `modelChoiceFailureText` в `features/admin/access-texts.ts`; MC-3 — случай `MODEL_REFUSED` в `describeLibraryError` для `first_message`. Причины недоступности в меню берутся из готовых ключей `admin.models.unavailable.*` (model-providers MC-8); «квота исчерпана» — новый ключ `chat.composer.model.quota`; подсказка «нечего выбрать» — существующий `errors.noModelsAllowed`.
- Решения, которых спецификация не задаёт: модель беседы, которой нет в списке (не разрешена), стоит первой, недоступной, с меткой «Off» без причины и названием `formatModel(id)`; при ошибке чтения списка кнопка работает без пометки «не работает», меню показывает только то, что известно. Отметка «рассуждает» у модели читается из списка, поэтому группа уровня исчезает после перечитывания списка при открытии меню.
- Отклонение от плана: unit-тест правила KD-1 — новый файл `features/chat/model-choice.test.ts` (у правила нет существующего тестового файла); строки AC-02.6 — в `to-feed.test.ts`. Пункт 6: int-тестов, которые надо было править, нет — без выбора тело сообщения прежнее, поиска кнопок нижнего ряда по позиции и `.tab(` нет, ответ по умолчанию на `GET /api/access/models` в `msw-server.ts` уже был (пустой список → кнопка «нечего выбрать»).
- Браузер (`ui-check`, 1366, 900, 360 touch; светлая и тёмная; скриншоты в `D:\git\github\ai\overture-os-ui-check\turn-context\`): новая беседа — кнопка «Haiku» без слова уровня, меню над кнопкой у правого края; «High» — меню открыто, кнопка «Haiku · high»; Esc вернул фокус на кнопку; вопрос с «High» — в ленте строка «Reasoning» перед ответом, в виде беседы `reasoning: high`; после отправки новая беседа снова «Haiku» без уровня. Начатая беседа — «Medium» сохранён PUT, меню открыто, после перезагрузки «medium». Отказ воспроизведён: снята отметка модели при открытом меню, «High» → строка «Couldn't choose: model can't reason», отметка на прежнем, группа уровня ушла. 360: «+», кнопка модели (Haiku + иконка Brain, 92 px), «Отправить» в один ряд по 40 px, без горизонтальной прокрутки; меню — нижний лист. На странице агента кнопки нет. Ошибок консоли нет (кроме ожидаемого 409).
- Цена: один ответ Haiku с рассуждением и заголовок беседы — около $0.0016 (расход месяца 0.01332 → 0.01493). Отметка `reasoning` у `anthropic/claude-haiku-5-5` возвращена в `false`. Оставлена тестовая беседа «Checking if 391» (`b2a392ff-2e15-46b4-b05e-6c960ba71651`, выбор `medium`).
- Не запускали: `src/test/int/*` (по правилам плана), `knip`, `build`.
- Files changed: `apps/web/src/features/chat/thread/model-picker.tsx`, `apps/web/src/features/chat/model-choice.ts`, `apps/web/src/features/chat/model-choice.test.ts`, `apps/web/src/features/chat/thread/thread.aui.tsx`, `apps/web/src/features/chat/feed/feed-store.ts`, `apps/web/src/features/chat/feed/use-feed-runtime.ts`, `apps/web/src/features/chat/feed/to-feed.ts`, `apps/web/src/features/chat/feed/to-feed.test.ts`, `apps/web/src/features/chat/composer-seed.ts`, `apps/web/src/features/chat/threads-api-client.ts`, `apps/web/src/features/admin/access-texts.ts`, `apps/web/src/features/library/library-errors.ts`, `apps/web/src/components/ui/dropdown-menu.tsx`, `apps/web/src/i18n/translations/{en,ru}/chat.json`, `apps/web/src/i18n/translations/{en,ru}/errors.json`

### Phase 3: «Повторить» у упавшего ответа
**Purpose**: сотрудник повторяет упавший ответ главного агента кнопкой в блоке ошибки, и новый ответ идёт ниже.
**Gate**: серверный план, фаза 5 — все пункты отмечены; иначе стоп.

#### Patterns
- `docs/code-system/patterns/web-api-client.md` — маршрут повтора в `threadsApiClient`
- `docs/code-system/patterns/interface-text.md` — MC-7, model-providers MC-11

#### Contracts
- DD KD-4, Flow 3, §State Transitions (диаграмма повтора, Invariant 1), §Contract Definitions «Error handling» (`RETRY_NOT_AVAILABLE`, другая ошибка, `THREAD_NOT_FOUND`) — implements
- `design-server.md` §Contract Definitions `POST /api/threads/:threadId/retry`, `chat.retryable` — consumes; reproduce exactly: коды 202/404/409
- `uxrd.md` TC-04, Screen 3 (таблица состояний повтора), Accessibility («Повторить»), MC-7; `docs/features/model-providers/uxrd.md` MC-11 (две формы `provider_unavailable`) — reproduce exactly

#### Work Items
- [x] 1. Стор ленты получает команду повтора: зовёт маршрут повтора и перечитывает вид беседы, как прерывание; `THREAD_NOT_FOUND` показывает беседу удалённой — covers KD-4, Flow 3, DD §Error handling
- [x] 2. Блок ошибки последнего сообщения ленты при `chat.retryable` показывает «Повторить» (`outline`, `sm`, `RotateCcw`); у старых блоков, после нового сообщения, при отказе по квоте и отключённой учётной записи, у сабагента и на странице агента кнопки нет — covers AC-10.1, AC-10.2, AC-10.3, Invariant 1
- [x] 3. Состояния блока по диаграмме DD: «Повторяем» (индикатор, кнопка недоступна, фокус на кнопке), принятый повтор убирает кнопку перечитанным видом и переводит фокус на текст блока, `RETRY_NOT_AVAILABLE` — строка «Беседу уже продолжили» (`status`), другая ошибка — кнопка доступна и строка «Не удалось повторить» (`alert`); в момент нажатия объявление оболочки один раз «Повторяем ответ» — covers KD-4, DD §AC FR-10, §State Transitions
- [x] 4. Текст блока для `provider_unavailable` — model-providers MC-11 в двух формах; существующие ожидания старого текста (константа `UNAVAILABLE` в `model-providers-web.int.test.tsx`, строка в `access-texts.test.ts`) ждут новый — covers DD §AC FR-10 (MC-11)

#### Proof Obligations
- AC-10.1–AC-10.3, Invariant 1, состояния повтора — `integration`, шаг тестов (Notes). Unit-теста нет: правило видимости — условие в компоненте над видом беседы.
- MC-11 — существующая строка `access-texts.test.ts`, обновлённая пунктом 4.

#### Operational Verification
- Проверка в браузере на трёх ширинах и в обеих темах. Сбой: выключить провайдера Anthropic в панели администратора, отправить сообщение — блок ошибки с «Повторить»; включить провайдера, нажать — индикатор, кнопка уходит, фокус на тексте блока, ниже новый ответ (платно, < $0.01). Перезагрузка после нового упавшего ответа — кнопка на месте; новое сообщение после сбоя — кнопки нет. «Беседу уже продолжили»: упавшая беседа открыта в двух вкладках, повтор в первой, затем «Повторить» во второй. «Не удалось повторить»: нажать при остановленном API. Вернуть провайдера включённым.

#### Investigation Notes
- `ReplyErrorBlock` вынесен из `thread.aui.tsx` в `features/chat/thread/reply-error.tsx`; состояния повтора — локальное состояние блока, видимость — `isLast` сообщения и `chat.retryable` вида беседы. Блок ошибки строит только вид `thread` (`to-feed.ts`), поэтому страница агента и сабагент кнопки не получают без отдельного условия.
- Кнопка во время «Повторяем» — `aria-disabled`, а не `disabled`: так фокус остаётся на ней. После `RETRY_NOT_AVAILABLE` кнопка тоже уходит, и фокус переходит на текст блока, как после принятого повтора (UXRD называет только принятый повтор).
- TH-08 требует перенос текста по словам: убран прежний `line-clamp-2` (на 360 px текст MC-11 обрезался). Кнопке добавлен `aria-describedby` на текст ошибки (chat-shell UXRD, Accessibility).
- Проверка в браузере (1366, 900, 360 с касанием; светлая и тёмная): «Повторить», «Повторяем» (индикатор, `aria-disabled`, фокус на кнопке, объявление «Retrying the answer»), принятый повтор (кнопка ушла, фокус на тексте, новый ответ ниже), «Не удалось повторить» (сеть выключена эмуляцией, кнопка доступна, фокус на ней), «Беседу уже продолжили» (вторая вкладка с подменой `fetch`, которая держит старый вид беседы; настоящий 409), новое сообщение после сбоя и новый сбой после повтора — кнопка только у последнего блока; текст MC-11 `provider_unavailable` — подменой причины в ответе истории. Провайдер Anthropic выключали и включили обратно; тестовая беседа удалена. Цена — $0.0017 (одно сообщение и один повтор на Haiku).
- Не запускали: int/e2e (CI), `knip` и `build` (гейт после фазы 6).
- Files changed: `apps/web/src/features/chat/thread/reply-error.tsx`, `apps/web/src/features/chat/thread/thread.aui.tsx`, `apps/web/src/features/chat/feed/feed-store.ts`, `apps/web/src/features/chat/threads-api-client.ts`, `apps/web/src/i18n/translations/{en,ru}/{chat,announce,errors}.json`, `apps/web/src/features/admin/access-texts.test.ts`, `apps/web/src/test/int/model-providers-web.int.test.tsx`

### Phase 4: «В очереди»
**Purpose**: агент, который ждёт места из-за предела работающих агентов, показан «В очереди» в ленте, полосе агентов и на странице агента.
**Gate**: серверный план, фаза 7 — все пункты отмечены; иначе стоп.

#### Patterns
- `docs/code-system/patterns/feed-widget.md` — строка `queued` в `FEED_WIDGETS`, лёгкая строка без раскрытия
- `docs/code-system/patterns/interface-text.md` — MC-8

#### Contracts
- DD KD-5, §Contract Definitions «Записи `FEED_WIDGETS`» (`queued`) и «Вид статуса агента», Invariant 3, §Risks (строка `queued` вне истории) — implements
- `design-server.md` §Contract Definitions `waitReason` в виде беседы и в виде агента — consumes; reproduce exactly: значение `agent_limit`
- `uxrd.md` TC-05, Screen 3 (очередь), Accessibility («Очередь»), MC-8; `apps/storybook/src/layout/agent-status.stories.tsx` (вид «В очереди»), `agent-run-card.stories.tsx` — reproduce exactly

#### Work Items
- [x] 1. Модуль статуса выводит вид из `status` и `waitReason` (только `working` с `agent_limit` даёт `queued`), и `AgentStatus` рисует вид «В очереди» во всех своих вариантах; перечисление статусов контракта и таблицы по нему не меняются — covers KD-5, Invariant 3
- [x] 2. Полоса агентов, строка хода, шапка, сведения и дерево на странице агента показывают «В очереди» по `waitReason` своего узла или агента; в полосе — только когда места ждёт сам агент, а не его сабагенты — covers AC-11.2, AC-06.4 (экран)
- [x] 3. При `chat.waitReason`, равном `agent_limit`, и без черновика в конце ленты стоит завершённое сообщение ассистента с лёгкой строкой `queued` (метка и MC-8); «Отправить» и «Прервать» работают; когда место освободилось, строка уходит и начинается черновик — covers AC-11.1, AC-11.3, KD-5
- [x] 4. Стор ленты объявляет MC-8 один раз при переходе `waitReason` из `null` в `agent_limit`; смена на «Работает» не объявляется — covers DD §AC FR-11

#### Proof Obligations
- KD-5, Invariant 3 — `unit`, строки в тестах `toFeed`: `agent_limit` без черновика — последнее сообщение со строкой `queued`; с черновиком — строки нет; агент полосы без своего `waitReason`, чей сабагент в очереди, — «Работает» — красная, если строка остаётся при черновике или полоса берёт причину поддерева.
- DD §AC FR-11 (одно объявление) — `unit`, строка в тестах стора ленты: два перечитывания подряд с `agent_limit` дают одно объявление — красная, если объявление повторяется на каждом чтении.
- AC-11.1–AC-11.3 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере на трёх ширинах и в обеих темах. Предел 1 ставить запросом из страницы (`evaluate_script` → `fetch` `PUT /api/admin/settings/running-agents`, форма появится в фазе 5). В беседе A попросить чат запустить глубокого агента с долгой задачей; пока он работает, отправить сообщение в беседе B — в ленте B строка «В очереди» с пояснением, затем она сменяется ответом. Два сабагента одной беседы — второй «В очереди» в полосе и строке хода, на странице агента — в шапке. Платно, оценка < $0.05. Вернуть предел 4.

#### Investigation Notes
- Вид статуса — `AgentStatusView` (шесть статусов и `queued`) и чистая функция `agentStatusView({ status, waitReason })` в `components/agent-status.tsx`; `AgentStatus` принимает вид, `Hourglass` цветом `text-muted-foreground`, метка `agents.status.queued`. Её зовут полоса, строка хода, шапка, сведения и дерево страницы агентов. `StripAgent` несёт `waitReason` своего узла, вид считает компонент полосы; сортировка полосы не тронута («В очереди» — среди работающих).
- Строка ленты — часть `FEED_PART.queued` без данных (`QueuedPartData = Record<string, never>`), строка `QueuedLine` в `cards/event-line.tsx`; `toFeed` ставит сообщение `queued` (вид `part`, `complete`) последним, только когда черновика нет. На 360 пояснение переносится рядом с меткой, а не под ней. Объявление — в `announce()` стора ленты, только при перечитывании (первая загрузка, как и прежде, ничего не объявляет).
- Отклонение от плана: проверка «два сабагента одной беседы» и шапка/дерево сделаны подменой `fetch` (`initScript`, `waitReason` в ответе истории и списка агентов), а не настоящим запуском: очередь сабагента держится секунды и стоит денег. Настоящий путь проверен на двух беседах при пределе 1: в ленте B строка «Queued · starts when one of your agents finishes», «Interrupt» доступна, объявление MC-8 прозвучало один раз, затем строка ушла и пришёл ответ.
- Браузер (`ui-check`; 1366, 900, 360 с касанием; светлая и тёмная; `D:\git\github\ai\overture-os-ui-check\turn-context\queued-*.png`): строка ленты, полоса («Berry Picker ⌛ Queued», «Metrics review ⟳ Working»), строка хода (метка и на 360 иконка с именем «Queued»), шапка страницы агента (≥768), строка сведений (360), дерево «Агенты». Горизонтальной прокрутки на 360 нет, ошибок консоли нет. Предел возвращён в 4, тестовые беседы удалены. Цена — около $0.005 (четыре ответа Haiku и заголовки; расход месяца 0.0166 → 0.0214).
- Не запускали: int/e2e (CI), `knip` и `build` (гейт после фазы 6).
- Files changed: `apps/web/src/components/agent-status.tsx`, `apps/web/src/features/chat/feed/to-feed.ts`, `apps/web/src/features/chat/feed/to-feed.test.ts`, `apps/web/src/features/chat/feed/feed-store.ts`, `apps/web/src/features/chat/feed/feed-store.test.ts`, `apps/web/src/features/chat/feed/feed-widgets.tsx`, `apps/web/src/features/chat/cards/event-line.tsx`, `apps/web/src/features/chat/cards/agents-strip.tsx`, `apps/web/src/features/chat/cards/run-card.tsx`, `apps/web/src/features/agents/agent-header.tsx`, `apps/web/src/features/agents/agent-meta.tsx`, `apps/web/src/features/agents/agent-tree.tsx`, `apps/web/src/i18n/translations/{en,ru}/{agents,announce}.json`

### Phase 5: Отметка рассуждения и предел в панели администратора
**Purpose**: администратор отмечает модели, которые умеют рассуждать, и задаёт предел работающих агентов на сотрудника.
**Gate**: серверный план, фазы 3 и 7 — все пункты отмечены (к этой фазе уже так).

#### Patterns
- `docs/code-system/patterns/read-on-open.md` — форма предела читает значение при открытии вкладки и перечитывает после сохранения
- `docs/code-system/patterns/web-api-client.md` — группа `adminApi.runningAgents`, отказ через `describeAdminError`
- `docs/code-system/patterns/interface-text.md` — MC-9, MC-10

#### Contracts
- DD KD-6, §Contract Definitions «Error handling» (`VALIDATION_FAILED` от предела), §Security (`AdminGate`, `ADMIN_REQUIRED`) — implements
- `design-server.md` §Contract Definitions `/api/admin/models` (`reasoning`), «Модель каталога», `GET/PUT /api/admin/settings/running-agents` — consumes; reproduce exactly: имена полей, коды ответа
- `uxrd.md` TC-06, TC-07, Screen 4 (таблица состояний), MC-9, MC-10; `apps/storybook/src/controls/settings-form.stories.tsx`, `data-table.stories.tsx`, `state-badge.stories.tsx` — reproduce exactly

#### Work Items
- [x] 1. Диалог модели показывает отметку «Умеет рассуждать» с подсказкой после «Названия» только у назначения «Чат»; она уходит в телах создания и правки, смена назначения её сбрасывает, в «Изменить» её снимают и ставят — covers AC-12.3, KD-6
- [x] 2. Каталог моделей пишет у отмеченной модели чата «Чат · рассуждает» в колонке «Назначение» — covers DD §AC FR-12 (MC-9)
- [x] 3. На вкладке «Встроенные» между «Настройками новых записей» и «Самообучением глубоких агентов» стоит форма «Запуск агентов»: читает предел при открытии, правило поля «целое не меньше нуля» с ошибкой MC-10 до запроса, сохраняет с уведомлением, ошибка загрузки с «Повторить», отказ сервера — ошибка формы; форма за `AdminGate` без новой проверки прав — covers AC-12.1, AC-12.2, AC-12.4, KD-6
- [x] 4. Общие ответы MSW отдают предел по умолчанию: пять int-файлов, которые открывают вкладку «Встроенные» (custom-agents-web, deep-agents-web, plugins-web, self-learning-web, model-providers-web), мокают только настройки библиотеки; ожидаемое тело создания модели в `model-providers-web.int.test.tsx` несёт поле `reasoning` — covers KD-6 (тестовая обвязка)

#### Proof Obligations
- AC-12.2 — `unit`, строки в тестах правил форм: `-1`, `1.5`, пусто — ключ ошибки MC-10; `0` и `6` — значение — красная, если `0` (без предела) отвергается или дробное проходит.
- AC-12.1, AC-12.3 — `integration`, шаг тестов (Notes). AC-12.4 доказывает существующий INT-1 в `enterprise-access-admin.int.test.tsx` (не администратор не получает панель и не шлёт её запросов).

#### Operational Verification
- Проверка в браузере на трёх ширинах и в обеих темах, без платных вызовов. «Библиотека» → «Встроенные»: в поле 4; `-1` и `1.5` — ошибка поля, запроса нет; сохранить 6 — уведомление, после перезагрузки 6; вернуть 4. «Модели» → «Изменить» у модели чата: отметить «Умеет рассуждать», сохранить — в каталоге «Чат · рассуждает»; у сотрудника в меню модели появилась группа «Рассуждение»; смена назначения на «Эмбеддинги» в диалоге создания убирает отметку. Снять отметку.

#### Investigation Notes
- Отметка — поле `reasoning` в `ModelValues` (`lib/form-rules.ts`) и компонент `ReasoningMark` в `model-dialog.tsx` (shadcn `Checkbox`, подсказка MC-9 через `FieldDescription` и `aria-describedby`); уходит в теле создания и правки модели чата; `choosePurpose` сбрасывает её вместе с прочими полями назначения. Каталог: `catalog.chatReasons` вместо `dialog.chat` при `model.reasoning`.
- Форма предела `RunningAgentsSettingsForm` (`features/admin/library/running-agents-settings-form.tsx`) повторяет `LibrarySettingsForm`; группа `adminApi.runningAgents` (`GET/PUT /api/admin/settings/running-agents`); правило `runningAgentsSettingsRules`, ключ ошибки `admin.field.runningAgentsPerUser`. Кнопка «Повторить» ошибки загрузки — общий `resourceTableState` («Retry»), как у соседних форм.
- MSW: ответ по умолчанию `GET /api/admin/settings/running-agents` с фикстурой `runningAgentsSettings()` (4); в `model-providers-web.int.test.tsx` ожидаемое тело создания модели и список ключей несут `reasoning: false`.
- Браузер (`ui-check`; 1366, 900, 360; светлая и тёмная; `D:\git\github\ai\overture-os-ui-check\turn-context\running-agents-*.png`, `model-*.png`): форма между «New record settings» и «Deep agent self-learning», в поле 4; `-1` и `1.5` — ошибка поля, `PUT` не ушёл; 6 — «Limit saved», после перезагрузки 6; предел возвращён в 4. «Edit» у Haiku: отметка после «Name», сохранение — в каталоге «Chat · reasons», `GET /api/access/models` отдаёт `reasoning: true`; диалог «Edit» открывается с отметкой; снята — `reasoning` снова `false`. На 360 горизонтальной прокрутки нет.
- Не проверено в браузере: сброс отметки сменой назначения на «Embeddings» — у единственного провайдера Anthropic назначения «Embeddings» нет (сброс — в коде `choosePurpose`); группа «Reasoning» в меню сотрудника — проверена в фазе 2 по тому же флагу, здесь только ответ `/api/access/models`. Нажатие кнопки под эмуляцией касания в chrome-devtools не отправляло форму (у соседней «New record settings» так же); на 360 сохранение сделано щелчком из страницы.
- Не запускали: int/e2e (CI), `knip` и `build` (гейт после фазы 6).
- Files changed: `apps/web/src/features/admin/library/running-agents-settings-form.tsx`, `apps/web/src/features/admin/library/library-section.tsx`, `apps/web/src/features/admin/admin-api.ts`, `apps/web/src/features/admin/models/model-dialog.tsx`, `apps/web/src/features/admin/models/catalog-section.tsx`, `apps/web/src/lib/form-rules.ts`, `apps/web/src/lib/form-rules.test.ts`, `apps/web/src/i18n/translations/{en,ru}/{admin,errors}.json`, `apps/web/src/test/fixtures.ts`, `apps/web/src/test/msw-server.ts`, `apps/web/src/test/int/model-providers-web.int.test.tsx`

### Phase 6: «Сначала согласовать» и карточка «Порядок действий»
**Purpose**: сотрудник отправляет сообщение в режиме согласования переключателем в нижнем ряду и одобряет или отклоняет порядок действий карточкой над полем ввода.
**Gate**: серверный план, фаза 8 — все пункты отмечены; иначе стоп. Нейтральные заглушки серверной фазы 8 в `apps/web` (запись `agents.action_plan` в `FEED_WIDGETS`, случаи в `waitingTitleOf` и `waitingSourceOf`) заменяются поведением.

#### Patterns
- `docs/code-system/patterns/shell-store.md` — отметка согласования в `composerSeed` по цели поля ввода
- `docs/code-system/patterns/feed-widget.md` — вид решения `agents.action_plan`: только карточка ожидания, в ленте строка вызова
- `docs/code-system/patterns/web-api-client.md` — поле `plan` тела сообщения
- `docs/code-system/patterns/interface-text.md` — MC-4…MC-6, подписи `propose_steps` в `tools.json`

#### Contracts
- DD KD-2, KD-3, Flow 2 (отметка), Invariant 2, §Contract Definitions «Записи `FEED_WIDGETS`» (`agents.action_plan`), §Acceptance Criteria FR-09, §Risks (360 px) — implements
- `design-server.md` §Contract Definitions `POST /api/threads/:threadId/messages` (`plan`), «Карточка `agents.action_plan`», `POST /api/decisions/:decisionId` — consumes; reproduce exactly: значение вида карточки, имя инструмента, поле `content.steps`, тело решения
- `uxrd.md` TC-02, TC-03, Screens 1–2, Accessibility (порядок Tab, переключатель, карточка), Responsive Behavior (480 px), MC-4, MC-5, MC-6; `apps/storybook/src/decisions/decision-card.stories.tsx` (вариант «Порядок действий»), `tool-call.stories.tsx` (исход «одобрено»), `message-queue.stories.tsx` — reproduce exactly

#### Work Items
- [x] 1. Переключатель — `Button` с `aria-pressed` в узле «+» сразу после него, только в поле ввода главной беседы: выключен — иконка `ListChecks` и подсказка, включён — заливка, подпись и плейсхолдер MC-4, ниже 480 px только иконка; его нет, пока в поле чип «Создать и проверить агента», и в остальных полях ввода — covers AC-03.7, KD-2, DD §AC FR-09
- [x] 2. Отметка лежит в `composerSeed` по цели поля ввода и переносится с цели новой беседы на созданную вместе с чипом; сообщение, в том числе вставшее в лоток, уходит с `plan`; принятая отправка выключает переключатель, неудачная оставляет его включённым, отказ первого сообщения возвращает отметку на цель новой беседы — covers AC-09.1, Invariant 2, Flow 2
- [x] 3. Карточка `agents.action_plan` в стопке ожидания — `DecisionCard`, вариант «Порядок действий»: шаги `content.steps` списком `ol` без усечения, подсказка MC-5, «Одобрить» и «Отклонить» шлют решение с `approve: true` и `false`; голова — источник «Чат предлагает:» или «Агент «{имя}» предлагает:» и заголовок из подписи `propose_steps` в `tools.json`; слова «План» на карточке нет; объявление — общее объявление стора — covers AC-09.2, AC-09.4, KD-3
- [x] 4. Строка вызова в ленте: успешный `propose_steps` — исход веба `approved` (вид `success`, слово «одобрено»), отклонённый — `rejected`; подписи инструмента и аргумента «Шаги» — MC-6 — covers AC-09.3, KD-3
- [x] 5. Полный нижний ряд — «+», переключатель, кнопка модели, голосовой ввод, «Прервать» или «Отправить» — на 360 px в одну строку без горизонтальной прокрутки, порядок Tab по UXRD — covers DD §Risks, `uxrd.md` Accessibility

#### Proof Obligations
- Invariant 2 (отметка) — `unit`, строка в тестах `composerSeed`: перенос с цели новой беседы на созданную несёт отметку, стирание по цели её снимает — красная, если первое сообщение новой беседы теряет `plan`.
- KD-3 (исход «одобрено») — `unit`, строки в тестах строки вызова: успешный `propose_steps` — «approved»; успешный другой инструмент — «done» — красная, если слово путается между инструментами.
- AC-09.1–AC-09.4 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере на трёх ширинах и в обеих темах; платно, оценка < $0.05. Включить переключатель — подпись и плейсхолдер; отправить «создай задачу в списке задач: проверить логи» — переключатель выключен, в стопке «Порядок действий» со шагами и подсказкой; «Одобрить» — карточка уходит, в ленте строка «Порядок действий · одобрено», агент создаёт задачу. Повтор с «Отклонить» — строка «отклонено», агент отвечает текстом. Чип «Создать и проверить агента» скрывает переключатель. 360 px: полный ряд в одну строку, переключатель — иконка; Tab проходит ряд по порядку UXRD.

#### Investigation Notes
- Отметка — `composerSeed.plans` (множество целей) и `setPlan(target, on)`; `move` переносит её вместе с чипом и текстом. `sendToFeed` в `use-feed-runtime.ts` принимает место поля ввода (`composerSeed` и цель), читает из него чип и отметку, шлёт `plan` через `FeedStore.send(text, chip, { choice, plan })` (тип `SendOptions`) и после принятой отправки выключает отметку; отказ её оставляет. Путь первого сообщения переносит отметку на созданную беседу, когда есть чип или отметка, и возвращает её отказом (прежний `move(created, new)`). Отметка живёт в памяти вкладки: перезагрузка её сбрасывает (как чип).
- Переключатель — `PlanToggle` (`features/chat/thread/plan-toggle.tsx`) на `TooltipIconButton` с `aria-label` MC-4 и `aria-pressed`, в узле `actions` после «+» только у `SeededComposer` и только без чипа действия; плейсхолдер MC-4 стоит после плейсхолдера чипа действия и перед плейсхолдером чипа записи.
- Карточка — вариант в `DecisionCard` по `stepsOf` (`ProposeStepsArgsSchema` над `content`; вне контракта — лог и обычная карточка действия): `OriginLabel`, заголовок из подписи `propose_steps` в `tools.json`, `ol` с маркерами `--muted-foreground`, подсказка, «Approve»/«Reject» — свои ключи `agents.actionPlan.*` (в `ru` «Одобрить», а у действия «Подтвердить»). `waitingTitleOf` → `{ builtinTool: PROPOSE_STEPS_TOOL }`, `waitingSourceOf` → `agents.actionPlan.source`. Исход `approved` — в `outcomeOf` строки вызова: `success` встроенного `propose_steps`.
- Отклонение от плана: «Прервать» ниже 480 px — только иконка (подпись `sr-only`, имя прежнее). Без этого на 360 полный ряд «+», переключатель, модель, «Прервать», «Отправить» выходил за правый край поля на 2 px и съедал внутренний отступ 13 px. UXRD (Responsive) это не задаёт — решение для ux-designer: подтвердить или задать своё.
- Пробел спецификации: раскрытая строка «Proposed steps» показывает аргумент «Steps» компактным JSON-массивом (tool-call.stories.tsx: «Вложенный объект или массив — компактный JSON»), а UXRD TC-03 говорит «показывает шаги в деталях вызова». Оставлено по tool-call.stories.tsx; список строк вместо JSON — решение ux-designer.
- Попутно (фаза 3): англоязычное имя «Повторить» — «Try again: retry the answer», видимая подпись входит в имя (WCAG 2.5.3); русское не менялось.
- Браузер (`ui-check`; 1366, 900, 360 с касанием; светлая и тёмная; `D:\git\github\ai\overture-os-ui-check\turn-context\plan-toggle-*.png`, `action-plan-*.png`, `composer-*.png`): переключатель — подпись, заливка и плейсхолдер MC-4, подсказка; на 360 — иконка с заливкой. Новая беседа «Create a task in my task list called "Check the logs"» — тело `POST …/messages` с `"plan":true`, переключатель выключился; в стопке «Chat proposes: Proposed steps», шаги `ol`, подсказка, «Approve»/«Reject»; «Approve» — строка «Proposed steps · approved», агент создал задачу. Второе сообщение с отметкой и сообщение в лоток во время ожидания карточки — оба с `"plan":true`; «Reject» — строка с `CircleMinus` («rejected»), задача не создана, агент ответил текстом. Чип «Create and test an agent» убирает переключатель. Tab: поле → «Add» → «Agree on steps first» → модель. Полный ряд на 360 с «Прервать»: «+» 31–71, переключатель 75–115, модель 168–242, «Прервать» 246–286, «Отправить» 290–330 при поле 16–344; горизонтальной прокрутки нет; ошибок консоли нет. Страница агента — по коду: её `Composer` не получает узла `actions`.
- Цена — около $0.003 (три хода Haiku и заголовок; расход месяца 0.0214 → 0.0246). Тестовая беседа удалена (с её списком задач).
- Не запускали: int/e2e (CI), `knip` и `build` (гейт после фазы 6).
- Files changed: `apps/web/src/features/chat/composer-seed.ts`, `apps/web/src/features/chat/composer-seed.test.ts`, `apps/web/src/features/chat/feed/feed-store.ts`, `apps/web/src/features/chat/feed/use-feed-runtime.ts`, `apps/web/src/features/chat/feed/to-feed.ts`, `apps/web/src/features/chat/feed/feed-widgets.tsx`, `apps/web/src/features/chat/thread/plan-toggle.tsx`, `apps/web/src/features/chat/thread/thread.aui.tsx`, `apps/web/src/features/chat/thread/tool-fallback.aui.tsx`, `apps/web/src/features/chat/thread/tool-fallback.test.tsx`, `apps/web/src/features/chat/cards/decision-card.tsx`, `apps/web/src/features/chat/cards/interrupt-button.tsx`, `apps/web/src/i18n/translations/{en,ru}/{agents,chat,tools}.json`

## Notes

**Проверка в браузере (конец каждой фазы, исполнитель).** Запуск, вход `ui-check` и ширины — по `.claude/skills/browser-check/SKILL.md` (≥1280, ~900, 360 с касанием; светлая и тёмная через `emulate`). Сервер API собирается и стартует на базе разработки `overture_os`; vitest в этой проверке не запускается. Скриншоты — `D:\git\github\ai\overture-os-ui-check\turn-context\<screen>-<width>-<theme>.png`. Что проверено и что нет — в Investigation Notes фазы. Изменённое состояние базы разработки (отметка модели, предел, провайдер) возвращается в конце.

**Гейт после фазы 6.** По одной команде: `pnpm --filter web lint`, `pnpm --filter web typecheck`, `pnpm knip`, `pnpm --filter web build`. Int/e2e локально не запускаются: их гоняет CI на PR. Затем оркестратор сообщает владельцу, что часть готова к его проверке; шаг тестов идёт после неё.

**Открытые вопросы** (работа идёт на значении по умолчанию):
1. `startModel` в `GET /api/access/models` добавлен в DD сервера в версии 1.1, а пункты фазы 3 серверного плана его не называют (её Contracts ссылаются на раздел целиком). Оркестратор проверяет, что серверная фаза 3 выдала поле, или добавляет пункт в серверный план до её запуска. По умолчанию — фаза 2 веба стоит на своём Gate, пока поля нет.

**Входы для тестов** (пишутся после проверки владельцем; в пределах лимитов `integration-e2e-testing` на часть; без платных вызовов; без повторения unit-доказательств фаз):
- FR-07: пояс браузера отличается от `me.timeZone` — один `PUT` с поясом браузера; совпадает — запроса нет; отказ — на экране ничего.
- FR-08: начатая беседа — выбор шлёт `PUT .../model` и кнопка показывает перечитанный выбор; `MODEL_REFUSED` — прежняя отметка и строка MC-2 с фразой причины. Новая беседа — кнопка показывает `startModel`; выбор едет в теле первого сообщения; `MODEL_REFUSED` на первом сообщении — строка MC-3, текст и выбор на месте. На странице агента кнопки нет.
- FR-09: тело сообщения с `plan: true`; после принятой отправки переключатель выключен, после неудачной включён; сообщение в лоток несёт `plan`. Карточка `agents.action_plan` в стопке: шаги `ol`, «Одобрить» шлёт `{ approve: true }`.
- FR-10: «Повторить» только у последнего блока при `retryable`; `RETRY_NOT_AVAILABLE` — «Беседу уже продолжили»; другая ошибка — кнопка и «Не удалось повторить»; новое сообщение убирает кнопку.
- FR-11: строка «В очереди» у главного агента появляется и уходит по `chat.waitReason`; сабагент в полосе — «В очереди».
- FR-12: форма предела читает 4, сохраняет 6, `-1` не уходит; отметка рассуждения в теле правки модели и подпись «Chat · reasons» в каталоге.
