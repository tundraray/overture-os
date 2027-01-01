import { createStore, type StoreApi } from 'zustand/vanilla';

import type { ProjectPreferences } from '@overture-os/contracts';

/** How the sidebar stands: open or hidden, and its width in pixels. */
export type SidebarSettings = Required<ProjectPreferences>;
export type SidebarField = keyof SidebarSettings;
/** A new value of one setting. */
export type SidebarChange =
  Pick<SidebarSettings, 'sidebarOpen'> | Pick<SidebarSettings, 'sidebarWidth'>;

/** What a project gives the sidebar in place of the ordinary settings. */
export type ProjectSidebar = {
  /** The settings kept the same on the employee's computers. */
  marked: ProjectPreferences;
  /** The project's settings on this computer; always empty in an app that keeps none. */
  own: ProjectPreferences;
};

export type SidebarState = {
  ordinary: SidebarSettings;
  /** The project of the screen; `null` outside projects. */
  projectId: string | null;
  /** The projects opened since the start: a project opened again stands at once as it was left. */
  projects: Record<string, ProjectSidebar>;
  /** The open panel took the sidebar's room; its setting stays. */
  folded: boolean;
  /** Grows when a project, and not the employee, moves the sidebar: it takes such a place without motion. */
  placed: number;
};

/** Where the settings of a project live. */
export type ProjectSidebarKeeper = {
  /** Rejects when the server did not take the whole set. */
  saveMarked: (projectId: string, marked: ProjectPreferences) => Promise<void>;
  /** The settings of each project on this computer, where the app keeps them. */
  own?: {
    read: (projectId: string) => Promise<ProjectPreferences>;
    save: (projectId: string, change: SidebarChange) => void;
  };
};

export type SidebarStore = StoreApi<SidebarState> & {
  keepWith: (keeper: ProjectSidebarKeeper) => void;
  enter: (projectId: string | null) => void;
  /** The project's marked settings as the server gave them. */
  receive: (projectId: string, marked: ProjectPreferences) => void;
  /** The employee moved the sidebar: the setting goes where the open project keeps it. */
  change: (change: SidebarChange) => void;
  /** Keeps the current value the same on every computer, or leaves it to this one. A refusal takes the mark back. */
  mark: (field: SidebarField, on: boolean) => void;
  fold: (folded: boolean) => void;
};

const NOTHING: ProjectSidebar = { marked: {}, own: {} };

/** The settings of the project on screen. */
export const projectSidebarOf = ({
  projectId,
  projects,
}: SidebarState): ProjectSidebar =>
  (projectId === null ? undefined : projects[projectId]) ?? NOTHING;

/** The settings in force: the marked ones, then the project's on this computer, then the ordinary ones. */
export const sidebarSettingsOf = (state: SidebarState): SidebarSettings => {
  const { marked, own } = projectSidebarOf(state);
  return { ...state.ordinary, ...own, ...marked };
};

const only = (settings: SidebarSettings, field: SidebarField): SidebarChange =>
  field === 'sidebarOpen'
    ? { sidebarOpen: settings.sidebarOpen }
    : { sidebarWidth: settings.sidebarWidth };

const without = (
  settings: ProjectPreferences,
  field: SidebarField,
): ProjectPreferences => {
  const rest = { ...settings };
  delete rest[field];
  return rest;
};

