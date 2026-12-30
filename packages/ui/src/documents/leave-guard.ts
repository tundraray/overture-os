import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * What an unsaved change is: a library record by its name (MC-11), access levels by the number of changed rows
 * (access-levels UXRD MC-37), an instruction by its section's title (agent-guidance MC-9), or a document by its title
 * (document-coediting MC-3); the dialog words its question by it.
 */
export type LeaveSubject =
  | { kind: 'record'; name: string }
  | { kind: 'access'; changes: number }
  | { kind: 'instructions'; title: string }
  | { kind: 'document'; title: string };

/** The key a screen holds its one unsaved change under; a document's edit is held under the key of its draft. */
export const SCREEN_EDIT = 'screen';

/** One unsaved change and the key it is held under. */
export type HeldEdit = { key: string; subject: LeaveSubject };

export type LeaveGuardState = {
  /** The unsaved changes, in the order they were first held; empty — nothing is held. */
  held: readonly HeldEdit[];
  /** The open question, with what it names; the dialog shows it and answers. */
  question: LeaveSubject | null;
};

/**
 * Unsaved changes, held by key (custom-agents KD-4, document-coediting KD-2). A holder holds while it has changes;
 * a navigation asks `confirmLeave()` and a panel tab's close asks `confirmLeave(key)` first. Nothing held for the
 * question → the answer needs no question, so a caller that must stay synchronous checks `isHeld` before awaiting.
 */
export type LeaveGuard = StoreApi<LeaveGuardState> & {
  hold: (key: string, subject: LeaveSubject) => void;
  /** Nothing to protect under `key` any more; an open question about it is answered «leave». */
  release: (key: string) => void;
  /**
   * Whether to leave: at once `true` while nothing is held for the question, otherwise the user's answer.
   * Without a key the question is about every held change and names the first; with one — only about that key.
   */
  confirmLeave: (key?: string) => Promise<boolean>;
  /** The dialog's answer: "Stay" → `false`, the holds stay; "Leave without saving" → `true`, the asked ones released. */
  answer: (leave: boolean) => void;
};

/** Whether anything is held — or, with a key, whether that key is. */
export const isHeld = (state: LeaveGuardState, key?: string): boolean =>
  key === undefined
    ? state.held.length > 0
    : state.held.some((edit) => edit.key === key);

export function createLeaveGuard(): LeaveGuard {
  const store = createStore<LeaveGuardState>()(() => ({
    held: [],
    question: null,
  }));
  let pending: {
    /** The key asked about; null — every held change. */
    key: string | null;
    resolve: (leave: boolean) => void;
  } | null = null;

  let questionAnswer: Promise<boolean> = Promise.resolve(true);
  const without = (key: string): HeldEdit[] =>
    store.getState().held.filter((edit) => edit.key !== key);

  function settle(leave: boolean): void {
    const open = pending;
    if (open === null) return;
    pending = null;
    if (leave) {
      store.setState({
        held: open.key === null ? [] : without(open.key),
        question: null,
      });
    } else {
      store.setState({ question: null });
    }
    open.resolve(leave);
  }

  return Object.assign(store, {
    hold: (key: string, subject: LeaveSubject): void => {
      const { held } = store.getState();
      store.setState({
        held: isHeld(store.getState(), key)
          ? held.map((edit) => (edit.key === key ? { key, subject } : edit))
          : [...held, { key, subject }],
      });
    },
    release: (key: string): void => {
      if (!isHeld(store.getState(), key)) return;
      const rest = without(key);
      if (
        pending !== null &&
        (pending.key === key || (pending.key === null && rest.length === 0))
      ) {
        settle(true);
        return;
      }
      store.setState({
        held: rest,
        // An open question about every change names the first one still held.
        ...(pending?.key === null && { question: rest[0]?.subject ?? null }),
      });
    },
    confirmLeave: (key?: string): Promise<boolean> => {
      const state = store.getState();
      if (!isHeld(state, key)) return Promise.resolve(true);
      if (pending === null) {
        const promise = new Promise<boolean>((resolve) => {
          pending = { key: key ?? null, resolve };
        });
        questionAnswer = promise;
        const asked =
          key === undefined
            ? state.held[0]
            : state.held.find((edit) => edit.key === key);
        store.setState({ question: asked?.subject ?? null });
      }
      return questionAnswer;
    },
    answer: (leave: boolean): void => settle(leave),
  });
}

/**
 * KD-4: with nothing held `go()` runs at once, in the same tick — callers and tests expect `router.push`
 * synchronously; otherwise only after MC-11 answers "Leave without saving".
 */
export function leaveThenGo(leaveGuard: LeaveGuard, go: () => void): void {
  if (!isHeld(leaveGuard.getState())) {
    go();
    return;
  }
  void leaveGuard.confirmLeave().then((leave) => {
    if (leave) go();
  });
}
