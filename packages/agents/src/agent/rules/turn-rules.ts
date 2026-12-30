import { endsTurn, RETRY_CONTINUED_REASON } from '@overture-os/contracts';

import type { FinalSubagentReport } from '../step/delegation';
import type { CallState } from '../../session/call-state';
import {
  type HistoryContent,
  type HistoryEntry,
  withoutCallsOf,
} from '../../session/history-entries';
import type { DocumentRow } from '@overture-os/db';

/** A call with its result. */
type ClosedCall = CallState & {
  readonly result: NonNullable<CallState['result']>;
};

/** The entry is the chat's request to go on from the cut-off answer right before it. */
export const asksToGoOn = (entry: HistoryEntry | undefined): boolean =>
  entry?.kind === 'notice' && entry.content.goesOn === true;

/**
 * The last entry that says something in the conversation: not an event, a platform message, a compaction or a press of
 * a button.
 */
export function lastWord(
  entries: readonly HistoryEntry[],
): HistoryEntry | undefined {
  return withoutCallsOf(entries, 'action_call').findLast(
    ({ kind }) =>
      kind !== 'event' && kind !== 'platform_message' && kind !== 'compaction',
  );
}

/**
 * The model answers the chat's request to go on from a cut-off answer: since it, only events, platform messages and a
 * compaction were written. Without a word to add the cut-off answer was whole.
 */
export function goesOnFromCut(entries: readonly HistoryEntry[]): boolean {
  return asksToGoOn(lastWord(entries));
}

const endsTurnEntry = (entry: HistoryEntry): boolean =>
  entry.kind !== 'platform_message' && endsTurn(entry);

/** Someone waits for the model's answer to the entry: a word to it, a call of its own or a retry of a failed turn. */
function awaitsAnswer(entry: HistoryEntry): boolean {
  switch (entry.kind) {
    case 'platform_message':
    case 'compaction':
      return false;
    case 'event':
      return (
        entry.content.event === 'continued' &&
        entry.content.reason === RETRY_CONTINUED_REASON
      );
    default:
      return true;
  }
}

/**
 * The user pressed a button since the last turn ended, and nothing after that end waits for an answer: the
 * conversation is at rest, and the model is not called about the press.
 */
export function restsAfterPress(entries: readonly HistoryEntry[]): boolean {
  const sinceTurnEnd = (all: readonly HistoryEntry[]): HistoryEntry[] =>
    all.slice(all.findLastIndex(endsTurnEntry) + 1);
  return (
    sinceTurnEnd(entries).some(({ kind }) => kind === 'action_call') &&
    !sinceTurnEnd(withoutCallsOf(entries, 'action_call')).some(awaitsAnswer)
  );
}

/** A deep agent was asked for its report document since its last start or continuation. */
export function remindedOfReport(entries: readonly HistoryEntry[]): boolean {
  return (
    entries.findLast(
      (entry) =>
        (entry.kind === 'notice' && entry.content.asksReport === true) ||
        (entry.kind === 'event' && entry.content.event === 'continued'),
    )?.kind === 'notice'
  );
}

/**
 * The closed calls of the agent's current turn, which the repeat rule counts and the source numbers go on from:
 * the calls requested after the last entry of the visible history that ends a turn. A cut-off answer the chat goes on
 * from ends none: the user reads it and the rest as one answer. A press of a button is not the agent's call.
 */
export function closedCallsOfTurn(state: {
  readonly entries: readonly HistoryEntry[];
  readonly calls: readonly CallState[];
}): ClosedCall[] {
  const entries = withoutCallsOf(state.entries, 'action_call');
  const turnEnd =
    entries.findLast(
      (entry, index) => endsTurnEntry(entry) && !asksToGoOn(entries[index + 1]),
    )?.seq ?? 0;
  return state.calls.filter(
    (call): call is ClosedCall =>
      call.origin.kind !== 'button' &&
      call.answerSeq > turnEnd &&
      call.result !== null,
  );
}

export interface EndOfTurnInput {
  /** Children of the agent that have not finished. */
  readonly unfinishedChildren: number;
  /** `child_finished` messages pending in the inbox and not among the messages of this step (Notes 6). */
  readonly pendingChildNotices: number;
  /** The subagent whose answer ends the run (`finalAnswer` of the agent); `null` — the agent's own answer does. */
  readonly finalSubagent: string | null;
  /** The last finished single `task` of `finalSubagent`, if any. */
  readonly finalSubagentReport: FinalSubagentReport | null;
  /**
   * The fields the answer must have, named by the `task` call that started this subagent (KD-7): the answer is
   * then one JSON object with a non-empty string in each; empty — the answer is free text.
   */
  readonly answerFields: readonly string[];
  /** The text of the model's answer without tool calls. */
  readonly text: string;
  /** The answer ended before its end (`ModelAnswer.cutOff`). */
  readonly cutOff: boolean;
}

export type EndOfTurn =
  /** Nothing to do until the next message. */
  | { readonly kind: 'wait' }
  /**
   * The agent may not finish yet: the notice goes to history, the outcome is `continue`, and it is a turn.
   * `missingReport` — the final subagent whose completed report is lacking, when that is its reason; `goesOn` — the
   * chat goes on from its cut-off answer; `asksReport` — a deep agent is asked for its report document.
   */
  | {
      readonly kind: 'notice';
      readonly text: string;
      readonly missingReport?: string;
      readonly goesOn?: true;
      readonly asksReport?: true;
    }
  /** The agent is done; `report` is its outcome for the parent, `document` — a deep agent's report document. */
  | {
      readonly kind: 'complete';
      readonly report: string;
      readonly document: Pick<DocumentRow, 'id' | 'title'> | null;
    }
  /** The turn needed an answer and the model gave neither text nor a call: the agent fails, as on a model error. */
  | { readonly kind: 'empty_answer' };

