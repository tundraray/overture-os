import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { PresentArgsSchema } from './presentation';

const text = { kind: 'text', text: 'Detail' };

describe('visual report contract', () => {
  it('accepts a flat report with sections and every block kind, as a model-facing object schema', () => {
    const result = PresentArgsSchema.safeParse({
      title: 'Execution report',
      blocks: [
        { kind: 'section', title: 'Progress' },
        { kind: 'progress', label: 'Tasks', completed: 2, total: 3 },
        { kind: 'metrics', items: [{ label: 'Tasks', value: '3' }] },
        {
          kind: 'chart',
          title: 'Share',
          variant: 'pie',
          series: ['Share'],
          points: [
            { label: 'A', values: [2] },
            { label: 'B', values: [null] },
          ],
        },
        {
          kind: 'chart',
          title: 'Cost by speed',
          variant: 'scatter',
          series: ['Speed', 'Cost'],
          points: [{ label: 'Model A', values: [120, 3.5] }],
        },
        { kind: 'section', title: 'Plan' },
        {
          kind: 'timeline',
          phases: [{ title: 'Runtime', when: 'Weeks 1–2', status: 'success' }],
        },
        {
          kind: 'heatmap',
          title: 'Activity',
          columns: ['Mon', 'Tue'],
          matrix: [{ label: 'Week 1', values: [3, null] }],
        },
        {
          kind: 'diagram',
          title: 'Flow',
          source: 'flowchart TD\n A --> B',
          description: 'A leads to B',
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
    {
      kind: 'chart',
      title: 'Shares',
      variant: 'pie',
      series: ['A', 'B'],
      points: [{ label: 'Day', values: [1, 2] }],
    },
    {
      kind: 'chart',
      title: 'Shares',
      variant: 'pie',
      series: ['A'],
      points: [{ label: 'Day', values: [-1] }],
    },
    {
      kind: 'chart',
      title: 'Points',
      variant: 'scatter',
      series: ['X'],
      points: [{ label: 'One', values: [1] }],
    },
    {
      kind: 'heatmap',
      title: 'Activity',
      columns: ['Mon', 'Tue'],
      matrix: [{ label: 'Week 1', values: [3] }],
    },
    { kind: 'text', text: 'Report', onClick: 'runTool()' },
    {
      kind: 'diagram',
      title: 'Unsafe',
      source: 'flowchart TD\n A --> B\n click A "https://example.com"',
      description: 'Link',
    },
    {
      kind: 'diagram',
      title: 'Markup',
      source: 'flowchart TD\n A["<b>Bold</b>"] --> B',
      description: 'HTML label',
    },
    {
      kind: 'diagram',
      title: 'Other type',
      source: 'pie\n "A" : 1',
      description: 'Unsupported type',
    },
    { kind: 'card', blocks: [text] },
  ])('rejects unsupported or inconsistent blocks: $kind', (block) => {
    expect(PresentArgsSchema.safeParse({ blocks: [block] }).success).toBe(
      false,
    );
  });

  it.each([
    'sequenceDiagram\n participant B as Browser\n B->>W: Sign in\n W-->>B: 200 OK\n B-)W: Ping\n W--xB: Lost',
    'flowchart LR\n A ==> B\n B -.-> C\n C <--> D\n D --- E',
    'classDiagram\n Animal <|-- Duck\n Animal : +int age',
    'erDiagram\n CUSTOMER ||--o{ ORDER : places',
    'stateDiagram-v2\n [*] --> Still\n Still --> [*]',
    'gantt\n dateFormat YYYY-MM-DD\n section Build\n Runtime :a1, 2026-01-01, 14d',
  ])('accepts a plain diagram of a supported type: %s', (source) => {
    expect(
      PresentArgsSchema.safeParse({
        blocks: [
          { kind: 'diagram', title: 'Flow', source, description: 'Steps' },
        ],
      }).success,
    ).toBe(true);
  });

  it.each([
    ['13 content blocks', Array.from({ length: 13 }, () => text)],
    [
      '5 sections',
      Array.from({ length: 5 }, (_, i) => [
        { kind: 'section', title: `Part ${i}` },
        text,
      ]).flat(),
    ],
  ])('rejects a report over its limit: %s', (_, blocks) => {
    expect(PresentArgsSchema.safeParse({ blocks }).success).toBe(false);
  });
});
