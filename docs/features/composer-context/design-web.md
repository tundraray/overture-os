# Поле сообщения: контекст, повтор и отложенная отправка — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Часть добавляет полю сообщения и ленте беседы всё, что сотрудник видит в этой фиче, и зовёт маршруты части `server`. Над выделенным текстом сообщения появляется панель, которая ставит фрагмент цитатой над полем или открывает по нему боковой чат; с клавиатуры цитату ставит кнопка «Цитировать» в action bar сообщения. Список после `@` кроме агентов предлагает беседы, документы и задачи: выбранное встаёт пилюлей рядом с чипом агента и уходит с сообщением ссылкой. Меню «+» открывает окно «Мои промпты» с поиском по отправленному и окно «Отправить позже»; отложенные сообщения стоят блоком «Отложено» над полем, звёздочка стоит в action bar своего сообщения, а стрелка вверх в пустом поле возвращает последний свой текст. Всё, что набрано в поле, после каждого изменения записывается в `localStorage` браузера под ключом сотрудника и беседы и возвращается при открытии беседы.

- **Не меняется**: нижний ряд поля ввода, поле вкладки сабагента и пробного прогона, очередь отправки сообщения сразу, страница «Расписания».
- **Главный риск**: перезагрузка вкладки, пока запрос отправки ещё идёт, теряет сообщение: поле и черновик уже пусты, а отказ вернуть некуда ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Черновик — содержимое поля под целью `composerSeed`, которое после каждого изменения пишется в `localStorage` под ключом сотрудника и цели

Набранное должно пережить уход в другую беседу и перезагрузку и не должно попасть к другому сотруднику в том же браузере (AC-10.1, NFR-03). Чип, плитки и новые пилюли уже лежат в `composerSeed` под целью поля — id беседы, `NEW_THREAD_TARGET` или id беседы рядом, — а текст и цитата поля живут в composer assistant-ui. Поэтому черновик — не новая сущность, а снимок этого содержимого: текст, цитата, чип, пилюли и только загруженные плитки. Стор пишет его целиком после каждого изменения в ключ `aos_composer:{id сотрудника}:{цель}`, а пустое поле удаляет ключ. Читает ключ поле при открытии своей цели, и только те части, которых у цели нет в памяти: после перезагрузки память пуста, а при переходе между беседами она совпадает с ключом. Цель поля меняется вместе с адресом сразу, а поле composer assistant-ui переключается на новую беседу позже, когда runtime assistant-ui покажет её главную ветку. Поэтому `SeededComposer` даёт полю цель для чтения и записи черновика (`savedTarget`) только тогда, когда главная ветка уже показывает беседу этой цели. Без этого черновик новой беседы прочитался бы в поле, где ещё стоит прежняя беседа, её пустое поле затем стёрло бы этот черновик, а текст одной беседы мог бы записаться под ключ другой.

Очистка отдельного правила не требует: отправка очищает поле при нажатии, а отказ возвращает текст, плитки и чип в поле, и черновик повторяет поле (AC-10.3). Поэтому черновик пустеет при нажатии, а не при приёме сообщения платформой, — это отступление от UXRD DR-01 «Очистка» ради одного правила «черновик повторяет поле». Текст шаблона, который ждёт в `composerSeed` («Использовать в чате»), заменяет текст черновика, как заменяет пустое поле, а цитата бокового чата так же заменяет цитату черновика: черновиком становится то, что оказалось в поле (UXRD DR-01). Отдельно `composerSeed` держит по цели текст, который ждёт, чтобы встать после черновика («Исправить в чате» приложения, [app-builder/design-web.md](../app-builder/design-web.md), «Дописать в поле ввода»): `append` кладёт его, `takeAppended` отдаёт один раз, `move` переносит вместе с беседой. Берёт его хук `useAppendedText` из `features/chat/thread/composer-field.ts` по той же цели `savedTarget`, после сохранённого черновика и текста шаблона. Хук ставит ждущий текст после содержимого поля через пустую строку, и дальше это обычный черновик; пока текст ждёт, в `localStorage` он не пишется. Пока оболочка не знает сотрудника (`CurrentUser` ещё не прочитан), черновик не читается и не пишется. Запись на сервер отвергнута PRD (Constraints), отдельный стор черновиков продублировал бы `composerSeed` по тем же целям, а событие `storage` между вкладками UXRD не требует. Слово `draft` в коде уже занято потоковым ответом агента (`FeedState.draft`), поэтому имена нового кода его не используют.

Состояние личное, поэтому ключ `localStorage` называет сотрудника, а не только беседу ([shell-route.md](../../code-system/patterns/shell-route.md)).

#### KD-2: Пилюля — ссылка с названием в `composerSeed` рядом с чипом и едет его путём; варианты `@` читает `useResource` по введённому тексту

Пилюля ведёт себя как чип: стоит в поле до отправки, уходит с сообщением и возвращается при отказе (UXRD MN-02). Поэтому `composerSeed` держит по цели список пилюль — ссылку упоминания из контракта `server` и название из строки списка, — а `sendToFeed` забирает его при нажатии вместе с чипом и режимом плана и возвращает тем же `putBack`: `FeedStore.send` завершается отказом при любом ответе, кроме принятого, поэтому пилюли возвращаются при любом отказе. Перенос новой беседы в созданную (`composerSeed.move`) переносит пилюли вместе с чипом. Тот же объект пилюли без названия уходит в `mentions` отправки, правки и отложенного сообщения.