/**
 * The outcome of an answer without tool calls (KD-2, end of turn, DC-3, DC-4, Invariant 4;
 * design-runtime.md KD-5), for every agent but the chat, which has its own rule (`ChatAgent`): an agent with unfinished children or an undelivered
 * child notice waits; with a final subagent, only the `completed` answer of its last
 * single `task` ends the deep agent and becomes its report (deep-agents/design-task.md KD-6); otherwise the
 * answer text is the report — unless the answer was cut off before its end, or misses or adds a field of the answer
 * the `task` call named (KD-7): then a notice asks for it again. A blank text is no answer to remind of anything: the
 * turn fails.
 */
export function endOfTurn(input: EndOfTurnInput): EndOfTurn {
  if (input.unfinishedChildren > 0 || input.pendingChildNotices > 0)
    return { kind: 'wait' };
  const report = input.finalSubagentReport;
  if (input.finalSubagent !== null && report?.status === 'completed')
    return { kind: 'complete', report: report.text ?? '', document: null };
  if (isBlank(input.text)) return { kind: 'empty_answer' };
  if (input.finalSubagent === null) {
    if (input.cutOff) return { kind: 'notice', text: CUT_OFF_NOTICE };
    const fieldsNotice = answerFieldsNotice(input.text, input.answerFields);
    return fieldsNotice === null
      ? { kind: 'complete', report: input.text, document: null }
      : { kind: 'notice', text: fieldsNotice };
  }
  return {
    kind: 'notice',
    text: finishRefusal(input.finalSubagent, report),
    missingReport: input.finalSubagent,
  };
}

/** Whether the model's answer says nothing. */
export function isBlank(text: string): boolean {
  return text.trim() === '';
}

type NoticeEnding = Extract<EndOfTurn, { kind: 'notice' }>;

/**
 * The content of the `notice` history entry of a notice outcome: its text for the model and, for the feed line
 * (uxrd.md MC-15), the name of the final subagent whose report is lacking, when that is its reason; the mark
 * of a request to go on; the mark of a request for the report document; each key is absent for every other notice.
 */
export function noticeContent(ending: NoticeEnding): HistoryContent<'notice'> {
  const content: HistoryContent<'notice'> = { text: ending.text };
  if (ending.missingReport !== undefined)
    content.missingReport = ending.missingReport;
  if (ending.goesOn !== undefined) content.goesOn = ending.goesOn;
  if (ending.asksReport !== undefined) content.asksReport = ending.asksReport;
  return content;
}

/** The notice after a cut-off answer that would be a report. */
const CUT_OFF_NOTICE =
  'Your answer was cut off before its end and is not accepted as your report. ' +
  'Write the report again, shorter, so that it fits in one answer.';

/** What the chat does after its cut-off answer, whose text the user already reads: it asks the model for the rest. */
export const GO_ON: Extract<EndOfTurn, { kind: 'notice' }> = {
  kind: 'notice',
  text:
    'Your answer was cut off before its end. The user already sees what you wrote. ' +
    'Go on until everything the user asked for is written, and do not stop after the unfinished piece; if it does not fit in one answer, you will be asked to go on again. ' +
    'Begin with the unfinished sentence or list item, from its start and with the same number. ' +
    'Inside a code block, open a code block again and begin with the unfinished line, written again in full, not with the start of the block. ' +
    'Repeat nothing before that and do not mention the cut. If your answer was already whole, write nothing.',
  goesOn: true,
};

function finishRefusal(
  finalSubagent: string,
  report: FinalSubagentReport | null,
): string {
  const why =
    report === null
      ? `there is no answer of subagent "${finalSubagent}" yet`
      : `the last task of subagent "${finalSubagent}" ended as ${report.status}`;
  return `You cannot finish: ${why}. The deep agent ends only with a completed answer of subagent "${finalSubagent}"; give it a single task with the task tool.`;
}

/**
 * The notice of an answer that is not one JSON object with a non-empty string in each named field and no other
 * (KD-7); `null` — the answer fits, or no fields are named.
 */
function answerFieldsNotice(
  text: string,
  fields: readonly string[],
): string | null {
  if (fields.length === 0) return null;
  const rule = `Your answer must be one JSON object and nothing else, with a non-empty string in each of these fields: ${fields.join(', ')}.`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return `${rule} Your answer is not JSON.`;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return `${rule} Your answer is not a JSON object.`;
  }
  const values = parsed as Record<string, unknown>;
  const missing = fields.filter(
    (field) =>
      typeof values[field] !== 'string' ||
      (values[field] as string).trim() === '',
  );
  const extra = Object.keys(values).filter((key) => !fields.includes(key));
  if (missing.length === 0 && extra.length === 0) return null;
  return [
    rule,
    ...(missing.length === 0
      ? []
      : [`Missing or empty: ${missing.join(', ')}.`]),
    ...(extra.length === 0 ? [] : [`Not asked for: ${extra.join(', ')}.`]),
  ].join(' ');
}
