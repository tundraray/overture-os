import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { expect, waitFor } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { myModels, reads } from '../handlers';
import { find } from '../testing/play';
import { ask, chatOf, REPORT, say } from '../testing/turns';

import { FIELD, fieldReads, loaded, VIEW } from './view';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Composer',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The message field of a conversation. Enter sends, Shift+Enter breaks the line, ↑ in an empty field takes the last own message. What is typed, quoted, chosen and attached is kept with the field until it is sent.',
      },
    },
  },
  ...reads(VIEW),
});

export const Empty = meta.story();

export const NewChat = meta.story({
  args: { threadId: undefined },
  tags: ['!autodocs'],
});

export const WithText = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, {
    text: 'Raise the limit of the checkout to 45 seconds.\nRetry once, not three times.\nAnd tell the on-call engineer what has changed and why.',
  }),
});

export const WithFiles = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, {
    text: 'What happened to these orders?',
    files: [REPORT],
  }),
});

/** While the agent works “Interrupt” stands next to “Send”, and a new message waits for delivery. */
export const AgentWorks = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      entries: [ask()],
    }),
  ),
});

/** The send answers 500 on purpose: the reason stands under the field, and the text stays. */
export const SendFailed = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(
    VIEW,
    { text: 'Raise the limit' },
    http.post(
      '/api/threads/t1/messages',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
  play: async (context) => {
    await loaded();
    const field = await find(FIELD);
    await waitFor(() => expect(field).toHaveValue('Raise the limit'));
    await context.userEvent.type(field, '{Enter}');
    await find('[role="alert"]');
  },
});

export const QuotaLow = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({ entries: [ask(), say(2)] }),
    myModels({ spentUsd: 19, quotaUsd: 20, remainingUsd: 1 }),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...fieldReads(VIEW, {
    text: 'What happened to these orders?',
    files: [REPORT],
  }),
});
