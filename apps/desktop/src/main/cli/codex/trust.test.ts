import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Settings } from './protocol';
import { trustPlaces, trustSettings, type TrustSettings } from './trust';

let base: string;
const at = (...parts: string[]) => join(base, ...parts);

/** A repository `main` with a worktree `tree`. */
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'codex-trust-')));
  mkdirSync(at('main', '.git', 'worktrees', 'tree'), { recursive: true });
  mkdirSync(at('main', 'src'));
  mkdirSync(at('tree', 'src'), { recursive: true });
  writeFileSync(
    at('tree', '.git'),
    `gitdir: ${at('main', '.git', 'worktrees', 'tree')}\n`,
  );
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const writes: Settings = { sandbox_mode: 'workspace-write' };

// Catches: Codex writes trust down by itself, also for a path not written as the system writes it, or an undecided folder gets more than the user allowed.
it.each<{
  name: string;
  folder: string[];
  settings: Settings;
  decided?: { path: string[]; level: string };
  given: 'nothing' | Omit<TrustSettings, 'projects'>;
}>([
  {
    name: 'no decision, writing allowed',
    folder: ['main'],
    settings: writes,
    given: { approvalPolicy: 'on-request' },
  },
  {
    name: 'no decision, writing allowed by a permission profile and an own policy',
    folder: ['main'],
    settings: { default_permissions: ':workspace', approval_policy: 'never' },
    given: {},
  },
  {
    name: 'no decision, reading only',
    folder: ['main'],
    settings: { sandbox_mode: 'read-only' },
    given: 'nothing',
  },
  {
    name: 'no decision and no sandbox set',
    folder: ['main'],
    settings: { approval_policy: 'never' },
    given: 'nothing',
  },
  {
    name: 'a decision about the root of the repository',
    folder: ['main', 'src'],
    settings: writes,
    decided: { path: ['main'], level: 'trusted' },
    given: 'nothing',
  },
  {
    name: 'a decision about the main repository of a worktree',
    folder: ['tree', 'src'],
    settings: writes,
    decided: { path: ['main'], level: 'untrusted' },
    given: 'nothing',
  },
  {
    name: 'a decision about a worktree itself',
    folder: ['tree'],
    settings: writes,
    decided: { path: ['tree'], level: 'trusted' },
    given: 'nothing',
  },
  {
    name: 'a decision about the root of a worktree, for its subfolder',
    folder: ['tree', 'src'],
    settings: writes,
    decided: { path: ['tree'], level: 'trusted' },
    given: { approvalPolicy: 'on-request' },
  },
  {
    name: 'a decision only about the folder above the repository',
    folder: ['main'],
    settings: writes,
    decided: { path: [], level: 'trusted' },
    given: { approvalPolicy: 'on-request' },
  },
])('$name', async ({ folder, settings, decided, given }) => {
  const chosen = at(...folder);
  const projects = decided && {
    [at(...decided.path)]: { trust_level: decided.level },
  };
  expect(
    trustSettings({ ...settings, projects }, await trustPlaces(chosen + sep)),
  ).toEqual(
    given === 'nothing'
      ? {}
      : { projects: { [chosen]: { trust_level: 'untrusted' } }, ...given },
  );
});
