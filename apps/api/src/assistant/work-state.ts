import {
  connectCardOf,
  isQuestion,
  isScript,
  QuestionInputSchema,
  ScriptTaskInputSchema,
} from '@overture-os/agents';
import {
  ActivityStatusSchema,
  subAgentPath,
  TaskStatusSchema,
  threadPath,
  trackerTaskPath,
  WaitReasonSchema,
} from '@overture-os/contracts';
import type {
  LatestRunRow,
  RootConversationRow,
  UnfinishedTaskRow,
} from '@overture-os/db';

import { conversationState, conversationStateAt } from '../chat';
import { stateOf, type TaskReading } from '../tracker/state';

import type {
  ActivityWork,
  WorkConversation,
  WorkRecords,
} from './work-records';

/** The groups of an overview, in its order: the first is the strongest state. */
export const WORK_GROUPS = [
  'waits_for_user',
  'failed',
  'ready',
  'waits_for_place',
  'waits_for_agents',
  'working',
  'idle',
  'waits_for_date',
] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

/** The card a call waits for the user on; of its content nothing is taken. */
export interface WorkCard {
  /** The kind of the confirmation. */
  readonly kind: string;
  readonly tool: string;
  readonly server: string | null;
}

/** Why an item of work is where it is. */
export type WorkCause =
  | { readonly kind: 'card'; readonly card: WorkCard }
  | { readonly kind: 'interrupted' }
  | { readonly kind: 'needs_decision' }
  | { readonly kind: 'failed'; readonly reason: string | null }
  | { readonly kind: 'refused_run'; readonly reason: string }
  | { readonly kind: 'unread_answer' }
  | { readonly kind: 'finished' }
  | { readonly kind: 'waits_for_place' }
  | { readonly kind: 'waits_for_agents'; readonly names: readonly string[] }
  | { readonly kind: 'working' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'paused' }
  | { readonly kind: 'delayed_message'; readonly at: Date }
  | { readonly kind: 'next_run' };

const GROUP_OF: Record<WorkCause['kind'], WorkGroup> = {
  card: 'waits_for_user',
  interrupted: 'waits_for_user',
  needs_decision: 'waits_for_user',
  failed: 'failed',
  refused_run: 'failed',
  unread_answer: 'ready',
  finished: 'ready',
  waits_for_place: 'waits_for_place',
  waits_for_agents: 'waits_for_agents',
  working: 'working',
  idle: 'idle',
  paused: 'idle',
  delayed_message: 'waits_for_date',
  next_run: 'waits_for_date',
};

/** A record the user can open. */
export interface WorkPlace {
  readonly name: string;
  readonly path: string;
}

/** The state of an item: its cause, the time of its last event and the record the cause is in. */
export interface WorkState {
  readonly cause: WorkCause;
  readonly at: Date;
  readonly place: WorkPlace;
}

export const groupOf = (state: WorkState): WorkGroup =>
  GROUP_OF[state.cause.kind];

/** The place of a state in the order of the groups: 0 is the strongest. */
export const strengthOf = (state: WorkState): number =>
  WORK_GROUPS.indexOf(groupOf(state));

/** The strongest state by the order of the groups, of equal ones the oldest. */
export function strongest([first, ...rest]: readonly [
  WorkState,
  ...WorkState[],
]): WorkState {
  return rest.reduce((best, state) => {
    const order =
      strengthOf(state) - strengthOf(best) ||
      state.at.getTime() - best.at.getTime();

    return order < 0 ? state : best;
  }, first);
}

/** The main agent of an item: a conversation's root or an agent the assistant started. */
interface LeadAgent extends WorkPlace {
  readonly id: string;
  readonly rootId: string;
  /** When its present work began. */
  readonly startedAt: Date;
}

const { waiting, completed, failed } = TaskStatusSchema.enum;

