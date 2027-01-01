import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import type { ItemAudience } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import { ItemShareDialog } from '@ui/features/space/item-share-dialog';
import { InShell } from '../environments';
import { BORIS, noPeopleHandler } from '../testing/people';

import { DOCUMENT, FILE, IMAGE_ITEM } from './space';

const AUDIENCE: ItemAudience = {
  everyone: null,
  roles: [{ id: fixtureId(80), name: 'On-call engineers', level: 'comment' }],
  users: [{ ...BORIS, level: 'edit' }],
};

const meta = preview.meta({
  title: 'Blocks/Space/Item share dialog',
  component: ItemShareDialog,
  args: {
    item: {
      kind: 'document',
      id: String(DOCUMENT.id),
      title: DOCUMENT.title,
      noun: 'document',
    },
    open: true,
    onOpenChange: fn(),
  },
  decorators: [
    (Story) => (
      <InShell path="/space">
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          '“Who can see it” of a document, a file or a picture of “Space”, for its owner. Under the form it says what the recipients get and warns that what the item holds from company systems is seen by everyone it is open to. The form, its levels, keyboard and announcements are those of the audience dialog of an item.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/space/:kind/:id/audience', () =>
        HttpResponse.json(AUDIENCE),
      ),
      noPeopleHandler,
    );
  },
});

export const Document = meta.story();

export const File = meta.story({
  tags: ['!autodocs'],
  args: {
    item: { kind: 'file', id: FILE.id, title: FILE.title, noun: 'file' },
  },
});

export const Image = meta.story({
  tags: ['!autodocs'],
  args: {
    item: {
      kind: 'file',
      id: IMAGE_ITEM.id,
      title: IMAGE_ITEM.title,
      noun: 'image',
    },
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/space/:kind/:id/audience', async () => {
        await delay('infinite');
        return HttpResponse.json(AUDIENCE);
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
