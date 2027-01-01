import preview from '#.storybook/preview';
import { http } from 'msw';

import type { ConversationTraining } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { Conversation } from '../environments';
import { reads } from '../handlers';
import { pressButton, text } from '../testing/play';
import { chatOf, toolCall, turnOf } from '../testing/turns';

import { AGENT, TRAINING, trainingHandler, trainingView } from './data';

const view = (
  closedReason: NonNullable<ConversationTraining>['closedReason'],
) =>
  conversationView({
    thread: { ...conversationView().thread, id: TRAINING },
    chat: chatOf({ status: closedReason === 'working' ? 'working' : 'idle' }),
    training: {
      agentId: AGENT,
      trainingId: TRAINING,
      isRoot: true,
      testRun: false,
      run: null,
      closedReason,
      agentName: 'Log review',
      round: 1,
    },
    entries: turnOf([[toolCall('c1', 'search', {}), {}]], {
      answer: closedReason === 'working' ? null : 'The round is over.',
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
          'The bottom of a training’s own conversation, `TrainerFooter`: the message field while the trainer takes messages; “The trainer is working” with the model and “Stop”; the line that the agent was deleted.',
          '',
          '- Tab goes from the model to “Stop”.',
          '- Focus that was in the field or on “Stop” follows the footer: the field to “Stop”, “Stop” back to the field, either to the closing line.',
          '- A failed stop writes an alert under the line.',
          '- The line of a deleted agent is a status. When the training stops running during the visit, “Training finished: {status}” is announced once.',
        ].join('\n'),
      },
    },
  },
  ...reads(view(null), trainingHandler(trainingView())),
});

export const TakesMessages = meta.story();

export const Working = meta.story({
  tags: ['!autodocs'],
  ...reads(
    view('working'),
    trainingHandler(trainingView({ status: 'running', roundEnd: null })),
  ),
});

export const StopFailed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    view('working'),
    trainingHandler(trainingView({ status: 'running', roundEnd: null })),
    http.post('/api/agents/:agentId/stop', () =>
      apiError(500, 'INTERNAL', 'Internal error'),
    ),
  ),
  play: pressButton(() => text('chat.training.stop')),
});

export const AgentDeleted = meta.story({
  tags: ['!autodocs'],
  ...reads(view('agent_deleted'), trainingHandler(trainingView())),
});
