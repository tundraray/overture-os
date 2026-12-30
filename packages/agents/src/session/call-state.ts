import {
  type ActionCallSource,
  procedureNameOf,
  type ToolCallState,
  ToolCallStateSchema,
} from '@overture-os/contracts';

import { mcpToolName } from '../mcp/mcp-tool';
import type {
  AnswerCall,
  HistoryContent,
  HistoryEntry,
} from './history-entries';

/** The origin of a call is recorded before any attempt to execute it. */
export type CallOrigin =
  | { readonly kind: 'model' }
  /** A call of a plugin's action the model did not make. */
  | { readonly kind: ActionCallSource }
  | {
      readonly kind: 'procedure';
      readonly procedureCallId: string;
      readonly operationId: string;
    };

/** One tool call with what its records say about it. */
export interface CallState {
  readonly callId: string;
  readonly origin: CallOrigin;
  /** The seq of the record that opened the call: a model answer, a procedure's operation or an `action_call`. */
  readonly answerSeq: number;
  /** Position of the call within its answer. */
  readonly position: number;
  readonly tool: string;
  /** MCP server id; null for built-in and registered tools. */
  readonly server: string | null;
  /** The plugin and the title of the called action; absent for every other call. */
  readonly action?: AnswerCall['action'];
  /** The user's computer the call goes to; absent for a call that goes to none. */
  readonly installationId?: AnswerCall['installationId'];
  /** The arguments the call has for the model and the tool: the ones sent when the user edited them. */
  readonly args: unknown;
  readonly state: ToolCallState;
  /** When the call went out (`tool_sent`); `null` for a call without the intent. */
  readonly sentAt: string | null;
  /**
   * The subagent tasks a sent `task` call waits for and the task of the list it names (deep-agents/design-task.md
   * KD-8); `null` for every other call. The next step of the agent closes such a call from the `child_finished`
   * of its subagents (data-model/design-runtime.md).
   */
  readonly delegation: CallDelegation | null;
  /** The closing record; `null` while the call is open. */
  readonly result: HistoryContent<'tool_result'> | null;
}

/** What the `tool_sent` of an accepted `task` call holds. */
export interface CallDelegation {
  readonly taskIds: readonly string[];
}

const {
  requested,
  awaiting_confirmation: awaiting,
  sending,
  done,
} = ToolCallStateSchema.enum;

/**
 * The agents a call launched, in launch order (chat-aui-model design-timeline.md KD-4): the child of its result
 * (`start_agent`, `start_deep_agent`, `start_trainer`, a single `task`), otherwise the subagents its `tool_sent`
 * names, in item order for a list; `undefined` when nothing was launched.
 */
export function launchedAgentIds(
  call: Pick<CallState, 'result' | 'delegation'>,
): string[] | undefined {
  const childTaskId = call.result?.childTaskId;
  if (childTaskId !== undefined) return [childTaskId];
  const taskIds = call.delegation?.taskIds ?? [];
  return taskIds.length === 0 ? undefined : [...taskIds];
}

/** A sent `task` call: never closed as unknown or interrupted, only with how its subagents stand. */
export function isDelegated(call: Pick<CallState, 'delegation'>): boolean {
  return call.delegation !== null;
}

/** The name the model called: the history keeps an MCP tool as its server and raw name. */
export function requestedName(call: {
  readonly tool: string;
  readonly server: string | null;
}): string {
  return call.server === null ? call.tool : mcpToolName(call.server, call.tool);
}

interface Folding {
  call: Omit<CallState, 'state'>;
  confirmationAsked: boolean;
}

function stateOf({ call, confirmationAsked }: Folding): ToolCallState {
  if (call.result !== null) return done;
  if (call.sentAt !== null) return sending;
  return confirmationAsked ? awaiting : requested;
}

/**
 * The tool calls of the given entries with their state, by answer and position — the one place a
 * call's state is derived (Invariants 1, 2): a `tool_result` closes the call; without one, a
 * `tool_sent` means the call may have reached its server; a `tool_confirmation` without the intent
 * means it waits for the user; otherwise it is only requested. A record whose answer is not among
 * the entries is skipped. Pure: the entries are in `seq` order, each answer before its records.
 */
export function foldCalls(entries: readonly HistoryEntry[]): CallState[] {
  const calls = new Map<string, Folding>();
  const update = (callId: string, change: (folding: Folding) => void): void => {
    const folding = calls.get(callId);
    if (folding !== undefined) change(folding);
  };

  for (const entry of entries) {
    switch (entry.kind) {
      case 'model_answer':
        entry.content.toolCalls.forEach((call, position) => {
          calls.set(call.callId, {
            call: {
              ...call,
              origin: { kind: 'model' },
              answerSeq: entry.seq,
              position,
              sentAt: null,
              delegation: null,
              result: null,
            },
            confirmationAsked: false,
          });
        });
        break;
      case 'procedure_operation': {
        const { call, procedureCallId, operationId } = entry.content;
        const parent = calls.get(procedureCallId);
        if (
          parent === undefined ||
          parent.call.origin.kind !== 'model' ||
          procedureNameOf(parent.call.tool, parent.call.server) === null ||
          parent.call.result !== null ||
          calls.has(call.callId)
        )
          break;
        calls.set(call.callId, {
          call: {
            ...call,
            origin: { kind: 'procedure', procedureCallId, operationId },
            answerSeq: entry.seq,
            position: 0,
            sentAt: null,
            delegation: null,
            result: null,
          },
          confirmationAsked: false,
        });
        break;
      }
      case 'action_call': {
        const { source, call } = entry.content;
        calls.set(call.callId, {
          call: {
            ...call,
            origin: { kind: source },
            answerSeq: entry.seq,
            position: 0,
            sentAt: null,
            delegation: null,
            result: null,
          },
          confirmationAsked: false,
        });
        break;
      }
      case 'tool_confirmation':
        update(entry.content.callId, (folding) => {
          folding.confirmationAsked = true;
        });
        break;
      case 'tool_sent':
        update(entry.content.callId, (folding) => {
          const { content } = entry;
          const args =
            content.args === undefined ? folding.call.args : content.args;
          const delegation =
            content.taskIds === undefined ? null : { taskIds: content.taskIds };
          folding.call = {
            ...folding.call,
            args,
            sentAt: content.startedAt,
            delegation,
          };
        });
        break;
      case 'tool_result':
        update(entry.content.callId, (folding) => {
          folding.call = { ...folding.call, result: entry.content };
        });
        break;
      default:
        break;
    }
  }
  return [...calls.values()].map((folding) => ({
    ...folding.call,
    state: stateOf(folding),
  }));
}

/** The calls that have no result yet, by answer and position. */
export function openCalls(entries: readonly HistoryEntry[]): CallState[] {
  return foldCalls(entries).filter((call) => call.state !== done);
}

/** Whether a sent `task` call is still open: the agent waits for its subagents and its next step closes the call. */
export function hasOpenDelegation(entries: readonly HistoryEntry[]): boolean {
  return openCalls(entries).some(isDelegated);
}
