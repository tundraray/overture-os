import preview from '#.storybook/preview';

import { MarkedTextView } from '@ui/elements/marked-text';

const TEXT = 'The payment gateway returned 502 after 30 seconds of waiting.';

const meta = preview.meta({
  title: 'Blocks/Answer content/Marked text',
  component: MarkedTextView,
  args: { text: TEXT, marks: [{ start: 4, end: 19 }] },
  parameters: {
    docs: {
      description: {
        component:
          'Found words in a search result or in "My prompts": marked by weight and text colour, without a fill. The ranges come from the server as data, so the text is never read as HTML.',
      },
    },
  },
  decorators: [
    (Story) => (
      <p className="text-muted-foreground text-caption">
        <Story />
      </p>
    ),
  ],
});

export const OneMatch = meta.story();

export const SeveralMatches = meta.story({
  args: {
    marks: [
      { start: 4, end: 11 },
      { start: 29, end: 32 },
      { start: 39, end: 49 },
    ],
  },
});

export const NoMatches = meta.story({ args: { marks: [] } });
