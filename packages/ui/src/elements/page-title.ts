import { awaitingLabel } from './rail-badge';

export const APP_NAME = 'Overture OS';

/** The title of a page inside the app: its parts, outermost last, then the app's name. */
export const pageTitle = (...parts: string[]): string =>
  [...parts, APP_NAME].join(' — ');

/** The count of waiting decisions a title starts with: `(2) `, `(99+) `, nothing at zero. */
export const awaitingPrefix = (count: number): string =>
  count > 0 ? `(${awaitingLabel(count)}) ` : '';
