import { describe, expect, it } from 'vitest';
import {
  besideTabOf,
  createPanelStore,
  panelStorageKey,
  tabKey,
  type PanelStore,
  type PanelTab,
} from '@overture-os/client';

const A = 'thread-a';
const B = 'thread-b';
const DOC_1: PanelTab = {
  kind: 'document',
  threadId: A,
  documentId: 1,
  name: 'Plan',
};
const DOC_2: PanelTab = {
  kind: 'document',
  threadId: A,
  documentId: 2,
  name: 'Notes',
};
const BESIDE_1: PanelTab = { kind: 'beside', threadId: 'thread-c' };
const BESIDE_2: PanelTab = { kind: 'beside', threadId: 'thread-d' };

const AGENT_1: PanelTab = { kind: 'agent', agentId: 'a1', name: 'Research' };
const AGENT_2: PanelTab = { kind: 'agent', agentId: 'a2', name: 'Log reader' };

const noLog = { warn: () => undefined };
const storage = () => window.localStorage;

/** A fresh store, as after a reload, with conversation A on screen. */
const storeOnA = (): PanelStore => storeOnThread(A);

function storeOnThread(threadId: string): PanelStore {
  const store = createPanelStore({ logger: noLog, storage });
  store.showThread(threadId, 'item-a');
  return store;
}

type Panel = { tabs: string[]; selected: string | null; open: boolean };

const panelOf = (store: PanelStore): Panel => {
  const { tabs, selected, open } = store.getState();
  return { tabs: tabs.map(tabKey), selected, open };
};

