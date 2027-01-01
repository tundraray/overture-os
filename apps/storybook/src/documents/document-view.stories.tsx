import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';
import {
  COMMENTS,
  commentsHandler,
  documentHandler,
  ownerDocument,
  sharedDocument,
} from '../testing/documents';

import { DocumentStory, proposed } from './harness';

const meta = preview.meta({
  title: 'Blocks/Documents/Document view',
  component: DocumentStory,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'One document, as a tab of the side panel and the document’s page in Space show it. What stands there follows the viewer’s access: the owner and an editor type into the text, a commenter selects phrases, a viewer only reads.',
          '',
          '**Read-only.** A conversation that takes no changes shows a line saying so; there is no “Comments”, no “Restore this version” and no save row.',
          '',
          '**Comments** stand in a column beside the text from 880 px of the document’s width, and in place of the text behind a “Comments” button when it is narrower.',
          '',
          '**Focus.** A view in place of the text takes focus on its heading; back on the document it returns to the button the view was opened from.',
          '',
          '**Failures.** A document that did not load says so with “Retry”. A document that changes while it is shown is replaced in place, without animation or a jump of the scroll; an unsaved edit is not touched.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()), commentsHandler(COMMENTS));
  },
});

export const OwnerWide = meta.story({ args: { wide: true } });

export const OwnerNarrow = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(proposed(true)));
  },
});

export const Commenter = meta.story({
  tags: ['!autodocs'],
  args: { wide: true },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(sharedDocument('comment')));
  },
});

export const Viewer = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(sharedDocument('view')));
  },
});

export const ReadOnly = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ readOnly: true })));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/documents/:documentId', async () => {
        await delay('infinite');
        return HttpResponse.json(ownerDocument());
      }),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        '/api/documents/:documentId',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
});

export const Gone = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/documents/:documentId', () =>
        apiError(404, 'DOCUMENT_NOT_FOUND', 'Document not found'),
      ),
    );
  },
});

export const PhoneWidth = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
