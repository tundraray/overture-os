import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/test/msw-server';
import { TEXT_PREVIEW_BYTES } from '@overture-os/client';
import { threadsApiClient } from './threads-api-client';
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
    name: 'listThreads: 200 with a non-JSON body → invalid_response',
    handler: http.get(`${API}/api/threads`, () => HttpResponse.text('<html>')),
    call: () => threadsApiClient.listThreads(),
    expected: { kind: 'invalid_response', status: 200 },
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
        `${API}/api/files/f1/content`,
        () => new HttpResponse(new TextEncoder().encode(body)),
      ),
    );

    const text = await threadsApiClient.readFileText('f1');

    // Compared as a flag: a 200 KB diff would bury the report.
    expect(text === expected).toBe(true);
  });
});

describe('conversation files and allowed tools', () => {
  it('reads the file list for its conversation, including files an agent saved', async () => {
    const file = {
      id: '16daa429-1e07-4c0c-85d8-11c21fb945dc',
      name: 'notes.txt',
      mediaType: 'text/plain',
      size: 6,
      kind: 'text',
      createdAt: '2026-03-01T10:00:00.000Z',
      addedBy: { agentId: 'root', name: 'Chat', chat: true },
    };
    server.use(
      http.get(`${API}/api/threads/t1/files`, () =>
        HttpResponse.json({ files: [file] }),
      ),
    );
    await expect(threadsApiClient.listThreadFiles('t1')).resolves.toEqual({
      files: [file],
    });
  });

  it('revokes exactly the named tool for the given conversation', async () => {
    let posted: unknown;
    server.use(
      http.post(
        `${API}/api/threads/t1/granted-tools/revoke`,
        async ({ request }) => {
          posted = await request.json();
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    const tool = { server: 'training', tool: 'save_note' };
    await expect(
      threadsApiClient.revokeTool('t1', tool),
    ).resolves.toBeUndefined();
    expect(posted).toEqual(tool);
  });
});