// FR-06, FR-07, FR-08 (AC-04.3, AC-07.2, AC-07.3, AC-06.2, AC-06.3, AC-08.1 – AC-08.3), Invariants 2–4: catches a
// duplicate tab, tabs lost after a reload and tabs leaking between conversations.
describe('panel store', () => {
  it.each<{
    name: string;
    act: (store: PanelStore) => PanelStore;
    panel: Panel;
  }>([
    {
      name: 'open of a tab already there selects it and adds no second one',
      act: (store) => {
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.open(A, DOC_1);
        return store;
      },
      panel: {
        tabs: ['document:thread-a:1', 'document:thread-a:2'],
        selected: 'document:thread-a:1',
        open: true,
      },
    },
    {
      // design-beside.md AC-13.1, AC-07.1: one beside tab, replaced in place, its conversation kept through a reload.
      name: 'a conversation view opened again changes its params in place and keeps them through a reload',
      act: (store) => {
        store.open(A, BESIDE_1);
        store.open(A, DOC_1);
        store.open(A, BESIDE_2);
        const reloaded = storeOnA();
        expect(besideTabOf(reloaded.getState())).toEqual(BESIDE_2);
        return reloaded;
      },
      panel: {
        tabs: ['beside', 'document:thread-a:1'],
        selected: 'beside',
        open: true,
      },
    },
    {
      name: 'each agent has one tab beside the conversation beside, kept through a reload',
      act: (store) => {
        store.open(A, BESIDE_1);
        store.open(A, AGENT_1);
        store.open(A, AGENT_2);
        store.open(A, AGENT_1);
        const reloaded = storeOnA();
        expect(reloaded.getState().tabs).toEqual([BESIDE_1, AGENT_1, AGENT_2]);
        return reloaded;
      },
      panel: {
        tabs: ['beside', 'agent:a1', 'agent:a2'],
        selected: 'agent:a1',
        open: true,
      },
    },
    {
      name: 'close of the selected tab selects its right neighbour',
      act: (store) => {
        store.open(A, { kind: 'schema' });
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.select('document:thread-a:1');
        store.close('document:thread-a:1');
        return store;
      },
      panel: {
        tabs: ['schema', 'document:thread-a:2'],
        selected: 'document:thread-a:2',
        open: true,
      },
    },
    {
      name: 'close of the selected last tab in the row selects its left neighbour',
      act: (store) => {
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.close('document:thread-a:2');
        return store;
      },
      panel: {
        tabs: ['document:thread-a:1'],
        selected: 'document:thread-a:1',
        open: true,
      },
    },
    {
      // Red when closing the last tab hides the panel or selects nothing.
      name: 'close of the only tab selects Overview and keeps the panel open',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:thread-a:1');
        return store;
      },
      panel: { tabs: [], selected: null, open: true },
    },
    {
      name: 'toggle hides the panel and keeps the tabs',
      act: (store) => {
        store.open(A, DOC_1);
        store.toggle();
        return store;
      },
      panel: {
        tabs: ['document:thread-a:1'],
        selected: 'document:thread-a:1',
        open: false,
      },
    },
    {
      name: 'tabs of A are not shown in B and come back on A',
      act: (store) => {
        store.open(A, DOC_1);
        store.showThread(B, 'item-b');
        expect(panelOf(store)).toEqual({
          tabs: [],
          selected: null,
          open: false,
        });
        store.showThread(A, 'item-a');
        return store;
      },
      panel: {
        tabs: ['document:thread-a:1'],
        selected: 'document:thread-a:1',
        open: true,
      },
    },
    {
      name: 'the saved value outlives a new store (a reload), hidden panel included',
      act: (store) => {
        store.open(A, { kind: 'schema' });
        store.open(A, DOC_1);
        store.select('schema');
        store.toggle();
        return storeOnA();
      },
      panel: {
        tabs: ['schema', 'document:thread-a:1'],
        selected: 'schema',
        open: false,
      },
    },
    {
      name: 'a value that does not parse reads as an empty panel',
      act: () => {
        window.localStorage.setItem(
          panelStorageKey(A),
          '{"tabs":[{"kind":"nope"}],"selected":null,"open":true}',
        );
        return storeOnA();
      },
      panel: { tabs: [], selected: null, open: false },
    },
    {
      // Overview chosen with tabs open, then a reload: red when it falls to the first tab instead of Overview.
      name: 'a saved Overview with tabs open reads as Overview after a reload',
      act: () => {
        window.localStorage.setItem(
          panelStorageKey(A),
          '{"tabs":[{"kind":"schema"},{"kind":"files"}],"selected":null,"open":true}',
        );
        return storeOnA();
      },
      panel: { tabs: ['schema', 'files'], selected: null, open: true },
    },
    {
      name: 'a conversation started on `/` keeps its tabs under the id it gets',
      act: () => {
        const store = createPanelStore({ logger: noLog, storage });
        store.showThread(null, 'item-new');
        store.open(null, { kind: 'schema' });
        store.showThread(A, 'item-new');
        return storeOnA();
      },
      panel: { tabs: ['schema'], selected: 'schema', open: true },
    },
    {
      name: 'open for a conversation not on screen changes only its saved value',
      act: (store) => {
        store.open(B, { kind: 'run' });
        expect(panelOf(store)).toEqual({
          tabs: [],
          selected: null,
          open: false,
        });
        store.showThread(B, 'item-b');
        return store;
      },
      panel: { tabs: ['run'], selected: 'run', open: true },
    },
    // Alt+[ / Alt+] go round the row through Overview. Red when the round skips Overview or is not closed.
    {
      name: 'the next tab after the last one is Overview, and after Overview the first',
      act: (store) => {
        store.open(A, { kind: 'schema' });
        store.open(A, DOC_1);
        store.selectAdjacent(1);
        expect(store.getState().selected).toBeNull();
        store.selectAdjacent(1);
        return store;
      },
      panel: {
        tabs: ['schema', 'document:thread-a:1'],
        selected: 'schema',
        open: true,
      },
    },
    {
      name: 'the previous tab before the first one is Overview, and a hidden panel shows',
      act: (store) => {
        store.open(A, { kind: 'schema' });
        store.open(A, DOC_1);
        store.select('schema');
        store.toggle();
        store.selectAdjacent(-1);
        return store;
      },
      panel: {
        tabs: ['schema', 'document:thread-a:1'],
        selected: null,
        open: true,
      },
    },
    // «Reopen closed tab»: red when a closed tab is lost, duplicated, leaks into another conversation or an open tab has its params swapped.
    {
      name: 'reopen brings the closed tabs back, the last closed first',
      act: (store) => {
        store.open(A, { kind: 'schema' });
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.close('document:thread-a:1');
        store.close('document:thread-a:2');
        store.reopenClosed();
        store.reopenClosed();
        expect(store.hasClosedTab()).toBe(false);
        return store;
      },
      panel: {
        tabs: ['schema', 'document:thread-a:2', 'document:thread-a:1'],
        selected: 'document:thread-a:1',
        open: true,
      },
    },
    {
      name: 'reopen of a tab open again selects it and adds no second one',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:thread-a:1');
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.reopenClosed();
        return store;
      },
      panel: {
        tabs: ['document:thread-a:1', 'document:thread-a:2'],
        selected: 'document:thread-a:1',
        open: true,
      },
    },
    {
      name: 'reopen of a closed beside conversation keeps the one opened since',
      act: (store) => {
        store.open(A, BESIDE_1);
        store.close('beside');
        store.open(A, BESIDE_2);
        store.open(A, DOC_1);
        store.reopenClosed();
        expect(besideTabOf(store.getState())).toEqual(BESIDE_2);
        return store;
      },
      panel: {
        tabs: ['beside', 'document:thread-a:1'],
        selected: 'beside',
        open: true,
      },
    },
    {
      name: 'closed tabs of A are not reopened in B',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:thread-a:1');
        store.showThread(B, 'item-b');
        expect(store.hasClosedTab()).toBe(false);
        store.reopenClosed();
        store.showThread(A, 'item-a');
        expect(store.hasClosedTab()).toBe(true);
        return store;
      },
      panel: { tabs: [], selected: null, open: true },
    },
    {
      name: 'without tabs the next tab shows a hidden panel on Overview',
      act: (store) => {
        store.selectAdjacent(1);
        return store;
      },
      panel: { tabs: [], selected: null, open: true },
    },
  ])('$name', ({ act, panel }) => {
    expect(panelOf(act(storeOnA()))).toEqual(panel);
  });
});

// Catches: tabs written past the given storage, where the next employee of the same window would read them.
it('keeps the tabs only in the storage it was given', () => {
  const saved = new Map<string, string>();
  const store = createPanelStore({
    logger: noLog,
    storage: () => ({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    }),
  });
  store.showThread('private', 'item');
  store.open('private', DOC_1);

  store.showThread(B, 'other');
  store.showThread('private', 'item');
  expect(panelOf(store).tabs).toEqual(['document:thread-a:1']);
  expect(panelOf(storeOnThread('private')).tabs).toEqual([]);
});
