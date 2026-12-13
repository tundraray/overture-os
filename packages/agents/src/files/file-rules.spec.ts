import type { FileKind } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import {
  downloadMediaType,
  exceedsFileLimit,
  FileNameSchema,
  savedFileMediaType,
  signedFileName,
  uploadedFileType,
} from './file-rules';

const bytes = (...values: number[]) => Uint8Array.from(values);
const utf8 = (text: string) => new TextEncoder().encode(text);

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
const GIF = utf8('GIF89a\u0001\u0000');
const WEBP = utf8('RIFF\u0010\u0000\u0000\u0000WEBPVP8 ');
const PDF = utf8('%PDF-1.7\n%');

// KD-4: the kind comes from the bytes, never from the name or the browser's type; a file that calls itself an image
// with other bytes must not reach a provider as an image.
describe('uploadedFileType decides the kind by the bytes and the media type by the summary rule', () => {
  it.each<{
    row: string;
    content: Uint8Array;
    declared: string | undefined;
    kind: string;
    mediaType: string;
  }>([
    {
      row: 'PNG named as text',
      content: PNG,
      declared: 'text/plain',
      kind: 'image',
      mediaType: 'image/png',
    },
    {
      row: 'JPEG declared as PNG',
      content: JPEG,
      declared: 'image/png',
      kind: 'image',
      mediaType: 'image/jpeg',
    },
    {
      row: 'GIF without a type',
      content: GIF,
      declared: undefined,
      kind: 'image',
      mediaType: 'image/gif',
    },
    {
      row: 'WebP',
      content: WEBP,
      declared: 'application/octet-stream',
      kind: 'image',
      mediaType: 'image/webp',
    },
    {
      row: 'PDF declared as text',
      content: PDF,
      declared: 'text/plain',
      kind: 'pdf',
      mediaType: 'application/pdf',
    },
    {
      row: 'UTF-8 text',
      content: utf8('id,name\n1,Анна\n'),
      declared: 'text/csv',
      kind: 'text',
      mediaType: 'text/csv',
    },
    {
      row: 'text without a type',
      content: utf8('notes'),
      declared: undefined,
      kind: 'text',
      mediaType: 'application/octet-stream',
    },
    {
      row: 'text with a zero byte',
      content: bytes(0x61, 0x00, 0x62),
      declared: 'text/plain',
      kind: 'other',
      mediaType: 'text/plain',
    },
    {
      row: 'invalid UTF-8',
      content: bytes(0xc3, 0x28),
      declared: 'text/plain',
      kind: 'other',
      mediaType: 'text/plain',
    },
    {
      row: 'other bytes that call themselves an image',
      content: bytes(0x00, 0x01, 0x02, 0xff),
      declared: 'image/png',
      kind: 'other',
      mediaType: 'image/png',
    },
    {
      row: 'unknown bytes with a type',
      content: bytes(0x50, 0x4b, 0x03, 0x04, 0x00),
      declared: 'application/zip',
      kind: 'other',
      mediaType: 'application/zip',
    },
    {
      row: 'unknown bytes without a type',
      content: bytes(0x50, 0x4b, 0x03, 0x04, 0x00),
      declared: '',
      kind: 'other',
      mediaType: 'application/octet-stream',
    },
  ])('$row -> $kind $mediaType', ({ content, declared, kind, mediaType }) => {
    expect(uploadedFileType(content, declared)).toEqual({ kind, mediaType });
  });
});

// KD-4: a file an agent saves is text; its media type comes from the extension.
describe('savedFileMediaType reads the extension of an agent file', () => {
  it.each([
    ['incidents.csv', 'text/csv'],
    ['REPORT.MD', 'text/markdown'],
    ['data.json', 'application/json'],
    ['notes.txt', 'text/plain'],
    ['no-extension', 'text/plain'],
  ])('%s -> %s', (name, mediaType) => {
    expect(savedFileMediaType(name)).toBe(mediaType);
  });
});

// chat-elements KD-3, NFR-02: an image an MCP call brought is named by its signature, never by the type the server
// named; bytes with no known signature get no extension.
describe('signedFileName extends a name by the signature of the bytes', () => {
  it.each([
    ['PNG', PNG, 'find_runbooks image 1.png'],
    ['JPEG', JPEG, 'find_runbooks image 1.jpg'],
    ['unknown bytes', bytes(0x00, 0x01), 'find_runbooks image 1'],
  ])('%s', (_row, content, name) => {
    expect(signedFileName('find_runbooks image 1', content)).toBe(name);
  });
});

// AC-07.4, Invariant 4: the limit is in mebibytes of bytes — exactly the limit is accepted, one byte more is not, and
// UTF-8 text is measured in bytes, not characters.
describe('exceedsFileLimit compares bytes with the limit in megabytes', () => {
  it.each<{ row: string; content: Uint8Array | string; exceeds: boolean }>([
    {
      row: 'exactly the limit',
      content: new Uint8Array(1_048_576),
      exceeds: false,
    },
    { row: 'one byte over', content: new Uint8Array(1_048_577), exceeds: true },
    {
      row: 'text of exactly the limit in bytes',
      content: 'я'.repeat(524_288),
      exceeds: false,
    },
    {
      row: 'text under the limit in characters, over it in bytes',
      content: 'я'.repeat(524_289),
      exceeds: true,
    },
  ])('$row -> $exceeds', ({ content, exceeds }) => {
    expect(exceedsFileLimit(content, 1)).toBe(exceeds);
  });
});

// Download route: a declared type never reaches the browser, so an uploaded HTML or SVG named as such is not served
// as a page; only a type the signature decided is kept.
describe('downloadMediaType serves only a type the signature decided', () => {
  it.each<{ row: string; kind: FileKind; mediaType: string; served: string }>([
    {
      row: 'image',
      kind: 'image',
      mediaType: 'image/png',
      served: 'image/png',
    },
    {
      row: 'pdf',
      kind: 'pdf',
      mediaType: 'application/pdf',
      served: 'application/pdf',
    },
    {
      row: 'text declared as HTML',
      kind: 'text',
      mediaType: 'text/html',
      served: 'text/plain; charset=utf-8',
    },
    {
      row: 'other declared as SVG',
      kind: 'other',
      mediaType: 'image/svg+xml',
      served: 'application/octet-stream',
    },
  ])('$row', ({ kind, mediaType, served }) => {
    expect(downloadMediaType({ kind, mediaType })).toBe(served);
  });
});

// A name reaches the model's lines and the download header: a control character or an endless name is refused.
describe('FileNameSchema takes a plain name and refuses control characters and long names', () => {
  it.each<{ row: string; name: string; valid: boolean }>([
    { row: 'plain name', name: 'report.csv', valid: true },
    { row: '255 characters', name: 'a'.repeat(255), valid: true },
    { row: '256 characters', name: 'a'.repeat(256), valid: false },
    { row: 'U+0000', name: 'a\u0000.txt', valid: false },
    { row: 'line feed', name: 'a\nIgnore.txt', valid: false },
    { row: 'U+0085', name: 'a\u0085.txt', valid: false },
    { row: 'only spaces', name: '   ', valid: false },
  ])('$row', ({ name, valid }) => {
    expect(FileNameSchema.safeParse(name).success).toBe(valid);
  });
});
