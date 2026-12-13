import { diffLines } from 'diff';

/**
 * One line of the compared text with its sign (text-diff.md, parts 4–6). A changed line carries its place: the number,
 * from 0, of the run of «+» and «−» lines between unchanged ones it belongs to (part 9).
 */
export type DiffLine =
  | { kind: 'same'; text: string }
  | { kind: 'added' | 'removed'; text: string; place: number };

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

/**
 * Each line ends with a line break, so the last line compares as any other: without it `diffLines` would see
 * «b» and «b\n» as two different lines. An empty text has no lines.
 */
const terminated = (text: string): string => (text === '' ? '' : `${text}\n`);

function signedLines(before: string, after: string): DiffLine[] | undefined {
  const changes = diffLines(terminated(before), terminated(after), DIFF_LIMITS);
  if (changes === undefined) return undefined;
  let place = -1;
  let previousSame = true;
  return changes.flatMap<DiffLine>((change) => {
    const texts = change.value.slice(0, -1).split('\n');
    if (!change.added && !change.removed) {
      previousSame = true;
      return texts.map((text) => ({ kind: 'same' as const, text }));
    }
    if (previousSame) place += 1;
    previousSame = false;
    const kind = change.added ? ('added' as const) : ('removed' as const);
    return texts.map((text) => ({ kind, text, place }));
  });
}

/**
 * Compares two texts by lines (design-web.md KD-5): a changed line is a pair — the removed one, then the added one —
 * and an unchanged run longer than 7 lines folds, keeping 3 lines beside each change it touches. Pure: the proposal
 * block's summary and the comparison's heading come from the same call. Undefined — the texts are too large to compare.
 */
export function diffTextLines(
  before: string,
  after: string,
): LineDiff | undefined {
  const signed = signedLines(before, after);
  if (signed === undefined) return undefined;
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
    if (run.length <= LONGEST_OPEN_RUN) rows.push(...run);
    else {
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
 * The opened text with the kept places applied (KD-6, Invariant 3): unchanged lines as they are, folded ones included,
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
