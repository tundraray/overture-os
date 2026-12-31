import type { AppPlatform } from '../../app-platform';
import { leaveThenGo, type LeaveGuard } from '../../documents/leave-guard';

type LeaveToInput = {
  platform: Pick<AppPlatform, 'navigate' | 'opensHere'>;
  leaveGuard: LeaveGuard;
  address: string;
  /** Runs once the address has taken the place of the screen on view. */
  arrived?: () => void;
};

/** Goes to an address of the site; unsaved changes are asked about only when it takes the place of the screen on view. */
export function leaveTo({
  platform: { navigate, opensHere },
  leaveGuard,
  address,
  arrived,
}: LeaveToInput): void {
  if (!opensHere(address)) {
    navigate(address);
    return;
  }

  leaveThenGo(leaveGuard, () => {
    navigate(address);
    arrived?.();
  });
}
