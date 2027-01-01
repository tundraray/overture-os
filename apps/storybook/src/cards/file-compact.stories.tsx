import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import type { FileSummary } from '@overture-os/contracts';
import {
  conversationView,
  fileSummary,
  FIXTURE_TIME,
  fixtureId,
} from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { REPORT, toolCall, turnOf } from '../testing/turns';

const PDF: FileSummary = {
  ...fileSummary(fixtureId(13), 'incident-review.pdf'),
  mediaType: 'application/pdf',
  kind: 'pdf',
  size: 412_000,
};

const ARCHIVE: FileSummary = {
  ...fileSummary(fixtureId(14), 'gateway-logs.zip'),
  mediaType: 'application/zip',
  kind: 'other',
  size: 18_400_000,
};

const FILES = [REPORT, PDF, ARCHIVE];

const VIEW = conversationView({
  entries: turnOf(
    FILES.map((file, index) => [
      toolCall(`c${index + 1}`, 'save_file', { name: file.name }),
      { file },
    ]),
  ),
});

const listed = (files: FileSummary[]) =>
  http.get('/api/threads/t1/files', () =>
    HttpResponse.json({
      files: files.map((file) => ({
        ...file,
        createdAt: FIXTURE_TIME,
        addedBy: null,
      })),
    }),
  );

const meta = preview.meta({
  title: 'Blocks/Chat cards/File compact',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A file the agent saved, right after the call that saved it: a text opens in a tab of the side panel, a PDF in a new browser tab, any other file only downloads. A picture stands in the feed as the picture itself. A file deleted since says so and does nothing.',
      },
    },
  },
  ...reads(VIEW, listed(FILES)),
});

/** A text, a PDF and a file the panel does not show. */
export const Saved = meta.story();

export const Deleted = meta.story({
  tags: ['!autodocs'],
  ...reads(VIEW, listed([])),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
