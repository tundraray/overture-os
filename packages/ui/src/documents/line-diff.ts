import { diffLines, diffWords, type ChangeObject } from 'diff';

/**
 * One line of the compared text with its sign (text-diff.md, parts 4–6). A changed line carries its place: the number,
 * from 0, of the run of «+» and «−» lines between unchanged ones it belongs to (part 9), and its text cut into pieces.
 */
export type DiffLine =
  | { kind: 'same'; text: string }
  | {
      kind: 'added' | 'removed';
      text: string;
      place: number;
      pieces: LinePiece[];
    };

/** A part of a changed line: words the other line of the pair does not have, or the text around them. */
type LinePiece = { text: string; changed: boolean };

/** A line, or an unchanged run folded in place (text-diff.md, part 7). */
export type DiffRow = DiffLine | { kind: 'folded'; lines: string[] };

/** The compared lines, the summary «+{added} −{removed}» and the number of changed places. */
export type LineDiff = {
  rows: DiffRow[];
  added: number;
  removed: number;
  places: number;
};

/** An unchanged run longer than this folds (text-diff.md). */
const LONGEST_OPEN_RUN = 7;
/** Lines kept open beside a change when a run folds. */
const KEPT_BESIDE_CHANGE = 3;
/**
 * A comparison gives up past this many changed lines or this many milliseconds, so a huge text cannot freeze the tab
 * on every render.
 */
const DIFF_LIMITS = { maxEditLength: 5000, timeout: 500 };
/** Finds whole words in Cyrillic as well as in Latin text. */
const WORD_SEGMENTER = new Intl.Segmenter('en', { granularity: 'word' });

/**
 * Each line ends with a line break, so the last line compares as any other: without it `diffLines` would see
 * «b» and «b\n» as two different lines. An empty text has no lines.
 */
const terminated = (text: string): string => (text === '' ? '' : `${text}\n`);

const linesOf = (change: ChangeObject<string>): string[] =>
  change.value.slice(0, -1).split('\n');

const unmarked = (text: string): LinePiece[] => [{ text, changed: false }];

/** More than half of the words changed, or no words at all: marks would show nothing. */
function mostlyChanged(tokens: ChangeObject<string>[]): boolean {
  const words = tokens.filter((token) => /[\p{L}\p{N}]/u.test(token.value));
  const changed = words.filter((word) => word.added || word.removed);
  return words.length === 0 || changed.length * 2 > words.length;
}

/** Cuts the line at its changed words; the pieces joined give the line exactly, spaces included. */
function cutLine(line: string, tokens: ChangeObject<string>[]): LinePiece[] {
  const pieces: LinePiece[] = [];

  const add = (text: string, changed: boolean) => {
    const last = pieces.at(-1);
    if (last?.changed === changed) last.text += text;
    else if (text !== '') pieces.push({ text, changed });
  };

  let end = 0;

  for (const token of tokens) {
    // A token comes with the spaces around it, and neighbours share them.
    const word = token.value.trim();
    const changed = token.added || token.removed;
    const start = line.indexOf(word, end);
    add(line.slice(end, start), changed && pieces.at(-1)?.changed === true);
    add(word, changed);
    end = start + word.length;
  }

  add(line.slice(end), false);
  return pieces;
}

/** The pieces of a removed line and of the added line that replaced it. */
function comparePair(
  removed: string,
  added: string,
  deadline: number,
): { removed: LinePiece[]; added: LinePiece[] } {
  const tokens = diffWords(removed, added, {
    intlSegmenter: WORD_SEGMENTER,
    oneChangePerToken: true,
    maxEditLength: DIFF_LIMITS.maxEditLength,
    timeout: deadline - Date.now(),
  });

  const before = tokens?.filter((token) => !token.added) ?? [];
  const after = tokens?.filter((token) => !token.removed) ?? [];
  if (mostlyChanged(before) || mostlyChanged(after)) {
    return { removed: unmarked(removed), added: unmarked(added) };
  }

  return { removed: cutLine(removed, before), added: cutLine(added, after) };
}

/** The lines of one changed place. As many added as removed are compared in pairs: the first with the first, and so on. */
function changedLines(
  removed: string[],
  added: string[],
  place: number,
  deadline: number,
): DiffLine[] {
  const pairs =
    removed.length === added.length
      ? removed.map((text, at) => comparePair(text, added[at], deadline))
      : undefined;

  return [
    ...removed.map((text, at) => ({
      kind: 'removed' as const,
      text,
      place,
      pieces: pairs?.[at].removed ?? unmarked(text),
    })),
    ...added.map((text, at) => ({
      kind: 'added' as const,
      text,
      place,
      pieces: pairs?.[at].added ?? unmarked(text),
    })),
  ];
}

function signedLines(before: string, after: string): DiffLine[] | undefined {
  const changes = diffLines(terminated(before), terminated(after), DIFF_LIMITS);
  if (changes === undefined) return undefined;

  // All pairs share one time limit; the pairs left after it stay without marks.
  const deadline = Date.now() + DIFF_LIMITS.timeout;
  let place = -1;
  return changes.flatMap<DiffLine>((change, at) => {
    if (!change.added && !change.removed) {
      return linesOf(change).map((text) => ({ kind: 'same' as const, text }));
    }
    // The removed lines of a place come first and take its added lines with them.
    if (change.added && changes[at - 1]?.removed) return [];

    place += 1;
    if (change.added) return changedLines([], linesOf(change), place, deadline);

    const next = changes[at + 1];
    const added = next?.added ? linesOf(next) : [];
    return changedLines(linesOf(change), added, place, deadline);
  });
}

