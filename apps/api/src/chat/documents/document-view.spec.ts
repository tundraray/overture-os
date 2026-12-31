import { describe, expect, it } from 'vitest';

import type { ItemAccessLevel } from '@overture-os/contracts';

import type { DocumentItem } from '../../space/item-access';

import { toDocument } from './document-view';

const AT = new Date('2026-01-01T10:00:00.000Z');

const item: DocumentItem = {
  id: 7,
  conversationId: 'conversation-agent',
  rootId: 'conversation-root',
  deletedAt: null,
  rootSeen: true,
  title: 'Plan',
  description: 'The plan',
  report: false,
  status: 'completed',
  version: 3,
  writer: 'Research agent',
  personName: null,
  personEmail: null,
  chars: 5,
  updatedAt: AT,
  text: 'Saved',
  proposalWriter: 'Research agent',
  proposalAt: AT,
  proposalBase: 3,
  proposalText: 'Proposed',
  ownerId: 'user-owner',
  ownerName: 'Anna',
  ownerEmail: 'anna@example.com',
};

// Which part of a document each access gets. Catches: the conversation shown to a holder, a proposal or a version shown
// to a reader, a link to a deleted conversation.
describe('toDocument', () => {
  const read = [
    'access',
    'chars',
    'description',
    'id',
    'owner',
    'report',
    'text',
    'title',
    'updatedAt',
    'writing',
  ];

  const edited = [
    ...read,
    'person',
    'proposal',
    'proposalText',
    'version',
    'writer',
  ];

  it.each<{ access: ItemAccessLevel; fields: string[] }>([
    { access: 'view', fields: read },
    { access: 'comment', fields: read },
    { access: 'edit', fields: edited },
    { access: 'owner', fields: [...edited, 'agentId', 'readOnly', 'threadId'] },
  ])('$access', ({ access, fields }) => {
    expect(Object.keys(toDocument({ access, item }, false)).sort()).toEqual(
      fields.toSorted(),
    );
  });

  // Catches: a reader told that the text grows while the run writes a proposal.
  it.each([
    { case: 'the run writes the document', change: {}, writing: true },
    {
      case: 'the run writes a proposal',
      change: {
        proposalWriter: 'Research agent',
        proposalAt: AT,
        proposalBase: 3,
      },
      writing: false,
    },
    {
      case: 'a person wrote the current version',
      change: { writer: null },
      writing: false,
    },
  ])('$case: writing for a reader is $writing', ({ change, writing }) => {
    const written = {
      ...item,
      status: 'running' as const,
      proposalWriter: null,
      proposalAt: null,
      proposalBase: null,
      ...change,
    };

    expect(toDocument({ access: 'view', item: written }, false).writing).toBe(
      writing,
    );
  });

  it('has no conversation to go to once it is deleted', () => {
    expect(
      toDocument({ access: 'owner', item: { ...item, deletedAt: AT } }, false),
    ).toMatchObject({ text: 'Saved', threadId: null });
  });
});
