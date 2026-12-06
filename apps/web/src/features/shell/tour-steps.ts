import type { CurrentUser } from '@overture-os/contracts';
import type { TourStepName } from '@/lib/shell/tour-step';

/**
 * The tour's steps in the order of UXRD TO-01 (AC-26.2); each name is the `data-tour` anchor of its element and the key
 * of its title and text under `shell.tour.steps`.
 */
export const TOUR_STEPS: readonly TourStepName[] = [
  'new-chat',
  'composer-add',
  'panel',
  'agents',
  'notifications',
];

/**
 * The day the tour was released (KD-2): an employee created earlier does not get it by himself. Set to the day the
 * tour is merged (DD §Risks).
 */
export const TOUR_RELEASED_AT = '2026-12-06T00:00:00.000Z';

/** KD-2, Invariant 2: the tour opens by itself for an employee without the tour mark created no earlier than its release. */
export function tourOpensItself(
  user: Pick<CurrentUser, 'createdAt' | 'tourDone'>,
): boolean {
  return (
    !user.tourDone && Date.parse(user.createdAt) >= Date.parse(TOUR_RELEASED_AT)
  );
}

/** The step's element on screen now: of the elements with its anchor, the one with a non-empty box inside the window (KD-5). */
export function visibleAnchor(name: TourStepName): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(
    `[data-tour="${name}"]`,
  )) {
    const box = element.getBoundingClientRect();
    if (
      box.width > 0 &&
      box.height > 0 &&
      box.right > 0 &&
      box.bottom > 0 &&
      box.left < window.innerWidth &&
      box.top < window.innerHeight
    )
      return element;
  }
  return null;
}
