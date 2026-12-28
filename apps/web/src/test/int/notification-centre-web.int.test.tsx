// attention-push / notification centre Integration Test - Design Doc: docs/features/attention-push/design-notification-centre.md (KD-4, KD-5,
//   DC-5, DC-6); UXRD AP-08 .. AP-11.
// Test Type: Integration (Vitest + RTL + MSW, jsdom, the real shell over its services)
//
// Harness: renderWithRuntime from '@/test/render-with-runtime', MSW from '@/test/msw-server'.
// Mock boundary: the network (MSW), the live event source and next/navigation. Real: the notification centre store, the rail's bell,
//   the centre's screen.
// jsdom applies no CSS: both bells (the rail's and the header's below 768 px) are in the tree, so the test finds them all.
// Proven elsewhere and not repeated here: the server's grouping, order, counts and isolation (API e2e of the conversation list);
//   the route of `/notifications` (`shell-route.test.ts`).

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AttentionCounts,
  ThreadListResponse,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { fixtureTime } from '@overture-os/contracts/testing';
import { fixtureId, threadList, threadSummary } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

const waiting = {
  ...threadSummary({ id: fixtureId(91), title: 'Approve the refund' }),
  state: 'waiting_for_you' as const,
  stateAt: fixtureTime(30),
};
const answered = {
  ...threadSummary({ id: fixtureId(92), title: 'Quarterly summary' }),
  state: 'new_answer' as const,
  stateAt: fixtureTime(20),
};
const failed = {
  ...threadSummary({ id: fixtureId(93), title: 'Nightly export' }),
  state: 'failed' as const,
  stateAt: fixtureTime(10),
};

/** A page of `GET /api/threads?filter=attention`: the rows by group, `counts` for the whole centre. */
function centrePage(
  threads: (typeof waiting | typeof answered | typeof failed)[],
  counts: AttentionCounts,
): ThreadListResponse {
  return { ...threadList(threads), pinned: null, sections: null, counts };
}

describe('attention-push / notification centre - the bell, the groups and «Mark all as read»', () => {
  // AC-10.1, AC-10.2, AC-12.1, AC-12.2, DC-5, DC-6 (KD-4: one read feeds the bell and the screen). Catches: the bell's number not the sum
  //   of the centre's counts, a row under the wrong group or the groups out of order, «Mark all as read» not sending `PUT /api/threads/seen`,
  //   or the bell and the screen not re-read after it (a stale number and stale groups).
  it('UC-1: the bell sums the counts, the screen groups the rows; «Mark all as read» marks them and re-reads both', async () => {
    let marked = false;
    const marks: string[] = [];
    server.use(
      http.get(`${API}/api/threads`, ({ request }) => {
        if (new URL(request.url).searchParams.get('filter') !== 'attention')
          return HttpResponse.json(threadList([]));
        return HttpResponse.json(
          marked
            ? centrePage([waiting], {
                waitingForYou: 1,
                newAnswer: 0,
                failed: 0,
              })
            : // One more new answer than the page holds: the bell counts the server's groups, not the loaded rows.
              centrePage([waiting, answered, failed], {
                waitingForYou: 1,
                newAnswer: 2,
                failed: 1,
              }),
        );
      }),
      http.put(`${API}/api/threads/seen`, ({ request }) => {
        marks.push(request.method);
        marked = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/notifications' });

    expect(
      await screen.findAllByRole('link', {
        name: 'Notifications, need action: 4',
      }),
    ).not.toHaveLength(0);
    const groups = (): string[] =>
      screen
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent ?? '');
    await waitFor(() =>
      expect(groups()).toEqual([
        expect.stringContaining('Waiting for you, 1'),
        expect.stringContaining('New answers, 2'),
        expect.stringContaining('Failed, 1'),
      ]),
    );
    const rows = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('aria-label') ?? '')
      .filter((name) => /refund|summary|export/.test(name));
    expect(rows).toEqual([
      expect.stringContaining('Approve the refund, waiting for you'),
      expect.stringContaining('Quarterly summary, new answer'),
      expect.stringContaining('Nightly export, failed'),
    ]);

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));

    expect(
      await screen.findAllByRole('link', {
        name: 'Notifications, need action: 1',
      }),
    ).not.toHaveLength(0);
    await waitFor(() =>
      expect(groups()).toEqual([expect.stringContaining('Waiting for you, 1')]),
    );
    expect(marks).toEqual(['PUT']);
    expect(
      screen.queryByRole('button', { name: 'Mark all as read' }),
    ).toBeNull();
  });
});
