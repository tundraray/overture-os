import { Inject, Injectable } from '@nestjs/common';

import { errorText, type Logger } from '@overture-os/common';
import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';
import {
  CodeCallsRepository,
  SettingsRepository,
  type CallKey,
} from '@overture-os/db';
import {
  jsonByteLength,
  RUNTIME_CONFIG,
  TaskControl,
  type RuntimeConfig,
  type StepContext,
  type StepEffects,
  type StepResult,
  type Task,
  type TaskEndHookInput,
} from '@overture-os/runtime';

import { agentOwner } from '../../agent/agent-state';
import { AGENTS_LOGGER } from '../../agents.tokens';
import { CallRecords } from '../../session/call-records';
import { SCRIPT_FAILURE, type ScriptResult } from '../../session/script-ending';
import { ScriptTaskInputSchema } from '../../session/task-tree';
import {
  readToolResultSettings,
  resultForModel,
} from '../results/large-result';
import type { BackgroundExecution } from '../tool';
import type { ToolExecution } from '../tool-execution';
import { failureTextOf } from '../tool-runner';

import {
  BackgroundRuns,
  type FinishedScript,
  type ScriptEnd,
} from './background-runs';
import {
  inBackgroundText,
  INTERRUPTED_RUN_TEXTS,
  partlyDone,
} from './run-texts';

/**
 * Creates the task of a script that goes on in the background and gives the call's result, which names the task. Runs
 * inside the step's commit: a repeated commit creates the task anew, under a new id.
 */
export async function startScriptTask(
  effects: Pick<StepEffects, 'spawn'>,
  { task }: BackgroundExecution,
): Promise<ToolExecution> {
  const scriptId = await effects.spawn({
    type: CODE_RUN_TASK_TYPE,
    input: task,
  });
  return {
    kind: 'done',
    outcome: 'success',
    text: inBackgroundText(scriptId),
    background: true,
  };
}

/** The run behind a script's task: its agent is the task's parent, its call is in the input. */
function runKeyOf(task: Pick<Task, 'taskId' | 'parentId' | 'input'>): CallKey {
  if (task.parentId === null)
    throw new Error(`Script task ${task.taskId} has no agent`);
  const { callId } = ScriptTaskInputSchema.parse(task.input);
  return { taskId: task.parentId, callId };
}

/**
 * The task of a background script: it adopts the live run its agent's step let go and ends with the run's outcome. It
 * never starts a process, so a run that is not in this process any more is lost.
 */
@Injectable()
export class CodeRunTask {
  private readonly logger: Logger;

  constructor(
    @Inject(BackgroundRuns) private readonly runs: BackgroundRuns,
    @Inject(CallRecords)
    private readonly callRecords: Pick<CallRecords, 'storeResult'>,
    @Inject(CodeCallsRepository)
    private readonly codeCallRows: Pick<CodeCallsRepository, 'closeOpenOfRun'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(TaskControl) private readonly tasks: Pick<TaskControl, 'get'>,
    /** The bound of a task's result. */
    @Inject(RUNTIME_CONFIG)
    private readonly config: Pick<RuntimeConfig, 'inboxPayloadMaxBytes'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.code-run-task' });
  }

  /** The one step: waits for the run without a slot of the runtime; the step's signal kills the run. */
  async step(ctx: StepContext): Promise<StepResult> {
    ctx.yieldSlot();
    const key = runKeyOf(ctx);
    const logger = ctx.logger.child({ runId: key.callId });
    let end: ScriptEnd | undefined;
    try {
      end = await this.runs.adopt(key, {
        guard: (work) => ctx.guard(work),
        signal: ctx.signal,
      });
    } catch (error) {
      logger.error('background script threw', { agentId: key.taskId, error });
      return {
        outcome: 'fail',
        reason: SCRIPT_FAILURE.failed,
        message: partlyDone(
          failureTextOf(`The tool failed: ${errorText(error)}`),
        ),
      };
    }
    if (end?.kind !== 'done') {
      // The end hook of a stopped task kills the run before the step's signal comes.
      const stopped =
        end?.kind === 'aborted' &&
        (!ctx.signal.aborted || ctx.signal.reason === 'stopped');
      if (stopped)
        logger.info('background script stopped', { agentId: key.taskId });
      else
        logger.warn('background script lost', {
          agentId: key.taskId,
          adopted: end !== undefined,
        });
      return {
        outcome: 'fail',
        reason: SCRIPT_FAILURE.restarted,
        message: INTERRUPTED_RUN_TEXTS.restarted,
      };
    }
    logger.info('background script ended', {
      agentId: key.taskId,
      outcome: end.outcome,
      resultChars: end.text.length,
    });
    if (end.outcome === 'tool_error')
      return {
        outcome: 'fail',
        reason: SCRIPT_FAILURE.failed,
        message: end.text,
      };
    return this.completed(key, { ...end, outcome: end.outcome });
  }

  /**
   * Completes the task with what the model reads. A long result is stored under the agent's call and named by its
   * wrapper; so is any result the task could not hold.
   */
  private async completed(
    key: CallKey,
    end: FinishedScript & Pick<ScriptResult, 'outcome'>,
  ): Promise<StepResult> {
    const { outcome, text, output, value } = end;
    const settings = await readToolResultSettings(this.settingsRows);
    const resultWith = (shown: string): ScriptResult => ({
      outcome,
      text: shown,
      output,
    });
    const fits =
      jsonByteLength(resultWith(text)) <= this.config.inboxPayloadMaxBytes;
    const { text: shown, stored } = resultForModel(
      key.callId,
      { value, text },
      fits ? settings : { ...settings, storeFromChars: 0 },
    );
    return {
      outcome: 'complete',
      result: resultWith(shown),
      ...(stored === undefined
        ? {}
        : {
            commit: () =>
              this.callRecords.storeResult(key.taskId, key.callId, stored),
          }),
    };
  }

  /**
   * The end of a script's task, whatever ended it: takes the run out and kills a live process, which closes its audit
   * rows itself; the rows of a run without a process are closed here as `unknown`.
   */
  async ended(end: TaskEndHookInput): Promise<void> {
    const task = await this.tasks.get(end.taskId, agentOwner(end));
    const key = runKeyOf(task);
    const live = this.runs.drop(key);
    if (!live) await this.codeCallRows.closeOpenOfRun(key);
    this.logger.info('background script taken out', {
      taskId: end.taskId,
      rootId: end.rootId,
      ownerId: end.ownerId,
      agentId: key.taskId,
      runId: key.callId,
      status: end.status,
      killed: live,
    });
  }
}
