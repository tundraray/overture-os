# Харнесс для малых моделей — Design Document — core

**Status:** Draft · **Date:** 2026-11-21 · **PRD:** [prd.md](./prd.md) · **UXRD:** нет · **Depends on:** ничего — первая часть

## Snapshot

**Overview.** Агент на малой модели часто ошибается мелко: путает аргументы, упирается в предел длины ответа, повторяет один и тот же запрос. Цикл агента в пакете `agents` объясняет модели каждую такую неудачу. Каждое объяснение платформа пишет в текст результата вызова или в уведомление, которые модель уже читает. Проверка вызова сверяет аргументы MCP-вызова со схемой инструмента до отправки, а отдельное правило по вызовам текущего хода останавливает третий одинаковый вызов. Обрезанный ответ даёт агенту ещё один шаг: сабагент пишет отчёт заново, а беседа продолжает ответ с недописанного места, пока не напишет всё, о чём просил сотрудник. Пустую сводку сжатия обрабатывает [context-compaction](../context-compaction/design-core.md) (KD-7), а журнал шага модели пишет, какие инструменты модель видела и какие выбрала. Когда модель отказывается отвечать, ход кончается сбоем, а то, на что она отказалась отвечать, не уходит в следующие запросы (KD-8). Пустой ответ там, где агенту нужен ответ, тоже кончается сбоем (KD-9).

- **Не меняется**: история и её виды записей, сохранённые результаты вызовов; в вебе новое — только тексты исчерпанного предела ответа (KD-3), отказа модели отвечать (KD-8) и пустого ответа (KD-9).
- **Главный риск**: проверка по схеме отклонит аргументы, которые сервер принял бы (ложный отказ); его смягчают текст ошибки и пропуск непроверяемых схем.
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Модель узнаёт причину неудачи из текста записи `tool_result` или из записи `notice`; новых видов записей и полей для причины нет

Всё, что модель видит из истории, строит одна функция `toolResultOf`: для неуспешного вызова она пишет `[<исход>: <причина>]` и с новой строки текст записи, а перед комментарием сотрудника на отклонённой карточке — что отказал он ([design-refusal-texts.md](./design-refusal-texts.md), KD-3). Платформа заполняет этот текст: ошибку аргументов, причину сбоя, предупреждение о неизвестном исходе, подсказку при повторе и пометку о повторе после результата. Обрезанный ответ объясняется записью `notice`, как и отказ координатору закончить работу. Полный сохранённый результат вызова в `tool_results` текст платформы не получает никогда: часть `evidence` ищет цитаты именно там.

Отвергнуты: отдельное структурированное поле подробности в `tool_result` — его пришлось бы добавить в две схемы записи и научить `toolResultOf` его показывать, а модель всё равно прочла бы тот же текст. Поле `refusalDetail` занято подробностью отказа модели и имеет её форму.

#### KD-2: Аргументы MCP-вызова проверяет `checkCall` валидатором JSON Schema, который уже лежит в клиенте MCP (`@modelcontextprotocol/client/validators/ajv`)

Схема аргументов MCP-инструмента — произвольная JSON Schema, которую сервер прислал в `tools/list`, а платформа сохранила в `mcp_servers.tools`. Клиент MCP 2.4.0, который пакет `agents` уже объявляет, отдаёт подпутём `validators/ajv` класс `AjvJsonSchemaValidator` со своей копией ajv 8.18 и форматами. Он понимает JSON Schema 2020-12, 2019-09, draft-07 и draft-06 и возвращает текст ошибки, который называет аргумент и ожидание (прочитано в `dist` пакета, не запускалось); допустимые значения перечня добавляет [design-refusal-texts.md](./design-refusal-texts.md), KD-2. Новой зависимости нет. Схема с неизвестным диалектом, схема, которая не компилируется, и исключение во время самой проверки дают один исход: `check` пропускает вызов без проверки и сообщает вызывающему, почему, а вызывающий пишет это в журнал (AC-02.3).

Проверка идёт по копии `inputSchema`, из которой функция `withoutServerOnlyKeywords` убрала `pattern`, `patternProperties` и `format` на любой глубине; эти ключевые слова проверяет сервер. Регулярное выражение из схемы сервера или формат, уязвимый к ReDoS, выполнялся бы синхронно в процессе API и мог бы заблокировать его цикл событий для всех пользователей. Типы, обязательные поля, `enum`, лишние свойства и числовые границы платформа проверяет сама.

Для каждого проверяемого вызова `check` собирает новый `AjvJsonSchemaValidator`, и так задумано: общий движок ajv находит схему по её `$id`, поэтому у двух инструментов с одинаковым `$id` вызовы одного сервера проверялись бы по схеме другого. Встроенные инструменты проверяются своими zod-схемами, и текст ошибки строится из их issues.

Отвергнуты: `z.fromJSONSchema` из zod 4.6.7 — помечен как полуэкспериментальный и переводит в zod не каждую конструкцию. `ajv` отдельной зависимостью — вторая копия того, что уже приходит с клиентом MCP.

#### KD-3: Обрезку видит `ModelClient` по причине завершения; сабагент пишет отчёт заново, а беседа продолжает ответ

`ModelClient.call` отдаёт в ответе модели признак `cutOff`: модель не дописала ответ. Это причина завершения `length` (упор в предел длины) или `interrupted` (провайдер закрыл поток, не назвав причины). AI SDK приводит упор в предел у Anthropic, Google и OpenAI-совместимых провайдеров к `length`, а закрытый поток Anthropic — к `interrupted`. На закрытый поток OpenAI-совместимого провайдера SDK даёт ошибку `Response stream ended without a finish reason.`. Клиент хода превращает её в `interrupted`, когда до обрыва пришли текст или вызов инструмента; иначе это ошибка модели.

Правило «обрезанный текст не отчёт» держит общий `endOfTurn`: у агента без исполнителя ответа текст стал бы отчётом, и для обрезанного ответа он возвращает `notice` с просьбой написать отчёт заново, короче. Агент с незаконченными потомками ждёт: его текст не отчёт, а уведомление разбудило бы его раньше потомков. Текст координатора с исполнителем ответа отчётом не становится, и правило его не касается.

Правило беседы держит `ChatAgent.endOfTurn`. Непустой обрезанный текст сотрудник уже видит, поэтому он остаётся, а беседа получает `notice`, даже когда сабагенты ещё работают. Уведомление просит продолжать, пока не написано всё, о чём просил сотрудник, и начать с недописанной фразы или пункта списка с тем же номером, а внутри блока кода — открыть блок снова и начать с недописанной строки целиком; не повторять ничего до этого места. Ещё оно просит не упоминать обрыв, а если ответ уже был целым, не писать ничего. Если остаток не помещается в один ответ, уведомление приходит снова. Оно несёт отметку `goesOn: true`, по которой его узнают правила хода и лента. Пустой необрезанный ответ после такой просьбы значит, что добавить нечего (KD-9).

