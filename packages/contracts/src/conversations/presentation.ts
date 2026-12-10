import { z } from 'zod';

export const PRESENT_TOOL = 'present';

const MAX_BLOCKS = 12;
const MAX_SECTIONS = 4;
const MAX_BYTES = 64 * 1024;
const label = z.string().min(1).max(200);
const detail = z.string().max(2000);
const status = z.enum(['neutral', 'success', 'warning', 'error']);
const stepStatus = z.enum([
  'pending',
  'running',
  'success',
  'warning',
  'error',
]);
const DIAGRAM_TYPES =
  /^(?:(?:flowchart|graph)\s|(?:sequenceDiagram|gantt|stateDiagram(?:-v2)?|classDiagram|erDiagram|timeline)\b)/;
const block = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('section'),
    title: label.describe('Groups the blocks after it, up to the next section'),
  }),
  z.strictObject({
    kind: z.literal('text'),
    text: z.string().min(1).max(4000).describe('Short plain text'),
  }),
  z.strictObject({
    kind: z.literal('metrics'),
    items: z
      .array(
        z.strictObject({
          label,
          value: label.describe('Formatted number or value with unit'),
          detail: detail.optional(),
          status: status.optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  z.strictObject({
    kind: z.literal('status_list'),
    items: z
      .array(
        z.strictObject({
          label,
          status: stepStatus,
          detail: detail.optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  z.strictObject({
    kind: z.literal('progress'),
    label,
    completed: z.number().nonnegative(),
    total: z.number().positive(),
  }),
  z.strictObject({
    kind: z.literal('table'),
    columns: z.array(label).min(1).max(8),
    rows: z.array(z.array(detail).max(8)).max(50),
  }),
  z.strictObject({
    kind: z.literal('chart'),
    title: label,
    variant: z
      .enum(['bar', 'line', 'area', 'pie', 'scatter'])
      .describe(
        'pie: one series of shares; scatter: the first series is X, the others Y',
      ),
    unit: label.optional(),
    series: z.array(label).min(1).max(4),
    points: z
      .array(
        z.strictObject({
          label,
          values: z.array(z.number().nullable()).min(1).max(4),
        }),
      )
      .min(1)
      .max(100)
      .describe('One value per series, null for missing data'),
  }),
  z.strictObject({
    kind: z.literal('timeline'),
    phases: z
      .array(
        z.strictObject({
          title: label,
          when: label.optional().describe('Date, period or phase'),
          status: stepStatus.optional(),
          detail: detail.optional(),
        }),
      )
      .min(1)
      .max(12),
  }),
  z.strictObject({
    kind: z.literal('heatmap'),
    title: label,
    unit: label.optional(),
    columns: z.array(label).min(1).max(31),
    matrix: z
      .array(
        z.strictObject({
          label,
          values: z.array(z.number().nullable()).min(1).max(31),
        }),
      )
      .min(1)
      .max(12)
      .describe('One value per column, null for missing data'),
  }),
  z.strictObject({
    kind: z.literal('diagram'),
    title: label,
    source: z
      .string()
      .min(1)
      .max(8000)
      .describe(
        'Mermaid flowchart, sequenceDiagram, gantt, stateDiagram, classDiagram, erDiagram or timeline, without links, styles or directives',
      ),
    description: detail.min(1).describe('Text alternative for the diagram'),
  }),
]);

export type PresentBlock = z.infer<typeof block>;

export const PresentArgsSchema = z
  .strictObject({
    title: label.optional(),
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
    ) =>
      lists.forEach((list, i) => {
        if (list.values.length !== length)
          issue([...path, key, i, 'values'], message);
      });
    report.blocks.forEach((item, i) => {
      const path = ['blocks', i];
      switch (item.kind) {
        case 'progress':
          if (item.completed > item.total)
            issue([...path, 'completed'], 'Completed must not exceed total');
          break;
        case 'table':
          item.rows.forEach((row, j) => {
            if (row.length !== item.columns.length)
              issue([...path, 'rows', j], 'One cell per column is required');
          });
          break;
        case 'chart':
          sameLength(
            item.points,
            item.series.length,
            path,
            'points',
            'One value per series is required',
          );
          if (item.variant === 'pie' && item.series.length !== 1)
            issue([...path, 'series'], 'A pie chart has exactly one series');
          if (
            item.variant === 'pie' &&
            item.points.some(({ values }) =>
              values.some((v) => v !== null && v < 0),
            )
          )
            issue([...path, 'points'], 'Pie shares must not be negative');
          if (item.variant === 'scatter' && item.series.length < 2)
            issue(
              [...path, 'series'],
              'A scatter chart needs the X series and at least one Y series',
            );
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
          if (
            !DIAGRAM_TYPES.test(item.source.trim()) ||
            // Arrows (`-->>`, `==>`, `<|--`) are syntax; only the start of an HTML tag is refused.
            /%%\{|^\s*---|\b(?:click|href|linkStyle|classDef|style|link|links)\s|<\s*[a-z!/?]/im.test(
              item.source,
            )
          )
            issue(
              [...path, 'source'],
              'Use a plain Mermaid diagram of a supported type without HTML, links, styles or directives',
            );
          break;
      }
    });
    const sections = report.blocks.filter(
      (item) => item.kind === 'section',
    ).length;
    if (sections > MAX_SECTIONS)
      issue(['blocks'], `At most ${MAX_SECTIONS} sections are allowed`);
    if (report.blocks.length - sections > MAX_BLOCKS)
      issue(['blocks'], `At most ${MAX_BLOCKS} content blocks are allowed`);
    if (new TextEncoder().encode(JSON.stringify(report)).length > MAX_BYTES)
      issue(['blocks'], 'Report exceeds 64 KiB');
  });

export type PresentArgs = z.infer<typeof PresentArgsSchema>;

/** The language of a fenced block that holds a report's JSON in a document or a reply (the same `PresentArgs`). */
export const REPORT_FENCE_LANGUAGE = 'report';