/** The card a question's task holds, with the agent that asks; the content of a connection card names its server. */
export function cardOf(question: Pick<UnfinishedTaskRow, 'input'>) {
  const { kind, payload } = QuestionInputSchema.parse(question.input);
  const server = connectCardOf(question.input)?.server ?? payload.server;
  return {
    card: { kind, tool: payload.tool, server },
    agentId: payload.agentId,
    description: payload.description,
  };
}

/** The name of an unfinished agent or script. */
export const workerName = (task: UnfinishedTaskRow): string =>
  isScript(task)
    ? ScriptTaskInputSchema.parse(task.input).title
    : (task.description ?? '');

/** A root that ended its turn waits for the next message, whether it answered or was cut off; a turn of a CLI goes on then. */
export const isRootAtRest = (task: UnfinishedTaskRow): boolean =>
  task.taskId === task.rootId &&
  task.waitReason === WaitReasonSchema.enum.messages &&
  !task.cliTurnRuns;

/** Somebody works on the task now: the server, or a CLI on the user's computer. */
export const isWorkedOn = (task: UnfinishedTaskRow): boolean =>
  task.status !== waiting || task.cliTurnRuns;

/** An agent the user cut off goes on only by his message; once it is written the agent is in the queue again. */
export const isInterrupted = (task: UnfinishedTaskRow): boolean =>
  task.interrupted === true && task.status === waiting;

/**
 * The state the unfinished tasks of an item give it; `null` — nothing in it is unfinished. A card comes first, then who
 * works: nobody but an interrupted agent, all of them in the queue for a place, the main agent, the agents under it.
 */
function unfinishedState(
  lead: LeadAgent,
  tasks: readonly UnfinishedTaskRow[],
  waitingForSlot: ReadonlySet<string>,
): WorkState | null {
  const placeOf = (agentId: string, name: string): WorkPlace =>
    agentId === lead.id
      ? { name: lead.name, path: lead.path }
      : {
          name,
          path:
            agentId === lead.rootId
              ? threadPath(lead.rootId)
              : subAgentPath(lead.rootId, agentId),
        };

  // The newest card: its time is the time of the conversation's state in the list.
  const question = tasks.findLast(isQuestion);
  if (question !== undefined) {
    const { card, agentId, description } = cardOf(question);
    return {
      cause: { kind: 'card', card },
      at: question.createdAt,
      place: placeOf(agentId, description),
    };
  }

  const agents = tasks.filter((task) => !isRootAtRest(task));
  if (agents.length === 0) return null;

  const here = (cause: WorkCause): WorkState => ({
    cause,
    at: lead.startedAt,
    place: { name: lead.name, path: lead.path },
  });

  const workers = agents.filter(isWorkedOn);
  const interrupted = agents.find(isInterrupted);
  if (workers.length === 0 && interrupted !== undefined) {
    return {
      cause: { kind: 'interrupted' },
      at: interrupted.updatedAt,
      place: placeOf(interrupted.taskId, workerName(interrupted)),
    };
  }

  const active = workers.filter((task) => !waitingForSlot.has(task.taskId));
  if (workers.length > 0 && active.length === 0) {
    return here({ kind: 'waits_for_place' });
  }
  // Without a worker the server is about to resume an agent whose children have ended.
  if (active.length === 0 || active.some((task) => task.taskId === lead.id)) {
    return here({ kind: 'working' });
  }

  return here({ kind: 'waits_for_agents', names: active.map(workerName) });
}

export const conversationPlace = (
  root: Pick<RootConversationRow, 'rootId' | 'title'>,
): WorkPlace => ({
  name: root.title || 'New chat',
  path: threadPath(root.rootId),
});

type UnfinishedWork = Pick<WorkRecords, 'unfinished' | 'waitingForSlot'>;

/**
 * The state of a conversation: the one its list shows, where «working» is told apart by who the work waits for, then
 * its delayed message; `null` — it is no work.
 */
