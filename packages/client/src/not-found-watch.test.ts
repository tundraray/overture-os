import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { Project } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiRequest } from './api-request';
import { createFeedStore } from './feed-store';
import { createListIndex } from './list-index';
import { followProjects, watchNotFound } from './not-found-watch';
import {
  createShellStatusStore,
  isConversationShown,
} from './shell-status-store';
import { server } from './test-setup';
import { silentAnnouncer } from './testing';
import { threadsApiClient } from './threads-api-client';

const API = 'http://api.test';
const VIEW = conversationView();
const THREAD = VIEW.thread.id;

const notFound = (errorCode: string) =>
  HttpResponse.json(
    { statusCode: 404, message: 'Not found', errorCode },
    { status: 404 },
  );

let stop: () => void = () => undefined;
afterEach(() => stop());

/** The conversation is read and in the panel beside another; `closed` — the server takes it away then. */
async function openConversation({ closed }: { closed: boolean }) {
  let hidden = false;
  let reads = 0;

  server.use(
    http.get(`${API}/api/threads/${THREAD}/history`, () => {
      reads += 1;
      return hidden ? notFound('THREAD_NOT_FOUND') : HttpResponse.json(VIEW);
    }),
    http.post(`${API}/api/threads/${THREAD}/messages`, () =>
      notFound('THREAD_NOT_FOUND'),
    ),
    http.get(`${API}/api/agents/gone`, () => notFound('AGENT_NOT_FOUND')),
  );

  const status = createShellStatusStore();

  const feed = createFeedStore({
    source: { kind: 'thread', threadId: THREAD },
    api: threadsApiClient,
    status,
    announcer: silentAnnouncer,
    logger: { info: vi.fn(), warn: vi.fn() },
  });

  await feed.load();
  expect(status.getState().history[THREAD]).toBe('ready');
  hidden = closed;

  stop = watchNotFound({
    status,
    feedOf: (threadId) => (threadId === THREAD ? feed : undefined),
    openThreadIds: () => ['main', THREAD],
    isAssistant: () => Promise.resolve(false),
    refreshProjects: vi.fn(),
  });

  return { status, feed, reads: () => reads };
}

type Open = Awaited<ReturnType<typeof openConversation>>;

const send = ({ feed }: Open) => feed.send('One more question');

const openSubAgent = () =>
  apiRequest({ path: '/api/agents/gone', schema: z.unknown() });

describe('watchNotFound', () => {
  // Catches: the feed of a closed conversation left on screen, an open one taken away because its sub-agent is gone,
  // or the feed of a conversation deleted while open lost after a later answer.
  it.each([
    {
      name: 'a send into a closed conversation takes it off the screen',
      closed: true,
      act: send,
      reads: 1,
      history: 'not_found',
    },
    {
      name: 'a missing sub-agent leaves an open conversation',
      closed: false,
      act: openSubAgent,
      reads: 2,
      history: 'ready',
    },
    {
      name: 'a conversation deleted while open keeps its feed',
      closed: true,
      act: (open: Open) => {
        open.status.getState().setHistory(THREAD, 'deleted');
        return send(open);
      },
      reads: 1,
      history: 'deleted',
    },
  ])('$name', async ({ closed, act, reads, history }) => {
    const open = await openConversation({ closed });

    await expect(act(open)).rejects.toMatchObject({ kind: 'not_found' });

    await vi.waitFor(() => {
      expect(open.reads()).toBe(reads);
      expect(open.status.getState().history[THREAD]).toBe(history);
    });
  });
});

describe('followProjects', () => {
  // Catches: a conversation of a closed project left on screen because nothing was asked about it, one lost after the
  // access came back, or one closed by a list that was not read.
  it('a conversation is shown while its project is in the list', async () => {
    const PROJECT = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c41';

    const project = {
      id: PROJECT,
      name: 'Accounts',
      owner: { id: 'u1', name: 'Owner' },
    };

    let reads = 0;

    server.use(
      http.get(`${API}/api/threads/${THREAD}/history`, () => {
        reads += 1;
        return HttpResponse.json({ ...VIEW, projectId: PROJECT });
      }),
    );

    const status = createShellStatusStore();

    const feed = createFeedStore({
      source: { kind: 'thread', threadId: THREAD },
      api: threadsApiClient,
      status,
      announcer: silentAnnouncer,
      logger: { info: vi.fn(), warn: vi.fn() },
    });

    const read = vi.fn<() => Promise<Project[]>>();

    const projects = createListIndex({
      read,
      label: 'projects',
      logger: { warn: vi.fn() },
    });

    followProjects({
      projects,
      status,
      feedOf: (threadId) => (threadId === THREAD ? feed : undefined),
    });

    const shownAfter = async (answer: Promise<Project[]>) => {
      read.mockReturnValueOnce(answer);
      await projects.refresh();
      return isConversationShown(status.getState(), THREAD);
    };

    await feed.load();

    expect(await shownAfter(Promise.reject(new Error('offline')))).toBe(true);
    expect(await shownAfter(Promise.resolve([project]))).toBe(true);
    expect(await shownAfter(Promise.resolve([]))).toBe(false);
    expect(await shownAfter(Promise.resolve([project]))).toBe(true);
    // What was written meanwhile is read.
    await vi.waitFor(() => expect(reads).toBe(2));
  });
});
