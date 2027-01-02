import { refused } from '@overture-os/agents';
import { parsePath } from '@overture-os/contracts';

/** The answer to an address of no activity of the user: missing and another user's read alike. */
export const NO_ACTIVITY = refused(
  'activity: the user has no such activity. Take its address from your activities.',
);

/** The id an activity's address names; `undefined` for any other text. */
export function activityIdOf(address: string | undefined): string | undefined {
  const target = address === undefined ? null : parsePath(address);
  return target?.kind === 'activity' ? target.id : undefined;
}