Список после `@` — `ComposerPrimitive.TriggerPopover` библиотеки со знаком `@` и поведением `Action` в общем `TriggerPopoverRoot` поля, рядом со списком `/` с командами и скиллами. Выбор убирает `@` с набранным из текста и добавляет пилюлю или ставит чип агента, а директиву в текст не вставляет: модель пилюль выше не меняется. Варианты списку даёт адаптер `useAgentMention`: агенты отбираются синхронно, а беседы, документы и задачи читает [`useResource`](../../code-system/patterns/shell-route.md) запросом `GET /api/mentions` с текстом после `@` и текущей беседой; пока чтение идёт, список получает `isLoading`. Ключ чтения — текст после паузы ввода `USER_SEARCH_DELAY_MS`, поэтому каждая буква не шлёт запрос, а ответ на устаревший текст отбрасывается. Пока чтение идёт, под агентами стоит «Ищем…», ошибка — строкой ошибки, и следующий ввод меняет ключ и читает заново (MN-01). Отдельный стор вариантов отвергнут: варианты нужны только открытому списку.

#### KD-3: Действия с выделением — `SelectionActions` на `SelectionToolbarPrimitive` с вариантом по месту; цитата стоит над полем, её же ставит «Цитировать» в action bar, а «Спросить в стороне» приходит слотом основной беседы

DS задаёт панели над выделением один компонент на два места (UXRD KD-4), и этот компонент — `SelectionActions` в ленте беседы, собранный на `SelectionToolbarPrimitive` библиотеки. Библиотека показывает панель, только когда выделение лежит внутри одного сообщения ленты, и ставит её у выделения порталом в `document.body`. Вариант «Боковой чат» (`ToMainSelectionAction`) шлёт фрагмент в основную беседу, вариант «Основная беседа» монтирует `ThreadRoot` вместе с полем `SeededComposer`, поэтому в беседе без поля панели нет.

Цитату над полем ставит кнопка `SelectionToolbarPrimitive.Quote`, а рисует блок `ComposerQuote` с кнопкой «Убрать». Цитата одна: новая заменяет прежнюю, текст поля не меняется, фокус встаёт в поле. При отправке `sendToFeed` ставит цитату текстом в начало сообщения и убирает её из поля, поэтому контракт отправки не меняется. Цитату черновик пишет и возвращает вместе с текстом (KD-1), а цитата для ветки ждёт в `composerSeed` цели ветки и встаёт над её полем при открытии.

Панель лежит вне порядка Tab, поэтому с клавиатуры цитату ставит кнопка «Цитировать» в action bar (UXRD KD-9, SQ-05). Её получают action bar ответа и сообщения сотрудника сразу после «Копировать» и при том же условии: у сообщения есть видимый текст. Кнопка стоит только в ленте, где `ThreadRoot` монтирует поле `SeededComposer`, как и панель: в беседе в центре и в беседе рядом. Нажатие ставит цитату тем же `setQuote` композера ленты, что `SelectionToolbarPrimitive.Quote`. Если выделение лежит внутри этого сообщения, цитатой становится выделенный фрагмент, иначе весь текст сообщения в том виде, в каком его копирует «Копировать» (`answerTextOf`). Дальше всё как у цитаты из панели: прежняя цитата заменяется, фокус встаёт в поле, звучит объявление MC-1. Нажатие мышью, как и у кнопок панели, не снимает выделение до того, как кнопка его прочитает.

«Спросить в стороне» стоит при тех же условиях, что кнопка в action bar ответа: ответ главного агента без вызовов инструментов (`toolFreeSeqOf`) и `canFork`. Ответвление принимает границу `throughSeq` только у такого ответа (improvements KD-3), поэтому панель не обещает ветку, которую сервер не сделает. Эту кнопку основная беседа передаёт ленте слотом `SelectionAction` в `THREAD_COMPONENTS`, как `AskAsideButton`, и обе кнопки идут одним хуком `useAskAside`. Текст ответа несёт отметку «после него можно ответвить» только в ленте, которая получила этот слот, поэтому в боковом чате кнопки нет.

Текст цитаты при отправке строит одна функция: каждая строка фрагмента с «> », после цитаты пустая строка (SQ-02). Само правило цитирования одно — `quoteLines` в `packages/client/src/quote.ts`, им же пользуется «Исправить в чате» приложения. Конец строки для него — и одиночный перевод каретки: поле читает его так же. Цитата выделения и «Цитировать» уходят целиком; «Спросить в стороне» в action bar ставит цитатой начало ответа одной строкой не длиннее 200 знаков (`startOf`).

#### KD-4: Цитата в пузыре — свой компонент текста сообщения сотрудника; Markdown к тексту сотрудника не подключается

Сообщение сотрудника рисует текст своим компонентом части текста: чистая функция делит текст на подряд идущие строки с «> » и остальные строки, компонент рисует первые блоком цитаты в стиле `blockquote` ответа агента без знаков «> », а остальные — как текст с переносами строк (SQ-04). Подключить к тексту сотрудника `AnswerText` с Markdown отвергнуто: тогда звёздочки, решётки и списки в обычных сообщениях сотрудника начали бы менять вид. «Копировать», «Изменить», стрелка вверх и «Мои промпты» берут исходный текст со знаками.

#### KD-5: Отложенные сообщения — `view.delayed` в `FeedStore`; три операции стора идут мимо очереди отправки и перечитывают беседу; блок «Отложено» — новый первый блок `FeedTrayArea`

Список отложенных приходит в виде беседы, который `FeedStore` уже читает и перечитывает по живому событию изменения беседы, поэтому блок следует за другим устройством без своего чтения (AC-03.6). `FeedStore` получает три операции: отложить, отправить сейчас и удалить. Каждая зовёт свой маршрут через `threadsApiClient`, после ответа перечитывает беседу и отдаёт вызывающему исход: ошибку, причину отказа или успех. Очередь отправки (`inOrder`, outbox) и оптимистичные записи они не трогают: отложенное сообщение не ждёт предыдущего и не встаёт в ленту, пока его не отправил сервер.

Окно «Отправить позже» берёт содержимое поля, не забирая его: при отказе поле остаётся как было (UXRD LT-01). После 201 окно очищает поле тем же действием, которым отправка забирает чип, пилюли и режим плана (`takeSeat`), забирает плитки из `composerSeed` и ставит пустой текст. Блок «Отложено» — новый компонент рядом с `QueueTray`, первым в `FeedTrayArea` по порядку DS. `QueueTray` не расширяется вариантом: его записи не интерактивны, а у строки отложенного две кнопки, своя ошибка и своё ожидание.

