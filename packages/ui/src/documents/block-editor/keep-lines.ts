import { diffArrays } from 'diff';

/** A changed block with the source lines the edit left alone, and how many lines that is. */
export type KeptLines = { text: string; kept: number };

/** The comparison gives up past this many added and removed lines, so a save cannot freeze the page. */
const MAX_CHANGED_LINES = 3000;

/**
 * Puts the source lines back into a changed block. `before` is what the serializer writes for the block as it was,
 * `after` for the block as it is: a line in both, in the same order, was not edited, so its source line stands for it.
 * Null when lines cannot be matched: the serializer writes the unedited block with another number of lines, or too many
 * lines changed.
 */
export function keepSourceLines(
  source: string,
  before: string,
  after: string,
): KeptLines | null {
  const sourceLines = source.split('\n');
  const old = before.split('\n');
  if (sourceLines.length !== old.length) return null;

  const changes = diffArrays(old, after.split('\n'), {
    maxEditLength: MAX_CHANGED_LINES,
  });

  if (changes === undefined) return null;

  const lines: string[] = [];
  let at = 0;
  let kept = 0;

  for (const { added, removed, count, value } of changes) {
    if (added) {
      lines.push(...value);
      continue;
    }
    if (!removed) {
      lines.push(...sourceLines.slice(at, at + count));
      kept += count;
    }

    at += count;
  }

  return { text: lines.join('\n'), kept };
}
