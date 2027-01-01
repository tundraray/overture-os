import preview from '#.storybook/preview';

import type { ConversationState } from '@overture-os/contracts';

import {
  ConversationStateGlyph,
  ConversationStateLabel,
  ConversationStateMark,
} from '@ui/elements/conversation-state';

const STATES: [ConversationState, string][] = [
  ['working', 'Working'],
  ['waiting_for_you', 'Waiting for you'],
  ['new_answer', 'New answer'],
  ['failed', 'Failed'],
];

const meta = preview.meta({
  title: 'Components/Status/Conversation state',
  component: ConversationStateGlyph,
  args: { state: 'working', label: 'Working' },
  parameters: {
    docs: {
      description: {
        component: `The state of a conversation: in its row of the list (icon with a delayed hint), beside its name on a project's page (icon and word) and at the corner of the assistant's rail button.

All three are decorative: the row's link or the button says the state in its own name. What the states mean is on the Agent status page.`,
      },
    },
  },
});

export const Row = meta.story({
  render: () => (
    <div className="flex items-center gap-3">
      {STATES.map(([state, label]) => (
        <ConversationStateGlyph key={state} state={state} label={label} />
      ))}
    </div>
  ),
});

export const WithLabel = meta.story({
  render: () => (
    <div className="flex flex-col items-start gap-2">
      {STATES.map(([state, label]) => (
        <ConversationStateLabel key={state} state={state} label={label} />
      ))}
    </div>
  ),
});

export const RailMark = meta.story({
  render: () => (
    <div className="flex gap-4 bg-frame p-4">
      {STATES.map(([state, label]) => (
        <button
          key={state}
          type="button"
          aria-label={`Assistant: ${label}`}
          className="relative size-9 rounded-md bg-muted"
        >
          <ConversationStateMark state={state} />
        </button>
      ))}
    </div>
  ),
});
