import preview from '#.storybook/preview';

import { ArrivingArea } from '@ui/documents/arriving-area';

const LINES = Array.from(
  { length: 24 },
  (_, at) =>
    `Line ${at + 1}: the gateway answered in ${20 + (at % 12)} seconds.`,
).join('\n');

const meta = preview.meta({
  title: 'Blocks/Documents/Arriving area',
  component: ArrivingArea<string>,
  args: {
    content: 'Raise the connection limit and',
    className: 'border-border-hairline border-t px-3 py-2.5',
    children: (text) => <p className="text-body whitespace-pre-line">{text}</p>,
  },
  decorators: [
    (Story) => (
      <div className="bg-card border-border max-w-[30rem] rounded-lg border">
        <p className="text-caption text-muted-foreground px-3 py-2">Writing…</p>
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The part of a feed card that shows what the agent is writing now. It only shows the last lines: it has no scroll of its own, takes no press or focus and is hidden from a screen reader, which reads the line of the card instead. It folds away when the writing ends; under reduced motion at once.',
      },
    },
  },
});

export const FirstWords = meta.story();

export const LongText = meta.story({ args: { content: LINES } });

export const Ended = meta.story({ args: { content: null } });