/**
 * Compares two texts by lines: a changed line is a pair — the removed one, then the added one —
 * with the words that differ marked — and an unchanged run longer than 7 lines folds, keeping 3 lines beside each
 * change it touches. Pure: the proposal
 * block's summary and the comparison's heading come from the same call. Undefined — the texts are too large to compare.
 */
export function diffTextLines(
  before: string,
  after: string,
): LineDiff | undefined {
  const signed = signedLines(before, after);
  return signed === undefined ? undefined : foldedDiff(signed);
}

/** The lines with their counts, the long unchanged runs folded. */
function foldedDiff(signed: readonly DiffLine[]): LineDiff {
  const added = signed.filter((line) => line.kind === 'added').length;
  const removed = signed.filter((line) => line.kind === 'removed').length;
  const last = signed.findLast((line) => line.kind !== 'same');
  const places = last === undefined ? 0 : last.place + 1;

  const rows: DiffRow[] = [];
  let start = 0;

  while (start < signed.length) {
    if (signed[start].kind !== 'same') {
      rows.push(signed[start]);
      start += 1;
      continue;
    }

    let end = start;
    while (end < signed.length && signed[end].kind === 'same') end += 1;
    const run = signed.slice(start, end);
    if (run.length <= LONGEST_OPEN_RUN) {
      rows.push(...run);
    } else {
      const head = start > 0 ? KEPT_BESIDE_CHANGE : 0;
      const tail = end < signed.length ? KEPT_BESIDE_CHANGE : 0;

      rows.push(
        ...run.slice(0, head),
        {
          kind: 'folded',
          lines: run.slice(head, run.length - tail).map((line) => line.text),
        },
        ...run.slice(run.length - tail),
      );
    }

    start = end;
  }

  return { rows, added, removed, places };
}

/**
 * The change of a file by an action: its fragment and the text that takes its place, with no fragment for a new file.
 * Texts too large to compare read as all removed and all added, so the user always sees what he agrees to.
 */
export function diffFileEdit(before: string, after: string): LineDiff {
  const compared = diffTextLines(before, after);
  if (compared !== undefined) return compared;

  const removed = before === '' ? [] : before.split('\n');
  const added = after === '' ? [] : after.split('\n');
  return {
    rows: [...wholeLines('removed', removed), ...wholeLines('added', added)],
    added: added.length,
    removed: removed.length,
    places: 1,
  };
}

/** The first line of a hunk of a unified comparison. */
const HUNK = /^@@ .*@@/m;
/** The names of the compared files, over the first hunk. */
const FILE_HEAD = /^(diff |index |--- |\+\+\+ )/;

/**
 * The comparison of a file as a program sent it, in the unified format; a new or a deleted file may come as its text
 * alone. The heads of the hunks stay as lines, so a gap between two places of the file shows.
 */
export function diffFromPatch(
  patch: string,
  change: 'add' | 'update' | 'delete',
): LineDiff {
  const text = patch.replace(/\n$/, '');
  if (change !== 'update' && !HUNK.test(text)) {
    return change === 'add' ? diffFileEdit('', text) : diffFileEdit(text, '');
  }

  const all = text.split('\n');
  const firstHunk = all.findIndex((line) => HUNK.test(line));

  const lines = all.filter(
    (line, at) =>
      // The names of the files over the first hunk; a cut comparison may start inside a hunk.
      !(at < firstHunk && FILE_HEAD.test(line)) && !line.startsWith('\\ '),
  );

  const deadline = Date.now() + DIFF_LIMITS.timeout;
  const signed: DiffLine[] = [];
  let place = -1;
  let at = 0;

  const takeRun = (sign: '+' | '-'): string[] => {
    const from = at;
    while (lines[at]?.startsWith(sign)) at += 1;
    return lines.slice(from, at).map((line) => line.slice(1));
  };

  while (at < lines.length) {
    const removed = takeRun('-');
    const added = takeRun('+');
    if (removed.length + added.length > 0) {
      place += 1;
      signed.push(...changedLines(removed, added, place, deadline));
      continue;
    }

    signed.push({ kind: 'same', text: lines[at].replace(/^ /, '') });
    at += 1;
  }

  return foldedDiff(signed);
}

const wholeLines = (kind: 'removed' | 'added', texts: string[]): DiffLine[] =>
  texts.map((text) => ({ kind, text, place: 0, pieces: unmarked(text) }));

/**
 * The opened text with the kept places applied (Invariant 3): unchanged lines as they are, folded ones included,
 * a kept place its «+» lines, a dropped one its «−» lines. All kept — the second text; none — the first.
 */
export function keptText(diff: LineDiff, kept: ReadonlySet<number>): string {
  const texts = diff.rows.flatMap((row) => {
    if (row.kind === 'folded') return row.lines;
    if (row.kind === 'same') return [row.text];

    return kept.has(row.place) === (row.kind === 'added') ? [row.text] : [];
  });

  return texts.join('\n');
}
