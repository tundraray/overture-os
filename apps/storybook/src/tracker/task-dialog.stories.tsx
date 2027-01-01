import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { useState } from 'react';
import { fn, screen } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { TaskDialog } from '@ui/features/tracker/task-dialog';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { pressButton, startingWith, text } from '../testing/play';

import { agentsHandler, nextRunHandler, task } from './data';

type DemoProps = Pick<Parameters<typeof TaskDialog>[0], 'task' | 'onSaved'> & {
  initiallyOpen?: boolean;
};

function Demo({ initiallyOpen = true, ...props }: DemoProps) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <Button variant="outline" className="m-4" onClick={() => setOpen(true)}>
        {props.task === null ? 'New task' : 'Edit task'}
      </Button>
      <TaskDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Tasks/Task dialog',
  component: Demo,
  args: { task: null, onSaved: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The window of a new task and of a change of one. The instruction and the time are in sight; the agent, the time zone, where to reply, "New chat for each run" and the access are under "More".

- A new task offers "Now" first; with a time the [rule](?path=/docs/blocks-tasks-schedule-rule--docs) and the [access](?path=/docs/blocks-tasks-schedule-access--docs) apply.
- A refusal at a field moves focus to the first such field and unfolds "More" when the field is there; any other refusal is an alert above the buttons.
- While it is sent the fields and buttons are unavailable.
- A change sends only what the user changed. A created task takes focus to its title.`,
      },
    },
  },
  ...uses(agentsHandler, nextRunHandler),
});

export const Closed = meta.story({ args: { initiallyOpen: false } });

export const NewTask = meta.story({ tags: ['!autodocs'] });

export const MoreUnfolded = meta.story({
  tags: ['!autodocs'],
  args: { task: task() },
  play: pressButton(() => text('tracker.form.more')),
});

export const InstructionMissing = meta.story({
  tags: ['!autodocs'],
  play: pressButton(() => text('tracker.form.create')),
});

/** Full access chosen without the consent: "Save" stays focusable and a press moves focus to the tick. */
export const ConsentMissing = meta.story({
  tags: ['!autodocs'],
  args: { task: task() },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', { name: text('tracker.form.more') }),
    );

    await userEvent.click(
      await screen.findByRole('radio', {
        name: startingWith(text('tracker.access.full')),
      }),
    );

    await userEvent.click(
      screen.getByRole('button', { name: text('tracker.form.save') }),
    );

    // The tick has the focus; the scroll of the window does not follow it under a simulated press.
    screen.getByRole('checkbox').scrollIntoView({ block: 'nearest' });
  },
});

/** The chat the user chose is deleted, so "More" is open and only the task's own chat is left. */
export const ChosenChatDeleted = meta.story({
  tags: ['!autodocs'],
  args: {
    task: task({
      state: 'paused',
      paused: true,
      nextRunAt: null,
      agent: { id: fixtureId(40), kind: 'agent', name: 'Refund checker' },
      conversation: { id: null, title: null, deleted: true, own: false },
    }),
  },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  args: { task: task() },
  ...uses(
    http.patch('/api/tracker/tasks/:id', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
  play: async ({ userEvent }) => {
    await userEvent.type(
      await screen.findByRole('textbox', {
        name: text('tracker.form.instruction'),
      }),
      ' Group them by service.',
    );

    await userEvent.click(
      screen.getByRole('button', { name: text('tracker.form.save') }),
    );
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  args: { task: task() },
  ...uses(http.patch('/api/tracker/tasks/:id', () => delay('infinite'))),
  play: async ({ userEvent }) => {
    await userEvent.type(
      await screen.findByRole('textbox', {
        name: text('tracker.form.instruction'),
      }),
      ' Group them by service.',
    );

    await userEvent.click(
      screen.getByRole('button', { name: text('tracker.form.save') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  args: { task: task() },
  globals: { viewport: { value: 'mobile2' } },
  play: pressButton(() => text('tracker.form.more')),
});
