# Элементы чата — дизайн части `web`

**Status:** На утверждении · **Date:** 2026-12-12 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-api.md#contract-definitions](./design-api.md#contract-definitions)

## Snapshot

**Overview.** Часть показывает на экране то, что часть `api` начала отдавать, и добавляет к ленте, полю сообщения и панели несколько небольших элементов. Лента делит историю на ходы тем же правилом, что сервер, и ставит источники хода частями сообщения хода сразу за вызовом, который их вернул: номер `[2]` в тексте становится меткой, а строка вызова показывает число своих источников и их плашки в деталях. Поле сообщения показывает заполнение истории и стоимость беседы из вида беседы и строку о квоте из сведений «мои модели»; всё перечитывается, когда ход кончился. Поиск в беседе — ещё один экземпляр существующего стора поиска с отбором по беседе, а переход к совпадению идёт через существующие цели ленты. Выбор частей предложения собирает текст из оставленных мест на экране и сохраняет его существующей правкой сотрудника с проверкой версии.

- **Не меняется**: контракт части `api`; путь отправки, очередь, «Прервать» и «Повторить»; лоток над полем сообщения; вид вызова на странице агента, кроме плашек источников.
- **Главный риск**: модель ставит номер не у того утверждения или не ставит его; экран это не проверяет, а карточка источника показывает адрес до перехода ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Ход кончает функция `endsTurn` из `contracts`; номер в тексте становится меткой на разборе и находит источник среди частей `source` сообщения хода

Метка `[2]` должна вести к источнику `[2]` того же хода, а следующий ход нумерует источники заново (AC-04.2, AC-04.3). Ход — одно сообщение ассистента, и `settledFeed` ставит источники каждой записи `tool_result` частями `source` сразу за вызовом, который их вернул ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-1, KD-6). Метка ищет ближайшую часть `source` со своим номером, которая стоит в том же сообщении хода раньше текста с меткой. Так более поздний источник с тем же номером заменяет ранний только для более позднего текста, как требует контракт (design-api.md, KD-2). Черновик идущего шага — последние части того же сообщения (design-timeline KD-1), поэтому метка появляется, как только источник с её номером записан.

