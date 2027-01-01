import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { fileContentUrl } from '@overture-os/client';
import { fileSummary, fixtureId } from '@overture-os/contracts/testing';

import { Button } from '@ui/elements/button';
import { FileView } from '@ui/features/chat/file-view';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { IMAGE, imageContent } from '../testing/turns';

const NOTES = {
  ...fileSummary(fixtureId(62), 'review.md'),
  mediaType: 'text/markdown',
  size: 1_240_000,
};

const meta = preview.meta({
  title: 'Blocks/Side panel/File view',
  component: FileView,
  args: {
    shown: {
      file: NOTES,
      text: '## Causes\n\n- The gateway answered in **31 seconds**.\n- The checkout waits for 30.',
    },
    line: () => '1.2 MB · You · today',
    actions: (
      <Button variant="ghost" size="sm" onClick={fn()}>
        Download
      </Button>
    ),
    failure: <p>The file did not open.</p>,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-3xl">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A picture or a text whole, the same in the conversation’s tab and on the file’s page. Only the first 200 KB of a text show, said before and after it; a markdown file is drawn, any other text shows as its source. A picture enlarges by a press or “Enlarge”. The text body takes focus and scrolls with the arrows. The rules of conversation files stand with the conversation file.',
      },
    },
  },
});

/** A markdown file longer than the part that shows. */
export const CutText = meta.story();

export const SourceText = meta.story({
  args: {
    shown: {
      file: { ...fileSummary(fixtureId(63), 'query.sql'), size: 58 },
      text: 'select service, count(*)\nfrom errors\nwhere status >= 500',
    },
  },
});

export const Picture = meta.story({
  args: { shown: { file: IMAGE, text: null } },
  beforeEach: ({ msw }) => {
    msw.use(imageContent);
  },
});

export const PictureFailed = meta.story({
  tags: ['!autodocs'],
  args: Picture.input.args,
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        fileContentUrl(IMAGE.id),
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
  },
});
