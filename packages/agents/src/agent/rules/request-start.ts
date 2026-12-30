import { escapePlatformTag } from '../../model/provider-messages';
import type { NewHistoryEntry } from '../../session/history';
import type {
  HistoryEntry,
  RequestStart,
  RequestTool,
  StateSection,
} from '../../session/history-entries';

/** A platform message to append. */
export type NewPlatformMessage = Extract<
  NewHistoryEntry,
  { kind: 'platform_message' }
>;

/** What the state's texts say now, and the tools of the start. */
export interface CurrentRequest {
  /** The tools of the stored start, or those chosen now for a new one (`startTools`). */
  readonly tools: readonly RequestTool[];
  /** The constant prompt a new start is built with. */
  readonly prompt: string;
  /** The sections in the order of `SECTION_ORDER`; an empty one is absent. */
  readonly sections: readonly StateSection[];
  readonly timeZone: string;
}

/** The start the request goes with, and what the model is told of the state since. */
export type RequestState =
  | {
      /** No start was stored: it is built from the state now, so nothing has changed since it. */
      readonly kind: 'built';
      readonly start: RequestStart;
      readonly change: null;
    }
  | {
      readonly kind: 'stored';
      readonly start: RequestStart;
      /** The sections that differ from what the model read last; `null` — none does. */
      readonly change: NewPlatformMessage | null;
    };

/** The kind of a skill's section; its key adds the skill's record id. */
const SKILL = 'skill';

/** The order of the sections in the start and in a message: a whole key, or the kind before the colon of a longer one. */
const SECTION_ORDER = [
  'organisation',
  'personal',
  SKILL,
  'memory',
  'turn',
  'tasks',
  'activities',
  'files',
  'agents',
  'scripts',
  'start:agents',
  'start:deep',
  'skills',
  'tools',
  'connect',
  'unavailable',
  'open',
  'mode',
] as const;

type SectionKind = (typeof SECTION_ORDER)[number];

/** The key of a preloaded skill's section: skills are compared one by one. */
export function skillKey(recordId: string): string {
  return `${SKILL}:${recordId}`;
}

function rankOf(key: string): number {
  return SECTION_ORDER.findIndex(
    (kind) => key === kind || key.startsWith(`${kind}:`),
  );
}

/** The section whose text also says in which zone the message times are shown. */
const TURN_KEY = 'turn' satisfies SectionKind;

/**
 * The entries the model may read: the platform messages the start is newer than are left out, all of them when there
 * is no start yet.
 */
export function withoutOldState(
  entries: readonly HistoryEntry[],
  start: RequestStart | null,
): HistoryEntry[] {
  return entries.filter(
    (entry) =>
      entry.kind !== 'platform_message' ||
      (start !== null && entry.seq > start.seq),
  );
}

/** What the model read last of each section: the start's texts under those of the later messages. */
function lastSent(
  start: RequestStart,
  entries: readonly HistoryEntry[],
): Map<string, { readonly text: string; readonly gone: boolean }> {
  const sent = new Map(
    start.sections.map(({ key, text }) => [key, { text, gone: false }]),
  );
  for (const entry of entries) {
    if (entry.kind !== 'platform_message') continue;
    for (const { key, text, gone } of entry.content.sections)
      sent.set(key, { text, gone });
  }
  return sent;
}

/** The line that ends a section: it names the section by the first line of the text the model read. */
function goneText(previous: string): string {
  return `No longer in effect: "${previous.split('\n')[0]}". What it said before no longer applies.`;
}

/**
 * The start of the step's request and the platform message about what changed since the model last read the state.
 * With no stored start one is built from the state now, after the last entry of the history. Otherwise every section
 * whose text differs goes whole into one message, and a section that is no more goes as a line that says so, once.
 */
export function requestStateOf(input: {
  readonly stored: RequestStart | null;
  /** The entries the model reads, `withoutOldState` applied. */
  readonly entries: readonly HistoryEntry[];
  /** `seq` of the last entry of the history before this step. */
  readonly lastSeq: number;
  readonly now: CurrentRequest;
}): RequestState {
  const { stored, now } = input;
  if (stored === null)
    return {
      kind: 'built',
      start: {
        tools: [...now.tools],
        prompt: now.prompt,
        sections: [...now.sections],
        timeZone: now.timeZone,
        seq: input.lastSeq,
      },
      change: null,
    };
  const sent = lastSent(stored, input.entries);
  const present = new Set(now.sections.map(({ key }) => key));
  const changed = now.sections
    .filter(({ key, text }) => sent.get(key)?.text !== text)
    .map((section) => ({ ...section, gone: false }));
  const vanished = [...sent]
    .filter(([key, { gone }]) => !gone && !present.has(key))
    .map(([key, { text }]) => ({ key, text: goneText(text), gone: true }));
  const sections = [...changed, ...vanished].sort(
    (a, b) => rankOf(a.key) - rankOf(b.key),
  );
  if (sections.length === 0)
    return { kind: 'stored', start: stored, change: null };
  return {
    kind: 'stored',
    start: stored,
    change: {
      kind: 'platform_message',
      content: {
        sections,
        timeZone: sections.some(({ key }) => key === TURN_KEY)
          ? now.timeZone
          : null,
      },
    },
  };
}

/**
 * The system text of every request with this start: its constant prompt, then its sections with the platform tag
 * escaped, so a skill or an instruction cannot pass for a platform message.
 */
export function startText(start: RequestStart): string {
  return [
    start.prompt,
    ...start.sections.map(({ text }) => escapePlatformTag(text)),
  ].join('\n\n');
}
