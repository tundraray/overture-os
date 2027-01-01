import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { TaskTable } from '@ui/features/tracker/task-table';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { summary, TASK_ID, TASKS } from './data';

const ready = (data: typeof TASKS) =>
  ({
    status: 'ready',
    data,
    error: undefined,
    reload: fn(),
  }) as const;

const meta = preview.meta({
  title: 'Blocks/Tasks/Task table',
  component: TaskTable,
  args: { list: ready(TASKS), openId: null, narrowed: false },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The tasks with their next run or state and how they repeat. A row is a link that opens the task beside the table.

- A screen reader hears the title with the next run or the state, the repeat and "new answer" as one name.
- Why the chat did not take the last run stands in a line under its task and is announced.
- A list read again after a failure keeps its rows.`,
      },
    },
  },
});

export const Filled = meta.story();

export const OpenRow = meta.story({ args: { openId: TASK_ID } });

export const LongTitle = meta.story({
  args: {
    list: ready([
      summary({
        title:
          'Collect every error of the checkout, the payment client and the refunds page since yesterday evening and compare them with the last release',
        unread: true,
      }),
    ]),
  },
});

export const Loading = meta.story({
  args: {
    list: {
      status: 'loading',
      data: undefined,
      error: undefined,
      reload: fn(),
    },
  },
});

export const Empty = meta.story({ args: { list: ready([]) } });

export const NoMatches = meta.story({
  args: { list: ready([]), narrowed: true },
});

export const LoadError = meta.story({
  args: {
    list: {
      status: 'error',
      data: undefined,
      error: new Error('Database is down'),
      reload: fn(),
    },
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