#### KD-6: Звёздочка и стрелка вверх берут одно правило «своё текстовое сообщение»; звёздочка — второй слот action bar после «Копировать»

Звёздочка (PH-02) и стрелка вверх (RP-01) пропускают одни и те же сообщения: расписания, пробного прогона, без текста и стартовое сообщение беседы задачи. Это одна функция рядом с `isComposerMessage`: своё сообщение, не пробный прогон, с видимым текстом и не запись `task` беседы с `trackerTask` — так лента узнаёт стартовое сообщение беседы задачи. Action bar сообщения сотрудника сегодня рисует слот `UserActions` перед «Копировать»; звёздочка стоит после «Копировать», поэтому `THREAD_COMPONENTS` получает второй слот после неё, и его передаёт только основная беседа (`main-view.tsx`). Менять порядок «Изменить» и «Копировать» ради одного слота отвергнуто.

Звёздочка читается из `view.starredSeqs`, который `settledFeed` переносит в метаданные сообщения. Сервер называет `starredSeqs` и `unavailableMentions` только для записей своей страницы, а `FeedStore` дочитывает беседу страницами после последней записи. Поэтому стор складывает отметки всех прочитанных страниц (`joinWindowMarks`) и сохраняет отметки уже прочитанных записей при перечитывании, чтении более раннего окна и переходе к записи.

Нажатие сразу меняет значок и зовёт `FeedStore.setStar`. После 204 стор сам ставит или снимает отметку этого `seq` и перечитывает звёздочки всего окна с его первой записи, потому что снятие снимает звёздочку со всех сообщений с этим текстом (`design-server.md` DC-12); неудачное перечитывание только пишется в лог. При ошибке постановки или снятия значок возвращается, а уведомление MC-6 называет её.

Стрелка вверх — третье звено цепочки клавиш поля после списка `@` и Backspace: в поле без текста при закрытом списке она ставит текст последнего такого сообщения из загруженного окна ленты. Чтение более ранних сообщений с сервера ради одной клавиши отвергнуто: последнее своё сообщение почти всегда в последнем окне.

#### KD-7: Окна «Мои промпты» и «Отправить позже» — `DialogContent` со своей шириной; найденные слова — отметки сервера; дата и время — поля «Один раз» `OnceFields`

Оба окна — `DialogContent` с шириной из DS классом, как у `TaskDialog`: размеров `DialogContent` (384 и 480 px) мало для 640 px и 440 px, а третий размер ради двух окон не нужен. Уже 768 px диалог сам становится нижним листом; лист «Моих промптов» не выше 70 % экрана, как и само окно (DS `my-prompts.stories.tsx`), а не 92 %, как у листа по умолчанию. Список «Моих промптов» читает [`usePagedResource`](../../code-system/patterns/shell-route.md) с ключом из текста поиска после паузы 300 ms и выбранного места поиска, а следующую страницу берёт при прокрутке к концу, как история бесед. Стор поиска по беседам `ConversationSearch` не подошёл: он ведёт в беседу, связан с сайдбаром и `/api/search`.

Найденные слова строка истории несёт отметками сервера `marks` того же вида и из того же поиска, что `MarkedText` у `GET /api/search`, и окно рисует их той же отрисовкой, что совпадение поиска. Своя подсветка на клиенте отвергнута: это второй способ отметить найденное, и он не видит форм слова, которые находит поиск сервера (AC-04.2).
Поля даты и времени окна «Отправить позже» — `OnceFields` (`elements/once-fields.tsx`), общие с `TimeRuleField` формы задачи: одни и те же поля, разбор `parseTime` и значения `defaultOnce` стоят в обоих местах (DS «Только дата и время»). Время в прошлом окно проверяет само до запроса, в поясе браузера; ответ 400 `SEND_AT_PASSED` показывает ту же ошибку у поля, если часы браузера отстают.

## Terms

- **Цель поля** — ключ `composerSeed`: id беседы, `NEW_THREAD_TARGET` для новой беседы, id беседы рядом или `selected` для окна, которое шлёт одно сообщение в несколько бесед ([design-multi-send](../history-organisation/design-multi-send.md)). Под ней лежит всё, что поле несёт до отправки.
- **Пилюля** — упоминание в поле до отправки: ссылка на беседу, документ или задачу и их название ([упоминание](../../../apps/storybook/src/feed/mention.stories.tsx)).
- **Черновик** — то, что набрано в поле цели и ещё не отправлено: текст, чип, пилюли и загруженные плитки (PRD, Terms).
- **Своё текстовое сообщение** — сообщение сотрудника в ленте, которое он набрал сам и в котором есть текст; к нему относятся звёздочка и стрелка вверх.
- **Окно ленты** — часть истории беседы, которую `FeedStore` уже прочитал; первое чтение берёт последнее окно.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги; [ADR-0012](../../adr/ADR-0012-closed-api-and-server-issued-employee-id.md) — id сотрудника выдаёт сервер, на нём стоит ключ черновика.

**Out of scope**

- Снимки упоминаний, подбор вариантов, история отправленного, звёздочки и срок отложенного сообщения — правила части `server`; веб их не повторяет.
- Поле вкладки сабагента и поле правки не хранят черновик и не получают `@` с пилюлями; поле правки только показывает и убирает пилюли исходного сообщения.
- Очередь отправки сразу, ждущие файлы сообщения и возврат отказа в поле остаются как есть (conversation-files KD-3); отложенное сообщение их не использует.
- Кнопка «Спросить в стороне» в action bar ответа цитирует начало ответа (improvements IM-05).
- Страница «Задачи» и форма задачи не входят в часть: с окном «Отправить позже» у них общие только поля `OnceFields`.

