import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { TrackerRule } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import { TaskPane } from '@ui/features/tracker/task-pane';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { onDay, TIME_ZONE } from '../testing/hours-ago';

import { task, taskHandlers } from './data';

const weekdays: TrackerRule = {
  kind: 'weekdays',
  days: [1, 2, 3, 4, 5],
  time: '09:00',
};

const meta = preview.meta({
  title: 'Blocks/Tasks/Tracker fields',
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
        component: `The time of a task or of an activity: when it runs next and how it repeats. Where something else matters more — the agent works, waits for the user, the task is paused — the [status](?path=/docs/blocks-tasks-tracker-status--docs) stands in the same place. The time is set by the fields of the [rule](?path=/docs/blocks-tasks-schedule-rule--docs) and of the [access](?path=/docs/blocks-tasks-schedule-access--docs). For one word about the state of a record use a state badge: it carries no date or repeat.

The line stands in the columns of the task table, in the second line of a narrow row, under the title of an open task (here), in the card of a chat, in the widget of the "Overview" and in an open activity of the assistant.

- A named time zone says in which zone the rule is kept; the next run is always in the browser's zone. "Today" and "tomorrow" inside a phrase start with a small letter.
- The time changes in place after each run, without animation.
- Plain text; inside the link of a row it is part of the link's name.
- The outcome of a pause or a resume is announced, a resume with its next run. A pause and a refusal are said by an icon and words, not by colour alone.
- A run the chat did not take stands as a reason that wraps, until the next accepted run.`,
      },
    },
  },
  ...uses(...taskHandlers()),
});

/** The repeat and the next run. */
export const Scheduled = meta.story();

/** Everything that differs from a plain task: the agent, another zone, the last day, a chosen chat, full access. */
export const Unusual = meta.story({
  args: {
    task: task({
      agent: { id: fixtureId(30), kind: 'agent', name: 'Ticket triage' },
      when: {
        rule: weekdays,
        timeZone:
          TIME_ZONE === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo',
        endDate: '2027-01-31',
      },
      conversation: {
        id: fixtureId(700),
        title: 'Payments on call',
        deleted: false,
        own: false,
      },
      access: 'full',
    }),
  },
});

export const EveryFewHours = meta.story({
  args: {
    task: task({
      when: {
        rule: { kind: 'every_hours', hours: 3 },
        timeZone: TIME_ZONE,
        endDate: null,
      },
      nextRunAt: onDay(0, 23),
    }),
  },
});

export const Working = meta.story({
  args: { task: task({ state: 'in_progress', nextRunAt: null }) },
});

export const Paused = meta.story({
  args: {
    task: task({ state: 'paused', paused: true, nextRunAt: null }),
  },
});

export const PausedByDeletedChat = meta.story({
  args: {
    task: task({
      state: 'paused',
      paused: true,
      nextRunAt: null,
      conversation: { id: null, title: null, deleted: true, own: false },
    }),
  },
});

/** A task without a time ran once, at its creation. */
export const RanOnce = meta.story({
  args: { task: task({ state: 'done', when: null, nextRunAt: null }) },
});
