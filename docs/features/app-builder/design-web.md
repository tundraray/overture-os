# Конструктор приложений — дизайн части `web`

**Status:** Draft · **Date:** 2026-12-13 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-api.md](./design-api.md#contract-definitions)

## Snapshot

**Overview.** Часть `web` показывает приложение, которое собрал главный чат (PRD FR-08–FR-11, FR-14, FR-15): карточкой в ленте, вкладкой правой панели, в списке «Мои приложения» и на своей странице. Программу приложения рисует `Renderer` открытой библиотеки `@openuidev/react-lang` по нашему набору компонентов: компоненты — обёртки блоков визуального отчёта и полей формы, а запросы данных программы веб отправляет в маршруты `/api/apps/{appId}/...` части `api`. Пока модель пишет программу, карточка рисует превью из живых частей аргументов вызова, а открытое приложение каждый блок показывает в своём состоянии: данные, пусто, отказ, предел или ошибка. Кнопка в беседу отправляет сообщение в беседу вкладки, а со страницы приложения — в новую беседу. Чужое приложение, пока смотрящий не согласился на его версию, показывает на месте блоков экран согласия и не делает ни одного вызова, а его кнопка в беседу сначала ставит поверх блоков карточку с полным текстом сообщения и отправляет сообщение только после «Подтвердить».

- **Does not change**: визуальный отчёт `present` в ленте; карточка подтверждения `DecisionCard` и стопка «Ждут ответа» (карточка отправки берёт части карточки решения, но стоит в экране приложения, а не в стопке); виджет MCP App и его вкладка `mcp_app`.
- **Biggest risk**: связка набора компонентов с `Renderer` (дети, связанные значения, действия, повтор запросов) держится на поведении `react-lang` 1.3.0; версия закреплена точно.
- **Open questions**: none.

### Key Decisions

#### KD-1: Программу рисует `Renderer` из `@openuidev/react-lang` по библиотеке, построенной из `APP_COMPONENTS`

Программу на сервере разбирает `@openuidev/lang-core` по набору `APP_COMPONENTS` из `contracts` ([design-api.md](./design-api.md), KD-3), и веб должен рисовать тот же язык по тому же набору. Поэтому веб один раз строит библиотеку `react-lang` из `APP_COMPONENTS`: имя, описание и схема свойств берутся из списка, а каждому имени веб даёт свой React-компонент. Отображающие компоненты оборачивают компоненты визуального отчёта, поля — поля формы `ask_user`; их общие куски, которые сейчас закрыты внутри модулей чата, становятся экспортом этих модулей. Веб помечает действие и связанные значения набора теми же двумя вызовами `lang-core`, что `apps/api`: пакета, общего для обоих и зависящего от `lang-core`, нет, а `contracts` остаётся только на zod. `lang-core` и `react-lang` закреплены точной версией, той же, что у `apps/api`, чтобы веб и сервер разбирали программу одинаково.

`@openuidev/react-ui` и `dashboard-library` дали бы второй набор визуальных компонентов (PRD Constraints) и требуют zustand 4 при нашем zustand 5. Подпуть `/cloud` и `@openuidev/server` отправляют программу и данные третьей стороне. Свой разбор языка повторил бы парсер, потоковую отрисовку и реактивные запросы пакета.

#### KD-2: Приложения — новая область `features/apps` над `chat`

Карточка, вкладка, экран приложения, список и страница рисуют блоки отчёта, поля формы и компактную карточку из `chat`, а список и страница — строку, «Поделиться» и удаление из `library`. Поэтому область `apps` стоит над `chat`, как `schedules`: `apps` → `chat` → `library`. В ленту и панель она попадает только через оболочку: записи `FEED_WIDGETS` и `PANEL_TABS` и экраны маршрутов заполняет `shell` ([feed-widget.md](../../code-system/patterns/feed-widget.md), [shell-route.md](../../code-system/patterns/shell-route.md)). Строка «Приложение» списка и действия владельца — «Доработать в чате», «Поделиться», «Удалить» — живут в `apps` и составлены из экспортных частей строки и диалогов `library`: направление `apps` → `library` сохраняется, `library` об `apps` ничего не знает. «Удалить» доступно, когда запись `mine` и `canDelete`.

Положить приложения в `chat` значило бы держать в чате экраны без беседы — список и страницу. В `library` они не помещаются: библиотека ниже чата и не видит ни блоков отчёта, ни карточки.

#### KD-3: Одна карточка на приложение в ходе — запись `card` у первого вызова сборки этого приложения

`create_app` и `edit_app` получают записи `FEED_WIDGETS` класса `card`. Карточка стоит у первого вызова сборки приложения в ходе и показывает состояние группы его вызовов: строку, версию, превью и «Открыть». Группу и её состояние строит чистая функция `toFeed` по правилу DC-1, как одну карточку плана у первого вызова списка задач ([chat-elements/design-web.md](../chat-elements/design-web.md), KD-2). `toFeed` переносит `tool_result.app` из истории в данные вызова: только по нему карточка знает id приложения и версию (AC-08.3).

Карточка на каждый вызов дала бы карточку на каждую попытку исправить ошибки, что `uxrd.md` KD-1 запрещает. Своя часть `data-*` нарушила бы правило виджета: свой вид вызова — запись реестра по имени инструмента ([feed-widget.md](../../code-system/patterns/feed-widget.md)).

#### KD-4: Черновик хода держит аргументы пишущихся вызовов и отдаёт их идущими частями вызова

Превью рисуется, пока модель пишет программу (AC-08.1), а часть вызова в ленте появляется только после записи ответа модели. Поэтому стор ленты держит живые части `tool_args` ([design-api.md](./design-api.md), KD-7): черновик хода собирает текст аргументов каждого вызова по `callId` тем же правилом сдвига, что текст ответа. `toFeed` отдаёт такой вызов в сообщении хода идущей частью вызова с сырым текстом аргументов, как модель assistant-ui описывает потоковый вызов. Идущая часть вызова несёт `callId` как id части, и запись ответа заменяет черновик частями из истории с тем же `callId`, поэтому карточка не дублируется. Черновик, в котором есть только вызовы, читается как идущий ответ, а не как рассуждение. Правило общее для всех инструментов: строка любого вызова появляется, пока модель пишет его аргументы; вызов без данных для своего вида рисует общая строка вызова.

Хранить аргументы только у инструментов сборки потребовало бы, чтобы `chat` знал о приложениях или чтобы запись реестра несла флажок: второй способ для того, что модель assistant-ui уже даёт.

#### KD-5: Вызовы программы идут через клиент вызовов приложения, а блок берёт состояние из журнала вызовов экрана

`Query` и `Mutation` программы зовут поставщика вызовов `Renderer`. Веб даёт ему один клиент на открытое приложение: имя вызова по правилу [design-api.md](./design-api.md) («Имена вызовов программы и функции») выбирает маршрут `/api/apps/{appId}/...`. Функция и инструмент получают аргументы телом JSON `{ args }` POST-запроса, поэтому строка `"123"` приходит строкой, а значения не попадают в адреса. Записи коллекции клиент читает GET-запросом, и условие `where` идёт в адресе JSON-текстом. Отказ и ошибку маршрута клиент бросает как `ApiRequestError`; для этого он получает поля тела `tool`, `text` и `timeoutSeconds`, как уже несёт `limitMb` ([web-api-client.md](../../code-system/patterns/web-api-client.md)).

`Renderer` отдаёт блоку только текст ошибки запроса, без кода и причины. Поэтому клиент пишет исход каждого вызова в журнал вызовов экрана: исходы последних вызовов по имени и аргументам, исходы записей в коллекции по порядку и флаг «недоступно». Блок и контрол читают журнал и по нему выбирают состояние (Contract Definitions, «Состояния блока»); экран приложения по флагу просит хост перечитать приложение.

Вызов MCP прямо из браузера через поставщик вида «клиент MCP» обошёл бы права смотрящего и аудит ([design-api.md](./design-api.md), KD-4). Отдавать ошибку программе как значение смешало бы отказ с данными: формула программы посчитала бы отказ пустым списком.
#### KD-6: Действующая версия — из `libraryIndex`; вкладка и страница перечитывают приложение, когда она сменилась

Вкладка и страница читают приложение `GET /api/library/:id`, а номер действующей версии берут из общего стора записей `libraryIndex` ([shell-store.md](../../code-system/patterns/shell-store.md)), который уже знает версию каждой записи. Ключ чтения — id и версия из стора: новая версия в сторе перечитывает приложение, и экран встаёт в новой версии с новым `Renderer`, поэтому фильтры и формы сбрасываются (`uxrd.md` KD-2). Карточка, у которой успешный вызов сохранил версию новее стора, просит стор перечитать список и до ответа показывает версию успеха из `tool_result.app`.

Отдельное живое событие «новая версия приложения» потребовало бы изменения API без требования; перечитывать приложение на каждое изменение беседы значило бы читать его на каждом шаге хода.

#### KD-7: Кнопка в беседу — сообщение сотрудника; со страницы — новое действие оболочки «новая беседа с сообщением»

Во вкладке кнопка отправляет текст в беседу вкладки тем же тихим путём, что «Отправить в главный чат» (`useSendToMain`): сообщение встаёт в ленту или в лоток очереди, если чат занят (`uxrd.md` KD-6). На странице беседы нет, и кнопка зовёт новое действие оболочки `ShellActions`: оно начинает беседу, отправляет текст, открывает в её панели вкладку приложения и переходит в беседу. Беседу начинает общая `startThread` из `chat`: создаёт её, отмечает историю готовой и подписывает поток; той же функцией пользуется адаптер списка бесед при первом сообщении из поля ввода. Действие лежит в оболочке, потому что область не импортирует `shell`, а беседу, ленту и панель держит она.

`useInChat` кладёт заготовку в поле и не отправляет, а `uxrd.md` KD-6 требует отправить сразу; `useForkThread` начинает беседу с чужих записей.

#### KD-8: Согласие читает `AppRead` вместе с записью, а экран приложения ставит экран согласия на место блоков и не монтирует `Renderer`

Пока у смотрящего нет согласия на открытую версию чужого приложения, на месте блоков стоит экран согласия ([app-view.md](../../design-system/components/app-view.md), «Нужно согласие»; `uxrd.md` AB-11), а `Renderer` не смонтирован, поэтому ни один запрос данных не уходит (AC-14.1). Состояние согласия читает `AppRead` в той же загрузке, что и запись: у приложения с `mine` ложным после записи он читает `GET /api/apps/:appId/consent` ([design-api.md](./design-api.md), KD-8) и отдаёт запись с признаком `consented`; у своего приложения чтения нет, признак `true`. Ключ чтения прежний — id и версия из `libraryIndex` (KD-6), поэтому загрузка, ошибка с «Повторить» и «не найдено» у вкладки и страницы остаются теми, что уже есть у хоста, а новая версия читает согласие на неё заново.

Экран приложения получает номер открытой версии и `consented` и держит одно состояние «согласие есть или нужно». «Подтвердить» зовёт `POST /api/apps/:appId/consent` с открытым номером версии и по ответу снимает экран; «Отклонить» ничего не зовёт и не хранит. Исход вызова 403 `APP_CONSENT_REQUIRED` журнал вызовов записывает как `consent_required`, и экран возвращает экран согласия: так он встаёт, когда автор сохранил новую версию, а открытая вкладка ещё не перечитала запись. Тело экрана — `Renderer`, клиент вызовов и журнал — монтируется после согласия заново, поэтому журнал начинает пустым.

Своё чтение согласия внутри экрана приложения потребовало бы второго набора загрузки и ошибки, которого `uxrd.md` не описывает.

#### KD-9: Карточка отправки — свой компонент области `apps` из частей карточки решения; ожидающее сообщение держит экран приложения

`DecisionCard` привязана к `Confirmation` и к стопке «Ждут ответа», а отправка из чужого приложения ждёт самого сотрудника внутри экрана и ещё без беседы (`uxrd.md` KD-9). Поэтому вариант «Отправка из приложения» ([decision-card.md](../../design-system/components/decision-card.md)) — компонент `apps`, собранный из тех же частей, что `DecisionCard`: тело и ряд ответов `ApprovalCardSummary`, `ApprovalButton` и `ApprovalActions`, строка ошибки `ErrorLine`, нажатая кнопка и сбой `useDecisionSend`, подписи «Подтвердить» и «Отклонить» из каталога `agents.decision`. Для этого `useDecisionSend` перестаёт быть привязан к `DecisionRequest`: тип решения задаёт вызывающий. Ветки отправки в `DecisionCard` и второй карточки в `chat` нет.

Экран приложения держит одно ожидающее сообщение в своём состоянии и отдаёт контролам одну функцию отправки вместо `toChat` хоста. У своего приложения она зовёт `toChat` и бросает при отказе, как раньше. У чужого — ставит карточку и ждёт ответа сотрудника: «Подтвердить» зовёт `toChat` с текстом карточки, при отказе карточка остаётся со строкой MC-14, при приёме исчезает; «Отклонить» и новое нажатие кнопки решают ожидающее сообщение как «не отправлено». Функция отвечает, отправлено ли сообщение: после «Отклонить» контрол не объявляет «Отправлено в беседу» и не отправляет остальные сообщения действия, а у действия с несколькими сообщениями карточка встаёт на каждое по очереди. Сообщение — пара «текст действия и контекст программы»; отправляемый текст и обе части карточки строит одна функция, поэтому сотрудник подтверждает ровно тот текст, который уйдёт.

Новая карточка рядом с `DecisionCard` повторила бы тело, ряд ответов и состояния отправки; хранить ожидающее сообщение в сторе оболочки значило бы пережить перезагрузку, а `uxrd.md` AC-15.5 требует обратного.

## Terms

- **Набор компонентов веба** — библиотека `react-lang`, которую веб строит из `APP_COMPONENTS`: имя компонента из `contracts` и наш React-компонент.
- **Клиент вызовов приложения** — поставщик вызовов `Renderer` для одного открытого приложения: имя вызова → маршрут `/api/apps/{appId}/...`.
- **Группа сборки** — вызовы `create_app` и `edit_app` одного хода, которые относятся к одному приложению (DC-1); у неё одна карточка.
- **Черновик хода** — то, что лента показывает из живых частей до записи ответа модели: текст, рассуждение и аргументы вызовов.
- **Идущая часть вызова** — часть вызова сообщения хода, у которой есть текст аргументов, но ещё нет результата.
- **Журнал вызовов экрана** — стор одного открытого приложения, который пишет клиент вызовов: исход последнего вызова с каждым именем и аргументами, исходы записей в коллекции по порядку, флаги «недоступно» и «нужно согласие».
- **Экран согласия** — состояние экрана приложения у чужого приложения без согласия смотрящего на открытую версию: на месте блоков, `Renderer` не смонтирован (KD-8).
- **Карточка отправки** — вариант «Отправка из приложения» карточки решения: сообщение, которое кнопка чужого приложения хочет отправить в беседу, и контекст, который она добавляет; ждёт «Подтвердить» или «Отклонить» (KD-9).

## Part

- **Prerequisite ADRs**: [ADR-0016](../../adr/ADR-0016-library-records-and-visibility.md), [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md)

**Constraints**

- Из OpenUI веб берёт только `@openuidev/react-lang` и `@openuidev/lang-core`; `@openuidev/react-ui`, `@openuidev/dashboard-library` и подпуть `/cloud` не используются (KD-1).
- Установка не запускает телеметрию OpenUI: `lang-core` уже стоит в `ignoredBuiltDependencies` файла `pnpm-workspace.yaml`; если у `react-lang` окажется свой скрипт установки, он ложится туда же. Новых переменных окружения нет.
- Обёртки веба берут свойства блоков и полей из общих схем `contracts` (`blockProps`, `fieldSettings`) и не держат своих.
- В разработке `react-lang` монтирует виджет `@openuidev/devtools`, который скачивает и запускает свой код с публичного CDN. Приложение не запускает код извне своих зависимостей, поэтому alias `turbopack.resolveAlias` в `next.config.ts` подменяет модуль пустым, и виджет ничего не рисует.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Область `features/apps` | [packages/web.md](../../code-system/packages/web.md), правила областей | new | искали `chat` и `library`: не подходят (KD-2) |
| Экран приложения и набор компонентов веба | — | new | `PresentationView` статичен и без состояний блоков, рамка MCP App рисует чужую страницу (`uxrd.md`, Component Inventory); обёртки блоков отчёта и полей формы `ask_user`, их общие куски — экспорт модулей чата (KD-1) |
| Записи `create_app`, `edit_app` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | класс `card`, `CompactCard` с превью в месте строк |
| Черновик хода с вызовами | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | KD-4 |
| Вкладка `app` | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | `TabState` с предметом `app` |
| Адреса `/apps`, `/apps/<id>` | [shell-route.md](../../code-system/patterns/shell-route.md) | extended | виды маршрута `apps` и `app` |
| Чтение приложения во вкладке и на странице | [read-on-open.md](../../code-system/patterns/read-on-open.md) | reused | ключ — id и версия из `libraryIndex` (KD-6); у чужого приложения та же загрузка читает согласие (KD-8) |
| Список «Мои приложения» | [shell-store.md](../../code-system/patterns/shell-store.md) | reused | записи вида `app` из `libraryIndex` |
| Список и страница в колонке | [page-container.md](../../code-system/patterns/page-container.md) | reused | широкая колонка |
| `appsApi` и клиент вызовов приложения | [web-api-client.md](../../code-system/patterns/web-api-client.md) | new | модуль области; искали `libraryApi` — маршрутов `/api/apps` в нём нет |
| Поля `tool`, `text`, `timeoutSeconds` у `ApiRequestError` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | KD-5 |
| Маршруты согласия `GET` и `POST /api/apps/:appId/consent` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | две функции `appsApi`; ответ разбирает `AppConsentStateSchema` из `contracts` (KD-8) |
| Журнал вызовов экрана | — | new | искали `Renderer` и `libraryIndex`: первый отдаёт блоку только текст ошибки, второй хранит записи библиотеки, а не исходы вызовов (KD-5) |
| Исход `consent_required` в журнале вызовов | — | extended | флаг журнала рядом с «недоступно»: ответ 403 `APP_CONSENT_REQUIRED` возвращает экран согласия (KD-8) |
| Экран согласия | — | new | искали `ThreadNotice`, окно `alert-dialog` библиотеки и экран подключения аккаунта MCP: ни один не спрашивает согласие на версию приложения, а `uxrd.md` KD-8 не допускает окна поверх; часть `AppView` на месте блоков (KD-8) |
| Карточка отправки | — | new | искали `DecisionCard`: привязана к `Confirmation` и к стопке «Ждут ответа»; берём её части, второго тела и ряда ответов нет (KD-9) |
| `useDecisionSend` | — | extended | тип решения задаёт вызывающий, а не `DecisionRequest` (KD-9) |
| Сообщение кнопки как пара «текст и контекст» | — | extended | `chatMessagesOf` отдаёт пары; текст отправки и части карточки строит одна функция (KD-9) |
| Строка «Приложение» и действия владельца | — | new | строки и диалоги `library` не знают вид `app`; `apps` берёт их экспортные части (KD-2) |
| `startThread` | — | extended | общий шаг первого сообщения: адаптер списка бесед и действие оболочки (KD-7) |
| Новая беседа с сообщением и вкладкой | — | new | действие `ShellActions` над `startThread`; искали `useInChat`, `useForkThread` (KD-7) |
| Тексты области `apps` и новые ключи `shell`, `library`, `announce` | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | MC-1 – MC-20 на двух языках |

## Acceptance Criteria

### FR-08: Приложение в беседе

- Группа сборки: `edit_app` относится к приложению своего `appId`; `create_app` до первого успеха и сам успешный вызов — одно приложение, а следующий `create_app` начинает новое; вызов, у которого id приложения известен, присоединяется к группе этого id. Карточка стоит у первого вызова группы, остальные вызовы группы — строки вызовов в цепочке. Группа, все вызовы которой отклонены с причиной не `invalid_arguments`, карточки не получает (AC-02.4, DC-1).
- Превью не выполняет ни одного `Query` и `Mutation`: вызовов `/api/apps/{appId}/...` из карточки нет (`uxrd.md` KD-1, DC-2).
- У карточки, где приложение ещё не сохранено ни разу, «Открыть» нет; любая карточка с известным id открывает вкладку этого id в действующей версии (AC-08.3, DC-3).
- Строки программы, которые `Renderer` отбросил при разборе или отрисовке, считаются по имени строки; число видит только владелец, во вкладке и на странице (`uxrd.md` MC-11, AC-08.4, DC-4).

### FR-09: Обновление данных

- Запросы приложения выполняет только смонтированный экран приложения. Панель монтирует тело только выбранной вкладки, поэтому невыбранная и закрытая вкладка и уход со страницы запросов не делают (AC-09.3, DC-5).
- Индикатор «Перегружается» блок ставит, когда его запрос перечитывается с другими аргументами, а у запроса без интервала — при любом повторном чтении; повтор по интервалу с теми же аргументами тихий (`uxrd.md` KD-5, DC-6).
- Пункт фильтра «Все» записывает в переменную программы `null` (`uxrd.md` AB-07, DC-7).

### FR-10: Действия через беседу

- Текст сообщения — сообщение действия `@ToAssistant` из программы; если программа дала контекст, он идёт после пустой строки своим текстом JSON. Сообщение уходит обычным сообщением сотрудника (AC-10.1, AC-10.2, DC-8).
- Со страницы приложения оболочка записывает вкладку приложения в сохранённую панель новой беседы до перехода в неё (`uxrd.md` AB-08; AC-10.3, DC-9).
- У чужого приложения сообщения действия уходят только после карточки отправки (FR-15); у своего — сразу (AC-15.6, DC-19).

### FR-11: Мои приложения

- Библиотека `/library`, список своих записей для плагина, раздел библиотеки панели администратора и записи для чата не показывают записей вида `app`: эти списки берут записи через одно правило `record-rules`, которое их отбрасывает, а `canUseInChat` для вида `app` отвечает «нет» (`uxrd.md` KD-3, DC-10).

### FR-14: Экран согласия

- Чужое приложение без согласия смотрящего на открытую версию показывает экран согласия на месте блоков и во вкладке, и на странице. Пока он показан, `Renderer` не смонтирован: ни одного запроса `/api/apps/{appId}/...` нет (AC-14.1, DC-17).
- У своего приложения согласие не читается и экрана нет (AC-14.4, DC-17).
- «Подтвердить» шлёт согласие на открытый номер версии; по ответу блоки встают в «Загрузка» и грузят данные. Отказ или сбой сохранения оставляет экран со строкой «Не удалось сохранить согласие» и активными кнопками (AC-14.2, DC-17).
- «Отклонить» ничего не вызывает и не хранит: экран остаётся со строкой «Приложение не запущено.», а новое открытие читает согласие заново и показывает экран снова (AC-14.3, DC-17).
- Ответ 403 `APP_CONSENT_REQUIRED` на любой вызов возвращает на место блоков экран согласия и не показывается блоком как отказ прав (AC-13.3, DC-18).

### FR-15: Карточка отправки

- Нажатие кнопки в беседу чужого приложения ставит поверх блоков карточку отправки: сообщение не отправлено, беседа не создана и не открыта. Карточка показывает полный текст сообщения и контекст, который добавляет кнопка, без усечения (AC-15.1, DC-19).
- «Подтвердить» отправляет то же сообщение тем же путём, что у своего приложения: из вкладки — в беседу вкладки, со страницы — в новую беседу с вкладкой приложения (AC-15.2, AC-15.3, DC-19).
- «Отклонить» ничего не отправляет и не меняет беседу; остальные сообщения того же действия тоже не уходят (AC-15.4, DC-19).
- Карточка живёт только в состоянии экрана: перезагрузка, закрытие вкладки и уход со страницы убирают её, ничего не отправив. Новое нажатие заменяет карточку (AC-15.5, DC-19).

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — web, приложение открыто"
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
    @keyframes lit_c2web{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c2web{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ Аня открывает приложение"])
    subgraph os["Overture OS"]
        web["1 · apps/web<br/>карточка, вкладка, страница"]
        ls[("localStorage<br/>вкладки беседы")]
        api["2 · apps/api<br/>маршруты приложений"]
    end
    entry --> web
    web e1@-->|"вкладка приложения"| ls
    web e2@-->|"запрос данных"| api
    api e3@-->|"данные или отказ"| web
    api -->|"части tool_args"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c2web 4.8s linear 0s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2web 4.8s linear 1.2s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c2web 4.8s linear 2.4s infinite
    class entry entry
    class web,ls changed
    class api unchanged
    class e1 w1
    class e2 r1
    class e3 r2
```

`apps/api` здесь — готовый контракт [design-api.md](./design-api.md); веб к нему ничего не добавляет. В `localStorage` беседы ложится вкладка нового вида `app` (Contract Definitions).

#### C3 · Components: web

**web — сборка в беседе**

```mermaid
---
title: "C3 · Components — web, сборка в беседе"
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
    @keyframes litr_c3build{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ модель пишет create_app"])
    subgraph webBox["apps/web"]
        live["1 · стор живых данных<br/>событие delta"]
        feed["2 · стор ленты<br/>черновик хода"]
        tofeed["3 · toFeed<br/>группа сборки"]
        widgets["4 · FEED_WIDGETS<br/>create_app, edit_app"]
        card["5 · карточка приложения<br/>строка и превью"]
        view["6 · экран приложения<br/>превью без вызовов"]
        index["libraryIndex<br/>версии записей"]
    end
    api(["apps/api"])
    entry --> live
    live e1@-->|"tool_args"| feed
    feed e2@-->|"аргументы по callId"| tofeed
    tofeed e3@-->|"идущая часть вызова"| widgets
    widgets e4@-->|"данные группы"| card
    card e5@-->|"программа"| view
    card -->|"новая версия"| index
    card -->|"действующая программа"| api
    api --> live
    index -->|"GET /api/library"| api
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 6s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 6s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3build 6s linear 4.8s infinite
    class entry entry
    class feed,tofeed,widgets changed
    class card,view new
    class live,index,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
```

Превью программы правки — действующая программа, слитая с недописанным `patch` функцией `mergeStatements` из `lang-core`; действующую программу карточка читает `GET /api/library/:id` один раз, когда правка начинается. Программу из незаконченного JSON аргументов `toFeed` читает функцией `parsePartialJsonObject` пакета `assistant-stream`. Когда ход кончился, превью схлопывается, и карточка показывает итог группы (State Transitions).

**web — открытое приложение**

```mermaid
---
title: "C3 · Components — web, открытое приложение"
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
    @keyframes litr_c3open{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Открыть» или /apps/id"])
    subgraph webBox["apps/web"]
        host["вкладка или страница<br/>программа версии"]
        index["libraryIndex<br/>действующая версия"]
        view["1 · экран приложения<br/>Renderer и набор"]
        client["2 · клиент вызовов<br/>имя в маршрут"]
        core["3 · apiRequest<br/>ApiRequestError"]
        block["4 · блок<br/>состояние по исходу"]
    end
    api(["apps/api"])
    entry --> host
    host -->|"версия"| index
    host -->|"программа"| view
    view e1@-->|"Query по имени"| client
    client e2@-->|"путь и параметры"| core
    core e3@-->|"/api/apps/appId/..."| api
    api e4@-->|"данные или отказ"| core
    core e5@-->|"ответ или ошибка"| client
    client e6@-->|"значение или ошибка"| view
    view e7@-->|"свойства и исход"| block
    host -->|"GET /api/library/id"| core
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3open 8.4s linear 7.2s infinite
    class entry entry
    class core changed
    class host,view,client,block new
    class index,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

Вкладка `app` — тело записи `PANEL_TABS` в `TabState`; страница — экран маршрута `app` в широкой колонке под `PageHeader`. Оба рисуют один экран приложения; вкладка добавляет строку вкладки, страница — шапку владельца или автора (`uxrd.md` AB-02, AB-04). Блок узнаёт свои запросы и их ход из источников данных `Renderer`, а исход каждого запроса читает из журнала вызовов экрана, который пишет клиент (KD-5); показывает он худший исход среди них. Когда любой вызов отвечен отказом `RECORD_NOT_FOUND`, журнал поднимает флаг «недоступно», экран просит хост перечитать приложение, и хост показывает «Недоступно» (`app-view.md`).

Список «Мои приложения» — экран маршрута `apps`: записи вида `app` из `libraryIndex`, группы по `mine` и по правилу «открыто вам» (`sharedWithViewer`), строка библиотеки вида «Приложение» (`uxrd.md` AB-03). Компилятор не требует веток для новых видов маршрута: `MainView` по умолчанию рисует беседу, а `isPageRoute` — перечень, поэтому виды `apps` и `app` получают ветку у каждого потребителя из [shell-route.md](../../code-system/patterns/shell-route.md). Кнопка «Мои приложения» стоит в полосе под «Библиотекой» и в «Перейти» палитры команд, как другие разделы полосы. Значок вида `app` — сетка из четырёх квадратов, одна константа значков вида записи для карточки, таблетки, полосы и строки; вкладка `mcp_app` свой значок сохраняет.

**web — чужое приложение**

```mermaid
---
title: "C3 · Components — web, чужое приложение"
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
    @keyframes lit_c3consent{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_c3consent{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ Борис открывает дашборд Ани"])
    subgraph webBox["apps/web"]
        read["1 · AppRead<br/>запись и согласие"]
        view["2 · экран приложения<br/>согласие по версии"]
        consent["3 · экран согласия"]
        body["4 · тело экрана<br/>Renderer, журнал"]
        card["5 · карточка отправки<br/>ожидающее сообщение"]
        host["вкладка или страница<br/>toChat"]
    end
    api(["apps/api"])
    entry --> read
    consent e1@-->|"POST consent"| api
    card e2@-->|"«Подтвердить»"| host
    read e3@-->|"GET library, GET consent"| api
    api e4@-->|"запись, consented"| read
    read e5@-->|"запись с consented"| view
    view -->|"нет согласия"| consent
    view -->|"есть согласие"| body
    body -->|"кнопка в беседу"| card
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3consent 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_c3consent 6s linear 1.2s infinite
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3consent 6s linear 2.4s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3consent 6s linear 3.6s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_c3consent 6s linear 4.8s infinite
    class entry entry
    class read,view,body,host changed
    class consent,card new
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 r1
    class e4 r2
    class e5 r3
```

`AppRead` читает согласие у приложения, которым смотрящий не владеет, и отдаёт хосту запись с `consented` (KD-8). Экран приложения ставит экран согласия, пока `consented` ложно, и монтирует тело только с согласием; «Подтвердить» зовёт `POST /api/apps/:appId/consent` и по ответу переключает экран на тело. Кнопка в беседу из тела у чужого приложения ставит карточку отправки в состояние экрана, а «Подтвердить» карточки зовёт `toChat` хоста (KD-9). У своего приложения экран сразу монтирует тело, а кнопка зовёт `toChat` без карточки.

### Runtime Flows

#### Flow 1: Сборка приложения в ленте

**Starts when:** модель главного чата пишет аргументы `create_app`, for AC-08.1, AC-01.1, AC-01.2

```mermaid
---
title: "Сборка приложения в ленте"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f1web{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f1web{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f1web 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f1web 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f1web 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f1web 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f1web 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f1web 12s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f1web 12s linear 7.2s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f1web 12s linear 8.4s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f1web 12s linear 9.6s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_f1web 12s linear 10.8s infinite}
---
sequenceDiagram
    box apps/web
        participant Feed as стор ленты
        participant Card as карточка приложения
        participant Index as libraryIndex
    end
    participant Api as apps/api
    Api->>Feed: delta tool_args, части программы
    Feed->>Card: идущий вызов create_app
    Note over Card: превью из незаконченной программы
    Api->>Feed: записи хода
    alt вызов отвечен отказом или ошибкой
        Feed->>Card: «Исправляет ошибки…», превью новой попытки
    else успех с app
        Feed->>Card: «Приложение · версия N» из tool_result.app
        Card->>Index: перечитать список
        Index->>Api: GET /api/library
        Api-->>Index: записи с версиями
        Index-->>Card: запись есть или нет
    else ход остановлен без итога
        Feed->>Card: «Сборка остановлена»
    end
```

Черновик живёт только в памяти стора ленты: запись ответа модели заменяет его частями из истории, а повтор или пропуск части `tool_args` отбрасывается тем же правилом сдвига, что у текста. Строка карточки во время сборки не объявляется (`uxrd.md`, Accessibility).

#### Flow 2: Открытие приложения с отказом в правах

**Starts when:** Борис открывает дашборд Ани вкладкой панели, for AC-04.1, AC-04.2, AC-08.2, AC-11.2

```mermaid
---
title: "Открытие приложения с отказом в правах"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f2web{0%,8.18%{stroke:#991b1b;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f2web{0%,8.18%{stroke:#1d4ed8;stroke-width:6px}9.09%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f2web 13.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f2web 13.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f2web 13.2s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f2web 13.2s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f2web 13.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f2web 13.2s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f2web 13.2s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f2web 13.2s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f2web 13.2s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f2web 13.2s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f2web 13.2s linear 12s infinite}
---
sequenceDiagram
    box apps/web
        participant Tab as вкладка приложения
        participant View as экран приложения
        participant Client as клиент вызовов
    end
    participant Api as apps/api
    Tab->>Api: GET /api/library/appId
    Api-->>Tab: версия с программой
    Tab->>View: программа версии
    View->>Client: Query mcp__logs__search
    Client->>Api: POST /api/apps/appId/tools/mcp__logs__search
    alt нет права у Бориса
        Api-->>Client: 409 MCP_APP_REFUSED no_access
        Client-->>View: ApiRequestError с инструментом
        View-->>Tab: блок «Отказ», остальные блоки с данными
    else право есть
        Api-->>Client: результат инструмента
        Client-->>View: значение запроса
        View-->>Tab: блок с данными
    end
```

Блоки читают данные независимо: отказ одного запроса не останавливает остальные, а блок, чей запрос читает отказавший, показывает состояние отказа источника. Следующее открытие читает всё заново.

#### Flow 3: Запись из формы

**Starts when:** Аня отправляет форму «Разбор», for AC-03.1, AC-03.3

```mermaid
---
title: "Запись из формы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f3web{0%,6.92%{stroke:#991b1b;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f3web{0%,6.92%{stroke:#1d4ed8;stroke-width:6px}7.69%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f3web 15.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_f3web 15.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f3web 15.6s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f3web 15.6s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f3web 15.6s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f3web 15.6s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f3web 15.6s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f3web 15.6s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f3web 15.6s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f3web 15.6s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f3web 15.6s linear 12s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_f3web 15.6s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_f3web 15.6s linear 14.4s infinite}
---
sequenceDiagram
    box apps/web
        participant Form as форма
        participant View as экран приложения
        participant Client as клиент вызовов
    end
    participant Api as apps/api
    Form->>View: действие кнопки формы
    View->>Client: Mutation store_create
    Client->>Api: POST /api/apps/appId/collections/reviews
    alt отказ
        Api-->>Client: 400 VALIDATION_FAILED
        Client-->>View: ApiRequestError
        View-->>Form: «Не сохранено», введённое на месте
    else запись создана
        Api-->>Client: запись с id
        Client-->>View: запись
        View->>Client: Query store_list reviews
        Client->>Api: GET /api/apps/appId/collections/reviews
        Api-->>Client: записи
        Client-->>View: записи
        View-->>Form: форма очищена, «Сохранено»
    end
```

Повторное чтение коллекции после записи — шаг действия кнопки, который пишет программа (`@Run`). Отметку и кнопки строки списка записей веб выполняет сам через тот же клиент вызовов: операцию и данные берёт из действия строки, id — из строки, а затем перечитывает запросы этой коллекции. Удаление записи сначала спрашивает подтверждение (`uxrd.md` MC-13).

#### Flow 4: Кнопка в беседу

**Starts when:** Аня нажимает в своём приложении кнопку с действием `@ToAssistant`, for AC-10.1, AC-10.2, AC-10.3, AC-15.6

```mermaid
---
title: "Кнопка в беседу"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f4web{0%,10.0%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f4web{0%,10.0%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_f4web 10.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_f4web 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f4web 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f4web 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_f4web 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f4web 10.8s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_f4web 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f4web 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f4web 10.8s linear 9.6s infinite}
---
sequenceDiagram
    box apps/web
        participant View as экран приложения
        participant Shell as оболочка
    end
    participant Api as apps/api
    View->>Shell: текст сообщения
    alt во вкладке
        Shell->>Api: сообщение в беседу вкладки
        Api-->>Shell: принято или в очереди
        Shell-->>View: «Отправлено в беседу»
    else на странице
        Shell->>Api: новая беседа
        Api-->>Shell: id беседы
        Shell->>Api: сообщение в новую беседу
        Api-->>Shell: принято
        Shell-->>View: переход в беседу с вкладкой приложения
    end
```

У чужого приложения тот же путь идёт после «Подтвердить» карточки отправки (Flow 7). Вкладку новой беседы оболочка пишет в сохранённую панель этой беседы до перехода. Если первое сообщение отклонено, новая беседа остаётся пустой (Risks). Изменение внешней системы дальше идёт карточкой подтверждения чата, как любое действие чата.

#### Flow 5: Смена фильтра и обновление по интервалу

**Starts when:** Аня выбирает значение фильтра или у запроса наступает срок интервала, for AC-09.1, AC-09.2

```mermaid
---
title: "Смена фильтра и обновление по интервалу"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes litr_f5web{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f5web 12s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f5web 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f5web 12s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f5web 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_f5web 12s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f5web 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_f5web 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f5web 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f5web 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f5web 12s linear 10.8s infinite}
---
sequenceDiagram
    box apps/web
        participant Filter as фильтр
        participant View as экран приложения
        participant Client as клиент вызовов
    end
    participant Api as apps/api
    alt смена фильтра
        Filter->>View: новое значение переменной
        View->>Client: только зависящий Query, новые аргументы
        Client->>Api: запрос /api/apps/appId/...
        Api-->>Client: данные
        Client-->>View: значение запроса
        View-->>Filter: блок с индикатором, затем данные
    else тик интервала
        View->>Client: тот же Query, те же аргументы
        Client->>Api: запрос /api/apps/appId/...
        Api-->>Client: данные
        Client-->>View: блок обновлён тихо
    end
```

Запросы, которые переменную не читают, при смене фильтра не перечитываются. Когда блок ставит индикатор, а когда обновляется тихо, решает DC-6.

#### Flow 6: Согласие на чужое приложение

**Starts when:** Борис открывает дашборд Ани вкладкой панели или страницей, for AC-14.1, AC-14.2, AC-14.3, AC-13.3

```mermaid
---
title: "Согласие на чужое приложение"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f6web{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f6web{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f6web 9.6s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_f6web 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_f6web 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_f6web 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_f6web 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_f6web 9.6s linear 6s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_f6web 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_f6web 9.6s linear 8.4s infinite}
---
sequenceDiagram
    box apps/web
        participant Host as вкладка или страница
        participant View as экран приложения
    end
    participant Api as apps/api
    Host->>Api: GET /api/library/appId
    Api-->>Host: версия с программой
    Host->>Api: GET /api/apps/appId/consent
    Api-->>Host: version и consented false
    Host->>View: запись с consented false
    Note over View: экран согласия вместо блоков, вызовов данных нет
    alt «Подтвердить»
        View->>Api: POST /api/apps/appId/consent с version
        alt согласие сохранено
            Api-->>View: version и consented true
            Note over View: блоки встают в «Загрузка»
        else отказ или сбой
            Api-->>View: 409 RECORD_VERSION_CONFLICT или ошибка
            Note over View: строка «Не удалось сохранить согласие», кнопки активны
        end
    else «Отклонить»
        Note over View: «Приложение не запущено.», ничего не сохранено
    end
```

Согласие читается один раз на версию: у открытой вкладки новая версия перечитывает запись и согласие на неё и ставит экран заново (KD-6, KD-8). Если автор сохранил версию, а вкладка ещё не перечитала запись, вызов данных отвечает 403 `APP_CONSENT_REQUIRED`: журнал записывает исход, и экран возвращает экран согласия на открытую версию. «Подтвердить» тогда может ответить 409 `RECORD_VERSION_CONFLICT`, пока хост не перечитал запись; сотрудник видит строку ошибки, а перечитанная запись ставит экран согласия на новую версию.

#### Flow 7: Подтверждение отправки из чужого приложения

**Starts when:** Борис нажимает в дашборде Ани кнопку «Объяснить всплеск», for AC-15.1, AC-15.2, AC-15.4, AC-15.5

```mermaid
---
title: "Подтверждение отправки из чужого приложения"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_f7web{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_f7web{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_f7web 8.4s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_f7web 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_f7web 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_f7web 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_f7web 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_f7web 8.4s linear 6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_f7web 8.4s linear 7.2s infinite}
---
sequenceDiagram
    box apps/web
        participant Button as кнопка
        participant Card as карточка отправки
        participant Host as вкладка или страница
    end
    participant Api as apps/api
    Button->>Card: текст сообщения и контекст
    Note over Card: ничего не отправлено, беседа не открыта
    alt «Подтвердить»
        Card->>Host: текст сообщения
        Host->>Api: сообщение в беседу вкладки или в новую беседу
        alt принято
            Api-->>Host: принято или id новой беседы
            Host-->>Card: отправлено
            Note over Card: карточка исчезла, «Отправлено в беседу»
        else отказ
            Api-->>Host: ошибка
            Host-->>Card: отказ
            Note over Card: строка об ошибке, сообщение остаётся
        end
    else «Отклонить»
        Note over Card: карточка исчезла, ничего не отправлено
    end
```

Карточка — состояние экрана приложения и нигде не хранится: перезагрузка, закрытие вкладки и уход со страницы убирают её, ничего не отправив. У действия с несколькими сообщениями карточка встаёт на следующее сообщение после приёма предыдущего, а «Отклонить» останавливает остальные. Путь после «Подтвердить» — Flow 4.

### Contract Definitions

Веб потребляет контракт [design-api.md](./design-api.md#contract-definitions) целиком: маршруты открытого приложения и библиотеки, маршруты согласия `GET` и `POST /api/apps/:appId/consent` с `AppConsentState` и `AppConsentBody`, `tool_result.app`, событие `delta` вида `tool_args`, имена вызовов, тело `AppCallBody` вызова функции и инструмента и код `APP_CONSENT_REQUIRED`. Ниже — что веб сам даёт другим и как ошибки маршрутов видны сотруднику.

- **Адреса `/apps` и `/apps/<id>`** — список «Мои приложения» и страница приложения в оболочке. Неизвестный адрес под `/apps` открывает список. Строят их только функции модуля маршрутов оболочки.
- **Вкладка `app`** — вкладка панели беседы, которая хранится в `localStorage` беседы вместе с другими вкладками ([feed-widgets/design-web.md](../feed-widgets/design-web.md), KD-3). Поля: `appId` — id приложения; `name` — имя на таблетке до чтения приложения. Ключ вкладки — `app:<appId>`: одна вкладка на приложение в беседе.

- **Экран приложения (`AppView`)** — один для вкладки и страницы. Хост даёт ему: `appId`, номер открытой версии, программу и функции версии, `mine`, `consented` (у своего приложения `true`), `onUnavailable` и `toChat` — функцию отправки текста в беседу, которая отвечает отказом, когда сообщение не ушло, и `null` без беседы. Хост `toChat` не меняет: карточку отправки ставит экран. Превью в карточке этот экран не использует и согласия не знает.
- **Отправка из экрана** — функция, которую экран отдаёт контролам вместо `toChat`: принимает сообщение как пару «текст действия, контекст программы» и отвечает, отправлено ли оно. У своего приложения она зовёт `toChat` и бросает при отказе. У чужого — ставит карточку отправки и отвечает после решения сотрудника: «отправлено», если «Подтвердить» принято беседой, «не отправлено» после «Отклонить» и после нового нажатия, которое заменило карточку. Отказ беседы после «Подтвердить» остаётся строкой MC-14 в карточке, а не отказом функции (KD-9).
- **Карточка отправки** — получает имя и источник приложения, обе части сообщения (текст и добавляемый контекст как строку JSON, которую получит беседа) и время нажатия; её тексты — `uxrd.md` MC-20, подписи ответов — каталог `agents.decision`. Показывает части целиком, без усечения.
- **Сохранение согласия** — `POST /api/apps/:appId/consent` с открытым номером версии. Любой отказ или сбой — строка «Не удалось сохранить согласие» (MC-19) над рядом кнопок, согласие не записано; сбой пишется в лог один раз с id приложения, статусом и кодом, 409 `RECORD_VERSION_CONFLICT` — как отказ.

**Состояния блока**

Блок выбирает состояние по исходу своих запросов (`app-block.md`; тексты — `uxrd.md` MC-12).

- `MCP_APP_REFUSED` (409) — «Отказ»: причина `no_access` или `not_read_only`, инструмент — имя из поля `tool` без приставки `mcp__<сервер>__`.
- `APP_FUNCTION_FAILED` (422) с причиной `timeout` или `memory` — «Предел» с `timeoutSeconds`; с другой причиной — «Ошибка» с `text`.
- Результат инструмента с `isError` — «Ошибка», причина — текст результата.
- `RECORD_NOT_FOUND` (404) — флаг «недоступно» журнала: весь экран встаёт в «Недоступно».
- `APP_CONSENT_REQUIRED` (403) — не состояние блока: журнал поднимает флаг «нужно согласие», и экран возвращает на место блоков экран согласия; блок отказом прав его не показывает (KD-8).
- `APP_RECORD_NOT_FOUND` — «Ошибка» с причиной «запись исчезла».
- `MCP_APP_FAILED` с причиной `auth_required` — «Ошибка» с причиной «аккаунт на сервере»; с другой причиной — «сервер не отвечает».
- Блок, чей запрос читает запрос с отказом или ошибкой, показывает состояние этого источника.
- `APP_FUNCTION_NOT_FOUND`, `VALIDATION_FAILED`, сеть и прочие — «Ошибка» с текстом каталога по коду и причине (`uxrd.md` MC-12).
- Успех, где каждое свойство блока из запроса — `null` или пустой список, — «Пусто».
- Блок `Diagram` проверяет источник Mermaid при отрисовке тем же предикатом `isPlainMermaidDiagram` из `contracts`, что и `present`; при отказе рисует состояние «диаграмма не нарисована».

Значение запроса для программы: у вызова MCP — `McpAppToolResult` маршрута как есть, тот же, что получает функция приложения; у функции — `value`; у `store_list` — список записей; у `store_create` и `store_update` — запись; у `store_delete` — `null`. Ошибку записи из формы, отметки или кнопки строки контрол читает из исходов записей журнала и показывает строкой «Не сохранено» с причиной (MC-13).

Имя коллекции, id записи и имя инструмента MCP идут в путь маршрута одним сегментом; `AppPathSegmentSchema` из `contracts` отказывает на `''`, `.` и `..`, которые указали бы запрос на другой маршрут.

Клиент вызовов пишет каждый неудачный вызов в лог один раз — id приложения, имя вызова, статус и код. Ожидаемые отказы (`MCP_APP_REFUSED`, `RECORD_NOT_FOUND`, `APP_RECORD_NOT_FOUND`, `APP_FUNCTION_NOT_FOUND`, `APP_CONSENT_REQUIRED`, `VALIDATION_FAILED`) пишутся как отказ, предупреждением, остальные — ошибкой.

### State Transitions and Invariants

Состояния карточки и переходы между ними задаёт `uxrd.md` (диаграмма «Состояния карточки приложения»). Веб выводит состояние из группы сборки и из хода:

| Ход | Последний итог группы | Состояние карточки | «Открыть» |
|---|---|---|---|
| идёт | нет итога | «Собирает…» с превью | только если id известен |
| идёт | последний вызов отвечен отказом или ошибкой | «Исправляет ошибки…» с превью | только если id известен |
| любой | успех | «Приложение · версия N» или «Изменено · версия N» по инструменту успеха | да |
| кончился | последний вызов отвечен отказом или ошибкой | «не сохранено»: правка — с версией из `libraryIndex`, сборка — «не собрано» | у правки |
| кончился | нет итога (ход остановлен) | «Сборка остановлена»; у правки — «Правка остановлена · открыта версия N» | у правки |
| любой | успех, а дополнительное чтение списка для этого id (`refreshMissing`) кончилось и записи не нашло | «Недоступно» | да, вкладка говорит MC-8 |

До конца дополнительного чтения индекс отвечает «неизвестно», и карточка показывает состояние группы.

**Экран согласия** (`uxrd.md` AB-11) выводится из `consented` записи и ответов экрана:

| Состояние | Переход | Что вызвано |
|---|---|---|
| нет экрана | у своего приложения; у чужого с `consented` истинным | вызовы данных идут по правилам блока |
| ждёт | `consented` ложно; вызов отвечен 403 `APP_CONSENT_REQUIRED`; хост поставил новую версию | ни одного вызова данных |
| сохраняется | «Подтвердить» | `POST /consent`; обе кнопки неактивны |
| ошибка | сохранение не удалось | строка ошибки, кнопки активны |
| отклонено | «Отклонить» | ничего; в ряду одна «Подтвердить» |
| согласие дано | ответ `POST /consent` | тело монтируется заново, блоки в «Загрузка» |

**Карточка отправки** (`uxrd.md` AB-12) — состояние экрана, одно на экран:

| Состояние | Переход | Что вызвано |
|---|---|---|
| нет карточки | у своего приложения; после решения | сообщение у своего уходит сразу |
| ждёт | нажатие кнопки в беседу у чужого приложения; новое нажатие заменяет карточку | ничего не отправлено |
| отправка | «Подтвердить» | `toChat` хоста; кнопки неактивны |
| ошибка | `toChat` отказал | строка MC-14, сообщение остаётся, повтор — «Подтвердить» |
| решено | `toChat` принял; «Отклонить»; замена | карточка исчезает |

**Invariants**

1. Карточка никогда не держит своей копии приложения: «Открыть» любой карточки открывает действующую версию по id.
2. Экран приложения рисует одну версию: смена версии в `libraryIndex` пересоздаёт `Renderer`, и данные, фильтры и формы прежней версии не переходят в новую.
3. Превью и закрытый экран не делают ни одного вызова данных.
4. Пока экран согласия показан, тело экрана не смонтировано: приложение чужого автора не делает ни одного вызова данных без согласия смотрящего на открытую версию.
5. Сообщение чужого приложения не уходит из браузера раньше «Подтвердить»; текст, который показала карточка, — тот, что уходит. Ожидающая отправка и согласие нигде не хранятся: ни в `localStorage`, ни в сторе оболочки.

## Security Considerations

- **Authentication & Authorization**: новых точек входа нет. Согласие смотрящего проверяет сервер на каждом вызове функции и инструмента ([design-api.md](./design-api.md), KD-8); экран согласия не защита, а способ получить согласие: без него вызов всё равно отвечает 403 `APP_CONSENT_REQUIRED`. Видимость приложения, права на инструменты и запрет изменяющих вызовов проверяет `apps/api` на каждом вызове ([design-api.md](./design-api.md), Security Considerations); веб только показывает отказ. Действия владельца на странице и в строке («Поделиться», «Доработать в чате», «Удалить») веб прячет по `mine`, удаление — ещё и по `canDelete`, а право проверяет API.
- **Input Validation**: программа рисуется только компонентами набора: своего HTML и JavaScript у неё нет (PRD Won't Have), а тексты программы React выводит как текст. Ответы маршрутов разбираются схемами `contracts` в `apiRequest`; источник диаграммы блока `Diagram` проверяется при отрисовке (Contract Definitions). Действие `@OpenUrl` правила программы не называют, и веб его не выполняет. Текст сообщения и контекст в карточке отправки — тоже текст: React выводит его как есть, с сохранёнными переносами, без усечения, и сотрудник подтверждает то, что прочитал.
- **Sensitive Data Handling**: в `localStorage` лежат только id и имя приложения; согласие и ожидающее сообщение в браузере не хранятся. Данные блоков живут в памяти открытого экрана; в лог идут id приложения, имя вызова, статус и код, без аргументов и данных.

## Risks and Mitigation

- **Связка набора компонентов с `Renderer` зависит от поведения `react-lang`** — высокий: неверная связка рисует пустой экран у верной программы. Документация `react-lang` 1.3.0 описывает `Renderer`, поставщика вызовов, источники данных запросов, ошибки с именем строки и повтор ([react-lang API](https://github.com/thesysdev/openui/blob/1.3.0/docs/content/docs/api-reference/react-lang.mdx), [язык, запросы](https://github.com/thesysdev/openui/blob/1.3.0/spec/language.md)). Версия закреплена точно, поэтому обновление пакета — осознанное действие; исход запроса блок берёт из журнала вызовов, а не из ошибки рендерера (KD-5).
- **«Повторить» повторяет все отказавшие запросы экрана** — низкий: повтор `Renderer` общий на экран, поэтому повторяется и запрос с отказом в правах и пишет в аудит ещё одну запись.
- **Согласие читается раз на версию, а версия может смениться раньше записи** — низкий: если автор сохранил новую версию, вызов отвечает 403 `APP_CONSENT_REQUIRED` и экран возвращает экран согласия на открытую версию; «Подтвердить» до перечитывания записи отвечает 409, сотрудник видит строку ошибки, а перечитанная запись ставит экран согласия на новую версию (Flow 6).
- **Пустая беседа после отказа первого сообщения со страницы** — низкий: для PoC принято, сотрудник видит ошибку под кнопкой (MC-14) и удаляет беседу сам.
## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-13 | Initial version |
| 1.1 | 2026-12-13 | Состояния карточки: успех во время хода, остановленный ход, «Недоступно» после перечитанного списка; Flow 5 смены фильтра и интервала; состояние блока после отказа источника; общие схемы `blockProps` и `fieldSettings`; чтение действующей программы карточкой на C3; ссылки на `uxrd.md` AB-07 и AB-08 вместо пересказа; формулировки KD-4 и термина «Черновик хода» описывают только текущее поведение |
| 1.2 | 2026-12-13 | Приведён к построенному: журнал вызовов экрана вместо запасного пути в Risks (KD-5, Terms, Building-block Inventory); причины блока «запись исчезла» и «аккаунт на сервере», отказы в логе как отказ; строка и действия владельца в `apps` (KD-2); любой отвеченный отказ или ошибка последнего вызова даёт «Исправляет ошибки…» и «не сохранено»; «Недоступно» после дополнительного чтения списка; проверка источника блока `Diagram`; `AppPathSegmentSchema`; общая `startThread` (KD-7); замена модуля `@openuidev/devtools` в Constraints |
| 1.3 | 2026-12-13 | Согласие смотрящего и подтверждение отправки из чужого приложения (PRD 2.4, FR-14, FR-15; `uxrd.md` KD-8, KD-9, AB-11, AB-12): KD-8 — согласие читает `AppRead`, экран согласия на месте блоков и без `Renderer`; KD-9 — карточка отправки из частей карточки решения, ожидающее сообщение в экране; C3 «чужое приложение», Flow 6 и Flow 7, исход `consent_required`, состояния и инварианты, MC-19 и MC-20 |
| 1.4 | 2026-12-21 | Вызовы функции и инструмента — POST с аргументами в теле JSON вместо параметров адреса (KD-5, Flow 2, Flow 5, Contract Definitions) |
