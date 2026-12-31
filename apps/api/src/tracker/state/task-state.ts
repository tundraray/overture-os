import type { TrackerTaskState } from '@overture-os/contracts';

/** What the state of a task is told by: its time and what goes on in the conversation of its last run. */
export interface TaskFacts {
  /** When the rule or its zone was last changed; `null` — the task has no time. */
  readonly ruleSetAt: Date | null;
  readonly paused: boolean;
  readonly nextRunAt: Date | null;
  /** The last run, a refused one too; `null` — there was none. */
  readonly lastRun: {
    readonly at: Date;
    readonly answered: boolean;
    /** The run was accepted, and its conversation is neither deleted nor closed to the user. */
    readonly conversationOpen: boolean;
    /** A card or a question is open in the conversation. */
    readonly waitsForUser: boolean;
    /** The root or an agent of the conversation works. */
    readonly working: boolean;
    readonly failed: boolean;
  } | null;
}

/**
 * The state of a task. The last run counts only while the rule and its zone were not changed after it: without an
 * answer its conversation says what goes on, with one it leaves a task without runs ahead done.
 */
export function taskState({
  ruleSetAt,
  paused,
  nextRunAt,
  lastRun,
}: TaskFacts): TrackerTaskState {
  const run =
    lastRun !== null && (ruleSetAt === null || lastRun.at > ruleSetAt)
      ? lastRun
      : null;

  if (run !== null && !run.answered && run.conversationOpen) {
    if (run.waitsForUser) return 'waiting_for_you';

    return run.failed && !run.working ? 'failed' : 'in_progress';
  }
  if (paused) return 'paused';
  if (nextRunAt !== null) return 'scheduled';

  return run?.answered === true ? 'done' : 'not_scheduled';
}