**Constraints**

- Черновик хранится только в браузере (PRD, Constraints): ключ `localStorage` на сотрудника и цель, без запросов к серверу.
- Сырой текст отказа платформы не показывается (UXRD, Content and Microcopy): причины отложенного сообщения — три фиксированных текста MC-9 по значению `refusal`, ошибки создания — те же тексты по коду ошибки.
- WCAG 2.1 AA и ширина 360 px (NFR-04): роли, имена и клавиши компонентов берутся из их спецификаций DS, а окна уже 768 px становятся нижним листом без своей вёрстки; своё у окна «Мои промпты» только наибольшая высота листа (KD-7).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `composerSeed` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | пилюли по цели; содержимое поля пишется в `localStorage` под ключом сотрудника и цели; по цели же ждёт текст, который встаёт после черновика (KD-1, KD-2) |
| `FeedStore` | — | extended | отложить, отправить сейчас, удалить; `mentions` в отправке (KD-2, KD-5) |
| `useAgentMention` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | адаптер вариантов для `TriggerPopover` со знаком `@`; группы бесед, документов и задач через `useResource` (KD-2) |
| `threadsApiClient` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | варианты упоминаний, промпты, звёздочка, три операции отложенного; `mentions` в отправке и правке |
| Текст отказа отложенного сообщения | — | new | функция области переводит `refusal` и коды ошибок создания в MC-9; искали `describeLibraryError` — у него другие коды |
| Окно «Мои промпты» | [shell-route.md](../../code-system/patterns/shell-route.md) | new | искали `ConversationSearch` и совпадение поиска: они ведут в беседу, а строка промпта вставляет текст и несёт звёздочку (KD-7) |
| Окно «Отправить позже» | — | new | искали `TaskDialog`: он сохраняет правило с поясом; берутся только поля даты и времени (KD-7) |
| Блок «Отложено» | — | new | искали `QueueTray` и `ConversationAgents`: записи лотка не интерактивны, плашка агентов держит строки агентов (KD-5) |
| Текст сообщения сотрудника с цитатой | — | new | искали `AnswerText`: Markdown изменил бы вид обычных сообщений сотрудника (KD-4) |
| «Цитировать» в action bar | — | new | искали `CopyTextButton` и «В поле сообщения» панели: первая кладёт текст в буфер, вторая берёт только выделение панели; цитату кнопка ставит тем же `setQuote` (KD-3) |
| Звёздочка в action bar | — | new | искали кнопки оценки ответа: у них своя отправка оценки, а звёздочка — переключатель своего сообщения (KD-6) |
| Тексты MC-1–MC-9 и формат времени «сегодня, 18:00» | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | области `chat` и `announce`; формат дня относительно сегодня рядом с `formatListTime` |

## Acceptance Criteria

DC-n — критерии этого дизайна там, где он уточняет PRD и UXRD.

### FR-05: Цитата выделенного текста

- From the PRD: AC-05.1, AC-05.2, AC-05.3.
- Панели нет, если выделение выходит за пределы одного сообщения ленты (DC-1).
- Цитата встаёт над полем без запроса к серверу; агент получает её текстом в начале сообщения (DC-2).
- «Цитировать» в action bar ставит цитатой выделение внутри своего сообщения, а без выделения весь текст сообщения; в ленте без поля сообщения кнопки нет (DC-16).

### FR-06: Боковой чат по фрагменту

- From the PRD: AC-06.1, AC-06.2.
- «Спросить в стороне» у выделения стоит при тех же условиях, что кнопка в action bar ответа: ответ главного агента без вызовов инструментов, и беседу можно ответвить; у сообщения сотрудника в панели только «В поле сообщения» (DC-3).

### FR-07: Упоминание через `@`

- From the PRD: AC-07.1, AC-07.2, AC-07.3, AC-07.4, AC-07.5.
- Если отправка не прошла, пилюли возвращаются в поле вместе с текстом и чипом; первое сообщение новой беседы уносит их в созданную беседу (DC-4).
- Файл большого снимка, id которого назван в упоминании, не стоит плиткой на сообщении (DC-5).
- Упоминание, которое было недоступно уже при отправке, приходит без названия; его пилюля — в состоянии «Недоступно» со словом вида MC-4 на месте названия (DC-6).
- Пилюль больше `MENTIONS_MAX` веб не ограничивает: сервер отвечает 400, и сообщение возвращается в поле с общей строкой отказа отправки (DC-7).

### FR-08: Окно «Мои промпты»

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4.
- Позиция вставки — выделение поля в момент выбора строки: текст встаёт на его место (DC-8).

### FR-09: Последнее сообщение по стрелке вверх

- From the PRD: AC-09.1, AC-09.2.
- Стрелка вверх ищет своё текстовое сообщение только в загруженном окне ленты; если его там нет, ничего не происходит (DC-9).

### FR-10: Черновик не теряется

- From the PRD: AC-10.1, AC-10.2, AC-10.3, AC-10.4, AC-10.5.
- Черновик записывается после каждого изменения поля и читается при открытии цели; у беседы рядом он такой же, как в центре (DC-10).
- Текст шаблона, ждущий в `composerSeed`, заменяет текст черновика; чип, пилюли и плитки, которые уже есть у цели в памяти, черновик не перезаписывает (DC-11).
- Другой сотрудник, вошедший в том же браузере, получает пустое поле (DC-12).

### FR-11: Отправить позже

