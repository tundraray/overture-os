import { SPACE_FILTER_PARAM } from '@overture-os/client';
import { SpaceFilterSchema, type SpaceFilter } from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';

/** The kinds of items chosen in "Space", from the address of the list or of an item opened from it. */
export function useSpaceFilter(): SpaceFilter {
  const value = useAppPlatform().useSearch().get(SPACE_FILTER_PARAM);
  return SpaceFilterSchema.catch('all').parse(value);
}
