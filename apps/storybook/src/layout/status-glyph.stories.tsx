import preview from '#.storybook/preview';
import { LoaderCircleIcon } from 'lucide-react';

import {
  DelegationStatusGlyph,
  TaskStatusGlyph,
  TrainingStatusLabel,
} from '@ui/elements/agent-status';
import { StatusGlyph } from '@ui/elements/status-glyph';

const meta = preview.meta({
  title: 'Components/Status/Status glyph',
  component: StatusGlyph,
  args: { Icon: LoaderCircleIcon, spinning: true },
  parameters: {
    docs: {
      description: {
        component: `The status icon in its fixed slot. All spinning icons on screen turn in one phase. Under reduced motion a still dashed circle takes the place of the spin.

Task and delegation glyphs are decorative: the row says the status in words. The rules of the words are on the Agent status page.`,
      },
    },
  },
});

export const Spinning = meta.story();

export const Still = meta.story({ args: { spinning: false } });

export const Tasks = meta.story({
  render: () => (
    <ul className="flex flex-col gap-2 text-ui">
      <li className="flex items-center gap-2">
        <TaskStatusGlyph status="pending" />
        Pending
      </li>
      <li className="flex items-center gap-2">
        <TaskStatusGlyph status="in_progress" />
        In progress
      </li>
      <li className="flex items-center gap-2">
        <TaskStatusGlyph status="completed" />
        Completed
      </li>
      <li className="flex items-center gap-2">
        <TaskStatusGlyph status="in_progress" ended />
        Left in progress by a session that no longer runs
      </li>
    </ul>
  ),
});

export const Delegations = meta.story({
  render: () => (
    <ul className="flex flex-col gap-2 text-ui">
      <li className="flex items-center gap-2">
        <DelegationStatusGlyph status="running" awaiting={false} />
        In progress
      </li>
      <li className="flex items-center gap-2">
        <DelegationStatusGlyph status="running" awaiting />
        Waiting for you
      </li>
      <li className="flex items-center gap-2">
        <DelegationStatusGlyph status="completed" awaiting={false} />
        Done
      </li>
      <li className="flex items-center gap-2">
        <DelegationStatusGlyph status="failed" awaiting={false} />
        Failed
      </li>
      <li className="flex items-center gap-2">
        <DelegationStatusGlyph status="cancelled" awaiting={false} />
        Cancelled
      </li>
    </ul>
  ),
});

export const Trainings = meta.story({
  render: () => (
    <div className="flex flex-col items-start gap-2">
      <TrainingStatusLabel status="running" capped={false} reason={null} />
      <TrainingStatusLabel status="done" capped={false} reason={null} />
      <TrainingStatusLabel status="stopped" capped={false} reason={null} />
      <TrainingStatusLabel status="stopped" capped reason={null} />
      <TrainingStatusLabel
        status="failed"
        capped={false}
        reason="the model did not answer"
      />
    </div>
  ),
});
