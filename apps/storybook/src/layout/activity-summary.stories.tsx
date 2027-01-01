import preview from '#.storybook/preview';
import { useState, type ComponentProps } from 'react';

import { ActivitySummary } from '@ui/elements/activity-summary';
import { RunActivitySteps } from '@ui/elements/run-activity';

type Props = Omit<
  ComponentProps<typeof ActivitySummary>,
  'open' | 'setOpen' | 'children'
>;

function Chain(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <ActivitySummary {...props} open={open} setOpen={setOpen}>
      <RunActivitySteps>
        <p className="py-1 text-ui text-muted-foreground">
          The steps of the turn stand here.
        </p>
      </RunActivitySteps>
    </ActivitySummary>
  );
}

const START = Date.parse('2026-11-20T14:00:00Z');

const call = (outcome: string | null, callIndex: number) => ({
  type: 'tool-call',
  toolName: 'web_search',
  artifact: {
    server: null,
    state: outcome === null ? 'sending' : 'done',
    outcome,
  },
  timing: {
    startedAt: START + callIndex * 1000,
    completedAt: START + callIndex * 1000 + 42_000,
  },
});

const DONE = [call('success', 0), call('success', 1), call('success', 2)];

const meta = preview.meta({
  title: 'Components/Status/Activity summary',
  component: Chain,
  args: { parts: DONE, end: 'done', thought: null },
  parameters: {
    docs: {
      description: {
        component: `The one line over the steps of a turn: whether it works, waits or ended, for how long, and how many calls it made.

- A chain of one step has no summary.
- The number of calls shows once the turn is over; failed calls are counted beside it with their own icon.
- While the turn works the line names the current call, or shows the thought the model is on.
- A truncated line loses its start, so the newest words stay; a thought loses its end.
- The line is a button that opens and closes the steps, by Enter and Space too.`,
      },
    },
  },
});

export const Done = meta.story();

export const Working = meta.story({
  args: { parts: [call('success', 0), call(null, 1)], end: 'running' },
});

export const Thinking = meta.story({
  args: {
    parts: [call('success', 0), { type: 'reasoning' }],
    end: 'running',
    thought: 'Comparing the two releases of the checkout service',
  },
});

export const WaitingForTheUser = meta.story({
  args: { parts: [call('success', 0), { type: 'text' }], end: 'waiting' },
});

export const WithFailedCalls = meta.story({
  args: {
    parts: [
      call('success', 0),
      call('tool_error', 1),
      call('transport_failure', 2),
    ],
  },
});

export const Failed = meta.story({ args: { end: 'failed' } });

export const Stopped = meta.story({ args: { end: 'stopped' } });
