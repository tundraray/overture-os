import preview from '#.storybook/preview';

import {
  confirmation,
  conversationView,
  fixtureId,
  fixtureTime,
  pendingMessage,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask, chatOf, say, toolCall } from '../testing/turns';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Feed tray',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The area above the message field: scheduled messages, agents, the queue and the waiting cards, in this order. It takes a part of the height and scrolls inside.',
      },
    },
  },
  ...reads(
    conversationView({
      chat: chatOf({ status: 'awaiting_confirmation' }),
      entries: [
        ask(),
        say(2, '', [
          toolCall(
            'c1',
            'create_ticket',
            { title: 'Checkout timeout' },
            { server: 'backoffice', state: 'awaiting_confirmation' },
          ),
        ]),
      ],
      decisions: [
        confirmation({ decisionId: 'd1', agentId: 'root', callId: 'c1' }),
      ],
      delayed: [
        {
          id: fixtureId(51),
          sendAt: fixtureTime(3600),
          refusal: null,
          text: 'Collect the weekly summary',
          files: [],
          tools: [],
          screen: null,
        },
      ],
      pending: [
        pendingMessage({
          messageId: fixtureId(61),
          text: 'Look at the retries as well',
        }),
      ],
    }),
  ),
});

export const Everything = meta.story();