Когда предел длины исчерпан до первого текста или вызова, пустого ответа клиент хода не получает: Mastra бросает ошибку `AGENT_STREAM_ERROR` с причиной завершения `length`, а клиент хода передаёт её дальше как `ProviderStreamError`. По причине завершения в этой ошибке `ModelClient` возвращает `model_error` с причиной `answer_limit`, и расход вызова остаётся в учёте. Ход падает с «Повторить» (`isRetryable`), а блок ошибки ответа говорит, что весь предел ушёл на рассуждения, и советует уменьшить уровень рассуждения или повторить. Пустой обрезанный ответ, который всё же дошёл, например из одних пробелов, идёт по правилам пустого ответа.

Каждый обрезанный ответ считается ходом и тратит расход как обычно, поэтому бесконечно обрезающийся ответ упирается в предел ходов `maxTurns`.

Отвергнуты: признаки обрезки в самом тексте (нет точки в конце, незакрытый блок) — это эвристика, которая ошибается в обе стороны.

#### KD-4: Изменяющий MCP-вызов без ответа получает исход `unknown` в `toOutcome`, одном месте для прямых вызовов и вызовов из скрипта

`toOutcome` превращает ответ сервера или сбой в исход вызова и знает, помечен ли инструмент «только чтение» (`readOnly`). Изменяющий вызов получает `unknown`, если запрос мог дойти до сервера и выполниться: истёк срок (`timeout`), оборвалось соединение (`connection_lost`) или пришёл ответ не по протоколу (`protocol_error`). При `unauthorized` и `client_error` запрос до выполнения не дошёл, и исход остаётся сбоем транспорта. Вызов «только чтение» без ответа всегда остаётся сбоем транспорта. Причина сбоя сохраняется у обоих исходов, а текст для модели пишет `toOutcome` (KD-1). Вызовы из скрипта `run_code` проходят через ту же функцию, поэтому изменяющий вызов в скрипте класса `write` тоже получает `unknown` с причиной.

Отвергнуты: только `timeout`, как в AC-04.1, — оборванное соединение тоже бывает после доставленного запроса, а лишнее «неизвестно» безопасно: модель только проверит. Решение в шаге инструментов — там нет `readOnly`, и вызовы из скрипта его не проходят.

#### KD-5: Правило повтора — чистая функция, которую шаг инструментов зовёт после проверки вызова, по закрытым вызовам текущего хода и уже прошедшим вызовам того же ответа

`check` синхронна и истории не видит, поэтому повтор решает отдельная функция по [pure-decision.md](../../code-system/patterns/pure-decision.md). Шаг инструментов берёт закрытые вызовы текущего хода (`closedCallsOfTurn` в `packages/agents/src/agent/rules/turn-rules.ts`) из истории, которую обработчик уже прочитал для шага, без нового чтения базы; тем же набором он нумерует источники ([folded-call-count.md](../../code-system/patterns/folded-call-count.md)). Счёт ведётся по вызовам с того же инструмента и сервера с теми же аргументами. Аргументы сравниваются без учёта порядка ключей, потому что `jsonb` порядок не хранит. Считаются вызовы с любым исходом, кроме `refused`: отклонённый проверкой вызов до инструмента не дошёл. Отказ сотрудника считается: трижды спросить его об одном и том же — тоже петля.

Ход — это записи после последней записи видимой истории, которая кончает ход: ответа агента без вызовов или события прерывания, остановки или сбоя (`endsTurn` из `contracts`). Обрезанный ответ беседы, за которым идёт уведомление с просьбой продолжить (KD-3), хода не кончает, и счёт повторов идёт дальше. Новый ход начинает счёт заново, а новое сообщение само по себе ход не кончает. Сбой, который записал runtime, события в истории не оставляет, поэтому после него счёт продолжается. Пока ни одна запись ход не кончила, считаются все закрытые вызовы видимой истории.

Видимая история начинается с последнего сжатия, поэтому вызовы до него не считаются, как модель их и не видит. Вызовы родителя ответвления тоже не считаются, хотя до своего первого сжатия ответвление их видит: шаг инструментов читает только записи своей сессии. Вызовы из скрипта `run_code` под правило не попадают: их ограничивает предел вызовов прогона. `list_agents` под правило не попадает, остальные встроенные инструменты и все MCP-инструменты попадают. Пороги — пометка со второго вызова и отказ с третьего (FR-06) — константы кода рядом с функцией.

Отвергнуты: проверка в `check` — пришлось бы передать в неё историю и сделать её решением о сессии, а не о вызове. Отдельный запрос всей истории сессии через сжатие — лишнее чтение на каждом шаге ради петли, которую сжатие и так прерывает редко.

#### KD-6: Отказы MCP-вызовов по аргументам и по повтору пишутся в аудит новым видом `tool_call_refused` через тот же порт `AccessAudit`

Отказ по правам пакет `agents` пишет в аудит видом `access_denied`. Ошибка модели — не нарушение прав, и проект уже держит их порознь: тест `model-providers` проверяет, что отказ провайдера не пишет `access_denied`, чтобы не засорять отчёт о нарушениях прав. Поэтому порт принимает вторую запись того же устройства с видом `tool_call_refused` и причиной `invalid_arguments` или `repeated_call`. Таблица `audit_events` видов не ограничивает, хук в `apps/api` пишет запись как есть. Пишутся отказы только MCP-вызовов, как и `no_access`: аудит Business Constraint 3 касается внешних систем. Вызов из скрипта пишет такую же запись при отказе по аргументам.

Отвергнуты: вид `access_denied` с новой причиной — смешал бы ошибки модели с нарушениями прав.

#### KD-7: Пустая сводка — неудача сжатия по context-compaction KD-7

Пустая сводка не пишет запись `compaction`: шаг пишет событие `compaction_failed` и доставленные сообщения, `last_input_tokens` не сбрасывает, а третья неудача подряд заканчивает агента причиной `compaction_failed` ([context-compaction design-core.md](../context-compaction/design-core.md), KD-7).

#### KD-8: Отказ модели отвечать — сбой `model_refused`, а то, на что она отказалась отвечать, не уходит в следующие запросы

Провайдер может закончить ответ отказом (причина завершения `content-filter`). Это не ответ: `ModelClient` возвращает `model_error` с причиной `model_refused`, а вызов остаётся в учёте расходов. Ход падает, как при любой ошибке модели: событие `failed` и блок ошибки ответа с текстом, что модель отказалась отвечать и сообщение можно написать по-другому. «Повторить» не предлагается (`isRetryable`): те же сообщения модель отклонила бы снова.

