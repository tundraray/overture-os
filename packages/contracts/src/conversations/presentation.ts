import { z } from 'zod';

export const PRESENT_TOOL = 'present';

const MAX_BLOCKS = 12;
const MAX_SECTIONS = 4;
const MAX_BYTES = 64 * 1024;
/** The status of a metric (`present` and the app's `Metrics`). */
export const PresentStatusSchema = z.enum([
  'neutral',
  'success',
  'warning',
  'error',
]);
/** The status of a step or a phase (`present` and the app's `StatusList` and `Timeline`). */
export const PresentStepStatusSchema = z.enum([
  'pending',
  'running',
  'success',
  'warning',
  'error',
]);
/** The kind of a chart (`present` and the app's `Chart`). */
export const PresentChartVariantSchema = z
  .enum(['bar', 'line', 'area', 'pie', 'scatter'])
  .describe(
    'pie: one series of shares; scatter: the first series is X, the others Y',
  );

const DIAGRAM_TYPES =
  /^(?:(?:flowchart|graph)\s|(?:sequenceDiagram|gantt|stateDiagram(?:-v2)?|classDiagram|erDiagram|timeline)\b)/;

/**
 * Whether a Mermaid source is a plain diagram of a supported type: no HTML, links, click handlers, styles, init
 * directives or front matter. Arrows (`-->>`, `==>`, `<|--`) are syntax; only the start of an HTML tag is refused.
 */
export function isPlainMermaidDiagram(source: string): boolean {
  return (
    DIAGRAM_TYPES.test(source.trim()) &&
    !/%%\{|^\s*---|\b(?:click|href|linkStyle|classDef|style|link|links)\s|<\s*[a-z!/?]/im.test(
      source,
    )
  );
}

/**
 * What bounds the props of a block: `present` caps every text and list of a report and refuses unknown fields; an
 * app's component takes the same props without limits.
 */
export interface BlockBounds {
  readonly object: <S extends z.core.$ZodLooseShape>(
    shape: S,
  ) => z.ZodObject<S>;
  readonly text: (min: number, max: number) => z.ZodString;
  readonly list: <T extends z.ZodType>(
    item: T,
    min: number,
    max: number,
  ) => z.ZodArray<T>;
  /** A count done so far: never negative in a report. */
  readonly count: z.ZodNumber;
  /** A total: above zero in a report. */
  readonly total: z.ZodNumber;
}

/** The props of each block in their order: one shape for `present` and for the app's display components. */
export function blockProps(b: BlockBounds) {
  const label = b.text(1, 200);
  const detail = b.text(0, 2000);
  const values = (max: number) => b.list(z.number().nullable(), 1, max);
  return {
    label,
    section: {
      title: label.describe(
        'Groups the blocks after it, up to the next section',
      ),
    },
    text: { text: b.text(1, 4000).describe('Short plain text') },
    metrics: {
      items: b.list(
        b.object({
          label,
          value: label.describe('Formatted number or value with unit'),
          detail: detail.optional(),
          status: PresentStatusSchema.optional(),
        }),
        1,
        8,
      ),
    },
    statusList: {
      items: b.list(
        b.object({
          label,
          status: PresentStepStatusSchema,
          detail: detail.optional(),
        }),
        1,
        8,
      ),
    },
    progress: { label, completed: b.count, total: b.total },
    table: {
      columns: b.list(label, 1, 8),
      rows: b.list(b.list(detail, 0, 8), 0, 50).describe('One cell per column'),
    },
    chart: {
      title: label,
      variant: PresentChartVariantSchema,
      unit: label.optional(),
      series: b.list(label, 1, 4),
      points: b
        .list(b.object({ label, values: values(4) }), 1, 100)
        .describe('One value per series, null for missing data'),
    },
    timeline: {
      phases: b.list(
        b.object({
          title: label,
          when: label.optional().describe('Date, period or phase'),
          status: PresentStepStatusSchema.optional(),
          detail: detail.optional(),
        }),
        1,
        12,
      ),
    },
    heatmap: {
      title: label,
      unit: label.optional(),
      columns: b.list(label, 1, 31),
      matrix: b
        .list(b.object({ label, values: values(31) }), 1, 12)
        .describe('One value per column, null for missing data'),
    },
    diagram: {
      title: label,
      source: b
        .text(1, 8000)
        .describe(
          'Mermaid flowchart, sequenceDiagram, gantt, stateDiagram, classDiagram, erDiagram or timeline, without links, styles or directives',
        ),
      description: b.text(1, 2000).describe('Text alternative for the diagram'),
    },
  };
}

const PRESENT_BOUNDS: BlockBounds = {
  object: z.strictObject,
  text: (min, max) => (min > 0 ? z.string().min(min) : z.string()).max(max),
  list: (item, min, max) =>
    (min > 0 ? z.array(item).min(min) : z.array(item)).max(max),
  count: z.number().nonnegative(),
  total: z.number().positive(),
};

const props = blockProps(PRESENT_BOUNDS);

const block = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('section'), ...props.section }),
  z.strictObject({ kind: z.literal('text'), ...props.text }),
  z.strictObject({ kind: z.literal('metrics'), ...props.metrics }),
  z.strictObject({ kind: z.literal('status_list'), ...props.statusList }),
  z.strictObject({ kind: z.literal('progress'), ...props.progress }),
  z.strictObject({ kind: z.literal('table'), ...props.table }),
  z.strictObject({ kind: z.literal('chart'), ...props.chart }),
  z.strictObject({ kind: z.literal('timeline'), ...props.timeline }),
  z.strictObject({ kind: z.literal('heatmap'), ...props.heatmap }),
  z.strictObject({ kind: z.literal('diagram'), ...props.diagram }),
]);

