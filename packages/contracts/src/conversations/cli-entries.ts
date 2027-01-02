import {
  HistoryEventSchema,
  type HistoryEntryKind,
  type ToolOutcome,
} from '../agents/agents';

import type { AnswerToolCall, HistoryEntry } from './chat';
import type { CliCallOutcome, CliDecision } from './cli';
import type { CliEvent } from './cli-events';

/** The events of a CLI as entries of its conversation's history. */

type EventOf<Kind extends CliEvent['kind']> = Extract<CliEvent, { kind: Kind }>;
type EntryContent<Kind extends HistoryEntryKind> = Extract<
  HistoryEntry,
  { kind: Kind }
>['content'];

/** A call as the history opens it; whether it still runs is for the reader to add. */
type CliEntryCall = Omit<AnswerToolCall, 'state'>;

/** The content of each kind of entry, in the part its stored and its shown forms share. */
interface CliEntryContents {
  /** Words of the server: an entry only by its place, their content is in the server's queue. */
  server_message: { readonly messageId: string };
  user_message: EntryContent<'user_message'>;
  model_answer: Omit<EntryContent<'model_answer'>, 'toolCalls'> & {
    readonly toolCalls: readonly CliEntryCall[];
  };
  action_call: {
    readonly call: CliEntryCall & Required<Pick<CliEntryCall, 'action'>>;
  };
  /** `fileId` — the file the action uploaded, whose summary the server knows. */
  tool_result: EntryContent<'tool_result'> & { readonly fileId?: string };
  /** Nobody is shown this entry. */
  tool_decision: {
    readonly callId: string;
    readonly approved: boolean;
    readonly forSession?: true;
  };
  event: EntryContent<'event'>;
}

/** One entry an event writes, with the time of the event. */
export type CliEntry = {
  readonly [Kind in keyof CliEntryContents]: {
    readonly kind: Kind;
    readonly createdAt: string;
    readonly content: CliEntryContents[Kind];
  };
}[keyof CliEntryContents];

/** A call of a CLI, its own or of a plugin's action, that has no result yet. */
export interface OpenCliCall {
  readonly call: CliEntryCall;
  readonly startedAt: string;
  /** The requests about the call that wait for a decision. */
  readonly requestIds: readonly string[];
  /** The history holds a decision about the call: it keeps one at most. */
  readonly decided: boolean;
}

/** The calls without a result by their id, in the order they were made. */
export type OpenCliCalls = ReadonlyMap<string, OpenCliCall>;

const TOOL_OUTCOMES: Readonly<Record<CliCallOutcome, ToolOutcome>> = {
  success: 'success',
  error: 'tool_error',
  refused: 'refused',
  interrupted: 'interrupted',
  unknown: 'unknown',
};

function resultOf(
  { call: { callId, tool, server, args }, startedAt }: OpenCliCall,
  outcome: ToolOutcome,
  finishedAt: string,
): EntryContent<'tool_result'> {
  return {
    callId,
    tool,
    server,
    args,
    outcome,
    refusalReason: null,
    refusalDetail: null,
    text: null,
    startedAt,
    finishedAt,
    file: null,
    sources: [],
  };
}

/** The results of calls whose own never came. */
export function closedCliCalls(
  open: OpenCliCalls,
  outcome: Extract<ToolOutcome, 'interrupted' | 'unknown'>,
  at: string,
): CliEntry[] {
  return [...open.values()].map((call) => ({
    kind: 'tool_result',
    createdAt: at,
    content: resultOf(call, outcome, at),
  }));
}

const opened = (call: CliEntryCall, startedAt: string): OpenCliCall => ({
  call,
  startedAt,
  requestIds: [],
  decided: false,
});

function messageEntries(
  event: EventOf<'message'>,
  conversationId: string,
): CliEntry[] {
  const { at } = event;
  if ('messageId' in event) {
    const { messageId } = event;
    // The first message of a conversation already stands in its history.
    return messageId === conversationId
      ? []
      : [{ kind: 'server_message', createdAt: at, content: { messageId } }];
  }

  const { text, files } = event;
  return [
    {
      kind: 'user_message',
      createdAt: at,
      content: { text, files, tools: [], mentions: [], sentAt: at },
    },
  ];
}

function answerEntry(
  { at, generationId, text, thinking, parentCallId }: EventOf<'answer'>,
  toolCalls: readonly CliEntryCall[],
): CliEntry {
  return {
    kind: 'model_answer',
    createdAt: at,
    content: {
      generationId,
      text,
      toolCalls,
      reasoning: thinking ?? null,
      firstTokenAt: null,
      ...(parentCallId === undefined ? {} : { parentCallId }),
    },
  };
}

