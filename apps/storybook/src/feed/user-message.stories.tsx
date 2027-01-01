import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import type { Mention } from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { IMAGE, imageContent, REPORT, say } from '../testing/turns';

const sent = (
  content: Parameters<typeof historyEntry<'task'>>[0]['content'],
  extra: Partial<ReturnType<typeof conversationView>> = {},
) =>
  conversationView({
    entries: [historyEntry({ kind: 'task', seq: 1, content }), say(2)],
    ...extra,
  });

const mention = (title: string, id: string): Mention => ({
  kind: 'conversation',
  id,
  title,
  text: 'The gateway was slow.',
  fileId: null,
});

const PLAIN = sent({ text: 'Why did the checkout time out last night?' });

const meta = preview.meta({
  title: 'Blocks/Chat messages/User message',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A message of the user: a bubble on the right, with what went with it over the bubble. Under it stand “Edit” (while the conversation can be forked), “Copy”, “Quote”, “Link to message”, the star and “Branch from here”; the row is hidden while the agent works. The star changes its icon at once and turns back with a notice when saving fails.',
      },
    },
  },
  ...reads(PLAIN),
});

export const Plain = meta.story();

export const Long = meta.story({
  tags: ['!autodocs'],
  ...reads(
    sent({
      text: 'Collect every incident of the last week for the payment and gateway services.\n\nFor each one give the cause, the time it started, how long it lasted and who was on duty. Put the ones that hit customers first, and say which of them have no follow-up task yet. Thisisaverylongidentifierwithoutasinglespacethathastowrapinsidethebubbleanyway.',
    }),
  ),
});

export const WithFiles = meta.story({
  tags: ['!autodocs'],
  ...reads(
    sent({ text: 'What does this show?', files: [IMAGE, REPORT] }),
    imageContent,
  ),
});

export const FilesOnly = meta.story({
  tags: ['!autodocs'],
  ...reads(sent({ text: '', files: [REPORT] })),
});

/** Pills of what the message mentions; one of them is no longer open to the user. */
export const WithMentions = meta.story({
  tags: ['!autodocs'],
  ...reads(
    sent(
      {
        text: 'Compare the two outages',
        mentions: [
          mention('Payment outage, 1 December', fixtureId(21)),
          mention('Gateway restart', fixtureId(22)),
        ],
      },
      {
        unavailableMentions: [{ kind: 'conversation', id: fixtureId(22) }],
      },
    ),
  ),
});

export const WithRecord = meta.story({
  tags: ['!autodocs'],
  ...reads(
    sent({
      text: 'Look through the errors of the night',
      tools: [{ kind: 'agent', id: fixtureId(31), name: 'Log review' }],
    }),
  ),
});

export const WithAction = meta.story({
  tags: ['!autodocs'],
  ...reads(
    sent({
      text: 'An agent that sorts the tickets of the night',
      tools: [{ kind: 'trainer' }],
    }),
  ),
});

export const Starred = meta.story({
  tags: ['!autodocs'],
  ...reads(sent({ text: 'Collect the weekly summary' }, { starredSeqs: [1] })),
});

export const StarRefused = meta.story({
  tags: ['!autodocs'],
  ...reads(
    PLAIN,
    http.put(
      '/api/threads/t1/messages/1/star',
      () => new HttpResponse(null, { status: 500 }),
    ),
    http.post(
      '/api/threads/t1/messages/1/star',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
  play: press('button[aria-pressed="false"]'),
});

/** “Edit”: the field takes the bubble's place; Enter sends, Shift+Enter breaks the line, Esc cancels. */
export const Editing = meta.story({
  tags: ['!autodocs'],
  play: press('button:has(.lucide-pencil)'),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...reads(
    sent({ text: 'What does this show?', files: [IMAGE, REPORT] }),
    imageContent,
  ),
});
