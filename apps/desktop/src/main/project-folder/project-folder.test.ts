import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createLogger } from '@overture-os/common';
import type { ProjectFolderAction } from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import { runFolderAction } from './actions';
import { readOutput } from './program-output';

// Real programs and repositories are slow to start on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

const logger = createLogger({ sinks: [], minLevel: 'error' });
let base: string;
let folder: string;

const write = (path: string, text: string | Buffer) => {
  const file = join(base, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};

const read = (path: string) => readFileSync(join(base, path), 'utf8');

const act = (
  action: ProjectFolderAction,
  args: unknown,
  {
    timeoutMs = 20_000,
    signal = new AbortController().signal,
    send = () => Promise.reject(new Error('no server')),
  }: { timeoutMs?: number; signal?: AbortSignal; send?: AskServer } = {},
) =>
  runFolderAction(
    { action, args },
    { folder, deadline: Date.now() + timeoutMs, signal, logger },
    send,
  );

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'folder-')));
  folder = join(base, 'project');
  mkdirSync(folder);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true, maxRetries: 10 });
});

// Catches: a file outside the folder is read, uploaded, written or created through `..`, a full path or a link.
it.each([
  { way: 'the folder above', path: '../out/secret.txt' },
  { way: 'a folder with a similar name', path: '../project-2/secret.txt' },
  { way: 'a full path', path: () => join(base, 'out/secret.txt') },
  { way: 'a linked folder', path: 'linked/secret.txt' },
  { way: 'a linked file', path: 'secret-link.txt' },
  { way: 'a link to a file not created yet', path: 'dead-link.txt' },
  { way: 'a new file in a linked folder', path: 'linked/new/file.txt' },
])('does not leave the folder by $way', async ({ path }) => {
  write('out/secret.txt', 'secret');
  write('project-2/secret.txt', 'secret');
  symlinkSync(join(base, 'out'), join(folder, 'linked'), 'junction');
  symlinkSync(join(base, 'out/secret.txt'), join(folder, 'secret-link.txt'));
  symlinkSync(join(base, 'out/new.txt'), join(folder, 'dead-link.txt'));
  const asked = typeof path === 'string' ? path : path();

  const refused = {
    outcome: 'tool_error',
    text: 'The path leads out of the project folder.',
  };

  expect(await act('read_file', { path: asked })).toEqual(refused);
  expect(await act('add_file', { path: asked })).toEqual(refused);

  for (const replace of ['', 'secret']) {
    expect(
      await act('write_file', { path: asked, replace, text: 'changed' }),
    ).toEqual(refused);
  }

  expect(read('out/secret.txt')).toBe('secret');
  expect(read('project-2/secret.txt')).toBe('secret');
  expect(existsSync(join(base, 'out/new.txt'))).toBe(false);
  expect(existsSync(join(base, 'out/new'))).toBe(false);
});

