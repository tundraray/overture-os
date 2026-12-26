# Документ вместе с агентом — дизайн части `web`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions)

## Snapshot

**Overview.** Вкладка документа в правой панели — рабочее место: ряд действий «Править · Версии · Копировать», правку исходного Markdown с просмотром, блок ждущего предложения агента, сравнение строк «+» и «−» с «Принять» и «Отклонить», список версий с возвратом. Несохранённая правка живёт в сторе оболочки, а не в компоненте вкладки, поэтому переживает переключение вкладок, скрытие панели и смену ширины окна; закрытие вкладки и уход из беседы с изменённой правкой спрашивают. Вкладка и карточка в ленте перечитывают документ на каждое изменение беседы, так что запись агента, предложение и сохранение в другой вкладке браузера видны сразу. Сравнение строк веб строит сам из двух текстов, которые отдаёт сервер.

- **Не меняется**: контракт части `server`; карточка документа остаётся двумя строками с одной кнопкой «Открыть»; лента сабагентов и глубоких агентов показывает вызовы `notepad_create` строками.
- **Главный риск**: сотрудник правит отчёт, который глубокий агент ещё пишет, и при сохранении выбирает, какой текст оставить ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Правка — черновик в сторе оболочки по ключу вкладки, только в памяти вкладки браузера; остальные виды — состояние компонента вкладки

Сотрудник должен вернуться на вкладку и увидеть свою правку на месте после переключения вкладок панели, скрытия панели и смены ширины окна (`uxrd.md` DE-03). Все три случая размонтируют тело вкладки: панель рисует только выбранную вкладку, а широкий экран и узкий держат каждый свой экземпляр панели. Поэтому текст правки лежит в новом сторе оболочки — сторе черновиков правки ([shell-store.md](../../code-system/patterns/shell-store.md)) — под ключом вкладки панели `document:{threadId}:{documentId}`. Черновик хранит текст, позицию курсора, режим «Правка» или «Просмотр», а также текст и номер версии, с которых правка началась. Вкладка открывается в виде «Правка», пока у неё есть черновик; виды «Предложение», «Версии» и «Версия» — состояние компонента, и после возврата на вкладку она показывает «Документ».

Черновик без изменений уходит из стора при размонтировании вкладки: правки, которую надо сохранить, нет. `localStorage` отвергнут: перезагрузку страницы с изменённой правкой браузер и так останавливает вопросом (DE-03), а переживать перезагрузку UXRD не просит. Стор панели отвергнут: он пишет параметры вкладок в `localStorage`, а содержимое предметов не держит ([feed-widgets/design-web.md](../feed-widgets/design-web.md), KD-4). `composerSeed` держит то, что несёт поле сообщения до отправки, и черновик документа — другое понятие.

#### KD-2: `leaveGuard` держит правки по ключу; закрытие вкладки спрашивает его по ключу вкладки

Правка документа живёт дольше своего компонента, а вкладок документов с правкой бывает несколько. Поэтому `leaveGuard` держит правки по ключу: стор черновиков держит правку под ключом её вкладки, пока текст отличается от исходного, с предметом вида `document` и заголовком документа (MC-3). Остальные экраны — редактор записи, страница плагина, уровни доступа, инструкция организации — держат свою правку под одним общим ключом экрана.

Вопрос без ключа — переход по ссылке, «Новый чат», «Назад», перезагрузка — задаётся, когда держится хоть что-то, и называет первую держащуюся правку; ответ «Выйти без сохранения» отпускает все. Вопрос с ключом задаёт только закрытие вкладки панели: все три пути закрытия — «×» таблетки, Delete и «Закрыть вкладку» у пропавшего документа — идут через одну функцию закрытия ряда, которая сначала спрашивает `leaveGuard` по ключу вкладки. Для вкладки без держащейся правки ответ приходит сразу. Стор черновиков слушает `leaveGuard` и убирает изменённый черновик, чей ключ отпущен ответом «выйти». Второй стор вопросов отвергнут: два диалога и два обработчика `beforeunload` спорили бы, кто спрашивает.

#### KD-3: Вкладка и карточка перечитывают документ на каждое изменение беседы, и `useReloadOnChange` слушает ещё вид `documents`; карточка читает список сводок

