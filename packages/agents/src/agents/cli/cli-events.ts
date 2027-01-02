import {
  cliEntries,
  HistoryEventSchema,
  type CliEntry,
  type CliEvent,
  type CliRequest,
  type OpenCliCall,
  type OpenCliCalls,
} from '@overture-os/contracts';
import type { ConversationCli } from '@overture-os/db';

import type { LedConversation } from './cli-conversation';

/** Where the CLI of a conversation is, as its events change it. */
type CliState = Pick<
  ConversationCli,
  'model' | 'effort' | 'turn' | 'lastTurnAfterSeq'
>;

/** What an event does to a card. */
type CardChange =
  | {
      readonly kind: 'open';
      readonly request: CliRequest;
      readonly call: OpenCliCall['call'];
      /** A later event of the batch closes the card. */
      readonly quiet: boolean;
    }
  | {
      readonly kind: 'close';
      readonly requestId: string;
      readonly answer: Extract<CliEvent, { kind: 'decision' }>['answer'];
    };

/** The end of a turn. */
export type TurnEnd = Extract<CliEvent, { kind: 'end' }>;

/** What the events of a batch come to. */
interface Folded {
  readonly entries: readonly CliEntry[];
  readonly cards: readonly CardChange[];
  readonly state: CliState;
  /** The calls that stay without a result. */
  readonly calls: OpenCliCalls;
  /** A turn began. */
  readonly opened: boolean;
  /** The end of the last turn with messages the batch ended; nobody waits for the end of a stopped one or of a compaction. */
  readonly end: TurnEnd | undefined;
  /** No turn runs after the batch, and the last one it ended was cut off. */
  readonly interrupted: boolean;
}

/** The mark of a cut-off turn. */
const isInterruption = (entry: CliEntry): boolean =>
  entry.kind === 'event' &&
  entry.content.event === HistoryEventSchema.enum.interrupted;

/** The event leaves the request without a card. */
const closes = (event: CliEvent, requestId: string): boolean =>
  event.kind === 'end' ||
  (event.kind === 'decision' && event.requestId === requestId);

const withRequests = (
  state: CliState,
  requests: Readonly<Record<string, string>>,
): CliState =>
  state.turn === null ? state : { ...state, turn: { ...state.turn, requests } };

/**
 * The state after the event; `lastSeq` — the seq of the last history entry before it, `isStopped` — the conversation is
 * stopped. A message of the server or a `start` opens the turn, whichever comes first, a repeated `start` changes only
 * what the program works on, and an `end` closes the turn. A turn the server has stopped stays until the computer
 * confirms the stop, and so does one that a message opens in a stopped conversation.
 */
function stateAfter(
  state: CliState,
  event: CliEvent,
  lastSeq: number,
  isStopped: boolean,
): CliState {
  const { turn } = state;
  if (turn?.stopped) return state;
  if (event.kind === 'end') return { ...state, turn: null };
  if (event.kind === 'start') {
    const { at, model, effort, compact } = event;
    const beginsMessages = !compact && (turn === null || turn.compact);
    return {
      model,
      effort,
      turn: { startedAt: at, requests: {}, ...turn, compact },
      lastTurnAfterSeq: beginsMessages ? lastSeq : state.lastTurnAfterSeq,
    };
  }
  if (turn === null && event.kind === 'message' && 'messageId' in event) {
    return {
      ...state,
      turn: {
        startedAt: event.at,
        compact: false,
        requests: {},
        ...(isStopped && { stopped: true }),
      },
      lastTurnAfterSeq: lastSeq,
    };
  }

  return state;
}

/**
 * Works out what the events of a conversation change; `openCalls` — its calls without a result before them. Of a turn
 * the server has stopped only the history goes on: its mark stands already, and nobody is called to a card.
 */
export function foldEvents(
  events: readonly CliEvent[],
  { task, cli }: LedConversation,
  lastSeq: number,
  openCalls: OpenCliCalls,
): Folded {
  const entries: CliEntry[] = [];
  const cards: CardChange[] = [];
  let calls = openCalls;
  let state: CliState = cli;
  let opened = false;
  let end: TurnEnd | undefined;
  let interrupted = false;

  for (const [index, event] of events.entries()) {
    const { turn } = state;

    state = stateAfter(
      state,
      event,
      lastSeq + entries.length,
      task.status === 'stopped',
    );

    const isStopped = state.turn?.stopped === true;
    opened ||= turn === null && state.turn !== null && !isStopped;
    const made = cliEntries([event], calls, task.taskId);

    entries.push(
      ...made.entries.filter((entry) => !isStopped || !isInterruption(entry)),
    );

    calls = made.openCalls;
    const requests = turn?.requests ?? {};

    if (event.kind === 'request') {
      const { request } = event;
      const { requestId, callId } = request;
      const call = calls.get(callId)?.call;
      if (call === undefined) continue;

      state = withRequests(state, { ...requests, [requestId]: callId });
      if (isStopped) continue;

      const quiet = events
        .slice(index + 1)
        .some((later) => closes(later, requestId));

      cards.push({ kind: 'open', request, call, quiet });
    } else if (event.kind === 'decision') {
      const { requestId, answer } = event;
      const { [requestId]: callId, ...others } = requests;
      if (callId === undefined) continue;

      state = withRequests(state, others);
      if (!isStopped) cards.push({ kind: 'close', requestId, answer });
    } else if (event.kind === 'end' && !isStopped) {
      cards.push(
        ...Object.keys(requests).map((requestId) => ({
          kind: 'close' as const,
          requestId,
          answer: { kind: 'withdrawn' as const },
        })),
      );

      if (turn?.compact !== true) end = event;

      interrupted = event.outcome === 'interrupted';
    }
  }

  return {
    entries,
    cards,
    state,
    calls,
    opened,
    end,
    interrupted: interrupted && state.turn === null,
  };
}
