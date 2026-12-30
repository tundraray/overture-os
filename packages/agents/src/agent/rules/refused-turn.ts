import {
  AgentFailureReasonSchema,
  HistoryEventSchema,
} from '@overture-os/contracts';

import {
  type HistoryEntry,
  withoutCallsOf,
} from '../../session/history-entries';
import { asksToGoOn } from './turn-rules';

const { interrupted, stopped, stopped_with_parent } = HistoryEventSchema.enum;

/** What the model reads in place of a message it declined to answer. */
export const LEFT_OUT_TEXT =
  '[A message that stood here was left out: the model declined to answer it.]';

const isRefusal = (entry: HistoryEntry): boolean =>
  entry.kind === 'event' &&
  entry.content.reason === AgentFailureReasonSchema.enum.model_refused;

/**
 * The entry after an answer that did not reach its end: an interrupt, a stop or the request to go on from it. Such an
 * answer does not end its turn.
 */
const isCutOff = (entry: HistoryEntry | undefined): boolean =>
  asksToGoOn(entry) ||
  (entry?.kind === 'event' &&
    (entry.content.event === interrupted ||
      entry.content.event === stopped ||
      entry.content.event === stopped_with_parent));

/**
 * An entry of a refused turn as the model reads it later: a message keeps its place and loses what it said. An answer
 * loses its reasoning, which was written after the full message; its calls and their results stay.
 */
function leftOut(entry: HistoryEntry): HistoryEntry {
  switch (entry.kind) {
    case 'task':
      return {
        ...entry,
        content: {
          ...entry.content,
          text: LEFT_OUT_TEXT,
          tools: [],
          mentions: [],
          files: [],
          context: null,
        },
      };
    case 'user_message':
      return {
        ...entry,
        content: {
          ...entry.content,
          text: LEFT_OUT_TEXT,
          tools: [],
          mentions: [],
          files: [],
          context: null,
        },
      };
    case 'agent_message':
      return { ...entry, content: { ...entry.content, text: LEFT_OUT_TEXT } };
    case 'notice':
      return { ...entry, content: { ...entry.content, text: LEFT_OUT_TEXT } };
    case 'child_report':
      return {
        ...entry,
        content: {
          ...entry.content,
          text: LEFT_OUT_TEXT,
          message: null,
          document: null,
        },
      };
    case 'model_answer':
      return { ...entry, content: { ...entry.content, reasoning: [] } };
    default:
      return entry;
  }
}

/**
 * The history without what the model declined to answer, entry for entry: sent again, it would be declined again with
 * every later message. What was declined is every message after the last complete answer before the refusal, as the
 * provider does not say which one it was. The presses of buttons are no part of what was said.
 */
export function withoutRefusedMessages(
  entries: readonly HistoryEntry[],
): HistoryEntry[] {
  const refused = new Set<HistoryEntry>();
  let turn: HistoryEntry[] = [];
  const said = withoutCallsOf(entries, 'action_call');
  for (const [index, entry] of said.entries()) {
    turn.push(entry);
    if (isRefusal(entry)) for (const declined of turn) refused.add(declined);
    if (
      isRefusal(entry) ||
      (entry.kind === 'model_answer' &&
        entry.content.toolCalls.length === 0 &&
        !isCutOff(said[index + 1]))
    )
      turn = [];
  }
  return entries.map((entry) => (refused.has(entry) ? leftOut(entry) : entry));
}
