import { describe, expect, it } from 'vitest';
import {
  adminMemoryPath,
  adminNewPath,
  adminPath,
  adminRecordPath,
  adminRecordTabPath,
  agentPath,
  memoryPath,
  notificationsPath,
  parseShellRoute,
  recordPath,
  schedulePath,
  schedulesPath,
  threadPath,
} from './shell-route';

describe('lib/shell-route', () => {
  it.each([
    { pathname: '/chat/abc', expected: { kind: 'chat', threadId: 'abc' } },
    // history-organisation: the archive screen, never a conversation with the id `archive`.
    { pathname: '/chat/archive', expected: { kind: 'archive' } },
    // attention-push DC-1: the notification centre.
    { pathname: '/notifications', expected: { kind: 'notifications' } },
    { pathname: '/chat/a%2Fb', expected: { kind: 'chat', threadId: 'a/b' } },
    { pathname: '/chat/%E0', expected: { kind: 'chat', threadId: '%E0' } },
    { pathname: '/', expected: { kind: 'chat' } },
    { pathname: '/foo', expected: { kind: 'chat' } },
    { pathname: '/chat/', expected: { kind: 'chat' } },
    { pathname: '/chat/a/b', expected: { kind: 'chat' } },
    { pathname: null, expected: { kind: 'chat' } },
    { pathname: '/agents', expected: { kind: 'agents' } },
    { pathname: '/agents/a1', expected: { kind: 'agent', agentId: 'a1' } },
    { pathname: '/agents/a%2F1', expected: { kind: 'agent', agentId: 'a/1' } },
    { pathname: '/agents/a1/x', expected: { kind: 'chat' } },
    // deep-agents DA-04: the tab «Tasks» lives in the address and is parsed before a single agent id.
    {
      pathname: '/agents/a1/tasks',
      expected: { kind: 'agent', agentId: 'a1', tab: 'tasks' },
    },
    {
      pathname: '/agents/a%2F1/tasks',
      expected: { kind: 'agent', agentId: 'a/1', tab: 'tasks' },
    },
    {
      pathname: '/agents/tasks',
      expected: { kind: 'agent', agentId: 'tasks' },
    },
    { pathname: '/agents/a1/tasks/x', expected: { kind: 'chat' } },
    { pathname: '/agents/a/b', expected: { kind: 'chat' } },
    { pathname: '/agents/', expected: { kind: 'chat' } },
    { pathname: '/account', expected: { kind: 'account' } },
    { pathname: '/account/x', expected: { kind: 'chat' } },
  ])(
    'shell routes parse into chat, agents list, agent pages and «My access»: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it.each([
    { id: 'abc', path: '/chat/abc' },
    { id: 'a/b', path: '/chat/a%2Fb' },
    {
      id: 'с пробелом',
      path: '/chat/%D1%81%20%D0%BF%D1%80%D0%BE%D0%B1%D0%B5%D0%BB%D0%BE%D0%BC',
    },
    { id: '%', path: '/chat/%25' },
    { id: '?#&', path: '/chat/%3F%23%26' },
    {
      id: '0b6f3c2e-8f4a-4d1b-9c7e-2a5d6e8f1b3c',
      path: '/chat/0b6f3c2e-8f4a-4d1b-9c7e-2a5d6e8f1b3c',
    },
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

  it.each([
    { id: 'a1', path: '/agents/a1' },
    { id: 'a/b', path: '/agents/a%2Fb' },
  ])(
    'builds $path for agent id "$id" and parses it back to the same id',
    ({ id, path }) => {
      expect(agentPath(id)).toBe(path);
      expect(parseShellRoute(agentPath(id))).toEqual({
        kind: 'agent',
        agentId: id,
      });
      expect(parseShellRoute(agentPath(id, 'tasks'))).toEqual({
        kind: 'agent',
        agentId: id,
        tab: 'tasks',
      });
    },
  );

  // KD-1: the employee's library pages; `new/agent` is parsed before a record id, and a deep agent has no form (UXRD KD-1).
  const libraryList = { kind: 'library', page: { kind: 'list' } };
  it.each([
    { pathname: '/library', expected: libraryList },
    {
      pathname: '/library/r1',
      expected: { kind: 'library', page: { kind: 'record', id: 'r1' } },
    },
    {
      pathname: '/library/r%2F1',
      expected: { kind: 'library', page: { kind: 'record', id: 'r/1' } },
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
      pathname: '/library/a%2Fb/memory',
      expected: { kind: 'library', page: { kind: 'memory', id: 'a/b' } },
    },
    {
      pathname: '/library/memory',
      expected: { kind: 'library', page: { kind: 'record', id: 'memory' } },
    },
    { pathname: '/library/abc/memory/x', expected: libraryList },
    { pathname: '/library/abc/memory/', expected: libraryList },
    { pathname: '/library/', expected: libraryList },
    { pathname: '/libraryx', expected: { kind: 'chat' } },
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
    {
      pathname: '/schedules/s%2F1',
      expected: { kind: 'schedule', scheduleId: 's/1' },
    },
    { pathname: '/schedules/', expected: { kind: 'schedules' } },
    { pathname: '/schedules/s1/x', expected: { kind: 'schedules' } },
    { pathname: '/schedulesx', expected: { kind: 'chat' } },
  ])(
    'schedule addresses open the list or one schedule: $pathname',
    ({ pathname, expected }) => {
      expect(parseShellRoute(pathname)).toEqual(expected);
    },
  );

  it('builds the notification centre address that parses back to its screen', () => {
    expect(notificationsPath()).toBe('/notifications');
    expect(parseShellRoute(notificationsPath())).toEqual({
      kind: 'notifications',
    });
  });

  it('builds a schedule address that parses back to the same id', () => {
    expect(schedulePath('a/b')).toBe('/schedules/a%2Fb');
    expect(parseShellRoute(schedulePath('a/b'))).toEqual({
      kind: 'schedule',
      scheduleId: 'a/b',
    });
    expect(parseShellRoute(schedulesPath())).toEqual({ kind: 'schedules' });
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
      pathname: '/admin/users/u1/roles',
      expected: {
        kind: 'admin',
        section: 'users',
        page: { kind: 'record', key: 'u1', tab: 'roles' },
      },
    },
    {
      pathname: '/admin/servers/my%20srv%2F1/access',
      expected: {
        kind: 'admin',
        section: 'servers',
        page: { kind: 'record', key: 'my srv/1', tab: 'access' },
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
    { pathname: '/admin/sign-in/p1/models', expected: usersList },
    { pathname: '/admin/models/x', expected: usersList },
    { pathname: '/admin/users/a/b', expected: usersList },
    { pathname: '/admin/unknown', expected: usersList },
    { pathname: '/administrator', expected: { kind: 'chat' } },
  ])(
    'panel addresses: a record, its tab and a new-record address open their section and page, a tab of another section is unknown, /admin/servers/new is the server named new while /admin/register-server is the form, /admin and unknown addresses under it open «Employees», keys are percent-decoded: $pathname',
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
    {
      pathname: '/admin/library/r%2F1',
      expected: {
        kind: 'admin',
        section: 'library',
        page: { kind: 'record', key: 'r/1' },
      },
    },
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
      pathname: '/admin/library/a%2Fb/memory',
      expected: {
        kind: 'admin',
        section: 'library',
        page: { kind: 'memory', key: 'a/b' },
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
    { pathname: '/admin/library/abc/memory/x', expected: usersList },
    { pathname: '/admin/library/abc/memory/', expected: usersList },
    { pathname: '/admin/users/abc/memory', expected: usersList },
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