- From the PRD: AC-11.1, AC-11.2, AC-11.3, AC-11.4, AC-11.5.
- Время в прошлом окно показывает ошибкой поля «Время» без запроса; ответ 400 `SEND_AT_PASSED` даёт ту же ошибку (DC-13).
- Ответ 404 `RECORD_NOT_FOUND` при откладывании называет причину «агент недоступен», 404 `THREAD_NOT_FOUND` — «беседа больше не принимает сообщения», любой другой отказ — «платформа не приняла сообщение» (DC-14).
- Ответ 404 `DELAYED_NOT_FOUND` на «Отправить сейчас» или «Удалить» значит, что строка уже ушла: блок перечитывается без строки ошибки (DC-15).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web пишет черновик и зовёт маршруты server"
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
    @keyframes lit_ccwc2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccwc2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет сообщение"])
    subgraph os["Overture OS"]
        ls[("localStorage<br/>черновики")]
        web["web<br/>поле, лента, окна"]
        api["api<br/>часть server"]
    end
    entry --> web
    web e1@-->|"черновик"| ls
    web e2@-->|"отправка, отложить, звёздочка"| api
    api e3@-->|"вид беседы, варианты, промпты"| web
    ls e4@-->|"черновик цели"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwc2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwc2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwc2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwc2 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class web,ls changed
    class api unchanged
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Новых контейнеров нет. `localStorage` браузера держит вкладки панели беседы; в нём же лежат черновики. Веб пишет сообщения с `mentions`, отложенные сообщения и звёздочки, а читает вид беседы с `delayed`, `starredSeqs` и `unavailableMentions`, варианты упоминаний и историю отправленного. Живое событие изменения беседы приходит прежним потоком `GET /api/events`.

#### C3 · Components: web

**web — поле сообщения: пилюля, черновик, отправка**

```mermaid
---
title: "C3 · Components — web, пилюля и черновик в поле сообщения"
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
    @keyframes lit_ccwf1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccwf1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник выбирает в списке @"])
    subgraph webBox["web"]
        mention["1 · useAgentMention<br/>агенты и три группы"]
        field["2 · SeededComposer<br/>текст, чип, пилюли"]
        seed["3 · composerSeed<br/>содержимое цели"]
        send["4 · sendToFeed<br/>забирает при нажатии"]
        feed["5 · FeedStore<br/>очередь отправки"]
        client["threadsApiClient"]
    end
    ls[("localStorage")]
    api["api"]
    entry --> mention
    mention e1@-->|"пилюля"| field
    field e2@-->|"пилюля, текст"| seed
    seed e3@-->|"черновик"| ls
    field e4@-->|"Отправить"| send
    send e5@-->|"чип, пилюли"| feed
    feed e6@-->|"mentions"| client
    client e7@-->|"POST сообщения"| api
    ls e8@-->|"при открытии цели"| seed
    mention -->|"GET /api/mentions"| client
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwf1 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwf1 9.6s linear 8.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    class e8 r8
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class mention,field,seed,send,feed,client changed
    class ls,api unchanged
```

`useAgentMention` выбором беседы, документа или задачи убирает из текста `@` с набранным и добавляет пилюлю, а выбор агента ставит чип, как в меню «+». `SeededComposer` рисует пилюли в ряду чипа после него и передаёт Backspace в пустом поле: сначала уходит последняя пилюля, затем чип. `composerSeed` пишет содержимое цели в `localStorage` после каждого изменения текста поля или содержимого цели. `FeedStore.send` принимает пилюли, показывает их на оптимистичной записи и отдаёт в `mentions` ссылки без названий; при отказе `sendToFeed` возвращает пилюли в поле тем же `putBack`, что и чип (KD-2).

**web — действия с выделением**

```mermaid
---
title: "C3 · Components — web, цитата и ветка по выделению"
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
    @keyframes lit_ccwsa{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccwsa{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник выделяет текст ответа"])
    subgraph webBox["web"]
        panel["1 · действия с выделением<br/>вариант по месту"]
        quote["2 · цитата над полем<br/>ComposerPrimitive.Quote"]
        field["3 · отправка поля<br/>«> » на каждой строке"]
        fork["4 · useForkThread<br/>ветка до ответа"]
        seed["6 · composerSeed<br/>цитата над полем ветки"]
        tabs["стор панели<br/>вкладка беседы рядом"]
    end
    api["api"]
    entry --> panel
    panel e1@-->|"фрагмент"| quote
    quote e2@-->|"текстом в начало"| field
    panel e3@-->|"Спросить в стороне"| fork
    fork e4@-->|"POST fork"| api
    api e5@-->|"ветка"| fork
    fork e6@-->|"цитата фрагмента"| seed
    fork -->|"открыть вкладку"| tabs
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwsa 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwsa 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwsa 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwsa 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwsa 7.2s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwsa 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 w6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class panel,quote,field,seed changed
    class fork,tabs,api unchanged
```

Действия с выделением — `SelectionActions` на `SelectionToolbarPrimitive`; во вкладке беседы рядом `ToMainSelectionAction` шлёт фрагмент в основную беседу `feeds.forThread(...).send` с `quiet`. Вариант «Основная беседа» ставит фрагмент цитатой над полем, переводит фокус в поле и объявляет MC-1; текст, чип, пилюли и файлы поля не меняются. Ту же цитату без панели ставит «Цитировать» в action bar сообщения. Отправка поля ставит цитату текстом в начало сообщения (KD-3). «Спросить в стороне» идёт хуком `useAskAside`, общим с кнопкой action bar: ответвление до `seq` ответа, перечитывание ленты, цитата фрагмента в `composerSeed` ветки, вкладка `beside` и фокус в её поле под цитатой. Отказ ответвления показывает то же уведомление, что кнопка action bar.

**web — отложенное сообщение**

