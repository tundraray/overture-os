import {
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  type ScheduleAccess,
  ScheduleAccessSchema,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  type ToolPair,
  type ToolRefusalReason,
  ToolRefusalReasonSchema,
  type ToolOutcome,
  ToolOutcomeSchema,
} from '@overture-os/contracts';

import type { ToolGrant } from '../../session/history-entries';
import type { Attendance } from '../../tools/tool';

/** What the rule decides on, read by the step before it (improvements design-server.md KD-1, KD-2). */
export interface CallRuleFacts {
  /** The pair of an MCP tool; `null` for `run_code`, a script, a library write and every other built-in tool. */
  readonly pair: ToolPair | null;
  /** The kind of the card the tool built. */
  readonly cardKind: string;
  /** Who answers the card, with the permission of a schedule's run. */
  readonly attendance: Attendance;
  /** The pairs allowed to the conversation (`granted_tools` of the root). */
  readonly conversationPairs: readonly ToolPair[];
}

/** What becomes of a call that needs a card and has no decision of the user. */
export type CallRuling =
  | { readonly kind: 'send'; readonly grant: ToolGrant }
  | {
      readonly kind: 'refuse';
      readonly reason: typeof ToolRefusalReasonSchema.enum.unattended;
      /** What the model reads. */
      readonly text: string;
    }
  | { readonly kind: 'card' };

/** What the model reads for a changing call refused in a `read` schedule's run (chat-scheduling, «How the call rule works»). */
const READ_ONLY_TEXT =
  'This run was started by a schedule that may only read, so this call was not made. ' +
  'Finish without it and describe in your answer the change it would have made.';

/** What the model reads for any other card refused in a schedule's run. */
const PERSON_ONLY_TEXT =
  'This run was started by a schedule, and only the user can decide this in the conversation, so the call was not made. ' +
  'Finish without it and say in your answer that this needs the user.';

function hasPair(pairs: readonly ToolPair[], pair: ToolPair): boolean {
  return pairs.some(
    (allowed) => allowed.server === pair.server && allowed.tool === pair.tool,
  );
}

/** The changing kinds of cards, which a schedule with full access sends without asking. */
const CHANGING_CARDS: readonly string[] = [
  AGENTS_TOOL_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
];

/** Cards a schedule's run sends without asking at any level: a deep agent's brief, and a question nobody is there to answer. */
const UNASKED_IN_SCHEDULE: readonly string[] = [
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
];

/**
 * Cards only the user himself answers: an agent nobody attends never has their tools (`candidateTools`), and they are the
 * only ones a training shows, by the trainer of a test run.
 */
const ANSWERED_BY_THE_USER: readonly string[] = [
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
];

export function answeredByTheUser(cardKind: string | null): boolean {
  return cardKind !== null && ANSWERED_BY_THE_USER.includes(cardKind);
}

function unattended(text: string): Extract<CallRuling, { kind: 'refuse' }> {
  return {
    kind: 'refuse',
    reason: ToolRefusalReasonSchema.enum.unattended,
    text,
  };
}

/** The refusal of a changing call in the run of a schedule that may only read. */
export const READ_ONLY_REFUSAL = unattended(READ_ONLY_TEXT);

/**
 * What a schedule's run answers a card of this kind with at this access level: the refusal's text, or `null` — the
 * call is sent without the card.
 */
function cardRefusalText(
  cardKind: string,
  scheduleAccess: ScheduleAccess,
): string | null {
  if (UNASKED_IN_SCHEDULE.includes(cardKind)) return null;
  if (!CHANGING_CARDS.includes(cardKind)) return PERSON_ONLY_TEXT;
  return scheduleAccess === ScheduleAccessSchema.enum.full
    ? null
    : READ_ONLY_TEXT;
}

/**
 * The rule of a call that needs a card (improvements design-server.md KD-1, KD-4; chat-scheduling KD-3, «How the
 * call rule works»). In a schedule's run: a brief and an `ask_user` question (agent-guidance KD-2) are sent
 * without a card under the schedule's grant at any level; a changing kind of card is sent so at `full` and refused
 * `unattended` at `read`; any other kind is refused `unattended`. In an ordinary run: a pair of the conversation's
 * permission is sent under the conversation's grant, any other call gets its card. Where nobody attends every card is
 * refused `unattended`.
 */
export function callRule(facts: CallRuleFacts): CallRuling {
  const { attendance } = facts;
  if (attendance.kind === 'nobody') return unattended(NOBODY_ATTENDS_TEXT);
  if (attendance.kind === 'schedule') {
    const refusal = cardRefusalText(facts.cardKind, attendance.access);
    return refusal === null
      ? {
          kind: 'send',
          grant: { kind: 'schedule', scheduleId: attendance.scheduleId },
        }
      : unattended(refusal);
  }
  if (facts.pair !== null && hasPair(facts.conversationPairs, facts.pair)) {
    return { kind: 'send', grant: { kind: 'conversation' } };
  }
  return { kind: 'card' };
}

/**
 * The refusal of a call of a tool only the user's own turn makes (`AgentTool.attendedOnly`) in a schedule's run,
 * at any level (chat-scheduling KD-4): the tool builds no card, so the tools step asks this instead of `callRule`.
 */
export const ATTENDED_ONLY_REFUSAL = unattended(PERSON_ONLY_TEXT);

