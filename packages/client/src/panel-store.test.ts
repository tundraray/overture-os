import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';

import { currentUser } from '@overture-os/contracts/testing';

import { NEW_THREAD_TARGET } from './composer-seed';
import type { CurrentUserState } from './current-user';
import { projectTarget } from './new-chat-target';
import {
  besideTabOf,
  createPanelStore,
  panelStorageKey,
  screenOf,
  tabKey,
  type PanelStore,
  type PanelTab,
} from './panel-store';

const A = 'thread-a';
const B = 'thread-b';
const PROJECT = projectTarget('p1');
const DOC_1: PanelTab = {
  kind: 'document',
  documentId: 1,
  name: 'Plan',
};
const DOC_2: PanelTab = {
  kind: 'document',
  documentId: 2,
  name: 'Notes',
};
const BESIDE_1: PanelTab = { kind: 'beside', threadId: 'thread-c' };
const BESIDE_2: PanelTab = { kind: 'beside', threadId: 'thread-d' };

const AGENT_1: PanelTab = { kind: 'agent', agentId: 'a1', name: 'Research' };
const AGENT_2: PanelTab = { kind: 'agent', agentId: 'a2', name: 'Log reader' };

const noLog = { warn: () => undefined };
const saved = new Map<string, string>();
const storage = () => ({
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
});
beforeEach(() => saved.clear());

const ANNA = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c61';
const BORIS = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c62';
const newStore = (userId = ANNA): PanelStore =>
  createPanelStore({
    logger: noLog,
    storage,
    currentUser: createStore<CurrentUserState>(() => ({
      user: currentUser({ id: userId }),
    })),
  });

/** A fresh store, as after a reload, with conversation A on screen. */
const storeOnA = (): PanelStore => storeOnThread(A);

