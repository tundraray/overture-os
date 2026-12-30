import {
  CliExecutorSchema,
  ConversationStateSchema,
  NotificationLevelSchema,
  type ConversationState,
  type NotificationLevel,
} from '@overture-os/contracts';

import { entryActivityAt } from './entry-activity';
import type { ThreadListEntry, ThreadOrigin } from './history-selection';
import {
  isRowShown,
  rowLevel,
  type AccessState,
  type SavedLevel,
} from './shell-status-store';

/** The fields of a library row the list reads. */
export type ListItem = {
  id: string;
  remoteId?: string | undefined;
  status: string;
  title?: string | undefined;
  custom?: Record<string, unknown> | undefined;
  lastMessageAt?: Date | undefined;
};

export type ListEntriesInput = {
  items: readonly ListItem[];
  /** ShellStatus `activityAt`: the local lift of a row by item id (D-11). */
  activityAt: Readonly<Record<string, number>>;
  savedLevels: Readonly<Record<string, SavedLevel>>;
  /** What was found closed since the rows were read. */
  shown: AccessState;
  /** The assistant's conversation has its own place in the shell and no row; `null` until the user is read. */
  assistantThreadId: string | null;
  /** The `custom` of a conversation made in this tab before the library holds it (the list adapter's). */
  createdCustom: (remoteId: string) => Record<string, unknown> | undefined;
  now: Date;
};

/** `custom` is the library's untyped bag: a value that is not a known state shows no mark. */
function conversationStateOf(value: unknown): ConversationState | null {
  const parsed = ConversationStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The same bag's level; `null` is "Default", which `toRemoteMetadata` puts for every read row. */
function listedLevelOf(value: unknown): NotificationLevel | null {
  const parsed = NotificationLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The same bag's origin of the history; any other value is a conversation of its own. */
const originOf = (value: unknown): ThreadOrigin | null =>
  value === 'fork' || value === 'import' ? value : null;

/**
 * The rows the conversation list shows, for the list and for Alt+↑ / Alt+↓ (history-organisation KD-4), and the level
 * each row is listed with, by item id: a save from the menu remembers it (live-feed KD-7). An archived conversation is
 * not listed (KD-2), even while it is open.
 */
export function listEntriesOf({
  items,
  activityAt,
  savedLevels,
  shown,
  assistantThreadId,
  createdCustom,
  now,
}: ListEntriesInput): {
  entries: ThreadListEntry[];
  listedLevels: Map<string, NotificationLevel | null>;
} {
  const listedLevels = new Map<string, NotificationLevel | null>();
  const entries = items.flatMap((item): ThreadListEntry[] => {
    if (item.status !== 'regular') return [];
    if (item.remoteId !== undefined && item.remoteId === assistantThreadId)
      return [];
    // `toRemoteMetadata` puts both flags in `custom`; a thread made in this tab has them from its create.
    const custom =
      item.custom ??
      (item.remoteId === undefined ? undefined : createdCustom(item.remoteId));
    if (typeof custom?.archivedAt === 'string') return [];
    const projectId =
      typeof custom?.projectId === 'string' ? custom.projectId : null;
    if (!isRowShown(shown, { threadId: item.remoteId, projectId })) return [];
    const listedLevel = listedLevelOf(custom?.notificationLevel);
    listedLevels.set(item.id, listedLevel);
    return [
      {
        id: item.id,
        remoteId: item.remoteId,
        title: item.title,
        activityAt: entryActivityAt(
          {
            lastMessageAt: item.lastMessageAt,
            activityAt: activityAt[item.id],
          },
          now,
        ),
        forkable: custom?.forkable === true,
        origin: originOf(custom?.origin),
        executor: CliExecutorSchema.safeParse(custom?.executor).data ?? null,
        state: conversationStateOf(custom?.state),
        answered: custom?.answered === true,
        titleSetByHand: custom?.titleSetByHand === true,
        projectId,
        notificationLevel: rowLevel(
          listedLevel,
          item.remoteId === undefined ? undefined : savedLevels[item.remoteId],
        ),
      },
    ];
  });
  return { entries, listedLevels };
}
