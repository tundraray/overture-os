import preview from '#.storybook/preview';

import type { ActivityStatus, TrackerTaskState } from '@overture-os/contracts';

import {
  TaskStateLabel,
  TrackerStatusGlyph,
} from '@ui/features/tracker/tracker-status';

const STATES: TrackerTaskState[] = [
  'in_progress',
  'waiting_for_you',
  'failed',
  'paused',
  'scheduled',
  'not_scheduled',
  'done',
];

const ACTIVITY: [ActivityStatus, string][] = [
  ['in_progress', 'In progress'],
  ['needs_decision', 'Waiting for you'],
  ['failed', 'Failed'],
  ['done', 'Done'],
  ['cancelled', 'Cancelled'],
];

const meta = preview.meta({
  title: 'Blocks/Tasks/Tracker status',
  component: TaskStateLabel,
  args: { state: 'in_progress' },
  decorators: [
    (Story) => (
      <div className="p-4 text-ui">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `What happens to a task of the user or an activity of the assistant now: the agent works, waits for the user, could not do it, is done. The platform or the assistant sets it, nobody changes it by hand. When a task runs next is said by its [time](?path=/docs/blocks-tasks-tracker-fields--docs); the steps of an agent's plan have statuses of their own. The list is narrowed by the [state filter](?path=/docs/blocks-tasks-state-filter--docs).

- The word starts with a capital, has no full stop, is never cut or wrapped, and takes the size of its line.
- Every icon is a circle of one size, told apart by its fill or mark, so the status reads without colour. No icon moves: the list is open for hours.
- Next to the word the icon is decorative. An icon alone needs the word as its accessible name and tooltip.
- A change cross-fades in place without moving its neighbours. The status announces nothing; the screen decides what to say.
- A task table shows the time instead of "Scheduled". An activity that waits for the user has bold words and a bold title in its row.`,
      },
    },
  },
});

export const One = meta.story();

export const EveryState = meta.story({
  render: () => (
    <ul className="flex flex-col items-start gap-2">
      {STATES.map((state) => (
        <li key={state}>
          <TaskStateLabel state={state} />
        </li>
      ))}
    </ul>
  ),
});

/** The icons alone, those of an activity of the assistant. */
export const ActivityIcons = meta.story({
  render: () => (
    <ul className="flex flex-col gap-2">
      {ACTIVITY.map(([status, word]) => (
        <li key={status} className="flex items-center gap-1">
          <TrackerStatusGlyph status={status} />
          <span className="text-caption text-muted-foreground">{word}</span>
        </li>
      ))}
    </ul>
  ),
});
