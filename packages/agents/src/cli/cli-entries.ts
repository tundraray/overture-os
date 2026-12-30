import {
  type CliCallOutcome,
  type CliEvent,
  CliToolSchema,
  HistoryEventSchema,
  type ToolOutcome,
} from '@overture-os/contracts';

import { failedEvent, interruptedEvent } from '../agent/step/step-common';
import { openCalls } from '../session/call-state';
import type { NewHistoryEntry } from '../session/history';
import type { AnswerCall, HistoryEntry } from '../session/history-entries';

/** A call of a CLI that has no result yet. */
interface OpenCliCall {
  readonly call: AnswerCall;
  readonly startedAt: string;
}

/** The CLI's own calls without a result, by their id. */
export type OpenCliCalls = ReadonlyMap<string, OpenCliCall>;

const isCliCall = ({ tool, server }: AnswerCall): boolean =>
  server === null && CliToolSchema.safeParse(tool).success;

/** The calls the CLI left open in the history. */
export function openCliCalls(entries: readonly HistoryEntry[]): OpenCliCalls {
  const times = new Map(
    entries.map(({ seq, createdAt }) => [seq, createdAt.toISOString()]),
  );
  return new Map(
    openCalls(entries)
      .filter(isCliCall)
      .map(({ callId, tool, server, args, answerSeq }) => [
        callId,
        {
          call: { callId, tool, server, args },
          startedAt: times.get(answerSeq)!,
        },
      ]),
  );
}

const TOOL_OUTCOMES: Readonly<Record<CliCallOutcome, ToolOutcome>> = {
  success: 'success',
  error: 'tool_error',
  refused: 'refused',
  interrupted: 'interrupted',
  unknown: 'unknown',
};

function resultOf(
  { call, startedAt }: OpenCliCall,
  outcome: ToolOutcome,
  finishedAt: string,
): Extract<NewHistoryEntry, { kind: 'tool_result' }>['content'] {
  return {
    ...call,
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
  at: Date,
): NewHistoryEntry[] {
  return [...open.values()].map((call) => ({
    kind: 'tool_result',
    content: resultOf(call, outcome, at.toISOString()),
  }));
}

/** What a batch writes into the history, and the calls that stay open after it. */
interface CliBatchEntries {
  readonly entries: readonly NewHistoryEntry[];
  readonly open: OpenCliCalls;
}

/**
 * The events of a CLI as entries of the history, of the same kinds an agent on a model has. The end of the turn closes
 * the calls that got no result. A result of a call that is not open is left out: the call was closed before it.
 */
export function cliEntries(
  events: readonly CliEvent[],
  before: OpenCliCalls,
  { executor, at }: { readonly executor: string; readonly at: Date },
): CliBatchEntries {
  const time = at.toISOString();
  const open = new Map(before);
  const entries = events.flatMap((event): NewHistoryEntry[] => {
    switch (event.kind) {
      case 'answer': {
        const toolCalls = event.calls.map(({ callId, name, args }) => ({
          callId,
          tool: name,
          server: null,
          args,
        }));
        for (const call of toolCalls)
          open.set(call.callId, { call, startedAt: time });
        return [
          {
            kind: 'model_answer',
            content: {
              generationId: event.generationId,
              text: event.text,
              toolCalls,
              ...(event.thinking === undefined
                ? {}
                : {
                    reasoning: [
                      {
                        text: event.thinking,
                        providerMetadata: null,
                        model: executor,
                      },
                    ],
                  }),
              firstTokenAt: null,
              ...(event.parentCallId === undefined
                ? {}
                : { parentCallId: event.parentCallId }),
            },
          },
        ];
      }
      case 'result': {
        const call = open.get(event.callId);
        if (call === undefined) return [];
        open.delete(event.callId);
        return [
          {
            kind: 'tool_result',
            content: {
              ...resultOf(call, TOOL_OUTCOMES[event.outcome], time),
              text: event.text,
              ...(event.cut ? { cut: true } : {}),
              ...(event.exitCode === undefined
                ? {}
                : { exitCode: event.exitCode }),
              ...(event.withAnswer === undefined
                ? {}
                : { interruption: 'with_answer' }),
            },
          },
        ];
      }
      case 'compacted':
        return [
          {
            kind: 'event',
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
        return [...closed, ...endEvents(event)];
      }
    }
  });
  return { entries, open };
}

/**
 * How the calls a turn left open ended: `cli_failed` also stands for a program that disappeared, so what its calls did
 * is not known; any other end came from the program or from the app that stopped it.
 */
const openOutcomeOf = (
  end: Extract<CliEvent, { kind: 'end' }>,
): 'interrupted' | 'unknown' =>
  end.outcome === 'failed' && end.reason === 'cli_failed'
    ? 'unknown'
    : 'interrupted';

/** The event a turn ends with; a completed one leaves none. */
function endEvents(end: Extract<CliEvent, { kind: 'end' }>): NewHistoryEntry[] {
  switch (end.outcome) {
    case 'completed':
      return [];
    case 'interrupted':
      return [interruptedEvent(end.reason ?? null)];
    case 'failed':
      return [failedEvent(end.reason, null, end)];
  }
}
