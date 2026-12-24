import {
  type CompactionFailureReason,
  CompactionFailureReasonSchema,
} from '@overture-os/contracts';

import type { ModelAnswer } from '../../model/model-client';

/** The six headings of a compaction summary, in their order (context-compaction KD-4, Contract «Запись `compaction`»). */
export const SUMMARY_SECTIONS = [
  'Goal',
  'Constraints and agreements',
  'Done',
  'Not done',
  'Sources',
  'Next step',
] as const;

/** What the rebuilt summary holds under a section the model left empty. */
const EMPTY_SECTION = 'None.';

/** The summary rebuilt with the exact headings, or why it is not taken and which headings are not in their place. */
export type SummaryCheck =
  | { readonly kind: 'taken'; readonly summary: string }
  | {
      readonly kind: 'failed';
      readonly reason: CompactionFailureReason;
      readonly missingSections: readonly string[];
    };

/** A line as a heading is compared: without markdown marks, a trailing colon and case. */
function headingKey(line: string): string {
  return line
    .replace(/[#*_`]/g, '')
    .trim()
    .replace(/:$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * The check of a compaction summary (context-compaction KD-4, AC-02.1): the headings are lines of their own, found
 * in their order whatever their case, markdown marks and colon; text before the first one is dropped. An empty text
 * is `empty_summary`; a heading not found in its place is `missing_sections`, naming it and the ones after it.
 * A text cut off before its end is `call_failed` even with every heading in place: it would replace the history with a
 * part of itself. A summary taken is rebuilt with the exact headings and `None.` under an empty section.
 */
export function summaryCheck({
  text,
  cutOff,
}: Pick<ModelAnswer, 'text' | 'cutOff'>): SummaryCheck {
  if (text.trim() === '') {
    return {
      kind: 'failed',
      reason: CompactionFailureReasonSchema.enum.empty_summary,
      missingSections: [],
    };
  }
  const bodies: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const next = SUMMARY_SECTIONS[bodies.length];
    if (next !== undefined && headingKey(line) === next.toLowerCase()) {
      bodies.push([]);
    } else {
      bodies.at(-1)?.push(line);
    }
  }
  if (bodies.length < SUMMARY_SECTIONS.length) {
    return {
      kind: 'failed',
      reason: CompactionFailureReasonSchema.enum.missing_sections,
      missingSections: SUMMARY_SECTIONS.slice(bodies.length),
    };
  }
  if (cutOff) {
    return {
      kind: 'failed',
      reason: CompactionFailureReasonSchema.enum.call_failed,
      missingSections: [],
    };
  }
  const summary = SUMMARY_SECTIONS.map((heading, index) => {
    const body = bodies[index]!.join('\n').trim();
    return `${heading}\n${body === '' ? EMPTY_SECTION : body}`;
  }).join('\n\n');
  return { kind: 'taken', summary };
}
