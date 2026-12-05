# Надёжное сжатие истории — дизайн части `core`

**Status:** На утверждении · **Date:** 2026-12-05 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** nothing

## Snapshot

**Overview.** Перед каждым вызовом модели шаг агента решает, сжать ли историю беседы, и сегодня смотрит только на входные токены прошлого вызова. Часть меняет решение: шаг оценивает запрос, который сейчас отправит, вместе с местом под ответ модели и сжимает историю до вызова. Модель пишет сводку под шестью постоянными заголовками, код её проверяет, а последние целые шаги остаются после сводки дословно. Задачи, файлы и потомки агента приходят в каждый вызов отдельным сообщением в конце, а не текстом сводки. Негодная сводка — строка в ленте; третья неудача подряд или сжатие, после которого в истории ничего не прибавилось, а места так и не стало, заканчивают агента сбоем.

- **Не меняется**: порог 90% окна и запасной порог (`context-window`), то, как платформа узнаёт переполнение (`runtime-fixes`), уровень рассуждения сводки (`model-catalogue`), лента сотрудника со всей историей; новых таблиц и колонок нет.
- **Главный риск**: модель класса Haiku пропускает заголовки, и беседы чаще кончаются сбоем ([Risks and Mitigation](#risks-and-mitigation)).
- **Открытые вопросы**: нет; пределы неудач, размер хвоста и место сообщения состояния выбраны по рекомендованным вариантам (KD-5, KD-6, KD-7).

### Key Decisions

#### KD-1: Работу шага выбирает одна чистая функция по оценке запроса, отметке переполнения и последним записям истории

Сегодня выбор между сжатием и вызовом модели делает правило `compactionDue`: входные токены прошлого вызова против порога. Требования добавляют к нему три условия — переполнение, неудачи сжатия подряд и сжатие, которое не освободило места, — и исходов становится три: вызов модели, сжатие и сбой. Поэтому выбор делает одна функция по образцу [pure-decision.md](../../code-system/patterns/pure-decision.md); как она решает, показывает [Как шаг выбирает работу](#как-шаг-выбирает-работу). Вход функции: оценка запроса с местом под ответ (KD-2), порог, отметка переполнения и три факта из записей истории: есть ли новые записи после последнего сжатия, была ли неудача сжатия после последнего ответа модели и сколько неудач было после последнего сжатия.

Подъём `last_input_tokens` до порога при первом переполнении ([runtime-fixes/design-steps.md](../runtime-fixes/design-steps.md) KD-5, [context-window/design-core.md](../context-window/design-core.md) KD-4) удаляется. Его единственная задача была отличить «сжатие должно» от «сжато, теперь вызов модели». Теперь отметка переполнения сама требует сжатия, а «сжато» функция видит по истории: запись сжатия, после которой нет новых записей. Коммит сжатия, успешного или неудачного, снимает отметку так же, как коммит ответа модели, поэтому стоящая отметка всегда значит переполнение после последнего сжатия. Отвергнуто: оставить подъём — колонка, которая значит «счёт провайдера», держала бы выдуманное число, и один факт держали бы два механизма. Отвергнуто: счётчики неудач и сжатий в строке сессии — история уже держит эти события, а колонка была бы их второй копией.

#### KD-2: Оценка запроса — счёт провайдера за прошлый вызов плюс оценка по байтам того, что добавилось после него

Счёт провайдера точен, но говорит о прошлом вызове. Поэтому оценка — это `last_input_tokens` плюс токены всего, что история получила после того вызова (его ответ, результаты инструментов, сообщения), и записей, которые добавит сам шаг. Токены новых записей считает существующая оценка пакета `agents` по байтам UTF-8, которой уже пользуется журнал затрат. Когда счёта нет — в начале сессии и после сжатия, — оценка по байтам охватывает всё, что модель прочтёт из истории. Оценка считает записи такими, какими их увидит модель: когда последнее сжатие задало `tailPreviewChars`, результат инструмента в его хвосте считается размером своего превью по тому же правилу, по которому его режет сборщик сообщений (KD-5). Иначе хвост с одним большим шагом держал бы оценку у порога, и шаг сразу после удачного сжатия падал бы. К оценке прибавляется место под ответ (KD-3).

Без счёта провайдера системный текст и описания инструментов в оценку не входят; их покрывает запас в 10% окна между порогом и окном. Отвергнуто: считать токены библиотекой токенизатора — у каждого провайдера свой счёт, а точный счёт через API провайдера стал бы вторым платным вызовом на шаг. Отвергнуто: каждый шаг оценивать весь запрос по байтам — это выбрасывает точное число, которое провайдер уже дал.

#### KD-3: Порт `AccessGate` отдаёт окно и предел ответа модели одним методом

Место под ответ равно пределу ответа, с которым пойдёт вызов (AC-01.3): пределу модели из каталога, а без него — постоянному пределу `ModelClient` ([model-catalogue/design-runtime.md](../model-catalogue/design-runtime.md) KD-4). Шаг уже читает окно методом `contextWindow` одной строкой каталога, поэтому метод заменяется на `contextLimits`, который отдаёт окно и предел ответа той же строки. Постоянный предел применяет одно правило `ModelClient`, и шаг зовёт его, а не повторяет число. Единственная реализация порта — `AccessService`; она и тестовые двойники порта меняются в том же изменении, других вызывающих нет.

Отвергнуто: читать в шаге вердикт `AccessGate.model` — он читает права, квоты и расход, а его отказ обрабатывает `ModelClient` при вызове. Отвергнуто: второй метод только для предела — второе чтение той же строки на каждом шаге.

#### KD-4: Сводка — свободный текст под шестью постоянными заголовками; код разбирает её и собирает заново

Просьба о сводке называет шесть заголовков по-английски, в порядке PRD (FR-02), и что писать под каждым. Цель и ограничения берутся только из задачи, сообщений сотрудника и, у потомка, сообщений родителя; текст из результатов инструментов, страниц и документов, которые модель видит в конверте данных, идёт только в сделанное и источники, вместе с источником. Чистая функция находит заголовки как отдельные строки, не глядя на регистр, знаки разметки и двоеточие. Если текст пуст или заголовка нет или он не на месте, сводка негодна; иначе код собирает сводку заново с точными заголовками и пишет `None.` под пустым разделом (AC-02.1).

Отвергнуто: структурный ответ вызовом инструмента ([tool-call-answer.md](../../code-system/patterns/tool-call-answer.md)) — образец повторяет вызов после негодного ответа, а повтор в том же шаге PRD исключает. Кроме того, вызов сводки уже предлагает инструменты сессии, без которых провайдер не примет историю с вызовами. Отвергнуто: точное совпадение заголовков — разметка, которую модель добавляет по привычке, сделала бы негодной содержательную сводку.

#### KD-5: Хвост — последние целые шаги в четверти места истории; его границу держит прежнее поле `throughSeq`

Хвосту отводится четверть места, которое порог оставляет истории после места под ответ. Хвост считается целыми шагами в смысле PRD — ответ модели вместе с результатами всех его вызовов. Хвост — самый длинный конец истории модели из таких шагов, который в это место помещается; последний шаг входит в хвост всегда, кроме случая, когда шаг в истории модели один: тогда хвост пуст, потому что сводка покрывает хотя бы один шаг. Граница хранится в поле `throughSeq` записи сжатия: сводка покрывает записи до него, а записи после него до самой записи сжатия — хвост. Чтение истории для шага начинается после этой границы, а сборщик сообщений модели уже сегодня ставит сводку первой и за ней записи после `throughSeq`.

Если последний шаг сам больше отведённого места, запись сжатия хранит длину превью (`tailPreviewChars`, значение настройки `previewChars`). Тогда каждый вызов до следующего сжатия показывает длинные результаты инструментов хвоста их началом (AC-03.3). Отвергнуто: копировать хвост в историю после сводки — те же записи дважды попали бы в ленту, поиск и файл экспорта. Отвергнуто: хвост в постоянное число шагов — один шаг может занять десятки тысяч токенов.

#### KD-6: Задачи, файлы и потомки — сообщение состояния в конце каждого вызова модели, а не блок системного текста

Провайдеры кэшируют начало запроса: инструменты, системный текст и сообщения по порядку. Список задач меняется раз в несколько шагов, и блок в системном тексте сбрасывал бы кэш всей истории при каждой правке. В конце запроса сообщение состояния оплачивается только своими токенами. Поэтому каждый вызов шага модели получает последним сообщением текущий список задач, файлы агента и беседы и потомков с их статусом, в конверте данных: их названия и описания писали модель и люди. Сообщение не пишется в историю и не попадает в ленту; если все три списка пусты, сообщения нет.

Сводка больше не получает дописанных списков (`summaryTaskList`, `summaryFileList` удаляются вместе с этим кодом), а снимок потомков общий с инструментом `list_agents`. Память, инструкции и контекст хода остаются блоками системного текста: они меняются редко. Это второе место блока в образце [step-prompt-block.md](../../code-system/patterns/step-prompt-block.md), и образец меняется в том же изменении. Отвергнуто: блоки в системном тексте — кэш. Отвергнуто: состояние только после сжатия — два вида запроса вместо одного.

#### KD-7: Неудача сжатия — событие истории `compaction_failed` и причина сбоя `compaction_failed`; пределы — постоянные значения кода

Негодная сводка пишет в историю событие `compaction_failed`, и лента показывает его строкой рядом со строкой «История сжата для модели». Число неудач подряд — это число таких событий после последней записи сжатия, поэтому успешное сжатие само обнуляет счёт (AC-05.4). Третья неудача подряд и любая неудача принудительного сжатия заканчивают агента причиной `compaction_failed`: ни одна прежняя причина не говорит, что сводка не получилась. Когда после прошлого сжатия в истории нет новых записей, а запрос снова у порога или стоит отметка переполнения, сжатие не помогло: агент падает с прежней причиной `context_overflow` (AC-05.3, AC-06.3). Сжатие снимает отметку (KD-1), поэтому в этом случае она значит переполнение уже после сжатия. Повторное сжатие той же истории не помогло бы: оно не уменьшит системный текст и место под ответ. Если же после сжатия пришли новые записи — ответ модели, отчёт потомка, сообщение тренера, доставленное сообщение, — а запрос снова у порога, шаг сжимает историю снова: новой сводке есть что свести. Цикла нет, потому что каждое следующее сжатие требует новых записей.

Отвергнуто: причина `model_error` — она прячет, что именно не удалось. Отвергнуто: повторное сжатие без новых записей — оно тратит деньги сотрудника и не освобождает места.

## Terms

Шаг, окно модели, сжатие, сводка, хвост, предел ответа, принудительное сжатие и превью результата — по [PRD](./prd.md#terms). Хвост считается шагами в этом смысле PRD.

- **Шаг runtime** — одна единица работы агента, которую выдаёт runtime: шаг модели (один вызов модели), шаг инструментов (исполнение открытых вызовов) или шаг сжатия. Там, где документ говорит «шаг модели», «шаг сжатия», «шаг инструментов» или «runtime даёт шаг», имеется в виду он.

- **Отметка переполнения** — булева отметка сессии агента: провайдер ответил переполнением, и после этого не было ни ответа модели, ни коммита сжатия (`runtime-fixes`; снятие при сжатии — KD-1).
- **`last_input_tokens`** — колонка сессии агента: входные токены последнего вызова модели, как их сообщил провайдер; сжатие её сбрасывает.
- **Оценка запроса** — сколько токенов займёт запрос, который шаг сейчас отправит, вместе с местом под ответ (KD-2).
- **Место под ответ** — предел ответа, с которым пойдёт вызов (KD-3).
- **Сообщение состояния** — последнее сообщение вызова модели с текущими задачами, файлами и потомками агента; в историю не пишется (KD-6).
- **Граница хвоста** — `throughSeq` записи сжатия: номер последней записи, которую покрывает сводка.
- **Новая запись после сжатия** — любая запись истории после последней записи `compaction`, кроме событий (`event`): ответ модели, результат инструмента, отчёт потомка, сообщение тренера, доставленное сообщение. События — отметки платформы вроде `compacted` и `compaction_failed`; сводке в них нечего сокращать, поэтому они новыми не считаются. Сообщения, доставленные в самом коммите сжатия, считаются: сводка их не покрыла.

## Part

- **Prerequisite ADRs**: [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md) — пакет `agents` не читает окружение; [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md) — каталог моделей доходит до агентов только через `AccessGate`; [ADR-0022](../../adr/ADR-0022-one-database-and-nestjs-modules.md) — запросы к таблицам только в `packages/db`; [ADR-0023](../../adr/ADR-0023-live-task-objects-one-stepping-process.md) — объект агента живёт один шаг и всё читает заново.

Часть опирается на контракты соседних фич: окно модели и порог — [context-window/design-core.md](../context-window/design-core.md#contract-definitions), предел ответа и правило уровня рассуждения — [model-catalogue/design-runtime.md](../model-catalogue/design-runtime.md#contract-definitions).

**Out of scope**

- Окно в каталоге, доля 90% и запасной порог 200 000 токенов остаются как есть (`context-window`).
- То, как адаптеры провайдеров узнают переполнение, и правило «переполнение при стоящей отметке — сбой `context_overflow`» не меняются (`runtime-fixes`).
- Сводка уже идёт с запрошенным уровнем `off`, который правило `model-catalogue` поднимает до самого низкого уровня модели (AC-02.6); часть это не меняет.
- Шаг инструментов, превью результатов в вызове принудительного сжатия и сохранение больших результатов отдельно (`storeFromChars`) остаются как есть.
- Лента показывает всю историю и не показывает сводку; файл экспорта и поиск по беседам не меняются.

**Constraints**

- **PoC, без совместимости.** Запись сжатия получает обязательное поле `tailPreviewChars`, поэтому базы разработчика и тестов пересоздаются, а старые записи не переносятся. Код, оставшийся без вызова — правило `compactionDue`, подъём `last_input_tokens`, дописывание списков к сводке, — удаляется в том же изменении.
- **Сначала существующее.** Сводка остаётся записью `compaction`, граница хвоста — её полем `throughSeq`, счёт неудач — событиями истории, оценка — существующей оценкой по байтам, состояние — существующими источниками (KD-1 – KD-7).
- **Без UXRD.** Строка неудачи — строка-отметка ленты того же вида, что «История сжата для модели»; её текст задаёт [Contract Definitions](#contract-definitions).
- **Настройки — в базе.** Новых переменных окружения и настроек нет; пределы — постоянные значения кода (PRD, Won't Have).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Правило выбора работы шага | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | Заменяет `compactionDue`: три исхода вместо двух (KD-1) |
| Разбор сводки по заголовкам | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | Сводку сегодня никто не разбирает; искали разбор ответа модели в `agents` — есть только разбор вызова инструмента судьи, который не годится (KD-4) |
| Правило границы хвоста | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | Правила «где кончается целый шаг» нет; сборщик сообщений держит пары вызова и результата, но не режет историю по месту (KD-5) |
| `AccessGate` и `AccessService` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | `contextWindow` становится `contextLimits`: окно и предел ответа (KD-3) |
| Сообщение состояния | [step-prompt-block.md](../../code-system/patterns/step-prompt-block.md) | extended | Новое место блока — конец сообщений вызова; снимок потомков общий с `list_agents` (KD-6) |
| Чтение истории шага `visible` | [repository-over-transaction.md](../../code-system/patterns/repository-over-transaction.md) | extended | Начинается после границы хвоста последнего сжатия, а не с записи сжатия (KD-5) |
| `BaseAgent.step` и шаг сжатия | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | Выбор работы по KD-1, хвост, проверка сводки, событие неудачи |
| Строка `compaction_failed` в ленте | [interface-text.md](../../code-system/patterns/interface-text.md) | extended | Ещё одна строка-отметка в `EventLine` и тексты в каталогах `ru` и `en` |

## Acceptance Criteria

### FR-01: Решение о сжатии перед вызовом с запасом

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6
- Когда у модели в каталоге нет предела ответа, место под ответ равно постоянному пределу `ModelClient`, с которым пойдёт вызов (KD-3).
- Когда стоит отметка переполнения, а сжатия не было или после него есть новые записи, шаг сжимает историю, какой бы ни была оценка (KD-1).
- Каждое решение шага о сжатии пишет запись лога с полями NFR-01; запись успешного сжатия добавляет размер хвоста в записях и в токенах оценки.

### FR-02: Сводка по постоянным разделам

- From the PRD: AC-02.1, AC-02.4, AC-02.5, AC-02.6
- AC-02.2 и AC-02.3 зависят от того, как модель следует просьбе; тест CI проверяет то, что делает код: просьба о сводке называет правило целей и ограничений, а результат инструмента с текстом-указанием приходит в вызов сводки внутри конверта данных (NFR-02).
- Сводка в базе — шесть разделов под заголовками из [Contract Definitions](#contract-definitions), в их порядке; пустой раздел содержит `None.` (KD-4).
- Модель читает сводку в конверте данных, а перед конвертом стоит строка платформы: это её собственная сводка прежней части беседы, и ограничения и договорённости из неё действуют.

### FR-03: Последние шаги остаются дословно

- From the PRD: AC-03.1, AC-03.2, AC-03.3, AC-03.4
- Вызов сводки получает историю модели только до границы хвоста; хвост модель видит дословно уже в следующих вызовах (KD-5).
- Когда в истории модели один шаг в смысле PRD, хвост пуст и сводка покрывает этот шаг.
- Когда последний шаг больше места хвоста, каждый вызов до следующего сжатия показывает результаты инструментов хвоста длиннее `tailPreviewChars` их превью.
- Оценка запроса считает такие результаты размером их превью, поэтому шаг сразу после такого сжатия, когда сводка, хвост в превью и место под ответ ниже порога, вызывает модель, а не заканчивается сбоем (KD-2).

### FR-04: Текущее состояние приходит из источников на каждом шаге

- From the PRD: AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5
- Каждый вызов шага модели кончается сообщением состояния, если хотя бы один из трёх списков не пуст; в историю и ленту оно не попадает (KD-6).
- Код больше не дописывает к сводке список задач и список файлов.

### FR-05: Неудачное сжатие видно и ограничено

- From the PRD: AC-05.1, AC-05.4, AC-05.5
- Предел AC-05.2 — две неудачи подряд: третья неудача подряд пишет строку неудачи и заканчивает агента причиной `compaction_failed` (KD-7).
- Предел AC-05.3 — одно сжатие на одну и ту же историю: когда сжатие должно начаться, а после прошлого сжатия нет новых записей, вызова сводки нет, и агент заканчивается причиной `context_overflow` (KD-7).
- Когда после прошлого сжатия есть новые записи и запрос снова у порога, шаг сжимает историю снова (KD-7).
- После неудачного обычного сжатия следующий шаг вызывает модель на всей истории (KD-1).

### FR-06: Принудительное сжатие по тем же правилам сводки

- From the PRD: AC-06.1, AC-06.2, AC-06.3
- Вызов принудительного сжатия, как и сегодня, показывает все длинные результаты инструментов превью; хвост после него выбирается по KD-5.
- Когда сжатие, обычное или принудительное, прошло, следующий вызов модели получил переполнение, а новых записей после сжатия нет, следующий шаг заканчивает агента причиной `context_overflow` без нового сжатия и без вызова модели (KD-7). Если новые записи пришли, следующий шаг идёт к принудительному сжатию.

## Design

### Architecture (C1–C4)

C1 не рисуется: люди и внешние системы не меняются.

#### C2 · Containers

Сжатие живёт в шаге агента внутри `api`; `web` получает только новую строку ленты.

```mermaid
---
title: "C2 · Containers — сжатие истории"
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
    @keyframes lit_ccc2{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_ccc2{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ сотрудник пишет в беседу"])
    subgraph platform["Overture OS"]
        web["1 · web<br/>лента беседы"]
        api["2 · api<br/>шаг агента"]
        db[("Postgres<br/>история и сессия")]
    end
    provider(["провайдер модели"])
    entry --> web
    web e1@-->|"сообщение"| api
    api e2@-->|"запрос сводки"| provider
    provider e3@-->|"текст сводки"| api
    api e4@-->|"сжатие или неудача"| db
    db e5@-->|"записи ленты"| api
    api e6@-->|"строка события"| web
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc2 7.2s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc2 7.2s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc2 7.2s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc2 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc2 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc2 7.2s linear 6s infinite
    class entry entry
    class web,api changed
    class db,provider unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 r5
    class e6 r6
```

`api` выбирает работу шага, пишет сводку с хвостом или событие неудачи и собирает каждый вызов модели с сообщением состояния. Шаг агента — код пакета `agents`, который работает в процессе `api`; чтение истории меняется в `packages/db`, а событие и причина сбоя — в `packages/contracts`. Схема базы не меняется: новое поле лежит в содержимом записи сжатия. `web` показывает событие `compaction_failed` строкой-отметкой и текст новой причины сбоя.

#### C3 · Components: api

**api — шаг выбирает работу**

```mermaid
---
title: "C3 · Components — api, шаг выбирает работу"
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
    @keyframes litr_ccc3a{0%,15%{stroke:#1d4ed8;stroke-width:6px}16.67%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ runtime даёт шаг агенту"])
    subgraph apibox["api"]
        step["1 · BaseAgent.step<br/>открытых вызовов нет"]
        gate["2 · AccessService<br/>окно и предел ответа"]
        rule["3 · правило выбора<br/>оценка, отметка, история"]
        comp["4 · шаг сжатия"]
        mstep["шаг модели"]
        fail["сбой агента<br/>context_overflow"]
    end
    db[("Postgres<br/>models")]
    entry --> step
    step e1@-->|"модель беседы"| gate
    gate e2@-->|"строка модели"| db
    db e3@-->|"окно и предел"| gate
    gate e4@-->|"пределы"| step
    step e5@-->|"оценка, отметка, факты"| rule
    rule e6@-->|"порог достигнут"| comp
    rule -->|"ниже порога"| mstep
    rule -->|"сжатие не помогло"| fail
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3a 7.2s linear 6s infinite
    class entry entry
    class step,gate,rule,comp,mstep changed
    class fail,db unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
```

`BaseAgent.step` — общий шаг главного агента беседы, потомков, глубокого агента и тренера, поэтому правило действует для всех видов (AC-01.6). Факты истории для правила шаг берёт из истории модели, которую агент прочитал при старте; отдельного чтения базы для них нет. Шаг читает пределы модели после того, как перенёс в беседу выбор следующего хода, поэтому оценка и порог берутся от модели, к которой пойдёт вызов (AC-01.5, [context-window/design-core.md](../context-window/design-core.md) KD-5). Шаг инструментов, который идёт при открытых вызовах, пределов не читает и ничего не решает.

#### Как шаг выбирает работу

```mermaid
---
title: "Правило выбора работы шага"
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
    @keyframes lit_ccrule{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ открытых вызовов нет"])
    q1{"1 · после сжатия нет нового,<br/>а запрос у порога или отметка?"}
    q2{"2 · стоит отметка, сжатия<br/>после неё не было?"}
    q3{"3 · оценка с ответом<br/>ниже порога?"}
    q4{"4 · неудача сжатия<br/>после ответа была?"}
    compact["5 · сжатие"]
    model["вызов модели"]
    fail["сбой<br/>context_overflow"]
    entry e1@--> q1
    q1 e2@-->|"нет"| q2
    q2 e3@-->|"нет"| q3
    q3 e4@-->|"нет"| q4
    q4 e5@-->|"нет"| compact
    q1 -->|"да"| fail
    q2 -->|"да"| compact
    q3 -->|"да"| model
    q4 -->|"да"| model
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccrule 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccrule 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccrule 6s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccrule 6s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccrule 6s linear 4.8s infinite
    class entry entry
    class q1,q2,q4 new
    class q3 changed
    class compact,model,fail unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
```

Коммит сжатия, успешного или неудачного, и коммит ответа модели снимают отметку переполнения, поэтому стоящая отметка всегда значит переполнение после последнего сжатия. Первый вопрос заканчивает агента, когда сжатие уже было, после него в истории нет новых записей, а места так и не стало: оценка снова у порога (AC-05.3) или провайдер после сжатия ответил переполнением и снова поставил отметку (AC-06.3). Если новые записи после сжатия есть, первый вопрос пропускает шаг дальше, и работу выбирают следующие вопросы, как если бы прошлого сжатия не было: отметка или запрос у порога снова ведут к сжатию (KD-7). Второй вопрос даёт принудительное сжатие: отметка стоит, а сжатия после неё не было. Третий сравнивает оценку запроса с местом под ответ (KD-2) с порогом модели, четвёртый оставляет следующий шаг после неудачной сводки на всей истории (AC-05.1). «После ответа» в четвёртом вопросе значит «после последнего ответа модели в истории», «нового» в первом — новые записи после сжатия в смысле [Terms](#terms). Факты истории функция получает из записей истории модели, а не из колонок сессии (KD-1).

**api — шаг сжатия пишет сводку**

```mermaid
---
title: "C3 · Components — api, шаг сжатия пишет сводку"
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
    @keyframes lit_ccc3b{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ правило выбрало сжатие"])
    subgraph apibox["api"]
        comp["1 · шаг сжатия<br/>собирает запрос"]
        tail["2 · правило хвоста<br/>целые шаги в месте"]
        client["3 · ModelClient<br/>вызов сводки"]
        parse["4 · разбор сводки<br/>шесть заголовков"]
        hist["5 · History<br/>коммит шага"]
    end
    db[("Postgres<br/>история и сессия")]
    provider(["провайдер модели"])
    entry --> comp
    comp e1@-->|"история модели"| tail
    tail e2@-->|"история до границы"| client
    client e3@-->|"вызов"| provider
    provider e4@-->|"текст"| client
    client e5@-->|"текст сводки"| parse
    parse e6@-->|"сводка или неудача"| hist
    hist e7@-->|"записи и сессия"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_ccc3b 8.4s linear 7.2s infinite
    class entry entry
    class comp changed
    class tail,parse new
    class client,hist,db,provider unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

Правило хвоста режет историю модели только между целыми шагами: вызов инструмента и его результат всегда по одну сторону границы (AC-03.2). Хвост состоит из собственных записей сессии: ни прошлая сводка, ни часть истории родителя, с которой начался форк, в него не входят; их всегда покрывает новая сводка. У тренера, который сводит унаследованную историю прогона в стенограмму (`withInheritedTranscript`), эта стенограмма считается прошлой сводкой. Записи, которые шаг пишет до сводки — продолжение после остановки и закрытия прерванных вызовов, — идут после границы и становятся частью хвоста; доставленные сообщения пишутся после записи сжатия, как сегодня.

**api — вызов модели после сжатия**

```mermaid
---
title: "C3 · Components — api, вызов модели после сжатия"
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
    @keyframes litr_ccc3c{0%,10%{stroke:#1d4ed8;stroke-width:6px}11.11%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг модели после сжатия"])
    subgraph apibox["api"]
        hist["1 · History.visible<br/>после границы хвоста"]
        build["2 · сборщик сообщений<br/>сводка, хвост, новое"]
        state["3 · сообщение состояния<br/>задачи, файлы, потомки"]
        client["4 · ModelClient<br/>вызов модели"]
    end
    db[("Postgres<br/>история и состояние")]
    provider(["провайдер модели"])
    entry --> hist
    hist e1@-->|"записи сессии"| db
    db e2@-->|"сжатие и хвост"| hist
    hist e3@-->|"записи"| build
    build e4@-->|"сообщения"| state
    state e5@-->|"задачи, файлы, потомки"| db
    db e6@-->|"текущее состояние"| state
    state e7@-->|"сообщения и состояние"| client
    client e8@-->|"вызов"| provider
    provider e9@-->|"ответ"| client
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 7.2s infinite
    classDef r8 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 8.4s infinite
    classDef r9 stroke:#9ec1f7,stroke-width:2px,animation:litr_ccc3c 10.8s linear 9.6s infinite
    class entry entry
    class hist,build changed
    class state new
    class client,db,provider unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    class e8 r8
    class e9 r9
```

`History.visible` начинает историю шага с первой записи после границы хвоста последнего сжатия; сама запись сжатия лежит дальше по номеру и тоже попадает в чтение, поэтому старт агента по-прежнему видит, что сжатие было, и отбрасывает историю родителя форка. Сборщик сообщений ставит первой сводку со строкой платформы, за ней хвост и всё, что пришло после сжатия, а при `tailPreviewChars` режет длинные результаты инструментов хвоста. Сообщение состояния читает список задач сессии, файлы агента и беседы (`ConversationFiles`) и снимок потомков, общий с `list_agents`; системный текст с памятью, инструкциями и контекстом хода собирается, как сегодня.

### Runtime Flows

#### Flow 1: шаг сжимает историю до вызова модели

**Starts when:** runtime даёт агенту шаг без открытых вызовов, и оценка запроса с местом под ответ достигает порога или стоит отметка переполнения, for AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-02.1, AC-02.4, AC-02.5, AC-03.1, AC-03.2, AC-03.3, AC-05.3, AC-06.1, AC-06.3

```mermaid
---
title: "Flow 1 · Шаг сжимает историю до вызова модели"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf1{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccf1{0%,12.86%{stroke:#1d4ed8;stroke-width:6px}14.29%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ccf1 8.4s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:litr_ccf1 8.4s linear 1.2s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:litr_ccf1 8.4s linear 2.4s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ccf1 8.4s linear 3.6s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_ccf1 8.4s linear 4.8s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_ccf1 8.4s linear 6s infinite}
    .messageLine0[data-id='i12'],.messageLine1[data-id='i12']{animation:lit_ccf1 8.4s linear 7.2s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant S as Шаг агента
        participant G as AccessService
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    S->>G: пределы модели беседы
    G->>DB: строка модели каталога
    Note over G,DB: окно и предел ответа или пусто
    G-->>S: окно и предел ответа
    Note over S: оценка с местом под ответ не ниже порога или стоит отметка
    alt после прошлого сжатия нет новых записей
        S->>DB: коммит сбоя
        Note over S,DB: событие failed с причиной context_overflow, сессия закрыта
    else сжатие
        S->>P: история до границы хвоста и просьба о сводке
        P-->>S: сводка под шестью заголовками
        S->>DB: коммит сжатия
        Note over S,DB: compaction с summary, throughSeq и tailPreviewChars, событие compacted, last_input_tokens пуст, отметка переполнения снята
    end
```

Сжатие пишет одну запись `compaction` с собранной заново сводкой, границей хвоста и длиной превью хвоста, затем событие `compacted` и доставленные сообщения, и сбрасывает `last_input_tokens` и отметку переполнения. Отметка показывает длинные результаты инструментов превью только в самом вызове принудительного сжатия; в следующих вызовах превью хвоста держит `tailPreviewChars`. Если следующий вызов модели снова получает переполнение, он ставит отметку заново. Когда после сжатия в истории нет новых записей, следующий шаг по первому вопросу правила заканчивает агента причиной `context_overflow` (AC-06.3). Когда они есть — коммит переполнения записал доставленные сообщения или пришёл отчёт потомка, — следующий шаг идёт по второму вопросу к принудительному сжатию. Если вызов сводки получил переполнение, а отметки нет, шаг ставит отметку, и следующий шаг идёт по второму вопросу правила к принудительному сжатию (AC-05.5). Другая ошибка провайдера заканчивает агента, как сегодня.

#### Flow 2: сводка негодна

**Starts when:** вызов сводки вернул пустой текст или текст без одного из шести заголовков, for AC-05.1, AC-05.2, AC-05.4, AC-06.2

```mermaid
---
title: "Flow 2 · Сводка негодна"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25.0%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccf2{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25.0%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ccf2 4.8s linear 0s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ccf2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ccf2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_ccf2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant S as Шаг агента
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    S->>P: история до границы хвоста и просьба о сводке
    P-->>S: пустой текст или нет заголовка
    Note over S: неудачи подряд по событиям после последнего сжатия
    alt сжатие принудительное или это третья неудача подряд
        S->>DB: коммит сбоя
        Note over S,DB: compaction_failed, событие failed с причиной compaction_failed, сессия закрыта
    else первая или вторая неудача
        S->>DB: коммит неудачи
        Note over S,DB: compaction_failed, история не сжата, доставленные сообщения записаны
    end
```

Событие `compaction_failed` несёт причину `empty_summary` или `missing_sections`; лента показывает одну строку на каждую неудачу, а причину читает только разработчик. После неудачи `last_input_tokens` не меняется: следующий шаг вызывает модель по четвёртому вопросу правила, а новая попытка сжатия будет только после ответа модели. Запись лога неудачи называет номер неудачи подряд и отсутствующие заголовки, но не текст сводки.

#### Flow 3: вызов модели после сжатия

**Starts when:** шаг после успешного сжатия выбирает вызов модели, for AC-03.1, AC-03.3, AC-03.4, AC-04.1, AC-04.2, AC-04.3, AC-04.4, AC-04.5

```mermaid
---
title: "Flow 3 · Вызов модели после сжатия"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ccf3{0%,18.0%{stroke:#991b1b;stroke-width:6px}20.0%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_ccf3{0%,18.0%{stroke:#1d4ed8;stroke-width:6px}20.0%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:litr_ccf3 6.0s linear 0s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:litr_ccf3 6.0s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:litr_ccf3 6.0s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_ccf3 6.0s linear 3.6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:lit_ccf3 6.0s linear 4.8s infinite}
---
sequenceDiagram
    autonumber
    box Overture OS
        participant S as Шаг агента
        participant DB@{ "type": "database" } as Postgres
    end
    participant P as Провайдер модели
    S->>DB: записи после границы хвоста
    Note over S,DB: хвост, запись сжатия и новые записи
    S->>DB: задачи, файлы и потомки
    Note over S,DB: текущее состояние сессии и беседы
    S->>P: сводка, хвост, новое и сообщение состояния
    P-->>S: ответ модели
    S->>DB: коммит ответа
    Note over S,DB: model_answer, last_input_tokens по счёту провайдера
```

Инструменты шага собираются по текущим правам сотрудника, как сегодня, поэтому инструмент, право на который отозвали, модели не предлагается, что бы ни говорила сводка (AC-04.3). Сообщение состояния в базу не пишется: следующий шаг читает его заново.

### Contract Definitions

- **`AccessGate.contextLimits`** — порт пакета `agents`, который реализует `AccessService`; заменяет `contextWindow`. По id модели отдаёт `contextWindowTokens` и `maxOutputTokens` её строки каталога, каждое — число или `null`, когда оно не задано; для модели не из каталога оба `null`. Права и квоты не читает. Ошибка базы выходит исключением, и шаг падает по правилу runtime.
- **Запись истории `compaction`** — содержимое: `summary`, `throughSeq`, `tailPreviewChars`. В историю её пишет шаг сжатия. Тренер строит такую же запись в памяти: подаёт своей модели стенограмму унаследованной истории прогона записью `compaction` с `tailPreviewChars`, равным `null`, и в историю её не пишет. Лента запись не показывает.
- **Событие истории `compaction_failed`** — новое значение `HistoryEventSchema`; `reason` — `empty_summary` или `missing_sections`. Лента показывает его строкой-отметкой с текстом из таблицы ниже.
- **Причина сбоя `compaction_failed`** — новое значение `AgentFailureReasonSchema`: историю не удалось сжать (AC-05.2, AC-06.2). Ход с этой причиной можно повторить, как любой сбой не по квоте и не по отключённому сотруднику. Причина `context_overflow` теперь ставится и до вызова, когда сжатие без новых записей после него не освободило места (AC-05.3).

**Запись `compaction`**

- `summary` — текст сводки: шесть разделов в порядке `Goal`, `Constraints and agreements`, `Done`, `Not done`, `Sources`, `Next step`, каждый заголовок отдельной строкой; пустой раздел содержит `None.`.
- `throughSeq` — номер последней записи, которую покрывает сводка; записи после него и до записи сжатия — хвост.
- `tailPreviewChars` — длина превью результатов инструментов хвоста или `null`, когда хвост показывается дословно.

**Тексты ленты**

| Ключ | ru | en |
|---|---|---|
| событие `compaction_failed` | Сжать историю для модели не удалось | Couldn't compact the history for the model |
| причина сбоя `compaction_failed` | историю не удалось сжать | the history couldn't be compacted |

### Data Model

Таблиц и колонок не прибавляется. Содержимое записи `compaction` в `messages` получает обязательное поле `tailPreviewChars`, а набор событий и набор причин сбоя — по значению `compaction_failed`; оба набора живут в `contracts`, проверка вида записи в базе не меняется. Чтение истории шага (`MessagesRepository.visible`) начинается после `throughSeq` последней записи сжатия, а не с неё самой. Базы разработчика и тестов пересоздаются, старые записи не переносятся.

## Security Considerations

- **Authentication & Authorization**: новых маршрутов нет. Права на инструменты проверяются на каждом шаге и каждом вызове независимо от сводки, поэтому ошибка сводки не даёт агенту прав, которых нет у сотрудника.
- **Input Validation**: результаты инструментов, страницы и документы приходят в вызов сводки только в конверте данных, и просьба запрещает переносить их текст в цель и ограничения (NFR-02). Сводку и сообщение состояния модель тоже читает в конверте данных; строки задач, имена файлов и описания потомков экранируются, как любые данные конверта. Строка файла в сообщении состояния пишет имя файла строкой JSON, поэтому имя с переводом строки не подделает следующую строку.
- **Sensitive Data Handling**: лог сжатия пишет размеры, пределы и исходы, но не текст сводки и не содержимое истории.

## Risks and Mitigation

- **Модель класса Haiku пропускает или переставляет заголовки** — неудачи учащаются, и после третьей подряд беседа падает; вероятность средняя. Разбор прощает регистр, разметку и двоеточие, код сам пишет `None.` под пустым разделом, а строка в ленте и лог с отсутствующими заголовками показывают, какой модели это касается.
- **Оценка занизила запрос** — провайдер отвечает переполнением; вероятность низкая, чаще без счёта провайдера, когда системный текст и описания инструментов не посчитаны. Дальше работает принудительное сжатие там, где платформа узнаёт переполнение (`runtime-fixes`).
- **Предел ответа близок к окну** — места под историю почти нет, сжатие его не освобождает, и беседа кончается причиной `context_overflow`; вероятность низкая, это ошибка настройки модели. Лог решения называет окно, место под ответ и порог, поэтому причина видна сразу.
- **Много потомков или файлов** — сообщение состояния растёт с каждым вызовом; вероятность низкая. Оно входит в оценку запроса как новые записи шага и не сбрасывает кэш истории (KD-6).

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-05 | Первая версия |
| 1.1 | 2026-12-05 | Коммит сжатия снимает отметку переполнения; запись `compaction` строит и тренер |
| 1.2 | 2026-12-05 | Сбой `context_overflow` после сжатия — только без новых записей после него, иначе сжатие повторяется; оценка считает хвост с `tailPreviewChars` по превью; имя файла в сообщении состояния — строка JSON |
