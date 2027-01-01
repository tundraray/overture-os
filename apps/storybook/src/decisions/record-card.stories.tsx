import preview from '#.storybook/preview';

import {
  agentContent,
  deepAgentContent,
  fixtureId,
  recordConfirmation,
} from '@overture-os/contracts/testing';

import { RecordCard } from '@ui/features/chat/cards/decision/record-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { pending, Stacked, taken } from './stack';

const BEFORE = {
  name: 'Log review',
  description: 'Looks for the causes of errors in the logs',
  content: agentContent(),
};

const AFTER = {
  ...BEFORE,
  name: 'Log and ticket review',
  content: agentContent({
    prompt:
      'Find the causes of the errors in the logs, match them with the tickets and list them.',
    servers: ['logs', 'tracker'],
  }),
};

const CARD = {
  recordId: fixtureId(7),
  kind: 'agent',
  system: false,
} as const;

const CREATE = recordConfirmation(
  { ...CARD, action: 'create', next: BEFORE, previous: null },
  { decisionId: 'r1' },
);

const meta = preview.meta({
  title: 'Blocks/Decision cards/Record card',
  component: RecordCard,
  args: { confirmation: CREATE, byChat: true, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation, onDecide }) => (
    <Stacked
      key={confirmation.decisionId}
      card={RecordCard}
      confirmation={confirmation}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The chat asks to create, change or delete a library record. The title names the action and the kind or name of the record. A create shows the name and the definition; an edit shows the definition with what changes marked; a delete shows the record, its description and that it cannot be undone, and its button is destructive. A record every user will see says so before the approval. A card that cannot be read is shown as an action card.',
      },
    },
  },
});

export const Create = meta.story();

export const CreateDeepAgent = meta.story({
  args: {
    confirmation: recordConfirmation(
      {
        ...CARD,
        kind: 'deep_agent',
        action: 'create',
        next: {
          name: 'Error review',
          description: 'Reviews the errors as a team',
          content: deepAgentContent(),
        },
        previous: null,
      },
      { decisionId: 'r2' },
    ),
  },
});

export const CreateForEveryone = meta.story({
  args: {
    confirmation: recordConfirmation(
      {
        ...CARD,
        system: true,
        action: 'create',
        next: BEFORE,
        previous: null,
      },
      { decisionId: 'r3' },
    ),
  },
});

export const Edit = meta.story({
  args: {
    confirmation: recordConfirmation(
      {
        ...CARD,
        action: 'edit',
        next: AFTER,
        previous: { ...BEFORE, version: 1 },
      },
      { decisionId: 'r4' },
    ),
  },
});

export const Delete = meta.story({
  args: {
    confirmation: recordConfirmation(
      {
        ...CARD,
        action: 'delete',
        next: null,
        previous: { ...BEFORE, version: 1 },
      },
      { decisionId: 'r5' },
    ),
  },
});

export const Sending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.recordCard.createButton'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
