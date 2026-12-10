# Design: Generative UI в основном чате

**Status:** Draft · **Date:** 2026-12-10 · [PRD](prd.md) · [UXRD](uxrd.md)

## Decisions

### KD-1. Один владелец генерации — ChatAgent

В main есть отдельный ChatAgent (packages/agents/src/agent/chat-agent.ts), который получает специальные инструменты через kindOwnTools/kindTools и формирует executionPrompt. Добавить present туда, с общей константой имени из contracts, по существующему pattern tool-declaration. Не добавлять в OwnTools.named, runtime tools, общий core policy или системный текст всех агентов. В отличие от общего rootOnly, выбор класса исключает корневой Trainer. Для расписания использовать существующее attendedOnly и его фактическую проверку; служебный trackerTask исключить из declaration и prompt. Политика обычного чата должна быть одинаковой при сборке и исполнении, а не только на стороне отображения. Закрытый браузер не меняет attendance пользовательского сообщения.

### KD-2. Один каталог и описание для модели

В packages/contracts разместить закрытый, независимый от React Zod-контракт PresentArgsSchema. Типы и описания каждого поля формируются в одной схеме: её получает model tool declaration, она же проверяет фактический вызов и передаётся web. Не вводить отдельный JSON-файл промпта или независимый каталог допустимых props. Семантический контракт принадлежит Overture OS, внешний renderer получает только проверенную форму через небольшой адаптер.

Первый контракт — ограниченный плоский список смысловых блоков, без рекурсивного произвольного дерева. Карточка может содержать один список листовых блоков; глубже композиция не требуется. Это уменьшает размер provider tool schema и упрощает генерацию для малых моделей. Одна форма для всех моделей; выбор моделей не меняет API.

Предлагаемая форма (поля и имена уточнить при проверке renderer/provider, до реализации):

```ts
type PresentArgs = {
  title?: string;
  blocks: Array<Leaf | { kind: 'card'; title?: string; blocks: Leaf[] }>;
};

type Leaf =
  | { kind: 'text'; text: string }
  | { kind: 'metrics'; items: Array<{
      label: string; value: string; detail?: string;
      status?: 'neutral' | 'success' | 'warning' | 'error';
    }> }
  | { kind: 'status_list'; items: Array<{
      label: string; status: 'pending' | 'running' | 'success' | 'warning' | 'error';
      detail?: string;
    }> }
  | { kind: 'progress'; label: string; completed: number; total: number }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'chart'; title: string; variant: 'bar' | 'line'; unit?: string;
      series: string[]; points: Array<{ label: string; values: Array<number | null> }> }
  | { kind: 'diagram'; title: string; source: string; description: string };
```

