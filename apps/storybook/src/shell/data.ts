import { delay, http, HttpResponse } from 'msw';

import type {
  ConversationState,
  ThreadListItem,
  ThreadListResponse,
} from '@overture-os/contracts';
import {
  currentUser,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { threadListHandler } from '@/test/web-handlers';
import { hoursAgo } from '../testing/hours-ago';
import { ask, say } from '../testing/turns';

const row = (
  id: string,
  title: string,
  hours: number,
  more: Partial<ThreadListItem> = {},
): ThreadListItem => ({
  ...threadList([threadSummary({ id, title, updatedAt: hoursAgo(hours) })])
    .threads[0]!,
  ...more,
});

export const ROWS = [
  row('t1', 'Payment errors after the release', 0.1),
  row('t2', 'Draft of the weekly report', 1, {
    state: 'working',
    stateAt: hoursAgo(1),
  }),
  row('t3', 'Refund of the double charge', 2, {
    state: 'waiting_for_you',
    stateAt: hoursAgo(2),
  }),
  row('t4', 'Compare the two vendor contracts and list every difference', 26, {
    state: 'new_answer',
    stateAt: hoursAgo(26),
    notificationLevel: 'off',
  }),
  row('t5', 'Import of the supplier price list', 27, {
    state: 'failed',
    stateAt: hoursAgo(27),
  }),
  row('t6', 'Onboarding checklist', 24 * 4),
  row('t7', 'Questions about the travel policy', 24 * 45),
];

const PINNED = [row('p1', 'Daily stand-up', 3, { pinned: true })];

const SECTIONS = [
  {
    id: 's1',
    name: 'Client «Daisy»',
    threads: [
      row('c1', 'Reconcile the contract with Daisy LLC', 30, {
        sectionId: 's1',
      }),
    ],
  },
  { id: 's2', name: 'Reports', threads: [] },
];

export const list = (
  threads: ThreadListItem[] = ROWS,
  more: Partial<ThreadListResponse> = {},
) =>
  threadListHandler(() =>
    HttpResponse.json({ ...threadList(threads), ...more }),
  );

/** The history with pinned conversations and the user's sections above the date groups. */
export const placedList = () =>
  list(ROWS.slice(0, 3), { pinned: PINNED, sections: SECTIONS });

const STATES: Record<Exclude<ConversationState, 'working'>, number> = {
  waiting_for_you: 3,
  new_answer: 4,
  failed: 27,
};

/** The notification centre: the conversations that wait for the user, over the list of the history. */
export const centre = ({
  assistant = null,
  nextCursor = null,
  empty = false,
}: {
  assistant?: ConversationState | null;
  nextCursor?: string | null;
  empty?: boolean;
} = {}) =>
  http.get('/api/threads', async ({ request }) => {
    // The next page never comes, so no row is listed twice.
    if (new URL(request.url).searchParams.has('cursor')) {
      await delay('infinite');
    }
    if (new URL(request.url).searchParams.get('filter') !== 'attention') {
      return HttpResponse.json(threadList(ROWS));
    }

    const threads = empty
      ? []
      : Object.entries(STATES).flatMap(([state, hours], index) => {
          const found = ROWS.filter((thread) => thread.state === state);
          return found.map((thread) => ({
            ...thread,
            stateAt: hoursAgo(hours + index),
          }));
        });

    return HttpResponse.json({
      ...threadList([]),
      threads,
      pinned: null,
      sections: null,
      nextCursor,
      counts: empty
        ? { waitingForYou: 0, newAnswer: 0, failed: 0 }
        : { waitingForYou: 1, newAnswer: 1, failed: 1 },
      assistant,
    } satisfies ThreadListResponse);
  });

/** The panel of the conversation was left open on "Overview", as a reload finds it. */
export const openOverview = (threadId = 't1') => {
  localStorage.setItem(
    `aos_panel_tabs:${currentUser().id}:${threadId}`,
    JSON.stringify({ tabs: [], selected: null, open: true }),
  );
};

export const TALK = [ask(), say(2)];
