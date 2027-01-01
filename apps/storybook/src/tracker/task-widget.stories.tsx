import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { TaskWidget } from '@ui/features/tracker/task-widget';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';

import { taskListHandler, TASKS } from './data';

const openChat = conversationHandlers(conversationView());

const named = (items: readonly { id: string }[]) =>
  ({ status: 'ready', items }) as const;

const meta = preview.meta({
  title: 'Blocks/Side panel/Task widget',
  component: TaskWidget,
  args: { widget: named(TASKS.slice(0, 4)), openerId: TASKS[1]!.id },
  decorators: [
    (Story) => (
      <InConversation threadId="t1">
        <div className="max-w-sm p-4">
          <Story />
        </div>
      </InConversation>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `"Tasks · N" in the "Overview" of a conversation: the user's tasks that write into it, the one that opened it first, then by the nearest run.

- A row holds the icon of the state, the title and the next run or the state; it opens the task's tab, and its name says the title and what stands beside it.
- A conversation without such tasks has no widget.`,
      },
    },
  },
  ...uses(...openChat, taskListHandler()),
});

export const Filled = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/tracker/tasks', () => delay('infinite'))),
});

export const ConversationLoading = meta.story({
  args: { widget: { status: 'loading' } },
});

export const LoadError = meta.story({
  args: { widget: { status: 'error', retry: fn() } },
});