Отклонённое сообщение, отправленное ещё раз, привело бы к отказу и во всех следующих запросах, поэтому платформа убирает его при сборке запроса, и обычного, и запроса сводки. Провайдер не говорит, какое сообщение виновато, поэтому убираются все сообщения после последнего перед отказом полного ответа модели без вызовов (ответ, оборванный прерыванием или остановкой, и обрезанный ответ, за которым идёт уведомление `goesOn`, полными не считаются): сотрудника и родительского агента, уведомления и отчёты сабагентов. Каждое остаётся на своём месте короткой строкой о том, что сообщение пропущено. Закрытые вызовы и их результаты остаются дословно. Не идут назад только рассуждения ответов из этой части истории: модель писала их, прочитав полный текст. История и лента не меняются, и ничего нового не хранится: правило читает событие `failed`. Запрос меняется с этого места один раз, и кэш с него пишется заново.

Родитель получает отчёт сабагента с причиной `model_refused` и просьбой спросить другими словами. Отказ на вызове сводки событие `failed` не пишет: это неудача сжатия ([context-compaction design-core.md](../context-compaction/design-core.md), KD-7).

#### KD-9: Пустой ответ модели — сбой `empty_answer`, а не конец хода

Пустой ответ — это ответ без текста и без вызовов инструментов. Одни пробелы текстом не считаются, и одни рассуждения модели ответ непустым не делают. Там, где агенту нужен ответ, это сбой. Шаг модели не пишет из такого ответа ничего, а расход вызова остаётся в учёте. Дальше всё идёт как при ошибке модели: событие `failed`, блок ошибки ответа и «Повторить» (`isRetryable`). Повтор отправляет модели ту же историю, и уже завершённые вызовы инструментов заново не выполняются. Родитель сабагента читает причину в его отчёте.

Молчать можно, и тогда пустой ответ сбоем не становится, в таких случаях:

- агент ждёт незаконченных сабагентов или фоновые скрипты, или сообщение об их окончании ему ещё не доставлено;
- шаг беседы начат только сообщениями об окончании остановленной работы, а беседа до этого шага уже ответила, то есть в её прошлом ответе не было вызовов (если сотрудник ещё ждёт ответа, это сбой);
- беседа просила продолжить обрезанный ответ (KD-3), после этой просьбы записаны только события, сообщения платформы или сжатие, а новый ответ сам не обрезан: ответ уже был целым, сбоя нет, беседа ждёт, и сотрудник получает уведомление «Ответ готов»;
- у глубокого агента записан документ отчёта, и прогон завершается с ним, если итогового сабагента у агента нет или его отчёт закончен;
- у тренера в идущем раунде выполнены все задачи модели: раунд идёт дальше, потому что следующий шаг делает код. Пока задачи не выполнены, а также когда раунд уже закончен или его перехватило сообщение сотрудника, пустой ответ — сбой.

