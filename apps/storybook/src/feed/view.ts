import { http, HttpResponse } from 'msw';
import type { SetupWorker } from 'msw/browser';
import { userEvent } from 'storybook/test';

import type { ConversationView, FileSummary } from '@overture-os/contracts';
import {
  conversationView,
  currentUser,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

import { conversationHandlers, usesAfter } from '../handlers';
import { find } from '../testing/play';
import { turnOf } from '../testing/turns';

/** A conversation of one answered question. */
export const VIEW = conversationView({ entries: turnOf([]) });

/** The library of the user: an agent and a skill offered in the chat. */
export const library = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({ id: fixtureId(31), offerInChat: true }),
    recordSummary({
      id: fixtureId(32),
      kind: 'skill',
      name: 'Weekly incident summary',
      description: 'Collects the incidents of the week',
    }),
  ]),
);

export const FIELD = 'textarea[name="message"]';

/** A `play` that types into the message field. */
export const typeInField = (text: string) => async () => {
  await userEvent.type(await find(FIELD), text);
};

/** What the field of a conversation, or of a new chat, held when the user left it. */
export type Field = {
  text?: string;
  quote?: { text: string; messageId: string };
  chips?: unknown[];
  pills?: unknown[];
  files?: FileSummary[];
};

export const keepField = (
  { text = '', quote, chips = [], pills = [], files = [] }: Field,
  target = 't1',
) => {
  localStorage.setItem(
    `aos_composer:${currentUser().id}:${target}`,
    JSON.stringify({ text, quote: quote ?? null, chips, pills, files }),
  );
};

/** A story whose field opens with `field` over the conversation `view`. */
export const fieldReads = (
  view: ConversationView,
  field: Field,
  ...handlers: Parameters<SetupWorker['use']>
) =>
  usesAfter(
    () => keepField(field, view.thread.id),
    ...conversationHandlers(view),
    ...handlers,
  );

/** The first message of the feed, once the conversation is read. */
export const loaded = () => find('[data-slot="aui_user-message-root"]');

/** Drags `files` over the element at `selector`, and drops them there when `drop` is set. */
export const drag = async (
  selector: string,
  files: File[],
  { drop = false } = {},
) => {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);

  // The column takes files once the conversation is read.
  await loaded();

  // A native event: the testing library's own one carries an empty `DataTransfer`.
  const dispatch = async (type: string, target: string) => {
    const event = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      dataTransfer,
    });

    (await find(target)).dispatchEvent(event);
  };

  await dispatch('dragenter', selector);
  if (drop) await dispatch('drop', '[aria-hidden="true"].absolute.z-30');
};