// Catches: the search shows a file outside the folder or drowns in installed packages.
it.each([
  { pattern: '**/*.txt', paths: ['a.txt', 'docs/план.txt'] },
  { pattern: 'linked/*', paths: [] },
  { pattern: '*link.txt', paths: [] },
  { pattern: 'node_modules/**/*.txt', paths: [] },
  { pattern: 'env/lib/*', paths: [] },
  { pattern: '**/{*.md,*.txt,*n.*}', paths: ['a.txt', 'docs/план.txt'] },
  { pattern: '{docs,other}/*.{txt,md}', paths: ['docs/план.txt'] },
  { pattern: '../out/*', error: /relative to the project folder/ },
  { pattern: '{../out,docs}/*', error: /relative to the project folder/ },
  {
    pattern: () => `${join(base, 'out')}/*`,
    error: /relative to the project folder/,
  },
])('finds $paths by $pattern', async ({ pattern, paths, error }) => {
  write('out/secret.txt', 'word');

  for (const path of [
    'a.txt',
    'docs/план.txt',
    'node_modules/x/n.txt',
    'env/pyvenv.cfg',
    'env/lib/e.txt',
  ]) {
    write(`project/${path}`, `one\r\nthe word ${path}`);
  }

  symlinkSync(join(base, 'out'), join(folder, 'linked'), 'junction');
  symlinkSync(join(base, 'out/secret.txt'), join(folder, 'secret-link.txt'));
  const mask = typeof pattern === 'string' ? pattern : pattern();

  const answer = await act('find_files', { pattern: mask, text: 'word' });

  if (error) {
    expect(answer).toEqual({
      outcome: 'tool_error',
      text: expect.stringMatching(error),
    });
  } else {
    expect(answer).toEqual({
      outcome: 'success',
      value: {
        files: expect.toSatisfy(
          (files: { path: string }[]) =>
            files.length === paths.length &&
            paths.every((path) =>
              files.some(
                (file) =>
                  JSON.stringify(file) ===
                  JSON.stringify({
                    path,
                    match: { line: 2, text: `the word ${path}` },
                  }),
              ),
            ),
        ),
        incomplete: false,
      },
    });
  }
});

// Catches: an existing file is erased, the wrong place is changed, or a binary file is damaged by a text change.
it.each([
  {
    name: 'the only fragment, its signs taken literally',
    before: '\uFEFFцена 1\r\nконец\r\n',
    args: { replace: 'цена 1', text: "$& $' 2" },
    after: "\uFEFF$& $' 2\r\nконец\r\n",
  },
  {
    name: 'several lines with the line ends of the file',
    before: 'one\r\ntwo\r\nthree\r\n',
    args: { replace: 'one\ntwo', text: '1\n2\n2.5' },
    after: '1\r\n2\r\n2.5\r\nthree\r\n',
  },
  {
    name: 'a fragment that is gone',
    before: 'new text',
    args: { replace: 'old text', text: 'x' },
    after: 'new text',
    error: /does not hold the fragment/,
  },
  {
    name: 'a fragment that overlaps itself',
    before: 'aaa',
    args: { replace: 'aa', text: 'x' },
    after: 'aaa',
    error: /more than once/,
  },
  {
    name: 'a new file in the place of an existing one',
    before: 'old',
    args: { replace: '', text: 'x' },
    after: 'old',
    error: /already a file/,
  },
  {
    name: 'text in another encoding',
    before: Buffer.from([0xcf, 0xf0, 0x20, 0x31]),
    args: { replace: '1', text: '2' },
    after: Buffer.from([0xcf, 0xf0, 0x20, 0x31]),
    error: /not UTF-8 text/,
  },
])('writes $name', async ({ before, args, after, error }) => {
  const file = write('project/file.txt', before);

  const answer = await act('write_file', { path: 'file.txt', ...args });

  expect(readFileSync(file)).toEqual(Buffer.from(after));

  expect(answer).toEqual(
    error
      ? { outcome: 'tool_error', text: expect.stringMatching(error) }
      : {
          outcome: 'success',
          value: { path: 'file.txt', change: 'modified' },
        },
  );
});

it('creates a file with its missing folders', async () => {
  expect(
    await act('write_file', { path: 'a/b/new.txt', replace: '', text: 'text' }),
  ).toEqual({
    outcome: 'success',
    value: { path: 'a/b/new.txt', change: 'created' },
  });

  expect(read('project/a/b/new.txt')).toBe('text');
});

/** A program whose own child keeps working: it adds a mark to `ticks` every 50 ms. */
function writeProgramWithChild() {
  write(
    'project/child.cjs',
    `setInterval(() => require('fs').appendFileSync('ticks', '.'), 50);`,
  );

  write(
    'project/parent.cjs',
    `console.log('начало');
    require('child_process').spawn(process.execPath, ['child.cjs'], { stdio: 'inherit' });
    setInterval(() => {}, 1000);`,
  );

  return `"${process.execPath}" parent.cjs`;
}

