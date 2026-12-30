import { expect, it } from 'vitest';

import {
  createShellStatusStore,
  NEW_THREAD_TARGET,
  projectPath,
  projectTarget,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';

import {
  activeAddress,
  createWindowTabs,
  followConversations,
  opensInTab,
  type WindowTabs,
} from './window-tabs';

const A = threadPath('a');
const B = threadPath('b');
const PROJECT = projectPath('p');

const keyOf = (tabs: WindowTabs, address: string): string => {
  const tab = tabs.getState().tabs.find((each) => each.address === address);
  if (tab === undefined) throw new Error(`No tab at ${address}`);
  return tab.key;
};

type Status = ReturnType<typeof createShellStatusStore>;

// Catches: a conversation open twice, a first message whose tab stays an empty chat, a tab of a deleted conversation,
// a second tab of one section, a tab lost when its address is replaced.
it.each<{
  name: string;
  act: (tabs: WindowTabs, status: Status) => void;
  opened: string[];
  active: string;
}>([
  {
    name: 'an open path takes the new query and anchor and gets no second tab',
    act: (tabs) => {
      tabs.open(A);
      tabs.open(B);
      tabs.open(`${A}?m=5#today`);
    },
    opened: ['/', `${A}?m=5#today`, B],
    active: `${A}?m=5#today`,
  },
  {
    name: 'a page replaced by its list, open in another tab, closes',
    act: (tabs) => {
      tabs.open('/schedules');
      tabs.open(A);
      tabs.open('/schedules/s1');
      tabs.move(keyOf(tabs, '/schedules/s1'), '/schedules');
    },
    opened: ['/', '/schedules', A],
    active: '/schedules',
  },
  {
    name: 'closing the tab on view selects its right neighbour',
    act: (tabs) => {
      tabs.open(A);
      tabs.open(B);
      tabs.select(keyOf(tabs, A));
      tabs.close(keyOf(tabs, A));
    },
    opened: ['/', B],
    active: B,
  },
  {
    name: 'closing the only tab leaves a new chat',
    act: (tabs) => {
      tabs.move(keyOf(tabs, '/'), A);
      tabs.close(keyOf(tabs, A));
    },
    opened: ['/'],
    active: '/',
  },
  {
    name: 'a new chat left before its conversation was created gets its path',
    act: (tabs, status) => {
      tabs.open(B);
      status.getState().setStartedFrom('a', NEW_THREAD_TARGET);
    },
    opened: [A, B],
    active: B,
  },
  {
    name: 'a conversation started on a project page takes its tab and leaves the new chat alone',
    act: (tabs, status) => {
      tabs.open(PROJECT);
      tabs.open(B);
      status.getState().setStartedFrom('a', projectTarget('p'));
    },
    opened: ['/', A, B],
    active: B,
  },
  {
    name: 'a first message refused on a project page gives the tab back to the project',
    act: (tabs, status) => {
      tabs.open(A);
      status.getState().setHistory('a', 'ready');
      tabs.open(B);
      status.getState().setNewThreadSendFailure({
        target: projectTarget('p'),
        threadId: 'a',
        text: 'Budget',
        files: [],
        uploadFailed: false,
        sendKey: 'k1',
        cause: null,
        context: { where: 'first_message' },
      });
      status.getState().forgetThread('a');
    },
    opened: ['/', PROJECT, B],
    active: B,
  },
  {
    name: 'a conversation read from the server leaves the new chat alone',
    act: (tabs, status) => {
      tabs.open(B);
      status.getState().setHistory('b', 'loading');
      status.getState().setHistory('b', 'ready');
    },
    opened: ['/', B],
    active: B,
  },
  {
    name: 'a refused first message closes its tab when a new chat is open',
    act: (tabs, status) => {
      tabs.move(keyOf(tabs, '/'), A);
      status.getState().setHistory('a', 'ready');
      tabs.open('/');
      status.getState().forgetThread('a');
    },
    opened: ['/'],
    active: '/',
  },
  {
    name: 'the tab on view leaves the conversation whose first message did not go',
    act: (tabs, status) => {
      tabs.move(keyOf(tabs, '/'), A);
      status.getState().setHistory('a', 'ready');
      tabs.open(B);
      tabs.open(A);
      status.getState().setNewThreadSendFailure({
        target: NEW_THREAD_TARGET,
        threadId: 'a',
        text: 'Budget',
        files: [],
        uploadFailed: false,
        sendKey: 'k1',
        cause: null,
        context: { where: 'first_message' },
      });
    },
    opened: ['/', B],
    active: '/',
  },
])('$name', ({ act, opened, active }) => {
  const tabs = createWindowTabs();
  const status = createShellStatusStore();
  followConversations(tabs, status);

  act(tabs, status);

  expect(tabs.getState().tabs.map(({ address }) => address)).toEqual(opened);
  expect(activeAddress(tabs.getState())).toBe(active);
});

// Catches: a section thrown out to the browser, or the admin panel and an unknown address opened as a tab.
it.each([
  { address: '/', inTab: true },
  { address: A, inTab: true },
  { address: '/schedules', inTab: true },
  { address: '/schedules/s1?from=list#history', inTab: true },
  { address: '/admin/users', inTab: false },
  { address: '/unknown', inTab: false },
])('$address opens in a tab: $inTab', ({ address, inTab }) => {
  expect(opensInTab(address)).toBe(inTab);
});
