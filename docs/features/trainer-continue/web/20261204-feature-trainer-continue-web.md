---
feature: trainer-continue
part: web
design: design-web.md
temporary: true
---

# Work Plan: Беседы тренера не закрываются — web

## Snapshot

**Overview.** План строит часть `web` по `design-web.md` (DD, 1.1) поверх контракта части `server` ([design-server.md, Contract Definitions](../design-server.md#contract-definitions)). Работа начинается после фазы 3 плана `server`: поля `training.closedReason`, `training.agentName`, `training.round`, `TrainingView.round`, `notice.trainingRound` и инструмент `retrain` к тому времени собраны. Фаза 1 строит низ беседы тренера: одно правило по причине закрытия, поле с выбором модели, тексты отказов MC-3 для отправки и повтора, перечитывание вида после `TRAINER_NOT_ACCEPTING`. Фаза 2 доводит сам выбор модели: подсказку тренера, компактный вид по ширине поля, правило скелетона и кнопку в боковом чате. Фаза 3 ставит карточку на каждое обучение в ленте и переделывает вкладку «Обучение». Подход — vertical slice: каждая фаза даёт видимое поведение. Фаза 2 правит компонент, который фаза 1 поставила в низ беседы тренера. Фаза 3 от фаз 1 и 2 не зависит.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с ключами каталогов и тестами, у которых не осталось потребителя (корневой `CLAUDE.md`).
- **Тексты.** Каждый новый текст — ключ в `en` и `ru` из `src/i18n/translations/` с одинаковыми ключами. Тексты берутся из `uxrd.md`, Content and Microcopy, и из MC тех UXRD, на которые он ссылается. Код вне React отдаёт ключ со значениями ([interface-text.md](../../../code-system/patterns/interface-text.md)). Вид — по спецификациям дизайн-системы, без своих цветов и размеров (`apps/web/CLAUDE.md`).
- **Тесты.** Unit-тесты — только те, что перечислены в Proof Obligations, и пишутся test-first. Новых integration- и E2E-случаев в фазах нет: их пишет шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Существующие тесты, которые ждут удалённого поведения, фаза правит или удаляет. Тронутые web int-файлы (jsdom и MSW) запускаются как тронутые тесты.
- **Конец фазы.** По одной тяжёлой команде за раз: `pnpm --filter web lint`, `pnpm --filter web typecheck`, затем `pnpm --filter web exec vitest run <тронутые unit- и int-файлы>`. E2E не запускаются.
- **Git и docs.** Исполнитель не коммитит. Коммитит оркестратор: явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции; файл плана добавляется через `git add -f`. `docs/**` исполнитель не правит, кроме галочек и Investigation Notes этого плана.

- **Does not change**: сервер и контракты; страницы повторов прошлых задач и запусков тестов, кроме текста строки повтора (Notes, «Решения плана»); карточка проверки `TestRunCompact`, вкладка «Проверка», карточки «Похожий агент» и «План»; окно включения версии; действия над выделением и ответвление (DD §Part, Out of scope).
- **Biggest risk**: агента удалили на другой вкладке, а экран держит поле до следующего чтения вида (DD §Risks and Mitigation). Фаза 1 закрывает риск: после отказа `TRAINER_NOT_ACCEPTING` стор ленты перечитывает вид, и низ беседы встаёт по новой причине.
- **Open questions**: нет.
- **Design items no phase covers**: integration-доказательства DC-1, DC-2, DC-8 – DC-10 и размещение строк MC-3 на экране уходят в шаг тестов после проверки владельцем (Notes). Это процесс владельца с 2026-11-28. DC-4 — правило CSS по контейнеру, его проверяют в браузере (Notes, «Проверка части»).

## Implementation Phases

### Phase 1: Низ беседы тренера — поле, «Тренер работает», строка закрытия, отказы
**Purpose**: беседа обучения и беседа прогона показывают внизу то, что велит `training.closedReason`. Отказ отправки или повтора называет причину текстом MC-3, а отказ `TRAINER_NOT_ACCEPTING` перечитывает вид беседы.
**Change Category**: state-change

#### Patterns
- `docs/code-system/patterns/web-api-client.md` — `describeLibraryError`: коды оживления и место `retry` (extended)
- `docs/code-system/patterns/read-on-open.md` — низ беседы обучения читает `TrainingView` для объявления конца (reused)
- `docs/code-system/patterns/interface-text.md` — новые и удалённые ключи

#### Contracts
- DD KD-1, KD-2, KD-3; KD-4, второй абзац (место кнопки модели в поле и в строке «Тренер работает»); C3 «web — низ беседы тренера отправляет»; Flow 1, Flow 2; §State Transitions and Invariants 1, 2 — implements
- DD §Contract Definitions, «Как ошибки доходят до сотрудника» — reproduce exactly: какой код в каком месте даёт какую причину, когда вид перечитывается, что остаётся за MC-7
- design-server.md §Contract Definitions — consumes: `training.closedReason`, `training.agentName`, правило `chat.retryable`, сводка прогона без `canSend` и `closedReason`, `TRAINER_NOT_ACCEPTING` (причина в поле `reason`), `TEST_RUN_RUNNING` с `testRunId` и `testRunTitle`
- `uxrd.md` TN-01, TN-02, TN-05 («Где стоит»), TN-07 (таблица состояний), Accessibility, Responsive Behavior (строка «Тренер работает» и строка закрытия), MC-1, MC-2, MC-3, MC-4 (объявление) — reproduce exactly; create-and-test UXRD MC-4 (строка «Тренер работает», подсказки прогона, строка «Вы выбрали агента…»); turn-context UXRD TC-04 и MC-7 (блок «Повторить»)
- `apps/storybook/src/conversation/model-picker.stories.tsx` — кнопка в поле и в строке; chat-shell UXRD TH-04 (поле), TH-08 (блок ошибки)

#### Work Items
- [x] 1. Беседа, вид которой — корень дерева обучения (обучение или прогон), получает внизу один компонент `TrainerFooter`. Пустая причина — поле, `working` — строка «Тренер работает» с кнопкой модели слева от «Стопа», `taken` — прежняя строка о выбранном агенте со ссылкой, `agent_deleted` — строка MC-2 без кнопок. Зона приёма файлов работает, только пока причина пуста. Фокус при смене вида, порядок Tab, роль `status` у строки закрытия и строка ошибки «Стопа» — по UXRD. Конец прогона объявляется прежним текстом, конец обучения — MC-4 «Обучение закончено: {статус}», статус берётся из чтения `TrainingView` — covers KD-1, Invariant 1, DC-1, DC-2, AC-01.3 – AC-01.5, AC-08.2, AC-08.3
- [x] 2. Поле беседы тренера `TrainerComposer` — «+» с файлами и кнопка модели. Чипов, «Сначала согласовать» и списка `@` в нём нет. Подсказка обучения — MC-1. Подсказка прогона: без агента — «Ответьте тренеру…», с агентом — «Попросите исправить агента…» — covers KD-2, AC-04.2, TN-05
- [x] 3. `TrainingLine` стоит только на страницах повторов прошлых задач и запусков тестов: «Стопа» и текста «Обучение закончено» в ней больше нет. Текст повтора переписан (Notes, «Решения плана») — covers KD-1, второй абзац
- [x] 4. `describeLibraryError` переводит отказ сообщения кодами `TRAINER_NOT_ACCEPTING` (причина `agent_deleted`), `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` и `TEST_RUN_RUNNING` в MC-3 «Не удалось отправить: {причина}». Новое место `retry` даёт «Не удалось повторить: {причина}» только для `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` и `TEST_RUN_RUNNING`. У отправки с `TRAINER_NOT_ACCEPTING` с `working` или `taken`, у другого кода и при сбое сети отправки — прежний текст неудачной отправки. Название проверки в `TEST_RUN_RUNNING` — ссылка на её беседу. Строка стоит под полем, роль `alert`, текст остаётся в поле — covers KD-3, DC-5, DC-7 (текст), AC-06.1, AC-06.2, AC-06.4, AC-06.6
- [x] 5. `ReplyErrorBlock` при отказе повтора кодами `TRAINING_FORBIDDEN`, `SELF_LEARNING_OFF`, `TRAINING_RUNNING` и `TEST_RUN_RUNNING` оставляет «Повторить» доступной и показывает под ней строку MC-3. Отказ `TRAINER_NOT_ACCEPTING` при любой причине строки MC-3 не даёт: стор ленты перечитывает вид (пункт 6), «Повторить» уходит, внизу встаёт строка закрытия (DD Flow 2, ветка «беседа закрыта»). `RETRY_NOT_AVAILABLE` и сбой сети дают прежние состояния MC-7 — covers KD-3, DC-6, AC-08.1, Flow 2
- [x] 6. Стор ленты кладёт в контекст отказа имя агента `training.agentName`. После отказа `TRAINER_NOT_ACCEPTING` на отправку или повтор он один раз перечитывает вид беседы, и низ встаёт по новой причине. При других кодах вид не перечитывается — covers KD-3, DC-7, Flow 1, Flow 2, §Risks (первый)
- [x] 7. Ключи `chat.training.ended`, `chat.testRun.closed`, `errors.library.testRun.trainingRunning` и `errors.library.testRun.agentDeleted` удалены вместе с местами, которые их показывали. Тексты MC-1, MC-2, MC-3 и объявления MC-4 лежат в `en` и `ru`. Существующие тесты, которые ждали закрытой беседы тренера и удалённых текстов, приведены к новому поведению или удалены — covers DD §Part, Constraints

#### Proof Obligations
- DC-5, DC-6, DC-7 (текст), AC-06.1, AC-06.2, AC-06.4, AC-06.6 — `unit`, таблица в `library-errors.test.ts`. Строки: место `message` × пять кодов, место `retry` × четыре кода; `TRAINER_NOT_ACCEPTING` с `working` и `taken` даёт прежний текст отправки; сбой сети отправки. Красная, если отказ оживления показывает общий текст, если повтор говорит «отправить» или если `working` выдаёт «агент удалён».
- DC-7 (перечитывание), §Risks (первый) — `unit`, один случай в `feed-store.test.ts`: отказ `TRAINER_NOT_ACCEPTING` на отправку и на повтор перечитывает вид один раз, отказ `TRAINING_FORBIDDEN` вид не перечитывает. Красная, если после удаления агента поле так и стоит.
- DC-1, DC-2, DC-6 (место строки под кнопкой), AC-08.1 – AC-08.3 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка части (Notes), пункты 1 и 2.

#### Investigation Notes
- `test-run-footer.tsx` переименован в `trainer-footer.tsx` (`TrainerFooter`); `ThreadRoot` ставит его при `training.isRoot`, `TrainingLine` — только у повторов. Объявление конца обучения читает `TrainingView` своим `useResource` в дочернем `TrainingEnd` (по `useReloadOnChange`) и объявляет, когда статус уходит из `running`; у удалённого агента (`agentId` пуст) чтения нет.
- MC-3 — ключи `errors.library.trainer.*` с ICU `select` по `action` (`send` / `retry`); ссылка `TEST_RUN_RUNNING` строится в `library-errors.ts` через `createElement(ShellLink)`. Новое место `retry` и место ошибки `{ at: 'retry' }`; при отсутствии текста `retry` даёт `null` — блок ошибки показывает MC-7.
- Перечитывание после `TRAINER_NOT_ACCEPTING` стоит в общем `command` стора ленты — одно место для отправки и повтора. `ReplyErrorBlock` при этом коде возвращается в `idle`: кнопку убирает перечитанный вид (`retryable`).
- `TrainerComposer` уже получил `ModelPicker`; строка «Тренер работает» — `flex-wrap`, кнопки `ml-auto`; контейнерные запросы и правило скелетона — фаза 2. Тест, открывающий беседу обучения, должен отвечать на `GET /api/library/:id/training/:trainingId` (WEB-T3 отвечает 404).
- Браузерная проверка не делалась (Проверка части — после фазы 3).
- Исправление по браузерной проверке: «+» в `ComposerActions` отделял беседу тренера по `training.run` — у обучения (`run` пуст) стояло всё меню чата, а невидимый чип агента уходил с сообщением. Теперь признак — `training.isRoot`, и в меню только «Прикрепить файлы» (TN-01); `send` стора ленты в беседе тренера не берёт чип.

Files changed: `apps/web/src/features/chat/thread/trainer-footer.tsx` (был `test-run-footer.tsx`), `apps/web/src/features/chat/thread/thread.aui.tsx`, `apps/web/src/features/chat/thread/reply-error.tsx`, `apps/web/src/features/chat/thread/composer-actions.tsx`, `apps/web/src/features/chat/feed/feed-store.ts`, `apps/web/src/features/chat/feed/feed-store.test.ts`, `apps/web/src/features/library/library-errors.ts`, `apps/web/src/features/library/library-errors.test.ts`, `apps/web/src/i18n/translations/{en,ru}/chat.json`, `apps/web/src/i18n/translations/{en,ru}/errors.json`, `apps/web/src/test/int/self-learning-web.int.test.tsx`

### Phase 2: Выбор модели в каждом поле, куда пишет сотрудник
**Purpose**: кнопка модели стоит в каждом поле, куда пишет сотрудник, включая боковой чат. В беседе тренера она показывает подсказку MC-5, в узком поле сжимается по ширине поля. Там, где сотрудник не пишет, её нет, и скелетон не висит бесконечно.
**Depends on**: Phase 1 — кнопка модели в поле и в строке «Тренер работает» беседы тренера

#### Patterns
- `docs/code-system/patterns/read-on-open.md` — `ModelPicker` (extended)

#### Contracts
- DD KD-4; C3 «web — низ беседы тренера отправляет», последний пункт; Invariant 3 — implements
- turn-context design-web.md KD-1 — consumes: прежняя команда стора ленты сохраняет выбор, путь сохранения не меняется
- `uxrd.md` KD-4, KD-6, TN-05, TN-06, TN-07, Responsive Behavior (поле уже 480 px), MC-5 — reproduce exactly
- `apps/storybook/src/conversation/model-picker.stories.tsx` — вариант «Беседа тренера», компактный вид — reproduce exactly

#### Work Items
- [x] 1. `ModelPicker` сам ставит в меню подсказку MC-5, когда вид беседы — корень дерева обучения. Нового свойства у компонента нет — covers KD-4, второй абзац, AC-07.3 (видимая часть), TN-05
- [x] 2. Скелетон стоит на месте кнопки, только пока стор ленты не прочитал вид беседы. Без стора ленты или с видом без `chat` (вкладка сабагента, страница агента) кнопки нет совсем — covers KD-4, третий абзац, Invariant 3, AC-09.2, TN-07
- [x] 3. Поле ввода и строка «Тренер работает» — CSS-контейнеры. Кнопка модели берёт компактный вид по контейнерному запросу ниже 480 px, на любой ширине экрана — covers KD-4, DC-4, `uxrd.md` KD-6
- [x] 4. Поле бокового чата «В стороне» получает кнопку модели. Она показывает и меняет модель ветки через стор ленты ветки, а кнопка основной беседы показывает свою модель — covers KD-4, DC-9, AC-07.1, AC-09.1, TN-06
- [x] 5. Текст MC-5 лежит в `en` и `ru` — covers DD §Part, Constraints

#### Proof Obligations
- AC-09.2, Invariant 3 — `unit`, строки в `model-choice.test.ts` над правилом показа кнопки: вид не прочитан — скелетон; нет стора ленты или вид без `chat` — ничего; вид с `chat` — кнопка. Красная, если на странице агента или во вкладке сабагента снова висит скелетон.
- DC-8, DC-9, AC-07.1, AC-09.1 — `integration`, шаг тестов (Notes). DC-4 — браузер (Notes, «Проверка части», пункт 3).

#### Operational Verification
- Проверка части (Notes), пункт 3.

#### Investigation Notes
- Правило места кнопки — чистая `pickerPlace` в `features/chat/model-choice.ts` (`none` / `skeleton` / `button`). `ModelPicker` стал обёрткой: у начатой беседы без `button` он не монтирует меню и не читает список моделей; новая беседа (`NEW_THREAD_TARGET`) правилу не подчиняется.
- MC-5 — ключ `chat.composer.model.trainerHint`, строка после подсказки уровня или после списка моделей, в `aria-describedby` меню; признак — `view.training.isRoot`.
- Контейнеры: `@container` у коробки поля (`aui_composer-shell`) и у строки «Тренер работает»; компактный вид — `@max-[30rem]:` вместо экранного `max-[30rem]:`.
- Боковой чат: простой `Composer` получает `ModelPicker` с целью `textTarget` (id ветки) — только там, где `textTarget` задан; страница агента его не задаёт. Стор ленты ветки даёт `FeedProvider` вкладки.
- Браузерная проверка (DC-4 и пр.) не делалась — Проверка части после фазы 3.

Files changed: `apps/web/src/features/chat/model-choice.ts`, `apps/web/src/features/chat/model-choice.test.ts`, `apps/web/src/features/chat/thread/model-picker.tsx`, `apps/web/src/features/chat/thread/thread.aui.tsx`, `apps/web/src/features/chat/thread/trainer-footer.tsx`, `apps/web/src/i18n/translations/{en,ru}/chat.json`

### Phase 3: Карточка каждого обучения и вкладка «Обучение»
**Purpose**: в ленте беседы обучения у каждого обучения своя карточка: прежние хранят итог, последняя следует за `TrainingView`. Вкладка «Обучение» показывает последнее обучение и предлагает продолжить сообщением вместо «Обучить заново».

#### Patterns
- `docs/code-system/patterns/feed-widget.md` — записи `trainingCard` (компактная карточка) и `trainingRound` (лёгкая строка) в `FEED_WIDGETS` (extended)
- `docs/code-system/patterns/read-on-open.md` — последняя карточка читает `TrainingView` тем же чтением, что вкладка (reused)

#### Contracts
- DD KD-5, KD-6; C3 «web — лента и вкладка беседы обучения: карточки и итог»; Invariant 4 — implements
- design-server.md §Contract Definitions — consumes: «Раунд обучения в истории тренера» (где начинается и кончается раунд, успешный результат `retrain`), «Запись `notice`: новое поле» (`trainingRound`), `training.agentName`, `training.round`, `TrainingView` (`round`, `startedAt`, `spentUsd`, `capUsd`)
- `uxrd.md` TN-03, TN-04, MC-4 (карточка и строка вкладки), Screen 1, Screen 4; self-learning UXRD MC-10, MC-11 (подсказка «Чтобы продолжить…») — reproduce exactly
- `apps/storybook/src/cards/compact-card.stories.tsx` (вид «Проверка, обучение»), `agent-status.stories.tsx` (статусы обучения) — reproduce exactly

#### Work Items
- [x] 1. Лента беседы обучения ставит первую карточку `trainingCard` в начало, когда окно истории дошло до начала беседы. Каждую следующую она ставит у успешного результата `retrain`: отказ `retrain` карточки не даёт. Запись `notice` с `trainingRound` лента показывает лёгкой строкой итога без раскрытия, и та же запись даёт итог карточке своего обучения. Заголовок карточки берёт имя из `training.agentName`. Номер считается назад от последней карточки: у последней — `training.round`, у каждой более ранней — на единицу меньше. Со второго обучения заголовок — MC-4 — covers KD-5, DC-3, AC-03.2, AC-03.5, AC-08.4, Invariant 4
- [x] 2. Последняя карточка показывает статус, текущую задачу и итог из `TrainingView` и перечитывает его при открытии и по живым событиям беседы. Прежние карточки ничего не читают. «Открыть» открывает вкладку «Обучение» — covers KD-5, TN-03, AC-05.1 (карточка)
- [x] 3. Вкладка «Обучение» больше не показывает «Обучить заново» и не запускает новое обучение. У остановленного, упавшего и дошедшего до потолка обучения она показывает подсказку self-learning MC-11 «Чтобы продолжить…». Строка «когда и с чего» берёт `TrainingView.startedAt`, а со второго обучения и номер `TrainingView.round` (MC-4). Ключ текста кнопки удалён, если у него не осталось потребителя — covers KD-6, DC-10, AC-05.1, AC-08.4, TN-04
- [x] 4. Тексты карточки и строки вкладки MC-4 лежат в `en` и `ru`. Существующие тесты, которые ждали «Обучить заново» и беседы обучения без карточки, приведены к новому поведению — covers DD §Part, Constraints

#### Proof Obligations
- DC-3, AC-03.5, AC-08.4, Invariant 4 — `unit`, таблица в `to-feed.test.ts` над лентой беседы обучения. Строки: окно дошло до начала — первая карточка есть, не дошло — нет; успешный `retrain` — карточка у него, отказ `retrain` — нет; `notice` с `trainingRound` — строка итога и итог своей карточки; номера при `training.round` = 3 и трёх карточках — 1, 2, 3; имя после удаления агента — из `agentName`. Красная, если вторая карточка встаёт не под просьбой, номер считается от начала окна или итог первого обучения пропадает из ленты.
- DC-10, AC-05.1 (вкладка) — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка части (Notes), пункт 4.

#### Investigation Notes
- Места карточек считает чистая `trainingCardsOf` в `to-feed.ts`: карточка у начала (когда `hasOlder` ложно) и у ответа с успешным `retrain`, сразу под этим ответом, а не в конце хода (ход нового обучения длинный). `notice` с `trainingRound` отдаёт итог последней карточке перед ним; уже в окне без карточки итог только строкой. Только корень обучения (`isRoot`, не `testRun`).
- `TrainingCompact` — `features/chat/cards/training-card.tsx`; последняя карточка читает `TrainingView` тем же `useResource`-ключом и `useReloadOnChange`, что вкладка и `TrainingEnd`. У удалённого агента (`agentId` пуст) последняя карточка ничего не читает: итог из `notice` или пустая строка. Прежняя карточка без итога — статус «Готово».
- Строка итога (`TrainingRoundLine`, `event-line.tsx`): точного текста в MC нет — собрана как «Итог версии {n} — {рекомендация self-learning MC-11}» (`chat.training.roundResult`). Карточка: «Тренер не нашёл, что улучшить» без объяснения — новый ключ `chat.training.card.nothingToImprove` (self-learning MC-10).
- Вкладка: номер обучения — `plural =1` в ключе `library.training.started`; `library.training.retrain` удалён, `useStartTraining` остался у блока обучения на странице агента.
- Браузерная проверка не делалась (Проверка части — оркестратор).
- Исправление по браузерной проверке: вкладка показывала «…улучшить:» с пустым объяснением. Пустое или отсутствующее объяснение даёт `library.training.nothingToImproveBare` (как `nothingToFixBare`); строка теперь стоит у всякого завершённого обучения без версии.

Files changed: `apps/web/src/features/chat/feed/to-feed.ts`, `apps/web/src/features/chat/feed/to-feed.test.ts`, `apps/web/src/features/chat/feed/feed-widgets.tsx`, `apps/web/src/features/chat/cards/training-card.tsx` (new), `apps/web/src/features/chat/cards/event-line.tsx`, `apps/web/src/features/library/run-tab.tsx`, `apps/web/src/features/library/library-errors.ts` (comment), `apps/web/src/i18n/translations/{en,ru}/chat.json`, `apps/web/src/i18n/translations/{en,ru}/library.json`

## Notes

**Решения плана** (DD их не называет):
1. Текст `chat.training.readOnly` — строка страницы повтора прошлой задачи после KD-1: ru «Повтор прошлой задачи — только для чтения.», en “Past-task replay — read-only.” Так велит бриф оркестратора; `chat.training.testRunReadOnly` не меняется.

**Факты для исполнителя** (состояние после фазы 1 части `server`; перед работой сверить с кодом):
- Низ беседы сегодня собирает `ThreadRoot` в `features/chat/thread/thread.aui.tsx`: `TestRunFooter` (`test-run-footer.tsx`) при `training.run`, иначе `TrainingLine`. `TestRunComposer` и `TrainingLine` объявлены там же. Сервер уже дал `TestRunFooter` проп `closedReason`, а строку `agent_deleted` пишет ключом `errors.library.testRun.agentDeleted`. Ключ `library.testRun.agentDeleted` читает и `library-errors.ts`.
- Кнопка модели сегодня стоит только в `SeededComposer`. `ModelPicker` ставит скелетон, когда `chat` пуст, — отсюда вечная загрузка без стора ленты. Боковой чат — `features/shell/workspace/aside-chat.tsx`.
- `ApiRequestError` уже разбирает `testRunId` и `testRunTitle` у `TEST_RUN_RUNNING` (`lib/api/api-request.ts`, `errorDetailsOf`). `library-errors.ts` — файл без JSX: ссылку на проверку рисует компонент, как у отказа старта MC-3 в том же файле.
- Новое место отказа, если оно идёт через общий текст неудачи, требует ещё `FailedAction` в `src/i18n/server-text.tsx` и ключей `failed.<место>` и `noConnection.<место>` в `errors.json`. По DD сбой сети и `RETRY_NOT_AVAILABLE` повтора остаются за MC-7 блока ошибки.
- Каталог `ru` типизирован по `en`: недостающий ключ ловит `typecheck`.
- MSW: у `GET /api/library/:id/training/:trainingId` нет обработчика по умолчанию (`src/test/msw-server.ts`), его объявляет только `self-learning-web.int.test.tsx`. Фазы 1 и 3 добавляют это чтение при каждом открытии беседы обучения: тест, который её открывает, должен на него отвечать. `GET /api/access/models` по умолчанию отдаёт пустой список.
- Удалённое поведение ждут `src/test/int/self-learning-web.int.test.tsx` (тексты «is being trained right now», «The test is over…», закрытая беседа обучения, «Train again»), `src/test/fixtures.ts` и `features/chat/feed/to-feed.test.ts`.

**Проверка части** (оркестратор, после фазы 3; по одной тяжёлой команде):
1. `pnpm --filter web test` целиком, один раз: фаза 2 правит `ModelPicker`, а его рисует каждое поле. Затем `pnpm --filter web build`.
2. Браузер, skill `browser-check`: три ширины, обе темы. Законченная, упавшая и работающая беседа обучения и прогона: поле, «Повторить», строка «Тренер работает» с моделью и «Стопом». Удаление агента на другой вкладке и сообщение из старой: MC-3 «агент удалён», затем строка закрытия MC-2. Отказ при снятом праве обучать: строка MC-3 под полем и под «Повторить». Страница повтора прошлой задачи: новый текст строки.
3. Браузер: кнопка модели в главной беседе, ветке, боковом чате, беседе обучения и прогона. В боковом чате уже 480 px на широком экране кнопка компактная (DC-4). Выбор модели в ветке не меняет кнопку основной беседы. Во вкладке сабагента и на странице агента кнопки и скелетона нет. В меню беседы тренера стоит MC-5.
4. Браузер: беседа обучения с двумя обучениями — две карточки, вторая под просьбой, первая с итогом. Вкладка показывает «обучение 2», подсказку MC-11 и не показывает «Обучить заново». Платные шаги — только оркестратор, с оценкой до и фактической стоимостью после. Законченные обучения после платного прохода части `server` дают эти экраны без нового расхода.

После этого владелец проверяет сам; integration-тесты пишутся только после его проверки.

**Входы для тестов** (после проверки владельцем, в пределах лимитов на часть; правила, доказанные unit-таблицами фаз, не повторяются):
- DC-1, DC-2, AC-08.2, AC-08.3: низ беседы обучения и прогона по `closedReason` после перечитывания: поле, строка «Тренер работает», строка MC-2, строка «Вы выбрали агента…».
- DC-5, DC-6: отказ отправки — текст в поле и строка MC-3 под полем; отказ повтора — «Повторить» доступна, строка под ней. Ссылка `TEST_RUN_RUNNING` ведёт на беседу проверки.
- DC-7: отказ `TRAINER_NOT_ACCEPTING` `agent_deleted` — строка MC-3, затем строка закрытия.
- DC-8: выбор модели в строке «Тренер работает» сохраняется сразу, меню говорит о следующем ответе.
- DC-9: выбор в боковом чате меняет модель ветки, кнопка основной беседы прежняя.
- DC-10: вкладка после сообщения в обучение, остановленное на потолке, — «Идёт» без отметки потолка, «Обучить заново» нет.
