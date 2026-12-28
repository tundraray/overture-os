import { createStore, type StoreApi } from 'zustand/vanilla';
import type { BlockEditor } from './block-editor/block-editor';
import type { DocumentLogger } from './document-platform';
import { isHeld, type LeaveGuard } from './leave-guard';

/** A document open for editing: the live editor and the saved version its text comes from. */
export type EditDraft = {
  editor: BlockEditor;
  /** The `expectedVersion` of a save until «Keep mine». */
  baseVersion: number;
  /** The document's title, named by the leave question. */
  title: string;
  /** The text is on its way to the server and must not change. */
  saving: boolean;
};

/** A saved text and its version. */
type SavedText = { text: string; version: number };

export type EditDraftsState = {
  /** By the panel tab's key `document:{threadId}:{documentId}`, or the path of the document's page. */
  drafts: Readonly<Record<string, EditDraft>>;
  /** The edits taken off by «Cancel», by the same key, each while its notice offers to bring it back. */
  cancelled: Readonly<Record<string, EditDraft>>;
};

/**
 * The edits of documents, in this browser tab's memory only: the editor outlives its tab body, which unmounts on a tab
 * switch, a hidden panel and a width change, so the text, the caret and the undo steps come back with it. A draft whose
 * document differs from the saved one holds `leaveGuard` under its key; when the guard releases that key by «leave»,
 * the draft is gone. A cancelled edit holds nothing and gives way to the next edit under its key. Whatever leaves the
 * store is destroyed.
 */
export type EditDrafts = StoreApi<EditDraftsState> & {
  /** Puts a new editor under the key; the one it replaces is destroyed. */
  start: (key: string, draft: Omit<EditDraft, 'saving'>) => void;
  /** A tab body shows the draft from now on; the answer says it unmounts: a draft without changes has nothing to keep. */
  show: (key: string) => () => void;
  setSaving: (key: string, saving: boolean) => void;
  /**
   * The text being saved is the saved one now; the editor stays with its caret and undo steps, unless no tab body shows
   * it any more.
   */
  saved: (key: string, saved: SavedText) => void;
  /** A text read from the server: it goes into a draft without changes, unless the draft is as new already. */
  refresh: (key: string, read: SavedText) => void;
  /** Sets the edit aside whole, with its caret, undo steps and base version; no question is asked about it any more. */
  cancel: (key: string) => void;
  /** Drops the edit for good, without a question or a way back. */
  discard: (key: string) => void;
  /** Puts the cancelled edit back in place of the editor opened since. */
  bringBack: (key: string) => void;
  dropCancelled: (key: string) => void;
};

const isChanged = ({ editor }: EditDraft): boolean =>
  editor.state.getState().changed;

const without = (
  edits: Readonly<Record<string, EditDraft>>,
  key: string,
): Record<string, EditDraft> =>
  Object.fromEntries(Object.entries(edits).filter(([other]) => other !== key));

export function createEditDrafts({
  leaveGuard,
  logger = console,
}: {
  leaveGuard: LeaveGuard;
  logger?: DocumentLogger;
}): EditDrafts {
  const store = createStore<EditDraftsState>()(() => ({
    drafts: {},
    cancelled: {},
  }));

  /** The keys whose tab body is on the page. */
  const onPage = new Set<string>();

  /** Takes out the drafts `stays` refuses; the store changes first, so a release never finds them again. */
  const keep = (stays: (key: string, draft: EditDraft) => boolean): void => {
    const entries = Object.entries(store.getState().drafts);
    const kept = entries.filter(([key, draft]) => stays(key, draft));
    if (kept.length === entries.length) return;
    store.setState({ drafts: Object.fromEntries(kept) });
    for (const [key, draft] of entries) {
      if (stays(key, draft)) continue;
      leaveGuard.release(key);
      draft.editor.destroy();
    }
  };
  const dropUnchanged = (key: string): void =>
    keep((other, draft) => other !== key || isChanged(draft));
  const update = (key: string, fields: Partial<EditDraft>): void =>
    store.setState(({ drafts }) =>
      drafts[key] === undefined
        ? {}
        : { drafts: { ...drafts, [key]: { ...drafts[key], ...fields } } },
    );

  const hold = (key: string, { title }: Pick<EditDraft, 'title'>): void =>
    leaveGuard.hold(key, { kind: 'document', title });
  const dropCancelled = (key: string): void => {
    const edit = store.getState().cancelled[key];
    if (edit === undefined) return;
    store.setState(({ cancelled }) => ({ cancelled: without(cancelled, key) }));
    edit.editor.destroy();
  };

  leaveGuard.subscribe((guard) =>
    keep((key, draft) => !isChanged(draft) || isHeld(guard, key)),
  );

  return Object.assign(store, {
    start: (key: string, draft: Omit<EditDraft, 'saving'>): void => {
      keep((other) => other !== key);
      store.setState(({ drafts }) => ({
        drafts: { ...drafts, [key]: { ...draft, saving: false } },
      }));
      draft.editor.state.subscribe(({ changed }, before) => {
        if (changed === before.changed) return;
        if (!changed) leaveGuard.release(key);
        else {
          hold(key, draft);
          dropCancelled(key);
        }
      });
    },
    show: (key: string) => {
      onPage.add(key);
      return () => {
        onPage.delete(key);
        dropUnchanged(key);
      };
    },
    setSaving: (key: string, saving: boolean): void => update(key, { saving }),
    saved: (key: string, { text, version }: SavedText): void => {
      const draft = store.getState().drafts[key];
      // Left during the save: a draft opened since under the same key is another one.
      if (!draft?.saving) return;
      draft.editor.markSaved(text);
      update(key, { baseVersion: version, saving: false });
      if (!onPage.has(key)) dropUnchanged(key);
    },
    refresh: (key: string, { text, version }: SavedText): void => {
      const draft = store.getState().drafts[key];
      if (
        draft === undefined ||
        isChanged(draft) ||
        version <= draft.baseVersion
      )
        return;
      if (draft.editor.replaceSaved(text))
        update(key, { baseVersion: version });
      else
        logger.error('document editor: the new saved text not read', {
          key,
          version,
        });
    },
    cancel: (key: string): void => {
      const edit = store.getState().drafts[key];
      if (edit === undefined) return;
      store.setState(({ drafts, cancelled }) => ({
        drafts: without(drafts, key),
        cancelled: { ...cancelled, [key]: edit },
      }));
      leaveGuard.release(key);
    },
    discard: (key: string): void => keep((other) => other !== key),
    bringBack: (key: string): void => {
      const { drafts, cancelled } = store.getState();
      const edit = cancelled[key];
      if (edit === undefined) return;
      store.setState({
        drafts: { ...drafts, [key]: edit },
        cancelled: without(cancelled, key),
      });
      hold(key, edit);
      drafts[key]?.editor.destroy();
    },
    dropCancelled,
  });
}
