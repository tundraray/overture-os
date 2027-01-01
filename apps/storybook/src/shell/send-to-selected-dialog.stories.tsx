import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn, screen, userEvent } from 'storybook/test';

import type { MessageRecipient } from '@overture-os/client';

import { apiError } from '@/test/api-error';
import { SendToSelectedDialog } from '@ui/features/shell/history/send-to-selected-dialog';
import { InShell } from '../environments';
import { uses } from '../handlers';
import { text } from '../testing/play';

const RECIPIENTS = [
  'Payment errors after the release',
  'Draft of the weekly report',
  'Refund of the double charge',
].map((title, index): MessageRecipient => ({
  id: `t${index + 1}`,
  remoteId: `t${index + 1}`,
  title,
  activityAt: 0,
  forkable: true,
  origin: null,
  executor: null,
  state: null,
  answered: true,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
}));

const send = async () => {
  await userEvent.type(
    await screen.findByRole('textbox'),
    'Summarize where you got to.',
  );

  await userEvent.click(
    screen.getByRole('button', { name: text('shell.thread.send.submit') }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Chat list/Send to selected dialog',
  component: SendToSelectedDialog,
  args: {
    selected: { recipients: RECIPIENTS, trainings: 0 },
    onSent: fn(),
    onClosed: fn(),
    finalFocus: () => null,
  },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `One text sent to every selected conversation as an ordinary message, each spending its own quota.

- Focus opens in the field with the caret at the end. Ctrl/⌘+Enter sends; the hint under the field says so.
- While it sends, the dialog does not close and the pressed button keeps focus. The sending and the number of recipients left are read out.
- The dialog closes by itself once every conversation has the message. Otherwise it keeps the text, shows the reason at each refused conversation and "Send again" goes only to those.`,
      },
    },
  },
});

export const Editing = meta.story();

export const Sending = meta.story({
  ...uses(
    http.post('/api/threads/:threadId/messages', () => delay('infinite')),
  ),
  play: send,
});

export const Refused = meta.story({
  ...uses(
    http.post('/api/threads/:threadId/messages', () =>
      apiError(404, 'THREAD_NOT_FOUND', 'Not found'),
    ),
  ),
  play: send,
});

export const WithTrainings = meta.story({
  args: { selected: { recipients: RECIPIENTS, trainings: 2 } },
});
