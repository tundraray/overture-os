import preview from '#.storybook/preview';

import { AgentStatus, type AgentStatusView } from '@ui/elements/agent-status';

const STATUSES: AgentStatusView[] = [
  'working',
  'awaiting_confirmation',
  'interrupted',
  'completed',
  'failed',
  'stopped',
  'queued',
];

const meta = preview.meta({
  title: 'Components/Status/Agent status',
  component: AgentStatus,
  args: { status: 'working', variant: 'label' },
  parameters: {
    docs: {
      description: {
        component: `The status of an agent. One status looks the same everywhere.

**Variants**
- Label: wherever there is room, such as a header, a card, a report or a desktop list row.
- Icon: a step row of the turn card and a list row on a narrow screen.
- Event line: the status changed without a reply of the model. It stands in the feed with its time.

**Which status**
- "Waiting for you" is one word for both a decision and a question.
- "Queued" is not a seventh status: the agent works but waits for a place under the limit of running agents.
- A task, a plan step, a delegation and a training take the same icons and colours under their own words.
- A delegation that waits for its turn reads "In progress"; one whose sub-agent waits for the user reads "Waiting for you".

**Conversation states** (the thread list, \`conversation-state\`)
- Working, waiting for you, new answer and failed; a read and finished conversation has no mark.
- Nothing in the list moves: it stays open for hours.
- "New answer" and "failed" go away once the conversation is opened.

**Text**
- A label is one or two words, capitalised, without a full stop, and is never truncated.
- An event text is a short phrase without a full stop; the reason of a failure follows a colon.

**Accessibility**
- Label and event line are text; their icon is decorative.
- The icon variant is an image named by the status label. It takes no focus; its hint shows on hover after 500 ms.
- In a list row the conversation's sign is decorative: hidden text of the row's link says the state.
- The status never announces its own change; the screen decides what to announce.
- The icon's shape and the word carry the status; colour only adds to them.`,
      },
    },
  },
});

export const Label = meta.story({
  render: () => (
    <div className="flex flex-col items-start gap-2">
      {STATUSES.map((status) => (
        <AgentStatus key={status} status={status} variant="label" />
      ))}
    </div>
  ),
});

export const Icon = meta.story({
  render: () => (
    <div className="flex items-center gap-3">
      {STATUSES.map((status) => (
        <AgentStatus key={status} status={status} variant="icon" />
      ))}
    </div>
  ),
});

export const IconWithDetail = meta.story({
  render: () => (
    <AgentStatus status="working" variant="icon" detail="Claude Haiku 4.5" />
  ),
});

export const EventLine = meta.story({
  render: () => (
    <div className="flex flex-col">
      <AgentStatus
        status="stopped"
        variant="event"
        text="Stopped by you"
        at="2026-11-20T14:40:00Z"
      />
      <AgentStatus
        status="failed"
        variant="event"
        text="Failed: the model did not answer"
        at="2026-11-20T14:41:00Z"
        hint="provider_timeout"
      />
    </div>
  ),
});

export const LongEventOnNarrowScreen = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: () => (
    <div className="w-72">
      <AgentStatus
        status="failed"
        variant="event"
        text="Failed: the server of the ticket system refused the request and the account has to be connected again"
        at="2026-11-20T14:41:00Z"
      />
    </div>
  ),
});
