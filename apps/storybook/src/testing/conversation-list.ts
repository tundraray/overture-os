import type { ThreadListItem } from '@overture-os/contracts';
import {
  currentUser,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { hoursAgo } from './hours-ago';

/** A conversation of the list, last changed `hours` ago. */
export const row = (
  id: string,
  title: string,
  hours: number,
  more: Partial<ThreadListItem> = {},
): ThreadListItem => ({
  ...threadList([threadSummary({ id, title, updatedAt: hoursAgo(hours) })])
    .threads[0]!,
  ...more,
});

/** The panel of the conversation was left open on "Overview", as a reload finds it. */
export const openOverview = (threadId = 't1') => {
  localStorage.setItem(
    `aos_panel_tabs:${currentUser().id}:${threadId}`,
    JSON.stringify({ tabs: [], selected: null, open: true }),
  );
};
