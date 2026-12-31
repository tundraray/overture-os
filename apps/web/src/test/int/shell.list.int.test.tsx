import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ThreadForksResponse } from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { serveForkableThread, server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';

type User = ReturnType<typeof userEvent.setup>;

afterEach(() => {
  vi.useRealTimers();
});

describe('create-and-test / chat-web — branches from the list', () => {
  const SOURCE = fixtureId(91);
  const FORK = fixtureId(92);

  afterEach(() => {
    toast.dismiss();
  });

  const feedDivider = (): HTMLElement => {
    const divider = document.querySelector<HTMLElement>(
      '[data-slot="feed-divider"]',
    );

    if (divider === null) throw new Error('no feed divider');

    return divider;
  };

  const rowMenu = async (user: User, title: string) => {
    const history = screen.getByRole('navigation', { name: 'Chat history' });

    await user.click(
      await within(history).findByRole('button', {
        name: `Actions for chat “${title}”`,
      }),
    );

    return (await screen.findAllByRole('menuitem')).map(
      (item) => item.textContent,
    );
  };

  // Catches: a fork row without its icon, a fork without its divider, a link to a deleted
  //   source, «Forks · N» with no fork, an address change on a refusal.
  it('«Fork chat» opens the fork with its icon and divider; the source counts its forks; a refusal keeps the address', async () => {
    const source = (forkCount: number) =>
      threadSummary({ id: SOURCE, title: 'Jira review', forkCount });

    const forkedFrom = (title: string | null) => ({
      threadId: SOURCE,
      title,
      throughSeq: 2,
    });

    const fork = (title: string | null) =>
      threadSummary({
        id: FORK,
        title: 'Jira review',
        createdAt: '2026-10-28T10:05:00.000Z',
        forkedFrom: forkedFrom(title),
      });

    let forkAnswer: 'refused' | 'created' = 'refused';
    let sourceTitle: string | null = 'Jira review';
    let forkCount = 0;

    server.use(
      threadListHandler(() =>
        HttpResponse.json(threadList([source(forkCount)])),
      ),
      http.get(`${API}/api/threads/${SOURCE}`, () =>
        HttpResponse.json(source(forkCount)),
      ),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(source(forkCount), ['Review Jira', 'Done']),
        ),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, () =>
        forkAnswer === 'refused'
          ? HttpResponse.json(
              {
                statusCode: 409,
                message: 'The conversation cannot be forked now',
                errorCode: 'FORK_REFUSED',
                reason: 'answering',
              },
              { status: 409 },
            )
          : HttpResponse.json(fork(sourceTitle), { status: 201 }),
      ),
      http.get(`${API}/api/threads/${FORK}`, () =>
        HttpResponse.json(fork(sourceTitle)),
      ),
      http.get(`${API}/api/threads/${FORK}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: fork(sourceTitle),
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'Review Jira' },
              }),
              historyEntry({
                kind: 'model_answer',
                seq: 2,
                content: { text: 'Done' },
              }),
              historyEntry({
                kind: 'event',
                seq: 3,
                content: { event: 'forked', reason: null, model: null },
              }),
            ],
          }),
        ),
      ),
      http.get(`${API}/api/threads/${SOURCE}/forks`, () =>
        HttpResponse.json({
          threads: [fork(sourceTitle)],
        } satisfies ThreadForksResponse),
      ),
    );

    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: `/chat/${SOURCE}` });
    await screen.findByText('Done');

    expect(
      screen.queryByRole('button', { name: /Forks of this chat/ }),
    ).toBeNull();

    // Refused: the notice names the reason, the address stays
    expect(await rowMenu(user, 'Jira review')).toContain('Fork chat');
    await user.click(screen.getByRole('menuitem', { name: 'Fork chat' }));

    expect(
      await screen.findByText(
        "Can't branch the chat right now: the agent is still answering.",
      ),
    ).toBeInTheDocument();

    expect(view.router.push).not.toHaveBeenCalled();

    // Created: the fork opens with its icon in the list and the divider linking the source
    forkAnswer = 'created';
    await rowMenu(user, 'Jira review');
    await user.click(screen.getByRole('menuitem', { name: 'Fork chat' }));

    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${FORK}`),
    );

    view.setPathname(`/chat/${FORK}`);
    const history = screen.getByRole('navigation', { name: 'Chat history' });

    expect(
      await within(history).findByRole('link', {
        name: 'Jira review, fork',
      }),
    ).toHaveAttribute('href', `/chat/${FORK}`);

    expect(
      within(history).getByRole('link', { name: 'Jira review' }),
    ).toBeInTheDocument();

    const divider = await waitFor(feedDivider);
    expect(divider).toHaveTextContent('Forked from “Jira review”');

    expect(
      within(divider).getByRole('link', { name: 'Jira review' }),
    ).toHaveAttribute('href', `/chat/${SOURCE}`);

    // The source deleted: the divider says so, without a link
    sourceTitle = null;

    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${FORK}`,
      ),
    );

    view.live.emit('ready', {});

    await waitFor(() =>
      expect(feedDivider()).toHaveTextContent(
        'Forked from a deleted conversation',
      ),
    );

    expect(within(feedDivider()).queryByRole('link')).toBeNull();

    // The source: «Forks · 1», its menu lists the fork with its time
    forkCount = 1;
    view.setPathname(`/chat/${SOURCE}`);

    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );

    view.live.emit('ready', {});

    await user.click(
      await screen.findByRole('button', { name: 'Forks of this chat: 1' }),
    );

    const item = await screen.findByRole('menuitem', {
      name: /Jira review/,
    });

    expect(item).toHaveTextContent('Oct 28, 11:05');
    expect(item).toHaveAttribute('href', `/chat/${FORK}`);
  });

  // Catches: an edit sent without
  //   its chip or number, a refusal that loses the text, «Edit» on a busy conversation or on a message a task sent at its time.
  it('«Edit» forks with the edited text and the chip and enters the branch; a refusal keeps the text', async () => {
    const RECORD = fixtureId(93);
    const thread = threadSummary({ id: SOURCE, title: 'Payments' });

    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: {
          text: 'Why have payments failed since 14:00?',
          tools: [{ id: RECORD, kind: 'agent', name: 'Log review' }],
        },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Looking' },
      }),
      historyEntry({
        kind: 'user_message',
        seq: 3,
        content: {
          text: 'Payments summary',
          trackerTaskId: 't1',
        },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 4,
        content: { text: 'Summary' },
      }),
    ];

    const fork = serveForkableThread({
      thread,
      entries,
      branch: threadSummary({ id: FORK, title: 'Payments' }),
    });

    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: `/chat/${SOURCE}` });
    await screen.findByText('Why have payments failed since 14:00?');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();

    // The subagent finished: the re-read shows «Edit» on the user's own message only
    fork.busy = false;

    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );

    view.live.emit('ready', {});

    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1),
    );

    // The instruction of a task is not shown in the chat
    expect(screen.queryByText('Payments summary')).toBeNull();

    // Refused: the notice, the field keeps the corrected text, the address stays
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const field = screen.getByRole('textbox', { name: 'Edit' });
    expect(field).toHaveValue('Why have payments failed since 14:00?');
    expect(field).toHaveFocus();
    await user.type(field, ' On staging{Enter}');

    expect(
      await screen.findByText(
        "Can't branch the chat right now: the agent is still answering.",
      ),
    ).toBeInTheDocument();

    await waitFor(() => expect(field).toBeEnabled());

    expect(field).toHaveValue(
      'Why have payments failed since 14:00? On staging',
    );

    expect(view.router.push).not.toHaveBeenCalled();

    // Created: the body carries the number, the text and the chip; the branch opens by its address
    fork.forkAnswer = 'created';

    const editor = field.closest<HTMLElement>(
      '[data-slot="aui_user-message-edit"]',
    );

    if (editor === null) throw new Error('no edit field');

    await user.click(within(editor).getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${FORK}`),
    );

    expect(fork.forkBodies).toEqual([
      {
        edit: {
          seq: 1,
          text: 'Why have payments failed since 14:00? On staging',
          tools: [{ kind: 'agent', id: RECORD }],
        },
      },
      {
        edit: {
          seq: 1,
          text: 'Why have payments failed since 14:00? On staging',
          tools: [{ kind: 'agent', id: RECORD }],
        },
      },
    ]);

    // The source conversation is unchanged: its message is back in place of the field
    expect(
      screen.getByText('Why have payments failed since 14:00?'),
    ).toBeInTheDocument();
  });
});