Напоминания (`notice`) пустой ответ не получает. Если не хватает полей ответа или обрезанный ответ пуст, это сразу сбой. Исключение — глубокий агент из списка выше: записанный документ отчёта завершает его прогон и тогда. Когда у итогового сабагента нет законченного отчёта, пустой ответ — сбой `empty_answer`, даже если документ записан. Без документа глубокий агент на пустом ответе падает, даже с отчётом итогового сабагента. Если же ответ непустой и других замечаний к нему нет, агент получает напоминание о документе — один раз с последнего старта или продолжения; следующий такой ответ завершает прогон без документа ([self-learning design-notepad.md, KD-4](../self-learning/design-notepad.md#kd-4-отчёт--документ-с-пометкой-report-глубокий-агент-получает-о-нём-одно-напоминание)). Ответ, у которого предел длины исчерпан до первого текста или вызова, — не пустой ответ, а сбой `answer_limit` (KD-3), и записанный документ прогон тогда не завершает.

Общее правило держит `endOfTurn` в `packages/agents/src/agent/rules/turn-rules.ts`: на пустой текст он отдаёт `empty_answer`, когда агенту некого ждать и законченного отчёта итогового сабагента нет. Для глубокого агента, тренера и беседы исход уточняют `DeepAgent.endOfTurn`, `Trainer.endOfTurn` и `ChatAgent.endOfTurn`. Пустая сводка сжатия — это неудача сжатия (KD-7), а не `empty_answer`.

## Terms

- **Обрезанный ответ, одинаковый вызов, изменяющий вызов, сохранённый результат, сжатие истории** — как в [PRD, Terms](./prd.md#terms).
- **Текст платформы** — строка, которую пишет платформа, а не сервер или модель, в поле `text` записи `tool_result`: ошибка аргументов, причина сбоя, подсказка.
- **Видимая история** — записи своей сессии с последнего сжатия, которые обработчик читает на каждом шаге. Модель видит их же, а ответвление до первого сжатия видит ещё и записи родителя.
- **Ход агента** — записи видимой истории после последней записи, которая кончает ход (KD-5). Это не тот ход, который считает предел ходов: тот равен одному ответу модели (KD-3).
- **Пометка о повторе** — строка, которую платформа дописывает после результата второго одинакового вызова, с id прошлого вызова.
- **Отказ модели отвечать** — провайдер закончил ответ причиной завершения `content-filter` (KD-8). Это не отказ платформы в вызове инструмента.

## Part

- **Part**: `core`
- **Covers**: FR-01 – FR-07
- **Depends on**: ничего — первая часть
- **Prerequisite ADRs**: [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md), [ADR-0004](../../adr/ADR-0004-agent-framework-packages.md), [ADR-0014](../../adr/ADR-0014-mcp-registry-owned-by-agents.md), [ADR-0015](../../adr/ADR-0015-access-gate-and-model-catalogue.md)

**Out of scope**

- Вызовы, которые закрываются `unknown` после потерянного шага или прерывания: они остаются без текста.
- Проверка ответов MCP-серверов по `outputSchema` (Won't Have PRD).
- Веб: отказ показывается текстом каталога веба по коду причины, в том числе `repeated_call`. Текст платформы у сбоя транспорта веб показывает как есть, по-английски.
- Проход выписок и всё, что касается агента ответа, — часть `evidence`.

**Constraints**

- Без совместимости: существующие записи не переносятся. Новая причина отказа меняет CHECK одной миграцией, сгенерированной из схемы ([Data Model](#data-model)).
- Пороги повтора и предел длины текста ошибки — константы кода, без настроек и переменных окружения (KD-5).
- Журнал пишется через логгер `common` ([logging.md](../../code-system/patterns/logging.md)). Новые записи и поля этой части не несут значений аргументов, текстов результатов и секретов (NFR-01) — [Записи журнала](#contract-definitions).
- Валидатор берётся из уже установленной зависимости (KD-2).
- Тестов мало, по одному на нижнем уровне, который ловит дефект ([Test Strategy](#test-strategy)).

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| `endOfTurn` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | вход «ответ обрезан», а в `ChatAgent.endOfTurn` — `notice` с просьбой продолжить (KD-3); исход `empty_answer` на пустой текст, который уточняют `DeepAgent.endOfTurn`, `Trainer.endOfTurn` и `ChatAgent.endOfTurn` (KD-9) |
| `ModelClient.call` | — | extended | признак `cutOff` в ответе, в том числе у закрытого потока (KD-3), ошибка `model_refused` (KD-8), свой id у каждого вызова инструмента ([Contract Definitions](#contract-definitions)) |
| Правило пропуска отклонённых сообщений, `withoutRefusedMessages` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | сборщик сообщений режет результаты и отбрасывает рассуждения, а правила, которое заменяет текст сообщения, не было (KD-8) |
| `isRetryable`, `AgentFailureReasonSchema` | — | extended | причина `answer_limit`, ход с ней повторяется (KD-3); причина `model_refused`, ход с ней не повторяется (KD-8); причина `empty_answer`, ход с ней повторяется (KD-9) |
| Шаг модели | [step-handler.md](../../code-system/patterns/step-handler.md), [logging.md](../../code-system/patterns/logging.md) | extended | поля журнала шага (FR-07); сбой `empty_answer` без записи ответа (KD-9); передаёт `ModelClient` занятые id вызовов беседы |
| `checkCall` | — | extended | проверка MCP-аргументов по схеме, текст ошибки (KD-2) |
| `AjvJsonSchemaValidator` | — | reused | из `@modelcontextprotocol/client/validators/ajv`; в коде проекта валидатора JSON Schema нет (KD-2) |
| `toOutcome`, `McpOutcome`, `ToolExecution` | — | extended | `unknown`, текст сбоя (KD-4) |
| Правило повтора | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | повтора вызовов и сравнения аргументов в `packages/agents/src` не было (KD-5) |
| Шаг инструментов, `runToolStep` | [step-handler.md](../../code-system/patterns/step-handler.md) | extended | закрытые вызовы текущего хода на входе, правило повтора, пометка, аудит отказов (KD-5, KD-6) |
| Порт `AccessAudit`, хук в `apps/api` | [composition-root.md](../../code-system/patterns/composition-root.md) | extended | вторая запись `tool_call_refused` (KD-6) |
| `ToolRefusalReasonSchema` | — | extended | значение `repeated_call` и миграция CHECK |

Проверку делает функция `checkCall` из `tools/call-check.ts`; правило повтора `repeatOf` лежит в `agent/rules/call-rule.ts`.

## Acceptance Criteria

### FR-01: Обрезанный ответ не становится отчётом

- From the PRD: AC-01.1, AC-01.2, AC-01.3, AC-01.4, AC-01.5, AC-01.6, AC-01.7
- Обрезанный ответ сабагента, у которого есть незаконченные потомки, ждёт и уведомления не получает (DC-1). Беседа получает уведомление и тогда (KD-3).
- Обрезанный ответ, в котором есть вызовы инструментов, идёт путём вызовов, и обрезанный вызов получает отказ с ошибкой аргументов (FR-02). На `length` библиотека отдаёт такой вызов с неразобранными аргументами. Вызов, внутри которого Anthropic закрыл поток, она выбрасывает, а клиент хода возвращает его в ответ.

### FR-02: Отказ по аргументам называет ошибку

- From the PRD: AC-02.2, AC-02.3
- AC-02.1 держится с уточнением: одна запись аудита — `tool_call_refused`. Если шаг потерян между записью аудита и своим коммитом, повтор шага пишет вторую запись, как у `access_denied` ([design-access.md](../enterprise-access/design-access.md), DC-4).
- Скрипт `run_code`, чей вызов отклонён по аргументам, получает ту же ошибку в тексте отказа (DC-2).

### FR-03: Модель знает, почему сервер не ответил

- From the PRD: AC-03.1, AC-03.2
- Модель видит и остальные причины: ответ не по протоколу, отказ учётных данных платформы, ошибку клиента (DC-3).

### FR-04: Изменяющий вызов без ответа — исход неизвестен

- From the PRD: AC-04.2
- AC-04.1 держится с уточнением: исход вызова записывает его запись `tool_result`, отдельной записи в `audit_events` на вызов пакет не пишет.
- Изменяющий вызов, у которого оборвалось соединение или пришёл ответ не по протоколу, тоже получает `unknown` (DC-4).
- Изменяющий вызов из скрипта класса `write` без ответа получает `unknown` с причиной (DC-5).

### FR-05: Пустая сводка сжатия не роняет задачу

- From the PRD: AC-05.1
- После пустой сводки шаг пишет `compaction_failed`; третья неудача подряд заканчивает агента ([context-compaction](../context-compaction/design-core.md), KD-7).

### FR-06: Петля одинаковых вызовов останавливается

- From the PRD: AC-06.1, AC-06.2, AC-06.3
- FR-06 держится с уточнением: прошлые вызовы считаются по текущему ходу своей сессии. Новый ход и сжатие начинают счёт заново, а вызовы родителя ответвления в счёт не входят (KD-5).
- `list_agents` под правило не попадает (DC-7).
- Второй одинаковый вызов в том же ответе модели тоже получает пометку, а третий — отказ (DC-8).
- Вызов, отклонённый проверкой, в счёт не входит (DC-9).

### FR-07: Журнал шага показывает, где модель ошиблась

- From the PRD: AC-07.1, AC-07.2
- Число вызовов «через `run_code`» — это число вызовов `run_code` в ответе. Вызовы изнутри скрипта журнал шага модели не считает: их пишет журнал прогона (DC-10).

## Design

### Architecture (C1–C4)

Контейнеры и их связи не меняются: вся работа идёт внутри процесса `apps/api`, в пакете `agents` и в хуке аудита. Поэтому схемы начинаются с уровня C3 — шаг модели и шаг инструментов.

#### C3 · Components: api

**api — шаг модели**

```mermaid
---
title: "C3 · Components — api: шаг модели"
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
    @keyframes lit_ahc3m{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ шаг агента"])
    subgraph api["api"]
        step["1 · шаг модели<br/>журнал шага"]
        rules["3 · endOfTurn<br/>обрезка не отчёт"]
        client["2 · ModelClient<br/>признак обрезки"]
    end
    prov(["провайдер модели"])
    db[("Postgres<br/>история агента")]
    entry --> step
    step e1@-->|"запрос"| client
    client e2@-->|"вызов модели"| prov
    prov e3@-->|"ответ и причина"| client
    client e4@-->|"ответ, cutOff"| step
    step e5@-->|"текст без вызовов"| rules
    rules e6@-->|"notice или отчёт"| step
    step e7@-->|"ответ и notice"| db
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3m 8.4s linear 7.2s infinite
    class entry entry
    class step,client,rules changed
    class prov,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

Шаг модели после ответа пишет в журнал, какие инструменты он показал модели и какие она выбрала (FR-07). `endOfTurn` ничего не читает и не пишет: признак обрезки ему передаёт шаг.

**api — шаг инструментов**

```mermaid
---
title: "C3 · Components — api: шаг инструментов"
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
    @keyframes lit_ahc3t{0%,12.86%{stroke:#991b1b;stroke-width:6px}14.29%,100%{stroke:#f4a5a5;stroke-width:2px}}
---
flowchart TB
    entry(["▶ ответ модели с вызовами"])
    subgraph api["api"]
        tstep["1 · шаг инструментов<br/>вызовы ответа по порядку"]
        check["2 · checkCall<br/>права и аргументы по схеме"]
        rep["3 · правило повтора<br/>пометка или отказ"]
        runner["4 · ToolRunner<br/>исход и текст платформы"]
        audit["AuditLog<br/>tool_call_refused в аудит"]
    end
    srv(["MCP-сервер"])
    db[("Postgres<br/>история агента")]
    entry --> tstep
    tstep e1@-->|"вызов"| check
    check e2@-->|"разрешённый вызов"| rep
    rep e3@-->|"первый или второй"| runner
    runner e4@-->|"tools/call"| srv
    srv e5@-->|"ответ или сбой"| runner
    runner e6@-->|"исход с текстом"| tstep
    tstep e7@-->|"tool_result"| db
    tstep -->|"отказ MCP-вызова"| audit
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 2.4s infinite
    classDef w4 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 3.6s infinite
    classDef w5 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 4.8s infinite
    classDef w6 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 6s infinite
    classDef w7 stroke:#f4a5a5,stroke-width:2px,animation:lit_ahc3t 8.4s linear 7.2s infinite
    class entry entry
    class tstep,check,runner,audit changed
    class rep new
    class srv,db unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 w4
    class e5 w5
    class e6 w6
    class e7 w7
```

Порядок проверок вызова: инструмент есть в наборе, права, аргументы, затем повтор. Поэтому повтор решается только для вызова, который прошёл бы к инструменту, и до запроса подтверждения у сотрудника: третий одинаковый изменяющий вызов сотруднику не показывается. `ToolRunner` для встроенного инструмента идёт без MCP-сервера. Отказ в аудит пишет шаг инструментов до коммита, как и `access_denied`; хук живёт в модуле агентов `apps/api`, а `AuditLog` пишет запись в таблицу `audit_events` той же базы.

#### Как работает правило повтора

```mermaid
---
title: "Правило повтора для одного вызова"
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
---
flowchart TB
    start["вызов прошёл проверку"]
    exempt{"list_agents?"}
    count["прошлые одинаковые вызовы<br/>текущего хода и этого шага"]
    many{"сколько их?"}
    plain["выполнить<br/>без пометки"]
    marked["выполнить, пометка<br/>с id прошлого вызова"]
    refusal["отказ repeated_call<br/>с подсказкой"]
    start --> exempt
    exempt -->|"да"| plain
    exempt -->|"нет"| count
    count --> many
    many -->|"ни одного"| plain
    many -->|"один"| marked
    many -->|"два и больше"| refusal
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class exempt,count,many,marked,refusal new
    class start,plain unchanged
```

«Одинаковый» значит тот же инструмент и сервер и те же аргументы без учёта порядка ключей. Прошлые вызовы — это вызовы текущего хода с любым исходом, кроме `refused`, и вызовы того же ответа, которые этот шаг уже пропустил к инструменту, но ещё не записал. Аргументы прошлого вызова берутся такими, какими их знает история, то есть отправленными, если сотрудник их правил. Шаг, который ждал подтверждения и продолжился по решению сотрудника, получает для того же вызова тот же ответ правила: прошлые вызовы за это время не меняются.

### Runtime Flows

#### Flow 1: Обрезанный отчёт исполнителя

**Starts when:** исполнитель, которого запустил координатор, отвечает текстом без вызовов, и ответ обрывается: на пределе длины или на потоке, закрытом без причины завершения, для AC-01.1, AC-01.2

```mermaid
---
title: "Flow 1 · Обрезанный отчёт исполнителя"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ahf1{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ahf1 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ahf1 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ahf1 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ahf1 4.8s linear 3.6s infinite}
---
sequenceDiagram
    box Overture OS api
        participant Step as Шаг модели
    end
    participant Prov as Провайдер модели
    participant DB@{ "type": "database" } as Postgres
    Step->>Prov: история и инструменты
    Prov-->>Step: текст без вызовов, причина length или interrupted
    Note over Step,DB: model_answer с обрезанным текстом и notice об обрезке, ход посчитан, задача продолжается
    Step->>Prov: история с уведомлением
    Prov-->>Step: полный текст без вызовов
    Note over Step,DB: model_answer, задача завершена, отчёт уходит координатору
```

Обрезанный текст остаётся в истории ответом модели, и следующий шаг видит его вместе с уведомлением. Координатор получает только второй, полный текст.

#### Flow 2: Отказ MCP-вызова по схеме аргументов

**Starts when:** модель вызывает MCP-инструмент без обязательного аргумента, для AC-02.1, AC-02.3

```mermaid
---
title: "Flow 2 · Отказ MCP-вызова по схеме аргументов"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ahf2{0%,22.5%{stroke:#991b1b;stroke-width:6px}25%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ahf2 4.8s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ahf2 4.8s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ahf2 4.8s linear 2.4s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ahf2 4.8s linear 3.6s infinite}
---
sequenceDiagram
    box Overture OS api
        participant Step as Шаг модели
        participant Tool as Шаг инструментов
    end
    participant Prov as Провайдер модели
    participant DB@{ "type": "database" } as Postgres
    Step->>Prov: история и инструменты
    Prov-->>Step: вызов logs.search без query
    Note over Step,DB: model_answer с открытым вызовом
    Tool->>Tool: аргументы против inputSchema
    Note over Tool,DB: audit_events tool_call_refused, tool_result refused invalid_arguments с текстом про query
    Step->>Prov: история с причиной отказа
    Prov-->>Step: вызов logs.search с query
```

MCP-сервер в этом потоке не вызывается. Если схему инструмента собрать или применить нельзя, вызов уходит на сервер без проверки, а журнал получает запись «аргументы не проверены» с сервером, инструментом и причиной (AC-02.3).

#### Flow 3: Изменяющий вызов без ответа

**Starts when:** сотрудник подтвердил создание тикета, а MCP-сервер не ответил в срок `MCP_CALL_TIMEOUT_MS`, для AC-03.1, AC-04.1, AC-04.2

```mermaid
---
title: "Flow 3 · Изменяющий вызов без ответа"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ahf3{0%,30%{stroke:#991b1b;stroke-width:6px}33.33%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ahf3 3.6s linear 0s infinite}
    .messageLine0[data-id='i4'],.messageLine1[data-id='i4']{animation:lit_ahf3 3.6s linear 1.2s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ahf3 3.6s linear 2.4s infinite}
---
sequenceDiagram
    box Overture OS api
        participant Step as Шаг модели
        participant Tool as Шаг инструментов
    end
    participant Prov as Провайдер модели
    participant Srv as MCP-сервер
    participant DB@{ "type": "database" } as Postgres
    Note over Tool,DB: tool_sent, намерение записано до отправки
    Tool->>Srv: tools/call создать тикет
    Note over Tool,Srv: срок ожидания истёк, ответа нет
    Note over Tool,DB: tool_result unknown, текст - тикет мог быть создан, не повторять без проверки
    Step->>Prov: история с исходом и причиной
    Prov-->>Step: следующий ответ модели
```

Тот же поток для вызова «только чтение» записывает `transport_failure` с текстом «таймаут» (AC-04.2). Оборванное соединение даёт тот же результат с текстом «соединение потеряно» (AC-03.2, DC-4).

#### Flow 4: Повтор одинакового вызова

**Starts when:** исполнитель в одном ходе второй и третий раз вызывает `logs.search` с теми же аргументами, для AC-06.1, AC-06.2

```mermaid
---
title: "Flow 4 · Повтор одинакового вызова"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_ahf4{0%,15%{stroke:#991b1b;stroke-width:6px}16.67%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_ahf4 7.2s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_ahf4 7.2s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_ahf4 7.2s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_ahf4 7.2s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_ahf4 7.2s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_ahf4 7.2s linear 6s infinite}
---
sequenceDiagram
    box Overture OS api
        participant Step as Шаг модели
        participant Tool as Шаг инструментов
    end
    participant Prov as Провайдер модели
    participant Srv as MCP-сервер
    participant DB@{ "type": "database" } as Postgres
    Step->>Prov: история с первым вызовом
    Prov-->>Step: logs.search с теми же аргументами
    Tool->>Srv: tools/call logs.search
    Srv-->>Tool: результат
    Note over Tool,DB: tool_result с результатом и пометкой о повторе с id первого вызова, сохранённый результат без пометки
    Step->>Prov: история с пометкой
    Prov-->>Step: logs.search с теми же аргументами третий раз
    Note over Tool,DB: audit_events tool_call_refused, tool_result refused repeated_call с подсказкой
```

Третий вызов до сервера не доходит. Вызов того же инструмента с другими аргументами идёт без пометки (AC-06.3).

#### Flow 5: Пустая сводка сжатия

Пустая сводка — неудача сжатия; поток описан в [context-compaction design-core.md](../context-compaction/design-core.md), Flow 2.

### Contract Definitions

Часть `evidence` зовёт модель и читает историю исполнителя через те же операции, поэтому опирается на следующее.

**Ответ модели**

- **`ModelClient.call`** — ответ (`kind: 'answer'`) несёт признак `cutOff`: `true`, когда модель не дописала ответ — причина завершения `length` или `interrupted` (KD-3). Признак есть у каждого вызова — шага модели, шага сжатия и любого другого вызывающего. Что делать с обрезанным ответом, решает вызывающий; ошибкой модели обрезка считается только тогда, когда предел длины исчерпан до первого текста или вызова: `kind: 'model_error'` с причиной `answer_limit`, значением `AgentFailureReasonSchema` (KD-3).
- **`ModelClient.call`, отказ модели отвечать** — `kind: 'model_error'` с причиной `model_refused` и `statusCode: null`; то, что успело прийти до отказа, ответом не считается. `model_refused` — значение `AgentFailureReasonSchema` (KD-8).
- **`ModelClient.call`, id вызовов** — у каждого вызова инструмента в ответе свой id, которого нет ни у одного другого вызова беседы. Свободный id провайдера остаётся. Занятым считается id, который уже был в беседе, в том числе в части, скрытой сжатием, или в части родителя, которую несёт запрос ответвления, и id, повторённый в одном ответе. Такой id платформа заменяет новым из девяти букв и цифр прямо в потоке провайдера, до сборки ответа. Поэтому аргументы, которые видны по ходу ответа, записи, результаты и следующие запросы несут один и тот же id. Занятые id беседы шаг модели передаёт в `takenCallIds`; их читает `MessagesRepository.callIds`.
- **Пустой ответ** — `ModelClient` отдаёт его обычным ответом (`kind: 'answer'`). Сбой `empty_answer`, значение `AgentFailureReasonSchema`, из него делает шаг модели по исходу конца хода (KD-9).
- **`endOfTurn`** — получает признак обрезки. У агента, который не беседа и у которого нет исполнителя ответа, обрезанный текст без вызовов даёт `notice` вместо `complete`, если агент не ждёт потомков. Отчётом, то есть итогом `complete`, становится только ответ без обрезки. У беседы `ChatAgent.endOfTurn` на непустой обрезанный текст даёт `notice` вместо `wait`, работают сабагенты или нет. Остальные ветки от обрезки не зависят. Пустой текст, в том числе у обрезанного ответа, даёт `empty_answer` по правилам KD-9.

**Что модель видит об исходе вызова**

- Объяснение исхода — текст записи `tool_result`, который модель читает после строки `[<исход>: <причина>]` (KD-1). Видов записей истории и полей для этого объяснения не прибавляется.
- `refused` с причиной `invalid_arguments` — текст называет каждый неверный аргумент по его пути и что ожидалось. Длина текста ограничена константой кода. Когда аргументы не разбираются как JSON, в том числе оборваны, текст говорит, что вызов не выполнялся, и просит прислать их заново одним целым объектом. Если модель сама вызвала разрешённый инструмент, схемы которого нет в её запросе, за этим текстом идёт просьба сначала загрузить инструмент ([KD-3 `append-only-tools`](../context-compaction/design-append-only-tools.md#key-decisions)).
- `refused` с причиной `repeated_call` — текст называет id прошлых одинаковых вызовов и советует изменить аргументы или закончить работу.
- `transport_failure` — текст называет причину: таймаут, соединение потеряно, ответ не по протоколу, сервер отклонил учётные данные платформы, ошибка клиента.
- `unknown` у изменяющего вызова без ответа — текст говорит, что действие могло выполниться и повторять его без проверки нельзя, и называет причину.
- Второй одинаковый вызов — к его тексту, каким бы ни был исход, дописывается пометка о повторе с id прошлого вызова.
- Обрезанный ответ — запись `notice` после ответа модели. Сабагенту она говорит, что ответ обрезан и отчётом не принят. Беседу она просит продолжать, пока не написано всё, о чём просил сотрудник, и начать с недописанной фразы или пункта списка с тем же номером, а внутри блока кода — открыть блок снова и начать с недописанной строки целиком; не повторять ничего до этого места и не писать ничего, если ответ уже был целым (KD-3). Уведомление беседы несёт поле `goesOn: true`; у остальных записей `notice` этого поля нет.
- Текст платформы никогда не попадает в сохранённый результат вызова (`tool_results`): там остаётся только ответ сервера.

**Исход MCP-вызова**

- `toOutcome` и `ToolExecution` знают исход `unknown`: его получает вызов инструмента без `readOnly`, у которого истёк срок, оборвалось соединение или пришёл ответ не по протоколу. Причина сбоя (`failureReason`) есть у исходов `transport_failure` и `unknown`.
- Скрипт `run_code` получает исход `unknown` вместе с причиной и текстом платформы. Текст платформы у `transport_failure` скрипт не видит, как не видит и текста сервера: ему достаточно причины.

**Причина отказа**

- `ToolRefusalReasonSchema` получает значение `repeated_call`. Его дают только прямые вызовы. Значение попадает в CHECK `code_calls.refusal_reason`, потому что CHECK строится из того же набора.
- Отказ вызова из скрипта по аргументам несёт в тексте отказа ту же ошибку аргументов, что и прямой вызов.

**Запись аудита `tool_call_refused` (порт `AccessAudit`)**

- Порт принимает, кроме `access_denied`, запись вида `tool_call_refused`: сотрудник, тип объекта `tool`, объект `<server>/<tool>`, исход `rejected`, причина `invalid_arguments` или `repeated_call`.
- Её пишет каждый отказ MCP-вызова по этим причинам, одна запись на отказ, когда отказ решён и до коммита шага. Отказ встроенного инструмента в аудит не пишется.
- Сбой записи ведёт себя как у `access_denied`: хук пишет ошибку в журнал и бросает её, и runtime повторяет шаг.

**Записи журнала**

- `agent step finished` шага модели после ответа модели получает поля: `toolsShown` — сколько инструментов видела модель, `toolNamesShown` — их имена, `toolsChosen` — имена инструментов вызовов ответа по порядку, `directCalls` — сколько вызовов не `run_code`, `runCodeCalls` — сколько вызовов `run_code`, `cutOff` — обрезан ли ответ. Имя MCP-инструмента пишется так, как его видит модель: `mcp__<server>__<tool>`.
- `tool call finished` прямого вызова получает поле `resultChars` — длину текста, который читает модель. У обёрнутого результата это длина обёртки, а полная длина остаётся в записи `tool result wrapped`.
- `tool arguments not checked` (warn) — сервер, инструмент и причина, по которой схему не удалось собрать или применить, без аргументов.
- `compaction failed: the summary was not taken` (warn) — пишет шаг сжатия (context-compaction KD-7).
- `model declined to answer` (warn) — пишет `ModelClient`: модель, провайдер, id вызова, расход токенов и длительность, без текстов.
- Значения аргументов, тексты результатов и текст ошибки аргументов в эти записи и поля не попадают (NFR-01).

### Data Model

Новых таблиц и столбцов нет. Значение `repeated_call` меняет CHECK `code_calls.refusal_reason`. Миграцию генерирует `db:generate` из схемы `packages/db`, как по [ADR-0003](../../adr/ADR-0003-drizzle-data-layer.md). В `messages` причина отказа лежит в `jsonb` без CHECK, и миграции не требует. Таблица `audit_events` видов записей не ограничивает.

## Test Strategy

- **UC-1: Конец хода с обрезанным ответом** — covers AC-01.1, AC-01.7, DC-1
  - Given: ответы без вызовов — обрезанный и полный — у агента без исполнителя ответа, у агента с незаконченными потомками, у координатора с исполнителем ответа и у беседы с работающим сабагентом и без него, в том числе после просьбы продолжить
  - When: `endOfTurn`, а для беседы `ChatAgent.endOfTurn`, решает исход
  - Then: обрезанный ответ агента без исполнителя ответа даёт `notice`, полный — `complete`; непустой обрезанный ответ беседы даёт `notice` с отметкой `goesOn`, пустой обрезанный — `empty_answer`, если некого ждать, пустой необрезанный после просьбы продолжить — `wait`; остальные дают те же исходы, что без обрезки
- **UC-2: Исполнитель дописывает отчёт после обрезки** — covers AC-01.1, AC-01.2, AC-07.1
  - Given: workflow, где модель исполнителя сначала отвечает обрезанным текстом, затем полным
  - When: исполнитель работает до конца
  - Then: в его истории после первого ответа есть `notice`, координатор получает отчётом второй текст. Запись журнала каждого шага модели несёт число и имена показанных инструментов, имена выбранных и число прямых вызовов и вызовов `run_code`
- **UC-3: Проверка аргументов** — covers AC-02.2, AC-02.3
  - Given: MCP-инструмент со схемой, где `query` обязателен; MCP-инструмент со схемой, где `pattern` и `format` вложены глубже первого уровня; встроенный инструмент со строковым аргументом; MCP-инструмент со схемой неизвестного диалекта
  - When: `check` проверяет вызов без `query`; вызов, где значения нарушают `pattern` и `format`, а ещё один аргумент не того типа; встроенный вызов с числом вместо строки; вызов к инструменту с непроверяемой схемой
  - Then: первые три — отказ `invalid_arguments` с текстом, где есть имя аргумента и ожидание, причём у второго назван только аргумент не того типа; четвёртый — разрешён с отметкой, что аргументы не проверены, и причиной
- **UC-4: Отказ по схеме не доходит до сервера** — covers AC-02.1
  - Given: MCP-инструмент, у которого обязателен аргумент
  - When: модель вызывает его без аргумента
  - Then: сервер вызова не получил, в `audit_events` одна запись `tool_call_refused`, а модель на следующем шаге видит текст, где назван аргумент
- **UC-5: Исход вызова без ответа** — covers AC-03.1, AC-03.2, AC-04.2, DC-3, DC-4
  - Given: каждая причина сбоя у инструмента «только чтение» и у изменяющего инструмента
  - When: `toOutcome` переводит сбой в исход
  - Then: «только чтение» — `transport_failure` с текстом причины; изменяющий — `unknown` при таймауте, оборванном соединении и ответе не по протоколу и `transport_failure` при остальных, всегда с причиной
- **UC-6: Тикет без ответа сервера** — covers AC-04.1
  - Given: изменяющий MCP-инструмент, сервер которого не отвечает в срок
  - When: сотрудник подтверждает вызов
  - Then: `tool_result` вызова — `unknown` с текстом, что действие могло выполниться; модель на следующем шаге видит этот текст
- **UC-7: Правило повтора** — covers AC-06.3, DC-7, DC-8, DC-9
  - Given: прошлые вызовы текущего хода — ни одного одинакового; один; два; один с другим порядком ключей; два отклонённых проверкой; один в том же ответе; два у `list_agents`
  - When: функция правила решает новый вызов
  - Then: выполнить; пометка с id прошлого; отказ; пометка; выполнить; пометка; выполнить
  - Границу хода проверяет отдельный тест в `turn-rules.spec.ts`: вызовы прошлого хода и незакрытые вызовы не считаются.
- **UC-8: Петля в исполнителе** — covers AC-06.1, AC-06.2
  - Given: модель исполнителя трижды подряд вызывает `logs.search` с одинаковыми аргументами
  - When: шаги инструментов исполняют вызовы
  - Then: сервер получил два вызова; текст второго результата несёт пометку с id первого, а сохранённый результат второго — нет; третий — отказ `repeated_call` с подсказкой и одна запись `tool_call_refused`
- **UC-10: Журнал без значений** — covers AC-07.2, NFR-01
  - Given: секрет в аргументах MCP-вызова и в его результате, короткий результат, который платформа не оборачивает
  - When: агент вызывает инструмент и следующим шагом читает результат
  - Then: запись `tool call finished` несёт `resultChars`, а ни одна запись журнала этой части — шага модели, `tool arguments not checked`, `tool call finished` в новых полях — не содержит секрета

DC-2 (текст отказа вызова из скрипта) и DC-5 (`unknown` в прогоне `write`) отдельных тестов не получают: скрипт получает исход и текст из тех же `check` и `toOutcome`, которые проверяют UC-3 и UC-5. AC-04.2 проверяет только таблица `toOutcome` в UC-5: отдельного прогона с вызовом «только чтение» нет. DC-10 следует из полей UC-2.

## Security Considerations

- **Authentication & Authorization**: новых точек входа нет. Проверка аргументов и правило повтора стоят после проверки прав, поэтому вызов без права получает `no_access` и `access_denied`, а не ошибку аргументов.
- **Input Validation**: аргументы модели проверяются у нас по схеме сервера (KD-2). Схема — данные MCP-сервера, которого подключил администратор. ajv считает схему доверенной, как код приложения, а враждебная схема может дать долгую проверку через регулярное выражение в `pattern` или `format` ([ajv: Security considerations](https://ajv.js.org/security.html)). Такая проверка идёт синхронно в процессе API и блокирует его цикл событий, а значит, задачи всех пользователей, а не один шаг. Поэтому `pattern`, `patternProperties` и `format` платформа из схемы убирает и оставляет серверу (KD-2). Переполнение стека при сборке и исключение при проверке дают пропуск без проверки (AC-02.3). Копия ajv в клиенте — 8.18, где исправлена CVE-2025-69873, а опция `$data`, которая её открывала, не включена ([NVD CVE-2025-69873](https://nvd.nist.gov/vuln/detail/CVE-2025-69873)).
- **Sensitive Data Handling**: новые записи журнала несут имена, числа, исходы и id (NFR-01). Текст ошибки аргументов идёт модели и в историю, но не в журнал: ошибки ajv и zod называют путь и ожидание, но в редких случаях, например в своём сообщении из `superRefine`, могут повторить значение. Текст сбоя транспорта пишет платформа, а не сервер, поэтому секретов сервера в нём нет.

## Risks and Mitigation

- **Ложный отказ по схеме** — наша проверка строже сервера: устаревшая схема после обновления сервера; вероятность средняя. Текст ошибки даёт модели исправить вызов, непроверяемые схемы пропускаются, а администратор обновляет список инструментов сервера в панели.
- **Повтор шага пишет вторую запись аудита** — шаг, потерянный между записью аудита и коммитом, при повторе пишет отказ ещё раз; вероятность низкая. Принято, как у `access_denied` ([design-access.md](../enterprise-access/design-access.md), DC-4).
- **Петля через новый ход, сжатие или ответвление** — новый ход и сжатие начинают счёт повторов заново, а ответвление не считает вызовов родителя (KD-5); петля внутри одного хода отсекается, а повтор из хода в ход — нет. Аудит покажет повторяющиеся `repeated_call`, и тогда правило можно расширить.
- **Законный опрос под правилом** — третий одинаковый вызов в одном ходе инструмента, чей ответ меняется со временем, получит отказ; влияние — модель должна изменить аргументы. Принято для всех инструментов, кроме `list_agents` (KD-5).
- **Обрезка под видом обычного конца** — провайдер может закончить недописанный ответ обычной причиной завершения, и тогда он станет отчётом или готовым ответом беседы; вероятность низкая. Признак `cutOff` в журнале шага показывает, видит ли платформа обрезку на каждом провайдере.
- **AI SDK меняет текст ошибки закрытого потока** — клиент хода узнаёт закрытый поток OpenAI-совместимого провайдера по тексту `Response stream ended without a finish reason.` (KD-3). С другим текстом такой поток станет ошибкой модели; это ловит unit-тест клиента хода.
- **Цена валидатора на каждый вызов** — схема собирается заново для каждого проверяемого вызова; это миллисекунды против сотен миллисекунд MCP-вызова. Мера не нужна.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-11-21 | Первая версия |
| 1.1 | 2026-11-21 | По построенному коду: `pattern`, `patternProperties` и `format` проверяет сервер (ReDoS в процессе API), валидатор собирается на каждый вызов, исключение при проверке даёт пропуск; Test Strategy после сокращения тестов |
| 1.2 | 2026-12-06 | Чистка от устаревших описаний |
| 1.3 | 2026-12-06 | Сверка с кодом: проверку вызова делает функция `checkCall` |
| 1.4 | 2026-12-21 | Правило повтора считает вызовы текущего хода, а не всей видимой истории |
| 1.5 | 2026-12-23 | Ссылки на тексты отказов из `design-refusal-texts.md` |
| 1.6 | 2026-12-24 | Отказ в аргументах у вызова без схемы просит сначала загрузить инструмент |
| 1.7 | 2026-12-24 | Отказ модели отвечать — сбой `model_refused`; отклонённые сообщения не уходят в следующие запросы (KD-8) |
| 1.8 | 2026-12-24 | Пустой ответ модели там, где нужен ответ, — сбой `empty_answer` (KD-9); у каждого вызова инструмента свой id в пределах беседы |
| 1.9 | 2026-12-24 | Обрезкой считается и поток, закрытый без причины завершения (`interrupted`); беседа продолжает обрезанный ответ с недописанного места по уведомлению с полем `goesOn`, пока не напишет всё, а пустой ответ на эту просьбу — не сбой; предел длины, исчерпанный до первого текста или вызова, — ошибка модели; такой обрезанный ответ не кончает ход для счёта повторов и не считается полным при отказе модели (KD-3, KD-5, KD-8, KD-9, FR-01) |
| 1.10 | 2026-12-25 | Предел длины, исчерпанный до первого текста или вызова, — сбой `answer_limit` со своим текстом и «Повторить»; глубокий агент получает напоминание о документе-отчёте один раз (Snapshot, KD-3, KD-9, инвентарь, Contract Definitions) |
