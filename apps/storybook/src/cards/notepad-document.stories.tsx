import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { chatOf, toolCall, turnOf } from '../testing/turns';

const TITLE = 'Review of the payment incidents';
const TEXT = '## Causes\n\nThe gateway answered after the checkout timeout.';

const CALL = toolCall('c1', 'notepad_create', { title: TITLE, text: TEXT });

const SAVED = turnOf([[CALL, { text: `Document 7: ${TITLE}` }]]);

const documents = {
  id: 7,
  title: TITLE,
  description: 'Five incidents of the week and their causes',
  report: false,
  version: 1,
  writer: 'Chat',
  person: null,
  chars: 1840,
  writing: false,
  updatedAt: '2026-12-20T14:36:00.000Z',
  proposal: null,
};

const meta = preview.meta({
  title: 'Blocks/Side panel/Notepad document',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The document the chat agent created, on the place of its `notepad_create` call. The card itself and its rules are the artifact card. A document of a sub-agent comes in the subagent block instead.',
      },
    },
  },
  ...reads(
    conversationView({ entries: SAVED }),
    http.get('/api/threads/t1/documents', () =>
      HttpResponse.json({ documents: [documents] }),
    ),
  ),
});

export const Written = meta.story();

/** The first part is still arriving: there is no document to open yet. */
export const Writing = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: turnOf([[{ ...CALL, state: 'sending' }, null]], {
        answer: null,
      }),
    }),
  ),
});

export const Deleted = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({ entries: SAVED }),
    http.get('/api/threads/t1/documents', () =>
      HttpResponse.json({ documents: [] }),
    ),
  ),
});
