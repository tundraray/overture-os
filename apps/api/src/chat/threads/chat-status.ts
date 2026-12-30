import type { AgentView } from '@overture-os/agents';
import type {
  ChatStatus,
  ConversationState,
  TaskStatus,
  WaitReason,
} from '@overture-os/contracts';
import type { ConversationStateFactsRow } from '@overture-os/db';

export interface ChatStatusInput {
  /** The root's view. */
  readonly root: Pick<AgentView, 'status' | 'failureReason'>;
  /** The root's runtime task. */
  readonly task: {
    readonly status: TaskStatus;
    readonly waitReason: WaitReason | null;
  };
  /** The conversation is a training: its trainer waits on messages while replays run. */
  readonly training: boolean;
}

export interface ChatState {
  readonly status: ChatStatus;
  /** Set when `failed`. */
  readonly failureReason: string | null;
}

/**
 * The chat status for the composer (design-chat.md, State Transitions). It follows the root's view,
 * except that the view shows both waiting for messages and working as `working`, which the composer
 * tells apart by the root's task. A root stopped other than by delete is `idle`: a message revives it.
 */
export function chatStatus({
  root,
  task,
  training,
}: ChatStatusInput): ChatState {
  switch (root.status) {
    case 'interrupted':
    case 'awaiting_confirmation':
      return { status: root.status, failureReason: null };
    case 'failed':
      return { status: 'failed', failureReason: root.failureReason };
    case 'stopped':
    case 'completed':
      return { status: 'idle', failureReason: null };
    case 'working':
      return {
        status:
          !training &&
          task.status === 'waiting' &&
          task.waitReason === 'messages'
            ? 'idle'
            : 'working',
        failureReason: null,
      };
  }
}

/** What of the facts of a root's tree gives its state and the time of it. */
type ConversationStateFacts = Omit<
  ConversationStateFactsRow,
  'rootId' | 'lastFailureReason'
>;

/** Whether the root or anything under it works; a root that waits for messages with its own card open does not. */
export function isWorking({
  rootAnswering,
  agentsWorking,
}: Pick<
  ConversationStateFactsRow,
  'rootAnswering' | 'agentsWorking'
>): boolean {
  return rootAnswering || agentsWorking;
}

/**
 * The state of a conversation in the list (improvements design-server.md, «How the conversation state works»): a
 * question open in its tree first, then the root or an agent under it working, then the later of the last answer
 * and the last failure if it comes after the «seen through» mark; `null` — read and idle.
 */
export function conversationState(
  facts: ConversationStateFacts,
): ConversationState | null {
  if (facts.questionOpenedAt !== null) return 'waiting_for_you';
  if (isWorking(facts)) return 'working';
  const answer = facts.lastAnswerSeq ?? 0;
  const failure = facts.lastFailureSeq ?? 0;
  if (Math.max(answer, failure) <= facts.seenThroughSeq) return null;
  return failure > answer ? 'failed' : 'new_answer';
}

/**
 * When the event that gave the conversation its {@link conversationState} happened (attention-push KD-2): the last open
 * question's creation for `waiting_for_you`, the last answer for `new_answer`, the last failure for `failed`; `null` for
 * `working` and for a read, idle conversation.
 */
export function conversationStateAt(
  facts: ConversationStateFacts,
): Date | null {
  switch (conversationState(facts)) {
    case 'waiting_for_you':
      return facts.questionOpenedAt;
    case 'new_answer':
      return facts.lastAnswerAt;
    case 'failed':
      return facts.lastFailureAt;
    case 'working':
    case null:
      return null;
  }
}

/**
 * Whether the «Compact context» command is offered: nothing in the conversation works ({@link isWorking}), its
 * root is not `failed`, it is not a training, and the
 * root has a model answer after its last compaction, or any answer without one (`answered`), and no sent `task` call
 * of the root is still open (`delegating`).
 */
export function isCompactable(input: {
  readonly working: boolean;
  readonly rootStatus: TaskStatus;
  readonly training: boolean;
  readonly answered: boolean;
  readonly delegating: boolean;
}): boolean {
  return (
    !input.working &&
    input.rootStatus !== 'failed' &&
    !input.training &&
    input.answered &&
    !input.delegating
  );
}
