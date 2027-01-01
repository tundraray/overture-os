import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import {
  conversationMatch,
  searchResponse,
} from '@overture-os/contracts/testing';

import { ConversationSearch } from '@ui/features/search/conversation-search';
import { ThreadHistoryList } from '@ui/features/shell/history/thread-history-list';
import { uses } from '../handlers';

import { list } from './data';
import { SidebarColumn } from './frame';

const MATCHES = [
  conversationMatch({
    threadId: 't1',
    title: 'Payment errors after the release',
  }),
  conversationMatch({
    threadId: 't2',
    title: 'Check of the gateway',
    place: 'tool_result',
    tool: 'search_logs',
    callId: 'c1',
  }),
];

const type = async () => {
  await userEvent.type(await screen.findByRole('searchbox'), 'payment');
};

const answers = (matches = MATCHES, cursor: string | null = null) =>
  uses(
    list(),
    http.get('/api/search', () =>
      HttpResponse.json(searchResponse(matches, cursor)),
    ),
  );

const meta = preview.meta({
  title: 'Blocks/Chat list/Conversation search',
  component: ConversationSearch,
  args: { children: <ThreadHistoryList /> },
  decorators: [
    (Story) => (
      <SidebarColumn>
        <Story />
      </SidebarColumn>
    ),
  ],
  play: type,
  parameters: {
    docs: {
      description: {
        component: `The search field above the history. While it holds a searchable text, the matches take the list's place; the list keeps its pages and scroll.

- The search starts at two characters, after a pause in typing; earlier matches stay until new ones come.
- Esc clears a field with text and does not close the drawer. "✕" clears it and returns focus to the field. ↓ goes to the first match.
- A polite status reads "searching", "found" or "nothing found"; a failed search is an \`alert\` with "Retry".`,
      },
    },
  },
  ...answers(),
});

export const Found = meta.story();

export const MorePages = meta.story({
  tags: ['!autodocs'],
  ...answers(MATCHES, 'next'),
});

export const Searching = meta.story({
  tags: ['!autodocs'],
  ...uses(
    list(),
    http.get('/api/search', () => delay('infinite')),
  ),
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  ...answers([]),
});

export const SearchFailed = meta.story({
  tags: ['!autodocs'],
  ...uses(
    list(),
    http.get('/api/search', () => new HttpResponse(null, { status: 500 })),
  ),
});
