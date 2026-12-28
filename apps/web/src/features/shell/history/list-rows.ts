import { SECTION_ACTIONS_ATTRIBUTE } from './section-header';

export function sectionActionsOf(
  root: HTMLElement,
  sectionId: string,
): HTMLElement | null {
  return (
    Array.from(
      root.querySelectorAll<HTMLElement>(`[${SECTION_ACTIONS_ATTRIBUTE}]`),
    ).find(
      (button) => button.getAttribute(SECTION_ACTIONS_ATTRIBUTE) === sectionId,
    ) ?? null
  );
}