Законченный документ тоже меняется: предложение агента приходит событием `entries` писавшего агента, а сохранение, решение и возврат сотрудника — событием `documents` ([design-server.md](./design-server.md#contract-definitions), «Живое событие `documents`»). Поэтому документ перечитывается и после `writing: false`; после сбоя последнего чтения вкладка ждёт «Повторить». `useReloadOnChange` слушает `entries`, `state` и `documents` для всех своих потребителей. Свой список видов для хуков документов отвергнут: остальные потребители — вид «Файлы», ход прогона, список задач — получат лишнее перечитывание только при операции сотрудника над документом, а параметр с одним отличающимся вызывающим — лишняя развилка.

Карточка в ленте перечитывается и после конца прогона, поэтому полного документа с текстом до `DOCUMENT_MAX_CHARS` знаков на каждую карточку она не читает. Карточка берёт список сводок беседы `GET /api/threads/:threadId/documents` хуком `useThreadDocuments` и находит в нём свой документ; документа нет в прочитанном списке — карточка «Больше нет». Общий стор сводок на беседу отвергнут: карточек документов в беседе единицы, а стор — новая сущность ради экономии нескольких маленьких запросов.

#### KD-4: Номер ожидаемой версии — та версия, от которой сотрудник действует; ответ операции показывается до следующего чтения

Сервер проводит сохранение, возврат и принятие, только если текущая версия равна `expectedVersion` (design-server.md, KD-4). Сохранение отправляет номер версии, с которой началась правка, и тогда изменение под правкой ловится ответом 409 `DOCUMENT_VERSION_CONFLICT`. Если вкладка уже знает о новой версии из живого чтения, «Сохранить» открывает выбор, не отправляя запроса, а «Оставить моё» отправляет номер текущей версии. Возврат и принятие отправляют номер версии документа на экране. На 409 принятия вкладка перечитывает документ и показывает выбор «Взять предложение · Оставить текущее», потому что документ сохраняли после предложения. На 409 возврата вкладка показывает ошибку возврата (MC-7): у варианта «Документ» истории записи нет состояния «Конфликт» ([version-history.md](../../design-system/components/version-history.md)), а документ к этому моменту уже перечитан.

Каждая операция отвечает документом целиком. Вкладка показывает этот ответ, пока следующее чтение документа его не заменит, и сразу запускает это чтение, как диалог истории памяти держит свой ответ возврата. Иначе вид «Документ» после «Сохранить» мелькнул бы прежним текстом до конца чтения. Ожидание чтения с индикатором на «Сохранить» отвергнуто: `useResource` не сообщает, когда чтение закончилось, и пришлось бы менять общий хук.

#### KD-5: Сравнение строк — зависимость `diff` 9.0.0 и чистая функция веба; компонент сравнения текста — общий компонент `components`

Сравнение показывает строки исходного текста, которые появятся и уйдут ([text-diff.md](../../design-system/components/text-diff.md)), и одна и та же функция считает итог «+{n} −{m}» блока предложения и строки сравнения. Строки сравнивает `diffLines` пакета `diff` (jsdiff, BSD-3-Clause, объявленная зависимость `apps/web`; 8.0.4 уже стоит в дереве зависимостей транзитивно). Своя чистая функция веба превращает его результат в строки со знаком, сворачивает участки без изменений длиннее 7 строк с 3 строками у каждого изменения и считает итог. Функция зовёт `diffLines` с пределами `maxEditLength` 5000 и `timeout` 500 мс, чтобы сравнение большого, сильно переписанного документа не держало главный поток. Когда сравнение упёрлось в предел, функция не возвращает ничего: компонент сравнения показывает на месте строк «Тексты слишком большие для сравнения» без итога «+n −m», а ряд «Принять · Отклонить» остаётся; блок предложения тоже идёт без итога и с «Посмотреть изменения». Своё сравнение по наибольшей общей подпоследовательности отвергнуто: для документа на тысячи строк таблица занимает сотни мегабайт, а свой алгоритм Майерса — код, который пришлось бы держать и проверять самим.

Компонент сравнения текста лежит в `components`, рядом с полем инструкции: его рисуют и вид «Предложение» вкладки, и вариант «Документ» поля инструкции («Показать разницу»), а `components` не импортирует `features`. Источники: [jsdiff README, `diffLines` и объекты изменений](https://github.com/kpdecker/jsdiff/blob/v9.0.0/README.md); [release notes 9.0.0](https://github.com/kpdecker/jsdiff/blob/v9.0.0/release-notes.md) — единственное отличие от 8 — отказ от ES5.

#### KD-6: Поле инструкции получает предел свойством и вариант «Документ»; переключатель «Правка · Просмотр» — `RadioGroup` Base UI в виде сегментов, просмотр рисует вкладка

Предел знаков — свойство всех вариантов `InstructionField`: вызывающие инструкции передают `INSTRUCTIONS_MAX_LENGTH`, вкладка документа — `DOCUMENT_MAX_CHARS`, обе константы из `@overture-os/contracts`. Вариант «Документ» — управляемое поле без своего чтения: текст, курсор и режим лежат в черновике (KD-1), а поле сообщает о каждом изменении. Ряд сохранения, «Сохранено», Ctrl+S и счётчик — те же части, что у варианта «Организация». Вариант «Документ» рисует свой компонент `DocumentField` в отдельном файле `components`; `InstructionField` выбирает вариант и отдаёт ему общие счётчик и ошибку превышения предела.

Переключатель «Правка · Просмотр» по спецификации — `radiogroup` с именем «Режим правки» и стрелками ←/→. `ToggleGroup` Base UI отвергнут: он даёт группу кнопок с `aria-pressed`, а не `radiogroup`. Поэтому переключатель — `RadioGroup` Base UI, чьи пункты нарисованы сегментами, как `toggle-group` набора компонентов; он собран на месте в варианте «Документ», потому что второго использования нет. Просмотр приходит в поле свойством от вкладки документа: Markdown рисует `MarkdownText` из `features/chat`, а `components` его не импортирует.

#### KD-7: Карточка документа агента чата — запись реестра `notepad_create` по первой строке ответа, как карточка расписания; предложение — строка карточки артефакта

Документ, который создал агент чата, должен встать в ленте той же карточкой артефакта, что документ глубокого агента (AC-06.1). Ответ записи блокнота начинается строкой `Document <id>: <title>`, и её формат с разбором объявлен в `packages/contracts` (design-server.md, KD-7). Вид вызову даёт запись реестра видов `FEED_WIDGETS` с ключом `notepad_create` и классом `card`, как запись `manage_schedule` ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-1): для успешного вызова агента чата она рисует [карточку артефакта](../../design-system/components/artifact-card.md) с номером и заголовком из этой строки на месте вызова, и строки вызова нет. Во вкладке сабагента и глубокого агента запись отдаёт вызов общей строке вызова, и рабочие заметки остаются строками вызовов. Документ, который назвал отчёт сабагента или глубокого агента, стоит карточкой артефакта в блоке сабагентов беседы, откуда агента запустили, а под передачей отчёта — только пока шаг запуска не загружен в окно ленты ([chat-aui-model design-timeline.md](../chat-aui-model/design-timeline.md), KD-5; chat-aui-model AC-04.7). Заголовок для строки вызова в `tool-fallback.aui.tsx` берётся тем же разбором из contracts (`parseDocumentLine`).

Отметка предложения — строка карточки артефакта `DocumentCompact`: она начинается иконкой `Hand` цветом `--approval` и называет предложение текстом MC-8 (`uxrd.md` DE-08; design-timeline KD-8). Новой части ленты и новой карточки ожидания нет: предложение не встаёт над полем сообщения (`uxrd.md` KD-3).

## Terms

- **Вид вкладки** — что показывает тело вкладки документа: «Документ», «Правка», «Предложение», «Версии» или «Версия» (`uxrd.md`, Terms).
- **Черновик правки** — несохранённый текст документа с позицией курсора, режимом, исходным текстом и номером версии, с которых правка началась; лежит в сторе черновиков под ключом вкладки (KD-1).
- **Ключ вкладки** — `document:{threadId}:{documentId}`: тот же ключ, которым стор панели отличает вкладки, и ключ, под которым `leaveGuard` держит правку (KD-2).
- **Ожидаемая версия** — номер версии, который веб отправляет в `expectedVersion` (KD-4).
- **Сводка документа** — `DocumentSummary` части `server`: документ без текстов, с версией, писателем и предложением.
- **Изменился под правкой** — текущая версия документа уже не та, с которой началась правка.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) — тексты интерфейса через каталоги.

**Out of scope**

- Сервер и контракты: часть только читает и зовёт то, что определено в [design-server.md](./design-server.md#contract-definitions).
- Строки вызовов `notepad_*` во вкладках сабагентов и глубоких агентов не меняются (KD-7).
- Перечитывание вида беседы `FeedStore`: оно и так идёт по `entries`, а событие `documents` записей истории не меняет.
- Состояния «Не удалось загрузить изменения» (MC-6) у вида «Предложение» нет: вид не читает сам. Сбой перечитывания документа показывает ошибку всей вкладки с «Повторить» (`TabState`); черновик остаётся в сторе, вид вкладки — в состоянии `DocumentTab` над `TabState`, и после удачного «Повторить» вкладка возвращается к тому же виду.
- Черновик правки не переживает перезагрузку страницы: её останавливает вопрос браузера (DE-03).

**Constraints**

- Предел длины — `DOCUMENT_MAX_CHARS` из contracts; ни веб, ни поле его не повторяют числом.
- Тексты MC-1…MC-10 лежат в каталогах `en` и `ru` с одинаковыми ключами; код вне React, в том числе стор черновиков, отдаёт ключ со значениями ([interface-text.md](../../code-system/patterns/interface-text.md)). Заголовок документа и имена агентов не переводятся.
- Вид, состояния, фокус и доступность вкладки, поля, сравнения, истории, карточки и таблетки — по спецификациям дизайн-системы, которые цитирует UXRD; дизайн их не повторяет. WCAG 2.1 AA и ширина от 360 px (NFR-02) выполняются этими спецификациями.
- Тексты документа, черновика, предложения и версий не попадают в лог веба: сбой запроса пишется через `describeApiError` с кодом и причиной ответа (NFR-01).

## Building-block Inventory

Follows the [code system](../../code-system/README.md) и [web.md](../../code-system/packages/web.md). Искали в `components`, `components/ui`, `features/chat`, `features/shell`, `features/library`, `package.json` веба: правки документа, сравнения строк, переключателя режима и стора черновиков в вебе нет; история версий есть только внутри диалога истории памяти.

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `threadsApiClient` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | Сохранение, версии, версия, возврат, принятие, отклонение; схемы тел и ответов из contracts |
| `DocumentTab` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | Ряд действий, блок предложения, пять видов, только чтение, ответ операции до следующего чтения (KD-1, KD-4) |
| `useThreadDocument`, `useReloadOnChange` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | Без условия `writing`; вид `documents` в фильтре (KD-3) |
| стор черновиков правки | [shell-store.md](../../code-system/patterns/shell-store.md) | new | Пробовали стор панели и `composerSeed`: первый пишет только параметры вкладок в `localStorage`, второй держит содержимое поля сообщения по цели (KD-1) |
| `leaveGuard`, `LeaveGuardDialog` | [shell-store.md](../../code-system/patterns/shell-store.md) | extended | Правки по ключу, вопрос по ключу, предмет `document` с текстом MC-3 (KD-2) |
| `PanelTabs` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Три пути закрытия через одну функцию, которая сначала спрашивает `leaveGuard` (KD-2) |
| `InstructionField`, `DocumentField` | — | extended | Предел свойством, вариант «Документ» с переключателем, подсказкой, строкой изменившегося текста и выбором; вариант — `DocumentField` в своём файле, выбор варианта и счётчик остаются в `InstructionField` (KD-6) |
| `FormChoice` | — | extended | Блок вопроса с ответами — общий компонент `FormChoice` в `admin-form.tsx`; его рисуют выбор при изменившемся тексте и выбор «Взять предложение · Оставить текущее» |
| компонент сравнения текста и функция сравнения строк | — | new | Пробовали блоки «Было» и «Стало» скрипта агента и метки определения записи (text-diff.md, Purpose); строки сравнивает `diff` (KD-5) |
| строка версии, метка «Текущая», скелетон и рамка списка истории | — | extended | Общий модуль `components/version-history.tsx`; диалог памяти и вид «Версии» рисуют их одинаково, свои строки и возврат у каждого |
| виды «Версии» и «Версия» | [read-on-open.md](../../code-system/patterns/read-on-open.md) | new | Пробовали `HistoryBody` диалога памяти: в его строках текст и свой возврат с конфликтом, а вариант «Документ» — строки-кнопки и отдельный вид версии |
| `DocumentCompact` на карточке артефакта | [feed-widget.md](../../code-system/patterns/feed-widget.md), [chat-element.md](../../code-system/patterns/chat-element.md) | extended | Строка предложения; карточка читает список сводок (KD-3, KD-7) |
| Запись `notepad_create` в `FEED_WIDGETS`, `tool-fallback.aui.tsx` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | Карточка документа на месте вызова `notepad_create` в ленте беседы, разбор первой строки из contracts (KD-7) |
| `DocumentList` | — | extended | `writer: null` подписан «вы» (MC-7) |

## Acceptance Criteria

### FR-01: Правка документа во вкладке

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6
- Когда сотрудник переключился на другую вкладку панели, скрыл панель или сузил окно через границу панели и вернулся, вкладка показывает «Правку» с тем же несохранённым текстом и курсором (DC-1).
- Когда сотрудник закрывает вкладку документа с изменённой правкой любым из трёх путей, открывается вопрос MC-3 с заголовком этого документа; «Остаться» оставляет вкладку и правку, «Выйти без сохранения» закрывает вкладку и убирает правку (DC-2).
- Когда изменённые правки есть в двух вкладках документов, закрытие одной спрашивает только о её документе, а правка второй держит вопрос при уходе из беседы (DC-3).
- Когда текст длиннее `DOCUMENT_MAX_CHARS`, «Сохранить» ставит ошибку поля MC-2 с пределом и фокус в поле, а запрос не уходит (DC-4).
- Когда документ изменился под правкой — записью агента напрямую или сохранением в другой вкладке браузера, — над переключателем встаёт строка MC-4, поле не меняется, а «Сохранить» открывает выбор (DC-5).
- У документа с `readOnly: true` в ряду действий нет «Править», под рядом — строка MC-9, а у вида «Версия» нет «Вернуть эту версию» (DC-6).

### FR-03: Принять или отклонить предложение

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4
- Отметка MC-8 появляется на каждой карточке документа в ленте и уходит после принятия или отклонения без перезагрузки страницы (DC-7).
- Итог «+{n} −{m}» блока предложения совпадает с итогом в заголовке сравнения (DC-8).
- Когда документ сохраняли после предложения, «Принять» сначала открывает выбор «Взять предложение · Оставить текущее», и запрос принятия уходит только после «Взять предложение» (DC-9).
- Когда предложение решили в другой вкладке браузера или сервер ответил 404 `PROPOSAL_NOT_FOUND`, вид «Предложение» показывает сообщение MC-6 вместо строк, а «К документу» возвращает к чтению (DC-10).

### FR-04: Версии и возврат (интерфейс)

- From the PRD: AC-04.1, AC-04.2, AC-04.3
- Строка версии называет вид изменения, «вы» для `writer: null` или имя агента и время; нажатие открывает вид «Версия» с текстом, отрисованным как во вкладке (DC-11).
- После возврата вкладка показывает «Документ» с текстом возвращённой версии, а фокус стоит на «Править» (DC-12).

### FR-05: Выбор, когда текст изменился под правкой (интерфейс)

- From the PRD: AC-05.1, AC-05.2
- «Взять текущее» ставит в поле текущий сохранённый текст, и «Сохранить» снова недоступна; «Показать разницу» ставит на место поля сравнение «Ваша правка» (DC-13).
- Когда текст изменился ещё раз, пока открыт выбор, «Оставить моё» сохраняет правку поверх самой новой версии (DC-14).

### FR-06: Блокнот у агента чата (интерфейс)

- From the PRD: AC-06.1
- Успешный вызов `notepad_create` агента чата стоит в ленте беседы карточкой документа вместо строки вызова, а «Открыть» открывает его вкладку (DC-15).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web правит документ и получает изменения"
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
    @keyframes lit_dcwc2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_dcwc2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник правит документ"])
    llm(["провайдер модели"])
    subgraph os["Overture OS"]
        web["web<br/>вкладка, лента, панель"]
        api["api<br/>часть server"]
        db[("Postgres<br/>документы и версии")]
    end
    entry --> web
    web e1@-->|"правка, решение, возврат"| api
    api e2@-->|"версия и сигнал"| db
    api e3@-->|"живое событие"| web
    web e4@-->|"перечитать документ"| api
    llm -->|"вызов блокнота"| api
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc2 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc2 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc2 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc2 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class web changed
    class api,db,llm unchanged
    style os fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Новых контейнеров и хранилищ нет; черновик правки живёт в памяти вкладки браузера. Веб пишет сохранение, возврат, принятие и отклонение, читает документ, список сводок, версии и одну версию. О записи агента веб узнаёт событием `entries`, о своей же операции из другой вкладки браузера — событием `documents`, и в обоих случаях перечитывает документ.

#### C3 · Components: web

**web — правка и сохранение**

```mermaid
---
title: "C3 · Components — web, правка и сохранение"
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
    @keyframes lit_dcwc3a{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_dcwc3a{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Править» во вкладке документа"])
    subgraph web["web"]
        tab["1 · DocumentTab<br/>виды вкладки"]
        drafts["2 · стор черновиков<br/>правка по ключу вкладки"]
        field["3 · InstructionField<br/>вариант «Документ»"]
        client["4 · threadsApiClient<br/>PUT документа"]
        guard["leaveGuard<br/>правки по ключу"]
    end
    api["api"]
    entry --> tab
    tab e1@-->|"начать правку"| drafts
    drafts e2@-->|"текст, курсор, режим"| field
    field e3@-->|"сохранить"| client
    client e4@-->|"текст, expectedVersion"| api
    api e5@-->|"документ или 409"| client
    client e6@-->|"ответ"| tab
    drafts -->|"держит, пока изменено"| guard
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3a 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3a 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3a 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3a 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3a 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3a 7.2s linear 6s infinite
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
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class tab,field,client,guard changed
    class drafts new
    class api unchanged
    class web boundary
```

- `DocumentTab` рисует вид «Документ» по [отчёту агента](../../design-system/components/agent-report.md), «Вкладка документа»: заголовок, «Пишется», описание, ряд действий, блок предложения, текст и строку только чтения. «Пишется» видно, пока `writing` и нет ни предложения, ни версии сотрудника сверху (`proposal` пуст и `writer` не `null`; см. [Risks and Mitigation](#risks-and-mitigation)). «Копировать» копирует сохранённый текст, как нынешняя кнопка копирования вкладки.
- «Править» кладёт в стор черновиков сохранённый текст, номер версии и курсор в начале; вкладка с черновиком рисует «Правку». Поле сообщает о каждом изменении текста, курсора и режима в черновик. Стор держит `leaveGuard` под ключом вкладки, пока текст черновика отличается от исходного, и отпускает, когда снова совпадает.
- Вкладка сравнивает версию черновика с версией документа из живого чтения. Разные версии — строка MC-4 над переключателем с писателем и временем текущей версии: «вы» при `writer: null`. Поле при этом не меняется: живое чтение текст черновика не трогает.
- «Сохранить» с текстом длиннее предела ставит ошибку поля и не зовёт сервер. Иначе, если документ изменился под правкой, «Сохранить» открывает выбор (Flow 1); если нет — уходит `PUT` с версией черновика. Успех убирает черновик, вкладка показывает ответ (KD-4), объявляет «Сохранено» и ставит фокус на «Править». 409 открывает выбор и перечитывает документ; любой другой сбой ставит ошибку MC-2 над рядом сохранения, текст остаётся в правке.
- «Взять текущее» кладёт в черновик текущий текст и версию, и ряд переходит в «без изменений». «Показать разницу» ставит на место поля сравнение «Ваша правка»: «−» — строки текущего текста, которых нет в правке, «+» — строки правки, которых нет в тексте. «Отмена» без изменений убирает черновик и возвращает к чтению; с изменениями спрашивает `leaveGuard` по ключу вкладки.

**web — изменение приходит живым событием**

```mermaid
---
title: "C3 · Components — web, изменение приходит живым событием"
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
    @keyframes litr_dcwc3b{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ агент пишет или сотрудник сохраняет в другой вкладке"])
    subgraph web["web"]
        live["1 · live<br/>entries, state, documents"]
        reload["2 · useReloadOnChange<br/>раз в секунду"]
        tab["3 · DocumentTab<br/>документ целиком"]
        card["DocumentCompact<br/>свой документ в списке"]
        client["4 · threadsApiClient<br/>GET документа"]
    end
    api["api"]
    entry --> live
    live e1@-->|"изменение беседы"| reload
    reload e2@-->|"перечитать"| tab
    tab e3@-->|"документ"| client
    client e4@-->|"GET"| api
    api e5@-->|"Document"| client
    client e6@-->|"текст и предложение"| tab
    reload -->|"перечитать"| card
    card -->|"список сводок"| client
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3b 7.2s linear 6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class reload,tab,card,client changed
    class live,api unchanged
    class web boundary
```

- `live` пропускает вид `documents`, как только contracts знают его; подписчик, который этого вида не перечислил, его не получает. Изменение не говорит, чей это документ, поэтому каждая вкладка и карточка беседы перечитывает свой, не чаще раза в секунду.
- Вкладка в виде «Документ» заменяет текст и блок предложения на месте, без сдвига прокрутки и без движения фокуса. Предложение, которое появилось, пока вкладка выбрана, объявляется MC-10. В «Правке» меняется только строка MC-4; в «Предложении» строки и итог обновляются на месте, а новое время предложения ставит строку «дополнил» MC-6; в «Версиях» список перечитывается, и новая версия встаёт сверху. Если перечитывание упало, тело вкладки — ошибка с «Повторить» общего `TabState`, а черновик и вид остаются до удачного чтения.
- `DocumentCompact` находит свой документ в списке сводок: `proposal` не пуст — строка предложения (KD-7), документ пишется напрямую — «Пишет…» со счётом знаков, иначе вид, версия и время. Унаследованная карточка ветки ничего не читает. Карточка в блоке сабагентов и под передачей отчёта читает список той беседы, чья это лента (`feedThreadIdOf`), поэтому отметка стоит на всех карточках документа (DE-08).

**web — предложение и решение**

```mermaid
---
title: "C3 · Components — web, предложение и решение"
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
    @keyframes lit_dcwc3c{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_dcwc3c{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Посмотреть изменения»"])
    subgraph web["web"]
        tab["1 · DocumentTab<br/>вид «Предложение»"]
        diff["2 · сравнение текста<br/>строки и ряд решения"]
        lines["сравнение строк<br/>diff, свёртка, итог"]
        client["3 · threadsApiClient<br/>accept или reject"]
    end
    api["api"]
    entry --> tab
    tab e1@-->|"текст и предложение"| diff
    diff e2@-->|"принять"| client
    client e3@-->|"expectedVersion"| api
    api e4@-->|"Document, 404 или 409"| client
    client e5@-->|"ответ"| tab
    diff -->|"два текста"| lines
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3c 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3c 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3c 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3c 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_dcwc3c 6s linear 4.8s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class tab,client changed
    class diff,lines new
    class api unchanged
    class web boundary
```

- Блок предложения в виде «Документ» и вид «Предложение» берут оба текста — `text` и `proposalText` — из одного прочитанного документа, поэтому вид своего чтения не делает. Функция сравнения строк считает строки и итог один раз на пару текстов; блок показывает итог, вид — строки.
- «Принять» при `proposal.afterSave` сначала открывает выбор над рядом решения; «Оставить текущее» отправляет отклонение. «Отклонить» уходит без подтверждения. Успех любого решения возвращает вкладку к «Документу» с ответом (KD-4), объявляет «Изменения приняты» или «Изменения отклонены» (MC-10) и ставит фокус на «Править».
- Предложение, которое исчезло из перечитанного документа, пока вид открыт, и ответ 404 `PROPOSAL_NOT_FOUND` дают одно состояние: сообщение MC-6 вместо строк. Ошибка решения ставит текст MC-6 над рядом, предложение и отметка остаются.

**web — версии и возврат**

Вид «Версии» читает `GET …/versions` хуком `useResource` и перечитывается по живым изменениям беседы тем же `useReloadOnChange`. Строки рисуют общие части истории записи — строку версии «вид · кто · время», метку «Текущая», скелетон и рамку списка, — которые выходят из диалога истории памяти; строка документа — кнопка «Открыть версию от {дата и время}». Вид «Версия» читает `GET …/versions/:version` своим `useResource` и рисует текст тем же Markdown, что и вид «Документ». «Вернуть эту версию» есть у любой версии, кроме текущей и кроме документа с `readOnly: true`; успех возвращает вкладку к «Документу» с ответом и объявляет «Версия от {время} возвращена» (Flow 4).

**web — закрытие вкладки с правкой**

```mermaid
---
title: "C3 · Components — web, закрытие вкладки с правкой"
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
    @keyframes lit_dcwc3d{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «×», Delete или «Закрыть вкладку»"])
    subgraph web["web"]
        tabs["1 · PanelTabs<br/>закрыть вкладку"]
        guard["2 · leaveGuard<br/>вопрос по ключу"]
        dialog["3 · LeaveGuardDialog<br/>MC-3"]
        drafts["4 · стор черновиков<br/>убрать черновик"]
        panel["5 · стор панели<br/>вкладка уходит"]
    end
    entry --> tabs
    tabs e1@-->|"ключ вкладки"| guard
    guard e2@-->|"вопрос"| dialog
    dialog e3@-->|"выйти"| guard
    guard e4@-->|"ключ отпущен"| drafts
    tabs e5@-->|"закрыть"| panel
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3d 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3d 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3d 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3d 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_dcwc3d 6s linear 4.8s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class tabs,guard,dialog changed
    class drafts new
    class panel unchanged
    class web boundary
```

- Функция закрытия ряда ждёт ответа `leaveGuard` по ключу вкладки и только потом закрывает вкладку и ставит фокус на таблетку, которая стала выбранной. Без держащейся правки ответ приходит сразу, и вкладка закрывается без вопроса.
- «Остаться» оставляет вкладку, правку и её удержание. «Выйти без сохранения» отпускает ключ, стор черновиков убирает черновик, вкладка закрывается.
- Уход из беседы идёт нынешними путями `leaveThenGo`, `ShellLink`, «Назад» и `beforeunload`: они спрашивают, когда держится хоть одна правка, и после «выйти» стор черновиков убирает все изменённые черновики.

**web — карточка документа агента чата.** Запись `notepad_create` реестра `FEED_WIDGETS` проверяет вызов агента чата в ленте беседы: успешный результат, первая строка которого разбирается функцией из contracts, даёт карточку документа с номером и заголовком на месте вызова, а «Открыть» открывает вкладку `document` из `PANEL_TABS`. Вызов, который не удался, запись отдаёт общей строке вызова с ошибкой.

### Runtime Flows

#### Flow 1: Сохранение, когда документ изменился под правкой

**Starts when:** сотрудник нажимает «Сохранить», а живое чтение уже принесло версию новее версии черновика, for AC-01.6, AC-05.1

```mermaid
---
title: "Flow 1 · Сохранение, когда документ изменился под правкой"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcwf1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcwf1 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_dcwf1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_dcwf1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcwf1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_dcwf1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_dcwf1 9.6s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_dcwf1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_dcwf1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    participant Field as поле правки
    participant Tab as DocumentTab
    box Overture OS
        participant Api as api
        participant DB@{ "type": "database" } as Postgres
    end
    Field->>Tab: «Сохранить»
    Note over Field,Tab: черновик от версии N, документ уже на версии M
    Tab->>Field: блок выбора MC-4
    Field->>Tab: «Оставить моё»
    Tab->>Api: PUT: текст черновика, expectedVersion M
    alt указатель всё ещё на M
        Note over Api,DB: версия M+1 сотрудника, сигнал documents
        Api-->>Tab: Document, версия M+1
        Tab->>Field: черновик убран, вид «Документ»
    else текст изменился ещё раз
        Api-->>Tab: 409 DOCUMENT_VERSION_CONFLICT
        Tab->>Field: выбор остаётся, кто и когда обновлены
    end
```

Сохранение без изменения под правкой идёт тем же `PUT` с версией черновика N сразу после «Сохранить»; его 409 тоже открывает выбор. «Оставить моё» берёт номер текущей версии в момент нажатия, поэтому после второго изменения следующее нажатие сохраняет поверх самой новой версии. Сервер ничего не пишет при отказе, а черновик и удержание `leaveGuard` остаются.

#### Flow 2: Предложение приходит в открытую вкладку и на карточку

**Starts when:** агент записывает документ, который сотрудник уже правил, for AC-01.6, AC-03.1

```mermaid
---
title: "Flow 2 · Предложение приходит в открытую вкладку и на карточку"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_dcwf2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_dcwf2 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_dcwf2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_dcwf2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_dcwf2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_dcwf2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_dcwf2 8.4s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_dcwf2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant Tab as DocumentTab
    participant Card as DocumentCompact
    participant Live as live
    box Overture OS
        participant Api as api
        participant DB@{ "type": "database" } as Postgres
    end
    Note over Api,DB: предложение записано в коммите шага агента
    Api->>Live: entries писавшего агента
    Live->>Tab: изменение беседы
    Tab->>Api: GET документа
    Api-->>Tab: Document с proposal и proposalText
    Live->>Card: изменение беседы
    Card->>Api: GET списка документов
    Api-->>Card: сводки, у документа proposal
```

Вкладка ставит блок предложения над текстом и объявляет MC-10, карточка меняет вторую строку на отметку MC-8 без объявления. Следующие записи агента в то же предложение приходят тем же путём и обновляют время и итог. Решение сотрудника в другой вкладке браузера приходит событием `documents` и снимает блок и отметку тем же путём.

#### Flow 3: Сотрудник принимает предложение

**Starts when:** сотрудник нажимает «Принять» в виде «Предложение», for AC-03.3, AC-05.2

```mermaid
---
title: "Flow 3 · Сотрудник принимает предложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcwf3{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_dcwf3 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_dcwf3 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_dcwf3 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_dcwf3 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_dcwf3 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:lit_dcwf3 9.6s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_dcwf3 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_dcwf3 9.6s linear 8.4s infinite}
---
sequenceDiagram
    participant Diff as вид «Предложение»
    participant Tab as DocumentTab
    box Overture OS
        participant Api as api
        participant DB@{ "type": "database" } as Postgres
    end
    Diff->>Tab: «Принять»
    Note over Diff,Tab: при afterSave сначала выбор «Взять предложение»
    Tab->>Api: POST accept, expectedVersion — версия на экране
    alt принято
        Note over Api,DB: версия accepted, поля предложения пусты, сигнал documents
        Api-->>Tab: Document без предложения
        Tab->>Diff: вид «Документ», фокус на «Править»
    else предложения уже нет
        Api-->>Tab: 404 PROPOSAL_NOT_FOUND
        Tab->>Diff: сообщение MC-6 вместо строк
    else документ сохраняли
        Api-->>Tab: 409 DOCUMENT_VERSION_CONFLICT
        Tab->>Diff: перечитать документ, затем выбор
    end
```

Отклонение идёт тем же путём без номера версии и без выбора: `POST reject`, ответ — документ без предложения или 404. Принятие без `afterSave` уходит сразу после «Принять».

#### Flow 4: Возврат версии

**Starts when:** сотрудник открывает «Версии», выбирает версию и нажимает «Вернуть эту версию», for AC-04.2, AC-04.3

```mermaid
---
title: "Flow 4 · Возврат версии"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_dcwf4{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_dcwf4{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_dcwf4 10.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_dcwf4 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_dcwf4 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_dcwf4 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_dcwf4 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_dcwf4 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_dcwf4 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_dcwf4 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_dcwf4 10.8s linear 9.6s infinite}
---
sequenceDiagram
    participant Views as виды «Версии» и «Версия»
    participant Tab as DocumentTab
    box Overture OS
        participant Api as api
        participant DB@{ "type": "database" } as Postgres
    end
    Views->>Api: GET versions
    Api-->>Views: DocumentVersionsView, новые первыми
    Views->>Api: GET versions/:version
    Api-->>Views: DocumentVersion с текстом
    Views->>Api: POST revert: version, expectedVersion
    alt возвращено
        Note over Api,DB: версия reverted, сигнал documents
        Api-->>Views: Document
        Views->>Tab: вид «Документ», объявление MC-10
    else отказ или сбой
        Api-->>Views: 409 или ошибка
        Views->>Tab: ошибка MC-7 под текстом, кнопка доступна
    end
```

Возврат в документе, который сотрудник ещё не правил, — его первая правка: следующие записи агента придут предложением (AC-04.3), и вкладка узнает об этом обычным перечитыванием. Пока возврат идёт, кнопка показывает индикатор и недоступна.

### Contract Definitions

Часть потребляет маршруты, формы, коды ошибок, живое событие `documents` и формат строки `Document <id>: <title>` из [design-server.md](./design-server.md#contract-definitions) и не переопределяет их. Здесь — что часть сама даёт другим частям веба и как ошибки сервера доходят до сотрудника.

- **`threadsApiClient`** — новые функции рядом с `getThreadDocument`: сохранение `PUT`, список версий, одна версия, возврат, принятие и отклонение. Путь строится через `threadRoute(threadId)`, номера документа и версии — через `encodeURIComponent`; тела и ответы разбираются схемами из `@overture-os/contracts`. Сбой приходит `ApiRequestError` с кодом.
- **`InstructionField`** — свойство предела у всех трёх вариантов; вызывающие инструкции передают `INSTRUCTIONS_MAX_LENGTH`. Вариант «Документ» — управляемое поле: получает текст, курсор и режим черновика, текст просмотра, предел, текущий текст и «кто, когда» изменившегося документа, состояния сохранения и ошибки; сообщает об изменении, «Сохранить», «Оставить моё», «Взять текущее» и «Отмена». Своего чтения и своего удержания `leaveGuard` у варианта нет.
- **Компонент сравнения текста** — получает два текста и вариант («Предложение» или «Ваша правка»), заголовок и состояние обновления; в варианте «Предложение» — ещё «Принять», «Отклонить», состояние решения, выбор и ошибку. Функция сравнения строк — чистая: два текста на входе, строки со знаком, свёрнутые участки и итог на выходе, или ничего, когда сравнение упёрлось в предел (KD-5).
- **`leaveGuard`** — правку держат и отпускают по ключу; вопрос без ключа задаётся, когда держится хоть одна правка, вопрос с ключом — только когда держится этот ключ. Ответ «выйти» на вопрос без ключа отпускает все ключи, на вопрос с ключом — только его. Новый предмет вопроса `document` несёт заголовок документа.
- **`DocumentCompact`** — строка предложения карточки артефакта рядом со строками «Пишет…», удалённого документа и ветки: текст MC-8 с иконкой `Hand` перед ним.
- **`useReloadOnChange`** — перечитывает по изменениям `entries`, `state` и `documents` беседы; вызывающие не меняются.

**Error handling**

- `DOCUMENT_VERSION_CONFLICT` (409) — у сохранения открывает выбор MC-4; у принятия перечитывает документ и открывает выбор MC-6; у возврата — ошибка MC-7 (KD-4).
- `PROPOSAL_NOT_FOUND` (404) — у принятия и отклонения вид «Предложение» показывает «Этого предложения больше нет» (MC-6).
- `DOCUMENT_READ_ONLY` (409) — интерфейс сюда не ведёт; если ответ пришёл, операция показывает свою ошибку (MC-2, MC-6, MC-7), а перечитанный документ с `readOnly: true` убирает «Править» и возврат.
- `VALIDATION_FAILED` (400) у сохранения — ошибка MC-2 над рядом сохранения: предел поле уже проверило до запроса, и этот ответ значит, что тело отвергла схема сервера.
- `DOCUMENT_NOT_FOUND` и `THREAD_NOT_FOUND` (404) — следующее чтение вкладки показывает «Больше нет» общего `TabState`, а операция — свою ошибку.
- Любой другой сбой и отсутствие сети — ошибка операции из MC-2, MC-6 или MC-7; текст на экране и черновик остаются.

### State Transitions and Invariants

Тело вкладки показывает один вид за раз. Вид «Правка» определяется черновиком в сторе, остальные — состоянием компонента вкладки, которое начинается с «Документа» при каждом монтировании.

```mermaid
---
title: "Виды вкладки документа"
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
    state "Документ" as reading
    state "Правка" as edit
    state "Предложение" as proposal
    state "Версии" as versions
    state "Версия" as version
    [*] --> reading : нет черновика
    [*] --> edit : есть черновик
    reading --> edit : «Править»
    edit --> reading : сохранено или «Отмена»
    reading --> proposal : «Посмотреть изменения»
    proposal --> reading : решение или «К документу»
    reading --> versions : «Версии»
    versions --> version : строка версии
    version --> versions : «К версиям»
    version --> reading : возврат
    versions --> reading : «К документу»
```

**Invariants**

1. Вкладка в виде «Правка» тогда и только тогда, когда у её ключа есть черновик.
2. Черновик держит `leaveGuard` под ключом своей вкладки, пока его текст отличается от исходного, и только тогда.
3. Живое чтение не меняет текст черновика; меняет его только сотрудник, в том числе кнопкой «Взять текущее».
4. Ожидаемая версия сохранения — версия черновика, пока сотрудник не выбрал «Оставить моё»; после выбора — текущая версия на экране.
5. «Принять» и «Отклонить» есть только в виде «Предложение», поэтому решение принимается только после сравнения (`uxrd.md` KD-3).

## Security Considerations

- **Authentication & Authorization**: новых входов у части нет; права проверяет сервер на каждом маршруте. Интерфейс не показывает «Править» и возврат при `readOnly: true`, но защита — ответ сервера `DOCUMENT_READ_ONLY`.
- **Input Validation**: длину текста поле проверяет по `DOCUMENT_MAX_CHARS` до запроса; тела и ответы разбирают схемы contracts.
- **Sensitive Data Handling**: лог веба пишет сбой запроса кодом и причиной через `describeApiError`, без текстов документа, черновика, предложения и версий (NFR-01). Черновик живёт только в памяти вкладки браузера и не пишется в `localStorage`.

## Risks and Mitigation

- **Сотрудник правит отчёт, который глубокий агент ещё пишет** — вероятно на длинных отчётах. Строка MC-4 говорит об изменении сразу, а выбор при сохранении не даёт ни одному тексту пропасть молча (Flow 1).
- **Сравнение большого, сильно переписанного документа не показывает строк** — маловероятно: алгоритм Майерса идёт по строкам, а не по знакам. Сравнение сверх пределов `diffLines` сдаётся (KD-5), вид «Предложение» говорит «Тексты слишком большие для сравнения», и сотрудник принимает или отклоняет предложение без строк «+» и «−».
- **«Пишется» после принятия предложения, пока прогон ещё идёт** — редко. Сводка не говорит, правил ли сотрудник документ, а только кто записал текущую версию, поэтому после принятия при работающем прогоне вкладка показывает «Пишется», а карточка — «Пишет…» до конца прогона, хотя следующие записи агента придут предложением.
- **Несколько карточек одного документа читают один и тот же список** — на каждое изменение беседы каждая карточка читает список сводок без текстов, не чаще раза в секунду. Карточек документов в беседе единицы (KD-3).
- **Уход из беседы с правками в двух вкладках называет один документ** — вопрос MC-3 называет первую держащуюся правку, а «Выйти без сохранения» убирает обе.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Первая версия |
| 1.1 | 2026-12-03 | По построенному коду: пределы сравнения и вид «слишком большое», `DocumentField` и `FormChoice`, общий модуль истории версий, место карточки документа под ответом |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-12 | Фича chat-library: карточка документа агента чата — запись реестра `notepad_create` класса `card` на месте вызова (KD-7) |
| 1.4 | 2026-12-13 | По chat-aui-model 1.2: документ в ленте — карточка артефакта со строкой предложения; документ отчёта сабагента — в блоке сабагентов (KD-7, Out of scope, Building-block Inventory, C3, Contract Definitions, Risks) |
| 1.5 | 2026-12-26 | По коду: чат сабагента — вкладка правой панели |