/** What the model reads for a card refused where nobody attends outside a training tree: a nightly review. */
const NOBODY_ATTENDS_TEXT =
  'Nobody attends this run to decide this, so the call was not made. ' +
  'Finish without it and say in your answer that this needs the user.';

/** What the rules of a call read of its tool (`toolFactsOf`). */
export interface ToolFacts {
  /** The kind of the card the tool's calls ask for (`agents.tool_confirmation` for a changing MCP tool); `null` — none. */
  readonly cardKind: string | null;
  /** Only the calls with certain arguments need the card, and the rest only read (`ToolConfirmation.withoutCard`). */
  readonly cardByArgs: boolean;
  /** The tool only reads: `AgentTool.readOnly`, an MCP tool's `readOnly`. */
  readonly readOnly: boolean;
  /** The tool is `propose_steps`, the order of steps of plan mode. */
  readonly proposesSteps: boolean;
}

/** What the model reads for a changing call refused in plan mode. */
const PLAN_NOT_APPROVED_TEXT =
  'The user asked to agree on the steps first and has not approved any yet, so this call was not made. ' +
  'Keep reading, then propose the order of steps with propose_steps, or answer in text if no change is needed.';

/** What the model reads for `propose_steps` called when plan mode is off or its steps are approved. */
const NOT_IN_PLAN_MODE_TEXT =
  'The order of steps is proposed only in plan mode, and it is not on now, so this call was not made. ' +
  'Act on the request, or answer in text.';

/**
 * Whether a call runs in the plan mode of the turn. In plan mode a reading tool and `propose_steps` run, a tool that
 * needs its card only for some calls (`run_code`) runs the calls without one, every other call is refused `plan_not_approved`.
 * Outside it only `propose_steps` is refused, `not_allowed`.
 */
export function planRefusal(
  facts: Omit<ToolFacts, 'cardKind'> & {
    /** `MessageMarks.planMode`. */
    readonly planMode: boolean;
    /** This call needs its card (`ToolRunner.needsConfirmation`). */
    readonly needsCard: boolean;
  },
): { readonly reason: ToolRefusalReason; readonly text: string } | null {
  if (facts.proposesSteps) {
    if (facts.planMode) return null;
    return {
      reason: ToolRefusalReasonSchema.enum.not_allowed,
      text: NOT_IN_PLAN_MODE_TEXT,
    };
  }
  if (!facts.planMode || facts.readOnly) return null;
  if (facts.cardByArgs && !facts.needsCard) return null;
  return {
    reason: ToolRefusalReasonSchema.enum.plan_not_approved,
    text: PLAN_NOT_APPROVED_TEXT,
  };
}

/** From this many past same calls on, a new one runs with the repeat mark (FR-06). */
const REPEAT_MARK_FROM = 1;
/** From this many past same calls on, a new one is refused `repeated_call` (FR-06). */
const REPEAT_REFUSAL_FROM = 2;

/** The tool the rule never applies to: its answer changes while the agents it lists work (DC-7). */
const EXEMPT_TOOL = 'list_agents';

/** A call as the rules compare it: the raw tool name, its MCP server (`null` for a built-in) and arguments. */
export interface RepeatCall {
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
}

/** A call before the new one: a closed call of the turn with its outcome, or passed earlier in this step without one. */
export interface PastCall extends RepeatCall {
  readonly callId: string;
  readonly outcome?: ToolOutcome;
}

export interface RepeatInput {
  readonly call: RepeatCall;
  readonly past: readonly PastCall[];
}

/** What happens to the new call; `callIds` — the past same calls, oldest first. */
export type RepeatDecision =
  | { readonly kind: 'run' }
  | { readonly kind: 'mark'; readonly callIds: readonly string[] }
  | { readonly kind: 'refuse'; readonly callIds: readonly string[] };

/** The arguments as one string with object keys sorted: `jsonb` keeps no key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)),
        )
      : inner,
  );
}

/** The same tool, server and arguments. */
function sameCall(one: RepeatCall, other: RepeatCall): boolean {
  return (
    one.tool === other.tool &&
    one.server === other.server &&
    canonical(one.args) === canonical(other.args)
  );
}

/**
 * The repeat rule (KD-5): counts the past calls of the turn with the same tool, server and arguments — a call refused by
 * the check never reached its tool and is not counted (DC-9) — and decides: none → run; one → run with the
 * mark; two or more → refuse. `list_agents` always runs (DC-7).
 */
export function repeatOf({ call, past }: RepeatInput): RepeatDecision {
  if (call.server === null && call.tool === EXEMPT_TOOL) return { kind: 'run' };
  const callIds = past
    .filter(
      (earlier) =>
        earlier.outcome !== ToolOutcomeSchema.enum.refused &&
        sameCall(earlier, call),
    )
    .map((earlier) => earlier.callId);
  if (callIds.length >= REPEAT_REFUSAL_FROM) return { kind: 'refuse', callIds };
  if (callIds.length >= REPEAT_MARK_FROM) return { kind: 'mark', callIds };
  return { kind: 'run' };
}

/** The mark the platform appends to the text of a repeated call's result (KD-1). */
export function repeatMarkText(callIds: readonly string[]): string {
  return `[repeat] You already made this call with the same arguments: ${callIds.join(', ')}.`;
}

/** The text of a `repeated_call` refusal: the past same calls and what to do instead (KD-1). */
export function repeatRefusalText(callIds: readonly string[]): string {
  return (
    `This call was already made with the same arguments: ${callIds.join(', ')}. ` +
    'Change the arguments or finish your work.'
  );
}
