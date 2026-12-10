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

В установленной версии [@assistant-ui/react 0.15.37](https://github.com/assistant-ui/assistant-ui/tree/8d69ac5074775af0a0ab6745684c6349d75d6a68) есть публичный headless renderer GenerativeUIRender и GenerativeUISpec. Используем его напрямую, без @assistant-ui/generative-ui, дополнительного toolkit, компилятора или отдельного AI SDK runtime. Проверены экспорт и исходник точной версии; сборка и браузер ещё должны подтвердить совместимость.

Существующий toolCallPart в to-feed.ts уже передаёт args, outcome и artifact. ToolFallback для успешного встроенного present строит проверенную спецификацию через presentationSpec, сохраняет callId и возможность поиска. Группировка по имени инструмента выводит present вне сворачиваемой группы инструментов. При отказе или невалидных данных сохраняется обычный ToolBlock. FeedStore и транспорт остаются прежними.

Адаптер преобразует общую Zod-схему в разрешённые Report, Card, Leaf. Leaf выбирает только собственные типизированные компоненты, произвольные свойства DOM, HTML и действия не передаются. График — статический SVG над числами и существующими токенами темы с таблицей значений. Существующий inline-vis остаётся для отдельно запрошенных sandboxed HTML визуализаций и не используется как исполнитель сгенерированного кода отчёта. Схему рисует закреплённая зависимость mermaid 12.4.1: загружается при первой схеме, securityLevel strict, без HTML labels; click/link, init directives и произвольный CSS отсекает контракт, допускаются только flowchart и sequenceDiagram. Цвета рисунка — токены темы через themeCSS, поэтому смена темы не требует новой отрисовки. Ошибка отрисовки локальна: блок показывает строку об ошибке, описание и исходный текст. Не вводить отдельный engine или клиентский tool runtime. Вид блоков — [Визуальный отчёт](../../design-system/components/visual-report.md).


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

