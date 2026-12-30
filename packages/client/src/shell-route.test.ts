import { describe, expect, it } from 'vitest';

import {
  schedulePath,
  SCHEDULES_PATH,
  threadPath,
} from '@overture-os/contracts';

import { recordPath } from './message-path';
import {
  adminMemoryPath,
  adminNewPath,
  adminPath,
  adminRecordPath,
  adminRecordTabPath,
  memoryPath,
  parseShellRoute,
} from './shell-route';

describe('lib/shell-route', () => {
  it.each([
    { pathname: '/chat/abc', expected: { kind: 'chat', threadId: 'abc' } },
    // history-organisation: the archive screen, never a conversation with the id `archive`.
    { pathname: '/chat/archive', expected: { kind: 'archive' } },
    // attention-push DC-1: the notification centre.
    { pathname: '/notifications', expected: { kind: 'notifications' } },
    { pathname: '/chat/%E0', expected: { kind: 'chat', threadId: '%E0' } },
    { pathname: '/', expected: { kind: 'chat' } },
    { pathname: '/foo', expected: { kind: 'chat' } },
    { pathname: '/chat/a/b', expected: { kind: 'chat' } },
    { pathname: null, expected: { kind: 'chat' } },
    { pathname: '/account', expected: { kind: 'account' } },
    // A project address never opens a new chat outside the project.
    { pathname: '/projects', expected: { kind: 'projects' } },
    {
      pathname: '/projects/p1',
      expected: { kind: 'project', projectId: 'p1' },
    },
  ])(
    'shell routes parse into chat, archive, notifications, projects and «My access»: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it.each([
    { id: 'a/b', path: '/chat/a%2Fb' },
    { id: '%', path: '/chat/%25' },
  ])(
    'builds $path for thread id "$id" and parses it back to the same id',
    ({ id, path }) => {
      expect(threadPath(id)).toBe(path);
      expect(parseShellRoute(threadPath(id))).toEqual({
        kind: 'chat',
        threadId: id,
      });
    },
  );

  // KD-1: the user's library pages; `new/agent` is parsed before a record id, and a deep agent has no form (UXRD KD-1).
  const libraryList = { kind: 'library', page: { kind: 'list' } };
  it.each([
    { pathname: '/library', expected: libraryList },
    {
      pathname: '/library/r1',
      expected: { kind: 'library', page: { kind: 'record', id: 'r1' } },
    },
    {
      pathname: '/library/new/agent',
      expected: {
        kind: 'library',
        page: { kind: 'new', recordKind: 'agent' },
      },
    },
    { pathname: '/library/new/deep_agent', expected: libraryList },
    { pathname: '/library/new/other', expected: libraryList },
    // Self-learning ME-01: a deep agent's memory is parsed before a single record id, otherwise it opens the list.
    {
      pathname: '/library/abc/memory',
      expected: { kind: 'library', page: { kind: 'memory', id: 'abc' } },
    },
    {
      pathname: '/library/memory',
      expected: { kind: 'library', page: { kind: 'record', id: 'memory' } },
    },
  ])(
    'library addresses open the list, a record or a new record: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  // schedules design, pages section: the list and one schedule; a schedule address must never open a chat.
  it.each([
    { pathname: '/schedules', expected: { kind: 'schedules' } },
    {
      pathname: '/schedules/s1',
      expected: { kind: 'schedule', scheduleId: 's1' },
    },
  ])(
    'schedule addresses open the list or one schedule: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  // Catches: a document or a file page that opens the list, and an address that is no document read as one.
  it.each([
    { pathname: '/space', expected: { kind: 'space' } },
    {
      pathname: '/space/documents/7',
      expected: { kind: 'document', documentId: 7 },
    },
    { pathname: '/space/documents/plan', expected: { kind: 'space' } },
    {
      pathname: '/space/files/f1',
      expected: { kind: 'file', fileId: 'f1' },
    },
    { pathname: '/apps/a1', expected: { kind: 'app', appId: 'a1' } },
  ])(
    'the addresses of Space open the list or one item: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it('builds a schedule address that parses back to the same id', () => {
    expect(schedulePath('a/b')).toBe('/schedules/a%2Fb');
    expect(parseShellRoute(schedulePath('a/b'))).toEqual({
      kind: 'schedule',
      scheduleId: 'a/b',
    });
    expect(parseShellRoute(SCHEDULES_PATH)).toEqual({ kind: 'schedules' });
  });

  const usersList = { kind: 'admin', section: 'users', page: { kind: 'list' } };
  it.each([
    { pathname: '/admin', expected: usersList },
    {
      pathname: '/admin/users/u1',
      expected: {
        kind: 'admin',
        section: 'users',
        page: { kind: 'record', key: 'u1' },
      },
    },
    {
      pathname: '/admin/sign-in/new',
      expected: { kind: 'admin', section: 'sign-in', page: { kind: 'new' } },
    },
    {
      pathname: '/admin/register-server',
      expected: { kind: 'admin', section: 'servers', page: { kind: 'new' } },
    },
    {
      pathname: '/admin/servers/new',
      expected: {
        kind: 'admin',
        section: 'servers',
        page: { kind: 'record', key: 'new' },
      },
    },
    {
      pathname: '/admin/servers/my%20srv%2F1',
      expected: {
        kind: 'admin',
        section: 'servers',
        page: { kind: 'record', key: 'my srv/1' },
      },
    },
    {
      pathname: '/admin/roles/r1/models',
      expected: {
        kind: 'admin',
        section: 'roles',
        page: { kind: 'record', key: 'r1', tab: 'models' },
      },
    },
    {
      pathname: '/admin/servers/access',
      expected: {
        kind: 'admin',
        section: 'servers',
        page: { kind: 'record', key: 'access' },
      },
    },
    { pathname: '/admin/roles/r1/roles', expected: usersList },
    { pathname: '/admin/unknown', expected: usersList },
    { pathname: '/administrator', expected: { kind: 'chat' } },
  ])(
    'panel addresses: a record, its tab and a new-record address open their section and page, a tab of another section is unknown, /admin/servers/new is the server named new while /admin/register-server is the form, /admin and unknown addresses under it open «Users», keys are percent-decoded: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it('builds panel addresses that parse back to the same section and page', () => {
    expect(adminPath('roles')).toBe('/admin/roles');
    expect(adminRecordPath('servers', 'my srv/1')).toBe(
      '/admin/servers/my%20srv%2F1',
    );
    expect(parseShellRoute(adminRecordPath('servers', 'new'))).toEqual({
      kind: 'admin',
      section: 'servers',
      page: { kind: 'record', key: 'new' },
    });
    expect(adminNewPath('sign-in')).toBe('/admin/sign-in/new');
    expect(adminNewPath('servers')).toBe('/admin/register-server');
    expect(adminRecordTabPath('servers', 'a/b', 'access')).toBe(
      '/admin/servers/a%2Fb/access',
    );
  });

  // KD-1, DC-6: the panel's «Agents and deep agents» keeps its tab in the path, so a reload and «Back» return the
  // same tab; a memory address is parsed before a record id.
  const libraryTab = (tab: string) => ({
    kind: 'admin',
    section: 'library',
    page: { kind: 'list', tab },
  });
  it.each([
    { pathname: '/admin/library', expected: libraryTab('system') },
    { pathname: '/admin/library/plugins', expected: libraryTab('plugins') },
    // deep-agents DA-14: a new system record's address opens the new-record page, not a record keyed `new`.
    {
      pathname: '/admin/library/new/agent',
      expected: {
        kind: 'admin',
        section: 'library',
        page: { kind: 'new', recordKind: 'agent' },
      },
    },
    { pathname: '/admin/library/new/other', expected: usersList },
    // Self-learning ME-01: a deep agent's memory is parsed after the tabs, before a single record key.
    {
      pathname: '/admin/library/abc/memory',
      expected: {
        kind: 'admin',
        section: 'library',
        page: { kind: 'memory', key: 'abc' },
      },
    },
    {
      pathname: '/admin/library/memory',
      expected: {
        kind: 'admin',
        section: 'library',
        page: { kind: 'record', key: 'memory' },
      },
    },
  ])(
    'panel library addresses open a tab, a memory or a record: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it('encodes a record id and a tab into an address that parses back to the same page', () => {
    expect(recordPath('a/b')).toBe('/library/a%2Fb');
    expect(parseShellRoute(recordPath('a/b'))).toEqual({
      kind: 'library',
      page: { kind: 'record', id: 'a/b' },
    });
    expect(memoryPath('a/b')).toBe('/library/a%2Fb/memory');
    expect(adminMemoryPath('a/b')).toBe('/admin/library/a%2Fb/memory');
  });
});
