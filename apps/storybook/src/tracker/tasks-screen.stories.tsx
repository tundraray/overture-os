import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { uses } from '../handlers';
import { text } from '../testing/play';

import {
  LONG_ANSWER,
  run,
  task,
  TASK_ID,
  taskHandlers,
  taskListHandler,
} from './data';

const OPEN = `/tasks/${TASK_ID}`;

const meta = preview.meta({
  title: 'Blocks/Tasks/Tasks screen',
  component: WebShell,
  args: { path: '/tasks' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The user's tasks, recently changed first, and the open one beside them: one screen for \`/tasks\` and \`/tasks/<id>\`, so the search, the filter and the scroll of the list stay while tasks are opened one after another.

- The page's title takes focus when the screen opens; the title of a task takes it when the task opens.
- Once the open task closes, focus returns to its row, or to the page's title when the row is gone.
- A new search or filter announces how many tasks it found. A run the chat did not take is announced once, when it appears in the whole list.
- In a narrow card the task covers the list and "Back to list" stands in place of the cross.`,
      },
    },
  },
  ...uses(taskListHandler(), ...taskHandlers()),
});

export const List = meta.story();

export const OpenTask = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
});

export const OpenTaskLongAnswer = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
  ...uses(
    ...taskHandlers(
      task({ lastRun: run({ answer: { seq: 3, text: LONG_ANSWER } }) }),
    ),
  ),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(taskListHandler([])),
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const [field] = await canvas.findAllByRole('searchbox', {
      name: text('tracker.list.search'),
    });

    await userEvent.type(field!, 'invoices');
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/tracker/tasks', () => delay('infinite'))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/tracker/tasks', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
});

export const TaskLoading = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
  ...uses(http.get('/api/tracker/tasks/:id', () => delay('infinite'))),
});

export const TaskNotFound = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
  ...uses(
    http.get('/api/tracker/tasks/:id', () =>
      apiError(404, 'TRACKER_TASK_NOT_FOUND', 'Task not found'),
    ),
  ),
});

export const TaskLoadError = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
  ...uses(
    http.get('/api/tracker/tasks/:id', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

export const NarrowOpenTask = meta.story({
  tags: ['!autodocs'],
  args: { path: OPEN },
  globals: { viewport: { value: 'mobile2' } },
});
