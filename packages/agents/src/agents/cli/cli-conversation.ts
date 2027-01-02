import type { ConversationCli } from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import type { DesktopAddress } from '../../plugin-actions';
import type { HistoryEntry, Session } from '../../session';

/** A conversation whose CLI works on the computer of `address`. */
export interface LedConversation {
  readonly task: Task;
  readonly address: DesktopAddress;
  readonly session: Session;
  readonly cli: ConversationCli;
}

/** The last answer of the CLI itself among the entries that `fits`, not of its sub-agents. */
export const lastAnswer = (
  entries: readonly HistoryEntry[],
  fits: (answer: Extract<HistoryEntry, { kind: 'model_answer' }>) => boolean,
): Extract<HistoryEntry, { kind: 'model_answer' }> | undefined =>
  entries
    .filter((entry) => entry.kind === 'model_answer')
    .findLast(
      (answer) => answer.content.parentCallId === undefined && fits(answer),
    );
