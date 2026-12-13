# Инструменты агента

## Problem

Агенту нужен список инструментов для модели. Инструменты зависят от разного: одни — от места агента в дереве задач (кого он может запустить и остановить), другие — только от состояния самого агента, третьи — от прав и аккаунтов сотрудника, от чьего имени идёт задача. Признак: код, который собирает список, начинает ветвиться по виду агента, знать инструменты по именам или спрашивать права сотрудника, когда исполняет вызов.

## Shape

```mermaid
---
title: "Откуда агент берёт инструменты шага"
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
    @keyframes litr_tools{0%,22.5%{stroke:#1d4ed8;stroke-width:6px}25%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ начало шага"])
    agent["1 · класс агента<br/>объявление"]
    rtTools["инструменты runtime<br/>по контексту запуска"]
    ownTools["свои инструменты<br/>приходят с классом"]
    lib["toolsFor реестра<br/>внешние по правам"]
    gate["AccessGate<br/>права сотрудника"]
    list["2 · список хода"]
    offer["3 · показ модели<br/>по состоянию агента"]
    toolStep["4 · шаг инструментов"]
    entry --> agent
    agent e1@-->|"собирает"| list
    rtTools --> list
    ownTools --> list
    gate --> lib
    lib --> list
    list e2@-->|"инструменты хода"| offer
    offer e3@-->|"вызовы модели"| toolStep
    toolStep e4@-->|"вызов из списка"| list
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_tools 4.8s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_tools 4.8s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_tools 4.8s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_tools 4.8s linear 3.6s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class agent,rtTools,ownTools,lib,gate,list,offer,toolStep unchanged
```

**Три группы — по тому, от чего инструмент зависит.**

- **Инструменты runtime** — то, что платформа даёт агенту как системную способность. Это список задач сессии (`task_create`, `task_get`, `task_update`, `task_list`), который есть у каждого агента всегда и без флажка ([design-task-list.md](../../features/deep-agents/design-task-list.md), KD-2), и инструменты управления агентами `start_agent`, `start_deep_agent`, `stop_agent`, `message_agent`, `list_agents` и `read_agent_history`. Инструменты управления зависят от контекста запуска агента: владельца, корня, родителя и глубины. Построены они только на примитивах runtime — `effects.spawn`, `effects.enqueue`, `TaskControl.stop`, `TaskControl.get`, `TaskControl.listTree` — и на записи сессии ребёнка ([agent-launch.md](./agent-launch.md)). Их набор строится один раз на процесс (`RuntimeTools`), а владельца, корень, родителя и глубину каждый вызов берёт из своего `ToolCaller`. В список хода их включает `runtimeToolsOf(runtimeTools, declaration, caller)`; инструменты старта он не включает, когда ребёнок вызывающего был бы глубже предела `AGENT_MAX_DEPTH` (глубина + 1 больше предела), а `read_agent_history` включает вместе с `list_agents`. Код этих инструментов лежит в пакете `agents` в папке `tools/agents/` и не знает ни классов агентов, ни `AgentFactory`.
- **Свои инструменты агента** работают над его собственным состоянием и приходят с классом агента. Общие — блокнот, память, `ask_user`, `read_skill`, чтение больших результатов (`read_tool_result`, `search_tool_result`), `read_file`, `save_file`, `run_code` и скрипты — строит один раз на процесс служба `OwnTools`; какие из них есть у вида, называет его переопределённый метод `kindTools`, и `read_file`, `save_file` и `run_code` вид называет там же. Инструменты одного вида строит его класс и отдаёт геттером `kindOwnTools`: тренер — из `TrainerTools`, ночной разбор памяти — `read_run` из `ReviewTools`, глубокий агент — `task`. Реестр свои инструменты не выдаёт, и права ролей к ним не применяются.
- **Внешние инструменты** — инструменты MCP и инструменты области, которые регистрирует `apps/api`: записи библиотеки, расписания, трекер, личные инструкции, инструменты пробного запуска тренера, сборка приложений `create_app` и `edit_app`. Они зависят от прав и аккаунтов владельца задачи. Их даёт реестр через единственный вход `toolsFor(ownerId, declaration)`. Инструмент MCP попадает в ответ, если его сервер объявлен и включён в реестре, администратор не выключил инструмент, `AccessGate.tools` разрешает владельцу пару «сервер–инструмент», а для сервера `oauth` у владельца есть аккаунт. Инструмент `apps/api` попадает, если его называет объявление; инструмент с флажком `rootOnly` получает только корень беседы.

**Метка группы.** Каждый инструмент списка хода несёт свою группу в поле `SessionTool.kind`: `runtime`, `own` или `external` (тип `ToolGroup`). Метку ставит `declaredTools(tools, declaration, kind)`, когда выбирает инструменты группы по объявлению; инструмент MCP всегда `external`. Метку читает метод агента `delegates`, которым шаг инструментов узнаёт делегируемый вызов: глубокий агент делегирует только свой инструмент `task` группы `own`.

