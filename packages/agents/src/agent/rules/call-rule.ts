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
  ToolRefusalReasonSchema,
  type ToolOutcome,
  ToolOutcomeSchema,
} from '@overture-os/contracts';

import type { SendGrant } from '../../session/call-records';
import type { Attendance } from '../../tools/tool';

/** What the rule decides on, read by the step before it (improvements design-server.md KD-1, KD-2). */
export interface CallRuleFacts {
  /** The caller's root: a conversation's grant names it. */
  readonly rootId: string;
  /** The pair of an MCP tool; `null` for `run_code`, a script, a library write and every other built-in tool. */
  readonly pair: ToolPair | null;
  /** The kind of the card the tool built. */
  readonly cardKind: string;
  /** The schedule mark of the conversation's last message; `null` — the user wrote it. */
  readonly scheduleId: string | null;
  /**
   * The access level of that schedule, read by its id and the caller's owner; `read` for a deleted or another's one
   * (chat-scheduling KD-3).
   */
  readonly scheduleAccess: ScheduleAccess;
  /** The pairs allowed to the conversation (`granted_tools` of the root). */
  readonly conversationPairs: readonly ToolPair[];
}

/** What becomes of a call that needs a card and has no decision of the user. */
export type CallRuling =
  | { readonly kind: 'send'; readonly grant: SendGrant }
  | {
      readonly kind: 'refuse';
      readonly reason: typeof ToolRefusalReasonSchema.enum.unattended;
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

/** Cards a schedule's run sends without asking at any level: a deep agent's brief, and a question nobody is there to answer. */
const UNASKED_IN_SCHEDULE: readonly string[] = [
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
];

/**
 * Cards only the user himself answers: not offered where nobody can answer (`toolOffer`), and the only ones a training
 * shows, by the trainer of a test run.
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

/** The changing kinds of cards (chat-scheduling Terms): a `full` schedule's run sends them without a card. */
const CHANGING_CARDS: readonly string[] = [
  AGENTS_TOOL_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
];

function unattended(text: string): Extract<CallRuling, { kind: 'refuse' }> {
  return {
    kind: 'refuse',
    reason: ToolRefusalReasonSchema.enum.unattended,
    text,
  };
}

/**
 * What a schedule's run answers a card of this kind with at this access level: the refusal's text, or `null` — the
 * call is sent without the card. The one table both `callRule` and `toolOffer` read.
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
 * permission is sent under the conversation's grant, any other call gets its card.
 */
export function callRule(facts: CallRuleFacts): CallRuling {
  if (facts.scheduleId !== null) {
    const refusal = cardRefusalText(facts.cardKind, facts.scheduleAccess);
    return refusal === null
      ? {
          kind: 'send',
          grant: { kind: 'schedule', scheduleId: facts.scheduleId },
        }
      : unattended(refusal);
  }
  if (facts.pair !== null && hasPair(facts.conversationPairs, facts.pair)) {
    return {
      kind: 'send',
      grant: { kind: 'conversation', rootId: facts.rootId, pair: facts.pair },
    };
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

/**
 * The refusal of a call that needs a card where nobody attends and the tree is not a training (a nightly review):
 * nobody answers the card and nothing records the call, so it is refused `unattended` as in a schedule's run.
 */
export const NOBODY_ATTENDS_REFUSAL = unattended(NOBODY_ATTENDS_TEXT);

/** What the offer of a tool to the model is decided on, read once per step before the model is called. */
export interface OfferFacts {
  /** The kind of the card the tool's calls ask for (`agents.tool_confirmation` for a changing MCP tool); `null` — none. */
  readonly cardKind: string | null;
  /**
   * Only the calls with certain arguments need the card, and the rest only read (`ToolConfirmation.withoutCard`):
   * those run without it where no card can be asked.
   */
  readonly cardByArgs: boolean;
  /** `AgentTool.attendedOnly`. */
  readonly attendedOnly: boolean;
  /** The tool only reads: `AgentTool.readOnly`, an MCP tool's `readOnly` (turn-context KD-4). */
  readonly readOnly: boolean;
  /** The tool is `propose_steps`, the order of steps of plan mode (turn-context KD-4). */
  readonly proposesSteps: boolean;
  /** The tool is `start_trainer`. */
  readonly startsTrainer: boolean;
  /** `MessageMarks.awaitsTrainer`. */
  readonly awaitsTrainer: boolean;
  /** The step is the root's own, and its last message is in plan mode with no approved order of steps after it. */
  readonly planMode: boolean;
  /** Who answers the step's cards: the user, a schedule at its level, or nobody. */
  readonly attendance: Attendance;
}

/** Whether the model is offered a tool: whole, only as it reads without its card (`without_card`), or not at all. */
export type ToolOffer =
  | { readonly kind: 'offered' }
  | { readonly kind: 'without_card' }
  | {
      readonly kind: 'hidden';
      readonly reason:
        | 'unattended'
        | 'nobody_to_answer'
        | 'plan_not_approved'
        | 'not_in_plan_mode'
        | 'trainer_not_awaited';
    };

/** What the model reads for a changing call refused in plan mode (turn-context FR-03). */
const PLAN_NOT_APPROVED_TEXT =
  'The user asked to agree on the steps first and has not approved any yet, so this call was not made. ' +
  'Keep reading, then propose the order of steps with propose_steps, or answer in text if no change is needed.';

/** What of a tool decides it in plan mode: the same facts for its offer and for its calls. */
type PlanToolFacts = Pick<
  OfferFacts,
  'readOnly' | 'proposesSteps' | 'cardByArgs'
>;

/**
 * Whether a call runs in plan mode (turn-context KD-4, Invariant 1): a reading tool and `propose_steps` do, a tool
 * that needs its card only for some calls (`run_code`) runs the calls without one, every other call is refused
 * `plan_not_approved` — also of a tool the model was not offered. Outside plan mode nothing is refused here.
 */
export function planRefusal(
  facts: PlanToolFacts & {
    readonly planMode: boolean;
    /** This call needs its card (`ToolRunner.needsConfirmation`). */
    readonly needsCard: boolean;
  },
): {
  readonly reason: typeof ToolRefusalReasonSchema.enum.plan_not_approved;
  readonly text: string;
} | null {
  if (!facts.planMode || facts.readOnly || facts.proposesSteps) return null;
  if (facts.cardByArgs && !facts.needsCard) return null;
  return {
    reason: ToolRefusalReasonSchema.enum.plan_not_approved,
    text: PLAN_NOT_APPROVED_TEXT,
  };
}

/**
 * The offer of plan mode, by the table of `planRefusal`: `propose_steps` only in plan mode; in it, a tool none of
 * whose calls would run is hidden and one whose calls without a card run is offered `without_card`; `null` — plan
 * mode leaves the tool to the other rules.
 */
function planOffer(facts: OfferFacts): ToolOffer | null {
  if (facts.proposesSteps)
    return facts.planMode
      ? null
      : { kind: 'hidden', reason: 'not_in_plan_mode' };
  if (!facts.planMode || facts.readOnly) return null;
  return facts.cardByArgs
    ? { kind: 'without_card' }
    : { kind: 'hidden', reason: 'plan_not_approved' };
}

/**
 * Whether a tool is offered to the model: a tool whose every call would be refused, or answered by nobody, for a
 * reason known before the model is called is not offered at all. Decided from the same tables the calls are ruled
 * by, so the two cannot differ: `cardRefusalText` of `callRule`, and `attendedOnly` of `ATTENDED_ONLY_REFUSAL`.
 *
 * - A card only the user answers himself — a question (`ask_user`), a connection (`connect_server`), the plan and the
 *   offer of a test run — where nobody can answer, a schedule's run, a training or a nightly review: hidden (personal-token KD-3).
 * - Plan mode (`planOffer`): only reading tools, `run_code` without its card and `propose_steps`, which is hidden
 *   outside plan mode.
 * - `start_trainer` is hidden unless the answered message asks for the trainer and none was started for it.
 * - In a schedule's run: an `attendedOnly` tool is hidden; a tool whose card the run refuses is hidden when every
 *   call of it needs the card, and offered `without_card` when only some do (`run_code`: its `write` class).
 * - Everything else is offered: what a call's arguments, the user's rights at the send or the user decide
 *   stays the call's.
 */
export function toolOffer(facts: OfferFacts): ToolOffer {
  const { cardKind, attendance } = facts;
  if (answeredByTheUser(cardKind) && attendance.kind !== 'user')
    return { kind: 'hidden', reason: 'nobody_to_answer' };
  if (facts.startsTrainer && !facts.awaitsTrainer)
    return { kind: 'hidden', reason: 'trainer_not_awaited' };
  const plan = planOffer(facts);
  if (plan !== null) return plan;
  if (attendance.kind !== 'schedule') return { kind: 'offered' };
  if (facts.attendedOnly) return { kind: 'hidden', reason: 'unattended' };
  if (
    cardKind === null ||
    cardRefusalText(cardKind, attendance.access) === null
  )
    return { kind: 'offered' };
  return facts.cardByArgs
    ? { kind: 'without_card' }
    : { kind: 'hidden', reason: 'unattended' };
}

/** From this many past same calls on, a new one runs with the repeat mark (FR-06). */
const REPEAT_MARK_FROM = 1;
/** From this many past same calls on, a new one is refused `repeated_call` (FR-06). */
const REPEAT_REFUSAL_FROM = 2;

/** The tool the rule never applies to: its answer changes while the agents it lists work (DC-7). */
const EXEMPT_TOOL = 'list_agents';

/** A call as the rule compares it: the raw tool name, its MCP server (`null` for a built-in) and arguments. */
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

/**
 * The repeat rule (KD-5): counts the past calls of the turn with the same tool, server and arguments — a call refused by
 * the check never reached its tool and is not counted (DC-9) — and decides: none → run; one → run with the
 * mark; two or more → refuse. `list_agents` always runs (DC-7).
 */
export function repeatOf({ call, past }: RepeatInput): RepeatDecision {
  if (call.server === null && call.tool === EXEMPT_TOOL) return { kind: 'run' };
  const args = canonical(call.args);
  const callIds = past
    .filter(
      (earlier) =>
        earlier.outcome !== ToolOutcomeSchema.enum.refused &&
        earlier.tool === call.tool &&
        earlier.server === call.server &&
        canonical(earlier.args) === args,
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