async function expectChildStopped() {
  const ticks = read('project/ticks');
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(read('project/ticks')).toBe(ticks);
}

// Catches: a child of a stopped program works on, or what the program printed before its time ran out is lost.
it('stops the whole tree at the deadline and returns the output', async () => {
  const command = writeProgramWithChild();

  const answer = await act('run_program', { command }, { timeoutMs: 2500 });

  expect(answer).toEqual({
    outcome: 'tool_error',
    text: JSON.stringify({ exitCode: null, output: 'начало\n' }),
    timedOut: true,
  });

  await expectChildStopped();
});

it('stops the whole tree when nobody waits for the program', async () => {
  const command = writeProgramWithChild();
  const stop = new AbortController();
  const running = act('run_program', { command }, { signal: stop.signal });
  const ended = expect(running).rejects.toThrow('stopped by the employee');
  await vi.waitFor(() => expect(read('project/ticks')).not.toBe(''), 10_000);

  stop.abort(new Error('stopped by the employee'));

  await ended;
  await expectChildStopped();
});

// Catches: a failed program looks successful, or a command cut at its first line runs in part.
it.each([
  {
    name: 'exit 0',
    command: 'echo done',
    answer: {
      outcome: 'success',
      value: { exitCode: 0, output: expect.stringMatching(/^done\s*$/) },
    },
  },
  {
    name: 'exit 3',
    command: `"${process.execPath}" -e "console.error('нет'); process.exit(3)"`,
    answer: {
      outcome: 'tool_error',
      text: JSON.stringify({ exitCode: 3, output: 'нет\n' }),
    },
  },
  {
    name: 'two lines',
    command: 'echo 1\necho 2',
    answer: { outcome: 'tool_error', text: 'The command must be one line.' },
  },
])('answers a program with $name', async ({ command, answer }) => {
  expect(await act('run_program', { command })).toEqual(answer);
});

// Catches: Cyrillic letters of the Windows console turn into marks, also beside the UTF-8 output of another program, or
// the zero characters of a two-byte encoding make the server refuse the whole result.
it.each([
  { page: '866', bytes: [0x8f, 0xe0, 0xa8, 0xa2, 0xa5, 0xe2], text: 'Привет' },
  { page: '1251', bytes: [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2], text: 'Привет' },
  { page: '437', bytes: [0x41, 0x8f], text: 'A\uFFFD' },
  { page: '866', bytes: [0x41, 0, 0x42, 0], text: 'AB' },
])('reads the output in the code page $page', async ({ page, bytes, text }) => {
  const output = Buffer.concat([
    Buffer.from('файл\r\n'),
    Buffer.from(bytes),
    Buffer.from('\r\nend'),
  ]);

  expect(await readOutput(output, async () => page)).toBe(
    `файл\r\n${text}\r\nend`,
  );
});

