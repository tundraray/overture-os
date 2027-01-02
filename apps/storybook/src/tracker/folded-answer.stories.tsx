import preview from '#.storybook/preview';

import { DocumentMarkdown } from '@ui/features/chat/content/document-markdown';
import { FoldedAnswer } from '@ui/features/tracker/folded-answer';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { ANSWER, LONG_ANSWER } from './data';

const meta = preview.meta({
  title: 'Blocks/Tasks/Folded answer',
  component: FoldedAnswer,
  args: { children: <DocumentMarkdown text={LONG_ANSWER} /> },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-xl p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'An answer of the agent or words of the user; a text taller than 320 px fades out there until "Show more". The whole text is always in the page, so a screen reader reads it folded too, and a link below the edge opens the text when it takes focus. The button says whether it is expanded.',
      },
    },
  },
});

export const Folded = meta.story();

export const Short = meta.story({
  args: { children: <DocumentMarkdown text={ANSWER} /> },
});

export const Expanded = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('tracker.run.showMore') }),
    );
  },
});
