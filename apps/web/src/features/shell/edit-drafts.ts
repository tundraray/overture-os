import { createStore, type StoreApi } from 'zustand/vanilla';
import { isHeld, type LeaveGuard } from '@/features/shell/leave-guard';

/** What the edit view shows: the field, or the unsaved text drawn. */
export type EditMode = 'edit' | 'preview';

/** An unsaved edit of a document (document-coediting KD-1). */
export type EditDraft = {
  text: string;
  cursor: number;
  mode: EditMode;
  /** The saved text the edit started from, or took with «Take current». */
  baseText: string;
  /** The version of `baseText`: the `expectedVersion` of a save until «Keep mine». */
  baseVersion: number;
  /** The document's title, named by the leave question (MC-3). */
  title: string;
};

export type EditDraftsState = {
  /** By the panel tab's key `document:{threadId}:{documentId}`. */
  drafts: Readonly<Record<string, EditDraft>>;
};

/**
 * The unsaved edits of documents, in this browser tab's memory only (document-coediting KD-1, KD-2): an edit outlives
 * its tab body, which unmounts on a tab switch, a hidden panel and a width change. A draft whose text differs from its
 * base holds `leaveGuard` under its key; a changed draft whose key the guard released by «leave» is gone.
 */
export type EditDrafts = StoreApi<EditDraftsState> & {
  /** «Edit»: the saved text and its version, the cursor at the start. */
  start: (
    key: string,
    saved: { text: string; version: number; title: string },
  ) => void;
  update: (
    key: string,
    change: Partial<Pick<EditDraft, 'text' | 'cursor' | 'mode'>>,
  ) => void;
  /** «Take current»: the saved text and version become the draft's base and text. */
  takeCurrent: (key: string, saved: { text: string; version: number }) => void;
  /** Saved, or left: the draft is gone. */
  remove: (key: string) => void;
  /** The tab body unmounts: a draft without changes has nothing to keep. */
  dropUnchanged: (key: string) => void;
};

const changed = (draft: EditDraft): boolean => draft.text !== draft.baseText;

export function createEditDrafts({
  leaveGuard,
}: {
  leaveGuard: LeaveGuard;
}): EditDrafts {
  const store = createStore<EditDraftsState>()(() => ({ drafts: {} }));

  const put = (key: string, draft: EditDraft | null): void => {
    const rest = Object.entries(store.getState().drafts).filter(
      ([other]) => other !== key,
    );
    store.setState({
      drafts: Object.fromEntries(
        draft === null ? rest : [...rest, [key, draft]],
      ),
    });
    // The draft is written first, so a release below never finds a changed draft to drop.
    if (draft !== null && changed(draft))
      leaveGuard.hold(key, { kind: 'document', title: draft.title });
    else leaveGuard.release(key);
  };

  // «Leave without saving» released a changed draft's key: that edit is given up.
  leaveGuard.subscribe((guard) => {
    const entries = Object.entries(store.getState().drafts);
    const kept = entries.filter(
      ([key, draft]) => !changed(draft) || isHeld(guard, key),
    );
    if (kept.length < entries.length)
      store.setState({ drafts: Object.fromEntries(kept) });
  });

  const draftOf = (key: string): EditDraft | undefined =>
    store.getState().drafts[key];

  return Object.assign(store, {
    start: (
      key: string,
      saved: { text: string; version: number; title: string },
    ): void =>
      put(key, {
        text: saved.text,
        cursor: 0,
        mode: 'edit',
        baseText: saved.text,
        baseVersion: saved.version,
        title: saved.title,
      }),
    update: (
      key: string,
      change: Partial<Pick<EditDraft, 'text' | 'cursor' | 'mode'>>,
    ): void => {
      const draft = draftOf(key);
      if (draft !== undefined) put(key, { ...draft, ...change });
    },
    takeCurrent: (
      key: string,
      saved: { text: string; version: number },
    ): void => {
      const draft = draftOf(key);
      if (draft === undefined) return;
      put(key, {
        ...draft,
        text: saved.text,
        cursor: Math.min(draft.cursor, saved.text.length),
        baseText: saved.text,
        baseVersion: saved.version,
      });
    },
    remove: (key: string): void => {
      if (draftOf(key) !== undefined) put(key, null);
    },
    dropUnchanged: (key: string): void => {
      const draft = draftOf(key);
      if (draft !== undefined && !changed(draft)) put(key, null);
    },
  });
}
