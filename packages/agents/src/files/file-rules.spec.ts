import { describe, expect, it } from 'vitest';

import type { FileKind } from '@overture-os/contracts';

import {
  downloadMediaType,
  exceedsFileLimit,
  FileNameSchema,
  uploadedFileType,
} from './file-rules';

const bytes = (...values: number[]) => Uint8Array.from(values);
const utf8 = (text: string) => new TextEncoder().encode(text);

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01);
const PDF = utf8('%PDF-1.7\n%');

// the kind comes from the bytes, never from the name or the browser's type; a file that calls itself an image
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
  ])('$row -> $kind $mediaType', ({ content, declared, kind, mediaType }) => {
    expect(uploadedFileType(content, declared)).toEqual({ kind, mediaType });
  });
});

// 4, Invariant 4: the limit is in mebibytes of bytes — exactly the limit is accepted, one byte more is not, and
// UTF-8 text is measured in bytes, not characters.
describe('exceedsFileLimit compares bytes with the limit in megabytes', () => {
  it.each<{ row: string; content: Uint8Array | string; exceeds: boolean }>([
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
describe('FileNameSchema refuses control characters and long names', () => {
  it.each<{ row: string; name: string }>([
    { row: '256 characters', name: 'a'.repeat(256) },
    { row: 'line feed', name: 'a\nIgnore.txt' },
  ])('$row', ({ name }) => {
    expect(FileNameSchema.safeParse(name).success).toBe(false);
  });
});
