import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { createShellStatusStore } from './shell-status-store';
import { server } from './test-setup';
import { createThreadListAdapter } from './thread-list-adapter';
import { threadsApiClient } from './threads-api-client';

const API = 'http://api.test';
const FIXTURE_DATE = new Date('2026-10-28T10:00:00.000Z');

function setup() {
  const status = createShellStatusStore();

  const adapter = createThreadListAdapter({
    api: threadsApiClient,
    logger: { warn: () => {}, error: () => {} },
    status,
    live: { watch: () => Promise.resolve() },
    places: {
      readFirstPage: vi.fn(),
      markNextPage: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      forget: vi.fn(),
      setArchived: vi.fn(),
    },
    isAssistant: () => Promise.resolve(false),
  });

  return { adapter, status };
}

describe('thread list adapter', () => {
  describe('list', () => {
    it('maps ThreadSummary to remote metadata and nextCursor null to undefined', async () => {
      server.use(
        http.get(`${API}/api/threads`, () =>
          HttpResponse.json(
            threadList([
              {
                ...threadSummary({ id: 'a', title: 'First' }),
                state: 'new_answer',
                answered: true,
                titleSetByHand: true,
                projectId: null,
              },
              threadSummary({ id: 'b', title: null }),
            ]),
          ),
        ),
      );

      const { adapter } = setup();

      const page = await adapter.list();

      expect(page).toEqual({
        threads: [
          {
            status: 'regular',
            remoteId: 'a',
            title: 'First',
            lastMessageAt: FIXTURE_DATE,
            custom: {
              forkable: true,
              origin: null,
              executor: null,
              state: 'new_answer',
              answered: true,
              titleSetByHand: true,
              projectId: null,
              notificationLevel: null,
              archivedAt: null,
            },
          },
          {
            status: 'regular',
            remoteId: 'b',
            title: undefined,
            lastMessageAt: FIXTURE_DATE,
            custom: {
              forkable: true,
              origin: null,
              executor: null,
              state: null,
              answered: false,
              titleSetByHand: false,
              projectId: null,
              notificationLevel: null,
              archivedAt: null,
            },
          },
        ],
        nextCursor: undefined,
      });
    });

    it('list({ after }) requests ?cursor=after and passes nextCursor through', async () => {
      const searches: string[] = [];

      server.use(
        http.get(`${API}/api/threads`, ({ request }) => {
          searches.push(new URL(request.url).search);
          return HttpResponse.json(
            threadList([threadSummary({ id: 'c' })], 'cursor-3'),
          );
        }),
      );

      const { adapter } = setup();

      const page = await adapter.list({ after: 'cursor-2' });

      expect(searches).toEqual(['?cursor=cursor-2']);
      expect(page.nextCursor).toBe('cursor-3');
    });

    it('a failed next page sets loadMoreFailed; the next successful page clears it', async () => {
      server.use(
        http.get(
          `${API}/api/threads`,
          () => HttpResponse.json({}, { status: 500 }),
          { once: true },
        ),
      );

      const { adapter, status } = setup();

      await expect(adapter.list({ after: 'cursor-2' })).rejects.toMatchObject({
        kind: 'http',
        status: 500,
      });

      expect(status.getState().loadMoreFailed).toBe(true);

      server.use(
        http.get(`${API}/api/threads`, () => HttpResponse.json(threadList([]))),
      );

      await adapter.list({ after: 'cursor-2' });
      expect(status.getState().loadMoreFailed).toBe(false);
    });
  });

  it("initialize marks the new thread's history ready by the time remoteId is returned", async () => {
    server.use(
      http.post(`${API}/api/threads`, () =>
        HttpResponse.json(threadSummary({ id: 'n1', title: null })),
      ),
    );

    const { adapter, status } = setup();

    const statusAtResolve = await adapter
      .initialize('local-1')
      .then(({ remoteId }) => ({
        remoteId,
        history: status.getState().history[remoteId],
      }));

    expect(statusAtResolve).toEqual({ remoteId: 'n1', history: 'ready' });

    // The row's «⋯» menu reads the flags of the created thread before the list re-reads.
    expect(adapter.createdCustom('n1')).toEqual({
      forkable: true,
      origin: null,
      executor: null,
      state: null,
      answered: false,
      titleSetByHand: false,
      projectId: null,
      notificationLevel: null,
      archivedAt: null,
    });
  });
});
