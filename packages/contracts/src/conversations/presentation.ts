import { z } from 'zod';

export const PRESENT_TOOL = 'present';

const MAX_BLOCKS = 12;
const MAX_BYTES = 64 * 1024;
const label = z.string().min(1).max(200);
const detail = z.string().max(2000);
const status = z.enum(['neutral', 'success', 'warning', 'error']);
const leaf = z.discriminatedUnion('kind', [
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
          status: z.enum(['pending', 'running', 'success', 'warning', 'error']),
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
    variant: z.enum(['bar', 'line']),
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
    kind: z.literal('diagram'),
    title: label,
    source: z
      .string()
      .min(1)
      .max(8000)
      .describe(
        'Mermaid flowchart or sequenceDiagram, without links or directives',
      ),
    description: detail.min(1).describe('Text alternative for the diagram'),
  }),
]);
const block = z.union([
  leaf,
  z.strictObject({
    kind: z.literal('card'),
    title: label.optional(),
    blocks: z.array(leaf).min(1).max(MAX_BLOCKS),
  }),
]);

export const PresentArgsSchema = z
  .strictObject({
    title: label.optional(),
    blocks: z.array(block).min(1).max(MAX_BLOCKS),
  })
  .superRefine((report, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const check = (item: z.infer<typeof leaf>, path: (string | number)[]) => {
      switch (item.kind) {
        case 'progress':
          if (item.completed > item.total)
            issue([...path, 'completed'], 'Completed must not exceed total');
          break;
        case 'table':
          item.rows.forEach((row, i) => {
            if (row.length !== item.columns.length)
              issue([...path, 'rows', i], 'One cell per column is required');
          });
          break;
        case 'chart':
          item.points.forEach((point, i) => {
            if (point.values.length !== item.series.length)
              issue(
                [...path, 'points', i, 'values'],
                'One value per series is required',
              );
          });
          break;
        case 'diagram':
          if (
            !/^(flowchart\s|sequenceDiagram\b)/.test(item.source.trim()) ||
            // Arrows (`-->>`, `==>`, `<-->`) are syntax; only the start of an HTML tag is refused.
            /%%\{|^\s*---|\b(?:click|href|linkStyle|classDef|style|link|links)\s|<\s*[a-z!/?]/im.test(
              item.source,
            )
          )
            issue(
              [...path, 'source'],
              'Use a plain flowchart or sequence diagram without HTML, links, styles or directives',
            );
          break;
      }
    };
    let count = 0;
    report.blocks.forEach((item, i) => {
      if (item.kind === 'card') {
        count += item.blocks.length;
        item.blocks.forEach((child, j) =>
          check(child, ['blocks', i, 'blocks', j]),
        );
      } else {
        count += 1;
        check(item, ['blocks', i]);
      }
    });
    if (count > MAX_BLOCKS)
      issue(['blocks'], 'At most 12 leaf blocks are allowed');
    if (new TextEncoder().encode(JSON.stringify(report)).length > MAX_BYTES)
      issue(['blocks'], 'Report exceeds 64 KiB');
  });

export type PresentArgs = z.infer<typeof PresentArgsSchema>;
