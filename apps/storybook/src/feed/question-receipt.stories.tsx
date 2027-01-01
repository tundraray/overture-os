import preview from '#.storybook/preview';

import {
  AGENTS_QUESTION_CONFIRMATION,
  type Confirmation,
  type Form,
} from '@overture-os/contracts';
import { confirmation, conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { toolCall, turnOf } from '../testing/turns';

const FORM: Form = {
  steps: [
    {
      kind: 'choice',
      id: 'service',
      header: 'Service',
      question: 'Which service should I look at first?',
      options: [{ label: 'Checkout' }, { label: 'Gateway' }],
      multiSelect: false,
      allowOther: false,
    },
    {
      kind: 'choice',
      id: 'period',
      header: 'Period',
      question: 'For which period?',
      options: [{ label: 'Last night' }, { label: 'The whole week' }],
      multiSelect: false,
      allowOther: false,
    },
  ],
};

const closed = (overrides: Partial<Confirmation>) =>
  reads(
    conversationView({
      entries: turnOf([[toolCall('c1', 'ask_user', FORM), {}]]),
      decisions: [
        confirmation({
          decisionId: 'd1',
          agentId: 'root',
          callId: 'c1',
          kind: AGENTS_QUESTION_CONFIRMATION,
          tool: 'ask_user',
          server: null,
          args: FORM,
          content: FORM,
          status: 'resolved',
          ...overrides,
        }),
      ],
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Agent steps/Question receipt',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'What is left of a closed question in the feed: the answers in one line, and by questions when opened; a skipped question and one a stop ended say so and do not open.',
      },
    },
  },
  ...closed({
    resolution: {
      approve: true,
      args: FORM,
      answers: {
        values: { service: 'Gateway', period: 'Last night' },
        other: {},
      },
    },
  }),
});

export const Answered = meta.story();

export const Open = meta.story({
  tags: ['!autodocs'],
  play: press('[data-slot="collapsible-trigger"]'),
});

export const Skipped = meta.story({
  tags: ['!autodocs'],
  ...closed({ resolution: { approve: false, args: {} } }),
});

export const NotNeeded = meta.story({
  tags: ['!autodocs'],
  ...closed({ status: 'cancelled', resolution: null }),
});