```mermaid
---
title: "C3 · Components — web, отложить и блок «Отложено»"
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
    @keyframes lit_ccwdl{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccwdl{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «+» → «Отправить позже»"])
    subgraph webBox["web"]
        menu["1 · ComposerActions<br/>пункт, когда можно отложить"]
        dialog["2 · окно «Отправить позже»<br/>сроки, дата и время"]
        feed["3 · FeedStore<br/>отложить, сейчас, удалить"]
        client["4 · threadsApiClient"]
        block["6 · блок «Отложено»<br/>первый в FeedTrayArea"]
        fields["поля «Один раз»<br/>OnceFields"]
    end
    api["api"]
    entry --> menu
    menu e1@-->|"открыть"| dialog
    dialog e2@-->|"содержимое поля, срок"| feed
    feed e3@-->|"отложить"| client
    client e4@-->|"POST delayed"| api
    api e5@-->|"вид беседы с delayed"| feed
    feed e6@-->|"view.delayed"| block
    dialog --- fields
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwdl 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwdl 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwdl 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwdl 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwdl 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwdl 7.2s linear 6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class menu,fields,feed,client changed
    class dialog,block new
    class api unchanged
```

`ComposerAddMenu` ставит первым «Приложить файлы», а `ComposerActions` добавляет под ним «Мои промпты», «Отправить позже», разделитель, подменю «Агенты» и «Скиллы» (`RecordChoices` на `MenuSub`) и «Подключения», в порядке PM-01. «Отправить позже» стоит в меню, только когда сообщение можно отложить (`useCanSendLater`): в беседе есть сообщения, в поле есть текст или плитка, все плитки загружены. Чип уходит с отложенным сообщением. У поля, чьё сообщение уходит в CLI, после «Приложить файлы» стоит только «Мои промпты», в беседе тренера — ничего. Выбор пункта в подменю закрывает всё меню, и фокус встаёт в поле. Окно закрывается после 201 и после отмены, а фокус в обоих случаях уходит в поле. Блок «Отложено» перечитывается не своим чтением, а вместе с беседой: после своей операции и по живому событию.

**web — «Мои промпты» и звёздочка**

```mermaid
---
title: "C3 · Components — web, мои промпты и звёздочка"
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
    @keyframes lit_ccwmp{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccwmp{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «+» → «Мои промпты»"])
    subgraph webBox["web"]
        dialog["1 · окно «Мои промпты»<br/>поиск, где искать"]
        client["2 · threadsApiClient<br/>промпты, звёздочка"]
        field["5 · поле сообщения<br/>текст в позицию курсора"]
    end
    api["api"]
    entry --> dialog
    dialog e1@-->|"GET /api/prompts"| client
    client e2@-->|"запрос"| api
    api e3@-->|"строки, курсор"| client
    client e4@-->|"страница"| dialog
    dialog e5@-->|"текст строки"| field
    client ~~~ field
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwmp 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwmp 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwmp 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccwmp 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccwmp 6s linear 4.8s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class client changed
    class dialog new
    class field,api unchanged
```

Окно в беседе с сообщениями показывает сегменты «Все беседы» и «Эта беседа» и при открытии выбирает первый; в новой беседе сегментов нет, и `threadId` не передаётся. Звёздочка строки окна зовёт те же маршруты по `threadId` и `seq` строки; при ошибке под строкой встаёт строка ошибки MC-7, а строка остаётся на месте до следующего поиска. Вставка читает выделение поля в момент выбора: поле теряет фокус при открытии окна, но его `selectionStart` и `selectionEnd` остаются. После вставки окно закрывается, фокус уходит в поле, курсор встаёт после вставленного, объявление MC-7.

### Runtime Flows

#### Flow 1: Упоминание — варианты и отправка

**Starts when:** сотрудник набирает `@` и часть названия, for AC-07.1, AC-07.2, AC-07.4, AC-02.1

```mermaid
---
title: "Flow 1 · Упоминание от списка до сообщения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccwr1{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccwr1{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccwr1 13.2s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ccwr1 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_ccwr1 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ccwr1 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ccwr1 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ccwr1 13.2s linear 6.0s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ccwr1 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ccwr1 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_ccwr1 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_ccwr1 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_ccwr1 13.2s linear 12.0s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Field as поле сообщения
        participant Feed as FeedStore
    end
    participant API as api
    E->>Field: набирает «@сбо»
    Field->>API: GET /api/mentions после паузы ввода
    API-->>Field: беседы, документы, задачи
    E->>Field: выбирает беседу
    Note over Field: пилюля после чипа, «@сбо» убран, объявление MC-4
    E->>Field: «Отправить»
    Field->>Feed: текст, чип, пилюли
    Feed->>API: POST /api/threads/:threadId/messages с mentions
    alt принято
        API-->>Feed: 202
        Feed-->>Field: сообщение в ленте, пилюли над пузырём
    else отказ
        API-->>Feed: ошибка
        Feed-->>Field: текст, чип и пилюли обратно в поле
    end
```

Поле пустеет в момент нажатия, поэтому черновик цели в этот момент удаляется, а возврат при отказе записывает его снова. Пилюли на сообщении после перечитывания приходят из `mentions` записи; пока его нет, оптимистичная запись ленты показывает пилюли из поля.

#### Flow 2: Черновик после перезагрузки

**Starts when:** сотрудник набирает в поле беседы, а потом перезагружает страницу или возвращается из другой беседы, for AC-10.1, AC-10.2, AC-10.3, AC-10.4

```mermaid
---
title: "Flow 2 · Черновик пишется и возвращается"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccwr2{0%,10.0%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccwr2{0%,10.0%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccwr2 10.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ccwr2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ccwr2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ccwr2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ccwr2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ccwr2 10.8s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_ccwr2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_ccwr2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_ccwr2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Field as поле сообщения
        participant Seed as composerSeed
        participant LS@{ "type": "database" } as localStorage
    end
    E->>Field: текст, пилюля, файл
    Field->>Seed: содержимое цели
    Seed->>LS: черновик под ключом сотрудника и цели
    Note over Seed,LS: плитка пишется, только когда загружена
    E->>Field: перезагрузка, открыта та же беседа
    Field->>Seed: открыта цель
    Note over Seed,LS: ключ прочитан и разобран, неразобранный — пустой
    Seed-->>Field: текст, чип, пилюли, плитки
    E->>Field: «Отправить»
    Field->>Seed: поле пустое
    Seed->>LS: ключ удалён
```

