import preview from '#.storybook/preview';

import type { ProcedureCallView } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { toolCall, turnOf } from '../testing/turns';

const PROCEDURE: ProcedureCallView = {
  name: 'weekly_incident_summary',
  description: 'Collects the incidents of the week and writes a summary',
  status: 'stopped',
  reason: 'The user stopped the run',
  operations: [
    {
      id: '1',
      kind: 'script',
      title: 'Collect the incidents of the week',
      status: 'completed',
      callId: 'c2',
    },
    {
      id: '2',
      kind: 'task',
      title: 'Find the cause of each incident',
      status: 'completed',
      callId: 'c3',
      childTaskId: 'a2',
    },
    {
      id: '3',
      kind: 'task',
      title: 'Write the summary',
      status: 'running',
      callId: 'c4',
      childTaskId: 'a3',
    },
    {
      id: '4',
      kind: 'script',
      title: 'Check the links of the summary against the tracker',
      status: 'failed',
      callId: 'c5',
      reason: 'The tracker did not answer',
    },
    {
      id: '5',
      kind: 'task',
      title: 'Send it to the team',
      status: 'stopped',
      callId: 'c6',
      reason: 'The user stopped the run',
    },
    { id: '6', kind: 'script', title: 'Close the week', status: 'not_run' },
  ],
};

const meta = preview.meta({
  title: 'Blocks/Agent steps/Procedure progress',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The steps of a procedure inside its call: each with its state, and an arrow to the chat of the agent a step started. The arrow is a button named after the step.',
      },
    },
  },
  ...reads(
    conversationView({
      entries: turnOf([
        [
          toolCall(
            'c1',
            'weekly_incident_summary',
            {},
            { procedure: PROCEDURE },
          ),
          {},
        ],
      ]),
    }),
  ),
  play: press('[data-slot="tool-fallback-trigger"]'),
});

export const Steps = meta.story();
