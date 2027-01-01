import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { TaskTab } from '@ui/features/tracker/task-tab';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';

import { TASK_ID, taskHandlers } from './data';

const meta = preview.meta({
  title: 'Blocks/Tasks/Task tab',
  component: TaskTab,
  args: { taskId: TASK_ID, onClose: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="flex h-128 max-w-md flex-col p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The open task in a tab of the side panel. It takes no focus when it opens. A deletion closes the tab; a task deleted elsewhere reads "Task deleted".',
      },
    },
  },
  ...uses(...taskHandlers()),
});

export const Open = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/tracker/tasks/:id', () => delay('infinite'))),
});

export const Deleted = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/tracker/tasks/:id', () =>
      apiError(404, 'TRACKER_TASK_NOT_FOUND', 'Task not found'),
    ),
  ),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/tracker/tasks/:id', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
});
