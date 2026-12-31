import type { MouseEvent } from 'react';

/** A control that stays in the Tab order while unavailable (`aria-disabled`): `true` stops its click. */
export const unavailable = (
  event: MouseEvent<HTMLButtonElement>,
  off: boolean,
): boolean => {
  if (off) event.preventDefault();

  return off;
};
