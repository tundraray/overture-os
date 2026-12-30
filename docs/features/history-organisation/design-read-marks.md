# История бесед: отметка «прочитано» вручную, выбор бесед, новое название — дизайн части `read-marks`

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-server.md#contract-definitions](./design-server.md#contract-definitions), [design-web.md#contract-definitions](./design-web.md#contract-definitions)

## Snapshot

**Overview.** Список бесед показывает у беседы «новый ответ» или «сбой», пока сотрудник её не открыл или не отметил сам. В меню строки есть «Отметить прочитанным» и «Отметить непрочитанным», выбор нескольких строк с панелью действий над ними и пункт «Обновить название», который заново придумывает название беседы по последним сообщениям сотрудника. Оба пункта — «Отметить прочитанным» и «Отметить непрочитанным» — двигают ту же отметку «прочитано до», которую ставит открытие беседы: первый — маршрутом `PUT /seen`, второй — маршрутом `PUT /unread`, который ставит её перед последним ответом главного агента. Архив, удаление и отметка выбранных бесед — то же действие меню, выполненное для каждой выбранной беседы; новых операций на сервере у них нет. Сообщение в выбранные беседы добавляет на панель часть `multi-send` ([design-multi-send.md](./design-multi-send.md)). Название сервер строит тем же вызовом модели, что и первое название беседы, и отвечает новым названием сразу. Название, которое сотрудник ввёл сам, Overture OS не меняет: ручное переименование ставит у корня беседы признак, и по нему сервер не пишет название модели, а меню не предлагает «Обновить название».

- **Не меняется**: правило состояния строки списка; архив, удаление и уведомление «Вернуть» для одной беседы. Схема базы получает одну колонку — признак ручного названия.
- **Главный риск**: `PUT /seen` шлёт живое событие на каждый новый ответ в открытой беседе ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: «Отметить прочитанным» — существующий маршрут `PUT /api/threads/:threadId/seen` с телом без номера

Открытие беседы ставит отметку «прочитано до»: веб шлёт `PUT /seen` с номером последней показанной записи, а сервер поднимает отметку и не даёт ей уменьшиться (improvements design-server KD-7). Из меню строки веб номера последней записи не знает: строка списка его не несёт. Поэтому поле `throughSeq` тела необязательно, и тело без него ставит отметку на последнюю запись истории корня. Состояние строки после этого снимается тем же правилом, что после открытия: и «новый ответ», и «сбой» (AC-15.1).

#### KD-2: «Отметить непрочитанным» — новый маршрут `PUT /api/threads/:threadId/unread`; сервер сам ставит отметку перед последним ответом главного агента и никогда не поднимает её

Отметку надо сдвинуть назад, а `PUT /seen` по своему правилу её только поднимает. Это правило защищает от запросов, пришедших не по порядку, пока беседа открыта, и его нельзя ослабить. Поэтому у сдвига назад свой маршрут. Номер ответа находит сервер: последний ответ главного агента — та же запись, по которой список выводит «новый ответ» (последняя запись `model_answer` корня без вызовов инструментов). Отметка становится номером перед этим ответом, но не выше прежней. Поэтому непрочитанные раньше ответы прочитанными не становятся. Тело `PUT /seen` с номером ниже отметки отвергнуто по той же причине, что и ослабление правила; номер ответа к тому же есть только у сервера.

Открытая потом беседа ставит разделитель перед этим ответом без изменений в вебе: лента берёт непрочитанный промежуток из `seenThroughSeq` истории при открытии (AC-15.2, improvements AC-11.2).

#### KD-3: Оба маршрута отметки шлют живое событие `summary` беседы; так изменение видят остальные устройства сотрудника

AC-15.1 и AC-15.2 требуют смены метки на всех устройствах сотрудника. Оба маршрута отметки шлют `summary` в транзакции записи, как место и архив беседы (design-server KD-4), и списки перечитывают первую страницу, как на любое `summary` (design-web KD-1). Новый вид события отвергнут: реакция на него была бы той же — перечитать список и сводку открытой беседы. `PUT /seen` шлёт событие и тогда, когда его зовёт открытая беседа: это одно лишнее чтение первой страницы на новый ответ в открытой беседе, а отдельный признак «ручная отметка» в теле был бы флагом, который переключает поведение маршрута.

#### KD-4: Строка списка получает признак `answered` — главный агент в беседе уже отвечал

«Отметить непрочитанным» есть в меню, только когда главный агент уже отвечал (AC-15.2, AC-15.3). Строка без метки состояния значит «прочитана и ничего не делает» и не отличает прочитанный ответ от беседы, где ответа ещё нет. Список уже читает номер последнего ответа корня, чтобы вывести состояние, поэтому признак берётся из того же чтения без нового запроса. Сервер на `PUT /unread` в беседе без ответа отметку не меняет и отвечает 204: веб такой запрос не шлёт, а отдельный код ошибки никто бы не обработал.

