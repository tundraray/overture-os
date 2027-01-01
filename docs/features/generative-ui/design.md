# Design: Generative UI в основном чате

**Status:** Draft · **Date:** 2026-12-10 · [PRD](prd.md) · [UXRD](uxrd.md)

## Decisions

### KD-1. Один владелец генерации — ChatAgent

В main есть отдельный ChatAgent (packages/agents/src/agents/chat/chat-agent.ts), который получает специальные инструменты через kindOwnTools/kindTools и формирует executionPrompt. Добавить present туда, с общей константой имени из contracts, по существующему pattern tool-declaration. Не добавлять в OwnTools.named, runtime tools, общий core policy или системный текст всех агентов. В отличие от общего rootOnly, выбор класса исключает корневой Trainer. Для расписания использовать существующее attendedOnly и его фактическую проверку; служебный trackerTask исключить из declaration и prompt. Политика обычного чата должна быть одинаковой при сборке и исполнении, а не только на стороне отображения. Закрытый браузер не меняет attendance пользовательского сообщения.

### KD-2. Один каталог и описание для модели

В packages/contracts разместить закрытый, независимый от React Zod-контракт PresentArgsSchema. Типы и описания каждого поля формируются в одной схеме: её получает model tool declaration, она же проверяет фактический вызов и передаётся web. Не вводить отдельный JSON-файл промпта или независимый каталог допустимых props. Семантический контракт принадлежит Overture OS, внешний renderer получает только проверенную форму через небольшой адаптер.

Контракт — плоский список смысловых блоков без вложенности: группу задаёт блок section, который открывает её до следующего section. Массив блоков внутри элемента массива слабые модели не пишут корректным JSON. Одна форма для всех моделей; выбор модели не меняет API.

```ts
type PresentArgs = { title?: string; blocks: Block[] };

type Block =
  | { kind: 'section'; title: string }
  | { kind: 'text'; text: string }
  | { kind: 'metrics'; items: Array<{
      label: string; value: string; detail?: string;
      status?: 'neutral' | 'success' | 'warning' | 'error';
    }> }
  | { kind: 'status_list'; items: Array<{ label: string; status: Step; detail?: string }> }
  | { kind: 'progress'; label: string; completed: number; total: number }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'chart'; title: string; variant: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
      unit?: string; series: string[]; points: Array<{ label: string; values: Array<number | null> }> }
  | { kind: 'timeline'; phases: Array<{ title: string; when?: string; status?: Step; detail?: string }> }
  | { kind: 'heatmap'; title: string; unit?: string; columns: string[];
      matrix: Array<{ label: string; values: Array<number | null> }> }
  | { kind: 'diagram'; title: string; source: string; description: string };

type Step = 'pending' | 'running' | 'success' | 'warning' | 'error';
```

Строгие объекты; неизвестные поля отклоняются. Пределы: 12 содержательных блоков и 4 section, 8 показателей или состояний в группе, 8 столбцов и 50 строк таблицы, 4 ряда и 100 точек графика, 12 этапов timeline, 12 строк и 31 столбец heatmap, 8000 знаков схемы, 64 KiB аргументов. Число ячеек строки таблицы равно числу столбцов, значений точки — числу рядов, значений строки matrix у heatmap — числу столбцов; null обозначает отсутствие. У pie ровно один ряд и нет отрицательных долей; у scatter первый ряд — X, остальные — Y, рядов не меньше двух. Progress имеет total > 0 и 0 ≤ completed ≤ total. Имя поля с данными уникально по всему каталогу (у timeline — phases, у heatmap — matrix): провайдер может приводить аргументы к схеме по имени поля без учёта kind. Схема — Mermaid flowchart, sequenceDiagram, gantt, stateDiagram, classDiagram, erDiagram или timeline без click, href, style, classDef, директив `%%{`, front matter и HTML-тегов; стрелки любых видов допустимы. Компоненты не получают произвольные стили, HTML, URL или выражения. Пределы — границы PoC, без настроек.

### KD-3. Инструкция модели

