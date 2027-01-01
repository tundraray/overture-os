import preview from '#.storybook/preview';
import { useState } from 'react';
import { userEvent, within } from 'storybook/test';

import type { PresentArgs } from '@overture-os/contracts';

import { PresentationChart } from '@ui/features/chat/presentation/presentation-chart';
import { reportSpec } from '@ui/features/chat/presentation/presentation-spec';
import { ReportView } from '@ui/features/chat/presentation/presentation-view';

type Block = PresentArgs['blocks'][number];

/** A report of `blocks` as a story's args; data outside the contract draws nothing. */
const report = (blocks: Block[], title?: string) => {
  const spec = reportSpec({ title, blocks });
  if (spec === null) throw new Error('The report does not fit its schema');

  return { args: { spec } };
};

const METRICS: Block = {
  kind: 'metrics',
  items: [
    { label: 'Tasks', value: '12' },
    {
      label: 'Errors',
      value: '1',
      detail: 'one more than usual',
      status: 'warning',
    },
    {
      label: 'Time',
      value: '4 min',
      detail: 'within the limit',
      status: 'success',
    },
  ],
};

const STATUSES: Block = {
  kind: 'status_list',
  items: [
    { label: 'Build', status: 'success' },
    { label: 'Unit tests', status: 'running' },
    { label: 'Deploy', status: 'pending', detail: 'Waits for the tests' },
    { label: 'Smoke check', status: 'warning', detail: 'One slow page' },
    { label: 'Migration', status: 'error', detail: 'A column is missing' },
  ],
};

const PROGRESS: Block = {
  kind: 'progress',
  label: 'Readiness',
  completed: 3,
  total: 4,
};

const TABLE: Block = {
  kind: 'table',
  columns: ['Service', 'Errors', 'Latency, ms'],
  rows: [
    ['checkout', '118', '31000'],
    ['gateway', '14', '420'],
    ['payments', '3', '95'],
  ],
};

const points = [
  { label: 'Monday', values: [120, 310] },
  { label: 'Tuesday', values: [140, 290] },
  { label: 'Wednesday', values: [null, null] },
  { label: 'Thursday', values: [180, 640] },
  { label: 'Friday', values: [130, 300] },
];

const chart = (variant: 'bar' | 'line' | 'area', title = 'Latency'): Block => ({
  kind: 'chart',
  title,
  variant,
  unit: 'ms',
  series: ['p50', 'p95'],
  points,
});

const PIE: Block = {
  kind: 'chart',
  title: 'Errors by service',
  variant: 'pie',
  series: ['Errors'],
  points: [
    { label: 'checkout', values: [118] },
    { label: 'gateway', values: [14] },
    { label: 'payments', values: [3] },
  ],
};

const SCATTER: Block = {
  kind: 'chart',
  title: 'Cost by speed',
  variant: 'scatter',
  series: ['Speed', 'Cost'],
  points: [
    { label: 'Model A', values: [120, 3.5] },
    { label: 'Model B', values: [80, 9] },
    { label: 'Model C', values: [200, 1] },
  ],
};

const TIMELINE: Block = {
  kind: 'timeline',
  phases: [
    { title: 'Runtime', when: 'Weeks 1–2', status: 'success' },
    { title: 'Tools', when: 'Weeks 3–4', status: 'running' },
    {
      title: 'Release',
      when: 'Week 5',
      status: 'pending',
      detail: 'After the review',
    },
  ],
};

const HEATMAP: Block = {
  kind: 'heatmap',
  title: 'Alerts',
  columns: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  matrix: [
    { label: 'Week 1', values: [3, 5, null, 12, 1] },
    { label: 'Week 2', values: [0, 2, 4, 6, 8] },
  ],
};

const DIAGRAM: Block = {
  kind: 'diagram',
  title: 'Deployment',
  source: 'flowchart LR\n  web --> api --> db',
  description: 'The web calls the API, the API reads the database.',
};

const meta = preview.meta({
  title: 'Blocks/Answer content/Visual report',
  component: ReportView,
  ...report(
    [
      { kind: 'text', text: 'All numbers are approximate.' },
      { kind: 'section', title: 'Results' },
      METRICS,
      STATUSES,
      PROGRESS,
    ],
    'Execution report',
  ),
  decorators: [
    (Story) => (
      <div className="text-body flex max-w-3xl flex-col gap-3">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'A report of facts the agent has already collected: indicators, statuses, progress, a table, charts, stages, a heat map and a diagram. The chat shows it with the `present` tool on the place of the call; any agent may also write it into an answer, a report or a document as a `report` block. The model only picks blocks of the catalogue; a free HTML page is the visualization block.',
          '',
          '**Text.** In the user’s language, short labels with a capital letter. A unit stands by the title of a chart or heat map. Only collected facts: estimates are marked in a label or a detail. At most 12 content blocks and 4 groups, 8 indicators or statuses in a group, 8 columns and 50 rows of a table, 4 series and 100 points of a chart, 12 stages, 12 rows and 31 columns of a heat map, 8000 characters of a diagram. Data that does not fit the schema never becomes interface.',
          '',
          '**Never colour alone.** A status is named by a word, every series and sector is in the legend, a chart has its table of values, a heat map cell has its number, a diagram has its text description.',
          '',
          '**Keyboard.** Column headers of a table are buttons: ascending, descending, then the original order; numbers compare as numbers. “Values”, the diagram source and the report details are disclosures with a visible focus.',
          '',
          '**Screen reader.** The report title is a level 3 heading, a group level 4. Indicators are a description list, progress a `progress` named by its label, the sorted column has `aria-sort`, stages an ordered list with the dot hidden. A chart is an image named by its title and a diagram one named by its description. In a heat map a missing value reads “Unknown”.',
        ].join('\n'),
      },
    },
  },
});

/** Text, then a titled group. */
export const Group = meta.story();

export const Table = meta.story(report([TABLE]));

export const TableSorted = meta.story({
  ...report([TABLE]),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: /Errors/ }),
    );
  },
});

export const Bars = meta.story(report([chart('bar')]));

export const Line = meta.story(report([chart('line')]));

export const Area = meta.story(report([chart('area')]));

function ChosenColumn() {
  const [selected, setSelected] = useState(3);
  return (
    <PresentationChart
      chart={{
        kind: 'chart',
        title: 'Latency',
        variant: 'line',
        unit: 'ms',
        series: ['p50', 'p95'],
        points,
      }}
      columns={{
        selected,
        onSelect: setSelected,
        breaks: [3],
        breakLabel: 'new server',
      }}
    />
  );
}

/** A chart of a screen whose columns are pressed to choose one; the lines stop where the points stop being comparable. */
export const Columns = meta.story({ render: () => <ChosenColumn /> });

export const Pie = meta.story(report([PIE]));

export const Scatter = meta.story(report([SCATTER]));

export const Timeline = meta.story(report([TIMELINE]));

export const Heatmap = meta.story(report([HEATMAP]));

export const Diagram = meta.story(report([DIAGRAM]));

export const Narrow = meta.story({
  ...report([METRICS, TABLE, chart('bar'), HEATMAP], 'Execution report'),
  globals: { viewport: { value: 'mobile2' } },
});
