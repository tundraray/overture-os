import type {
  AgentStatus,
  ChatStatus,
  DeltaKind,
  HistoryEntry,
} from '@overture-os/contracts';

/**
 * A part of `delta`: `generationId` — the model call it belongs to; `offset` is the length of its text before it — of
 * its kind's, or of its tool call's arguments — `at` — when it came (ms).
 */
export type DraftPart = {
  generationId: string;
  offset: number;
  text: string;
  at: number;
} & (
  | { kind: Exclude<DeltaKind, 'tool_args'> }
  | { kind: 'tool_args'; callId: string; tool: string }
);

/** A tool call the model is writing: the raw JSON text of its arguments so far and when its first part came (ms). */
export type DraftCall = {
  callId: string;
  tool: string;
  args: string;
  at: number;
};

/**
 * The observed model call as its parts arrive (model-catalogue KD-5): its `generationId`, which its stored answer
 * carries too, the answer's text and the reasoning, each with the time its first part came — the reasoning row's
 * duration until the step is stored — and the tool calls being written, in the order their first parts came.
 */
export type Draft = {
  generationId: string;
  text: string;
  reasoning: string;
  textAt: number | null;
  reasoningAt: number | null;
  calls: readonly DraftCall[];
};

/** The draft a part writes into: the current one when the part is of its model call, else a new empty one. */
function draftOf(draft: Draft | null, part: DraftPart): Draft {
  return draft !== null && draft.generationId === part.generationId
    ? draft
    : {
        generationId: part.generationId,
        text: '',
        reasoning: '',
        textAt: null,
        reasoningAt: null,
        calls: [],
      };
}

/** A call's arguments part by the same offset rule as a text: starts the call anew, appends, or is dropped. */
function applyCallPart(
  draft: Draft | null,
  part: Extract<DraftPart, { kind: 'tool_args' }>,
): Draft | null {
  const current = draftOf(draft, part);
  const index = current.calls.findIndex((call) => call.callId === part.callId);
  const call = current.calls[index];
  if (part.offset !== 0 && part.offset !== call?.args.length) return draft;
  const next: DraftCall =
    part.offset === 0
      ? { callId: part.callId, tool: part.tool, args: part.text, at: part.at }
      : { ...call, args: call.args + part.text };
  return {
    ...current,
    calls:
      index === -1
        ? [...current.calls, next]
        : current.calls.map((other, at) => (at === index ? next : other)),
  };
}

/**
 * A part of another model call than the draft's writes into a new draft. Then, for each kind on its own, and for each
 * tool call's arguments on their own: `offset` 0 starts that text anew, an `offset` equal to its length appends, any
 * other part is dropped and leaves the draft as it was — a part delivered twice or after a gap neither doubles nor
 * loses text, and the answer's first part keeps the reasoning before it.
 */
export function applyDraftPart(
  draft: Draft | null,
  part: DraftPart,
): Draft | null {
  if (part.kind === 'tool_args') return applyCallPart(draft, part);
  const current = draftOf(draft, part);
  if (part.kind === 'text') {
    if (part.offset === 0)
      return { ...current, text: part.text, textAt: part.at };
    return part.offset === current.text.length
      ? { ...current, text: current.text + part.text }
      : draft;
  }
  if (part.offset === 0)
    return { ...current, reasoning: part.text, reasoningAt: part.at };
  return part.offset === current.reasoning.length
    ? { ...current, reasoning: current.reasoning + part.text }
    : draft;
}

/** A reasoning the feed saw live (chat-elements KD-4, Invariant 5): when it began and ended, ms. */
export type ReasoningTime = { startedAt: number; completedAt: number };

/**
 * The reasoning times after a read that brought `added` entries: once they take the draft's place, the draft's
 * reasoning goes under the new model answer of the draft's model call — its stored step — and lasts until the
 * answer's first part, or until `now` when the step ended without text.
 */
export function reasoningTimesAfterRead({
  times,
  draft,
  added,
  now,
}: {
  times: ReadonlyMap<number, ReasoningTime>;
  draft: Draft | null;
  added: readonly HistoryEntry[];
  now: number;
}): ReadonlyMap<number, ReasoningTime> {
  const startedAt = draft?.reasoningAt ?? null;
  if (draft === null || startedAt === null) return times;
  const answer = added.find(
    (entry) =>
      entry.kind === 'model_answer' &&
      entry.content.generationId === draft.generationId &&
      entry.content.reasoning !== null,
  );
  if (answer === undefined) return times;
  const completedAt =
    draft.textAt !== null && draft.textAt >= startedAt ? draft.textAt : now;
  return new Map(times).set(answer.seq, { startedAt, completedAt });
}

const sameCalls = (
  a: readonly DraftCall[] = [],
  b: readonly DraftCall[] = [],
): boolean =>
  a.length === b.length &&
  a.every(
    (call, index) =>
      call.callId === b[index].callId && call.args === b[index].args,
  );

const sameDraft = (a: Draft | null, b: Draft | null): boolean =>
  a?.generationId === b?.generationId &&
  a?.text === b?.text &&
  a?.reasoning === b?.reasoning &&
  sameCalls(a?.calls, b?.calls);

/**
 * The draft after a successful read: the stored answer of its model call, among the new entries, replaces it; an
 * answer of another call does not, since the draft's call may have started while the read was on the way. A view
 * whose agent is not `working` says no model step is in flight, so a draft the read found unchanged (a `delta` that
 * came after its stored answer, or a call that failed without one) is a leftover. A draft whose answer or reasoning
 * changed while the read was on the way belongs to a step that started after the server built the view, and stays.
 */
export function draftAfterRead({
  draftAtStart,
  draft,
  added,
  status,
}: {
  draftAtStart: Draft | null;
  draft: Draft | null;
  added: readonly HistoryEntry[];
  status: ChatStatus | AgentStatus | null;
}): Draft | null {
  if (draft === null) return null;
  const stored = added.some(
    (entry) =>
      entry.kind === 'model_answer' &&
      entry.content.generationId === draft.generationId,
  );
  if (stored) return null;
  return status !== 'working' && sameDraft(draft, draftAtStart) ? null : draft;
}
