import { describe, expect, it } from 'vitest';

import {
  MEGABYTE,
  type FileKind,
  type ModelProviderKind,
} from '@overture-os/contracts';

import { fileDeliveries, type FileDelivery } from './file-parts';
import { providerAdapter } from './providers/adapters';

function file(kind: FileKind, mediaType: string, size: number) {
  return { id: `${kind}-${size}`, name: 'f', mediaType, kind, size };
}

const PNG_1MB = file('image', 'image/png', MEGABYTE);
const GIF_1MB = file('image', 'image/gif', MEGABYTE);
/** 4 MEGABYTE raw is 5.33 MEGABYTE in base64: past Anthropic's 5 MEGABYTE image, within Gemini's 20 MEGABYTE. */
const PNG_4MB = file('image', 'image/png', 4 * MEGABYTE);
/** 20 MEGABYTE in base64: were it counted, a 13 MEGABYTE PDF would no longer fit Anthropic's 32 MEGABYTE call. */
const PNG_15MB = file('image', 'image/png', 15 * MEGABYTE);
const PDF_1MB = file('pdf', 'application/pdf', MEGABYTE);
/** Each is 17.3 MEGABYTE in base64: one fits Anthropic's 32 MEGABYTE call, both do not. */
const PDF_13MB_OLD = {
  ...file('pdf', 'application/pdf', 13 * MEGABYTE),
  id: 'old',
};
const PDF_13MB_NEW = {
  ...file('pdf', 'application/pdf', 13 * MEGABYTE),
  id: 'new',
};
const CSV = file('text', 'text/csv', 8 * MEGABYTE);
const DOCX = file(
  'other',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  MEGABYTE,
);

const BYTES: FileDelivery = { kind: 'bytes' };
const withheld = (
  reason: Extract<FileDelivery, { kind: 'withheld' }>['reason'],
): FileDelivery => ({ kind: 'withheld', reason });

// conversation-files AC-02.1–AC-02.7, DC-7, model-catalogue AC-14.1, AC-14.2: bytes go only where the rule lets them, a withheld file keeps its reason,
// and the call total goes to the newest files first.
describe('the rule of kind decides how the model gets each attachment', () => {
  it.each<
    [
      string,
      ModelProviderKind,
      { readonly vision: boolean; readonly pdf: boolean },
      ReturnType<typeof file>[],
      FileDelivery[],
    ]
  >([
    [
      'an image to a model that sees images',
      'anthropic',
      { vision: true, pdf: true },
      [PNG_1MB],
      [BYTES],
    ],
    [
      'an image to a model without the vision mark',
      'anthropic',
      { vision: false, pdf: true },
      [PNG_1MB],
      [withheld('no_vision')],
    ],
    [
      'a PDF to a model marked for PDF',
      'openai_compatible',
      { vision: false, pdf: true },
      [PDF_1MB],
      [BYTES],
    ],
    [
      'a PDF to a model without the PDF mark',
      'anthropic',
      { vision: true, pdf: false },
      [PDF_1MB],
      [withheld('pdf_not_accepted')],
    ],
    [
      'a GIF to Gemini',
      'gemini',
      { vision: true, pdf: true },
      [GIF_1MB],
      [withheld('image_format_not_accepted')],
    ],
    [
      'a GIF to Anthropic',
      'anthropic',
      { vision: true, pdf: true },
      [GIF_1MB],
      [BYTES],
    ],
    [
      'an image past the provider image limit',
      'anthropic',
      { vision: true, pdf: true },
      [PNG_4MB],
      [withheld('too_large')],
    ],
    [
      'the same image within a larger limit',
      'gemini',
      { vision: true, pdf: true },
      [PNG_4MB],
      [BYTES],
    ],
    [
      'two PDFs past the call total: the newer as bytes, the older withheld',
      'anthropic',
      { vision: true, pdf: true },
      [PDF_13MB_OLD, PDF_13MB_NEW],
      [withheld('too_large'), BYTES],
    ],
    [
      'a withheld image takes nothing of the call total',
      'anthropic',
      { vision: false, pdf: true },
      [PDF_13MB_OLD, PNG_15MB],
      [BYTES, withheld('no_vision')],
    ],
    [
      'a text file',
      'anthropic',
      { vision: true, pdf: true },
      [CSV],
      [{ kind: 'read_file' }],
    ],
    [
      'another kind',
      'anthropic',
      { vision: true, pdf: true },
      [DOCX],
      [withheld('not_readable')],
    ],
  ])('%s', (_, provider, marks, files, expected) => {
    expect(
      fileDeliveries(files, {
        ...marks,
        limits: providerAdapter(provider).files,
      }),
    ).toEqual(expected);
  });
});