function storeOnThread(threadId: string): PanelStore {
  const store = newStore();
  store.show(threadId);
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
        tabs: ['document:1', 'document:2'],
        selected: 'document:1',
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
        tabs: ['beside', 'document:1'],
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
        store.select('document:1');
        store.close('document:1');
        return store;
      },
      panel: {
        tabs: ['schema', 'document:2'],
        selected: 'document:2',
        open: true,
      },
    },
    {
      name: 'close of the selected last tab in the row selects its left neighbour',
      act: (store) => {
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.close('document:2');
        return store;
      },
      panel: {
        tabs: ['document:1'],
        selected: 'document:1',
        open: true,
      },
    },
    {
      // Red when closing the last tab hides the panel or selects nothing.
      name: 'close of the only tab selects Overview and keeps the panel open',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:1');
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
        tabs: ['document:1'],
        selected: 'document:1',
        open: false,
      },
    },
    {
      name: 'tabs of A are not shown in B and come back on A',
      act: (store) => {
        store.open(A, DOC_1);
        store.show(B);
        expect(panelOf(store)).toEqual({
          tabs: [],
          selected: null,
          open: false,
        });
        store.show(A);
        return store;
      },
      panel: {
        tabs: ['document:1'],
        selected: 'document:1',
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
        tabs: ['schema', 'document:1'],
        selected: 'schema',
        open: false,
      },
    },
    {
      name: 'a value that does not parse reads as an empty panel',
      act: () => {
        saved.set(
          panelStorageKey(ANNA, A),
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
        saved.set(
          panelStorageKey(ANNA, A),
          '{"tabs":[{"kind":"schema"},{"kind":"files"}],"selected":null,"open":true}',
        );
        return storeOnA();
      },
      panel: { tabs: ['schema', 'files'], selected: null, open: true },
    },
    {
      name: 'a conversation started on a project page takes its tabs, and the page starts empty again',
      act: () => {
        const store = newStore();
        store.show(PROJECT);
        store.open(null, DOC_1);
        store.move(PROJECT, A);
        store.show(PROJECT);
        expect(store.getState().tabs).toEqual([]);
        return storeOnA();
      },
      panel: { tabs: ['document:1'], selected: 'document:1', open: true },
    },
    {
      name: 'tabs come back to the project page when its first message did not go',
      act: () => {
        const store = newStore();
        store.show(PROJECT);
        store.open(null, DOC_1);
        store.move(PROJECT, A);
        store.move(A, PROJECT);
        expect(store.getState().threadId).toBeNull();
        return store;
      },
      panel: { tabs: ['document:1'], selected: 'document:1', open: true },
    },
    {
      // Two messages sent before the conversation exists move the tabs twice, and a tab opens before the refusal.
      name: 'tabs moved twice and one opened meanwhile all come back to the project page',
      act: () => {
        const store = newStore();
        store.show(PROJECT);
        store.open(null, DOC_1);
        store.move(PROJECT, A);
        store.move(PROJECT, A);
        store.show(PROJECT);
        store.open(null, DOC_2);
        store.move(A, PROJECT);
        return store;
      },
      panel: {
        tabs: ['document:2', 'document:1'],
        selected: 'document:2',
        open: true,
      },
    },
    {
      name: 'the next employee of the browser gets none of the tabs',
      act: (store) => {
        store.open(A, DOC_1);
        const next = newStore(BORIS);
        next.show(A);
        return next;
      },
      panel: { tabs: [], selected: null, open: false },
    },
    {
      name: 'tabs of a project page are not shown in a new chat and come back on the page',
      act: () => {
        const store = newStore();
        store.show(PROJECT);
        store.open(null, DOC_1);
        store.show(NEW_THREAD_TARGET);
        expect(store.getState().tabs).toEqual([]);
        store.show(PROJECT);
        return store;
      },
      panel: { tabs: ['document:1'], selected: 'document:1', open: true },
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
        store.show(B);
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
        tabs: ['schema', 'document:1'],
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
        tabs: ['schema', 'document:1'],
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
        store.close('document:1');
        store.close('document:2');
        store.reopenClosed();
        store.reopenClosed();
        expect(store.hasClosedTab()).toBe(false);
        return store;
      },
      panel: {
        tabs: ['schema', 'document:2', 'document:1'],
        selected: 'document:1',
        open: true,
      },
    },
    {
      name: 'reopen of a tab open again selects it and adds no second one',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:1');
        store.open(A, DOC_1);
        store.open(A, DOC_2);
        store.reopenClosed();
        return store;
      },
      panel: {
        tabs: ['document:1', 'document:2'],
        selected: 'document:1',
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
        tabs: ['beside', 'document:1'],
        selected: 'beside',
        open: true,
      },
    },
    {
      name: 'closed tabs of A are not reopened in B',
      act: (store) => {
        store.open(A, DOC_1);
        store.close('document:1');
        store.show(B);
        expect(store.hasClosedTab()).toBe(false);
        store.reopenClosed();
        store.show(A);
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

// Catches: a message sent with another document, version or conversation's material than the one the user chose last.
describe('the open document or file a message goes with', () => {
  const FILE_1: PanelTab = {
    kind: 'file',
    fileId: 'f1',
    threadId: A,
    name: 'q3.csv',
  };
  const document = (documentId: number, version: number) => ({
    kind: 'document',
    documentId,
    version,
  });
  const file = { kind: 'file', fileId: 'f1' };
  /** Opens a document's tab, which then shows `version` of it; null — its current text without a number. */
  const read = (store: PanelStore, tab: PanelTab, version: number | null) => {
    store.open(A, tab);
    if (tab.kind === 'document')
      store.showDocument(A, tab.documentId, { title: tab.name, version });
  };

  it.each<{
    name: string;
    act: (store: PanelStore) => PanelStore | void;
    screen: object | undefined;
  }>([
    {
      name: 'a document not read yet: nothing, not the previous one',
      act: (store) => {
        read(store, DOC_1, 4);
        store.open(A, DOC_2);
      },
      screen: undefined,
    },
    {
      name: 'a tab without a document or file: nothing',
      act: (store) => {
        read(store, DOC_1, 4);
        store.open(A, { kind: 'schema' });
      },
      screen: undefined,
    },
    {
      name: 'an earlier version opened, or a new one arrived: the version on screen',
      act: (store) => {
        read(store, DOC_1, 4);
        store.showDocument(A, 1, { title: 'Plan', version: 2 });
      },
      screen: document(1, 2),
    },
    {
      name: 'only the current text is open to the user: nothing',
      act: (store) => read(store, DOC_1, null),
      screen: undefined,
    },
    {
      name: 'the panel hidden: stays',
      act: (store) => {
        read(store, DOC_1, 4);
        store.toggle();
      },
      screen: document(1, 4),
    },
    {
      name: 'dismissed: nothing, also after the panel is hidden and shown',
      act: (store) => {
        read(store, DOC_1, 4);
        store.dismissMaterial();
        store.toggle();
        store.toggle();
      },
      screen: undefined,
    },
    {
      name: 'dismissed, then the tab chosen again: back',
      act: (store) => {
        read(store, DOC_1, 4);
        store.dismissMaterial();
        store.select('document:1');
      },
      screen: document(1, 4),
    },
    {
      name: 'dismissed, then another tab closed: nothing still',
      act: (store) => {
        read(store, FILE_1, null);
        read(store, DOC_1, 4);
        store.dismissMaterial();
        store.close('file:f1');
      },
      screen: undefined,
    },
    {
      name: 'back in the conversation with the panel open: the material',
      act: (store) => {
        read(store, DOC_1, 4);
        read(store, FILE_1, null);
        store.dismissMaterial();
        store.show(B);
        expect(screenOf(store.getState(), B)).toBeUndefined();
        store.show(A);
      },
      screen: file,
    },
    {
      name: 'after a reload with the panel hidden: nothing until it is shown',
      act: (store) => {
        read(store, FILE_1, null);
        store.toggle();
        const reloaded = storeOnA();
        expect(screenOf(reloaded.getState(), A)).toBeUndefined();
        reloaded.toggle();
        return reloaded;
      },
      screen: file,
    },
    {
      name: 'a document shown late by a conversation already left: nothing here',
      act: (store) => {
        store.open(B, DOC_1);
        read(store, DOC_1, 4);
        store.show(B);
        store.showDocument(A, 1, { title: 'Plan', version: 4 });
        expect(screenOf(store.getState(), B)).toBeUndefined();
      },
      screen: undefined,
    },
    {
      name: 'the conversation beside is not offered it',
      act: (store) => {
        store.open(A, BESIDE_1);
        store.open(A, FILE_1);
        expect(screenOf(store.getState(), 'thread-c')).toBeUndefined();
      },
      screen: file,
    },
  ])('$name', ({ act, screen }) => {
    const store = storeOnA();
    const left = act(store) ?? store;
    expect(screenOf(left.getState(), A)).toEqual(screen);
  });
});