Текст policy входит в description инструмента present; схема и описания props автоматически идут через текущий tool declaration. Поэтому даже в ChatAgent инструкция не попадает в контекст расписания, где attendedOnly исключает сам инструмент. Общая policy про источники и подтверждение успеха сохраняется. Английский текст является предложением собственной продуктовой инструкции:

```text
Use the present tool when visual structure helps the user understand the answer:
metrics, comparisons, progress, tables, trends, and architecture diagrams.
For a simple question, answer directly in text. Honor requests for a visual
report or a specific format. Gather or calculate the necessary facts first.
Use a compact composition from the provided catalog; keep labels readable
and use the user's language. Choose metrics for key values, a table for
precise comparisons, a bar chart for categories, a line chart for ordered
trends, and a diagram for relationships or a process. Do not invent values,
units, sources, or completed work. Mark estimates and example data.
Use progress only when both completed work and its total are known.
Include a textual description of a diagram and a concise interpretation
in the normal answer. Avoid repeating the entire visual report in prose.
Subagents return facts and reports; compose their user-facing visuals here.
Use present only for information display, not for executing actions.
To collect input from the user, call ask_user with a form; present only displays information.
If it is refused, correct the stated problem or provide the answer in text.
```

Формы ввода в этот каталог не входят: их собирает модель инструментом `ask_user`, а рисуют компоненты полей формы ([chat-forms design.md](../chat-forms/design.md), KD-3).

Описание инструмента: "Show a compact visual report in the current chat from facts already collected. Select only the supported blocks. The report is saved with the conversation; the tool does not perform external actions." Не вводить обязательный preflight, маршрутизатор, critic, отдельный UI model или длинные примеры в каждом запросе. После реальных измерений можно сокращать описания; базовая работа должна идти без них у сабагентов.

### KD-4. Серверное исполнение и сохранение

present — собственный in_commit/readOnly инструмент чата, без confirmation: его эффект — вывод информации пользователю. Проверка через existing checkCall и общую схему, обычный tool_result success с коротким подтверждением. Браузер не возвращает результат и не управляет продолжением runtime. Аргументы уже записаны как model_answer.toolCalls, а исход — в tool_result: использовать именно эту пару как сохранённый отчёт. Не добавлять таблицу, новый message kind, отдельный artifact store или дублирующий JSON результата. Применить текущий путь разрешённого чтения истории; fork/export/import и compaction проверить для существующей пары. Если нормализация схемы меняет данные, web читает те же аргументы той же схемой, не повторяет правила вручную. Отчёт появляется только при подтверждённом success. Отдельного streaming дерева в первом срезе нет. Не писать содержимое отчёта в диагностический лог через loggedArgs; только число блоков и их виды.

### KD-5. Renderer в существующем web

