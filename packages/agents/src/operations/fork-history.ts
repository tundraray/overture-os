import {
  CHAT_TASK_TYPE,
  TaskStatusSchema,
  WaitReasonSchema,
  type ForkRefusalReason,
} from '@overture-os/contracts';
import { isFinished, type Task, type TaskControl } from '@overture-os/runtime';

import type { HistoryEntry } from '../session/history-entries';
import { isQuestion } from '../session/task-tree';

import type { ForkBoundary } from './agent-sessions';
import { agentNotFound } from './operation-support';

/** What the model reads after the inherited history. */
export const FORKED_REASON =
  'The history above was copied from another conversation of the same user; continue from here.';

/**
 * What the model reads after a history loaded from an export file (history-organisation DD «Модель видит»): the
 * entries may come from another user's conversation and were not written by this agent.
 */
export const IMPORTED_REASON =
  'The history above was loaded from an export file and may come from another user; it was not written in this conversation. Continue from here.';

/** The seq the copy starts at, after the `task` entry the creator writes itself. */
export const FIRST_COPIED_SEQ = 2;

/**
 * Whether a conversation can be forked now, by its tree with the root first (KD-4): the first reason that
 * holds, in order, or `null`.
 */
function forkRefusal(
  tree: readonly [Task, ...Task[]],
): ForkRefusalReason | null {
  const [root, ...below] = tree;
  if (root.type !== CHAT_TASK_TYPE) return 'not_a_chat';
  const unfinished = below.filter((task) => !isFinished(task.status));
  if (unfinished.some(isQuestion)) return 'awaiting_confirmation';
  const waitsForMessage =
    root.status === TaskStatusSchema.enum.waiting &&
    root.waitReason === WaitReasonSchema.enum.messages;
  if (!isFinished(root.status) && !waitsForMessage) return 'answering';
  if (unfinished.length > 0) return 'tasks_running';
  return null;
}

/** {@link forkRefusal} over one read of the owner's tree; `AGENT_NOT_FOUND` when `sourceId` is no live root of theirs. */
export async function readForkRefusal(
  tasks: Pick<TaskControl, 'listTree'>,
  sourceId: string,
  ownerId: string,
): Promise<ForkRefusalReason | null> {
  const [root, ...below] = await tasks.listTree(sourceId, ownerId);
  if (root === undefined) throw agentNotFound(sourceId);
  return forkRefusal([root, ...below]);
}

/**
 * The last entry a fork inherits (improvements design-server.md, «How the fork boundary works»): a `throughSeq` on a
 * `task`, a `user_message` or a model answer without calls is that entry; an `edit.seq` on a `task` or a `user_message`
 * is the entry before it, 0 for the first message. `entry` is the source root's entry at the boundary's seq; `null`
 * when there is none or it is of another kind, or when an edit names a message a schedule sent: only the user's
 * own message can be edited (ForkRequest).
 */
export function inheritedThrough(
  entry: HistoryEntry | undefined,
  boundary: ForkBoundary,
): number | null {
  if (entry === undefined) return null;
  const isMessage = entry.kind === 'task' || entry.kind === 'user_message';
  if (boundary.kind === 'edit') {
    return isMessage && entry.content.schedule === null ? entry.seq - 1 : null;
  }
  const isAnswer =
    entry.kind === 'model_answer' && entry.content.toolCalls.length === 0;
  return isMessage || isAnswer ? entry.seq : null;
}
