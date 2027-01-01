import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { MentionOptionsResponse } from '@overture-os/contracts';
import {
  conversationView,
  FIXTURE_TIME,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { say } from '../testing/turns';

import { fieldReads, library, loaded, typeInField, VIEW } from './view';

const OPTIONS: MentionOptionsResponse = {
  conversations: [
    {
      id: fixtureId(21),
      title: 'Payment outage, 1 December',
      updatedAt: FIXTURE_TIME,
    },
    { id: fixtureId(22), title: null, updatedAt: FIXTURE_TIME },
  ],
  documents: [
    {
      id: '3',
      threadId: fixtureId(21),
      title:
        'Report on the payment outage with the timeline and the list of follow-up tasks',
      threadTitle: 'Payment outage, 1 December',
    },
  ],
  tasks: [
    {
      id: fixtureId(23),
      title: 'Raise the checkout timeout',
      state: 'in_progress',
    },
  ],
};

const mentions = http.get('/api/mentions', () => HttpResponse.json(OPTIONS));

const typed = (text: string) => async () => {
  await loaded();
  await typeInField(text)();
};

const meta = preview.meta({
  title: 'Blocks/Chat composer/Mention',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The list of \`@\` and \`/\` in the field, and the pill of what was mentioned.

**When.** A mention adds the text of a conversation, a document or a task to the message. Agents and skills are chips of library records, not mentions. \`@\` at the start or after a space lists agents, conversations, documents and tasks; \`/\` as the first character lists commands and skills.

**Text.** Names are not translated or quoted; a long one is cut and full in a tooltip; a conversation without a title reads “New conversation”. A sent mention is a link; one no longer open to the reader is plain text outside the Tab order and says so.

**Keyboard.** The focus stays in the field. ↓ and ↑ go round all groups, the first row is active after every change, hover activates a row. Enter, Tab or a click chooses (Shift+Tab does not); Esc, a space without a choice or deleting the sign closes. “×” of a pill is in the Tab order, and the focus returns to the field after it; Backspace in an empty field removes the last pill, then the open material, then the chip of an agent.

**Announcements.** The field is a combobox (\`aria-expanded\`) over a listbox with groups named by their captions, the active row by \`aria-activedescendant\`. “Searching…”, nothing found and a failed search are statuses. A row is named “{name}, {kind}” with the description as its note; a pill in the field is the group “Mention: {kind} “{name}””, its button “Remove mention “{name}””. A kind differs by icon and word, an unavailable mention by a dashed border and a word.`,
      },
    },
  },
  ...reads(VIEW, library, mentions),
});

export const Mentions = meta.story({ play: typed('@') });

export const Commands = meta.story({
  tags: ['!autodocs'],
  play: typed('/'),
});

export const Searching = meta.story({
  tags: ['!autodocs'],
  ...reads(
    VIEW,
    http.get('/api/mentions', () => delay('infinite')),
  ),
  play: typed('@pay'),
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  ...reads(VIEW),
  play: typed('@zzz'),
});

/** The search answers 500 on purpose. */
export const Failed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    VIEW,
    http.get('/api/mentions', () => new HttpResponse(null, { status: 500 })),
  ),
  play: typed('@pay'),
});

export const Pills = meta.story({
  tags: ['!autodocs'],
  ...fieldReads(VIEW, {
    text: 'Compare the two',
    pills: [
      {
        ref: { kind: 'conversation', id: fixtureId(21) },
        title: 'Payment outage, 1 December',
      },
      {
        ref: { kind: 'document', id: '3', threadId: fixtureId(21) },
        title:
          'Report on the payment outage with the timeline and the list of follow-up tasks',
      },
      {
        ref: { kind: 'task', id: fixtureId(23) },
        title: 'Raise the checkout timeout',
      },
    ],
  }),
});

export const Sent = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: {
            text: 'Compare the two outages',
            mentions: [
              {
                kind: 'conversation',
                id: fixtureId(21),
                title: 'Payment outage, 1 December',
                text: 'The gateway was slow.',
                fileId: null,
              },
              {
                kind: 'task',
                id: fixtureId(23),
                title: 'Raise the checkout timeout',
                text: 'Open',
                fileId: null,
              },
            ],
          },
        }),
        say(2),
      ],
      unavailableMentions: [{ kind: 'task', id: fixtureId(23) }],
    }),
  ),
});