/** Git with the settings of the test instead of the developer's own. */
function git(...args: string[]) {
  return execFileSync('git', args, {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).toString();
}

function startRepository() {
  vi.stubEnv(
    'GIT_CONFIG_GLOBAL',
    write(
      'employee.gitconfig',
      '[user]\nname = Anna\nemail = anna@example.org\n[core]\nautocrlf = false\n',
    ),
  );

  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_CONFIG_COUNT', '0');
  git('init', '-q');
}

// Catches: a path with Cyrillic letters or a space is distorted, starts from the repository, or a state is wrong.
it('lists the changes inside the folder of a larger repository', async () => {
  startRepository();
  folder = join(folder, 'мой проект');
  mkdirSync(folder);
  const inside = 'project/мой проект';

  for (const name of [
    'изменён.txt',
    'удалён.txt',
    'старое имя.txt',
    'cached.txt',
  ]) {
    write(`${inside}/${name}`, `${name}\n`.repeat(20));
  }

  write('project/above.txt', 'above');
  git('add', '-A', '..');
  git('commit', '-qm', 'first');
  write(`${inside}/изменён.txt`, 'new');
  write('project/above.txt', 'new');
  rmSync(join(folder, 'удалён.txt'));
  git('mv', 'старое имя.txt', 'новое имя.txt');
  git('rm', '-q', '--cached', 'cached.txt');
  write(`${inside}/новая папка/a b.txt`, '');
  mkdirSync(join(folder, 'nested'));
  execFileSync('git', ['init', '-q'], { cwd: join(folder, 'nested') });
  write(`${inside}/nested/file.txt`, '');

  const answer = await act('list_changes', {});

  if (answer.outcome !== 'success') throw new Error(JSON.stringify(answer));

  const { files, ...rest } = answer.value as { files: { path: string }[] };
  expect(rest).toEqual({ repository: true });
  expect(files).toHaveLength(5);

  expect(files).toEqual(
    expect.arrayContaining([
      { path: 'изменён.txt', status: 'modified' },
      { path: 'удалён.txt', status: 'deleted' },
      { path: 'новое имя.txt', status: 'renamed', from: 'старое имя.txt' },
      { path: 'cached.txt', status: 'modified' },
      { path: 'новая папка/a b.txt', status: 'added' },
    ]),
  );
});

it('shows a merge conflict as a changed file', async () => {
  startRepository();
  write('project/a.txt', 'base');
  git('add', '-A');
  git('commit', '-qm', 'first');
  git('checkout', '-qb', 'other');
  write('project/a.txt', 'theirs');
  git('commit', '-qam', 'theirs');
  git('checkout', '-q', '-');
  write('project/a.txt', 'ours');
  git('commit', '-qam', 'ours');
  expect(() => git('merge', 'other')).toThrow();

  const answer = await act('list_changes', {});

  expect(answer).toEqual({
    outcome: 'success',
    value: {
      repository: true,
      files: [{ path: 'a.txt', status: 'modified' }],
    },
  });
});

it('answers that a folder without git holds no repository', async () => {
  vi.stubEnv('GIT_CEILING_DIRECTORIES', base);

  expect(await act('list_changes', {})).toEqual({
    outcome: 'success',
    value: { repository: false },
  });
});

it('tells that git is not installed', async () => {
  vi.stubEnv('PATH', folder);

  expect(await act('list_changes', {})).toEqual({
    outcome: 'refused',
    reason: 'program_missing',
    detail: 'git',
  });
});

const SUMMARY = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'отчёт.pdf',
  mediaType: 'application/pdf',
  kind: 'pdf',
  size: 3,
};

// Catches: the employee does not learn why the file is not in the conversation.
it.each([
  {
    name: 'takes the file',
    reply: () => Response.json(SUMMARY, { status: 201 }),
    answer: { outcome: 'success', value: SUMMARY, fileId: SUMMARY.id },
  },
  {
    name: 'refuses its size',
    reply: () =>
      Response.json(
        {
          statusCode: 413,
          errorCode: 'FILE_TOO_LARGE',
          message: 'File too large',
          limitMb: 5,
        },
        { status: 413 },
      ),
    answer: {
      outcome: 'tool_error',
      text: 'The file is larger than 5 MB, the limit of a conversation file.',
    },
  },
])('adds a file when the server $name', async ({ reply, answer }) => {
  write('project/папка/отчёт.pdf', Buffer.from([0, 1, 255]));
  const sent: unknown[] = [];

  const added = await act(
    'add_file',
    { path: 'папка/отчёт.pdf' },
    {
      send: async (path, { body }) => {
        const file = (body as FormData).get('file') as File;
        sent.push([path, file.name, [...(await file.bytes())]]);
        return reply();
      },
    },
  );

  expect(sent).toEqual([['/api/files', 'отчёт.pdf', [0, 1, 255]]]);
  expect(added).toEqual(answer);
});