Значение ключа разбирает схема веба; неразобранное значение читается как пустое, и поле открывается пустым. Цель новой беседы после создания беседы переносится вместе с ключом: `composerSeed.move` пишет обе цели.

#### Flow 3: Отложить сообщение и срок

**Starts when:** сотрудник выбирает срок в окне «Отправить позже», for AC-11.1, AC-11.2, AC-11.3, AC-11.4, AC-03.6, AC-03.10

```mermaid
---
title: "Flow 3 · Отложенное сообщение от окна до ленты"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccwr3{0%,7.5%{stroke:#991b1b;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccwr3{0%,7.5%{stroke:#1d4ed8;stroke-width:6px}8.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccwr3 14.4s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ccwr3 14.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ccwr3 14.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ccwr3 14.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ccwr3 14.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ccwr3 14.4s linear 6.0s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ccwr3 14.4s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ccwr3 14.4s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_ccwr3 14.4s linear 9.6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_ccwr3 14.4s linear 10.8s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_ccwr3 14.4s linear 12.0s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_ccwr3 14.4s linear 13.2s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Dialog as окно «Отправить позже»
        participant Feed as FeedStore
    end
    participant API as api
    E->>Dialog: выбирает срок в будущем
    Dialog->>Feed: содержимое поля и срок
    Feed->>API: POST /api/threads/:threadId/delayed
    alt 201
        API-->>Feed: отложенное сообщение
        Feed->>API: GET history
        API-->>Feed: вид беседы с delayed
        Feed-->>Dialog: принято, поле очищено, строка в «Отложено»
    else 400 SEND_AT_PASSED или 404
        API-->>Feed: код ошибки
        Feed-->>Dialog: ошибка у поля «Время» или строка MC-8
    end
    API->>Feed: событие change state, срок наступил
    Feed->>API: GET history
    API-->>Feed: сообщение в ленте, строки нет
```

Время в прошлом окно ловит само, до шага 2, и запроса не шлёт. «Отправить сейчас» и «Удалить» идут тем же путём от строки блока: запрос, перечитывание беседы, а ответ `{ refusal }` с причиной оставляет строку с новой причиной. Причину, которая появилась у строки, пока блок открыт, блок объявляет один раз (MC-9).

#### Flow 4: «Мои промпты» — поиск и вставка

**Starts when:** сотрудник открывает «Мои промпты» и набирает текст поиска, for AC-08.1, AC-08.2, AC-08.3

```mermaid
---
title: "Flow 4 · Поиск в отправленном и вставка в поле"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccwr4{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccwr4{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_ccwr4 9.6s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ccwr4 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_ccwr4 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ccwr4 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ccwr4 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ccwr4 9.6s linear 6.0s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ccwr4 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ccwr4 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Dialog as окно «Мои промпты»
        participant Field as поле сообщения
    end
    participant API as api
    E->>Dialog: текст поиска, «Эта беседа»
    Dialog->>API: GET /api/prompts с q и threadId после паузы
    alt список пришёл
        API-->>Dialog: строки и nextCursor
        E->>Dialog: выбирает строку
        Dialog->>Field: текст в позицию курсора
        Dialog-->>E: окно закрыто, фокус в поле, объявление MC-7
    else ошибка чтения
        API-->>Dialog: ошибка
        Dialog-->>E: «Не удалось загрузить промпты» и «Повторить»
    end
```

Вставляется только текст строки: чип, пилюли и плитки поля не меняются (AC-08.3). Следующую страницу окно читает тем же запросом с `cursor`, когда строка «Загружаем…» в конце списка стала видна.

#### Flow 5: Звёздочка в ленте

**Starts when:** сотрудник нажимает звёздочку в action bar своего сообщения, for AC-08.4

```mermaid
---
title: "Flow 5 · Звёздочка своего сообщения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccwr5{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccwr5{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ccwr5 12s linear 0.0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ccwr5 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ccwr5 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ccwr5 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_ccwr5 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_ccwr5 12s linear 6.0s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_ccwr5 12s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_ccwr5 12s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_ccwr5 12s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_ccwr5 12s linear 10.8s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Star as звёздочка
        participant Feed as FeedStore
    end
    participant API as api
    E->>Star: нажимает
    Note over Star: значок меняется сразу
    Star->>Feed: setStar для seq
    Feed->>API: PUT или DELETE /api/threads/:threadId/messages/:seq/star
    alt 204
        API-->>Feed: принято
        Note over Feed: отметка этого seq поставлена или снята
        Feed->>API: GET history с первой записи окна
        API-->>Feed: starredSeqs каждой страницы
        Feed-->>Star: отметки окна
    else ошибка
        API-->>Feed: ошибка
        Feed-->>Star: отказ
        Star-->>E: значок обратно, уведомление MC-6
    end
```

Перечитывание с первой записи окна нужно, потому что снятая звёздочка снимается со всех сообщений с этим текстом, и в окне ленты может быть ещё одно такое сообщение.

### Contract Definitions

