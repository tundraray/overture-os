import { http, HttpResponse } from 'msw';

import type {
  Document,
  DocumentComment,
  DocumentVersion,
} from '@overture-os/contracts';

import { ANNA, BORIS } from './people';

export const TEXT = `## What happened

At 14:00 the payment gateway failed for 70 minutes. The queue did not drain until 15:20.

## What to do

- Raise the connection limit
- Add an alert on the queue length

| Metric          | Value |
| --------------- | ----- |
| Failed payments | 1204  |
| Longest wait    | 31 s  |

> The gateway answered in 31 seconds, and the checkout waits for 30.

See the [runbook](https://example.com/runbook) before the next release.`;

export const PROPOSAL_TEXT = TEXT.replace(
  'failed for 70 minutes',
  'was down for 70 minutes',
).replace(
  '- Add an alert on the queue length',
  '- Add an alert on the queue length\n- Retry a payment once',
);

type OwnerDocument = Extract<Document, { access: 'owner' }>;

export const ownerDocument = (
  overrides: Partial<OwnerDocument> = {},
): OwnerDocument => ({
  id: 7,
  title: 'Review of the payment incidents',
  description: 'Five incidents of the week and their causes',
  report: false,
  chars: (overrides.text ?? TEXT).length,
  writing: false,
  updatedAt: '2026-12-20T14:36:00.000Z',
  text: TEXT,
  owner: ANNA,
  version: 3,
  writer: 'Chat',
  person: null,
  proposal: null,
  proposalText: null,
  access: 'owner',
  threadId: '33333333-3333-4333-8333-333333333333',
  readOnly: false,
  ...overrides,
});

export const sharedDocument = (access: 'view' | 'comment'): Document => {
  const { id, title, description, report, chars, writing, updatedAt, text } =
    ownerDocument();

  return {
    id,
    title,
    description,
    report,
    chars,
    writing,
    updatedAt,
    text,
    owner: ANNA,
    access,
  };
};

export const documentHandler = (document: Document) =>
  http.get(`/api/documents/${document.id}`, () => HttpResponse.json(document));

const VERSIONS: DocumentVersion[] = [
  {
    version: 3,
    kind: 'accepted',
    writer: 'Chat',
    person: ANNA.name,
    at: '2026-12-20T14:36:00.000Z',
    revertedFrom: null,
    text: PROPOSAL_TEXT,
  },
  {
    version: 2,
    kind: 'changed',
    writer: null,
    person: BORIS.name,
    at: '2026-12-19T11:05:00.000Z',
    revertedFrom: null,
    text: TEXT,
  },
  {
    version: 1,
    kind: 'created',
    writer: 'Chat',
    person: null,
    at: '2026-12-18T09:10:00.000Z',
    revertedFrom: null,
    text: '## What happened\n\nThe payment gateway failed.',
  },
];

export const versionHandlers = [
  http.get('/api/documents/:documentId/versions', () =>
    HttpResponse.json({ versions: VERSIONS }),
  ),
  http.get('/api/documents/:documentId/versions/:version', ({ params }) =>
    HttpResponse.json(
      VERSIONS.find(({ version }) => version === Number(params['version'])),
    ),
  ),
];

export const comment = (
  fields: Partial<DocumentComment> & Pick<DocumentComment, 'id' | 'quote'>,
): DocumentComment => ({
  author: BORIS,
  text: 'By the metrics the queue was empty at 14:50.',
  createdAt: '2026-12-20T14:32:00.000Z',
  before: '',
  after: '',
  position: 0,
  resolvedAt: null,
  canDelete: true,
  replies: [],
  handedAt: null,
  ...fields,
});

export const COMMENTS: DocumentComment[] = [
  comment({
    id: '44444444-4444-4444-8444-444444444441',
    quote: 'did not drain until 15:20',
    before: 'The queue ',
    after: '.',
    position: 90,
    replies: [
      {
        id: '55555555-5555-4555-8555-555555555551',
        author: ANNA,
        text: 'I will check.',
        createdAt: '2026-12-20T14:40:00.000Z',
        canDelete: true,
      },
    ],
  }),
  comment({
    id: '44444444-4444-4444-8444-444444444442',
    quote: 'connection limit',
    before: 'Raise the ',
    position: 130,
    text: 'To which number?',
    handedAt: '2026-12-20T15:00:00.000Z',
  }),
  comment({
    id: '44444444-4444-4444-8444-444444444443',
    quote: 'a phrase the text no longer has',
    position: 500,
    author: null,
    text: null,
    replies: [
      {
        id: '55555555-5555-4555-8555-555555555553',
        author: ANNA,
        text: 'Fixed in the last version.',
        createdAt: '2026-12-20T15:10:00.000Z',
        canDelete: true,
      },
    ],
  }),
  comment({
    id: '44444444-4444-4444-8444-444444444444',
    quote: 'waits for 30',
    before: 'the checkout ',
    after: '.',
    position: 300,
    text: 'Raised to 45 seconds.',
    resolvedAt: '2026-12-20T16:00:00.000Z',
  }),
];

export const commentsHandler = (comments: DocumentComment[]) =>
  http.get('/api/documents/:documentId/comments', () =>
    HttpResponse.json({ comments }),
  );
