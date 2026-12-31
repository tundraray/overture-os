import { describe, expect, it } from 'vitest';

import type { DocumentCommentRow } from '@overture-os/db';

import { toDocumentComments } from './comment-view';

const ANNA = 'user-anna';
const BORIS = 'user-boris';
const AT = new Date('2026-01-01T10:00:00.000Z');

const comment: DocumentCommentRow = {
  id: 'comment',
  documentId: 7,
  parentId: null,
  authorId: BORIS,
  authorName: 'Boris',
  authorEmail: 'boris@example.com',
  text: null,
  quote: 'the phrase',
  before: '',
  after: ' ends',
  position: 0,
  createdAt: AT,
  resolvedAt: null,
  handedAt: AT,
};

const reply: DocumentCommentRow = {
  ...comment,
  id: 'reply',
  parentId: 'comment',
  authorId: ANNA,
  authorName: '',
  authorEmail: 'anna@example.com',
  text: 'Agreed',
  quote: null,
  before: null,
  after: null,
  position: null,
  handedAt: null,
};

// What a comment shows to whom. Catches: a holder who learns the document's version or that the comment went to the
// agent, the author of a deleted comment shown, a holder allowed to delete another's reply.
describe('toDocumentComments', () => {
  const shown = {
    id: 'comment',
    author: null,
    text: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    quote: 'the phrase',
    before: '',
    after: ' ends',
    position: 0,
    resolvedAt: null,
    canDelete: false,
  };

  const shownReply = {
    id: 'reply',
    author: { id: ANNA, name: 'anna@example.com' },
    text: 'Agreed',
    createdAt: '2026-01-01T10:00:00.000Z',
  };

  it.each([
    {
      who: 'a holder',
      viewer: { id: BORIS, isDocumentOwner: false },
      expected: { ...shown, replies: [{ ...shownReply, canDelete: false }] },
    },
    {
      who: 'the owner of the document',
      viewer: { id: 'user-owner', isDocumentOwner: true },
      expected: {
        ...shown,
        replies: [{ ...shownReply, canDelete: true }],
        handedAt: '2026-01-01T10:00:00.000Z',
      },
    },
  ])('$who', ({ viewer, expected }) => {
    expect(toDocumentComments([comment, reply], viewer)).toEqual([expected]);
  });
});
