import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  createFrameDecoder,
  encodeFrame,
  type OutputMessage,
} from './protocol';

// Frames read alike however the stream is cut.
// Catches: bytes lost or mixed between frames when a chunk ends inside a header or a body, or holds several frames.

const FIRST: OutputMessage = { op: 'output', line: 'first — done' };
const SECOND: OutputMessage = { op: 'output', line: 'second' };
const STREAM = Buffer.concat([encodeFrame(FIRST), encodeFrame(SECOND)]);

/** The stream cut into chunks of `size` bytes. */
function cut(size: number): Buffer[] {
  const chunks: Buffer[] = [];
  for (let start = 0; start < STREAM.length; start += size)
    chunks.push(STREAM.subarray(start, start + size));
  return chunks;
}

describe('the frame decoder', () => {
  it.each([
    ['one byte per chunk', cut(1)],
    ['two frames in one chunk', [STREAM]],
  ])('gives the same messages: %s', (_, chunks) => {
    const decoder = createFrameDecoder({
      frameMaxBytes: 1024,
      totalMaxBytes: 1024,
    });

    const decoded = chunks.map((chunk) => decoder.push(chunk));

    expect(decoded.flatMap(({ frames }) => frames)).toEqual([FIRST, SECOND]);
    expect(decoded.some(({ violation }) => violation !== undefined)).toBe(
      false,
    );
  });
});
