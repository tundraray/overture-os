import preview from '#.storybook/preview';
import { useState } from 'react';

import type { ComposerAttachment } from '@overture-os/client';
import { fileSummary, fixtureId } from '@overture-os/contracts/testing';

import { AttachmentLines, AttachmentRow } from '@ui/elements/attachment-row';

const tile = (name: string, index: number): ComposerAttachment => ({
  key: name,
  file: new File(['incident,hour'], name),
  status: 'uploaded',
  summary: fileSummary(fixtureId(index), name),
});

const FILES = [
  'incidents.csv',
  'runbook.md',
  'gateway.log',
  'timeouts.json',
  'report.pdf',
  'release-notes.txt',
].map(tile);

const meta = preview.meta({
  title: 'Blocks/Chat composer/Attachment row',
  parameters: {
    docs: {
      description: {
        component: [
          'The row of file tiles above the text of the message field, and the lines under the field about files.',
          '',
          '- The row does not wrap: it scrolls sideways and fades at a cut edge.',
          '- After "✕" focus goes to the next tile\'s "✕", and without one to the message field.',
          '- A refusal of too large files and the first failed upload are alerts in the place of a send failure.',
        ].join('\n'),
      },
    },
  },
});

function Row({ files = FILES }: { files?: ComposerAttachment[] }) {
  const [rows, setRows] = useState(files);

  return (
    <div className="max-w-xl rounded-3xl border pb-3">
      <AttachmentRow
        files={rows}
        removeFile={(key) =>
          setRows((current) => current.filter((file) => file.key !== key))
        }
        focusField={() => document.querySelector('textarea')?.focus()}
      />
      <textarea
        aria-label="Message"
        className="w-full px-4 pt-3 outline-none"
      />
    </div>
  );
}

export const Scrolls = meta.story({ render: () => <Row /> });
export const Few = meta.story({
  render: () => <Row files={FILES.slice(0, 2)} />,
});

export const Lines = meta.story({
  render: () => (
    <AttachmentLines
      refusal={{ names: ['dump.zip', 'video.mp4'], limitMb: 20 }}
      files={[
        {
          key: 'k',
          file: new File([''], 'trace.log'),
          status: 'failed',
          error: null,
        },
      ]}
    />
  ),
});
