import type { StoryContext } from '@storybook/nextjs-vite';
import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn, screen, within } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { OwnerHeaderActions } from '@ui/features/space/item-header';
import { InShell } from '../environments';
import { text } from '../testing/play';

import { DOCUMENT } from './space';

const meta = preview.meta({
  title: 'Blocks/Space/Item actions',
  component: OwnerHeaderActions,
  args: {
    item: {
      kind: 'document',
      id: String(DOCUMENT.id),
      title: DOCUMENT.title,
      noun: 'document',
    },
    threadId: fixtureId(90),
    onDownload: fn(),
    onDeleted: fn(),
  },
  render: (args) => (
    <InShell path="/space">
      <div className="flex gap-2">
        <OwnerHeaderActions {...args} />
      </div>
    </InShell>
  ),
  parameters: {
    docs: {
      story: { inline: false, height: '320px' },
      description: {
        component:
          'What only the owner does to a document, a file or a picture, from its card and its page: share and delete. “Delete” asks first and says what disappears and for whom; a failure stays in the question, a success is a toast with the name.',
      },
    },
  },
});

async function askToDelete({ canvas, userEvent }: StoryContext): Promise<void> {
  await userEvent.click(
    await canvas.findByRole('button', {
      name: text('library.row.actions', { name: DOCUMENT.title }),
    }),
  );

  await userEvent.click(
    await screen.findByRole('menuitem', { name: text('space.menu.delete') }),
  );
}

async function confirmDelete(context: StoryContext): Promise<void> {
  await askToDelete(context);
  const question = await screen.findByRole('alertdialog');

  await context.userEvent.click(
    within(question).getByRole('button', {
      name: text('space.delete.confirm'),
    }),
  );
}

export const DeleteQuestion = meta.story({ play: askToDelete });

export const DeleteFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.delete('/api/space/document/:id', () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
  play: confirmDelete,
});

export const Deleted = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.delete(
        '/api/space/document/:id',
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
  },
  play: confirmDelete,
});
