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
const TASK_ID = fixtureId(72);

describe('task-tracker web', () => {
  // Catches: a task conversation with no way back to its task; a caption that keeps the task's old title or
  //   stays after the task is deleted (the link then leads to «Task not found»); a caption on a conversation with no
  //   task.
  it('the chat header leads to the conversation’s task first in the actions row, follows a `summary` change and goes when the view names no task', async () => {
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
      name: 'From task “Fix the payment”',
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
        name: 'From task “Fix the refunds”',
      }),
    ).toBeInTheDocument();

    expect(screen.queryByRole('link', { name: /Fix the payment/ })).toBeNull();

    // The task was deleted: the view names none, the caption goes and the other actions stay
    trackerTask = null;
    view.live.emit('change', { threadId: THREAD_ID, kind: 'summary' });

    await waitFor(() =>
      expect(screen.queryByRole('link', { name: /^From task/ })).toBeNull(),
    );

    expect(forks).toBeInTheDocument();
  });

  it('a failed background re-read keeps the task on screen under a line that says so, and the next one shows the new data', async () => {
    const task = (answer: string): TrackerTaskView =>
      TrackerTaskViewSchema.parse({
        id: TASK_ID,
        title: 'Fix the payment',
        instruction: 'Fix it',
        state: 'done',
        when: null,
        nextRunAt: null,
        paused: false,
        agent: null,
        conversation: null,
        unread: false,
        lastRefusal: null,
        newChatPerRun: false,
        access: 'read',
        lastRun: {
          id: fixtureId(73),
          at: '2026-12-01T09:00:00.000Z',
          conversation: { deleted: false, id: THREAD_ID, title: 'Payments' },
          refusal: null,
          failure: null,
          answer: { seq: 2, text: answer },
          unread: false,
        },
      });

    const answers: (() => Response)[] = [
      () => HttpResponse.json(task('Fails on 3DS')),
      () => new HttpResponse(null, { status: 500 }),
    ];

    let reads = 0;

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/tracker/tasks`, () => HttpResponse.json([])),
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

    expect(
      await screen.findByText("Couldn't load the task"),
    ).toBeInTheDocument();

    expect(screen.getByText('Fails on 3DS')).toBeInTheDocument();

    // The next signal reads again (no sooner than a second after the last) and shows the change
    view.live.emit('ready', {});
    expect(await screen.findByText('Fails on 3DS and SBP')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the task")).toBeNull();
  });
});