export function conversationWorkState(
  { root, facts, delayedUntil }: WorkConversation,
  { unfinished, waitingForSlot }: UnfinishedWork,
): WorkState | null {
  const place = conversationPlace(root);
  const startedAt = root.updatedAt ?? root.createdAt;
  const listed = conversationState(facts);
  if (listed === 'waiting_for_you' || listed === 'working') {
    const state = unfinishedState(
      { ...place, id: root.rootId, rootId: root.rootId, startedAt },
      unfinished.filter((task) => task.rootId === root.rootId),
      waitingForSlot,
    );

    if (state !== null) return state;
  }

  // Also of a conversation whose work ended between the reads.
  const settled = {
    ...facts,
    questionOpenedAt: null,
    rootAnswering: false,
    agentsWorking: false,
  };

  const at = conversationStateAt(settled);
  if (at !== null) {
    return {
      cause:
        conversationState(settled) === 'failed'
          ? { kind: 'failed', reason: facts.lastFailureReason }
          : { kind: 'unread_answer' },
      at,
      place,
    };
  }

  return delayedUntil === null
    ? null
    : {
        cause: { kind: 'delayed_message', at: delayedUntil },
        at: startedAt,
        place,
      };
}

/**
 * The state of an agent the assistant started: its unfinished work, else its end that `namedBefore`, the time of the
 * past overview, does not cover; `null` — it was stopped or its end is named already.
 */
export function runWorkState(
  run: LatestRunRow,
  { unfinished, waitingForSlot }: UnfinishedWork,
  { rootId, namedBefore }: { rootId: string; namedBefore: Date | null },
): WorkState | null {
  const place: WorkPlace = {
    name: run.description,
    path: subAgentPath(rootId, run.taskId),
  };

  const state = unfinishedState(
    { ...place, id: run.taskId, rootId, startedAt: run.createdAt },
    unfinished.filter((task) => task.topId === run.taskId),
    waitingForSlot,
  );

  if (state !== null) return state;

  const at = run.finishedAt;
  if (at === null || (namedBefore !== null && at < namedBefore)) return null;
  if (run.status === completed) {
    return { cause: { kind: 'finished' }, at, place };
  }
  if (run.status === failed) {
    return { cause: { kind: 'failed', reason: run.failureReason }, at, place };
  }

  return null;
}

/** The cause a task's own state gives it: a refused last run first, then the state it is shown with. */
function taskCause(reading: TaskReading): WorkCause {
  const refusal = reading.lastRun?.run.refusal ?? null;
  if (refusal !== null) return { kind: 'refused_run', reason: refusal };

  const state = stateOf(reading);

  switch (state) {
    case 'waiting_for_you':
      return { kind: 'needs_decision' };
    case 'failed':
      return { kind: 'failed', reason: reading.failure };
    case 'in_progress':
      return { kind: 'working' };
    case 'scheduled':
      return { kind: 'next_run' };
    case 'paused':
      return { kind: 'paused' };
    case 'done':
      return { kind: 'finished' };
    case 'not_scheduled':
      return { kind: 'idle' };
  }
}

/** The state of a task of the user by its time and its last run. */
export function taskWorkState(reading: TaskReading): WorkState {
  const { task } = reading.row;
  const cause = taskCause(reading);
  const fromRun = !['next_run', 'paused', 'idle'].includes(cause.kind);
  return {
    cause,
    at: (fromRun ? reading.lastRun?.run.createdAt : null) ?? task.updatedAt,
    place: { name: task.title, path: trackerTaskPath(task.id) },
  };
}

/** The state of an open activity by its stored status and its time, when nothing works for it. */
export function activityWorkState(
  { row, refusedRun }: Pick<ActivityWork, 'row' | 'refusedRun'>,
  place: WorkPlace,
): WorkState {
  const { needs_decision } = ActivityStatusSchema.enum;
  if (row.status === needs_decision) {
    return { cause: { kind: needs_decision }, at: row.updatedAt, place };
  }
  if (refusedRun !== null) {
    return {
      cause: { kind: 'refused_run', reason: refusedRun.reason },
      at: refusedRun.at,
      place,
    };
  }

  return {
    cause: { kind: row.nextRunAt === null ? 'idle' : 'next_run' },
    at: row.updatedAt,
    place,
  };
}
