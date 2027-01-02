import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  type CliChange,
  type CliDecision,
  type CliLedState,
  type CliSnapshot,
  type Confirmation,
  type DecisionRequest,
  type HistoryEntry,
  type PendingMessage,
} from '@overture-os/contracts';

import { cliOf } from './cli-view';
import { isActive } from './feed';
import { feedAgentIdOf, statusOf, type FeedView } from './to-feed';

/** What the computer that leads a conversation holds of it besides the text being written. */
export type CliLed = Pick<CliSnapshot, 'entries' | 'state'>;

/**
 * The user's answer to a card of any kind. `forSession` — «allow until the reply ends», only on a permission of a CLI,
 * which its computer alone takes.
 */
export type CardAnswer = DecisionRequest & { readonly forSession?: true };

type CliCard = CliLedState['cards'][number];

/** The conversation after a change of its entries or its state. */
export function changedLed(
  led: CliLed,
  change: Exclude<CliChange, { kind: 'text' }>,
): CliLed {
  return change.kind === 'state'
    ? { ...led, state: change.state }
    : {
        ...led,
        entries: [
          ...led.entries.filter(({ seq }) => seq < change.from),
          ...change.entries,
        ],
      };
}

/** The entry is the same one under any number: its seq on the computer may differ from the one the server gives. */
const entryKey = ({ kind, createdAt }: HistoryEntry): string =>
  `${kind}:${createdAt}`;

/** The entries the earlier view did not show. */
export function newEntries(
  previous: FeedView,
  entries: readonly HistoryEntry[],
): HistoryEntry[] {
  const known = new Set(previous.entries.map(entryKey));
  return entries.filter((entry) => !known.has(entryKey(entry)));
}

function resolutionOf(
  answer: CliDecision,
  args: unknown,
): NonNullable<Confirmation['resolution']> {
  return {
    approve: answer.kind !== 'deny',
    args,
    ...(answer.kind === 'allow_session' && { forSession: true as const }),
    ...(answer.kind === 'form' && { answers: answer.answers }),
  };
}

function confirmationOf(
  { request, call, createdAt, decision }: CliCard,
  agent: Pick<Confirmation, 'agentId' | 'description'>,
): Confirmation {
  const card = {
    ...agent,
    decisionId: request.requestId,
    callId: request.callId,
    origin: null,
    tool: call.name,
    server: null,
    args: call.args,
    status: decision === null ? ('open' as const) : ('resolved' as const),
    resolution: decision && resolutionOf(decision.answer, call.args),
    createdAt,
    resolvedAt: decision?.decidedAt ?? null,
  };

  switch (request.kind) {
    case 'permission':
      return {
        ...card,
        kind: AGENTS_CLI_PERMISSION_CONFIRMATION,
        content: request,
      };
    case 'question':
      return {
        ...card,
        kind: AGENTS_QUESTION_CONFIRMATION,
        content: request.questions,
      };
    case 'plan':
      return { ...card, kind: AGENTS_CLI_PLAN_CONFIRMATION, content: request };
  }
}

/** The user's answer to a card of a CLI as its computer takes it. */
export function cliDecisionOf({
  approve,
  forSession,
  answers,
}: CardAnswer): CliDecision {
  if (!approve) return { kind: 'deny' };
  if (answers !== undefined) return { kind: 'form', answers };

  return { kind: forSession === true ? 'allow_session' : 'allow' };
}

/** The cards of the computer in place of the server's own of the same agent that it does not hold any more. */
function decisionsOf(
  view: FeedView,
  cards: readonly CliCard[],
): Confirmation[] {
  const agentId = feedAgentIdOf(view);
  const held = new Set(cards.map(({ request }) => request.requestId));

  const description =
    view.kind === 'agent' ? view.agent.description : (view.thread.title ?? '');

  return [
    ...view.decisions.filter(
      (decision) =>
        !held.has(decision.decisionId) &&
        (decision.agentId !== agentId || decision.status !== 'open'),
    ),
    ...cards.map((card) => confirmationOf(card, { agentId, description })),
  ];
}

const pendingOf = (queue: CliLedState['queue']): PendingMessage[] =>
  queue.map((message) => ({ ...message, source: 'user', mentions: [] }));

/** The status of the turn that runs here; null — none does. */
function runningStatus({ turn, cards }: CliLedState) {
  if (turn.status === 'idle') return null;

  return cards.some(({ decision }) => decision === null)
    ? 'awaiting_confirmation'
    : 'working';
}

/**
 * The view of the server with what its computer knows better: the entries the server has not told, the turn, the cards,
 * the queue and the model. `lastSeq` — the last entry read from the server.
 */
export function withCliLed(
  view: FeedView,
  lastSeq: number,
  { entries, state }: CliLed,
): FeedView {
  const server = cliOf(view);
  if (server === null) return view;

  const running = runningStatus(state);

  // Before the server hears of the end of a turn it still takes the conversation for a working one.
  const ended = isActive(statusOf(view) ?? 'idle') && !server.firstPending;

  const shared = {
    entries: [...view.entries, ...entries.filter(({ seq }) => seq > lastSeq)],
    pending: pendingOf(state.queue),
    decisions: decisionsOf(view, state.cards),
  };

  const cli = { ...server, ...state.choice, offline: false };
  if (view.kind === 'agent') {
    const status = running ?? (ended ? 'completed' : view.agent.status);
    return { ...view, ...shared, cli, agent: { ...view.agent, status } };
  }

  return {
    ...view,
    ...shared,
    chat: {
      ...view.chat,
      cli,
      status: running ?? (ended ? 'idle' : view.chat.status),
      compactable: running === null && !cli.firstPending && !cli.pluginOff,
    },
  };
}
