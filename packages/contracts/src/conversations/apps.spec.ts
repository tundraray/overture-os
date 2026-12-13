import { describe, expect, it } from 'vitest';

import { StoreDeleteArgsSchema } from './apps';

// A collection or record id of `.` or `..` would point an app's call at another route.
describe('app store names in a route', () => {
  it.each<{ collection: string; id: string; valid: boolean }>([
    { collection: 'tasks', id: 'r1', valid: true },
    { collection: '..', id: 'r1', valid: false },
    { collection: '.', id: 'r1', valid: false },
    { collection: '', id: 'r1', valid: false },
    { collection: 'tasks', id: '..', valid: false },
    { collection: 'tasks', id: '.', valid: false },
    { collection: 'tasks', id: '', valid: false },
  ])(
    'collection "$collection", id "$id": $valid',
    ({ collection, id, valid }) => {
      expect(StoreDeleteArgsSchema.safeParse({ collection, id }).success).toBe(
        valid,
      );
    },
  );
});
