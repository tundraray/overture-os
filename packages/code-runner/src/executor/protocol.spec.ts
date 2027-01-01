import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';

import {
  createFrameDecoder,
  encodeFrame,
  frameLimitOf,
  parseExecutorMessage,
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

  for (let start = 0; start < STREAM.length; start += size) {
    chunks.push(STREAM.subarray(start, start + size));
  }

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

  // Catches: a result within its limit refused as `frame_too_large` because its quotes are escaped again in the frame.
  it('admits a result of quotes at the result limit', () => {
    const resultMaxBytes = 1024 * 1024;
    const value = JSON.stringify('"'.repeat(resultMaxBytes / 2 - 1));
    expect(Buffer.byteLength(value)).toBe(resultMaxBytes);

    const decoder = createFrameDecoder({
      frameMaxBytes: frameLimitOf({
        timeoutMs: 1000,
        memoryMb: 512,
        resultMaxBytes,
        frameMaxBytes: 1024 * 1024,
        runFramesMaxBytes: 4 * 1024 * 1024,
        callArgsMaxBytes: 1024,
        runArgsMaxBytes: 1024,
        runDataMaxBytes: 1024,
      }),
      totalMaxBytes: 4 * 1024 * 1024,
    });

    expect(decoder.push(encodeFrame({ op: 'done', value }))).toEqual({
      frames: [{ op: 'done', value }],
    });
  });
});

// Catches: a search that ends the run as an unknown operation, and a malformed one that reaches the API process's handler.
it.each([
  [
    'a query',
    { op: 'search', id: 1, query: 'find order' },
    { message: { op: 'search', id: 1, query: 'find order' } },
  ],
  [
    'no string',
    { op: 'search', id: 1, query: 5 },
    { violation: 'invalid_message' },
  ],
])('a search frame with %s', (_, frame, expected) => {
  expect(parseExecutorMessage(frame)).toEqual(expected);
});
