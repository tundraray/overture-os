import { z } from 'zod';

import type {
  BackgroundScript,
  RunInterruption,
  ToolOutcome,
} from '@overture-os/contracts';
import type { Task, TaskFailure } from '@overture-os/runtime';

import {
  INTERRUPTED_RUN_TEXTS,
  STOPPED_BY_USER_TEXT,
} from '../tools/run-code/run-texts';

import { ScriptTaskInputSchema, scriptTasksOf } from './task-tree';

/** Why the task of a background script fails: the script itself failed, or its run was lost with the server. */
export const SCRIPT_FAILURE = {
  failed: 'script_failed',
  restarted: 'restarted',
} as const;

/** Why the user's stop ended a script's task: any other stop of it says nothing. */
export const STOPPED_BY_USER: TaskFailure = {
  reason: 'stopped_by_user',
  message: STOPPED_BY_USER_TEXT,
};

/** The result of a script's task that completed. */
const ScriptResultSchema = z.object({
  outcome: z.enum(['success', 'empty']),
  /** What the model reads: the result, or the wrapper of a stored one. */
  text: z.string(),
  /** What the script printed. */
  output: z.string().nullable(),
});
export type ScriptResult = z.infer<typeof ScriptResultSchema>;

/** How a background script ended, in the terms of a call's result. */
export interface ScriptEnding {
  readonly outcome: ToolOutcome;
  readonly text: string;
  readonly output: string | null;
  /** Only with `interrupted`. */
  readonly interruption?: RunInterruption;
}

function interrupted(interruption: RunInterruption): ScriptEnding {
  return {
    outcome: 'interrupted',
    interruption,
    text: INTERRUPTED_RUN_TEXTS[interruption],
    output: null,
  };
}

/**
 * The ending of a finished script's task: its result, the script's own failure, a stop, or — any other failure, the
 * runtime's included — a lost run.
 */
export function scriptEndingOf(
  task: Pick<Task, 'status' | 'result' | 'failure'>,
): ScriptEnding {
  switch (task.status) {
    case 'completed':
      return ScriptResultSchema.parse(task.result);
    case 'stopped':
      return task.failure?.reason === STOPPED_BY_USER.reason
        ? { ...interrupted('stopped'), text: task.failure.message }
        : interrupted('stopped');
    case 'failed':
      return task.failure?.reason === SCRIPT_FAILURE.failed
        ? { outcome: 'tool_error', text: task.failure.message, output: null }
        : interrupted('restarted');
    default:
      throw new Error(`A script's task in ${task.status} has no ending`);
  }
}

/** The background scripts `agentId` itself started as the user reads them, running and finished, by start time. */
export function backgroundScriptsOf(
  tree: readonly Task[],
  agentId: string,
): BackgroundScript[] {
  return scriptTasksOf(tree, agentId)
    .map((task): BackgroundScript => {
      const script = {
        id: task.taskId,
        ...ScriptTaskInputSchema.parse(task.input),
      };
      return task.finishedAt === null
        ? { ...script, state: 'running' }
        : {
            ...script,
            state: 'finished',
            finishedAt: task.finishedAt.toISOString(),
            ...scriptEndingOf(task),
          };
    })
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
}
