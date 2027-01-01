import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { threadSummary } from '@overture-os/contracts/testing';

import { ArchiveScreen } from '@ui/features/archive/archive-screen';
import { WebShell } from '../environments';
import { uses } from '../handlers';
import { hoursAgo } from '../testing/hours-ago';

import { list } from './data';

const ARCHIVED = [
  'Migration of the billing system',
  'Quarterly access review',
  'A very long name of an archived conversation about the terms of the contract with the supplier',
].map((title, index) =>
  threadSummary({
    id: `z${index + 1}`,
    title,
    archivedAt: hoursAgo(24 * (index + 1)),
  }),
);

const archive = (threads = ARCHIVED, nextCursor: string | null = null) =>
  uses(
    list(),
    http.get('/api/archive', async ({ request }) => {
      // The next page never comes, so no row is listed twice.
      if (new URL(request.url).searchParams.has('cursor')) {
        await delay('infinite');
      }

      return HttpResponse.json({ threads, nextCursor });
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Chat list/Archive screen',
  component: ArchiveScreen,
  render: () => <WebShell path="/chat/archive" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The archived conversations, last archived first, with their own search.

- Read by pages; loading shows rows in outline with a status.
- After the last row is restored or deleted, focus goes to the page's title.`,
      },
    },
  },
  ...archive(),
});

export const Filled = meta.story();

export const MorePages = meta.story({
  tags: ['!autodocs'],
  ...archive(ARCHIVED, 'next'),
});

export const Empty = meta.story({ tags: ['!autodocs'], ...archive([]) });

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(
    list(),
    http.get('/api/archive', () => delay('infinite')),
  ),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    list(),
    http.get('/api/archive', () => new HttpResponse(null, { status: 500 })),
  ),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
