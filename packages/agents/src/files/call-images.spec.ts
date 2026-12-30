import { describe, expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import { saveCallImages } from './call-images';
import type { BytesSave, FileWrite } from './conversation-files';

const SILENT = createLogger({ sinks: [], minLevel: 'error' });

// chat-elements KD-3: an image a call brought is held only to the file size limit, never to a count. Catches: an image
// over the limit that stops the images after it, takes the call's `file`, or reaches the model without its note.
describe('saveCallImages', () => {
  it('skips an image over the file limit with a note and saves the next one', async () => {
    const files = {
      saveBytes: ({ baseName, bytes }: BytesSave): Promise<FileWrite> =>
        Promise.resolve(
          bytes.byteLength > 2
            ? { kind: 'too_large', limitMb: 1 }
            : {
                kind: 'written',
                file: {
                  id: 'file-2',
                  name: `${baseName}.png`,
                  mediaType: 'image/png',
                  kind: 'image',
                  size: bytes.byteLength,
                },
              },
        ),
    };

    const saved = await saveCallImages(
      files,
      {
        ownerId: 'user-1',
        agentId: 'agent-1',
        callId: 'call-1',
        tool: 'render',
        images: [
          { bytes: Buffer.from([1, 2, 3]), declaredType: 'image/png' },
          { bytes: Buffer.from([4, 5]), declaredType: 'image/png' },
        ],
      },
      SILENT,
    );

    expect(saved).toEqual({
      file: {
        id: 'file-2',
        name: 'render image 2.png',
        mediaType: 'image/png',
        kind: 'image',
        size: 2,
      },
      lines: [
        'Image 1: image/png, 3 bytes, not saved: larger than the file limit of 1 MB.',
        'Image 2: saved as file file-2 "render image 2.png", image, 2 bytes.',
      ],
    });
  });
});
