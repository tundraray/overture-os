import { Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import type { CallKey } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import type { AbortedExecution } from '../calls/tool-execution';
import type { ToolRunResult } from '../tool';

type Guard = StepContext['guard'];

/** The step a run writes through and is cut off by. */
type RunHolder = Pick<StepContext, 'guard' | 'signal'>;

/** A script that ran to an end of its own: its result whole, with secrets masked. */
export interface FinishedScript {
  readonly kind: 'done';
  readonly outcome: 'success' | 'empty' | 'tool_error';
  readonly text: string;
  /** What the script printed; `null` of a failed run. */
  readonly output: string | null;
  /** The returned value; `undefined` — the script returned nothing or failed. */
  readonly value: unknown;
  /** The tools whose calls a training tree recorded and did not send, in call order. */
  readonly recorded: readonly string[];
}

/** How a run ended: by itself, without a free place on the server, or cut off by its holder. */
export type ScriptEnd =
  | FinishedScript
  | Extract<ToolRunResult, { kind: 'refused' }>
  | AbortedExecution;

/** Who holds a run: the agent's step, then nobody until the script's task adopts it, then the task. */
export interface RunHold {
  /** The current holder's `guard`; between the holders it waits for the next one. `fenced` once the run is cut off. */
  readonly guard: Guard;
  /** The run's own signal: it outlives the step that started the run. */
  readonly signal: AbortSignal;
  /** The step lets the run go; its signal still cuts the run off until the adoption. */
  release(): void;
  adopt(holder: RunHolder): void;
  kill(): void;
  /** The process has ended: a call that still waits for a holder gives up. */
  end(): void;
}

/** The hold of a run that the step `step` starts. */
export function createRunHold(
  step: RunHolder & { readonly logger: Logger },
): RunHold {
  const controller = new AbortController();
  const cutOff = (): void => controller.abort();

  const follow = (signal: AbortSignal): void => {
    if (signal.aborted) cutOff();
    else signal.addEventListener('abort', cutOff, { once: true });
  };

  let released = false;
  let settleNext: (guard: Guard | null) => void = () => undefined;

  /** The adopting task's `guard`; `null` — the run was cut off before anyone adopted it. */
  const next = new Promise<Guard | null>((resolve) => {
    settleNext = resolve;
  });

  controller.signal.addEventListener('abort', () => settleNext(null), {
    once: true,
  });

  follow(step.signal);

  return {
    signal: controller.signal,
    guard: async (work) => {
      if (!released) {
        const written = await step.guard(work);
        // The step that let the run go meanwhile has ended: its `fenced` means «wait for the task», not «cut off».
        if (written.outcome === 'committed' || !released) return written;
      }

      const guard = await next;
      return guard === null ? { outcome: 'fenced' } : guard(work);
    },
    release: () => {
      released = true;
    },
    adopt: (task) => {
      step.signal.removeEventListener('abort', cutOff);
      follow(task.signal);
      settleNext(task.guard);
      step.logger.info('background code run adopted by its task');
    },
    kill: () => {
      step.logger.info('background code run killed by its holder');
      cutOff();
    },
    end: cutOff,
  };
}

/** A started run: who holds it and how it ends. */
export interface LiveRun {
  readonly hold: RunHold;
  readonly ended: Promise<ScriptEnd>;
}

interface BackgroundRun {
  readonly run: LiveRun;
  live: boolean;
  dropped: boolean;
}

/**
 * The code runs of this API process that went to the background, by the agent and the call that started each. A step
 * puts its run here before its commit and the script's task adopts it; an executor process can be neither stored nor
 * resumed, so after a restart there is nothing to adopt.
 */
@Injectable()
export class BackgroundRuns {
  private readonly runs = new Map<string, BackgroundRun>();

  /** Takes a run its step lets go: from now on a new call of the script waits for the task. */
  put(key: CallKey, run: LiveRun): void {
    const id = idOf(key);
    const entry: BackgroundRun = { run, live: true, dropped: false };
    run.hold.release();
    this.runs.set(id, entry);

    const ended = (): void => {
      entry.live = false;
      if (entry.dropped) this.runs.delete(id);
    };

    // Heard before the adoption too, so a run that failed meanwhile is not an unhandled rejection.
    run.ended.then(ended, ended);
  }

  /**
   * Gives the run to the script's task and waits for its end; `undefined` — there is no such run. The run stays here
   * until `drop`: a step repeated after a lost commit gets the same end.
   */
  async adopt(key: CallKey, task: RunHolder): Promise<ScriptEnd | undefined> {
    const entry = this.runs.get(idOf(key));
    if (entry === undefined) return undefined;

    entry.run.hold.adopt(task);
    return entry.run.ended;
  }

  /**
   * Takes the run out and kills its process if it is alive; without a run does nothing. Answers whether the run was
   * alive: such a run closes its open audit rows itself.
   */
  drop(key: CallKey): boolean {
    const id = idOf(key);
    const entry = this.runs.get(id);
    if (entry === undefined) return false;
    if (!entry.live) {
      this.runs.delete(id);
      return false;
    }
    if (!entry.dropped) entry.run.hold.kill();

    entry.dropped = true;
    return true;
  }
}

function idOf({ taskId, callId }: CallKey): string {
  return JSON.stringify([taskId, callId]);
}
