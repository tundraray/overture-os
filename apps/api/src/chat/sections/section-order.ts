/**
 * The new order of the employee's sections (history-organisation KD-2, owner-ordered-list.md): the ids of `requested`
 * that are his go first in that order, once each; the rest of `current` follow in their former order. Another's and
 * unknown ids are skipped.
 */
export function sectionOrder(
  current: readonly string[],
  requested: readonly string[],
): string[] {
  const own = new Set(current);
  const listed = new Set(requested.filter((id) => own.has(id)));
  return [...listed, ...current.filter((id) => !listed.has(id))];
}