function resultEntry(
  call: OpenCliCall,
  {
    at,
    outcome,
    text,
    cut,
    exitCode,
    withAnswer,
    timedOut,
    fileId,
  }: EventOf<'result'>,
): CliEntry {
  return {
    kind: 'tool_result',
    createdAt: at,
    content: {
      ...resultOf(call, TOOL_OUTCOMES[outcome], at),
      text,
      ...(cut ? { cut: true } : {}),
      ...(exitCode === undefined ? {} : { exitCode }),
      ...(withAnswer === undefined ? {} : { interruption: 'with_answer' }),
      ...(timedOut === undefined ? {} : { interruption: 'timed_out' }),
      ...(fileId === undefined ? {} : { fileId }),
    },
  };
}

const decisionEntry = (
  callId: string,
  kind: CliDecision['kind'],
  at: string,
): CliEntry => ({
  kind: 'tool_decision',
  createdAt: at,
  content: {
    callId,
    approved: kind !== 'deny',
    ...(kind === 'allow_session' ? { forSession: true } : {}),
  },
});

/**
 * How the calls a turn left open ended: `cli_failed` also stands for a program that disappeared, so what its calls did
 * is not known; any other end came from the program or from the app that stopped it.
 */
const openOutcomeOf = (end: EventOf<'end'>): 'interrupted' | 'unknown' =>
  end.outcome === 'failed' && end.reason === 'cli_failed'
    ? 'unknown'
    : 'interrupted';

/** The entry a turn ends with; a completed one leaves none. */
function endEntries(end: EventOf<'end'>): CliEntry[] {
  const entry = (content: Omit<EntryContent<'event'>, 'model'>): CliEntry[] => [
    {
      kind: 'event',
      createdAt: end.at,
      content: { ...content, model: null },
    },
  ];

  switch (end.outcome) {
    case 'completed':
      return [];
    case 'interrupted':
      return entry({
        event: HistoryEventSchema.enum.interrupted,
        reason: end.reason ?? null,
      });
    case 'failed': {
      const { reason, detail, resetAt } = end;
      return entry({
        event: HistoryEventSchema.enum.failed,
        reason,
        ...(detail === undefined ? {} : { detail }),
        ...(resetAt === undefined ? {} : { resetAt }),
      });
    }
  }
}

/**
 * The entries the events write into the history of `conversationId`, one for each seq they take, and the calls that stay
 * open after them. The end of a turn closes the calls that got no result. A result or a decision about a call that is
 * not open writes nothing: the call was closed before it.
 */
export function cliEntries(
  events: readonly CliEvent[],
  openCalls: OpenCliCalls,
  conversationId: string,
): { readonly entries: CliEntry[]; readonly openCalls: OpenCliCalls } {
  const open = new Map(openCalls);

  const entries = events.flatMap((event): CliEntry[] => {
    const { at } = event;

    switch (event.kind) {
      case 'message':
        return messageEntries(event, conversationId);
      case 'start':
        return [];
      case 'answer': {
        const calls = event.calls.map(({ callId, name, args }) => ({
          callId,
          tool: name,
          server: null,
          args,
        }));

        for (const call of calls) open.set(call.callId, opened(call, at));

        return [answerEntry(event, calls)];
      }
      case 'action': {
        const { callId, name, args, action } = event;
        const call = { callId, tool: name, server: null, args, action };
        open.set(callId, opened(call, at));
        return [{ kind: 'action_call', createdAt: at, content: { call } }];
      }
      case 'result': {
        const call = open.get(event.callId);
        if (call === undefined) return [];

        open.delete(event.callId);
        return [resultEntry(call, event)];
      }
      case 'request': {
        const { requestId, callId } = event.request;
        const call = open.get(callId);
        if (call !== undefined) {
          open.set(callId, {
            ...call,
            requestIds: [...call.requestIds, requestId],
          });
        }

        return [];
      }
      case 'decision': {
        const { requestId, answer } = event;

        const call = [...open.values()].find(({ requestIds }) =>
          requestIds.includes(requestId),
        );

        if (call === undefined) return [];

        const { callId } = call.call;
        const writes = answer.kind !== 'withdrawn' && !call.decided;

        open.set(callId, {
          ...call,
          requestIds: call.requestIds.filter((id) => id !== requestId),
          decided: call.decided || writes,
        });

        return writes ? [decisionEntry(callId, answer.kind, at)] : [];
      }
      case 'compacted':
        return [
          {
            kind: 'event',
            createdAt: at,
            content: {
              event: event.ok
                ? HistoryEventSchema.enum.compacted
                : HistoryEventSchema.enum.compaction_failed,
              reason: null,
              model: null,
            },
          },
        ];
      case 'end': {
        const closed = closedCliCalls(open, openOutcomeOf(event), at);
        open.clear();
        return [...closed, ...endEntries(event)];
      }
    }
  });

  return { entries, openCalls: open };
}
