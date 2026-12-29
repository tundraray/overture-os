import { expect, it } from 'vitest';
import { createShellStatusStore, threadPath } from '@overture-os/client';
import {
  activeAddress,
  createWindowTabs,
  followConversations,
  type WindowTabs,
} from './window-tabs';

const A = threadPath('a');
const B = threadPath('b');

const keyOf = (tabs: WindowTabs, address: string): string => {
  const tab = tabs.getState().tabs.find((each) => each.address === address);
  if (tab === undefined) throw new Error(`No tab at ${address}`);
  return tab.key;
};

type Status = ReturnType<typeof createShellStatusStore>;

// Catches: a conversation open twice, a first message whose tab stays an empty chat, a tab of a deleted conversation.
it.each<{
  name: string;
  act: (tabs: WindowTabs, status: Status) => void;
  opened: string[];
  active: string;
}>([
  {
    name: 'an open path takes the new query and gets no second tab',
    act: (tabs) => {
      tabs.open(A);
      tabs.open(B);
      tabs.open(`${A}?m=5`);
    },
    opened: ['/', `${A}?m=5`, B],
    active: `${A}?m=5`,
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
      status.getState().setHistory('a', 'ready');
    },
    opened: [A, B],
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