Строгие объекты; неизвестные поля отклоняются. Предлагаемые пределы PoC: максимум 12 листовых блоков суммарно, 8 показателей/состояний в группе, 8 столбцов и 50 строк таблицы, 4 ряда и 100 точек графика, 8000 символов Mermaid, 64 KiB сериализованных аргументов. В строках таблицы число ячеек совпадает с числом столбцов, в каждой точке — с series.length; числа конечные, null обозначает отсутствие. Progress имеет total > 0 и 0 ≤ completed ≤ total. Текстовые поля и подписи ограничить в контракте. Размеры — границы первого среза, без настроек. Компоненты не получают произвольные стили, HTML, URL или выражения. Схема должна быть проверена на фактическом пути Zod → tool JSON schema → используемые провайдеры; top-level object обязателен. Если provider не принимает вложенный union, компактное описание плюс проверка сервера решают это одним контрактом, без второй модели.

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
If it is refused, correct the stated problem or provide the answer in text.
```

Описание инструмента: "Show a compact visual report in the current chat from facts already collected. Select only the supported blocks. The report is saved with the conversation; the tool does not perform external actions." Не вводить обязательный preflight, маршрутизатор, critic, отдельный UI model или длинные примеры в каждом запросе. После реальных измерений можно сокращать описания; базовая работа должна идти без них у сабагентов.

### KD-4. Серверное исполнение и сохранение

present — собственный in_commit/readOnly инструмент чата, без confirmation: его эффект — вывод информации пользователю. Проверка через existing checkCall и общую схему, обычный tool_result success с коротким подтверждением. Браузер не возвращает результат и не управляет продолжением runtime. Аргументы уже записаны как model_answer.toolCalls, а исход — в tool_result: использовать именно эту пару как сохранённый отчёт. Не добавлять таблицу, новый message kind, отдельный artifact store или дублирующий JSON результата. Применить текущий путь разрешённого чтения истории; fork/export/import и compaction проверить для существующей пары. Если нормализация схемы меняет данные, web читает те же аргументы той же схемой, не повторяет правила вручную. Отчёт появляется только при подтверждённом success. Отдельного streaming дерева в первом срезе нет. Не писать содержимое отчёта в диагностический лог через loggedArgs; только число блоков и их виды.

### KD-5. Renderer в существующем web

Проверена main: apps/web зависит от @assistant-ui/react 0.15.37, @assistant-ui/react-markdown 0.14.26, assistant-stream 0.3.58; Generative UI package не объявлен. Использовать совместимую закреплённую версию @assistant-ui/generative-ui с React renderer (dependency spike до установки); если public renderer API/peer dependencies несовместимы, проверить совместимый @assistant-ui/react-generative-ui. Выбрать один пакет, не ставить оба. Не подключать frontend execution/toolkit с отдельным AI SDK runtime. Наличие готового renderer в текущей версии не подтверждено сборкой. Проверить public API и лицензию зависимости, сформировать lockfile штатным pnpm.

В apps/web/src/features/chat/feed/to-feed.ts существующий toolCallPart передаёт args, outcome и artifact в assistant-ui. Выделить успешный present в существующем механизме частей ленты, сохранить порядок, callId и возможность поиска. Если renderer встраивается только как специализированный Tool UI, использовать ветку ToolFallback и выводить визуальное содержимое без обычной свёрнутой оболочки; ошибки продолжают обычный путь. Не менять FeedStore и транспорт без выявленной причины. Вспомогательные UI-модели не нужны.

Адаптер преобразует ограниченные семантические блоки в допустимый компонентный каталог renderer. Существующие Design System primitives — для layout, metrics, status list и progress; графики и Mermaid — через совместимые объявленные зависимости или поддерживаемые renderer-компоненты. Не переносить исходники внешнего проекта. График получает только числа и подписи, локальный текстовый view предоставляет те же данные. Mermaid строится в strict security mode, без HTML labels, click/link, init directives и произвольного CSS; ограничить поддерживаемые типы схем для первого среза (flowchart, sequence). Ошибка парсинга остаётся в своём блоке с description. Не исполнять произвольный код и не выдавать model-controlled props в DOM без фильтра.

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
 H --> F["FeedStore / toFeed"]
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
| to-feed.ts / ToolFallback | Render successful call at its existing position |
| Design System | Visual blocks with theme and accessibility |
| Agent runtime, DB, permissions, subagents | Reused as-is |

## Verification

Check two critical defects at the lowest existing test level: a call outside ChatAgent's allowed scope must not execute; malformed input must not become UI. Existing tests of tool declaration and feed mapping are extended where relevant. Build/typecheck/lint and changed unit suites first. After browser review add only missing main-path integration/E2E per repository rules. Verify history reload, stop, closed-browser continuation and provider schema with actual configured cheap model. Compare total tokens and calls with ordinary text answer; present itself adds a normal tool step and may require the next model call, so no claim of zero overhead.

## Update History

| Date | Change |
|---|---|
| 2026-12-10 | First design: main-chat scope, semantic catalog, model guidance, durable tool and web renderer. |

## Renderer spike result (2026-12-10)

The exact installed assistant-ui release [0.15.37](https://github.com/assistant-ui/assistant-ui/tree/8d69ac5074775af0a0ab6745684c6349d75d6a68) exports GenerativeUIRender and GenerativeUISpec from @assistant-ui/react. Use its allowlisted React renderer directly with the existing successful tool artifact, and the library's tool-name grouping rule to keep present outside collapsed tool groups. No new generative-ui package, compiler, runtime or lockfile change is required. This is a narrower implementation of KD-5. The shared schema validates before mapping to Report, Card and Leaf. The chart is a small static SVG over checked values using existing chart theme tokens with a table alternative. Existing inline-vis handles arbitrary sandboxed HTML; this feature does not generate or execute that HTML. Mermaid rendering still requires a verified dependency; until then the diagram block shows its description and source, not a rendered graph. Browser and CI verification remain open.