В установленной версии [@assistant-ui/react 0.15.40](https://www.npmjs.com/package/@assistant-ui/react/v/0.15.40) есть публичный headless renderer GenerativeUIRender и GenerativeUISpec. Используем его напрямую, без @assistant-ui/generative-ui, дополнительного toolkit, компилятора или отдельного AI SDK runtime. Проверены экспорт и исходник точной версии; сборка и браузер ещё должны подтвердить совместимость.

Существующий toolCallPart в to-feed.ts уже передаёт args, outcome и artifact. Вид present даёт запись реестра видов `FEED_WIDGETS` с ключом `present` и классом `answer` ([feed-widgets design-web.md](../feed-widgets/design-web.md), KD-1): отчёт стоит целиком на месте вызова, как визуализация в тексте ответа. Запись строит проверенную спецификацию через presentationSpec и сохраняет callId и возможность поиска. Вызов класса `answer` прерывает цепочку рассуждений, поэтому present стоит вне свёрнутой цепочки. При отказе или невалидных данных запись отдаёт вызов общей строке вызова `ToolFallback`. FeedStore и транспорт остаются прежними.

Адаптер преобразует общую Zod-схему в разрешённые Report, Card, Leaf: блоки до первого section — прямо в Report, каждый section — Card со своими блоками. Leaf выбирает только собственные типизированные компоненты, произвольные свойства DOM, HTML и действия не передаются. Графики — статический SVG над числами и токенами темы (столбцы, линия, область, кольцо долей, точки) с таблицей значений. Таблица сортируется по клику на заголовок в браузере, числа сравниваются как числа. Timeline — этапы по вертикальной линии, heatmap — таблица чисел с подложкой `--chart-1` по доле значения. Существующий inline-vis остаётся для отдельно запрошенных sandboxed HTML визуализаций и не используется как исполнитель сгенерированного кода отчёта.


### KD-6. Отчёт в тексте документа

Тот же отчёт пишется в тексте ответа, отчёта агента или документа блокнота fenced-блоком с языком `report` и JSON аргументов present (`REPORT_FENCE_LANGUAGE` в contracts). Веб рисует его через существующий `visualizationLanguages` — тот же путь, что `inline-vis`, — проверяя JSON той же схемой `PresentArgsSchema` и показывая тем же `ReportView`. Текст, который ещё пишется, не JSON или не проходит схему, остаётся обычным блоком кода. Агенты узнают форму из одного абзаца (`REPORT_BLOCK_RULE` в packages/agents) — сжатый перечень блоков вместо полной схемы, которая добавила бы около 7.7 тыс. знаков к каждому вызову. Его несут описания `notepad_create` и `notepad_append` (основной чат, глубокие агенты и их сабагенты) и промпт обычного агента со свободным ответом после общей политики; агент со структурным ответом (судья) и тренер его не получают. Отдельного инструмента, хранилища или рендерера нет.

## Architecture

```mermaid
flowchart TD
 U["User"] --> A["ChatAgent"]
 A --> D["Existing tools / child reports"]
 D --> A
 CAT["Shared Zod catalog"] --> M["Tool schema + short chat policy"]
 M --> A
 A --> P["present"]
 CAT --> P
 P --> H[("Existing model_answer + tool_result")]
 H --> F["FeedStore / settledFeed"]
 F --> V["Validate saved args + adapter"]
 CAT --> V
 V --> R["Existing assistant-ui chat renderer"]
 R --> B["Visual report blocks"]
 A --> T["Normal text answer"]
```

## Integration map

| Existing building block | Change |
|---|---|
| contracts | PresentArgsSchema, tool name, descriptions |
| ChatAgent.kindTools/kindOwnTools | Tool only in ordinary main chat; policy in tool description |
| Existing tool execution / call records | Validate, return success and persist normally |
| `FEED_WIDGETS` entry `present` (class `answer`) | Render successful call at its existing position; failures fall back to ToolFallback |
| Design System | Visual blocks with theme and accessibility |
| Agent runtime, DB, permissions, subagents | Reused as-is |

## Verification

Check two critical defects at the lowest existing test level: a call outside ChatAgent's allowed scope must not execute; malformed input must not become UI. Existing tests of tool declaration and feed mapping are extended where relevant. Build/typecheck/lint and changed unit suites first. After browser review add only missing main-path integration/E2E per repository rules. Verify history reload, stop, closed-browser continuation and provider schema with actual configured cheap model. Compare total tokens and calls with ordinary text answer; present itself adds a normal tool step and may require the next model call, so no claim of zero overhead.

## Update History

| Date | Change |
|---|---|
| 2026-12-10 | First design: main-chat scope, semantic catalog, model guidance, durable tool and web renderer. |
| 2026-12-10 | Flat catalog with section; area, pie and scatter charts; timeline, heatmap, sortable table; more Mermaid types; the `report` fence in documents (KD-6). |
| 2026-12-10 | The ordinary agent's prompt carries the `report` block rule (KD-6). |
| 2026-12-12 | chat-library: installed `@assistant-ui/react` is 0.15.40; `GenerativeUIRender` is still exported. The present view is the `FEED_WIDGETS` entry `present` of class `answer` (KD-5). |
| 2026-12-12 | KD-3: the policy sends input collection to `ask_user` with a form; input forms live in [chat-forms design.md](../chat-forms/design.md) (KD-3). |
| 2026-12-23 | Диаграмма: сообщения ленты из истории строит `settledFeed`. |
| 2026-12-31 | По коду: путь `chat-agent.ts`. |

