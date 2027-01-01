import preview from '#.storybook/preview';
import { http } from 'msw';
import { fn, screen } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { TaskPane } from '@ui/features/tracker/task-pane';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { text } from '../testing/play';

import { LONG_ANSWER, run, task, taskHandlers } from './data';

const meta = preview.meta({
  title: 'Blocks/Tasks/Task pane',
  component: TaskPane,
  args: { task: task(), stale: false, onChanged: fn(), onDeleted: fn() },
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
        component: `The open task: its time and actions, what it asks for, the last run with the answer and the runs before it. The screen of tasks shows it beside the list, the side panel in a tab.

- The header's actions are "⋯" (Pause or Resume, Rename, Delete) and "Edit".
- "Rename" puts a field in place of the title; saved or cancelled, focus returns to "⋯".
- "Delete" asks first; after it focus goes to the title of the page.
- Pausing and resuming answer with a toast that names the next run; a time that has passed asks for a new one.
- An answer that arrives while the task is open is announced politely.
- A failed re-read keeps the task and offers to try again.`,
      },
    },
  },
  ...uses(...taskHandlers()),
});

export const Answered = meta.story();

export const NoRunsYet = meta.story({
  args: { task: task({ lastRun: null }) },
});

export const LongInstructionAndAnswer = meta.story({
  args: {
    task: task({
      title:
        'Sum up every error of the checkout and of the payment client since yesterday',
      instruction:
        'Sum up the errors of the checkout since yesterday.\nGroup them by service.\nCompare with the last release.\nList the tickets already open.\nSay which ones need a person today.\nKeep it under ten lines.',
      lastRun: run({ answer: { seq: 3, text: LONG_ANSWER } }),
    }),
  },
});

export const Stale = meta.story({ args: { stale: true } });

export const ActionsMenu = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('tracker.task.actions') }),
    );
  },
});

export const Renaming = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('tracker.task.actions') }),
    );

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('tracker.task.rename'),
      }),
    );
  },
});

export const ConfirmDelete = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('tracker.task.actions') }),
    );

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('tracker.task.delete'),
      }),
    );
  },
});

export const PauseRefused = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.patch('/api/tracker/tasks/:id', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: text('tracker.task.actions') }),
    );

    await userEvent.click(
      await screen.findByRole('menuitem', { name: text('tracker.task.pause') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
