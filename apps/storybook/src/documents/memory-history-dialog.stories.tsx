import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { memoryApi } from '@overture-os/client';
import type { MemoryHistoryView } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { MemoryHistoryDialog } from '@ui/shared/memory-history-dialog';

import { pressIn } from './harness';
import { MEMORY_HISTORY, memoryHistoryHandler } from './memory';

/** «Restore this version» of the newest version that has it. */
const restore = () => pressIn(document, '[role="dialog"] li button');

const revertAnswers = (answer: () => Response | Promise<Response>) =>
  http.post('/api/memory/:memoryId/revert', answer);

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Memory history dialog',
  component: MemoryHistoryDialog,
  args: {
    memoryId: '66666666-6666-4666-8666-666666666666',
    open: true,
    onOpenChange: () => undefined,
    onReverted: () => undefined,
    finalFocus: () => null,
    history: memoryApi.memoryHistory,
    revert: memoryApi.revertMemory,
    author: 'you',
  },
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'The history of one memory record, with a restore on every version with text but the current one. The dialog takes focus on its title and gives it back to the row’s “⋯” button. After a restore or a conflict focus goes to the top version and the outcome is announced. A conflict restores nothing: the history is read again and the person decides anew. A failed restore is told under its version.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(memoryHistoryHandler);
  },
});

export const MyMemory = meta.story();

export const AgentMemory = meta.story({
  tags: ['!autodocs'],
  args: { author: 'name' },
});

export const DeletedByTheAgent = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/memory/:memoryId/history', () =>
        HttpResponse.json({
          ...MEMORY_HISTORY,
          versions: [
            {
              version: 4,
              kind: 'deleted',
              text: null,
              changedAt: '2026-11-21T08:00:00.000Z',
              changedBy: null,
            },
            ...MEMORY_HISTORY.versions,
          ],
        } satisfies MemoryHistoryView),
      ),
    );
  },
});

export const Restoring = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      revertAnswers(async () => {
        await delay('infinite');
        return HttpResponse.json(MEMORY_HISTORY);
      }),
    );
  },
  play: restore,
});

export const RestoreFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(revertAnswers(() => new HttpResponse(null, { status: 500 })));
  },
  play: restore,
});

export const Conflict = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      revertAnswers(() =>
        apiError(409, 'RECORD_VERSION_CONFLICT', 'The record changed'),
      ),
    );
  },
  play: restore,
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/memory/:memoryId/history', async () => {
        await delay('infinite');
        return HttpResponse.json(MEMORY_HISTORY);
      }),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        '/api/memory/:memoryId/history',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
});
