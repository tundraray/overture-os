# Агент ждёт вас: Web Push и точка на вкладке — дизайн части `server`

**Status:** Approved · **Date:** 2026-12-02 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** nothing

## Snapshot

**Overview.** Часть учит сервер Overture OS отправлять push-уведомление на телефон и ноутбук сотрудника, когда агент ждёт его решения, закончил ответ или упал, а ни одной вкладки Overture OS у сотрудника не открыто. Тем же путём идёт `notice` — уведомление другой фичи о том, у чего нет беседы, например о расписании; его контракт целиком стоит в разделе [Notice contract](#notice-contract). Решение «push или вкладка» принимает `LiveHub` — служба API, которая держит в памяти живые потоки вкладок: событие внимания, для которого у владельца нет ни одного потока, она отдаёт новой службе отправки и дальше не ждёт. Служба отправки читает подписки устройств сотрудника, проверяет уровень уведомлений тем же правилом, что вкладка, собирает текст на языке интерфейса устройства и шлёт зашифрованное уведомление через сервис push производителя браузера. Подписка устройства — строка новой таблицы; её удаляют выход на этом устройстве, отключение учётной записи и ответ сервиса push «такой подписки нет». Ключи отправки сервер создаёт сам при первой нужде и хранит в настройках платформы.

- **Не меняется**: какие события внимания объявляются и кто их шлёт, хранение уровней уведомлений, поток `GET /api/events` для вкладок.
- **Главный риск**: сеть организации не пускает сервер к сервисам push — тогда push молча не доходит; тестовая отправка показывает это ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: «Push или вкладка» решает `LiveHub`: событие внимания владельца без потоков он отдаёт `PushService` и не ждёт отправки

Сигнал события внимания уже приходит в `LiveHub` по каналу `conversation_change`, и только `LiveHub` знает, есть ли у сотрудника открытый поток. Поэтому решение стоит там, где сигнал раздаётся потокам: нет потоков владельца — событие уходит в `PushService`. Сигналы `LiveHub` обрабатывает строго по очереди, и ожидание медленного сервиса push задержало бы все следующие события и части текста. Поэтому `LiveHub` только передаёт событие, а отправка идёт сама и сама пишет свои ошибки в лог. Сигнал `conversation_change` разбирается, даже когда потоков нет вовсе; сигналы двух других каналов без потоков отбрасываются до разбора. Для `notice` `LiveHub` решает так же (KD-8).

Отдельное соединение `LISTEN` в модуле отправки отвергнуто: оно повторяет то, что уже делает `LiveHub`, и не знает о потоках. Таблица присутствия вкладок не нужна, пока процесс API один ([Constraints](#part)).

#### KD-2: Подписка устройства — строка новой таблицы `push_subscriptions` с уникальным endpoint; запись endpoint переводит подписку на сотрудника сеанса

Строка хранит владельца, endpoint — адрес, по которому сервис push принимает уведомления для этого браузера, — и два ключа шифрования, которые выдал браузер. Один профиль браузера даёт Overture OS один endpoint, поэтому endpoint уникален. Вкладка записывает подписку при каждом открытии, и если тот же endpoint уже стоит за другим сотрудником, строка переходит к сотруднику сеанса (AC-06.2). Так один браузер никогда не получает уведомления двух сотрудников.

Пробовали `identity_sessions`: строку сеанса удаляют сброс пароля и чистка старых сеансов при входе, а push должен жить дольше входа (AC-06.4). Поле строки `identity_users` не подходит: устройств у сотрудника несколько.

#### KD-3: Подписку удаляют три события: выход с полем `pushEndpoint`, отключение учётной записи и ответ сервиса push 404 или 410

Выход на устройстве — `POST /api/auth/sign-out` — получает необязательное тело с полем `pushEndpoint`, и маршрут удаляет подписку этого endpoint до всего остального, даже если сеанса уже нет. Endpoint знает только сам браузер, поэтому удаление по нему без проверки владельца ничего не открывает. Вызов выхода без тела подписок не трогает. Отключение учётной записи удаляет все подписки сотрудника в той же транзакции, что меняет статус; отдельной проверки статуса при отправке нет, потому что у отключённого сотрудника нет подписок, а войти и подключиться снова он не может. Ответ 404 или 410 сервиса push по [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030) значит, что подписки больше нет, и строка удаляется; любой другой отказ, ошибка сети и молчание оставляют её (AC-04.4).

Отдельный маршрут удаления подписки отвергнут: это второй запрос перед выходом, и он отвечает 401, когда вход уже истёк.

#### KD-4: Ключи VAPID — ключ настроек `web_push_keys`, который сервер заполняет при первой нужде; закрытый ключ скрыт по имени поля и не уходит ни в один ответ

Ключи VAPID — пара ключей, которой сервер подписывает каждый запрос к сервису push; браузер подписывается на открытый ключ и принимает только уведомления, подписанные парой. Пара — одна на платформу, поэтому её место — настройки платформы ([keyed-settings.md](../../code-system/patterns/keyed-settings.md)). Строка по умолчанию хранит пустую пару: миграция не может создать ключи. Первый, кому пара нужна, создаёт её и записывает `SettingsService.replaceIf` только поверх пустого значения; проигравший гонку читает пару победителя, как `IdentitySettings.publicUrlFor`. Поле закрытого ключа называется `privateKey`, и это имя входит в список секретных имён логгера, поэтому `replaceIf` пишет в лог «было» и «стало» без ключа. Код, прочитавший закрытый ключ, кладёт его в память секретов процесса. Маршрута администратора у ключа нет, а `GET /api/push/key` отдаёт только открытый ключ (NFR-02).

Пробовали [write-only-secret.md](../../code-system/patterns/write-only-secret.md): у ключей нет таблицы-владельца, и администратор их не задаёт. Переменная окружения запрещена правилами репозитория. Паттерн настроек по ключу получает строку о секрете, который платформа создаёт сама.

#### KD-5: Правило уровня `levelAllows` переезжает из веба в `contracts`; вкладка и сервер зовут одну функцию

Сейчас правило «уровень беседы, а без него — уровень сотрудника; „без уведомлений“ молчит, „решения и сбои“ пропускает всё, кроме ответа» живёт только в вебе. Push должен решать так же (AC-01.2), и копия правила на сервере разошлась бы с вебом при первой правке. Чистая функция, нужная обеим сторонам, по правилам пакета живёт в `contracts` ([pure-decision.md](../../code-system/patterns/pure-decision.md)); её табличный тест переезжает с ней. Хук уведомлений во вкладке импортирует её оттуда.

#### KD-6: Текст уведомления собирает сервер на языке интерфейса, который вкладка передала вместе с подпиской

Тексты лежат в разделе `push` каталога API (`apps/api/src/i18n`, [interface-text.md](../../code-system/patterns/interface-text.md)): событие, «Новая беседа» для беседы без названия, тексты `notice` и тестовое уведомление. Язык — язык интерфейса вкладки, которая последней записала подписку этого браузера. Вкладка уже выбрала его по правилу «выбор сотрудника, иначе язык браузера», а запись подписки при каждом открытии держит его свежим; язык текста, который пишет API, приходит в теле запроса ([interface-text.md](../../code-system/patterns/interface-text.md)). Поле `identity_users.language` не подходит: у сотрудника без выбора оно пустое, а интерфейс говорит на языке браузера (AC-01.1). Так service worker веба только показывает готовые заголовок и текст и не тянет каталог переводов. Значения повторяют тексты вкладки (live-feed UXRD, MC-10) и тест `uxrd.md` MC-7: две копии текста — цена того, что `apps/api` не может импортировать каталог веба. Передавать язык в payload и собирать текст в service worker отвергнуто: каталог переводов пришлось бы собирать в отдельный скрипт.

#### KD-7: Отправку делает библиотека `web-push` за службой `PushSender` с таймаутом 5 секунд и исходом `sent`, `gone` или `unreachable`

`web-push` 4.0.0 шифрует содержимое для устройства (NFR-03), подписывает запрос ключами VAPID и создаёт пару ключей. Библиотека шлёт запрос через `node:https`, а не через `fetch`, поэтому тесты не подменят её функцией `fetch`, как другие внешние вызовы. `PushSender` — единственное место, которое зовёт библиотеку: он отправляет одно уведомление с таймаутом 5 секунд и возвращает исход, не бросая и не логируя запрос. Ответ или ошибку библиотеки раскладывает в исход чистая функция `settledOutcome`; к исходу `PushSender` добавляет код ответа сервиса push и код сетевой ошибки, которые пишет в лог `PushService`. Тесты подменяют провайдер `PushSender`. Это новый паттерн [outbound-call.md](../../code-system/patterns/outbound-call.md), по образцу `checkProvider` ([web-push](https://www.npmjs.com/package/web-push)).

Подпись VAPID требует `subject` — адрес `mailto:` или `https:` для связи с отправителем ([RFC 8292](https://www.rfc-editor.org/rfc/rfc8292)). Публичный адрес платформы при разработке — `http://localhost`, и библиотека его отвергает, поэтому `subject` — постоянный `mailto:push@overture-os.invalid` на домене, зарезервированном для примеров. Заголовок `topic` не ставится: одно уведомление на беседу даёт `threadId` в payload, а у `notice` — `path`, и по нему устройство заменяет прежнее уведомление (AC-01.5). Пакет — ESM без своих типов, и сборка API тоже ESM, поэтому импорт работает; типы берутся из `@types/web-push` 3.6.4, который совпадает с 4.0.0 во всём, что зовёт `PushSender`. Лицензия пакета — MPL-2.0, он ставится как объявленная зависимость `apps/api`.

#### KD-8: Уведомление не о беседе — событие `notice` с подвидами; доставка у них общая, а данные, тексты и адрес страницы даёт фича

Расписание, которое не смогло отправить сообщение, беседы не имеет, а `attention` состоит из беседы и её события: по беседе вкладка и сервер читают название и уровень. Поэтому рядом с ним стоит второе событие живого потока, `notice`. Оно едет теми же частями — `signalConversation`, канал `conversation_change`, `LiveHub`, `PushService`, `sw.js`, хук уведомлений вкладки — и пропускает только чтение беседы. Фичи различаются подвидом `kind`, и новая фича не заводит ни своего события, ни своей доставки.

Адрес страницы — поле `path` самого `notice`, его строит отправитель. `sw.js` ничего не импортирует и не проходит typecheck, поэтому правило адреса для каждого подвида в нём незаметно расходилось бы с правилом веба. API уже строит адреса страниц веба, например «Мой доступ» после подключения сервера MCP. Адрес расписания он строит функцией `schedulePath` из `contracts` — той же, что ссылки веба, поэтому второй копии правила нет. Поле в событии, а не только в push, даёт вкладке и push один адрес и одну метку замены.

## Terms

- **Событие внимания** — событие `attention` живого потока: в беседе открылось решение, главный агент закончил ответ или ход упал ([live-feed design-server.md](../live-feed/design-server.md#contract-definitions)).
- **`notice`** — событие живого потока с уведомлением не о беседе (PRD, Terms); **подвид** — его вид `kind` со своими данными и текстами ([Notice contract](#notice-contract)).
- **Поток** — открытое соединение `GET /api/events` одной вкладки; `LiveHub` держит потоки в памяти процесса.
- **Сервис push** — сервер производителя браузера (Google, Mozilla, Apple, Microsoft), который принимает уведомление от Overture OS и доставляет его на устройство.
- **Подписка устройства** — endpoint браузера и его ключи шифрования, записанные за сотрудником.
- **Endpoint** — уникальный адрес сервиса push для одного браузера; кто знает endpoint и ключи, тот может слать этому браузеру.
- **Ключи VAPID** — пара ключей платформы, которой она подписывает запросы к сервису push.

## Part

- **Prerequisite ADRs**: [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) (одна база и модули NestJS), [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) (один процесс шагов).

**Out of scope**

- Какие события внимания объявляются и откуда: три места записи в коммите шага агента и вопрос, заданный посреди шага, шлют их, как описано в [live-feed design-server.md](../live-feed/design-server.md) (KD-4).
- Когда приходит `notice` и что в нём сказано: это задаёт фича-отправитель.
- Хранение уровней сотрудника и беседы и их маршруты.
- Всё в браузере: service worker, подписка из профиля, клик по уведомлению, точка и число во вкладке, установка (часть `web`).
- Смена ключей VAPID, push для всей организации, список устройств (PRD, Won't Have).

**Constraints**

- **Один процесс API.** «Открытых вкладок нет» значит «у владельца нет потоков в этом процессе», и это верно, пока процесс API один — так он запущен в `infra/docker-compose.yml`. Второй процесс слал бы push сотруднику, чья вкладка подключена к соседнему процессу, и оба слали бы одно событие дважды.
- **Без новых переменных окружения.** Ключи создаются в базе (KD-4), `subject` постоянный (KD-7).
- **NFR-01, 5 секунд.** Событие уходит в службу отправки сразу после разбора сигнала, а запрос к сервису push ограничен 5 секундами (KD-7).
- **Исходящий доступ.** Серверу нужен выход в интернет к сервисам push; настройки прокси нет.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `LiveHub` | — | extended | событие внимания и `notice` владельца без потоков уходят в `PushService` (KD-1) |
| событие `notice` (`NoticeSchema`) и `PushService.sendNotice` | — | new | `attention` не подходит: его данные и уровень — беседы, а у предмета `notice` беседы нет (KD-8) |
| `PushModule`: `PushController`, `PushService` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | new | в каталоге и коде нет отправки за пределы платформы по событию; `platform-send` пишет в беседу, `due-row-pass` ждёт срока, а событие приходит сигналом |
| `PushSender`, `settledOutcome` | [outbound-call.md](../../code-system/patterns/outbound-call.md) | new | новый паттерн: библиотека без `fetch`, поэтому шов — провайдер (KD-7) |
| таблица `push_subscriptions`, `PushSubscriptionsRepository` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | new | `identity_sessions` и `identity_users` не подходят (KD-2) |
| ключ `web_push_keys` | [keyed-settings.md](../../code-system/patterns/keyed-settings.md) | extended | секрет, который создаёт платформа, в поле с секретным именем (KD-4) |
| `levelAllows` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | переезжает в `contracts` (KD-5) |
| тексты уведомлений | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | раздел `push` каталога API (`apps/api/src/i18n`); язык из тела записи подписки (KD-6) |
| выход `POST /api/auth/sign-out` | [auth-boundary.md](../../code-system/patterns/auth-boundary.md) | extended | необязательное поле `pushEndpoint` (KD-3) |
| `UsersService` (выход и отключение) | — | extended | `forgetPushDevice` удаляет подписку endpoint при выходе; отключение удаляет подписки сотрудника в своей транзакции (KD-3) |
| список секретных имён логгера | [logging.md](../../code-system/patterns/logging.md) | extended | `privateKey`, `p256dh`, `auth` |

## Acceptance Criteria

### FR-01: Push при закрытой вкладке

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7
- Push о событии внимания несёт название беседы, а у беседы без названия — текст «Новая беседа», и текст события на языке интерфейса, который вкладка передала при последней записи подписки этого устройства. Текста ответа агента в push нет (DC-1).
- Событие удалённой беседы push не даёт (DC-2).
- Когда сервис push отвечает 404 или 410, сервер удаляет подписку, и следующее событие на это устройство не уходит. При другом ответе, ошибке сети или молчании дольше 5 секунд подписка остаётся (DC-3).
- После установки платформы `GET /api/push/key` отдаёт открытый ключ без действий администратора, и каждый следующий вызов отдаёт тот же ключ (DC-4).

### FR-02: Без дублей с уведомлением во вкладке

- From the PRD: AC-02.1, AC-02.2, AC-02.3
- Пока у сотрудника открыт хоть один поток `GET /api/events`, событие внимания push не даёт; после закрытия последнего потока следующее событие уходит push (DC-5).
- Недоступный или медленный сервис push не задерживает события живого потока: части текста и события других бесед доходят до вкладок в своё время (DC-6).

### FR-06: Push только тому, кто вошёл на устройстве

- From the PRD: AC-06.1, AC-06.2, AC-06.3, AC-06.4
- `POST /api/auth/sign-out` с полем `pushEndpoint` удаляет подписку этого endpoint, даже когда сеанса уже нет; выход без поля подписок не трогает (DC-7).
- `PUT /api/push/subscription` с endpoint, записанным за другим сотрудником, переводит подписку на сотрудника сеанса, и события прежнего владельца на этот браузер больше не уходят (DC-8).
- Отключение учётной записи удаляет все подписки сотрудника; включение их не возвращает, и устройство подключается заново при следующем открытии (DC-9).
- Истечение входа, сброс пароля и чистка старых сеансов подписок не трогают (DC-10).

## Design

### Architecture (C1–C4)

#### C1 · Context

```mermaid
---
title: "C1 · Context — push при закрытой вкладке"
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
    @keyframes lit_apc1{0%,30%{stroke:#991b1b;stroke-width:6px}33.33%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ агент ждёт сотрудника,<br/>вкладок нет"])
    os["1 · Overture OS<br/>push или вкладка"]
    svc(["2 · сервис push<br/>производителя браузера"])
    dev(["3 · устройство<br/>сотрудника"])
    entry e1@--> os
    os e2@-->|"зашифрованный push"| svc
    svc e3@-->|"доставка"| dev
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc1 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc1 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc1 3.6s linear 2.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class os changed
    class svc new
    class dev unchanged
```

Сервис push — новая внешняя система платформы. Содержимое уведомления он не читает: оно зашифровано ключами браузера (NFR-03).

#### C2 · Containers

```mermaid
---
title: "C2 · Containers — push при закрытой вкладке"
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
    @keyframes lit_apc2{0%,30%{stroke:#991b1b;stroke-width:6px}33.33%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart LR
    entry(["▶ решение, ответ<br/>или сбой"])
    subgraph platform["Overture OS"]
        tab["web<br/>открытая вкладка"]
        api["1 · api<br/>LiveHub и PushService"]
        pg[("Postgres<br/>подписки и ключи")]
        sw["3 · web<br/>service worker"]
    end
    svc(["2 · сервис push"])
    api -.->|"поток, если вкладка открыта"| tab
    api -->|"подписки, ключи"| pg
    entry e1@--> api
    api e2@-->|"зашифрованный push"| svc
    svc e3@-->|"доставка"| sw
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc2 3.6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc2 3.6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc2 3.6s linear 2.4s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class api,pg changed
    class svc,sw new
    class tab unchanged
    style platform fill:none,stroke:#4b5563,stroke-dasharray:5 5
```

Событие либо уходит в открытую вкладку по потоку, либо push — никогда и то и другое. Service worker и вкладку строит часть `web`; здесь они — получатели контракта. Postgres получает таблицу подписок и строку ключей.

#### C3 · Components: api

**api — событие внимания без открытых вкладок**

```mermaid
---
title: "C3 · Components — api, push по событию внимания"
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
    @keyframes lit_apc3{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сигнал conversation_change"])
    subgraph api["api"]
        hub["1 · LiveHub<br/>у владельца нет потоков"]
        push["2 · PushService<br/>уровень, текст, рассылка"]
        sender["3 · PushSender<br/>таймаут и исход"]
        views["ConversationOperations<br/>название и уровень беседы"]
        users["IdentityUsersRepository<br/>уровень сотрудника"]
        subs["PushSubscriptionsRepository<br/>подписки владельца"]
        keys["SettingsService<br/>ключи VAPID"]
    end
    pg[("Postgres")]
    svc(["сервис push"])
    entry e1@--> hub
    hub e2@-->|"событие"| push
    push e3@-->|"push устройству"| sender
    sender e4@-->|"запрос"| svc
    push --> views
    push --> users
    push --> subs
    push --> keys
    views --> pg
    users --> pg
    subs --> pg
    keys --> pg
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc3 4.8s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc3 4.8s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc3 4.8s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_apc3 4.8s linear 3.6s infinite
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class hub,pg changed
    class push,sender,subs,svc new
    class views,users,keys unchanged
```

`PushService` решает в таком порядке и останавливается на первом «нет»: есть ли у владельца подписки; есть ли беседа — `ConversationOperations.root` не находит удалённую и чужую; есть ли строка сотрудника; пускает ли событие `levelAllows` по уровню беседы и уровню сотрудника. Затем он собирает payload и отдаёт его `PushSender` для каждой подписки сразу, не по очереди. Исход `gone` удаляет подписку, каждый исход и каждый отказ пишутся в лог: отказ — с причиной `no_subscription`, `no_conversation`, `no_user` или `level`. `ConversationOperations` и `IdentityUsersRepository` отдают те же строки, что читают другие места; новых запросов к беседе нет. `notice` идёт тем же порядком без шага беседы ([Notice contract](#notice-contract)).

Маршруты `PushController` — ключ, запись подписки и тестовая отправка — зовут тот же `PushService`; их путь показывают Flow 2 и Flow 3. `PushModule` импортирует `SettingsModule` и `AgentsModule`, а `ChatModule` импортирует `PushModule`, чтобы `LiveHub` получил `PushService`. Выход и отключение в модуле `identity` удаляют строки через `UsersService` и `PushSubscriptionsRepository` и `PushModule` не импортируют.

### Runtime Flows

#### Flow 1: событие внимания без открытых вкладок

**Starts when:** шаг агента закоммитил событие внимания или записал вопрос посреди шага, а у владельца нет потоков, for AC-01.1, AC-01.2, AC-01.4, AC-02.3

```mermaid
---
title: "Flow 1 · push по событию внимания"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_apf1{0%,11.25%{stroke:#991b1b;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_apf1{0%,11.25%{stroke:#1d4ed8;stroke-width:6px}12.5%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_apf1 9.6s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_apf1 9.6s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_apf1 9.6s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_apf1 9.6s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_apf1 9.6s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_apf1 9.6s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_apf1 9.6s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_apf1 9.6s linear 8.4s infinite}
---
sequenceDiagram
    box Overture OS api
        participant Step as шаг агента
        participant Hub as LiveHub
        participant Push as PushService
    end
    participant DB@{ "type": "database" } as Postgres
    participant Svc as сервис push
    participant Dev as устройство
    Step->>DB: событие attention в коммите шага или после вопроса
    Note over Step,DB: NOTIFY доходит до LiveHub после записи события
    Hub->>Push: событие владельца без потоков, без ожидания
    Push->>DB: подписки с языком, беседа, уровни
    Note over Push,DB: нет подписок, беседы или сотрудника, или уровень не пускает - push нет
    Push->>Svc: зашифрованный push на каждое устройство
    alt принято
        Svc-->>Push: 201
        Svc->>Dev: уведомление
    else 404 или 410
        Svc-->>Push: подписки больше нет
        Push->>DB: удаляет подписку
    else другой ответ или 5 с без ответа
        Note over Push,Svc: подписка остаётся, исход в лог
    end
```

Ничего, кроме удаления ушедшей подписки, не записывается: событие не хранится, и повтора отправки нет. Если сервер упадёт между записью события и отправкой, push этого события пропадёт; метки в списке бесед и точка на вкладке его покажут.

#### Flow 2: подключение устройства

**Starts when:** вкладка подписывает браузер и записывает подписку, for AC-01.6, AC-06.2

```mermaid
---
title: "Flow 2 · ключ и запись подписки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_apf2{0%,12.85%{stroke:#991b1b;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_apf2{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:litr_apf2 8.4s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_apf2 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_apf2 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_apf2 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_apf2 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_apf2 8.4s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_apf2 8.4s linear 7.2s infinite}
---
sequenceDiagram
    participant Web as вкладка web
    box Overture OS api
        participant Api as PushController и PushService
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Api: GET /api/push/key
    Api->>DB: читает ключи
    alt ключей ещё нет
        Api->>DB: пишет новую пару поверх пустой
        Note over Api,DB: проигравший гонку читает пару победителя
    end
    Api-->>Web: publicKey
    Web->>Api: PUT /api/push/subscription
    Api->>DB: строка endpoint с сотрудником сеанса
    Note over Api,DB: endpoint другого сотрудника переходит к этому
    Api-->>Web: 204
```

Пара ключей пишется один раз за жизнь базы. Запись подписки заменяет и ключи шифрования браузера, если он их сменил.

#### Flow 3: тестовая отправка

**Starts when:** сотрудник нажимает тестовую кнопку в профиле; контракт для `web` AC-04.1–AC-04.4

```mermaid
---
title: "Flow 3 · тестовая отправка"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_apf3{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_apf3{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_apf3 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_apf3 12s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_apf3 12s linear 2.4s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_apf3 12s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_apf3 12s linear 4.8s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_apf3 12s linear 6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_apf3 12s linear 7.2s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_apf3 12s linear 8.4s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:litr_apf3 12s linear 9.6s infinite}
    .messageLine0[data-id='i14'],.messageLine1[data-id='i14']{animation:litr_apf3 12s linear 10.8s infinite}
---
sequenceDiagram
    participant Web as вкладка web
    box Overture OS api
        participant Api as PushController и PushService
    end
    participant DB@{ "type": "database" } as Postgres
    participant Svc as сервис push
    Web->>Api: POST /api/push/test с endpoint
    Api->>DB: подписка сотрудника с этим endpoint
    alt подписки нет
        Api-->>Web: gone
    else подписка есть
        Api->>Svc: тестовый push
        alt принято
            Svc-->>Api: 201
            Api-->>Web: sent
        else 404 или 410
            Svc-->>Api: подписки больше нет
            Api->>DB: удаляет подписку
            Api-->>Web: gone
        else другой ответ или 5 с без ответа
            Api-->>Web: unreachable
        end
    end
```

Тестовая отправка идёт только на устройство из запроса и мимо обоих правил: открытые потоки и уровень её не останавливают.

#### Flow 4: выход на устройстве

**Starts when:** сотрудник выходит из Overture OS, for AC-06.1, AC-06.3

```mermaid
---
title: "Flow 4 · выход удаляет подписку устройства"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_apf4{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_apf4 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_apf4 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_apf4 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_apf4 4.8s linear 3.6s infinite}
---
sequenceDiagram
    participant Web as вкладка web
    box Overture OS api
        participant Api as выход в identity
    end
    participant DB@{ "type": "database" } as Postgres
    Web->>Api: POST /api/auth/sign-out с pushEndpoint
    Api->>DB: удаляет подписку этого endpoint
    Api->>DB: удаляет сеанс, пишет аудит sign_out
    Api-->>Web: 204, cookie очищены
```

Подписка удаляется и тогда, когда cookie нет или сеанс уже удалён. Отключение учётной записи администратором удаляет все подписки сотрудника в транзакции, которая меняет статус и завершает сеансы; маршрут панели при этом не меняется.

### Contract Definitions

- **`GET /api/push/key`** — открытый ключ VAPID платформы для подписки браузера; при первом вызове сервер создаёт пару. Отвечает 200 `{ publicKey }`, где `publicKey` — строка URL-safe base64. Ключ не меняется, пока жива база; после пересоздания базы он новый, и подписка браузера на старый ключ перестаёт работать, поэтому вкладка сравнивает ключ своей подписки с этим. Без сеанса — 401 `AUTH_REQUIRED`.
- **`PUT /api/push/subscription`** — записывает подписку этого браузера за сотрудником сеанса. Тело — форма `PushSubscription.toJSON()` браузера: `endpoint` и `keys` с `p256dh` и `auth`; другие поля формы не читаются. Рядом тело несёт `language` — `en` или `ru`, текущий язык интерфейса вкладки; на нём устройство получает тексты push. Endpoint, записанный за другим сотрудником, переходит к этому. Отвечает 204. Сервер принимает только endpoint `https:` на порту по умолчанию, чей хост — сервис push браузера из постоянной `PUSH_SERVICE_HOSTS` в `contracts`: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, любой хост на `.push.apple.com` и на `.notify.windows.com`. Длина ограничена с запасом над тем, что выдают браузеры: endpoint — 2048 символов, `p256dh` — 128, `auth` — 64. Тело вне схемы или endpoint с другим хостом или портом — 400 `VALIDATION_FAILED`.
- **`POST /api/push/test`** — шлёт тестовое уведомление на устройство с `endpoint` из тела, мимо потоков и уровней. Отвечает 200 `{ outcome }`:
  - `sent` — сервис push принял уведомление (AC-04.1);
  - `gone` — у сотрудника нет подписки с этим endpoint, или сервис push ответил 404 или 410; подписки на сервере больше нет (AC-04.3);
  - `unreachable` — другой ответ сервиса push, ошибка сети или 5 секунд без ответа; подписка осталась (AC-04.4).
- **`POST /api/auth/sign-out`** — получает необязательное тело `{ pushEndpoint }`. С полем маршрут удаляет подписку этого endpoint, даже без сеанса; остальное поведение выхода и ответ 204 не меняются. Вызов без тела подписок не трогает.
- **`levelAllows`** — функция из `contracts`: по уровню беседы (или `null`), уровню сотрудника и виду события отвечает, показывать ли уведомление. Её зовут хук уведомлений вкладки и `PushService`.

**`PushPayload`**

Расшифрованное содержимое push, которое получает service worker; схема `PushPayloadSchema` в `contracts`.

- `kind` — `attention` для события внимания, `notice` для уведомления не о беседе, `test` для тестовой отправки.
- `threadId` — id беседы; только у `attention`. По нему устройство заменяет прежнее уведомление беседы, а клик открывает её.
- `path` — адрес страницы в Overture OS; только у `notice`. По нему устройство заменяет прежнее уведомление с тем же адресом, а клик открывает эту страницу.
- `title` — заголовок уведомления: название беседы, «Новая беседа» на языке подписки, заголовок подвида у `notice` или, у `test`, заголовок `uxrd.md` MC-7.
- `body` — текст: событие (live-feed UXRD, MC-10), текст подвида у `notice` или текст `uxrd.md` MC-7, на языке подписки.

#### Notice contract

`notice` — уведомление о том, у чего есть своя страница, но нет беседы. Общие у всех подвидов доставка, уровень, замена и клик. Своё у каждого — данные, тексты и адрес страницы. Раздел описывает и сервер, и вкладку, чтобы фиче с новым подвидом хватило его одного.

```mermaid
---
title: "Notice · от фичи до страницы"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_apn{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_apn 7.2s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_apn 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_apn 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_apn 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_apn 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_apn 7.2s linear 6s infinite}
---
sequenceDiagram
    box Overture OS api
        participant F as служба фичи
        participant Hub as LiveHub
        participant Push as PushService
    end
    participant DB@{ "type": "database" } as Postgres
    participant SW as service worker
    participant Tab as вкладка
    F->>DB: своя запись и signalConversation, одна транзакция
    Note over F,DB: NOTIFY доходит до LiveHub после коммита, откат не шлёт ничего
    alt у владельца есть потоки
        Hub->>Tab: notice во все его потоки
        Note over Tab: разрешение и уровень, затем уведомление
    else потоков нет
        Hub->>Push: владелец и notice, без ожидания
        Push->>DB: подписки, уровень сотрудника
        Push->>SW: push с готовыми заголовком, текстом и path
        Note over SW: уведомление с меткой path
        SW->>Tab: клик - path открытому окну или новое окно на path
    end
```

**Данные.** Событие потока `GET /api/events` называется `notice`; его данные — `Notice`, размеченное объединение по `kind` в `contracts` (`NoticeSchema`). Тем же событием пополняются `LiveEventSchema` и набор событий сигнала `ConversationChangeSignalSchema`.

- `kind` — подвид.
- `path` — адрес страницы, которую открывает клик. Поле есть у каждого подвида. Годится путь от корня своего сайта: ровно один `/` в начале, дальше при надобности запрос и якорь, например `/account?server=x#connections`. Это то же правило, что у `nextPath` в `contracts`. Адрес строит отправитель и сам кодирует значения в запросе, поэтому в схеме `path` — просто строка. Вся строка, с запросом и якорем, — ещё и метка уведомления: два `notice` с одним `path` заменяют друг друга, а с разными запросами стоят рядом.
- Остальные поля — данные подвида, из которых складываются тексты. Готовых текстов в событии нет: вкладка пишет их на своём языке, а push — на языке подписки.

| `kind` | `path` | Данные | Когда приходит |
|---|---|---|---|
| `task_refused` | `/tasks/{id}`, функция `trackerTaskPath` из `contracts`; у активности ассистента — её адрес в беседе ассистента, функция `activityPath` | `name` — название задачи или активности, `refusal` — причина `SendRefusal` | [task-tracker design-server.md](../task-tracker/design-server.md), Flow 2 |
| `mcp_connection` | `/account?server={server}#connections`, функция `connectionPath` из `contracts` | `server` — название сервера; `event` — `ending` (кончится в пределах 24 часов) или `ended` (кончилось); `schedules` — не больше трёх названий расписаний, которые могут использовать сервер; `moreSchedules` — сколько таких расписаний ещё | [design-sign-in-expiry.md](../enterprise-access/design-sign-in-expiry.md), KD-4. `path` у `ending` и `ended` один, поэтому сообщение о конце заменяет на устройстве предупреждение |

**Кто шлёт.** Служба фичи зовёт `signalConversation` с владельцем и событием `notice` в той же транзакции, в которой пишет сам факт. Postgres отдаёт сигнал слушателям только после коммита, поэтому уведомления о том, чего в базе нет, не бывает. Нужно ли уведомление — повтор той же причины, действие самого человека, отключённая учётная запись, — решает отправитель до вызова; после вызова действуют только потоки, подписки и уровень. Событие не хранится: данные подвида укладываются в предел `NOTIFY` в 8000 байт, а потерянное в перерыве связи событие показывает сама страница предмета.

**Поток или push.** `LiveHub` поступает с `notice` как с `attention`: есть потоки владельца — событие идёт во все, нет ни одного — `PushService.sendNotice(ownerId, notice)`, и `LiveHub` отправки не ждёт. Сигнал слышит каждый процесс API, поэтому к `notice` относится то же ограничение «один процесс API» ([Constraints](#part)).

**Уровень.** Действует уровень самого сотрудника, как для сбоя: `levelAllows` с уровнем беседы `null` и событием `failure`. Его проверяет тот, кто показывает, — вкладка или `PushService`, — поэтому при «без уведомлений» событие в открытые вкладки приходит и экраны перечитываются, а уведомления нет.

**Push.** `PushService.sendNotice` останавливается на первом «нет»: подписки владельца, строка сотрудника, уровень. Затем он собирает `PushPayload` `{ kind: 'notice', path, title, body }` на языке каждой подписки. Заголовок и текст даёт одна функция по `kind` из раздела `push` каталога API.

**Показ и клик.** `sw.js` показывает `title` и `body` с меткой `path`. По клику он выводит вперёд окно Overture OS и передаёт ему сообщение `{ kind: 'notice', path }`, а если такого окна нет, открывает новое на `path`; истёкший вход возвращает на него через `next`, с запросом, но без якоря. Во вкладке уведомление показывает `useAttentionNotifications`: разрешение браузера, уровень, затем уведомление с той же меткой, поэтому несколько вкладок дают одно. Уведомление показывается и тогда, когда страница предмета открыта на виду. Клик по нему и сообщение от `sw.js` ведут одним путём: вопрос о несохранённых правках, переход на `path` целиком, фокус на заголовке раздела или на `h1` страницы. Раздел даёт `hashFocusTarget` по одному якорю, без пути и запроса; без якоря или с якорем не из `SETTINGS_ANCHORS` фокус встаёт на `h1`. Открытие страницы предмета уведомления не закрывает.

**Экраны.** Экран подписывается на `notice` через `LiveStore.onNotice`. `useReloadOnAnyChange` перечитывает по нему открытые экраны, поэтому экрану на этом хуке своя подписка не нужна.

**Журнал.** Отправитель пишет, что `notice` ушёл или почему не нужен. `LiveHub`, `PushService` и вкладка пишут `kind`, `path` и исход; отказ — с причиной `no_subscription`, `no_user`, `level` или, во вкладке, `no_permission`, `user_not_read`. Заголовок, текст и названия в журнал не идут.

**Новый подвид** добавляется в четырёх местах; `LiveHub`, порядок `PushService`, `sw.js`, `LiveStore`, хук и правило уровня не меняются.

1. `contracts` — вариант `NoticeSchema`: `kind`, `path` и данные подвида.
2. Служба фичи — вызов `signalConversation` в транзакции факта и решение, когда уведомление нужно.
3. API — ветка функции текстов push и строки раздела `push` в каталогах `en` и `ru`.
4. Веб — ветка функции текстов уведомления и строки каталогов `en` и `ru`.

Ветки пунктов 3 и 4 разбирают `kind` без ветки по умолчанию, поэтому пропущенную находит `tsc`. Тексты подвида задаёт UXRD фичи, а строка подвида встаёт в таблицу этого раздела.

### Data Model

Таблица `push_subscriptions` — строка на браузер: владелец, endpoint, два ключа шифрования браузера и язык интерфейса. Endpoint уникален, поэтому один браузер принадлежит не больше чем одному сотруднику. Владелец — внешний ключ на `identity_users` с каскадным удалением, как у других таблиц сотрудника; со строками `identity_sessions` подписка не связана. Схема меняет единственную миграцию схемы, а базы разработки и тестов пересоздаются.

Ключ настроек `web_push_keys` хранит открытый и закрытый ключ VAPID; строка по умолчанию в миграции встроенных строк — оба ключа пустые, и пустыми они бывают только вместе. Ключ входит в CHECK `settings_key_check`.

У отключённого сотрудника нет ни одной строки `push_subscriptions`.

## Security Considerations

- **Authentication & Authorization**: три маршрута `/api/push/...` закрыты `SessionGuard`; сотрудник берётся из `req.user`. Тестовая отправка ищет подписку вместе с сотрудником, и чужой endpoint отвечает `gone`, как отсутствующий. Выход остаётся `@Public()`: он удаляет подписку по endpoint без проверки владельца, потому что endpoint знает только сам браузер, а ответ одинаков при любом исходе.
- **Input Validation**: тела проверяют zod-схемы из `contracts`. Сервер шлёт запрос по адресу, который дал браузер, поэтому запись подписки принимает только endpoint `https:` на порту по умолчанию на хосте сервиса push из `PUSH_SERVICE_HOSTS`, а длину каждого поля ограничивает схема. Адрес внутри сети организации записать нельзя, и тестовая отправка не скажет, отвечает ли он.
- **Sensitive Data Handling**: закрытый ключ VAPID не уходит ни в один ответ, в аудит не пишется (`replaceIf` аудита не пишет), а в логе скрыт по имени поля `privateKey` и по значению после `rememberSecret` (NFR-02). Ключи браузера `p256dh` и `auth` скрыты по имени поля (NFR-04). Endpoint в лог не пишется: запись отправки несёт id подписки и адрес сервиса push без пути. Содержимое уведомления шифрует `web-push`, и сервис push его не читает (NFR-03).

## Risks and Mitigation

- **Сеть организации не пускает сервер к сервисам push** — push не доходит, и сотрудник об этом не знает. Тестовая отправка отвечает `unreachable`, лог пишет каждый отказ с адресом сервиса push.
- **Соединение вкладки умерло, но сокет ещё не закрыт** — `LiveHub` считает вкладку открытой, и push не уходит, пока сокет не закроется. Риск низкий: `ping` каждые 20 секунд обнаруживает разрыв при записи.
- **Apple может не принять `subject` на домене `.invalid`** — тогда push на iPhone и в Safari не доходит. Проверка части `web` в Safari это покажет; замена — публичный адрес платформы, когда он `https:`.
- **Два события одной беседы уходят почти одновременно** — отправки не ждут друг друга, и устройство может показать первое событие последним. Риск низкий: события одной беседы обычно разделены секундами.
- **Тексты push и вкладки разойдутся** — их две копии (KD-6). Правка текста события в UXRD меняет обе.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-02 | Initial version |
| 1.1 | 2026-12-02 | Endpoint подписки — только хосты сервисов push из `PUSH_SERVICE_HOSTS` |
| 1.2 | 2026-12-02 | По построенному коду: endpoint только на порту по умолчанию, длина полей подписки ограничена; отказ `no_user`; `settledOutcome`; выход удаляет подписку через `UsersService`; типы `web-push` совпали, риск снят |
| 1.3 | 2026-12-06 | Чистка от устаревших описаний |
| 1.4 | 2026-12-06 | Сверка с кодом: беседу проверяет `ConversationOperations.root` |
| 1.5 | 2026-12-06 | Тексты push — в каталоге API `apps/api/src/i18n` (KD-6) |
| 1.6 | 2026-12-23 | Уведомление не о беседе: событие `notice`, его доставка, уровень, payload и порядок добавления подвида (KD-8, Notice contract) |
| 1.7 | 2026-12-23 | Четвёртый отправитель события внимания — вопрос посреди шага (live-feed KD-4); Flow 1 сверен с ним |
| 1.8 | 2026-12-23 | Подвид `mcp_connection`: подключение к серверу MCP кончилось или кончается (Notice contract) |
| 1.9 | 2026-12-31 | Подвид `task_refused`: отказ отправки задачи или активности (Notice contract) |
| 1.10 | 2026-12-31 | По коду: состав строки `push_subscriptions` |
