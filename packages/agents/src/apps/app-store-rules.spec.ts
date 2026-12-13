import {
  StoreCreateArgsSchema,
  StoreListArgsSchema,
  StoreUpdateArgsSchema,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { storeListQuery } from './app-store-rules';

// A collection is read filtered by equality of fields and ordered by one field; without an order, by
// creation. The server sets id, createdAt and updatedAt, so data naming them is refused.
// Catches: a lost filter or order, a client overriding a server field.

describe('the read of a collection', () => {
  it.each<[string, Record<string, unknown>, unknown]>([
    [
      'filters by several fields',
      { collection: 'reviews', where: { service: 'billing', done: false } },
      {
        where: [
          ['service', 'billing'],
          ['done', false],
        ],
        orderBy: 'createdAt',
        order: 'asc',
      },
    ],
    [
      'orders by a field ascending',
      { collection: 'reviews', orderBy: 'priority', order: 'asc' },
      { where: [], orderBy: 'priority', order: 'asc' },
    ],
    [
      'orders by a field descending',
      { collection: 'reviews', orderBy: 'updatedAt', order: 'desc' },
      { where: [], orderBy: 'updatedAt', order: 'desc' },
    ],
    [
      'orders by creation without orderBy',
      { collection: 'reviews' },
      { where: [], orderBy: 'createdAt', order: 'asc' },
    ],
  ])('%s', (_, args, expected) => {
    expect(storeListQuery(StoreListArgsSchema.parse(args))).toEqual(expected);
  });
});

describe('the data of a record', () => {
  it.each<[string, boolean]>([
    ['id', false],
    ['createdAt', false],
    ['updatedAt', false],
    ['service', true],
  ])('with the field %s is accepted: %s', (field, accepted) => {
    const data = { [field]: 'x' };

    expect([
      StoreCreateArgsSchema.safeParse({ collection: 'reviews', data }).success,
      StoreUpdateArgsSchema.safeParse({ collection: 'reviews', id: 'r', data })
        .success,
    ]).toEqual([accepted, accepted]);
  });
});
