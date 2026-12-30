import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLogger } from '@overture-os/common';
import type { FileSummary } from '@overture-os/contracts';
import { findCli } from './find-cli';
import { filesFolder, keepFolder, preparePlace, readPlace } from './place';

const system = vi.hoisted(() => ({ base: '' }));
vi.mock('electron', () => ({ app: { getPath: () => system.base } }));

const logger = createLogger({ sinks: [], minLevel: 'error' });
const PLACE = 'thread-1:../call';
const folderNamed = (name: string) => {
  const folder = join(system.base, name);
  mkdirSync(folder, { recursive: true });
  return folder;
};
const fileNamed = (digit: number, name: string): FileSummary => ({
  id: `00000000-0000-4000-8000-00000000000${digit}`,
  name,
  mediaType: 'text/plain',
  kind: 'text',
  size: 4,
});

beforeEach(() => {
  system.base = realpathSync.native(mkdtempSync(join(tmpdir(), 'cli-place-')));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(system.base, { recursive: true, force: true, maxRetries: 10 });
});

const prepare = (folder: string, files: FileSummary[], status = 200) =>
  preparePlace(
    { placeId: PLACE, source: { folder }, files },
    {
      userId: 'anna',
      send: async (path) => new Response(`of ${path}`, { status }),
      signal: new AbortController().signal,
      logger,
    },
  );

// Catches: a conversation moves to another folder under its session, or a file that was not saved spoils the place.
it('keeps the folder after the first turn and the place after a failed file', async () => {
  const [first, second, third] = ['a', 'b', 'c'].map(folderNamed);
  const note = fileNamed(1, '../nul.txt');

  expect(await prepare(first, [])).toEqual({ status: 'ready' });
  expect(await prepare(second, [note])).toEqual({ status: 'ready' });
  const place = await readPlace('anna', PLACE);
  expect(place).toEqual({
    folder: second,
    used: false,
    files: { [note.id]: '.._nul.txt' },
  });
  expect(
    readFileSync(
      join(filesFolder('anna', PLACE), note.id, '.._nul.txt'),
      'utf8',
    ),
  ).toBe(`of /api/files/${note.id}/content`);

  expect(await prepare(third, [fileNamed(2, 'plan.md')], 404)).toEqual({
    status: 'file_not_saved',
    file: 'plan.md',
    reason: 'The server answered 404.',
  });
  expect(await readPlace('anna', PLACE)).toEqual(place);

  if (place) await keepFolder('anna', PLACE, place);
  expect(await prepare(third, [])).toEqual({ status: 'ready' });
  expect(await readPlace('anna', PLACE)).toEqual({ ...place, used: true });
});

// Catches: a program of the project folder is started instead of the installed one, or a shell runs npm's `.cmd`.
it.skipIf(process.platform !== 'win32').each([
  { files: ['project/tool.exe'], status: 'missing' },
  { files: ['npm/tool.cmd'], status: 'failed' },
  {
    files: ['project/tool.exe', 'npm/tool.cmd', 'npm/pkg/bin/tool.exe'],
    status: 'found',
  },
])(
  'finds a program among $files: $status',
  async ({ files, status }) => {
    const project = folderNamed('project');
    for (const file of files) {
      const path = join(system.base, file);
      mkdirSync(dirname(path), { recursive: true });
      if (path.endsWith('.exe')) copyFileSync(process.execPath, path);
      else writeFileSync(path, '@exit 1');
    }
    vi.stubEnv(
      'PATH',
      ['.', project, join(system.base, 'npm')].join(delimiter),
    );

    const found = await findCli(
      { name: 'tool', npm: ['pkg', 'bin', 'tool.exe'], minVersion: '20.10.0' },
      project,
      logger,
    );

    expect(found.status).toBe(status);
    if (found.status === 'found')
      expect(found.cli.run.file).toBe(
        join(system.base, 'npm', 'pkg', 'bin', 'tool.exe'),
      );
    // Copies and starts a program of a hundred megabytes, which is slow on a loaded computer.
  },
  30_000,
);
