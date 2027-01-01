import preview from '#.storybook/preview';

import type { ConversationTraining } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { toolCall, turnOf } from '../testing/turns';

import {
  checkSummary,
  conversationTraining,
  TRAINING,
  trainingHandler,
  trainingView,
} from './data';

const view = (training: Partial<NonNullable<ConversationTraining>> = {}) =>
  conversationView({
    thread: { ...conversationView().thread, id: TRAINING },
    training: conversationTraining(training),
    entries: turnOf([[toolCall('c1', 'check_versions', {}), {}]], {
      answer: 'I started the check.',
    }),
  });

const meta = preview.meta({
  title: 'Blocks/Training/Trainer footer',
  component: Conversation,
  args: { threadId: TRAINING },
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '440px' },
      description: {
        component: [
          'The bottom of a training’s own conversation, `TrainerFooter`: the ordinary message field, during a check too, or the line that the agent was deleted.',
          '',
          '- Focus that was in the field goes to the closing line, which is a status.',
          '- When the training stops running during the visit, “Training finished: {status}” is announced once.',
        ].join('\n'),
      },
    },
  },
  ...reads(view(), trainingHandler(trainingView())),
});

export const TakesMessages = meta.story();

export const DuringCheck = meta.story({
  tags: ['!autodocs'],
  ...reads(
    view({
      status: 'running',
      checks: [checkSummary('c1', { status: 'running' })],
    }),
  ),
});

export const AgentDeleted = meta.story({
  tags: ['!autodocs'],
  ...reads(view({ closedReason: 'agent_deleted' })),
});