**`run_code` и скрипты — свои инструменты агента.** Их набор от прав не зависит: `run_code` есть у каждого агента, кроме разбора памяти `memory_review`, которому скрипты запрещены ([daily-learning design-core.md](../../features/daily-learning/design-core.md), KD-5); скрипты — это скрипты версии агента и скрипты скиллов, которые агент сам загрузил. Права проверяет каждый вызов MCP, который делает скрипт: внутри запуска кода, через `AccessGate`, против инструментов объявленных серверов.

**Объявление** — простые данные (`ToolDeclaration`): серверы MCP, имена инструментов по порядку (`tools`), признак корня, строки «кого можно запустить», флажок `listDelegation`, скрипты. Его строит `BaseAgent.start` из определения версии (`runDefinition`), а читают через геттер `declaration`. Для хода объявление дополняет `offeredDeclaration` — каталогом скиллов и строками «кого можно запустить», — и это объявление хода лежит в `TurnTools.declaration`. Объявление выбирает инструменты агента во всех трёх группах. Инструмент, чьё описание или схема зависят от агента, строит их функцией `describe(declaration)`.

**Список хода** (`TurnTools`) собирает `BaseAgent.step` функцией `assembleTurnTools` в начале каждого шага и нигде не хранит. Объявление хода сборка строит по записям, видимым владельцу задачи (`listVisible`), и от них зависит, какие инструменты есть: `read_skill` попадает в список, только пока в каталоге есть скилл. В `TurnTools` лежат только объявление хода `declaration` и инструменты `tools`. Шаг после рестарта или сбоя собирает список тем же путём, что и любой другой.

**Записи шага.** Записи владельца — данные, а не список инструментов, и каждый шаг читает их заново функцией `stepToolsOf`: её зовут шаг модели, шаг сжатия и шаг инструментов, по разу на шаг. По записям она строит объявление шага (`agent.offeredDeclaration`: строки «кого можно запустить», каталог скиллов), заново описывает по нему инструменты хода, кроме инструментов MCP, добавляет скрипты загруженных скиллов и отдаёт записи в `caller.listed`. По `caller.listed` ищут запись по имени `start_agent`, `start_deep_agent` и `read_skill`. Поэтому запись, созданную или изменённую раньше в том же ходе, следующий шаг находит по имени. `stepToolsOf` отдаёт показ модели (`offered`) и набор исполнения (`tools`); шаг модели и шаг сжатия передают в `offeredTools` показ, шаг инструментов проверяет вызов по набору исполнения.

**Показ модели.** Модели предлагается список хода, поправленный по состоянию агента. Правила показа (`toolOffer`) прячут то, что сейчас вызвать нельзя: `ask_user` там, где ответить некому, инструмент только для хода сотрудника — в ходе расписания. `read_skill` остаётся, пока в каталоге есть скилл. Скрипты скиллов, которые агент загрузил через `read_skill`, со следующего шага добавляются к инструментам шага (`stepToolsOf`) — и к показу, и к исполнению: это поправка по состоянию агента, а не новый список.

**Отложенные инструменты.** Отложенный инструмент модель видит только строкой каталога в описании `load_tools`: именем и первой строкой описания. Отложены все инструменты MCP и внешние инструменты, которые `apps/api` пометил `deferred` при регистрации; так главный чат держит вне запроса инструменты сборки приложений `create_app` и `edit_app`, пока сотрудник не просит приложение ([app-builder/design-api.md](../../features/app-builder/design-api.md), KD-2). Перед инструментами каждого сервера MCP каталог ставит строку сервера с заметкой администратора ([mcp-source-notes/design-core.md](../../features/mcp-source-notes/design-core.md), KD-2, KD-3); загруженный инструмент — со схемой со следующего шага, после всех остальных; загруженное шаг читает из аргументов успешных `load_tools` в истории, с префиксом форка ([deferred-tools/design-agents.md](../../features/deferred-tools/design-agents.md), KD-2–KD-5).

**Исполнение.** Шаг инструментов исполняет вызов, только если инструмент есть среди инструментов шага — в списке хода, в скриптах загруженных скиллов или это `load_tools`, который шаг строит, когда у него есть отложенный инструмент, — и сверяет аргументы со схемой инструмента. Второй проверки реестром при исполнении нет. Поэтому право, отозванное посреди хода, действует со следующего шага. Вызов, который ждал карточку подтверждения, исполняется по списку шага, начатого ответом на неё.

