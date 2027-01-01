import type { StepContext, StepEffects } from '@overture-os/runtime';

import type { CallState, HistoryEntry } from '../../../session';
import type { CallEnding, ToolCaller } from '../../../tools';
import type { AgentState } from '../agent-state';

/**
 * Closes one call inside the step's commit transaction and returns its appended `tool_result`; `undefined`
 * when the call was closed already or was not sent. Closings run one after another, in call order, so an
 * in-commit call sees the results of the calls before it (two `start_agent` calls of one answer count each
 * other).
 */
export type CallClosing = (
  effects: StepEffects,
) => Promise<HistoryEntry | undefined>;

/** A call of the model's answer the agent delegates instead of running: its record and its checked arguments. */
export interface DelegatedCall {
  readonly call: CallState;
  readonly args: unknown;
}

export interface DelegationInput {
  readonly ctx: StepContext;
  readonly caller: ToolCaller;
  readonly state: AgentState;
  /** The delegated calls of one answer, in answer order. */
  readonly calls: readonly DelegatedCall[];
  /** The arguments of a call as the log may hold them. */
  readonly loggedArgs: (call: CallState) => unknown;
}

/** What the tool step does with the delegated calls of an answer. */
export interface Delegation {
  /** The refused calls with how each closes; nothing starts for them. */
  readonly refused: readonly {
    readonly call: CallState;
    readonly ending: CallEnding;
  }[];
  /** How many calls were accepted. */
  readonly accepted: number;
  /** How the step ends after the accepted calls start: whether the agent has something to do beside their work. */
  readonly outcome: 'wait' | 'continue';
  /** Starts accepted work in the step's commit; null — none accepted. */
  readonly open: ((effects: StepEffects) => Promise<void>) | null;
}

/**
 * How the last single `task` given to the final subagent ended, and its last message.
 */
export interface FinalSubagentReport {
  readonly status: 'completed' | 'failed' | 'stopped';
  /** The subagent's last message; a failed or stopped subagent has none. */
  readonly text: string | null;
}

/** The subagent whose answer ends the run, with the report of its last single `task`; `null` — none was given, or it still
 * works. */
export interface FinalAnswer {
  readonly subagent: string;
  readonly report: FinalSubagentReport | null;
}
