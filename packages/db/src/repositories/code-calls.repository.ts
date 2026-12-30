import { and, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';

import {
  ToolOutcomeSchema,
  type ToolOutcome,
  type ToolRefusalReason,
} from '@overture-os/contracts';

import type { Db } from '../db';
import { codeCalls } from '../schema';

/** One call of an agent: its session and the call id its provider gave. */
export interface CallKey {
  readonly taskId: string;
  readonly callId: string;
}

/** One tool call a `run_code` script asked for, written before it goes to its server (KD-6). */
export interface NewCodeCall {
  readonly taskId: string;
  /** `callId` of the `run_code` call. */
  readonly runCallId: string;
  /** Number of the call within its run. */
  readonly seq: number;
  readonly tool: string;
  /** MCP server id; null for built-in and registered tools. */
  readonly server: string | null;
  readonly args: unknown;
}

/** One call from code: the key of its row. */
export interface CodeCallKey {
  readonly taskId: string;
  readonly runCallId: string;
  readonly seq: number;
}

/** How a call from code ends. */
export interface CodeCallEnding {
  readonly outcome: ToolOutcome;
  readonly refusalReason?: ToolRefusalReason;
  readonly finishedAt: Date;
}

/** One call of a run with how it ended; `outcome` is `null` while it is open. */
export type CodeCallOfRun = Pick<
  typeof codeCalls.$inferSelect,
  'tool' | 'server' | 'args' | 'outcome' | 'refusalReason'
>;

/** An external call with its run. */
export type ExternalCallOfRun = CallKey & CodeCallOfRun;

const CALL_OF_RUN = {
  tool: codeCalls.tool,
  server: codeCalls.server,
  args: codeCalls.args,
  outcome: codeCalls.outcome,
  refusalReason: codeCalls.refusalReason,
};

function byRun(run: CallKey) {
  return and(
    eq(codeCalls.conversationId, run.taskId),
    eq(codeCalls.runCallId, run.callId),
  );
}

function byKey(call: CodeCallKey) {
  return and(
    eq(codeCalls.conversationId, call.taskId),
    eq(codeCalls.runCallId, call.runCallId),
    eq(codeCalls.seq, call.seq),
  );
}

/**
 * Drizzle queries of `code_calls`: the audit of the calls a script
 * made, one row per request, of the `run_code` call `(conversation_id, run_call_id)` of its session (KD-6). A row
 * gets at most one outcome (Invariant 4): every closing write is guarded by `outcome is null`.
 */
export class CodeCallsRepository {
  constructor(private readonly db: Db) {}

  /** Writes the open row of a call; the caller writes it through the step's `guard`. */
  async open(call: NewCodeCall): Promise<void> {
    const { taskId, ...row } = call;
    await this.db.client
      .insert(codeCalls)
      .values({ ...row, conversationId: taskId });
  }

  /**
   * Closes the row with its outcome: one UPDATE — a record that the call ended or was cancelled, not a new action (Flow 4). `false`
   * when the row was already closed.
   */
  async close(call: CodeCallKey, ending: CodeCallEnding): Promise<boolean> {
    const closed = await this.db.client
      .update(codeCalls)
      .set({
        outcome: ending.outcome,
        refusalReason: ending.refusalReason ?? null,
        finishedAt: ending.finishedAt,
      })
      .where(and(byKey(call), isNull(codeCalls.outcome)))
      .returning({ seq: codeCalls.seq });
    return closed.length > 0;
  }

  /** The calls of one run in the order the script made them. */
  ofRun(run: CallKey): Promise<CodeCallOfRun[]> {
    return this.db.client
      .select(CALL_OF_RUN)
      .from(codeCalls)
      .where(byRun(run))
      .orderBy(codeCalls.seq);
  }

  /** The external calls of the runs, those of one run in the order its script made them. */
  async externalOfRuns(runs: readonly CallKey[]): Promise<ExternalCallOfRun[]> {
    if (runs.length === 0) return [];
    return this.db.client
      .select({
        taskId: codeCalls.conversationId,
        callId: codeCalls.runCallId,
        ...CALL_OF_RUN,
      })
      .from(codeCalls)
      .where(and(isNotNull(codeCalls.server), or(...runs.map(byRun))))
      .orderBy(codeCalls.seq);
  }

  /** Closes every open row of a run that ended as `unknown`: nobody saw the server's answer. */
  async closeOpenOfRun(run: CallKey): Promise<void> {
    await this.db.client
      .update(codeCalls)
      .set({
        outcome: ToolOutcomeSchema.enum.unknown,
        finishedAt: sql`now()`,
      })
      .where(and(byRun(run), isNull(codeCalls.outcome)));
  }
}
