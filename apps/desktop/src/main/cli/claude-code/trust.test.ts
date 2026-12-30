import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { settingSources } from './trust';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'trust-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const folder = (...parts: string[]) => {
  const path = join(root, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
};
const git = (at: string, ...args: string[]) =>
  execFileSync('git', [
    '-C',
    at,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    ...args,
  ]);

const above = folder('above');
const plain = folder('above', 'plain');
const repository = folder('above', 'repository');
const inside = folder('above', 'repository', 'inside');
git(repository, 'init', '-q');
git(repository, 'commit', '-q', '--allow-empty', '-m', 'First');
const worktree = join(root, 'worktree');
git(repository, 'worktree', 'add', '-q', worktree);
/** Points at the data of the real worktree, which names another folder. */
const forged = folder('forged');
writeFileSync(
  join(forged, '.git'),
  `gitdir: ${join(repository, '.git', 'worktrees', 'worktree')}\n`,
);

/** As the program writes a path. */
const key = (path: string) => path.replaceAll('\\', '/');

it.each([
  { name: 'nothing', at: repository, trusted: [], isTrusted: false },
  {
    name: 'the repository',
    at: repository,
    trusted: [repository],
    isTrusted: true,
  },
  {
    name: 'the repository, from inside',
    at: inside,
    trusted: [repository],
    isTrusted: true,
  },
  {
    name: 'only the folder inside',
    at: inside,
    trusted: [inside],
    isTrusted: false,
  },
  {
    name: 'only above the repository',
    at: repository,
    trusted: [above],
    isTrusted: false,
  },
  {
    name: 'the repository of a worktree',
    at: worktree,
    trusted: [repository],
    isTrusted: true,
  },
  {
    name: 'only the worktree',
    at: worktree,
    trusted: [worktree],
    isTrusted: false,
  },
  {
    name: 'a repository that does not know the folder',
    at: forged,
    trusted: [repository],
    isTrusted: false,
  },
  {
    name: 'above a folder outside git',
    at: plain,
    trusted: [above],
    isTrusted: true,
  },
])('trusts by the mark on: $name', async ({ at, trusted, isTrusted }) => {
  const projects = Object.fromEntries(
    trusted.map((path) => [key(path), { hasTrustDialogAccepted: true }]),
  );
  writeFileSync(join(root, '.claude.json'), JSON.stringify({ projects }));
  expect(await settingSources(at, { CLAUDE_CONFIG_DIR: root })).toEqual(
    isTrusted ? ['user', 'project', 'local'] : ['user'],
  );
});
