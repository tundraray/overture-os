import { describe, expect, it } from 'vitest';

import type { Logger } from '@overture-os/common';
import type { ItemAccessLevel, ItemLevel } from '@overture-os/contracts';
import type {
  DocumentsRepository,
  FilesRepository,
  SharesRepository,
} from '@overture-os/db';

import { errorCodeOf } from '../common/api-error';
import type { IdentityDirectory } from '../identity/identity-directory';

import { ItemAccess } from './item-access';

const OWNER = 'user-owner';
const HOLDER = 'user-holder';

/** The access service over one document of `OWNER`, number 7, and what its holder rows give `HOLDER` now. */
function openedWith(levels: { now: ItemLevel[] }) {
  const logger = { info: () => {}, child: () => logger } as unknown as Logger;

  const access = new ItemAccess(
    {
      find: (id: number) =>
        Promise.resolve(id === 7 ? { id, ownerId: OWNER } : undefined),
    } as unknown as DocumentsRepository,
    {} as FilesRepository,
    {
      levelsOf: () => Promise.resolve(levels.now),
    } as unknown as SharesRepository,
    {
      viewerOf: (id: string) =>
        Promise.resolve({ id, active: true, roleIds: [] }),
    } as unknown as IdentityDirectory,
    logger,
  );

  return (viewerId: string, id: string, needed: ItemAccessLevel) =>
    access.document(viewerId, id, needed).then(
      (opened) => opened.access,
      (error: unknown) => errorCodeOf(error),
    );
}

// Catches: an answer that tells a stranger the document exists, an action above the level, a level kept after its
// owner lowered or took it.
describe('ItemAccess', () => {
  it('answers a stranger as if there were no document', async () => {
    const open = openedWith({ now: [] });

    expect(await open(HOLDER, '7', 'view')).toBe('DOCUMENT_NOT_FOUND');
    expect(await open(HOLDER, '8', 'view')).toBe('DOCUMENT_NOT_FOUND');
    expect(await open(OWNER, ' 7', 'view')).toBe('DOCUMENT_NOT_FOUND');
    expect(await open(OWNER, '7', 'owner')).toBe('owner');
  });

  it('follows a level its owner lowers and then takes away', async () => {
    const levels: { now: ItemLevel[] } = { now: ['edit'] };
    const open = openedWith(levels);

    expect(await open(HOLDER, '7', 'edit')).toBe('edit');
    expect(await open(HOLDER, '7', 'owner')).toBe('ITEM_FORBIDDEN');
    levels.now = ['view'];
    expect(await open(HOLDER, '7', 'edit')).toBe('ITEM_FORBIDDEN');
    expect(await open(HOLDER, '7', 'view')).toBe('view');
    levels.now = [];
    expect(await open(HOLDER, '7', 'view')).toBe('DOCUMENT_NOT_FOUND');
  });
});
