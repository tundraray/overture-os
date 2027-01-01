import preview from '#.storybook/preview';
import { http, HttpResponse, type RequestHandler } from 'msw';

import { documentPath, filePath } from '@overture-os/client';

import { OwnerHeaderActions } from '@ui/features/space/item-header';
import { WebShell } from '../environments';
import { uses } from '../handlers';
import {
  commentsHandler,
  documentHandler,
  ownerDocument,
  sharedDocument,
} from '../testing/documents';

import { FILE, fileItem, IMAGE_ITEM, imageContent } from './space';

const OWN = fileItem(IMAGE_ITEM);
const DOCUMENT_ID = ownerDocument().id;

/** The header of a page at `path`, read with `handlers`. */
const at = (path: string, handlers: RequestHandler[]) => ({
  render: () => <WebShell path={path} />,
  ...uses(...handlers),
});

const ownPage = at(filePath(OWN.id), [
  http.get(`/api/files/${OWN.id}`, () => HttpResponse.json(OWN)),
  imageContent,
]);

const meta = preview.meta({
  title: 'Blocks/Space/Item header',
  component: OwnerHeaderActions,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '400px' },
      description: {
        component:
          'The actions in the header of a document’s or a file’s page. The owner sees “Go to conversation” while there is one and “Share”, the rest is in “⋯” with “Delete” last; another person sees “Download”, and “⋯” only when the item has more to offer. In a narrow header the buttons become icons with their names kept, below 768 px they move into “⋯”.',
      },
    },
  },
});

export const Own = meta.story(ownPage);

export const OwnDocument = meta.story({
  tags: ['!autodocs'],
  ...at(documentPath(DOCUMENT_ID), [
    documentHandler(ownerDocument()),
    commentsHandler([]),
  ]),
});

export const ConversationDeleted = meta.story({
  tags: ['!autodocs'],
  ...at(filePath(OWN.id), [
    http.get(`/api/files/${OWN.id}`, () =>
      HttpResponse.json({ ...OWN, threadId: null }),
    ),
    imageContent,
  ]),
});

export const Others = meta.story({
  tags: ['!autodocs'],
  ...at(filePath(FILE.id), [
    http.get(`/api/files/${FILE.id}`, () =>
      HttpResponse.json(fileItem(FILE, 'view')),
    ),
  ]),
});

export const OthersWithMenu = meta.story({
  tags: ['!autodocs'],
  ...at(documentPath(DOCUMENT_ID), [
    documentHandler(sharedDocument('view')),
    commentsHandler([]),
  ]),
});

export const Narrow = meta.story({
  ...ownPage,
  globals: { viewport: { value: 'mobile2' } },
});
