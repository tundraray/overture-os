import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { documentPath } from '@overture-os/client';
import type { Document } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { DocumentPage } from '@ui/features/space/document-page';
import { WebShell } from '../environments';
import {
  COMMENTS,
  commentsHandler,
  documentHandler,
  ownerDocument,
  sharedDocument,
  versionHandlers,
} from '../testing/documents';

const ID = ownerDocument().id;

const reads = (document: Document) => [
  documentHandler(document),
  commentsHandler(COMMENTS),
  ...versionHandlers,
];

const meta = preview.meta({
  title: 'Blocks/Space/Document page',
  component: DocumentPage,
  args: { documentId: ID },
  render: () => <WebShell path={documentPath(ID)} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The page of a document in “Space”: the title, what the viewer may do with it in the header, then the document itself with its comments. The column is wide when the document takes comments, narrow when it does not. Another’s document says first whose it is, what the viewer may do and when it was edited; while an agent still writes it, that the rest comes once it is accepted.',
          'Focus lands on the title once the document is read. A deleted, closed or missing document is one “not found” screen; a failed read has “Retry”. A deleted document’s page gives its place to the list. The document’s own rules stand with the document view.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...reads(ownerDocument()));
  },
});

export const Own = meta.story();

export const CanView = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...reads(sharedDocument('view')));
  },
});

export const CanComment = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...reads(sharedDocument('comment')));
  },
});

export const StillWritten = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...reads({ ...sharedDocument('view'), writing: true }));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/documents/${ID}`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/documents/${ID}`, () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/documents/${ID}`, () =>
        apiError(404, 'DOCUMENT_NOT_FOUND', 'Document not found'),
      ),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
