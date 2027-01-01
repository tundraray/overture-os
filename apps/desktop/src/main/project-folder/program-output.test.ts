import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { readOutput } from './program-output';

/** The code page the Windows registry of the test names for the console. */
const registry = vi.hoisted(() => ({ codePage: '' }));

vi.mock('node:child_process', () => ({
  execFile: (
    _program: string,
    _args: string[],
    _options: object,
    done: (error: null, result: { stdout: string }) => void,
  ) => done(null, { stdout: `    OEMCP    REG_SZ    ${registry.codePage}` }),
}));

// The code page is asked of Windows alone.
const platform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeAll(() => {
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
});

afterAll(() => {
  Object.defineProperty(process, 'platform', { ...platform });
});

// Catches: Cyrillic letters of the Windows console turn into marks, also beside the UTF-8 output of another program, or
// the zero characters of a two-byte encoding make the server refuse the whole result.
it.each([
  { page: '866', bytes: [0x8f, 0xe0, 0xa8, 0xa2, 0xa5, 0xe2], text: 'Привет' },
  { page: '1251', bytes: [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2], text: 'Привет' },
  { page: '437', bytes: [0x41, 0x8f], text: 'A\uFFFD' },
  { page: '866', bytes: [0x41, 0, 0x42, 0], text: 'AB' },
])('reads the output in the code page $page', async ({ page, bytes, text }) => {
  registry.codePage = page;

  const output = Buffer.concat([
    Buffer.from('файл\r\n'),
    Buffer.from(bytes),
    Buffer.from('\r\nend'),
  ]);

  expect(await readOutput(output)).toBe(`файл\r\n${text}\r\nend`);
});
