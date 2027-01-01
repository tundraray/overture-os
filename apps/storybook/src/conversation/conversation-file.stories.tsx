import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { fileContentUrl, type ComposerAttachment } from '@overture-os/client';
import { fileSummary, fixtureId } from '@overture-os/contracts/testing';

import {
  ComposerFileTile,
  MessageAttachments,
} from '@ui/elements/conversation-file';
import { ConversationFileRow } from '@ui/elements/conversation-files';
import { FeedImage } from '@ui/features/chat/feed-image';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { IMAGE } from '../testing/turns';

const CSV = { ...fileSummary(fixtureId(1), 'incidents.csv'), size: 8_808_038 };

const picture = () =>
  new File(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#5b8"/><circle cx="40" cy="30" r="18" fill="#fff"/></svg>',
    ],
    'screenshot-checkout.svg',
    { type: 'image/svg+xml' },
  );

const uploaded: ComposerAttachment = {
  key: 'u',
  file: new File([''], CSV.name),
  status: 'uploaded',
  summary: CSV,
};

const meta = preview.meta({
  title: 'Blocks/Side panel/Conversation file',
  component: ComposerFileTile,
  args: { tile: uploaded, onRemove: fn(), removeRef: null },
  parameters: {
    docs: {
      description: {
        component: [
          'How a conversation file looks where the person meets it: a tile in the message field, on the sent message, a picture in the feed, a row of the "Files" view and a tab of the side panel. The kind (picture, table, document, code, other) is told by the extension.',
          '',
          '**Rules**',
          "- Only the tab shows the text of a file, a table and code included; a PDF opens in a new browser tab; any other file downloads. An agent's file in the feed is a compact card, without a preview of its content.",
          '- A name is shown as it was given, cut in the middle so the extension stays. Bytes and kilobytes are whole, megabytes have one decimal.',
          '- A tile in the field is not pressable, only its "✕" is. On a message an image is a picture and other files are tiles; a press opens the text in a tab, a PDF in a new browser tab, or downloads.',
          '- A picture in the feed is one target that enlarges it; it is never scaled up there. Enlarged, it is scaled up at most twice and has no zoom, rotation or dragging.',
          '- A tab shows the whole text as it is; a cut text says so before and after, and "Download" saves all of it. Markdown is laid out; code and a table show as their source, and a long line wraps.',
          '',
          '**Keyboard and focus**',
          '- One Tab stop per "✕". In a list row the download button is its own stop after the row.',
          '- Enter and Space on a picture enlarge it. The enlarged picture is modal: focus starts on "Close", Tab goes between "Download" and "Close" only, Esc, "Close" or a press beside the picture close it and focus returns to what opened it. A focus put there on opening shows no tooltip.',
          '- In a tab the text takes focus, so the arrows scroll it.',
          '',
          '**Announced**',
          '- A tile in the field is a `group` named "{name}, {size}"; uploading and failure are its description. The percent is not announced.',
          '- "✕" is "Remove “{name}”". A row or tile that opens is a button "Open “{name}” in the panel" (with `aria-controls`) or "… in a new tab"; a file that downloads is a link "Download “{name}”, {size}". The thumbnail inside has an empty `alt`.',
          '- A picture in the feed is a button "Enlarge “{name}”"; the name line under it is hidden from a screen reader. A picture that did not load, or was deleted since, says so in its place and announces nothing.',
          '- A tab is an `article` "File “{name}”" with the name as a heading, and its text a region. The enlarged picture is a dialog named by the file.',
          '- A failure is an icon and words; the red border only adds to them.',
        ].join('\n'),
      },
    },
  },
});

export const Uploaded = meta.story();

export const Uploading = meta.story({
  args: {
    tile: {
      key: 'p',
      file: new File(['x'.repeat(2048)], 'gateway.log'),
      status: 'uploading',
      progress: 45,
    },
  },
});

export const Failed = meta.story({
  args: {
    tile: {
      key: 'f',
      file: new File(['x'], 'timeouts.json'),
      status: 'failed',
      error: null,
    },
  },
});

export const Picture = meta.story({
  args: {
    tile: { key: 'i', file: picture(), status: 'uploading', progress: 70 },
  },
});

export const LongName = meta.story({
  args: {
    tile: {
      key: 'l',
      file: new File(['x'], 'errors-of-the-checkout-service-by-hour.csv'),
      status: 'uploading',
      progress: 10,
    },
  },
});

export const OnMessage = meta.story({
  render: () => (
    <div className="max-w-lg">
      <MessageAttachments
        files={[CSV, fileSummary(fixtureId(2), 'runbook.md')]}
        renderImage={() => null}
        renderFile={(file, props) => (
          <button type="button" aria-label={`Open ${file.name}`} {...props} />
        )}
      />
    </div>
  ),
});

/** The picture of a message was deleted from the conversation: the feed keeps its name. */
export const PictureDeleted = meta.story({
  render: () => (
    <ShellServicesProvider>
      <FeedImage file={IMAGE} threadId="t1" size="large" />
    </ShellServicesProvider>
  ),
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        fileContentUrl(IMAGE.id),
        () => new HttpResponse(null, { status: 404 }),
      ),
      http.get('/api/threads/t1/files', () => HttpResponse.json({ files: [] })),
    );
  },
});

export const ListRows = meta.story({
  render: () => (
    <ul className="max-w-sm">
      <li>
        <ConversationFileRow
          file={CSV}
          info="8.4 MB · You · 14:31"
          separateDownload
          download={fn()}
          renderTarget={(className, children) => (
            <button type="button" className={className}>
              {children}
            </button>
          )}
        />
      </li>
      <li>
        <ConversationFileRow
          file={fileSummary(fixtureId(3), 'dump.zip')}
          info="10 B · Log collector · 14:52"
          separateDownload={false}
          download={fn()}
          renderTarget={(className, children) => (
            <a href="#dump" className={className}>
              {children}
            </a>
          )}
        />
      </li>
    </ul>
  ),
});

export const Narrow = meta.story({
  args: {
    tile: {
      key: 'n',
      file: new File(['x'], 'errors-of-the-checkout-service-by-hour.csv'),
      status: 'uploading',
      progress: 10,
    },
  },
  globals: { viewport: { value: 'mobile2' } },
});
