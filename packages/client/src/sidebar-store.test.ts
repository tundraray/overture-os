import { expect, it } from 'vitest';

import type { ProjectPreferences } from '@overture-os/contracts';

import {
  createSidebarStore,
  sidebarSettingsOf,
  type SidebarChange,
} from './sidebar-store';

const WEB = false;
const DESKTOP = true;
const MARKED = { sidebarWidth: 300 };
const UNMARKED = {};

// Catches: a setting without a mark leaves the computer, or a project's setting acts where it must not.
it.each<{
  name: string;
  keepsProjects: boolean;
  marked: ProjectPreferences;
  inProject: boolean;
  server: ProjectPreferences[];
  computer: SidebarChange[];
  ordinary: SidebarChange[];
  widthOutside: number;
}>([
  {
    name: 'Web, unmarked, in the project: the browser, for every place',
    keepsProjects: WEB,
    marked: UNMARKED,
    inProject: true,
    server: [],
    computer: [],
    ordinary: [{ sidebarWidth: 400 }],
    widthOutside: 400,
  },
  {
    name: 'Desktop, marked, in the project: only the server',
    keepsProjects: DESKTOP,
    marked: MARKED,
    inProject: true,
    server: [{ sidebarWidth: 400 }],
    computer: [],
    ordinary: [],
    widthOutside: 320,
  },
  {
    name: 'Desktop, unmarked, in the project: the project on this computer',
    keepsProjects: DESKTOP,
    marked: UNMARKED,
    inProject: true,
    server: [],
    computer: [{ sidebarWidth: 400 }],
    ordinary: [],
    widthOutside: 320,
  },
  {
    name: 'Desktop, marked, outside: the window',
    keepsProjects: DESKTOP,
    marked: MARKED,
    inProject: false,
    server: [],
    computer: [],
    ordinary: [{ sidebarWidth: 400 }],
    widthOutside: 400,
  },
])(
  'the width goes where the place keeps it — $name',
  async ({
    keepsProjects,
    marked,
    inProject,
    server,
    computer,
    ordinary,
    widthOutside,
  }) => {
    const { store, kept } = setup({ keepsProjects });
    store.enter('p');
    store.receive('p', marked);
    if (!inProject) store.enter(null);

    store.change({ sidebarWidth: 400 });
    await settled();

    expect(kept).toEqual({ server, computer, ordinary });
    store.enter(null);
    expect(sidebarSettingsOf(store.getState()).sidebarWidth).toBe(widthOutside);
  },
);

// Catches: the menu shows a mark the server does not have, or a refused removal changes the ordinary width.
it.each([
  { name: 'set', marked: UNMARKED, on: true },
  { name: 'removed', marked: MARKED, on: false },
])(
  'a refused save puts a mark back as it was — $name',
  async ({ marked, on }) => {
    const { store, kept } = setup({ keepsProjects: WEB, refuses: true });
    store.enter('p');
    store.receive('p', marked);

    store.mark('sidebarWidth', on);
    await settled();

    expect(store.getState().projects['p']?.marked).toEqual(marked);
    expect(kept.ordinary).toEqual([]);
    store.enter(null);
    expect(sidebarSettingsOf(store.getState()).sidebarWidth).toBe(320);
  },
);

/** Every save started so far has been answered. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

function setup({
  keepsProjects,
  refuses = false,
}: {
  keepsProjects: boolean;
  refuses?: boolean;
}) {
  const kept = {
    server: [] as ProjectPreferences[],
    computer: [] as SidebarChange[],
    ordinary: [] as SidebarChange[],
  };

  const store = createSidebarStore({
    ordinary: { sidebarOpen: true, sidebarWidth: 320 },
    saveOrdinary: (change) => kept.ordinary.push(change),
  });

  store.keepWith({
    saveMarked: async (_projectId, marked) => {
      if (refuses) throw new Error('refused');

      kept.server.push(marked);
    },
    ...(keepsProjects && {
      own: {
        read: async () => ({}),
        save: (_projectId, change) => kept.computer.push(change),
      },
    }),
  });

  return { store, kept };
}
