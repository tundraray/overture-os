import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { threadList, threadSummary } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { createShellStatusStore } from '@/lib/shell/shell-status-store';
import { createThreadListAdapter } from './thread-list-adapter';
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { ApiRequestError } from '@/lib/api/api-request';

const API = 'http://api.test';
const FIXTURE_DATE = new Date('2026-10-28T10:00:00.000Z');

function setup() {
  const status = createShellStatusStore();
  const adapter = createThreadListAdapter({
    api: threadsApiClient,
    status,
    live: { watch: () => Promise.resolve() },
    places: {
      readFirstPage: vi.fn(),
      markNextPage: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      setArchived: vi.fn(),
    },
  });
  return { adapter, status };
}

describe('thread list adapter', () => {
  beforeEach(() => {
    // Failure paths log a classification line; the content is checked elsewhere.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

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
              state: 'new_answer',
              answered: true,
              titleSetByHand: true,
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
              state: null,
              answered: false,
              titleSetByHand: false,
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

    it('a failed first page rejects without setting loadMoreFailed', async () => {
      server.use(
        http.get(`${API}/api/threads`, () =>
          HttpResponse.json({}, { status: 500 }),
        ),
      );
      const { adapter, status } = setup();

      await expect(adapter.list()).rejects.toBeInstanceOf(ApiRequestError);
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
      state: null,
      answered: false,
      titleSetByHand: false,
      notificationLevel: null,
      archivedAt: null,
    });
  });

  it('fetch maps the thread to remote metadata', async () => {
    server.use(
      http.get(`${API}/api/threads/a`, () =>
        HttpResponse.json(threadSummary({ id: 'a', title: 'First' })),
      ),
    );
    const { adapter } = setup();

    await expect(adapter.fetch('a')).resolves.toEqual({
      status: 'regular',
      remoteId: 'a',
      title: 'First',
      lastMessageAt: FIXTURE_DATE,
      custom: {
        forkable: true,
        origin: null,
        state: null,
        answered: false,
        titleSetByHand: false,
        notificationLevel: null,
        archivedAt: null,
      },
    });
  });
});
