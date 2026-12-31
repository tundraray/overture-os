import {
  ItemLevelSchema,
  type ItemAccessLevel,
  type ItemLevel,
} from '@overture-os/contracts';

/** Lowest first. */
const ORDER: readonly ItemAccessLevel[] = [...ItemLevelSchema.options, 'owner'];

/**
 * What the viewer may do with an item: everything as its owner, else the highest level among the holder rows that
 * name him; `null` — the item is not open to him. The admin right takes no part.
 */
export function decideAccess(input: {
  readonly isOwner: boolean;
  readonly levels: readonly ItemLevel[];
}): ItemAccessLevel | null {
  if (input.isOwner) return 'owner';

  return (
    ItemLevelSchema.options.findLast((level) => input.levels.includes(level)) ??
    null
  );
}

/** Whether the access is `needed` or higher. */
export const allows = (
  access: ItemAccessLevel,
  needed: ItemAccessLevel,
): boolean => ORDER.indexOf(access) >= ORDER.indexOf(needed);
