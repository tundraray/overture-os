'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';

import type {
  MessageRecipients,
  ThreadGroup,
  ThreadListEntry,
} from '@overture-os/client';

import type { SelectedDialogProps } from './features/shell/history/send-to-selected-dialog';
import { focusTargetAmong } from './history-focus';
import { SelectionBar, type SelectionActions } from './selection-bar';

export type RowSelection = {
  selected: boolean;
  onSelect: (mode: 'toggle' | 'range') => void;
};

/** The selection of rows: entry ids, and the last selected row where a Shift range starts. */
type Selection = { ids: ReadonlySet<string>; anchor: string | null };

const NO_SELECTION: Selection = { ids: new Set(), anchor: null };

/**
 * Ctrl/⌘-click or "Select" toggles the row; Shift-click adds the rows from the anchor to it in the list's order — the
 * order on screen — or toggles it when no anchor is left. A selected row becomes the anchor.
 */
function nextSelection(
  { ids, anchor }: Selection,
  entryId: string,
  mode: 'toggle' | 'range',
  order: readonly string[],
): Selection {
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(entryId);
  if (mode === 'range' && from !== -1 && to !== -1) {
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { ids: new Set([...ids, ...range]), anchor: entryId };
  }

  const next = new Set(ids);
  if (next.delete(entryId)) {
    return { ids: next, anchor: anchor === entryId ? null : anchor };
  }

  next.add(entryId);
  return { ids: next, anchor: entryId };
}

type SelectionSession = {
  selection: Selection;
  setSelection: Dispatch<SetStateAction<Selection>>;
  showMessage: (recipients: MessageRecipients) => void;
  rootRef: RefObject<HTMLDivElement | null>;
  sendButtonRef: RefObject<HTMLButtonElement | null>;
};

const SelectionContext = createContext<SelectionSession | null>(null);

/** The desktop column and mobile drawer remount their rows. Their selection and open dialog belong to the shell. */
export function HistorySelectionProvider({
  children,
  renderMessage,
  focusFallback,
}: {
  children: ReactNode;
  renderMessage: (props: SelectedDialogProps) => ReactNode;
  focusFallback: () => HTMLElement | null;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState(NO_SELECTION);
  const [messaging, showMessage] = useState<MessageRecipients | null>(null);

  const session = useMemo(
    () => ({ selection, setSelection, showMessage, rootRef, sendButtonRef }),
    [selection],
  );

  return (
    <SelectionContext.Provider value={session}>
      {children}
      {messaging &&
        renderMessage({
          selected: messaging,
          onSent: () => setSelection(NO_SELECTION),
          onClosed: () => showMessage(null),
          finalFocus: (ids) => {
            const root = rootRef.current;
            if (
              !root ||
              root.closest('[data-slot="sidebar-inner"][inert], [hidden]')
            ) {
              return focusFallback();
            }

            return sendButtonRef.current ?? focusTargetAmong(root, ids);
          },
        })}
    </SelectionContext.Provider>
  );
}

export function HistorySelection({
  groups,
  actions,
  onRemoving,
  onOpenMessage,
  children,
}: {
  groups: readonly ThreadGroup[] | undefined;
  actions: SelectionActions;
  /** Rows are about to leave the list: the list moves focus once they are gone. */
  onRemoving: (
    entries: readonly ThreadListEntry[],
  ) => (removedCount: number) => void;
  onOpenMessage: () => void;
  children: (
    selectionFor: (entry: ThreadListEntry) => RowSelection,
  ) => ReactNode;
}) {
  const session = useContext(SelectionContext);
  if (!session) {
    throw new Error('HistorySelection requires HistorySelectionProvider');
  }

  const { rootRef, sendButtonRef, selection, setSelection, showMessage } =
    session;

  const listed = (groups ?? []).flatMap((group) => group.entries);
  // A row gone from the list — deleted, or archived on another device — leaves the selection.
  const selectedEntries = listed.filter((entry) => selection.ids.has(entry.id));

  useEffect(() => {
    if (!groups) return;

    const listedIds = new Set(
      groups.flatMap((group) => group.entries.map((entry) => entry.id)),
    );

    setSelection((current) => {
      const remaining = [...current.ids].filter((id) => listedIds.has(id));
      if (remaining.length === current.ids.size) return current;

      const ids = new Set(remaining);
      return {
        ids,
        anchor:
          current.anchor && ids.has(current.anchor) ? current.anchor : null,
      };
    });
  }, [groups, setSelection]);

  const select = (entryId: string, mode: 'toggle' | 'range'): void =>
    setSelection((current) =>
      nextSelection(
        current,
        entryId,
        mode,
        listed.map((entry) => entry.id),
      ),
    );

  return (
    <div ref={rootRef} className="flex flex-col">
      {selectedEntries.length > 0 && (
        <SelectionBar
          entries={selectedEntries}
          actions={actions}
          onSendMessage={(selected) => {
            onOpenMessage();
            showMessage(selected);
          }}
          sendButtonRef={sendButtonRef}
          onClear={() => setSelection(NO_SELECTION)}
          onRemoving={onRemoving}
          onRestored={(entry) =>
            requestAnimationFrame(
              () =>
                rootRef.current &&
                focusTargetAmong(rootRef.current, [entry.id])?.focus(),
            )
          }
        />
      )}
      {children((entry) => ({
        selected: selection.ids.has(entry.id),
        onSelect: (mode) => select(entry.id, mode),
      }))}
    </div>
  );
}
