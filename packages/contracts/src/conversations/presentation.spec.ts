import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { PresentArgsSchema } from './presentation';

describe('visual report contract', () => {
  it('accepts a mixed report and converts to a model-facing object schema', () => {
    const result = PresentArgsSchema.safeParse({
      title: 'Execution report',
      blocks: [
        { kind: 'progress', label: 'Tasks', completed: 2, total: 3 },
        {
          kind: 'card',
          blocks: [
            { kind: 'metrics', items: [{ label: 'Tasks', value: '3' }] },
            {
              kind: 'diagram',
              title: 'Flow',
              source: 'flowchart TD\n A --> B',
              description: 'A leads to B',
            },
          ],
        },
      ],
    });
    expect(result.success).toBe(true);
    expect(z.toJSONSchema(PresentArgsSchema).type).toBe('object');
  });

  it.each([
    { kind: 'progress', label: 'Tasks', completed: 4, total: 3 },
    { kind: 'table', columns: ['A', 'B'], rows: [['Only one']] },
    {
      kind: 'chart',
      title: 'Counts',
      variant: 'bar',
      series: ['A', 'B'],
      points: [{ label: 'Day', values: [1] }],
    },
    { kind: 'text', text: 'Report', onClick: 'runTool()' },
    {
      kind: 'diagram',
      title: 'Unsafe',
      source: 'flowchart TD\n A --> B\n click A "https://example.com"',
      description: 'Link',
    },
    { kind: 'card', blocks: [{ kind: 'card', blocks: [] }] },
  ])('rejects unsupported or inconsistent blocks: $kind', (block) => {
    expect(PresentArgsSchema.safeParse({ blocks: [block] }).success).toBe(
      false,
    );
  });

  it('rejects a composition whose nested blocks exceed the total limit', () => {
    const card = {
      kind: 'card',
      blocks: Array.from({ length: 7 }, () => ({
        kind: 'text',
        text: 'Detail',
      })),
    };
    expect(PresentArgsSchema.safeParse({ blocks: [card, card] }).success).toBe(
      false,
    );
  });
});
