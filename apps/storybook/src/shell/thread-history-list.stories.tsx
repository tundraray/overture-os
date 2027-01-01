import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { ThreadHistoryList } from '@ui/features/shell/history/thread-history-list';
import { uses } from '../handlers';

import { list, placedList, ROWS } from './data';
import { SidebarColumn } from './frame';

const meta = preview.meta({
  title: 'Blocks/Chat list/Thread history list',
  component: ThreadHistoryList,
  decorators: [
    (Story) => (
      <SidebarColumn>
        <Story />
      </SidebarColumn>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The list of conversations in the sidebar: pinned ones, the user's sections and the date groups. It is read by pages and read again when a conversation changes.

- ↑ and ↓ move between the rows' links across the groups, Home and End go to the first and the last one. "⋯" is the next Tab stop after its link.
- "Show more" loads the next page; the button also loads it as it nears the visible edge. A page loaded from the keyboard moves focus to its first conversation, a failed one to "Retry".
- After a row is archived or deleted, focus goes to a neighbouring row. After "Restore" it goes to the returned row.
- Loading has a \`status\` with its text; a failed load is an \`alert\` with "Retry", after which focus follows to the result.`,
      },
    },
  },
  ...uses(list()),
});

export const Filled = meta.story();

export const PinnedAndSections = meta.story({
  tags: ['!autodocs'],
  ...uses(placedList()),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/threads', () => delay('infinite'))),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(list([])),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/threads', () => new HttpResponse(null, { status: 500 })),
  ),
});

/** More pages remain: "Show more" stands under the last group. */
export const MorePages = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/threads', async ({ request }) => {
      const url = new URL(request.url);
      // The next page never comes, so the button's loading rows stay.
      if (url.searchParams.has('cursor')) await delay('infinite');

      return HttpResponse.json({
        threads: ROWS.slice(0, 4),
        pinned: [],
        sections: [],
        nextCursor: 'next',
        counts: null,
        assistant: null,
      });
    }),
  ),
});
