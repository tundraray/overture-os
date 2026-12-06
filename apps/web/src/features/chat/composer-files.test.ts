import { describe, expect, it, vi } from 'vitest';
import { attachFiles } from './composer-files';
import {
  createComposerSeed,
  NEW_THREAD_TARGET,
} from '@/lib/shell/composer-seed';

// The upload is the network: it stays pending, so each tile stands as it was attached.
vi.mock('@/lib/api/api-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/api-request')>()),
  uploadFile: () => new Promise(() => {}),
}));

const MB = 1024 * 1024;

/** A file of `size` bytes without allocating them. */
const fileOf = (name: string, size: number): File => {
  const file = new File([], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

// AC-08.5, DC-5: a file over the limit does not stand and the refusals of one «attach» are one line; until the
// employee is read every file stands and the server's 413 decides. The limit's megabyte is 1 048 576 bytes, as the
// server's (plan Notes, question 1).
describe('attach checks each file against the limit', () => {
  it.each<
    [
      string,
      number | undefined,
      File[],
      string[],
      { names: string[]; limitMb: number } | undefined,
    ]
  >([
    [
      'exactly the limit stands',
      20,
      [fileOf('a.png', 20 * MB)],
      ['a.png'],
      undefined,
    ],
    [
      'a byte over the limit is refused',
      20,
      [fileOf('a.png', 20 * MB + 1)],
      [],
      { names: ['a.png'], limitMb: 20 },
    ],
    [
      'two over the limit share one line, the rest stand',
      20,
      [
        fileOf('big.zip', 21 * MB),
        fileOf('small.csv', 1024),
        fileOf('huge.mp4', 30 * MB),
      ],
      ['small.csv'],
      { names: ['big.zip', 'huge.mp4'], limitMb: 20 },
    ],
    [
      'an unknown limit lets every file stand',
      undefined,
      [fileOf('big.zip', 21 * MB)],
      ['big.zip'],
      undefined,
    ],
  ])('%s', (_case, maxFileMb, files, tiles, refusal) => {
    const composerSeed = createComposerSeed({
      currentUser: { getState: () => ({ user: null }) },
      logger: { warn: () => {} },
    });
    attachFiles({ composerSeed, target: NEW_THREAD_TARGET, files, maxFileMb });
    const state = composerSeed.getState();
    expect(
      (state.files.get(NEW_THREAD_TARGET) ?? []).map((tile) => tile.file.name),
    ).toEqual(tiles);
    expect(state.refusals.get(NEW_THREAD_TARGET)).toEqual(refusal);
  });
});
