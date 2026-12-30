import { z } from 'zod';

import { MEGABYTE, type FileKind } from '@overture-os/contracts';

/** The limit of `file_settings.maxFileMb` in bytes: the upload route cuts the body at it. */
export const fileLimitBytes = (maxFileMb: number): number =>
  maxFileMb * MEGABYTE;

/** Whether a file is larger than the limit (Invariant 4); a text is measured in its UTF-8 bytes. */
export function exceedsFileLimit(
  content: Uint8Array | string,
  maxFileMb: number,
): boolean {
  const size =
    typeof content === 'string'
      ? Buffer.byteLength(content, 'utf8')
      : content.byteLength;
  return size > fileLimitBytes(maxFileMb);
}

/** The longest file name kept, in characters. */
const FILE_NAME_MAX = 255;

/**
 * A file name an upload or `save_file` takes: trimmed, 1 to 255 characters, no control character (U+0000 included),
 * so a name cannot break a line the model reads or the header of a download.
 */
export const FileNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(FILE_NAME_MAX)
  .refine((name) => !/\p{Cc}/u.test(name), {
    message: 'file name holds a control character',
  });

const startsWith = (bytes: Uint8Array, signature: string, at = 0): boolean =>
  Array.from(signature).every(
    (char, index) => bytes[at + index] === char.charCodeAt(0),
  );

/** The images and PDF a signature names, with the media type it gives. */
const SIGNATURES: readonly {
  readonly matches: (bytes: Uint8Array) => boolean;
  readonly kind: FileKind;
  readonly mediaType: string;
  /** The extension a name the server builds gets for this type. */
  readonly extension: string;
}[] = [
  {
    matches: (bytes) => startsWith(bytes, '\x89PNG\r\n\x1a\n'),
    kind: 'image',
    mediaType: 'image/png',
    extension: 'png',
  },
  {
    matches: (bytes) => startsWith(bytes, '\xff\xd8\xff'),
    kind: 'image',
    mediaType: 'image/jpeg',
    extension: 'jpg',
  },
  {
    matches: (bytes) =>
      startsWith(bytes, 'GIF87a') || startsWith(bytes, 'GIF89a'),
    kind: 'image',
    mediaType: 'image/gif',
    extension: 'gif',
  },
  {
    matches: (bytes) =>
      startsWith(bytes, 'RIFF') && startsWith(bytes, 'WEBP', 8),
    kind: 'image',
    mediaType: 'image/webp',
    extension: 'webp',
  },
  {
    matches: (bytes) => startsWith(bytes, '%PDF-'),
    kind: 'pdf',
    mediaType: 'application/pdf',
    extension: 'pdf',
  },
];

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Bytes that read as UTF-8 and hold no zero byte. */
function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    UTF8.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * The kind and media type of an uploaded file (KD-4, «Сводка файла»): an image or PDF by the signature of its bytes;
 * otherwise `text` or `other`, with the type the browser declared, or `application/octet-stream` without one.
 */
export function uploadedFileType(
  bytes: Uint8Array,
  declaredType: string | undefined,
): { kind: FileKind; mediaType: string } {
  const signed = SIGNATURES.find((signature) => signature.matches(bytes));
  if (signed !== undefined)
    return { kind: signed.kind, mediaType: signed.mediaType };
  return {
    kind: isText(bytes) ? 'text' : 'other',
    mediaType: declaredType || 'application/octet-stream',
  };
}

/**
 * The name the server gives a file it saves from bytes (chat-elements KD-3): `base` with the extension of the type its
 * signature names, as is without one.
 */
export function signedFileName(base: string, bytes: Uint8Array): string {
  const signed = SIGNATURES.find((signature) => signature.matches(bytes));
  return signed === undefined ? base : `${base}.${signed.extension}`;
}

const SAVED_MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['csv', 'text/csv'],
  ['md', 'text/markdown'],
  ['json', 'application/json'],
]);

/** The media type of a text file an agent saves, by the extension of its name (KD-4). */
export function savedFileMediaType(name: string): string {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  return (
    (extension === undefined ? undefined : SAVED_MEDIA_TYPES.get(extension)) ??
    'text/plain'
  );
}

/**
 * The type a download is served with (design-server.md, the download route): the type of an image or PDF, decided by its signature; plain UTF-8
 * text for a text file and `application/octet-stream` for any other, never a type the browser declared.
 */
export function downloadMediaType({
  kind,
  mediaType,
}: {
  readonly kind: string;
  readonly mediaType: string;
}): string {
  switch (kind) {
    case 'image':
    case 'pdf':
      return mediaType;
    case 'text':
      return 'text/plain; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}