Лента держит не всю историю, а окно последних записей: первое чтение приносит до 100 записей (`HISTORY_PAGE_SIZE`), более ранние подгружаются, когда сотрудник листает вверх или переходит к найденному месту. `settledFeed` видит только окно. Если ход начался раньше окна, его сообщение собирает части только из загруженных записей: номер, чей источник лежит до окна, остаётся текстом, у хода нет времени, а карточкой плана становится первый вызов списка задач внутри окна. Когда окно дорастает до начала хода, `settledFeed` пересчитывает ленту, и метки, время и место карточки становятся полными. Чтение истории до начала хода при каждом открытии отвергнуто: ход исследования бывает длиннее окна, и беседа открывалась бы несколькими чтениями ради ответа, до которого сотрудник может не долистать ([Risks and Mitigation](#risks-and-mitigation)).

Конец хода определяет чистая функция `endsTurn` из `@overture-os/contracts` ([design-api.md, Contract Definitions](./design-api.md#contract-definitions)): она берёт одну запись истории и возвращает `true` для `model_answer` с пустым `toolCalls` и для события `interrupted`, `stopped` или `failed`. Запись `HistoryEntry`, которую читает экран, проходит в неё без отображения. Шаг инструментов сервера зовёт ту же функцию, когда раздаёт номера источников (design-api.md, KD-2), поэтому `settledFeed` заканчивает ею сообщение хода (design-timeline KD-1), а не держит свою копию в `to-feed.ts`: при первой правке правила копия разошлась бы с сервером, и метки повели бы не туда. 

Номер становится меткой на разборе Markdown: шаг разбора, как существующий `remarkLoneFormulaAsDisplay`, выделяет `[n]` из цифр в тексте вне кода и ссылок в свой элемент. Компонент элемента ищет номер среди частей `source`, которые стоят в сообщении хода раньше этого текста; `AnswerText` даёт их через контекст, как он уже даёт `VisualizationPlaceContext`. Нет контекста или такой части — компонент пишет `[n]` обычным текстом. Контекст даёт только `AnswerText`, который рисует итоговый и промежуточный текст хода (UXRD, EL-01), поэтому рассуждения, документы и отчёты, которые рисует тот же `MarkdownText`, меток не получают, а `MarkdownText` не получает никакого флага. Сноски разметки `[^1]` отвергнуты: модель пишет `[1]`, а сноска без определения остаётся текстом.

#### KD-2: Карточка плана — запись реестра для четырёх инструментов списка задач; первый вызов хода отмечает `settledFeed`, а список задач лента берёт из контекста, который заполняет хозяин ленты

Карточка плана стоит на месте первого вызова списка задач в ходе главного агента, а остальные вызовы остаются строками (AC-16.1, AC-16.2). Свой вид вызова по правилу [feed-widget.md](../../code-system/patterns/feed-widget.md) — запись `FEED_WIDGETS` по имени инструмента. Имена четырёх инструментов реестр берёт из списка `TASK_LIST_TOOLS` в `@overture-os/contracts` ([design-api.md, Contract Definitions](./design-api.md#contract-definitions)). Одна запись класса `card` встаёт под все четыре имени. `settledFeed` идёт по ходам (KD-1) и отмечает в данных вызова первый вызов списка задач хода. `dataOf` отдаёт карточку только для отмеченного вызова в ленте вида `thread`; в ленте страницы агента вызов рисует общая строка (AC-16.5).

Карточка показывает текущий список беседы, и её «Открыть» открывает вкладку «План», а список уже читает `useChatTasks` оболочки для вкладки и меню «+». Второй `useAgentTasks` в карточке дал бы второе чтение и второй подписчик на изменения той же беседы. Поэтому `ChatShell` кладёт то же значение `ChatTasks` в новый контекст из `lib/shell`, а карточка читает его. Вкладка беседы рядом показывает ленту другой беседы, поэтому кладёт в контекст список своей беседы. Других хозяев у ленты беседы нет, а в ленте страницы агента карточка не рисуется, поэтому контекст обязателен: хук чтения контекста без значения бросает ошибку, как `useShellServices`. Состояние «План не загрузился» с «Открыть» карточка показывает, когда не прочитался сам список задач. Тип `ChatTasks` переезжает к контексту в `lib/shell`, потому что лента не импортирует `shell`.

#### KD-3: Сведения беседы читают поля `chat` вида беседы из стора ленты; строка квоты перечитывает «мои модели», когда появилась, когда сменилась модель и когда ход кончился

Вид беседы стор ленты уже перечитывает на изменения `entries` и `state` и после смены модели (`chooseModel`), поэтому кольцо и сумма обновляются сами (AC-06.2, AC-07.2). Отдельного чтения у кнопки сведений нет. Доля — `contextTokens` от `compactionThreshold`. Если `contextTokens` — `null`, а `costUsd` — `0`, история пуста (AC-06.4); если `contextTokens` — `null`, а `costUsd` больше нуля, история сжата и после сжатия вызовов ещё не было (design-api.md, Flow 2). Для сжатой истории кнопка рисует пустое кольцо и сумму беседы, а её имя и строка карточки вместо чисел истории говорят «История сжата» (тексты — UXRD, MC-2; вид — [conversation-meter.md](../../design-system/components/conversation-meter.md), состояние «История сжата»). Так у заполнения три состояния: пустая история, сжатая история и доля порога.

Остаток квоты есть только в `GET /api/access/models`, а не в виде беседы. Строка квоты читает его существующим `feedModels()` из `ShellServices` в трёх случаях: когда строка появилась, когда в поле сменилась модель и когда ход кончился, то есть `chat.status` беседы перестал быть `working` (AC-08.5). Чтение `useResource` выбора модели отвергнуто: оно живёт в компоненте меню, а строка видна и при закрытом меню. Перечитывание на каждое изменение беседы, как `useReloadOnChange`, отвергнуто: во время хода оно читало бы расход раз в секунду без пользы. Строку находит модель, выбранная в поле: `chat.model` начатой беседы или выбор `composerSeed` новой. Дату сброса экран считает сам: первое число следующего месяца по UTC (AC-08.3).

#### KD-4: Время хода — `metadata.timing` сообщения хода из записей; длительность рассуждения тикает только у живого рассуждения и держится в сторе ленты по `seq` ответа до перезагрузки

Время хода видно и после перезагрузки (AC-14.1), поэтому его считают из записей: `settledFeed` собирает начало, первый токен и конец хода, в `metadata.timing` они попадают вместе с сообщением хода, а подпись читает их `useMessageTiming` (design-timeline KD-6). Начало — `sentAt` сообщения, которое открыло ход, или его `createdAt`, когда `sentAt` нет; первый токен — `firstTokenAt` первого ответа модели хода; конец — `createdAt` итогового ответа. Время получает только ход, который открыло сообщение сотрудника или агента (`task`, `user_message`, `agent_message`). Ход, разбуженный отчётом сабагента, и ход, который кончило событие прерывания или остановки, времени не получают (AC-14.2, EL-08). Без `firstTokenAt` видно только полное время.

Длительность рассуждения после перезагрузки не показывается (AC-14.4), поэтому по времени соседних записей она не считается. Пока модель рассуждает, строка рассуждений черновика считает секунды от `reasoningAt` новым хуком, который раз в секунду перерисовывает только эту строку; существующий `useNow` обновляется лишь при возврате на вкладку и в полночь. Когда черновик уступает место записанному ответу, стор ленты кладёт измеренную длительность в свою карту под `seq` этого ответа, а `settledFeed` ставит её в `timing` части рассуждения (design-timeline KD-6); так строка держит её, пока стор жив. Хранить длительность на сервере отвергнуто PRD (Won't Have).

#### KD-5: Поиск в беседе — четвёртый экземпляр `createSearchStore` в `ShellServices`, у которого есть беседа поиска; переход идёт через стор целей ленты новым открывающим `find`, который не уводит фокус

Поиск по всем беседам уже умеет задержку ввода, предел в два знака, страницы по курсору, сбой и переход к совпадению через `feedTargets.open`. Его три экземпляра — сайдбар, палитра и архив — живут в `ShellServices` ([shell-store.md](../../code-system/patterns/shell-store.md)). Поиск в беседе — четвёртый экземпляр `conversationFind` там же, созданный при первом чтении. Состояние стора получает беседу поиска `threadId`: команда `scope` ставит беседу и стирает прежний текст и совпадения, `scope(null)` их тоже стирает, а запрос `searchConversations` уходит с этой беседой. Беседа поиска и есть признак открытой строки: строка видна, когда она равна центральной беседе. Ctrl/⌘+F, кнопка шапки и команда палитры зовут `scope` с центральной беседой; Esc, «×» и уход ленты с этой беседы зовут `scope(null)`. Экземпляры сайдбара, палитры и архива `scope` не зовут, и их запросы прежние. Второй стор поиска со своей задержкой и страницами отвергнут: он повторил бы существующий. Отдельный стор открытия строки отвергнут: беседа поиска уже говорит, открыта ли строка и где.

Совпадения приходят от самого нового, и строка нумерует их в этом порядке: «↑» ведёт к следующему в списке, а у конца списка подгружает страницу `loadMore`. Пока `nextCursor` есть, у числа стоит «+». Открывающий `find` у цели ленты делает всё, что `search` — прокрутку, подгрузку окна, раскрытие цепочки, — но оставляет фокус в поле строки (conversation-find.md, Accessibility).

#### KD-6: Изменённые места и сборка текста — функции `line-diff.ts`; «Принять выбранное» сохраняет собранный текст правкой сотрудника и отклоняет предложение

Изменённое место — подряд идущие строки «+» и «−» между строками без изменений (text-diff.md, часть 9). `line-diff.ts` уже строит эти строки, поэтому там же лежат номер места у каждой изменённой строки и сборка текста: строки без изменений идут как есть, оставленное место даёт свои строки «+», отброшенное — свои строки «−». Когда оставлены все места, собранный текст равен предложению, а когда ни одного — открытому тексту.

Оставлены все — «Принять» зовёт существующее принятие. Отброшено хоть одно — вкладка отправляет `PUT` документа с собранным текстом и `expectedVersion` версии, от которой сотрудник открыл предложение, а затем `proposal/reject` (PRD, Constraints). Ответ 409 `DOCUMENT_VERSION_CONFLICT` открывает выбор DE-06; там «Взять выбранное» шлёт тот же собранный текст с номером текущей версии, а «Оставить текущее» отклоняет предложение (AC-21.3). Перед отправкой вкладка сравнивает `proposal.at` перечитанного документа со временем, от которого строилось сравнение: если агент дополнил предложение, запрос не уходит, места строятся заново и все снова оставлены (AC-21.4). Отдельного маршрута частичного принятия нет по PRD (Won't Have).

#### KD-7: Визуализация узнаёт, пишется ли ответ, из `data-status` контейнера `MarkdownTextPrimitive` через свой компонент контейнера и контекст

`INTERNAL.useSmoothStatus` — закрытый API библиотеки (AC-11.3). Открытый путь проверен в установленном `@assistant-ui/react-markdown` 0.14.27: `MarkdownTextPrimitive` рисует контейнер, переданный свойством `containerComponent`, и даёт ему свойство `data-status` из того же сглаженного статуса. `MarkdownText` передаёт свой компонент контейнера, который рисует `div` с этим атрибутом и кладёт статус в контекст; блок визуализации читает контекст вместо `INTERNAL`. Статус меняется вместе с перерисовкой контейнера, поэтому ветка «пишется» переключается так же, как сейчас. Чтение атрибута из DOM отвергнуто: изменение атрибута не перерисовывает React-компонент.

## Terms

- **Ход** — записи истории агента после конца его прошлого хода (design-api.md, Terms).
- **`endsTurn`** — функция из `@overture-os/contracts`, которая говорит, кончает ли запись истории ход: истина для ответа модели без вызовов и для события прерывания, остановки или сбоя (design-api.md, Contract Definitions).
- **Сообщение хода** — одно сообщение ассистента в ленте на весь ход; источники в нём — части `source` за вызовами (design-timeline, Terms).
- **Стор ленты** — `FeedStore`: держит вид беседы или агента, черновик ответа и команды ленты.
- **`settledFeed` и `liveTail`** — чистые функции сборки ленты: первая строит сообщения из прочитанного вида беседы, вторая добавляет к ним черновик и отправленные сообщения, которых ещё нет в истории.
- **Реестр виджетов** — `FEED_WIDGETS`: свой вид для части ленты или для вызова инструмента по его имени ([feed-widget.md](../../code-system/patterns/feed-widget.md)).
- **Цель ленты** — место в ленте, к которому стор целей `feedTargets` прокручивает и которое отмечает.
- **Изменённое место** — подряд идущие изменённые строки предложения (PRD, Terms).

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (тексты интерфейса через next-intl)

**Out of scope**

- Сервер: номера источников, файлы картинок, поля `chat`, `firstTokenAt`, отбор поиска по беседе — часть `api`.
- Поиск по всем беседам в сайдбаре и палитре: его экземпляры стора и вид не меняются.
- Повтор отдельного вызова, разбивка стоимости по агентам, источники сабагента в нумерации родителя (PRD, Won't Have).
- Масштаб и поворот увеличенной картинки; увеличение картинок из Markdown и вложений сообщения.
- Страница «Моя память» и страница памяти библиотеки: таблица и действия прежние.

**Constraints**

- **Нет новых событий живого потока.** Кольцо и сумма идут из вида беседы, который стор ленты уже перечитывает; строка квоты и вид «Память» перечитываются по признакам, которые экран уже получает (KD-3, вид «Память» ниже).
- **Только открытый API библиотеки чата.** После части поиск по коду веба не находит `INTERNAL` (KD-7).
- **Тексты.** Все строки — в `src/i18n/translations/{en,ru}`, фразы с числом — целыми ICU-строками с тремя формами в `ru`.
- **Тесты.** Интеграционные и E2E-тесты фичи пишутся после проверки в браузере, без заготовок. В той же фазе, что меняет поведение, исполнитель чинит существующие тесты, которые оно ломает: `features/chat/feed/to-feed.test.ts` (длительность рассуждения у записанных ответов, карточки файлов, строки сабагентов одним шагом), `i18n/i18n.test.tsx` (`ReasoningTrigger` с длительностью), `components/line-diff.test.ts`, `lib/shell/panel-store.test.ts`, `features/shell/palette/palette-commands.test.ts`, `lib/keyboard-shortcuts.test.ts`, `features/shell/use-global-shortcuts.test.tsx`, `features/shell/chat-header.test.tsx`, `features/chat/inline-vis/inline-visualization.test.tsx`, а из `src/test/int` — `document-coediting-web` (вид версии открывается сравнением), `memory-hygiene-web` (общая таблица моей памяти), `feed-widgets-web` и `history-organisation-web` (меню «+» и палитра видов беседы), `agent-platform-web` (строки сабагентов и `data-agent-id`), `conversation-search-thread` (параметр поиска). Фикстуры новых полей контракта (`test/fixtures.ts`) чинит фаза части `api`, которая меняет контракт (design-api.md, Constraints).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Правило конца хода `endsTurn` в `contracts` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | reused | функцию даёт часть `api` ([design-api.md, Contract Definitions](./design-api.md#contract-definitions)); её зовёт `settledFeed` (KD-1) |
| Метка источника и плашки у вызова | — | new | искали в дизайн-системе и коде: метка состояния, упоминание, сноски разметки, `linkPolicy`; ни одна не открывает внешнюю страницу по номеру хода |
| Карточка плана | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | запись `card` под четыре имени инструментов; список задач — из контекста `ChatTasks` (KD-2) |
| Имя блока параллельных сабагентов | [chat-element.md](../../code-system/patterns/chat-element.md) | extended | доступное имя MC-10 у списка блока сабагентов одного шага (design-timeline KD-2, KD-3) |
| Картинка из MCP | [chat-element.md](../../code-system/patterns/chat-element.md) | reused | часть `file` за любым вызовом с `file`; картинку рисует копия элемента Image (design-timeline KD-5) |
| Вид «Память» | [feed-widget.md](../../code-system/patterns/feed-widget.md), [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | вид беседы в `PANEL_TABS`; таблица — общая с аккаунтом |
| Поиск в беседе | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | четвёртый экземпляр `createSearchStore` с беседой поиска; открывающий `find` у `feedTargets` (KD-5) |
| Тикающая длительность рассуждения | — | new | искали таймеры в `hooks` и `lib`: `useNow` обновляется только при возврате на вкладку и в полночь |
| Изменённые места и сборка текста | — | extended | `line-diff.ts` (KD-6) |
| Увеличенная картинка | — | new | собрана из `Dialog` и `DialogPopup` со своими классами окна, как `form-sheet.tsx`; у `DialogContent` нового размера нет |

## Acceptance Criteria

### FR-04: Источники и метки на экране

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4
- Если в одном ходе два источника с одним номером, метка ведёт к ближайшему предыдущему из них (KD-1).
- Источник с адресом не `http://` и не `https://` метка и плашка не открывают, а карточка показывает адрес текстом (NFR-01).
- `[n]` в рассуждениях, документе, отчёте и сообщении сотрудника остаётся текстом.

### FR-05: Картинка из MCP в ленте

- From the PRD: AC-05.1, AC-05.2
- В ленте сабагента картинка стоит там же, что в ленте беседы, потому что обе строит `settledFeed`: файл `save_file` — часть `file`, файл другого вызова — в раскрытом теле строки вызова (design-timeline KD-5).

### FR-06: Заполнение истории в поле сообщения

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4
- Если `contextTokens` — `null`, а `costUsd` больше нуля, кольцо пустое, а кнопка и карточка говорят, что история сжата (UXRD, MC-2; KD-3).

### FR-07: Стоимость беседы

- From the PRD: AC-07.1, AC-07.2

### FR-08: Предупреждение о квоте модели беседы

- From the PRD: AC-08.1, AC-08.2, AC-08.3, AC-08.4, AC-08.5
- На экране нового чата строка идёт по модели, выбранной для первого сообщения (EL-05).

### FR-09: «Продолжить» после прерывания

- From the PRD: AC-09.1, AC-09.2, AC-09.3, AC-09.4
- Если сообщение не ушло, под полем стоит строка сбоя отправки, а кнопка снова видна (EL-06).

### FR-10: Число упавших вызовов в группе

- From the PRD: AC-10.1, AC-10.2, AC-10.3

### FR-11: Визуализация без закрытого API библиотеки

- From the PRD: AC-11.1, AC-11.2, AC-11.3

### FR-14: Время хода и рассуждения

- From the PRD: AC-14.1, AC-14.2, AC-14.3, AC-14.4
- Ход, который кончило событие прерывания или остановки, времени не получает (KD-4).

### FR-15: Поиск в открытой беседе

- From the PRD: AC-15.1, AC-15.2, AC-15.3, AC-15.4
- Пока поиск может вернуть ещё совпадения, у их числа стоит «+», а «↑» у последнего загруженного подгружает следующие (KD-5).
- Фокус на всех переходах остаётся в поле строки поиска.

### FR-16: Карточка плана в ленте

- From the PRD: AC-16.1, AC-16.2, AC-16.3, AC-16.4, AC-16.5

### FR-17: Вкладка «Память» в панели

- From the PRD: AC-17.1, AC-17.2, AC-17.3

### FR-18: Параллельные сабагенты — один блок

- From the PRD: AC-18.1, AC-18.2
- Кнопка работающего агента в полосе «Агенты» прокручивает ленту к его пункту в блоке сабагентов и ставит фокус на имя агента.

### FR-19: Увеличение картинки

- From the PRD: AC-19.1, AC-19.2

### FR-20: Сравнение версий документа

- From the PRD: AC-20.1, AC-20.2
- Если сравнение упёрлось в предел, вид версии показывает её текст и строку MC-12.

### FR-21: Выбор частей предложения

- From the PRD: AC-21.1, AC-21.2, AC-21.3, AC-21.4, AC-21.5
- Если оставлены все места, «Принять» работает, как до фичи: существующим принятием предложения (KD-6).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — элементы чата в вебе"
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
    @keyframes lit_cew2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_cew2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник в беседе"])
    subgraph os["Overture OS"]
        web["web<br/>лента, поле, панель"]
        api["api<br/>вид беседы, поиск"]
    end
    page(["страница источника"])
    entry --> web
    web e1@-->|"сообщение, текст документа"| api
    web e2@-->|"вид, поиск, модели"| api
    api e3@-->|"источники, сведения"| web
    web e4@-->|"новая вкладка"| page
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew2 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew2 4.8s linear 3.6s infinite
    class entry entry
    class web changed
    class api,page unchanged
    class e1 w1
    class e2 r2
    class e3 r3
    class e4 r4
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Меняется только `web`; `api` в этой части тот, что описан в design-api.md. Функцию `endsTurn` и константы имён инструментов списка задач в `contracts` даёт часть `api` (design-api.md, Contract Definitions); веб их импортирует.

#### C3 · Components: web

**web — ответ, ход и карточки в ленте**

```mermaid
---
title: "C3 · Components — web, ответ, ход и карточки в ленте"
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
    @keyframes litr_cew3a{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ беседа открыта или изменилась"])
    subgraph webBox["web"]
        store["1 · стор ленты<br/>вид беседы"]
        tofeed["2 · settledFeed<br/>ходы, источники, время"]
        answer["3 · ответ<br/>метки источников"]
        toolrow["4 · строка вызова<br/>плашки источников"]
        widgets["5 · FEED_WIDGETS<br/>план, строки запуска"]
        tasks["6 · контекст ChatTasks<br/>список задач беседы"]
    end
    api(["api"])
    entry --> store
    store e1@-->|"GET вида"| api
    api e2@-->|"записи с sources"| store
    store e3@-->|"записи"| tofeed
    tofeed e4@-->|"текст и источники"| answer
    tofeed e5@-->|"вызов и источники"| toolrow
    tofeed e6@-->|"части и вызовы"| widgets
    tasks e7@-->|"задачи"| widgets
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3a 8.4s linear 7.2s infinite
    class entry entry
    class store,tofeed,answer,toolrow,widgets changed
    class tasks new
    class api unchanged
    class webBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

- **Стор ленты** держит ещё карту длительностей рассуждения по `seq` ответа (KD-4). Когда чтение приносит новые записи и снимает черновик, длительность рассуждения черновика уходит под `seq` первого нового ответа с рассуждением.
- **`settledFeed`** за один проход по записям: ставит источники каждой записи `tool_result` частями `source` за вызовом (KD-1; design-timeline KD-6); кладёт время хода в `metadata.timing` сообщения хода (KD-4); отмечает первый вызов списка задач хода (KD-2); ставит часть `file` за вызовом `save_file`, а файл другого вызова кладёт в данные вызова (AC-05.1; design-timeline KD-5); кладёт в данные вызова запуска `agentIds` и `stepSeq`, по которым вызовы запуска одного шага встают в один блок сабагентов (AC-18.2; design-timeline KD-2, KD-3).
- **Ответ** (`AnswerText`) даёт компоненту метки контекстом части `source` сообщения хода, которые стоят раньше текста (KD-1). Время хода стоит у правого края ряда действий, по виду EL-08; подпись читает его `useMessageTiming` из `metadata.timing` сообщения хода.
- **Строка вызова** (`ToolFallback`) считает свои части `source`: их число стоит в строке, а плашки — первым блоком деталей (design-timeline KD-6; tool-call.md, части 10 и 11). Счёт упавших вызовов делает строка цепочки по частям своей группы (design-timeline KD-2): упавшие — исходы `tool_error` и `transport_failure`, и это множество объявлено одно рядом с `OUTCOME_LOOK` в `tool-call-outcome.tsx` (AC-10.2).
- **Метка и плашка** — один компонент источника с двумя видами по source-link.md: ссылка при адресе `http` или `https`, иначе кнопка; карточка — `Popover` из `components/ui`, который открывается наведением, фокусом и первым касанием.
- **Блок параллельных сабагентов** — группа `group-launch-{seq}` одного шага (design-timeline KD-2, KD-3): видимой шапки нет, а список блока несёт доступное имя MC-10 с числом агентов шага; у блока из одного агента имя не называет его параллельным (AC-18.2). Атрибут `data-agent-id` стоит на имени агента в пункте блока, поэтому полоса «Агенты» находит пункт.

**web — поле сообщения**

```mermaid
---
title: "C3 · Components — web, поле сообщения"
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
    @keyframes litr_cew3b{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ход кончился или сменилась модель"])
    subgraph webBox["web"]
        store["1 · стор ленты<br/>перечитывает вид"]
        meter["2 · сведения беседы<br/>кольцо и сумма"]
        quota["3 · строка квоты<br/>остаток модели"]
        models["4 · feedModels<br/>мои модели"]
    end
    api(["api"])
    entry --> store
    store e1@-->|"GET вида"| api
    api e2@-->|"chat с числами"| store
    store e3@-->|"chat"| meter
    store e4@-->|"ход кончился"| quota
    quota e5@-->|"перечитать"| models
    models e6@-->|"GET моделей"| api
    api e7@-->|"остаток и квота"| models
    models e8@-->|"строка модели"| quota
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3b 9.6s linear 8.4s infinite
    class entry entry
    class meter,quota new
    class store,models,api unchanged
    class webBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
```

- **Сведения беседы** встают в узел `picker` поля сообщения перед `ModelPicker`, в `SeededComposer` и `TrainerComposer`. Кнопка не рисуется у цели новой беседы, где вида ещё нет (EL-04). Карточка с числами — тот же `Popover`, что у источника; нажатие закрепляет её.
- **Строка квоты** встаёт узлом `note` поля сообщения после существующей строки предела прогона проверки, поэтому `Composer` новых свойств не получает. Остаток и квоту она берёт у строки «моих моделей» с моделью из поля; показывается при остатке не больше 10% квоты или `exhausted`. «Выбрать другую модель» открывает меню `ModelPicker`.
- **«Продолжить»** стоит под строкой события `interrupted` или `stopped` в ленте беседы и на странице агента, пока сообщение этой строки последнее (`message.isLast`) и агент не работает. Нажатие зовёт обычный `FeedStore.send` с текстом MC-4 на языке интерфейса, то есть тот же путь, что набранное сообщение: при сбое под полем встаёт существующая строка сбоя отправки, а текст сообщения возвращается в поле перед набранным.

**web — поиск в беседе**

```mermaid
---
title: "C3 · Components — web, поиск в беседе"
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
    @keyframes litr_cew3c{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ Ctrl/⌘+F, кнопка шапки, палитра"])
    subgraph webBox["web"]
        search["1 · conversationFind<br/>беседа поиска"]
        bar["2 · строка поиска<br/>счётчик и фрагмент"]
        targets["3 · feedTargets<br/>открывающий find"]
        mark["4 · отметка в ленте<br/>прокрутка, подгрузка"]
    end
    api(["api"])
    entry --> search
    search e1@-->|"беседа открыта"| bar
    bar e2@-->|"текст"| search
    search e3@-->|"GET /api/search"| api
    api e4@-->|"страница совпадений"| search
    search e5@-->|"совпадения"| bar
    search e6@-->|"открыть совпадение"| targets
    targets e7@-->|"цель"| mark
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3c 8.4s linear 7.2s infinite
    class entry entry
    class bar new
    class search,targets,mark changed
    class api unchanged
    class webBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

- **`conversationFind`** — экземпляр стора поиска в `ShellServices` с беседой поиска (KD-5). Ctrl/⌘+F — новое сочетание таблицы `lib/keyboard-shortcuts.ts` с обработчиком в `use-global-shortcuts.ts`. Сочетание забирается у браузера только на экране беседы, а при открытом модальном окне, меню или листе стоит в стороне по общему правилу `isShortcutBlocked`. Кнопка «Найти в беседе» встаёт в `ChatHeaderView` перед кнопкой панели, команда — в группу «Эта беседа» палитры.
- **Строка поиска** стоит над колонкой ленты центральной беседы; во вкладке беседы рядом её нет. Фрагмент совпадения рисует существующий `MarkedTextView`. Новые сообщения во время поиска в совпадения не попадают, пока текст не изменился, потому что стор не перечитывает страницы сам.
- **Отметка в ленте** — существующий `useFeedSearchMark`: открывающий `find` прокручивает и отмечает цель, подгружает окно с более ранними записями и раскрывает цепочку с вызовом, но фокус на цель не ставит. Закрытие строки зовёт `feedTargets.open(null)`, и отметка уходит, а лента стоит на месте.

**web — выбор частей предложения**

```mermaid
---
title: "C3 · Components — web, выбор частей предложения"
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
    @keyframes lit_cew3d{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Принять выбранное»"])
    subgraph webBox["web"]
        view["1 · вид предложения<br/>отметки «Оставить»"]
        diff["2 · line-diff<br/>места и сборка текста"]
        client["3 · threadsApiClient<br/>правка и отклонение"]
    end
    api(["api"])
    entry --> view
    view e1@-->|"места и отметки"| diff
    diff e2@-->|"собранный текст"| view
    view e3@-->|"текст и версия"| client
    client e4@-->|"PUT документа"| api
    api e5@-->|"новая версия"| client
    client e6@-->|"отклонить предложение"| api
    api e7@-->|"документ"| client
    client e8@-->|"ответ"| view
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 7.2s infinite
    classDef w8 stroke:#f4a5a5,stroke-width:2px,animation:lit_cew3d 9.6s linear 8.4s infinite
    class entry entry
    class view,diff changed
    class client,api unchanged
    class webBox frame
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    class e8 w8
```

- **Вид предложения** (`ProposalView`) держит отметки мест и время `proposal.at`, от которого построено сравнение; `TextDiff` в варианте «Предложение» получает места, отметки и смену отметки и рисует части 9 и 10 text-diff.md. Отметок нет, когда место одно или сравнение упёрлось в предел. Подпись «Принять» и строка «Ничего не оставлено» идут от числа оставленных мест.
- **Сборка текста** — чистая функция `line-diff.ts` (KD-6). Перед сохранением вид сверяет время предложения у перечитанного документа; при расхождении запрос не уходит.
- **Сохранение** — существующие `saveThreadDocument` и `rejectThreadDocumentProposal`. Если правка прошла, а отклонение упало, новая версия уже сохранена, а вид показывает ошибку решения MC-6 document-coediting; предложение остаётся до следующего решения сотрудника.

**web — версия документа**

```mermaid
---
title: "C3 · Components — web, версия документа"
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
    @keyframes litr_cew3e{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник выбрал версию"])
    subgraph webBox["web"]
        vview["1 · вид версии<br/>«Изменения · Текст»"]
        client["2 · threadsApiClient<br/>две версии"]
        tdiff["3 · TextDiff<br/>вариант «Версия»"]
        diff["4 · line-diff<br/>строки «+» и «−»"]
    end
    api(["api"])
    entry --> vview
    vview e1@-->|"версии N и N−1"| client
    client e2@-->|"GET двух версий"| api
    api e3@-->|"тексты"| client
    client e4@-->|"тексты"| vview
    vview e5@-->|"два текста"| tdiff
    tdiff e6@-->|"сравнить"| diff
    diff e7@-->|"строки"| tdiff
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3e 8.4s linear 7.2s infinite
    class entry entry
    class vview,tdiff changed
    class client,diff,api unchanged
    class webBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

- **Вид версии** (`VersionView` в `document-versions.tsx`) читает версию N и версию N−1 одним `useResource`; у версии 1 второго чтения и переключателя нет (AC-20.2). Версии документа только добавляются, и номер новой на единицу больше текущей ([immutable-versions.md](../../code-system/patterns/immutable-versions.md)), поэтому предыдущая версия — N−1. Переключатель «Изменения · Текст» — две `Button` размера `sm` с `aria-pressed`, как переключатель «Сначала согласовать» поля сообщения: своего компонента переключателя в `components/ui` нет. Выбор держится в состоянии вида, пока открыта вкладка.
- **`TextDiff`** получает вариант «Версия» без заголовка, возврата и ряда решения; три варианта компонент различает по своим свойствам, а не по флагу варианта.

**web — панель: «Память» и увеличенная картинка**

```mermaid
---
title: "C3 · Components — web, вид «Память»"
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
    @keyframes litr_cew3f{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «+» → «Память»"])
    subgraph webBox["web"]
        tab["1 · PANEL_TABS memory<br/>вид беседы"]
        table["2 · таблица моей памяти<br/>общая с аккаунтом"]
        reload["3 · useReloadOnChange<br/>изменения беседы"]
    end
    api(["api"])
    entry --> tab
    tab e1@-->|"тело вида"| table
    table e2@-->|"GET /api/memory"| api
    api e3@-->|"записи сотрудника"| table
    reload e4@-->|"перечитать"| table
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef frame fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3f 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3f 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3f 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_cew3f 4.8s linear 3.6s infinite
    class entry entry
    class tab new
    class table changed
    class reload,api unchanged
    class webBox frame
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
```

- **Вид «Память»** — новый вид беседы `memory` в `TabSchema`, `CONVERSATION_VIEWS` и `PANEL_TABS`; `menuViews` ставит его после «Файлов» во всех беседах, а палитра берёт его из того же списка. Тело — строка MC-9 и таблица.
- **Таблица моей памяти** — разводка `MemoryTable` из `MemorySection` аккаунта, вынесенная в один компонент области `account`: чтение `accessApi.memory`, удаление, история, возврат и автор «вы». Её рисуют и страница аккаунта, и вид панели, потому что вторая копия этой разводки — повтор блока по правилу DRY.
- **Перечитывание** — существующий `useReloadOnChange` по беседе вида: запись, которую агент запомнил в ходе, приходит вместе с изменениями `entries` и `state` этой беседы (AC-17.2), не чаще раза в секунду. Отдельный признак конца хода отвергнут: та же цель уже решена хуком, которым перечитываются «Файлы» и «План».
- **Увеличенная картинка** — компонент рядом с `FileTab`: `Dialog` и `DialogPopup` из `components/ui/dialog.tsx` со своими классами на всё окно, как `form-sheet.tsx` собирает свой лист; картинка — тот же адрес `threadFileUrl`, что во вкладке. Открывают её «Увеличить» в ряду действий вкладки картинки и нажатие на картинку; закрытие возвращает фокус на открывший элемент.

### Runtime Flows

#### Flow 1: Метка ведёт к источнику

**Starts when:** сотрудник открывает беседу с ответом, в котором есть номера источников, for AC-04.1, AC-04.2, AC-04.3, AC-04.4

```mermaid
---
title: "Метка ведёт к источнику"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cewf1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cewf1 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cewf1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_cewf1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cewf1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cewf1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cewf1 9.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cewf1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_cewf1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    participant S as страница источника
    E->>W: открывает беседу
    W->>A: GET вида беседы
    A-->>W: записи tool_result с sources
    Note over W: settledFeed ставит источники частями за вызовами
    W-->>E: ответ с метками, плашки у вызовов
    E->>W: наводит на метку 2 или фокусирует её
    W-->>E: карточка с названием и адресом
    alt адрес http или https
        E->>S: нажатие открывает источник в новой вкладке
    else другая схема или номера нет в карте
        W-->>E: адрес текстом или номер текстом
    end
```

Источники живут только в частях сообщений ленты и строятся заново на каждом чтении, поэтому после перезагрузки метки ведут туда же (AC-01.6), если начало хода попало в загруженное окно (KD-1). Страница сабагента читает `GET /api/agents/:agentId/history` и строит свои сообщения хода теми же `settledFeed` и `liveTail`, поэтому метки его ответа ведут к источникам его хода (AC-04.4).

#### Flow 2: Поиск в беседе

**Starts when:** сотрудник открывает строку поиска и вводит текст, for AC-15.1, AC-15.2, AC-15.3, AC-15.4

```mermaid
---
title: "Поиск в открытой беседе"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cewf2{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cewf2 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cewf2 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_cewf2 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cewf2 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_cewf2 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cewf2 10.8s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_cewf2 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cewf2 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_cewf2 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: Ctrl/⌘+F и текст от двух знаков
    W->>A: GET /api/search с q и threadId
    A-->>W: совпадения от самого нового и nextCursor
    alt есть совпадения
        W-->>E: «1 из N», лента у самого нового, цель отмечена
        E->>W: ↑ у последнего загруженного
        W->>A: следующая страница с тем же threadId
        A-->>W: более ранние совпадения
        W-->>E: окно подгружено, лента у цели, номер растёт
    else совпадений нет
        W-->>E: «Нет совпадений», лента на месте
    end
```

Строка ничего не пишет на сервер. Если чтение страницы упало, счётчик показывает «Поиск не удался», а Enter повторяет поиск через существующий `retry` стора. Ответ с `threadId` содержит и совпадение в заголовке беседы (design-api.md, Contract Definitions), а поиск в беседе заголовок не ищет (UXRD, EL-10). Поэтому строка не считает совпадения, место которых — заголовок, и не переходит к ним: в ленте у них нет цели.

#### Flow 3: Принять выбранные части предложения

**Starts when:** сотрудник снял хотя бы одну отметку «Оставить» и нажал «Принять выбранное», for AC-21.2, AC-21.3, AC-21.4

```mermaid
---
title: "Принять выбранные части предложения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cewf3{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cewf3 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_cewf3 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cewf3 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cewf3 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_cewf3 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_cewf3 10.8s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_cewf3 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_cewf3 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_cewf3 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: «Принять выбранное: k из N»
    alt агент дополнил предложение после открытия
        W-->>E: выбор не применён, места заново, все оставлены
    else предложение то же
        W->>A: PUT документа, собранный текст и expectedVersion
        alt версия та же
            A-->>W: документ, новая версия от сотрудника
            W->>A: POST proposal/reject
            A-->>W: документ без предложения
            W-->>E: вкладка возвращается к документу
        else 409 DOCUMENT_VERSION_CONFLICT
            A-->>W: текст изменился под выбором
            W-->>E: выбор «Взять выбранное · Оставить текущее»
        end
    end
```

«Взять выбранное» повторяет правку тем же собранным текстом с номером текущей версии, затем отклоняет предложение; более новый сохранённый текст остаётся в версиях. «Оставить текущее» только отклоняет предложение. Собранный текст строится на тексте, который сотрудник открыл, а не на более новом (EL-16).

#### Flow 4: «Продолжить» после прерывания

**Starts when:** сотрудник нажимает «Продолжить» под строкой «Прервано вами» или «Остановлен вами», for AC-09.1, AC-09.2, AC-09.4

```mermaid
---
title: "«Продолжить» после прерывания"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_cewf4{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_cewf4 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_cewf4 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_cewf4 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_cewf4 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_cewf4 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_cewf4 7.2s linear 6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: «Продолжить»
    W->>A: POST сообщения с текстом MC-4
    alt сообщение принято
        A-->>W: messageId
        W-->>E: пузырь сотрудника, кнопки нет, агент работает
    else отказ или нет сети
        A-->>W: ошибка
        W-->>E: строка сбоя отправки, кнопка снова видна
    end
```

В беседе сообщение уходит маршрутом сообщения беседы, а на странице агента — `POST /api/agents/:agentId/messages`; оба уже зовёт `FeedStore.send`. Кнопка уходит, как только в ленте после строки события появилось сообщение: строка больше не последняя (AC-09.4).

#### Flow 5: Сведения беседы и квота после хода

**Starts when:** живой поток сообщает, что состояние беседы изменилось и ход кончился, for AC-06.2, AC-06.3, AC-07.2, AC-08.1, AC-08.2, AC-08.5

```mermaid
---
title: "Сведения беседы и квота после хода"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_cewf5{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_cewf5 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_cewf5 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_cewf5 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_cewf5 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_cewf5 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_cewf5 8.4s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_cewf5 8.4s linear 7.2s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box Overture OS
        participant W as web
        participant A as api
    end
    E->>W: смотрит открытую беседу
    W->>A: GET вида беседы
    A-->>W: chat с contextTokens, compactionThreshold, costUsd
    W->>A: GET /api/access/models
    A-->>W: строка модели поля
    alt остаток не больше 10% квоты или квота исчерпана
        W-->>E: кольцо, сумма и строка квоты
    else иначе
        W-->>E: кольцо и сумма, строки квоты нет
    end
```

Вид беседы перечитывает стор ленты, как сейчас; «мои модели» перечитывает строка квоты, когда она появилась, когда в поле сменилась модель и когда `chat.status` перестал быть `working` (KD-3). Во время хода числа остаются от последнего чтения (PRD, Assumptions and Risks).

### Contract Definitions

Часть потребляет маршруты и поля из [design-api.md](./design-api.md#contract-definitions) — `chat.contextTokens`, `chat.compactionThreshold`, `chat.costUsd`, `sources` и `file` записи `tool_result`, `firstTokenAt` записи `model_answer`, параметр `threadId` у `GET /api/search`, функцию `endsTurn` и список имён `TASK_LIST_TOOLS` из `@overture-os/contracts` — и не переопределяет их. Остаток квоты она читает из `GET /api/access/models` (enterprise-access FR-23). Здесь — что часть сама даёт другому коду.

- **`searchConversations`** — необязательный `threadId` рядом с `cursor` и `archived`; передаётся с каждой страницей. **`createSearchStore`** — в состоянии беседа поиска `threadId` (сначала `null`) и команда `scope(threadId | null)`, которая ставит беседу и стирает текст, совпадения и открытое совпадение; страницы запрашиваются с беседой поиска, когда она есть. **`ShellServices.conversationFind`** — экземпляр для строки поиска в беседе; совпадения в заголовке беседы строка не считает и не открывает (Flow 2).
- **`FeedTargetOpener`** — новый вид `find` с номером совпадения: всё как у `search`, кроме фокуса, который остаётся на месте.
- **Контекст `ChatTasks`** (`lib/shell`) — значение `ChatTasks` беседы, чью ленту он окружает; заполняют `ChatShell` для центральной беседы и вкладка беседы рядом для своей. Значение обязательно: чтение без хозяина — ошибка программы, а не состояние экрана.
- **`PanelTab`** — новый вид беседы `memory` без параметров; сохранённая раскладка панели принимает его.
- **`line-diff.ts`** — у каждой изменённой строки номер её места; сборка текста по строкам сравнения и набору оставленных мест. Оставлены все — результат равен второму тексту, ни одного — первому.
- **`TextDiff`** — в варианте «Предложение» ещё места, оставленные места и смена отметки; вариант «Версия» без заголовка, возврата и ряда решения.

**Error handling**

- Сбой `GET /api/search` в строке поиска — счётчик «Поиск не удался» (MC-7); Enter и правка текста повторяют поиск.
- Сбой чтения версий N или N−1 — существующее состояние ошибки вида версии с «Повторить».
- `DOCUMENT_VERSION_CONFLICT` (409) у правки собранным текстом — выбор DE-06 с «Взять выбранное» (KD-6). `PROPOSAL_NOT_FOUND` (404) у отклонения — «Этого предложения больше нет», как у целого решения; любой другой сбой правки или отклонения — ошибка решения MC-6 document-coediting, выбор сотрудника на экране остаётся.
- Сбой `GET /api/access/models` — строки квоты нет до следующего чтения; сбой чтения вида беседы — кнопка сведений показывает числа последнего чтения.
- Сбой чтения списка задач — карточка плана в состоянии «План не загрузился», «Открыть» работает (compact-card.md).
- Сбой `GET /api/memory` — состояние ошибки таблицы «Моей памяти» с «Повторить».

### State Transitions and Invariants

Выбор частей предложения проходит такие состояния:

```mermaid
---
title: "Выбор частей предложения"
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
    state "Выбор мест" as choosing
    state "Сохранение" as saving
    state "Выбор текста" as conflict
    state "Документ" as done
    [*] --> choosing : открыто, все оставлены
    choosing --> choosing : агент дополнил, все снова оставлены
    choosing --> saving : «Принять выбранное»
    saving --> done : правка и отклонение прошли
    saving --> conflict : 409 версии
    conflict --> saving : «Взять выбранное»
    conflict --> done : «Оставить текущее»
    saving --> choosing : сбой, выбор на месте
```

**Invariants**

1. Метка ведёт только к источнику того же сообщения хода, в котором стоит текст с меткой; номер без такого источника остаётся текстом.
2. Список задач беседы читается одним `useAgentTasks` на беседу, сколько бы карточек плана ни стояло в её ленте.
3. Собранный текст при всех оставленных местах равен предложению, при всех отброшенных — тексту, от которого сотрудник открыл предложение.
4. Ни один код веба не зовёт `INTERNAL` библиотеки чата.
5. Длительность рассуждения на экране есть только у рассуждений, которые стор ленты видел живыми.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет; поиск в беседе, вид беседы, «мои модели», память и версии читаются прежними маршрутами под входом сотрудника.
- **Input Validation**: название и адрес источника пришли от MCP-сервера и рисуются текстом, без разбора как HTML и Markdown. Ссылкой с `target="_blank"` и `rel="noopener noreferrer"` источник становится, только если адрес разбирается как URL со схемой `http:` или `https:` (NFR-01). Картинка показывается адресом файла беседы, как во вкладке файла (NFR-02).
- **Sensitive Data Handling**: лог веба не пишет текст поиска, адреса и названия источников; запись о переходе к цели ленты несёт открывающий и номер совпадения, как у поиска по всем беседам.

## Risks and Mitigation

- **Модель ставит номер не к тому утверждению или не ставит его** — средняя вероятность для моделей класса Haiku. Экран это не проверяет; карточка показывает название и адрес до перехода (UXRD, KD-1).
- **Ход начался раньше загруженного окна** — бывает в ходе длиннее 100 записей и после перехода к найденному месту. Пока окно не дошло до начала хода, часть меток остаётся текстом, у хода нет времени, а карточка плана стоит у первого вызова списка задач в окне (KD-1). Когда сотрудник листает вверх и окно доходит до начала хода, лента пересчитывается и всё становится на место.
- **Агент дополнил предложение между последним чтением и отправкой** — низкая вероятность: окно — задержка живого чтения и запроса. Тогда отклонение снимет и дополнение; правка сотрудника при этом сохранена, а дополнение агента видно в его ответе в ленте.
- **Отклонение после правки упало** — новая версия уже есть, а предложение висит. Вид показывает ошибку решения, а сотрудник отклоняет предложение ещё раз.
- **Ctrl/⌘+F отбирает у сотрудника браузерный поиск** — только на экране беседы, по UXRD (Accessibility); на остальных экранах сочетание браузерное.
- **Тикающая строка рассуждения перерисовывает ленту** — хук тикает в компоненте одной строки рассуждений черновика, а не в сообщении или сторе ленты.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-12 | Первая версия |
| 1.1 | 2026-12-12 | Правило конца хода — функция `endsTurn` части `api`, которую зовут и сервер, и `toFeed`; имена инструментов списка задач — из контракта части `api` |
| 1.2 | 2026-12-12 | KD-3, FR-06: состояние «История сжата» у сведений беседы по UXRD MC-2; строка квоты перечитывает «мои модели» при появлении, смене модели и конце хода |
| 1.3 | 2026-12-12 | По chat-aui-model design-timeline: источники — части `source` сообщения хода за вызовом, время хода — `metadata.timing`, шапка параллельного запуска — группа строк запуска, картинка — часть `file` за любым вызовом (KD-1, KD-4, FR-05, C3, Flow 1, Risks) |
| 1.4 | 2026-12-13 | По chat-aui-model 1.2 и PRD 1.5: параллельные сабагенты — блок сабагентов с доступным именем MC-10, работа сабагента — на его странице (Snapshot, KD-2, Building-block Inventory, FR-18, C3, Flow 1) |
| 1.5 | 2026-12-23 | По коду: сборка ленты — `settledFeed` и `liveTail`; часть `file` за вызовом только у `save_file` (KD-1, KD-2, KD-4, Terms, Building-block Inventory, C3, Flow 1) |
