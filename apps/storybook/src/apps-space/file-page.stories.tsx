import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { fileContentUrl, filePath } from '@overture-os/client';
import type { FileItem } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { FilePage } from '@ui/features/space/file-page';
import { WebShell } from '../environments';
import { uses } from '../handlers';

import { FILE, fileItem, IMAGE_ITEM, imageContent } from './space';

const TEXT = fileItem({
  ...FILE,
  title: 'review.md',
  fileKind: 'text',
  mediaType: 'text/markdown',
});

const content = http.get(
  fileContentUrl(TEXT.id),
  () =>
    new HttpResponse(
      '## Causes\n\n- The gateway answered in **31 seconds**.\n- The checkout waits for 30.',
    ),
);

const reads = (file: FileItem) =>
  http.get(`/api/files/${file.id}`, () => HttpResponse.json(file));

/** The page of one file. */
const at = (file: FileItem) => ({
  render: () => <WebShell path={filePath(file.id)} />,
  ...uses(reads(file)),
});

const meta = preview.meta({
  title: 'Blocks/Space/File page',
  component: FilePage,
  args: { fileId: TEXT.id },
  render: () => <WebShell path={filePath(TEXT.id)} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The page of a file or a picture in “Space”: what the conversation’s tab shows of it under a header of its own. A text and a picture show whole; a PDF has “Open”, which opens it in a browser tab or a window of its own; any other file is only downloaded. The line above says whose it is (another’s), its size, a picture’s size in pixels and when it was made. A deleted, closed or missing file is one “not found” screen.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(reads(TEXT), content, imageContent);
  },
});

export const Text = meta.story();

export const Picture = meta.story({
  tags: ['!autodocs'],
  ...at(fileItem(IMAGE_ITEM)),
});

export const Pdf = meta.story({
  tags: ['!autodocs'],
  ...at(
    fileItem({
      ...FILE,
      title: 'capacity-plan.pdf',
      fileKind: 'pdf',
      mediaType: 'application/pdf',
    }),
  ),
});

export const OthersDownloadOnly = meta.story({
  tags: ['!autodocs'],
  ...at(fileItem(FILE, 'view')),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/files/${TEXT.id}`, async () => {
        await delay('infinite');
        return HttpResponse.json(TEXT);
      }),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/files/${TEXT.id}`, () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/files/${TEXT.id}`, () =>
        apiError(404, 'FILE_NOT_FOUND', 'File not found'),
      ),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