export function createSidebarStore({
  ordinary,
  saveOrdinary,
  project = null,
}: {
  ordinary: SidebarSettings;
  saveOrdinary: (change: SidebarChange) => void;
  /** The project the page was drawn with. */
  project?: { id: string; marked: ProjectPreferences } | null;
}): SidebarStore {
  const store = createStore<SidebarState>(() => ({
    ordinary,
    projectId: project?.id ?? null,
    projects:
      project === null
        ? {}
        : { [project.id]: { ...NOTHING, marked: project.marked } },
    folded: false,
    placed: 0,
  }));

  const { getState, setState } = store;
  let keeper: ProjectSidebarKeeper | null = null;
  /** One save at a time: the server gets the sets in the order they were made. */
  let saves = Promise.resolve();
  /** The saves on their way, by project. */
  const saving = new Map<string, number>();

  const countSave = (id: string, by: 1 | -1): void =>
    void saving.set(id, (saving.get(id) ?? 0) + by);

  const put = (
    id: string,
    change: (project: ProjectSidebar) => Partial<ProjectSidebar>,
    more: Partial<SidebarState> = {},
  ): void =>
    setState(({ projects }) => {
      const project = projects[id] ?? NOTHING;
      return {
        ...more,
        projects: { ...projects, [id]: { ...project, ...change(project) } },
      };
    });

  /** A setting left to this computer: the project's where the app keeps one for each, else the ordinary one. */
  function showOnComputer(change: SidebarChange): void {
    const { projectId: id, ordinary: before } = getState();
    if (id !== null && keeper?.own !== undefined) {
      put(id, ({ own }) => ({ own: { ...own, ...change } }));
    } else {
      setState({ ordinary: { ...before, ...change } });
    }
  }

  function saveOnComputer(id: string | null, change: SidebarChange): void {
    if (id !== null && keeper?.own !== undefined) keeper.own.save(id, change);
    else saveOrdinary(change);
  }

  /** Moves the sidebar by the project's own settings, not by the employee's hand. */
  const place = (
    id: string,
    change: (project: ProjectSidebar) => Partial<ProjectSidebar>,
  ): void => put(id, change, { placed: getState().placed + 1 });

  function saveMarked(
    id: string,
    { saveMarked: send }: ProjectSidebarKeeper,
    settled: (saved: boolean) => void = () => {},
  ): void {
    countSave(id, 1);

    saves = saves
      .then(() => send(id, getState().projects[id]?.marked ?? {}))
      .then(
        () => settled(true),
        () => settled(false),
      )
      .finally(() => countSave(id, -1));
  }

  return {
    ...store,
    keepWith: (next) => {
      keeper = next;
    },
    enter: (projectId) => {
      if (projectId !== getState().projectId) {
        setState(({ placed }) => ({ projectId, placed: placed + 1 }));
      }
      if (projectId === null) return;

      void keeper?.own?.read(projectId).then((own) =>
        // A change made while the settings were read is newer than they are.
        place(projectId, (project) => ({ own: { ...own, ...project.own } })),
      );
    },
    receive: (projectId, marked) => {
      // An answer that left the server before the employee's last change would take it back.
      if ((saving.get(projectId) ?? 0) > 0) return;

      const shown = getState().projects[projectId]?.marked;
      if (
        shown?.sidebarOpen !== marked.sidebarOpen ||
        shown?.sidebarWidth !== marked.sidebarWidth
      ) {
        place(projectId, () => ({ marked }));
      }
    },
    change: (change) => {
      const state = getState();
      const { projectId: id } = state;
      const field = 'sidebarOpen' in change ? 'sidebarOpen' : 'sidebarWidth';
      const marked = projectSidebarOf(state).marked[field] !== undefined;
      if (id === null || keeper === null || !marked) {
        showOnComputer(change);
        saveOnComputer(id, change);
        return;
      }

      put(id, (project) => ({ marked: { ...project.marked, ...change } }));
      saveMarked(id, keeper);
    },
    mark: (field, on) => {
      const state = getState();
      const { projectId: id } = state;
      if (id === null || keeper === null) return;

      const value = only(sidebarSettingsOf(state), field);

      const add = () =>
        put(id, ({ marked }) => ({ marked: { ...marked, ...value } }));

      const remove = () =>
        put(id, ({ marked }) => ({ marked: without(marked, field) }));

      if (on) {
        add();

        saveMarked(id, keeper, (saved) => {
          if (!saved) remove();
        });

        return;
      }

      showOnComputer(value);
      remove();

      saveMarked(id, keeper, (saved) => {
        if (saved) {
          saveOnComputer(id, value);
          return;
        }

        add();

        setState(({ ordinary: now }) => ({
          ordinary: { ...now, ...only(state.ordinary, field) },
        }));
      });
    },
    fold: (folded) => setState({ folded }),
  };
}
