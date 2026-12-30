// task-tracker / web integration (Vitest + RTL + MSW 2, jsdom): the task caption of a conversation and the task screen's re-reads.
// UXRD: docs/features/task-tracker/uxrd.md v1.1 (TT-05, TT-10). Design Doc: design-web.md v1.1 (KD-2, KD-5, Flow 5, I002).
//
// Harness: `renderWithRuntime({ pathname })` from '@/test/render-with-runtime', MSW server from '@/test/msw-server', fixtures from
//   '@/test/fixtures'. Mock boundary: network (MSW), next/navigation, the event source of LiveStore.
// Server-side proofs are not repeated here: which conversation names a task (a fork and a deleted task read `null`) and the
//   rights on a task are apps/api task-tracker.

import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  TrackerTaskViewSchema,
  type TrackerTaskView,
} from '@overture-os/contracts';
import {
  fixtureId,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD_ID = fixtureId(71);
const TASK_ID = 'tk-1';

describe('task-tracker web', () => {
  // TT-10, KD-5. Catches: a task conversation with no way back to its task; a caption that keeps the task's old title or
  //   stays after the task is deleted (the link then leads to «Task not found»); a caption on a conversation with no task.
  it('TT-10: the chat header leads to the conversation’s task first in the actions row, follows a `summary` change and goes when the view names no task', async () => {
    const thread = threadSummary({
      id: THREAD_ID,
      title: 'Payments',
      forkCount: 1,
    });
    let trackerTask: { id: string; title: string } | null = {
      id: TASK_ID,
      title: 'Fix the payment',
    };
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/${THREAD_ID}`, () =>
        HttpResponse.json(thread),
      ),
      http.get(`${API}/api/threads/${THREAD_ID}/history`, () =>
        HttpResponse.json({
          ...conversationWithTurns(thread, [
            'Fix the payment, please',
            'Looking',
          ]),
          trackerTask,
        }),
      ),
    );
    const view = renderWithRuntime({ pathname: `/chat/${THREAD_ID}` });

    const caption = await screen.findByRole('link', {
      name: 'For the task “Fix the payment”',
    });
    expect(caption).toHaveAttribute('href', `/tasks/${TASK_ID}`);
    const forks = await screen.findByRole('button', {
      name: 'Forks of this chat: 1',
    });
    expect(
      caption.compareDocumentPosition(forks) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The task was renamed: the conversation's `summary` change brings the new title
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${THREAD_ID}`,
      ),
    );
    trackerTask = { id: TASK_ID, title: 'Fix the refunds' };
    view.live.emit('change', { threadId: THREAD_ID, kind: 'summary' });
    expect(
      await screen.findByRole('link', {
        name: 'For the task “Fix the refunds”',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Fix the payment/ })).toBeNull();

    // The task was deleted: the view names none, the caption goes and the other actions stay
    trackerTask = null;
    view.live.emit('change', { threadId: THREAD_ID, kind: 'summary' });
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: /^For the task/ })).toBeNull(),
    );
    expect(forks).toBeInTheDocument();
  });

  // TT-05, design I002. Catches: a task screen replaced by «Couldn't load the task» (or emptied) because one
  //   background re-read failed while the user reads or writes on it; a screen that stops re-reading after a failure.
  it('I002: a failed background re-read keeps the task on screen, and the next one shows the new data', async () => {
    const task = (description: string): TrackerTaskView =>
      TrackerTaskViewSchema.parse({
        id: TASK_ID,
        title: 'Fix the payment',
        description,
        status: 'todo',
        priority: 'none',
        dueDate: null,
        labels: [],
        parent: null,
        subtaskCounts: { done: 0, total: 0 },
        subtasks: [],
        createdAt: '2026-10-28T10:00:00.000Z',
        updatedAt: '2026-10-28T10:00:00.000Z',
        conversations: [],
        feed: [{ kind: 'created', at: '2026-10-28T10:00:00.000Z' }],
        forwardTo: null,
      });
    const answers: (() => Response)[] = [
      () => HttpResponse.json(task('Fails on 3DS')),
      () => new HttpResponse(null, { status: 500 }),
    ];
    let reads = 0;
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/tracker/tasks/${TASK_ID}`, () => {
        const answer = answers[reads];
        reads += 1;
        return answer?.() ?? HttpResponse.json(task('Fails on 3DS and SBP'));
      }),
    );
    const view = renderWithRuntime({ pathname: `/tasks/${TASK_ID}` });
    expect(await screen.findByText('Fails on 3DS')).toBeInTheDocument();
    await waitFor(() => expect(view.live.current()).toBeDefined());

    // The stream reconnects: the re-read fails
    view.live.emit('ready', {});
    await waitFor(() => expect(reads).toBe(2));
    // Gives the failed read the time to reach the screen.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('Fails on 3DS')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the task")).toBeNull();

    // The next signal reads again (no sooner than a second after the last) and shows the change
    view.live.emit('ready', {});
    expect(await screen.findByText('Fails on 3DS and SBP')).toBeInTheDocument();
  });
});