#### KD-5: Новое название — синхронный `POST /api/threads/:threadId/title`; сервер строит его тем же вызовом модели, что и первое название, по последним пяти сообщениям сотрудника, и пишет его, только если название не ручное

Первое название беседы строит `TitleService` в фоне после первого сообщения, и путь этот без ответа: веб ждёт название опросом. Для пункта меню сотрудник ждёт результат сразу, поэтому у `TitleService` есть второй путь, который ждёт ответ модели и отдаёт название или ошибку. Оба пути зовут модель с одной системной инструкцией и одной функцией очистки ответа. Инструкция говорит о сообщениях сотрудника, а не только о первом: первое название — тот же случай с одним сообщением. Источник — последние пять сообщений сотрудника в истории корня, от старых к новым, в общем пределе текста; не влезает в предел самое старое. Если ни в одном из них нет текста, название — имена файлов последнего сообщения с файлами, как у первого сообщения из одних файлов.

Ручное название отличает признак корня `title_set_by_hand` ([Data Model](#data-model)). Его ставит только ручное переименование `PATCH /api/threads/:threadId`; названия от модели — первое и новое — признак не трогают, поэтому название от «Обновить название» остаётся не ручным (AC-16.7). Новое название пишет `ControlOperations.retitleRoot` в одной транзакции с `summary` и временем активности, как переименование. Запись условная: она меняет название, только пока признак не стоит. Поэтому переименование, которое сотрудник сделал, пока модель строила название, остаётся, и маршрут отвечает 409 `TITLE_SET_BY_HAND` (AC-16.8). Тем же кодом маршрут отклоняет беседу с ручным названием ещё до вызова модели (AC-16.5), а меню строки по признаку `titleSetByHand` пункт не показывает (AC-16.4). Запись «только в пустое название», как у первого названия, для пункта не подходит: он нужен затем, чтобы заменить название.

Фоновое первое название пишет только в пустое название. Ручное переименование пустого названия не оставляет, поэтому первое название его не заменяет (AC-16.6).

#### KD-6: Выбор строк — состояние списка бесед; Ctrl/⌘-щелчок и Shift-щелчок по строке выбирают её вместо перехода

Выбор видят только строки списка и панель выбора, и они уже живут внутри `ThreadHistoryList`. Поэтому выбор — состояние этого компонента: id выбранных строк и последняя выбранная строка как начало промежутка. Стор оболочки отвергнут: ни палитра, ни другой экран выбор не читают. Строка — ссылка `next/link`, и Ctrl/⌘-щелчок браузер открыл бы новой вкладкой; щелчок с Ctrl/⌘ или Shift по строке отменяет переход и меняет выбор. Ctrl/⌘ переключает строку, а Shift добавляет все строки от последней выбранной до этой в порядке функции групп (design-web KD-1) — в том порядке, который сотрудник видит на экране. Пункт «Выбрать» в меню строки работает как Ctrl/⌘-щелчок и даёт выбор с клавиатуры и на сенсорном экране.

#### KD-7: Архив, удаление и отметка выбранных — действие меню для каждой выбранной беседы, все запросы сразу; одно уведомление или одно подтверждение на всё действие

PRD не даёт выбору своих операций на сервере (PRD, Constraints). Архив идёт путём одной беседы — обновлением `custom` строки, которое прячет строку и шлёт `PUT /archived` (design-web KD-2), удаление — удалением строки, отметки — маршрутами KD-1 и KD-2. Веб ждёт, пока ответят все запросы, и показывает один итог: при архиве одно уведомление с числом бесед и «Вернуть», при сбоях одно уведомление с числом бесед, которые не изменились. «Вернуть» шлёт `PUT /archived` с `false` для каждой беседы, которую архив принял, и один раз перечитывает первую страницу, как возврат одной беседы. Отметки применяются только к строкам, у которых этот пункт есть в меню; правило «какие пункты отметки есть у строки» — одна чистая функция для меню и панели (AC-15.7). Пакетный маршрут на сервере отвергнут: он повторил бы три правила одной беседы ради списка в несколько строк.

## Terms

- **Отметка «прочитано до»**, **выбор бесед**, **панель выбора**, **ручное название** — как в [PRD, Terms](./prd.md#terms). В коде отметка — `seenThroughSeq`.
- **Главный агент** — агент корня беседы, тот, с кем сотрудник говорит в главном чате; его ответ — запись истории корня `model_answer` без вызовов инструментов.
- **Живое событие `summary`** и **первая страница** списка — как в [design-web, Terms](./design-web.md#terms).
- **Функция групп** — чистая функция веба, которая собирает группы списка и их порядок (design-web KD-1).
- **Пункт отметки** — «Отметить прочитанным» или «Отметить непрочитанным» в меню строки.

## Part

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (текст интерфейса через клиентский слой next-intl)

**Out of scope**

- Правило состояния строки (improvements design-server KD-7) и ход ленты при открытии беседы, включая разделитель «Новые».
- Выбор на экране архива и в результатах поиска, закрепление и перенос нескольких бесед сразу (PRD, Won't Have).
- Палитра команд и горячие клавиши новых действий не получают; Esc выбор не снимает — снимает его «Отменить выбор» на панели (AC-15.8).
- Фоновое первое название беседы после первого сообщения; его инструкция общая с «Обновить название» (KD-5).
- Список, где загружены страницы после первой, получает новые метки и новое название другого устройства только при следующем чтении первой страницы, как место и архив (design-web KD-1).

**Constraints**

- **Одна новая колонка, без новых таблиц.** Отметка — существующая колонка `seen_through_seq` корня `conversations`, название — существующая колонка названия; новая только колонка признака ручного названия ([Data Model](#data-model)). Новое в контракте — маршрут `PUT /unread`, маршрут `POST /title`, необязательный номер в теле `PUT /seen` и признаки строки `answered` и `titleSetByHand`.
- **Ctrl/⌘-щелчок выбирает, а не открывает новую вкладку** (PRD, Constraints). Беседу в новой вкладке открывает ссылка на беседу (FR-12) и щелчок колесом мыши, которого часть не трогает.
- **Чужая беседа отвечает как несуществующая** (NFR-01). Новые маршруты ищут беседу вместе с владельцем, как `PUT /seen`.
- **360 px** (NFR-05). Панель выбора умещает число выбранных и шесть кнопок-значков с подписью во всплывающей подсказке и в `aria-label`; шестая — «Отправить сообщение» ([design-multi-send.md](./design-multi-send.md)), а в узком сайдбаре кнопки встают под числом (UXRD, HO-16); пункт «Выбрать» даёт выбор без клавиатуры.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Отметка в `ConversationsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | `markSeen` без номера ставит отметку на последнюю запись; новый запрос ставит её перед последним ответом (KD-2) |
| `ConversationsService`: отметки | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | обе отметки пишутся вместе с событием `summary` в одной транзакции (KD-3) |
| Название в `ConversationsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | переименование ставит признак ручного названия; новая запись названия модели проходит, только пока признака нет (KD-5) |
| `TitleService` | [outbound-call.md](../../code-system/patterns/outbound-call.md) | extended | путь с ожиданием ответа над последними сообщениями; исход — название или ошибка вызывающему; одна инструкция и одна очистка ответа на оба пути (KD-5) |
| Строка списка `ThreadListItem` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | `answered` из того же чтения, что состояние (KD-4); `titleSetByHand` из корня |
| Операции `threadsApiClient` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | `markSeen` без номера, отметка «непрочитано», новое название |
| Пункты отметки строки | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | одна чистая функция из состояния строки, `answered` и открытой беседы; её зовут меню и панель выбора (KD-7) |
| Выбор строк в `ThreadHistoryList` | — | new | выбора бесед в вебе нет; ближайшее — набор отмеченных строк в окне моделей провайдера, тоже локальное состояние компонента, и выбор строится так же (KD-6) |
| Панель выбора | — | new | смотрели панель сохранения настроек администратора: она про несохранённую форму, а не про набор строк; панель — новый компонент сайдбара |
| Тексты | [interface-text.md](../../code-system/patterns/interface-text.md) | reused | ключи en и ru в `shell.thread` |
| Лог операций | [logging.md](../../code-system/patterns/logging.md) | reused | id беседы, число выбранных, исход, длительность вызова модели; без текста сообщений и названий |

## Acceptance Criteria

Критерии DC-n — критерии этого дизайна.

### FR-15: Отметка «прочитано» вручную и действия над несколькими беседами

- From the PRD: AC-15.1, AC-15.2, AC-15.3, AC-15.4, AC-15.5, AC-15.6, AC-15.7, AC-15.8, AC-15.9
- «Отметить непрочитанным» не делает прочитанными ответы, которые были непрочитаны до него: отметка не поднимается (DC-1).
- Когда часть запросов архива, удаления или отметки выбранных отказала, эти беседы остаются как были, остальные изменены, а одно уведомление называет число бесед, которые не изменились (DC-2).
- Ctrl/⌘-щелчок и Shift-щелчок по строке не открывают беседу ни в этой вкладке, ни в новой (DC-3).
- Отметка другого сотрудника, даже администратора, на чужую беседу отвечает 404 `THREAD_NOT_FOUND`, и отметка хозяина не меняется (DC-4, NFR-01).

### FR-16: Новое название беседы по последним сообщениям

- From the PRD: AC-16.1, AC-16.2, AC-16.3, AC-16.4, AC-16.5, AC-16.6, AC-16.7, AC-16.8

## Design

### Architecture (C1–C4)

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — отметка и новое название"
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
    @keyframes lit_rmc2{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_rmc2{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник выбирает<br/>пункт меню или панели"])
    subgraph product["Overture OS"]
        web["web<br/>меню, выбор, панель"]
        next["сервер Next<br/>пересылает /api"]
        api["api<br/>отметка и название"]
        db[("Postgres<br/>корень conversations")]
    end
    model(["провайдер модели"])
    entry --> web
    web e1@-->|"PUT, POST"| next
    next e2@-->|"запрос"| api
    api e3@-->|"сообщения сотрудника"| model
    model e4@-->|"название"| api
    api e5@-->|"отметка, название"| db
    api e6@-->|"живое summary"| next
    next e7@-->|"перечитать список"| web
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc2 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc2 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc2 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc2 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc2 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_rmc2 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_rmc2 8.4s linear 7.2s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class web,api,db changed
    class next,model unchanged
    class product boundary
```

Провайдера модели зовёт только новое название; отметки идут от `api` сразу в базу. Живое событие идёт потоком событий сотрудника, и по нему списки всех его устройств перечитывают первую страницу.

#### C3 · Components: api

**api — отметка «прочитано» или «непрочитано»**

```mermaid
---
title: "C3 · Components — api, отметка беседы"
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
    @keyframes lit_rmc3a{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ PUT seen или PUT unread"])
    subgraph api["api"]
        ctl["1 · ThreadsController<br/>тело и сотрудник"]
        svc["2 · ConversationsService<br/>транзакция"]
        repo["3 · ConversationsRepository<br/>отметка своего корня"]
        signal["4 · сигнал беседы<br/>summary"]
    end
    db[("Postgres<br/>conversations, messages")]
    entry --> ctl
    ctl e1@-->|"беседа, номер"| svc
    svc e2@-->|"сдвинуть отметку"| repo
    repo e3@-->|"seen_through_seq"| db
    svc e4@-->|"summary"| signal
    signal e5@-->|"в той же транзакции"| db
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3a 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3a 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3a 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3a 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3a 6s linear 4.8s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class ctl,svc,repo changed
    class signal,db unchanged
    class api boundary
```

- `ThreadsController` берёт сотрудника из сеанса и для `PUT /seen` проверяет тело схемой `MarkSeenRequestSchema`, где номер необязателен.
- `ConversationsRepository` ищет корень вместе с владельцем и живым деревом, как `markSeen`, поэтому чужая и удалённая беседа дают «не найдена». Для «прочитано» отметка поднимается до присланного номера или, без номера, до последней записи. Для «непрочитано» запрос находит последний ответ главного агента в истории корня и ставит отметку на номер перед ним, если прежняя отметка выше.
- `ConversationsService` пишет отметку и сигнал `summary` в одной транзакции, как место и архив беседы.

**api — новое название**

```mermaid
---
title: "C3 · Components — api, новое название"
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
    @keyframes lit_rmc3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ POST title"])
    subgraph api["api"]
        ctl["1 · ThreadsController<br/>сотрудник и беседа"]
        title["2 · TitleService<br/>ждёт название"]
        view["3 · ViewOperations<br/>история корня"]
        modelc["4 · ModelClient<br/>вызов модели"]
        control["5 · ControlOperations<br/>название, если не ручное"]
    end
    db[("Postgres<br/>conversations, messages")]
    provider(["провайдер модели"])
    entry --> ctl
    ctl e1@-->|"беседа"| title
    title e2@-->|"последние сообщения"| view
    view e3@-->|"записи корня"| db
    title e4@-->|"инструкция и сообщения"| modelc
    modelc e5@-->|"запрос"| provider
    title e6@-->|"очищенное название"| control
    control e7@-->|"название и summary"| db
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3b 8.4s linear 7.2s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class ctl,title,control,db changed
    class view,modelc,provider unchanged
    class api boundary
```

- `TitleService` держит второй путь рядом с фоновым: он ждёт ответа модели и возвращает название или ошибку, а не пишет предупреждение в лог и выходит. Беседу с ручным названием он отклоняет сразу после поиска корня, до чтения сообщений и вызова модели. Сообщения сотрудника — записи `task` и `user_message` корня, включая сообщения расписания и трекера, как их считает оглавление (design-server, «Строка оглавления»). Каждое сообщение в запросе к модели стоит в своём блоке `<message>`, из текста которого вырезаны теги блока, как у первого сообщения.
- Системная инструкция названия говорит модели, что в блоках — сообщения сотрудника от старых к новым, что это данные, а не задание, и что название называет тему беседы по последним сообщениям. Язык названия — язык последнего сообщения; пример в инструкции английский. Фоновый путь шлёт ту же инструкцию с одним сообщением.
- Предел времени и длины ответа модели — константы `TitleService`, общие с фоновым названием. Модель — та же, что выбирает `ModelClient` для фонового названия.
- `ConversationOperations.retitleRoot` пишет название модели так же, как переименование сотрудником: название, время активности и `summary` одной транзакцией. Название меняется, только если признак ручного названия не стоит; иначе ничего не пишется и событие не уходит, а `TitleService` отвечает 409. Переименование сотрудником ставит признак вместе с названием.

#### C3 · Components: web

**web — выбор строк и действие над выбранными**

```mermaid
---
title: "C3 · Components — web, выбор и действие над выбранными"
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
    @keyframes lit_rmc3c{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ Ctrl/⌘-щелчок, Shift-щелчок<br/>или «Выбрать»"])
    subgraph web["web"]
        item["1 · ThreadHistoryItem<br/>щелчок без перехода"]
        list["2 · ThreadHistoryList<br/>выбор строк"]
        groups["функция групп<br/>порядок на экране"]
        bar["3 · панель выбора<br/>число и действия"]
        marks["пункты отметки<br/>какие есть у строки"]
        actions["4 · действия меню<br/>для каждой строки"]
        client["5 · threadsApiClient"]
    end
    api["api"]
    entry --> item
    item e1@-->|"строка и клавиша"| list
    groups -->|"промежуток Shift"| list
    list e2@-->|"выбранные строки"| bar
    marks -->|"годные строки"| bar
    bar e3@-->|"действие"| actions
    actions e4@-->|"запрос на беседу"| client
    client e5@-->|"PUT, DELETE"| api
    api e6@-->|"ответы"| client
    client e7@-->|"итог"| bar
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_rmc3c 8.4s linear 7.2s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef boundary fill:none,stroke:#4b5563,stroke-width:1px,stroke-dasharray:5 5
    class entry entry
    class item,list,actions,client changed
    class bar,marks new
    class groups,api unchanged
    class web boundary
```

- `ThreadHistoryItem` при щелчке с Ctrl, ⌘ или Shift отменяет переход ссылки и сообщает списку строку и клавишу. Выбранная строка — вид Checked (chat-shell UXRD, SB-06): заливка `--state-checked`, галочка, скрытое «, выбрана» в имени ссылки; `aria-selected` не ставится. В её меню вместо «Выбрать» стоит «Снять выбор». Меню строки получает пункты отметки из чистой функции и пункт «Обновить название» у беседы, которая уже есть на сервере и название которой не ручное (`titleSetByHand` строки).
- `ThreadHistoryList` держит выбор: id выбранных строк и начало промежутка для Shift. Строки, которых больше нет в списке — удалённые или ушедшие в архив на другом устройстве, — из выбора выпадают при следующей отрисовке. Обычный щелчок по строке открывает беседу и выбор не трогает.
- Чистая функция пунктов отметки решает по строке, есть ли у неё «Отметить прочитанным» (метка «новый ответ» или «сбой», беседа не открыта на экране) и «Отметить непрочитанным» (меток нет, `answered`, беседа не открыта). Меню показывает эти пункты, а панель применяет отметку только к годным строкам и выключает кнопку, если годных нет.
- Панель выбора стоит в сайдбаре над списком, пока выбрана хотя бы одна строка. Архив, удаление и отметки выполняются для всех выбранных строк сразу; пока они идут, кнопки панели заняты. После итога выбор снимается. После архива или удаления выбранных фокус переходит на ссылку первой строки, оставшейся после убранных, а если среди убранных была открытая беседа — в поле ввода сообщения.

### Runtime Flows

#### Flow 1: отметка из меню строки, другое устройство видит её

**Starts when:** сотрудник выбирает пункт отметки в меню строки, for AC-15.1, AC-15.2

```mermaid
---
title: "Flow 1 · Отметка беседы из меню"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_rmf1{0%,10%{stroke:#991b1b;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_rmf1{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_rmf1 10.8s linear 0.0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_rmf1 10.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_rmf1 10.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_rmf1 10.8s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_rmf1 10.8s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_rmf1 10.8s linear 6.0s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_rmf1 10.8s linear 7.2s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_rmf1 10.8s linear 8.4s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_rmf1 10.8s linear 9.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant UI as меню строки
        participant L as списки всех устройств
    end
    participant API as api
    participant DB@{ "type": "database" } as Postgres
    E->>UI: пункт отметки
    alt «Отметить непрочитанным»
        UI->>API: PUT /api/threads/:threadId/unread
        Note over API,DB: отметка перед последним ответом, не выше прежней, и summary
        API-->>UI: 204
    else «Отметить прочитанным»
        UI->>API: PUT /api/threads/:threadId/seen без throughSeq
        Note over API,DB: отметка на последней записи корня и summary
        API-->>UI: 204
    end
    API->>L: живое summary
    L->>API: GET /api/threads
    API-->>L: строка с новым state
    L->>E: «новый ответ» или строка без метки
```

Отметка хранится в корне беседы, и событие уходит в той же транзакции, поэтому список, перечитанный по событию, уже видит новое состояние. Отказ маршрута оставляет строку прежней и показывает уведомление «Не удалось отметить беседу».

#### Flow 2: архив выбранных бесед и «Вернуть»

**Starts when:** сотрудник выбирает «Архивировать» на панели выбора, for AC-15.5

```mermaid
---
title: "Flow 2 · Выбранные беседы уходят в архив и возвращаются"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_rmf2{0%,6.43%{stroke:#991b1b;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_rmf2{0%,6.43%{stroke:#1d4ed8;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_rmf2 16.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_rmf2 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_rmf2 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_rmf2 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_rmf2 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_rmf2 16.8s linear 6.0s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_rmf2 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_rmf2 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_rmf2 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_rmf2 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_rmf2 16.8s linear 12.0s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:litr_rmf2 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_rmf2 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:litr_rmf2 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant Bar as панель выбора
        participant Lib as список assistant-ui
    end
    participant API as api
    participant DB@{ "type": "database" } as Postgres
    E->>Bar: «Архивировать», выбрано 5
    Bar->>Lib: updateCustom каждой строки с archivedAt
    Lib->>API: PUT /api/threads/:threadId/archived на каждую, archived true
    Note over API,DB: время архивации у каждой беседы, summary
    API-->>Lib: 204 на каждую
    Lib-->>Bar: все пять приняты
    Bar-->>E: одно уведомление с «Вернуть», выбор снят
    E->>Bar: «Вернуть»
    Bar->>API: PUT /api/threads/:threadId/archived на каждую, archived false
    Note over API,DB: время архивации снято, место прежнее
    API-->>Bar: 204 на каждую
    Bar->>Lib: перечитать первую страницу
    Lib->>API: GET /api/threads
    API-->>Lib: беседы на прежних местах
    Lib-->>Bar: строки снова в списке
    Bar-->>E: фокус на ссылке первой вернувшейся строки
```

Архив и возврат каждой беседы — те же записи, что у одной беседы (design-server, `PUT /api/threads/:threadId/archived`). Беседа, которую сервер не архивировал, возвращается в список силами библиотеки, как при отказе для одной беседы, а уведомление тогда называет и число бесед в архиве, и число тех, что не ушли. «Вернуть» возвращает только принятые беседы. Отметки и удаление выбранных идут тем же путём: запрос на каждую беседу, один итог; удаление начинается с одного подтверждения с числом бесед.

#### Flow 3: новое название беседы

**Starts when:** сотрудник выбирает «Обновить название» в меню строки, for AC-16.1, AC-16.2, AC-16.5, AC-16.8

```mermaid
---
title: "Flow 3 · Новое название по последним сообщениям"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_rmf3{0%,6.43%{stroke:#991b1b;stroke-width:6px}7.14%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_rmf3 16.8s linear 0.0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_rmf3 16.8s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_rmf3 16.8s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_rmf3 16.8s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_rmf3 16.8s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_rmf3 16.8s linear 6.0s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_rmf3 16.8s linear 7.2s infinite}
    .messageLine0[data-id='i13'],.messageLine1[data-id='i13']{animation:lit_rmf3 16.8s linear 8.4s infinite}
    .messageLine0[data-id='i15'],.messageLine1[data-id='i15']{animation:lit_rmf3 16.8s linear 9.6s infinite}
    .messageLine0[data-id='i17'],.messageLine1[data-id='i17']{animation:lit_rmf3 16.8s linear 10.8s infinite}
    .messageLine0[data-id='i18'],.messageLine1[data-id='i18']{animation:lit_rmf3 16.8s linear 12.0s infinite}
    .messageLine0[data-id='i20'],.messageLine1[data-id='i20']{animation:lit_rmf3 16.8s linear 13.2s infinite}
    .messageLine0[data-id='i21'],.messageLine1[data-id='i21']{animation:lit_rmf3 16.8s linear 14.4s infinite}
    .messageLine0[data-id='i22'],.messageLine1[data-id='i22']{animation:lit_rmf3 16.8s linear 15.6s infinite}
---
sequenceDiagram
    actor E as сотрудник
    box web
        participant UI as меню строки
    end
    participant API as api
    participant DB@{ "type": "database" } as Postgres
    participant M as провайдер модели
    E->>UI: «Обновить название»
    UI->>API: POST /api/threads/:threadId/title
    Note over API,DB: корень беседы и признак ручного названия
    alt название ручное
        API-->>UI: 409 TITLE_SET_BY_HAND
        UI-->>E: уведомление, ручное название осталось
    else название не ручное
        Note over API,DB: последние пять сообщений сотрудника из истории корня
        API->>M: инструкция названия и сообщения
        alt название получено
            M-->>API: название
            Note over API,DB: название, время активности и summary, только пока признака нет
            API-->>UI: 200, сводка беседы
            UI-->>E: новое название в строке и в шапке
        else сотрудник переименовал беседу, пока ждали модель
            M-->>API: название
            Note over API,DB: признак уже стоит, запись не прошла
            API-->>UI: 409 TITLE_SET_BY_HAND
            UI-->>E: уведомление, ручное название осталось
        else сбой, время вышло или ответ пустой
            M-->>API: сбой или пустой ответ
            API-->>UI: 502 TITLE_NOT_GENERATED
            UI-->>E: уведомление, название прежнее
        end
    end
```

Пока ответа нет, веб показывает уведомление «Обновляю название…», и успех его закрывает, а любая ошибка заменяет текстом «Не удалось обновить название». Новое название строка получает тем же путём, что любое изменение сводки, — живым `summary`; шапка открытой беседы перечитывает сводку по тому же событию. Модель, которая не настроена, даёт ту же ошибку без вызова провайдера; причина идёт в лог. Название записывается одним условным обновлением корня, поэтому ручное переименование между проверкой признака и записью не теряется (AC-16.8).

### Contract Definitions

Маршруты — `apps/api` под `/api`, под входом сотрудника ([auth-boundary.md](../../code-system/patterns/auth-boundary.md)). Чужая, удалённая, несуществующая беседа и id не в форме uuid отвечают 404 `THREAD_NOT_FOUND`, как у остальных маршрутов беседы (design-server, Contract Definitions).

- **`PUT /api/threads/:threadId/seen`** — тело `{ throughSeq }`, `throughSeq` необязателен: без него отметка встаёт на последнюю запись истории корня. Отметка не уменьшается, а номер больше последней записи становится номером последней записи. Возвращает 204 и шлёт `summary` беседы. Ошибки: 400 `VALIDATION_FAILED`, 404 `THREAD_NOT_FOUND`. Открытие беседы шлёт номер.
- **`PUT /api/threads/:threadId/unread`** — без тела. Ставит отметку на номер перед последним ответом главного агента, если прежняя отметка выше; в беседе без ответа главного агента отметку не меняет. Возвращает 204 и шлёт `summary` беседы. Ошибка: 404 `THREAD_NOT_FOUND`.
- **`POST /api/threads/:threadId/title`** — без тела. Строит название по последним пяти сообщениям сотрудника в беседе, пишет его, только если название не ручное, и отвечает 200 со сводкой беседы `ThreadSummary` с новым названием; шлёт `summary` беседы. Название не длиннее `GENERATED_THREAD_TITLE_MAX_LENGTH`; признак ручного названия оно не ставит. Ошибки: 404 `THREAD_NOT_FOUND`; 409 `TITLE_SET_BY_HAND` — название ручное до вызова модели или стало ручным, пока модель строила название; 502 `TITLE_NOT_GENERATED` — модель не дала названия: модель не настроена, доступ к модели закрыт или лимит исчерпан, сбой провайдера, вышло время или после очистки ответа ничего не осталось. Название при ошибке не меняется.
- **`PATCH /api/threads/:threadId`** ([chat-shell design-web-shell](../chat-shell/design-web-shell.md)) — переименование ставит признак ручного названия, и снять его нельзя.

**Строка списка** (`ThreadListItem`) — добавлены поля:

- `answered` — главный агент в беседе уже отвечал: в истории корня есть запись `model_answer` без вызовов инструментов. Есть у каждой строки, где есть `state`.
- `titleSetByHand` — название беседы ручное; меню строки тогда не показывает «Обновить название». Есть у каждой строки.

**Ошибки**

- `TITLE_NOT_GENERATED` — 502: название не получено по любой из причин выше; тело по `ApiErrorSchema`, причина идёт в лог. `MODEL_REFUSED` покрыл бы только отказ доступа к модели, а сбой провайдера и пустой ответ всё равно потребовали бы второго кода; веб на любую причину показывает одно уведомление, поэтому у маршрута один код.
- `TITLE_SET_BY_HAND` — 409: название ручное, и маршрут его не меняет; тело по `ApiErrorSchema`. Отдельный от `TITLE_NOT_GENERATED` код: модель здесь ни при чём, и вызов модели не делался или его результат отброшен.

**Ошибки на экране**

- Сбой отметки из меню — уведомление «Не удалось отметить беседу»; строка прежняя.
- Сбой части запросов архива, удаления или отметки выбранных — одно уведомление с числом бесед, которые не изменились; при архиве в том же уведомлении «Вернуть» для принятых.
- `TITLE_NOT_GENERATED`, `TITLE_SET_BY_HAND` и любой другой сбой нового названия — уведомление «Не удалось обновить название»; строка с ручным названием получает его живым `summary` от переименования.

**Тексты** — ключи en и ru в `shell.thread`. Экранов и текстов этой части в UXRD нет, поэтому их задаёт этот список; панель выбора стоит в сайдбаре над списком. Число бесед ставится с формой слова по числу.

- Меню строки: «Отметить прочитанным», «Отметить непрочитанным», «Выбрать», «Снять выбор», «Обновить название».
- Панель выбора: «Выбрано: {число}», «Архивировать», «Удалить», «Отметить прочитанными», «Отметить непрочитанными», «Отменить выбор».
- Подтверждение удаления: «Удалить {число} бесед навсегда?» и кнопки окна удаления одной беседы.
- Уведомления: «{число} бесед в архиве» с «Вернуть»; «Не удалось изменить {число} бесед»; «Не удалось отметить беседу»; «Обновляю название…»; «Не удалось обновить название».

### Data Model

Корень беседы в `conversations` получает колонку `title_set_by_hand` — логический признак ручного названия, по умолчанию «нет». Ставит его только переименование `PATCH /api/threads/:threadId`, и ничто его не снимает; названия, которые пишет Overture OS, его не трогают. Правило, которое колонка держит: новое название от «Обновить название» и название беседы прогона «Проверка «{имя}»» ([create-and-test design-test-run](../create-and-test/design-test-run.md)) пишутся одним условным обновлением корня, которое проходит, только пока признака нет. Поэтому беседа прогона, которую сотрудник переименовал сам, сохраняет его название. Первое название проверки признака не требует: оно пишет только в пустое название, а ручное название пустым не бывает. Ветка беседы копирует название источника вместе с признаком: ручное название источника в ветке тоже ручное, и «Обновить название» его не меняет. Сначала искали, по чему ручное название отличить без колонки: переименование не оставляет записи в истории корня, а сама колонка названия не говорит, кто его написал.
## Security Considerations

- **Authentication & Authorization**: новые маршруты стоят под входом сотрудника и ищут корень вместе с владельцем, как `PUT /seen`; чужая беседа отвечает как несуществующая, и права администратора обхода не дают (NFR-01). Действие над выбранными — те же запросы на каждую беседу, поэтому каждый проверяется отдельно.
- **Input Validation**: `PUT /unread` и `POST /title` тела не принимают; `PUT /seen` проверяет тело схемой `MarkSeenRequestSchema`. Сообщения сотрудника идут модели как данные в блоках `<message>`, из текста которых вырезаны теги блока, а инструкция запрещает их исполнять; ответ модели проходит общую очистку названия, и длина названия ограничена.
- **Sensitive Data Handling**: лог нового названия несёт беседу, сотрудника, исход, причину сбоя и длительность; текст сообщений и название в лог не идут. Лог отметок и действий над выбранными несёт id бесед, число выбранных и исход.

## Risks and Mitigation

- **Сотрудник ждёт модель зря, если переименовал беседу во время вызова** — вызов модели оплачен, а название отброшено с 409; случай редкий, потому что оба действия делает один сотрудник (KD-5).
- **Новое название поднимает беседу наверх групп по датам** — новое название пишется так же, как переименование; строка закреплённой или разложенной беседы остаётся на своём месте.
- **`PUT /seen` шлёт событие на каждый новый ответ в открытой беседе** — каждое устройство сотрудника лишний раз перечитывает первую страницу; чтение сводится в одно в секунду механизмом списка (KD-3).
- **Название, возвращённое ответом, видно не сразу** — если в списке загружены страницы после первой, строка покажет его при следующем чтении первой страницы; шапка открытой беседы — сразу по событию.
- **Много выбранных бесед дают много запросов сразу** — сотрудник выбирает строки руками, и десятки запросов `api` выдерживает; пакетный маршрут понадобится, только если выбор станет «все беседы» (KD-7).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Initial version |
| 1.1 | 2026-12-05 | Новое название — FR-16; «сбой» после «Отметить непрочитанным» принят AC-15.2; открытые вопросы закрыты |
| 1.2 | 2026-12-05 | Ручное название не меняется (PRD 1.4, AC-16.4–AC-16.8): колонка `title_set_by_hand`, условная запись названия модели, 409 `TITLE_SET_BY_HAND`, признак строки `titleSetByHand`; ветка беседы копирует признак |
| 1.3 | 2026-12-05 | Выбранная строка — вид Checked (chat-shell UXRD, SB-06) без `aria-selected`; фокус после архива или удаления выбранных |
| 1.4 | 2026-12-06 | Чистка от устаревших описаний; язык названия — язык последнего сообщения |
| 1.5 | 2026-12-23 | Шестая кнопка панели выбора — сообщение в несколько бесед (часть `multi-send`); KD-7 — об архиве, удалении и отметках |
| 1.6 | 2026-12-30 | По коду: переименование пишет корень общим методом, название модели — `ConversationOperations.retitleRoot` |
