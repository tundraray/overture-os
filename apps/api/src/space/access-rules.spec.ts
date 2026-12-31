import { describe, expect, it } from 'vitest';

import type { ItemAccessLevel, ItemLevel } from '@overture-os/contracts';

import { allows, decideAccess } from './access-rules';

// Who may do what with a shared item. Catches: a stranger let in, a lower level winning over a higher one, an action
// open to a level below its own.
describe('access to an item', () => {
  it.each<{
    who: string;
    isOwner: boolean;
    levels: ItemLevel[];
    access: ItemAccessLevel | null;
    may: ItemAccessLevel[];
  }>([
    {
      who: 'a stranger',
      isOwner: false,
      levels: [],
      access: null,
      may: [],
    },
    {
      who: 'a holder who views',
      isOwner: false,
      levels: ['view'],
      access: 'view',
      may: ['view'],
    },
    {
      who: 'a holder who comments',
      isOwner: false,
      levels: ['comment'],
      access: 'comment',
      may: ['view', 'comment'],
    },
    {
      who: 'a viewer by name whose role edits',
      isOwner: false,
      levels: ['edit', 'view'],
      access: 'edit',
      may: ['view', 'comment', 'edit'],
    },
    {
      who: 'the owner',
      isOwner: true,
      levels: [],
      access: 'owner',
      may: ['view', 'comment', 'edit', 'owner'],
    },
  ])('$who', ({ isOwner, levels, access, may }) => {
    const decided = decideAccess({ isOwner, levels });

    expect(decided).toBe(access);
    const needed: ItemAccessLevel[] = ['view', 'comment', 'edit', 'owner'];

    expect(
      needed.filter((level) => decided !== null && allows(decided, level)),
    ).toEqual(may);
  });
});
