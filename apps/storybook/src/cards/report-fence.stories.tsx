import preview from '#.storybook/preview';

import { Answer } from './answer';

const REPORT = JSON.stringify({
  title: 'Checkout incidents',
  blocks: [
    {
      kind: 'metrics',
      items: [
        { label: 'Incidents', value: '5' },
        { label: 'Longest', value: '31 s', status: 'error' },
      ],
    },
  ],
});

const fence = (body: string) =>
  `The week in numbers.\n\n\`\`\`report\n${body}\n\`\`\``;

const meta = preview.meta({
  title: 'Blocks/Answer content/Report fence',
  component: Answer,
  args: { text: fence(REPORT) },
  parameters: {
    docs: {
      description: {
        component:
          'A `report` block in an answer, an agent’s report or a document: drawn as the visual report once its JSON is whole and fits the schema of the report. Until then, and when it does not fit, it stays an ordinary code block.',
      },
    },
  },
});

export const Drawn = meta.story();

/** Still written or cut off: the code as it is. */
export const Unfinished = meta.story({
  args: { text: fence(REPORT.slice(0, 80)) },
});