Часть потребляет маршруты и формы [design-server.md, Contract Definitions](./design-server.md#contract-definitions) без изменений; типы и схемы берутся из `@overture-os/contracts`. Чтение вида беседы перечитывается живым событием изменения беседы вида `state` из `LiveChangeKindSchema`, на который `FeedStore` уже подписан; событие создания, удаления и отказа отложенного сообщения (`design-server.md` DC-10) веб ждёт именно этого вида.

Строка истории `GET /api/prompts` несёт `marks` — найденные участки `text` в том же виде и из того же поиска, что `MarkedText` у `GET /api/search`; окно рисует их по KD-7.

Свою границу часть пересекает только с хранилищем браузера.

- **Черновик в `localStorage`** — ключ `aos_composer:{id сотрудника}:{цель}`, где id сотрудника — `CurrentUser.id`, а цель — id беседы, `new`, id беседы рядом или `selected` — окно одного сообщения в несколько бесед ([design-multi-send](../history-organisation/design-multi-send.md)). Значение — текст поля, чип (запись библиотеки или чип действия), пилюли со ссылкой и названием и сводки загруженных файлов; разбирается схемой веба. Неразобранное значение читается как пустое, а причина отказа разбора пишется в лог без текста черновика. Пустое поле удаляет ключ. Ключ пишет и читает только `composerSeed`.

### State Transitions and Invariants

Строка блока «Отложено» на экране, от появления до ухода:

```mermaid
---
title: "Строка отложенного сообщения в блоке"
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
    [*] --> waiting: строка в view.delayed
    waiting --> busy: «Отправить сейчас» или «Удалить»
    busy --> [*]: принято, после перечитывания строки нет
    busy --> refused: ответ с причиной
    busy --> failed: ошибка запроса
    failed --> busy: та же кнопка
    waiting --> refused: перечитывание с причиной
    refused --> busy: «Отправить сейчас» или «Удалить»
    waiting --> [*]: срок, после перечитывания строки нет
    waiting: ждёт срока
    busy: кнопки недоступны, индикатор
    refused: не отправлено, причина MC-9
    failed: строка ошибки MC-9
```

**Invariants**

1. Черновик цели совпадает с содержимым её поля после каждого изменения, кроме плиток, которые ещё грузятся или не загрузились: их в черновике нет.
2. Черновик одного сотрудника не читается при входе другого: ключ несёт id сотрудника, а без известного сотрудника черновик не читается и не пишется.
3. Отложенное сообщение не проходит через очередь отправки и не создаёт оптимистичной записи ленты; в ленте оно появляется только после перечитывания беседы.
4. Пилюли и чип сообщения уходят и возвращаются вместе: отказ отправки возвращает в поле и то и другое.

## Security Considerations

- **Authentication & Authorization**: новых входов нет; все запросы идут через `apiRequest` под сеансом сотрудника, а права и владение проверяет `server`. Пилюля в ленте ведёт только по ссылке, которую вернул сервер, а недоступная не ссылка.
- **Input Validation**: значение черновика из `localStorage` разбирает схема веба, и неразобранное читается как пустое; ответы API разбирают схемы `@overture-os/contracts`. Названия и тексты бесед, документов, задач и промптов показываются как текст, без разметки.
- **Sensitive Data Handling**: черновик лежит в `localStorage` этого браузера открытым текстом под ключом сотрудника; выход из системы его не стирает. Тексты сообщений, черновиков и запросов поиска в лог не идут; ошибки API пишутся через `describeApiError`.

## Risks and Mitigation

- **Перезагрузка во время запроса отправки теряет сообщение** — поле и черновик пусты с момента нажатия, а отказ после перезагрузки вернуть некуда; вероятность низкая, окно — время запроса. Так ведёт себя и нынешняя отправка; ждущее файлов сообщение теряется так же (conversation-files CF-04).
- **Панель выделения стоит порталом в `document.body`** — `SelectionToolbarPrimitive` закрывает панель при прокрутке и не ставит её следующей остановкой Tab после текста сообщения, как требует DS; вероятность высокая. Положение при грубом указателе и доступ к панели с клавиатуры проверяются в браузере, а расхождение с DS решает UX-дизайнер.
- **Восстановленная плитка ссылается на удалённый файл** — сервер может убрать загруженный и не отправленный файл; тогда отправка получает 404 `FILE_NOT_FOUND`, и сообщение возвращается в поле с общей строкой отказа. Вероятность низкая.
- **Стрелка вверх не видит сообщений вне окна ленты** — в беседе, где последнее своё сообщение старше загруженного окна, клавиша ничего не делает; «Мои промпты» с «Эта беседа» его находит.
- **Черновик чужого браузера** — сотрудник на общем компьютере оставляет текст в `localStorage`; другой сотрудник его не видит (ключ), но браузер хранит его до следующей отправки или очистки поля.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | Approved |
| 1.2 | 2026-12-02 | Сверено с собранным кодом: `savedTarget` при открытии черновика, возврат пилюль через `putBack`, `SelectionActions` и слот «Спросить в стороне», `content-visibility` корня под панелью, отметки окна по всем страницам и `setStar`, высота листа «Моих промптов», очистка поля после откладывания |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-12 | Фича chat-library: список `@` — `TriggerPopover` библиотеки с прежними пилюлями (KD-2); панель выделения — `SelectionToolbarPrimitive`, цитата над полем `ComposerPrimitive.Quote` уходит текстом в начале сообщения и хранится в черновике (KD-1, KD-3, DC-1, DC-2) |
| 1.5 | 2026-12-12 | «Цитировать» в action bar ответа и своего сообщения ставит цитатой выделение в сообщении или весь его текст (KD-3, DC-16; UXRD KD-9, SQ-05) |
| 1.6 | 2026-12-13 | По chat-aui-model: беседы сабагента в ленте нет, условия «Спросить в стороне» без неё (KD-3, FR-06) |
| 1.7 | 2026-12-23 | Цель `selected` — черновик окна одного сообщения в несколько бесед (history-organisation, часть `multi-send`) |
| 1.8 | 2026-12-23 | Текст, который `composerSeed` держит, чтобы поле дописало его после черновика (KD-1); правило цитирования `quoteLines` (KD-3) |
| 1.9 | 2026-12-23 | По коду: отметки звёздочек в сообщения переносит `settledFeed` |
| 1.10 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели, агентов над полем ввода показывает плашка `ConversationAgents` |
| 1.11 | 2026-12-31 | Что содержит список `/` рядом со списком `@` |
| 1.12 | 2027-01-02 | По коду: поля даты и времени — `OnceFields`, общие с формой задачи; блок цитаты — `ComposerQuote`; цитата «Спросить в стороне» — до 200 знаков; «Отправить позже» стоит в «+», только когда сообщение можно отложить, агенты и скиллы — в подменю |
