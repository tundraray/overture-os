import preview from '#.storybook/preview';

import { ValueRows } from '@ui/elements/value-rows';

const meta = preview.meta({
  title: 'Components/Fields/Value rows',
  component: ValueRows,
  args: {
    label: 'Arguments',
    rows: [
      { key: 'title', label: 'Title', value: { kind: 'text', text: 'Refund' } },
      {
        key: 'filter',
        label: 'Filter',
        value: {
          kind: 'rows',
          rows: [
            {
              key: 'status',
              label: 'Status',
              value: { kind: 'code', text: 'failed' },
            },
          ],
        },
      },
    ],
    raw: '{\n  "title": "Refund",\n  "filter": { "status": "failed" }\n}',
    disclosure: true,
    density: 'data',
  },
  parameters: {
    docs: {
      description: {
        component:
          'The arguments or the result of a tool call for a person: rows "label — value". The arguments can also open the exact JSON under the rows (`aria-expanded`). Without rows the value shows as it came. A long JSON block scrolls inside and is a Tab stop.',
      },
    },
  },
  render: (args) => (
    <div className="max-w-md">
      <ValueRows {...args} />
    </div>
  ),
});

export const Rows = meta.story();

export const JsonOpen = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const InDecisionCard = meta.story({ args: { density: 'ui' } });

export const RawOnly = meta.story({
  args: { label: 'Result', rows: null, raw: '42 records', disclosure: false },
});

export const WithScript = meta.story({
  args: {
    script: { label: 'Script', text: 'return await tools.shop.search({});' },
  },
});
