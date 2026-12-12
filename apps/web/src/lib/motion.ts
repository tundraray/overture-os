/** The user asked the system for less motion: animations give way to instant changes (foundations.md, Motion). */
export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
