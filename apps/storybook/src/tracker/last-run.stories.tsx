import preview from '#.storybook/preview';

import { LastRun } from '@ui/features/tracker/last-run';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { LONG_ANSWER, run } from './data';

const meta = preview.meta({
  title: 'Blocks/Tasks/Last run',
  component: LastRun,
  args: { run: run(), waiting: false },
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
          'The last run of the open task: the agent’s answer, or why there is none yet, and the way to its chat. An answer on screen is marked as read in its chat. "Open chat" is a link; a deleted chat leaves words in its place, and a run no chat took has neither.',
      },
    },
  },
});

export const Answered = meta.story();

export const LongAnswer = meta.story({
  args: { run: run({ answer: { seq: 3, text: LONG_ANSWER } }) },
});

export const Working = meta.story({ args: { run: run({ answer: null }) } });

export const WaitingForYou = meta.story({
  args: { run: run({ answer: null }), waiting: true },
});

export const NotStarted = meta.story({
  args: {
    run: run({
      answer: null,
      conversation: null,
      refusal: 'agent_unavailable',
    }),
  },
});

export const Failed = meta.story({
  args: { run: run({ answer: null, failure: 'model_unavailable' }) },
});

export const ChatDeleted = meta.story({
  args: {
    run: run({ conversation: { id: null, title: null, deleted: true } }),
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
