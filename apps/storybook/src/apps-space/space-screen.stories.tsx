import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { spacePath } from '@overture-os/client';

import { apiError } from '@/test/api-error';
import { SpaceScreen } from '@ui/features/space/space-screen';
import { WebShell } from '../environments';

import { appSummary } from './data';
import { imageContent, spaceHandler } from './space';

const meta = preview.meta({
  title: 'Blocks/Space/Space screen',
  component: SpaceScreen,
  render: () => <WebShell path={spacePath()} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          '“Space”: everything the agents made for the viewer and what colleagues opened to them, as cards in two groups, “Mine” and “Shared with me”, last changed first. A filter keeps documents, files and images, or apps. “Ask in chat” puts a template into a new chat; below 768 px the header keeps only its icon.',
          'Each group reads and fails on its own and shows the next portion by a press; after it, focus moves to the first new card. After a delete the card leaves at once and focus moves to the next one, or to the group’s heading. The counts of the groups are announced; a failed group is an `alert` with “Try again”.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      spaceHandler(),
      imageContent,
      http.get('/api/library', () => HttpResponse.json([appSummary()])),
    );
  },
});

export const Filled = meta.story();

export const MoreToShow = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(spaceHandler({ more: true, shared: [] }));
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(spaceHandler({ mine: [], shared: [] }));
  },
});

export const NothingUnderFilter = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={spacePath('apps')} />,
  beforeEach: ({ msw }) => {
    msw.use(spaceHandler({ mine: [], shared: [] }));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/space', async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/space', () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
