import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { expect, waitFor } from 'storybook/test';

import { threadPath } from '@overture-os/contracts';
import { conversationView, fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { Conversation, WebShell } from '../environments';
import { conversationHandlers, reads, uses } from '../handlers';
import { find, press } from '../testing/play';
import { ask, say } from '../testing/turns';

import { loaded } from './view';

/** Selects the agent's answer, as a drag of the pointer does, until the panel stands over it. */
const select = async () => {
  const bold = await find('[data-message-id] strong');

  await waitFor(
    () => {
      const range = document.createRange();
      range.selectNodeContents(bold.parentElement!);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

      void expect(
        document.querySelector('[data-slot="selection-actions"]'),
      ).not.toBeNull();
    },
    { timeout: 5000, interval: 300 },
  );
};

const MAIN = conversationView({
  entries: [ask(), say(2, 'The gateway was slow last night.')],
});

/** The conversation that stands beside the main one, in the side panel. */
const BESIDE = conversationView({
  thread: { ...conversationView().thread, id: 't2', title: 'The limit' },
  entries: [ask(1, 'Which limit is it?'), say(2)],
});

const meta = preview.meta({
  title: 'Blocks/Chat messages/Selection actions',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The panel over selected text of one message, and the quote it puts over the field.

**When.** Text selected within one message. No panel across two messages or outside the feed; copying stays the browser’s own.

**Text.** A button says where the fragment goes, in two or three words. “Quote in message” is always there, “Ask aside” only on an answer of the agent without tool calls while the conversation can fork; beside the main conversation “To main chat” stands first. One quote per field, a new one replaces it; a quote alone is not sent. It goes as quoted lines, an empty line and the text, and is kept with the draft; it is the plain text the browser would copy, and does not follow later changes of the message. “To main chat” reads “Sent” for two seconds, a failure stands under the button.

**Keyboard.** The panel is outside the Tab order: it is the pointer’s path, and the keyboard’s is the same buttons in the row under the message. It takes no focus and goes on scroll or when the selection is gone. After an action the focus goes where it leads; “Remove quote” returns it to the field.

**Announcements.** The panel is the toolbar “Selection actions”, the quote the group “Quote”. The panel’s appearance is not announced.`,
      },
    },
  },
  ...reads(conversationView({ entries: [ask(), say(2)] })),
});

export const Panel = meta.story({ play: select });

export const Quoted = meta.story({
  tags: ['!autodocs'],
  play: async () => {
    await loaded();
    await press('button:has(.lucide-quote)')();
  },
});

/** Beside the main conversation; `status` is the answer to a message sent there. */
const beside = (status: 202 | 500) => ({
  tags: ['!autodocs'],
  ...uses(
    ...conversationHandlers(MAIN),
    ...conversationHandlers(BESIDE),
    http.post('/api/threads/t1/messages', () =>
      status === 500
        ? apiError(500, 'INTERNAL', 'Database is unavailable')
        : HttpResponse.json({ messageId: fixtureId(90) }, { status }),
    ),
  ),
  render: () => (
    <WebShell
      path={threadPath('t1')}
      tab={{ kind: 'beside', threadId: 't2' }}
    />
  ),
});

const sendToMain = async () => {
  await select();

  await press(
    '[data-slot="selection-actions"] button:has(.lucide-arrow-left)',
  )();
};

/** Beside the main conversation “To main chat” stands first. */
export const ToMainChat = meta.story({ ...beside(202), play: select });

export const SentToMainChat = meta.story({ ...beside(202), play: sendToMain });

export const ToMainChatFailed = meta.story({
  ...beside(500),
  play: sendToMain,
});
