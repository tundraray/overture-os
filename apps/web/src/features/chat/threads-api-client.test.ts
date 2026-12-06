import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { threadList, threadSummary } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { TEXT_PREVIEW_BYTES, threadsApiClient } from './threads-api-client';
import { ApiRequestError } from '@/lib/api/api-request';

const API = 'http://api.test';

type Case = {
  name: string;
  handler: Parameters<typeof server.use>[0];
  call: () => Promise<unknown>;
  expected: { kind: ApiRequestError['kind']; status: number | undefined };
};

const cases: Case[] = [
  {
    name: 'getThread: 200 with a body outside ThreadSummarySchema → invalid_response',
    handler: http.get(`${API}/api/threads/a`, () =>
      HttpResponse.json({ id: 'a', title: 42 }),
    ),
    call: () => threadsApiClient.getThread('a'),
    expected: { kind: 'invalid_response', status: 200 },
  },
  {
    name: 'listThreads: 200 with a non-JSON body → invalid_response',
    handler: http.get(`${API}/api/threads`, () => HttpResponse.text('<html>')),
    call: () => threadsApiClient.listThreads(),
    expected: { kind: 'invalid_response', status: 200 },
  },
  {
    name: 'getThread: 404 → not_found',
    handler: http.get(`${API}/api/threads/a`, () =>
      HttpResponse.json({}, { status: 404 }),
    ),
    call: () => threadsApiClient.getThread('a'),
    expected: { kind: 'not_found', status: 404 },
  },
  {
    name: 'getConversation: 404 THREAD_NOT_FOUND → not_found',
    handler: http.get(`${API}/api/threads/a/history`, () =>
      HttpResponse.json(
        {
          statusCode: 404,
          message: 'Not found',
          errorCode: 'THREAD_NOT_FOUND',
        },
        { status: 404 },
      ),
    ),
    call: () => threadsApiClient.getConversation('a', {}),
    expected: { kind: 'not_found', status: 404 },
  },
  {
    name: 'renameThread: 400 (invalid title) stays http',
    handler: http.patch(`${API}/api/threads/a`, () =>
      HttpResponse.json({}, { status: 400 }),
    ),
    call: () =>
      threadsApiClient.renameThread({ threadId: 'a', title: 'New title' }),
    expected: { kind: 'http', status: 400 },
  },
  {
    name: 'getConversation: 500 → http',
    handler: http.get(`${API}/api/threads/a/history`, () =>
      HttpResponse.json({}, { status: 500 }),
    ),
    call: () => threadsApiClient.getConversation('a', {}),
    expected: { kind: 'http', status: 500 },
  },
  {
    name: 'listThreads: network failure → network',
    handler: http.get(`${API}/api/threads`, () => HttpResponse.error()),
    call: () => threadsApiClient.listThreads(),
    expected: { kind: 'network', status: undefined },
  },
  {
    name: 'getConversation: 200 with a body outside ConversationViewSchema → invalid_response',
    handler: http.get(`${API}/api/threads/a/history`, () =>
      HttpResponse.json({ entries: 'none' }),
    ),
    call: () => threadsApiClient.getConversation('a', {}),
    expected: { kind: 'invalid_response', status: 200 },
  },
];

describe('threadsApiClient: error classification', () => {
  it.each(cases)('$name', async ({ handler, call, expected }) => {
    server.use(handler);

    const error = await call().then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ name: 'ApiRequestError', ...expected });
  });
});

describe('threadsApiClient: successful responses', () => {
  it('listThreads sends the cursor as ?cursor= and returns the page', async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${API}/api/threads`, ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json(
          threadList([threadSummary({ id: 'b' })], null),
        );
      }),
    );

    const page = await threadsApiClient.listThreads({ cursor: 'c/1' });

    expect(seen).toEqual(['?cursor=c%2F1']);
    expect(page).toEqual({
      threads: [
        {
          id: 'b',
          title: 'Conversation',
          createdAt: '2026-10-28T10:00:00.000Z',
          updatedAt: '2026-10-28T10:00:00.000Z',
          forkable: true,
          forkedFrom: null,
          forkCount: 0,
          notificationLevel: null,
          pinned: false,
          sectionId: null,
          archivedAt: null,
          state: null,
          stateAt: null,
          answered: false,
          titleSetByHand: false,
        },
      ],
      pinned: [],
      sections: [],
      nextCursor: null,
      counts: null,
    });
  });

  it('deleteThread resolves on 204', async () => {
    server.use(
      http.delete(
        `${API}/api/threads/a`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    await expect(threadsApiClient.deleteThread('a')).resolves.toBeUndefined();
  });
});

// file-preview AC-04.1, AC-04.2, DC-4 (KD-3): a text up to 200 KB shows whole; a longer one shows its first 200 KB
// without a cut last character. Catches a read past the limit, a replacement mark at the cut, or a short file's lost
// tail. That the cut stops the transfer is a browser fact (KD-3): the test server buffers the body whatever is read.
describe('readThreadFileText: the first 200 KB of a file', () => {
  const twoByteLetter = String.fromCodePoint(0x436);
  it.each([
    {
      name: 'a short text whole, its last two-byte letter included',
      body: `line one\nline two ${twoByteLetter}`,
      expected: `line one\nline two ${twoByteLetter}`,
    },
    {
      name: 'a long text cut at the limit inside a two-byte letter, without the letter',
      body: `${'a'.repeat(TEXT_PREVIEW_BYTES - 1)}${twoByteLetter}${'b'.repeat(1_000_000)}`,
      expected: 'a'.repeat(TEXT_PREVIEW_BYTES - 1),
    },
  ])('$name', async ({ body, expected }) => {
    server.use(
      http.get(
        `${API}/api/threads/t1/files/f1`,
        () => new HttpResponse(new TextEncoder().encode(body)),
      ),
    );

    const text = await threadsApiClient.readThreadFileText('t1', 'f1');

    // Compared as a flag: a 200 KB diff would bury the report.
    expect(text === expected).toBe(true);
  });
});