export type PresentBlock = z.infer<typeof block>;

export const PresentArgsSchema = z
  .strictObject({
    title: props.label.optional(),
    blocks: z
      .array(block)
      .min(1)
      .max(MAX_BLOCKS + MAX_SECTIONS)
      .describe('A flat list; a section block starts a titled group'),
  })
  .superRefine((report, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });

    const sameLength = (
      lists: readonly { values: readonly unknown[] }[],
      length: number,
      path: (string | number)[],
      key: 'points' | 'matrix',
      message: string,
    ) => {
      for (const [i, list] of lists.entries()) {
        if (list.values.length !== length) {
          issue([...path, key, i, 'values'], message);
        }
      }
    };

    const checkBlock = (
      item: (typeof report.blocks)[number],
      path: (string | number)[],
    ): void => {
      switch (item.kind) {
        case 'progress':
          if (item.completed > item.total) {
            issue([...path, 'completed'], 'Completed must not exceed total');
          }

          break;
        case 'table':
          for (const [j, row] of item.rows.entries()) {
            if (row.length !== item.columns.length) {
              issue([...path, 'rows', j], 'One cell per column is required');
            }
          }

          break;
        case 'chart':
          sameLength(
            item.points,
            item.series.length,
            path,
            'points',
            'One value per series is required',
          );

          if (item.variant === 'pie' && item.series.length !== 1) {
            issue([...path, 'series'], 'A pie chart has exactly one series');
          }
          if (
            item.variant === 'pie' &&
            item.points.some(({ values }) =>
              values.some((v) => v !== null && v < 0),
            )
          ) {
            issue([...path, 'points'], 'Pie shares must not be negative');
          }
          if (item.variant === 'scatter' && item.series.length < 2) {
            issue(
              [...path, 'series'],
              'A scatter chart needs the X series and at least one Y series',
            );
          }

          break;
        case 'heatmap':
          sameLength(
            item.matrix,
            item.columns.length,
            path,
            'matrix',
            'One value per column is required',
          );

          break;
        case 'diagram':
          if (!isPlainMermaidDiagram(item.source)) {
            issue(
              [...path, 'source'],
              'Use a plain Mermaid diagram of a supported type without HTML, links, styles or directives',
            );
          }

          break;
      }
    };

    for (const [i, item] of report.blocks.entries()) {
      checkBlock(item, ['blocks', i]);
    }

    const sections = report.blocks.filter(
      (item) => item.kind === 'section',
    ).length;

    if (sections > MAX_SECTIONS) {
      issue(['blocks'], `At most ${MAX_SECTIONS} sections are allowed`);
    }
    if (report.blocks.length - sections > MAX_BLOCKS) {
      issue(['blocks'], `At most ${MAX_BLOCKS} content blocks are allowed`);
    }
    if (new TextEncoder().encode(JSON.stringify(report)).length > MAX_BYTES) {
      issue(['blocks'], 'Report exceeds 64 KiB');
    }
  });

export type PresentArgs = z.infer<typeof PresentArgsSchema>;

/** The language of a fenced block that holds a report's JSON in a document or a reply (the same `PresentArgs`). */
export const REPORT_FENCE_LANGUAGE = 'report';
