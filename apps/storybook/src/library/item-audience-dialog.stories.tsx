import preview from '#.storybook/preview';
import { delay } from 'msw';

import type { ItemAudience } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import {
  ItemAudienceDialog,
  type AudienceItem,
} from '@ui/features/library/item-audience-dialog';
import { BORIS, noPeopleHandler } from '../testing/people';

import { libraryHandler, LibraryParts } from './data';

const AUDIENCE: ItemAudience = {
  everyone: 'view',
  roles: [{ id: fixtureId(80), name: 'On-call engineers', level: 'comment' }],
  users: [{ ...BORIS, level: 'edit' }],
};

const item = (
  kind: AudienceItem['kind'],
  read: AudienceItem['read'],
): AudienceItem => ({
  kind,
  id: fixtureId(90),
  title: 'Weekly incident report',
  read,
  save: () => Promise.resolve(AUDIENCE),
});

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Item audience dialog',
  component: ItemAudienceDialog,
  args: {
    item: item('document', () => Promise.resolve(AUDIENCE)),
    note: 'Colleagues read the document and the files it shows.',
    open: true,
    onOpenChange: () => undefined,
  },
  decorators: [
    (Story) => (
      <LibraryParts>
        <div className="min-h-128">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          '"Who can see it" of a document, a file or a project of "Space". Only a document’s holders have an access level; the form, its keyboard and its announcements are those of a record’s share dialog.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(noPeopleHandler, libraryHandler());
  },
});

export const Document = meta.story();

export const File = meta.story({
  tags: ['!autodocs'],
  args: { item: item('file', () => Promise.resolve(AUDIENCE)) },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  args: {
    item: item('document', async () => {
      await delay('infinite');
      return AUDIENCE;
    }),
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  args: {
    item: item('document', () =>
      Promise.reject(new Error('The server is unavailable')),
    ),
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
