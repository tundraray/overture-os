import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { find } from '../testing/play';
import { IMAGE, imageContent, REPORT } from '../testing/turns';

import { drag, FIELD, fieldReads, VIEW } from './view';

const drop = (file: File) => () => drag(FIELD, [file], { drop: true });

const CSV = new File(['order,status'], 'declined-orders.csv', {
  type: 'text/csv',
});

const meta = preview.meta({
  title: 'Blocks/Chat composer/Composer file row',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The tiles of the files that go with the next message: uploading, uploaded and failed, and the reason a file was not taken.',
      },
    },
  },
  ...fieldReads(VIEW, { files: [IMAGE, REPORT] }, imageContent),
});

export const Uploaded = meta.story();

export const Uploading = meta.story({
  tags: ['!autodocs'],
  ...reads(
    VIEW,
    http.post('/api/files', () => delay('infinite')),
  ),
  play: drop(CSV),
});

/** The upload fails: the request answers 500 on purpose. */
export const Failed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    VIEW,
    http.post('/api/files', () => new HttpResponse(null, { status: 500 })),
  ),
  play: async () => {
    await drop(CSV)();
    await find('[role="alert"]');
  },
});

/** A file over the limit of one file is not taken. */
export const TooLarge = meta.story({
  tags: ['!autodocs'],
  ...reads(VIEW),
  play: drop(
    new File([new Uint8Array(21 * 1024 * 1024)], 'dump-of-the-night.log'),
  ),
});