**Права — в двух местах.** «Может ли сотрудник вообще пользоваться этим инструментом» решает реестр, когда собирает внешние инструменты для списка хода. «Может ли этот вызов сделать это с этими аргументами» проверяет сам инструмент через порт `AccessGate`: запустить эту версию, остановить только своего потомка, вызвать этот инструмент MCP из скрипта. Инструмент старта делает это в `prepare`, до транзакции коммита ([ADR-0017](../../adr/ADR-0017-run-snapshots-from-library.md)). Класс агента прав не спрашивает.

## Reference

- `packages/agents/src/tools/tool-registry.ts` — `toolsFor`, регистрация внешних инструментов, метка группы `ToolGroup` и `declaredTools`
- `packages/agents/src/mcp/mcp-tool.ts` — `allowedServerTools`: одно правило, какие инструменты сервера доступны сотруднику; его зовут и `toolsFor`, и `McpAccounts.usableTools`
- `packages/agents/src/agent/base-agent.ts` — `declaration`, `kindTools`, `kindOwnTools`
- `packages/agents/src/agent/own-tools.ts` — `OwnTools`: общие свои инструменты
- `packages/agents/src/agent/step/turn-tools.ts` — `assembleTurnTools`, `stepToolsOf`
- `packages/agents/src/tools/agents/runtime-tools.ts` — `RuntimeTools`, `runtimeToolsOf`

## Not For

| Looks like | Use instead |
|---|---|
| право сотрудника на сервер или инструмент | `AccessGate` в `apps/api`; реестр и инструменты только спрашивают его |
| правило, можно ли запустить запись или агента | чистая функция решения ([pure-decision.md](./pure-decision.md)) |
| определение агента: промпт, модель, флажки | версия агента ([immutable-versions.md](./immutable-versions.md)) |
| запуск ребёнка и запись его сессии | [agent-launch.md](./agent-launch.md) |

## Used In

- [design-agents.md](../../features/agent-platform/design-agents.md) — инструменты сессии и их проверка
- [design-task.md](../../features/deep-agents/design-task.md) — описание и схема `task` по флажкам глубокого агента (DC-6)
- [design-task-list.md](../../features/deep-agents/design-task-list.md) — четыре инструмента списка задач в группе runtime каждого агента (KD-2)
- [design-scripts.md](../../features/self-learning/design-scripts.md) — скрипты владельца в объявлении (KD-4)
- [design-memory.md](../../features/self-learning/design-memory.md) — инструменты памяти по флажку версии глубокого агента (KD-2, KD-4)
- [design-notepad.md](../../features/self-learning/design-notepad.md) — шесть инструментов блокнота в списках `tools` глубокого агента и сабагента; запуск из `ToolCaller.parentId` (KD-2, KD-3)
- [agent-guidance/design-server.md](../../features/agent-guidance/design-server.md) — `ask_user` у каждого вида агента, кроме тренера, `read_skill` у версии со скиллами и у чата, строки каталога в объявлении, как `startable` (KD-1, KD-6)
- [turn-context/design-server.md](../../features/turn-context/design-server.md) — отметка `readOnly` встроенного инструмента и `propose_steps`, показ в режиме согласования (KD-4)
- [design-memory-hygiene.md](../../features/schedules-search-memory/design-memory-hygiene.md) — номер версии в аргументах `remember` и `forget`, проверка записи в `execute` у `remember`, три причины отказа (KD-2, KD-4, KD-5)
- [document-coediting/design-server.md](../../features/document-coediting/design-server.md) — пять инструментов блокнота в `ChatAgent.kindTools`, область блокнота корня — дерево беседы (KD-6)
- [conversation-files/design-server.md](../../features/conversation-files/design-server.md) — `read_file` и `save_file` в собственных инструментах каждого агента рядом с `read_tool_result`; поле `files` у инструментов старта и `run_code` (KD-5, KD-6, KD-7)
- [deferred-tools/design-agents.md](../../features/deferred-tools/design-agents.md) — каталог MCP в `load_tools`, показ отдельно от набора исполнения (KD-2, KD-3)
- [descendant-history/design-core.md](../../features/descendant-history/design-core.md) — `read_agent_history` в группе runtime вместе с `list_agents` (KD-1)
- [mcp-source-notes/design-core.md](../../features/mcp-source-notes/design-core.md) — `McpSessionTool` несёт заметку своего сервера; строка сервера с заметкой перед его инструментами в каталоге `load_tools` (KD-2, KD-3)
- [daily-learning/design-core.md](../../features/daily-learning/design-core.md) — объявление разбора памяти строит класс, а не версия; без `run_code`, память только сотрудника (KD-5)
- [app-builder/design-api.md](../../features/app-builder/design-api.md) — `create_app` и `edit_app` во внешних инструментах `apps/api` с отметкой `deferred`; каталог `load_tools` не только из инструментов MCP (KD-1, KD-2)
