import {
  SendRefusalSchema,
  StartableKindSchema,
  TRACKER_RUN_ANSWER_MAX_LENGTH,
  TrackerAccessSchema,
  TrackerRuleSchema,
  type TrackerChat,
  type TrackerRun,
  type TrackerTaskState,
  type TrackerTaskSummary,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';
import type {
  ConversationStateFactsRow,
  TrackerTaskListRow,
  TrackerTaskRow,
  TrackerTaskRunListRow,
} from '@overture-os/db';

import { taskState } from './task-state';

/** A task with its last run and what goes on in the conversation of that run. */
export interface TaskReading {
  readonly row: TrackerTaskListRow;
  readonly lastRun: TrackerTaskRunListRow | undefined;
  /** Absent for a run that is answered or refused, or whose conversation the user cannot open. */
  readonly facts: ConversationStateFactsRow | undefined;
  readonly failure: string | null;
}

/** The time of a task; `null` — it has none. */
export function whenOf({
  rule,
  timeZone,
  endsOn,
}: Pick<TrackerTaskRow, 'rule' | 'timeZone' | 'endsOn'>): TrackerWhen | null {
  return rule === null || timeZone === null
    ? null
    : { rule: TrackerRuleSchema.parse(rule), timeZone, endDate: endsOn };
}

/** A conversation without a title is of a project closed to the user and names nothing. */
function chatOf(id: string, title: string | null, open: boolean): TrackerChat {
  if (title === null) return { deleted: true, id: null, title: null };

  return open ? { deleted: false, id, title } : { deleted: true, id, title };
}

/** The first line with text, cut to the length a list of runs shows. */
export function answerStart(text: string): string {
  const line = text.split('\n').find((item) => item.trim() !== '') ?? '';
  return Array.from(line.trim())
    .slice(0, TRACKER_RUN_ANSWER_MAX_LENGTH)
    .join('');
}

/** One run; `failure` — why its work failed, `shown` — the part of the answer to show. */
export function toRun(
  {
    run,
    conversationTitle,
    conversationOpen,
    answerText,
    unread,
  }: TrackerTaskRunListRow,
  failure: string | null,
  shown: (text: string) => string,
): TrackerRun {
  return {
    id: run.id,
    at: run.createdAt.toISOString(),
    conversation:
      run.conversationId === null
        ? null
        : chatOf(run.conversationId, conversationTitle, conversationOpen),
    refusal: SendRefusalSchema.nullable().parse(run.refusal),
    failure,
    answer:
      run.answerSeq === null || answerText === null
        ? null
        : { seq: run.answerSeq, text: shown(answerText) },
    unread,
  };
}

/** The state of a task as it is shown. */
export function stateOf({
  row: { task },
  lastRun,
  facts,
  failure,
}: TaskReading): TrackerTaskState {
  return taskState({
    ruleSetAt: task.ruleSetAt,
    paused: task.paused,
    nextRunAt: task.nextRunAt,
    lastRun:
      lastRun === undefined
        ? null
        : {
            at: lastRun.run.createdAt,
            answered: lastRun.run.answerSeq !== null,
            conversationOpen: lastRun.conversationOpen,
            waitsForUser:
              facts !== undefined && facts.questionOpenedAt !== null,
            working:
              facts !== undefined &&
              (facts.rootAnswering || facts.agentsWorking),
            failed: failure !== null,
          },
  });
}

/** A row of the list. */
export function toSummary(reading: TaskReading): TrackerTaskSummary {
  const {
    row: { task, ...joined },
    lastRun,
  } = reading;

  return {
    id: task.id,
    title: task.title,
    state: stateOf(reading),
    when: whenOf(task),
    nextRunAt: task.nextRunAt?.toISOString() ?? null,
    paused: task.paused,
    agent:
      task.agentId === null || joined.agentName === null
        ? null
        : {
            id: task.agentId,
            kind: StartableKindSchema.parse(joined.agentKind),
            name: joined.agentName,
          },
    conversation:
      task.conversationId === null
        ? null
        : {
            ...chatOf(
              task.conversationId,
              joined.conversationTitle,
              joined.conversationOpen,
            ),
            own: joined.conversationOwn,
          },
    unread: lastRun?.unread ?? false,
    lastRefusal: SendRefusalSchema.nullable().parse(
      lastRun?.run.refusal ?? null,
    ),
  };
}

/** The task's screen: the last run with its whole answer. */
export function toView(reading: TaskReading): TrackerTaskView {
  const { task } = reading.row;
  return {
    ...toSummary(reading),
    instruction: task.instruction,
    newChatPerRun: task.newChatPerRun,
    access: TrackerAccessSchema.parse(task.access),
    lastRun:
      reading.lastRun === undefined
        ? null
        : toRun(reading.lastRun, reading.failure, (text) => text),
  };
}
