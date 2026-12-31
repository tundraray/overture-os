import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';

import {
  agentNode,
  conversationView,
  fixtureId,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

describe('Shell: workspace panel', () => {
  it('the workspace is hidden on load; closing it by the panel button hides it and leaves focus on the header button', async () => {
    // Arrange
    server.use(threadListHandler(() => HttpResponse.json(threadList([]))));
    const user = userEvent.setup();

    renderWithRuntime({
      pathname: '/',
      media: { '(min-width: 1024px)': true, '(min-width: 768px)': true },
    });

    // Act 1: load
    await screen.findByText('No chats yet');

    const toggle = screen.getByRole('button', { name: 'Open panel' });
    expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Act 2: open
    await user.click(toggle);
    const panel = screen.getByRole('complementary', { name: 'Panel' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // Act 3: close by the panel's «×»
    await user.click(within(panel).getByRole('button', { name: 'Hide panel' }));

    // Assert 2
    expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();
  });
});

describe('Shell: the beside conversation', () => {
  const SOURCE = fixtureId(81);
  const BRANCH = fixtureId(82);
  const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };

  afterEach(() => {
    toast.dismiss();
  });

  it('«Ask aside» forks through the answer and opens the branch as the beside conversation', async () => {
    // 40 five-letter words: 239 characters, cut to the 33 words that fit in 200 with «…».
    const answer = Array<string>(40).fill('words').join(' ');
    const quote = `${Array<string>(33).fill('words').join(' ')}…`;
    const thread = threadSummary({ id: SOURCE, title: 'Incident analysis' });

    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'What failed overnight?' },
      }),
      historyEntry({ kind: 'model_answer', seq: 2, content: { text: answer } }),
    ];

    let busy = true;
    let forkAnswer: 'refused' | 'created' = 'refused';
    const forkBodies: unknown[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/${SOURCE}`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread,
            entries,
            // A subagent still works: the server would refuse the fork.
            agents: busy
              ? [agentNode({ agentId: 'a1', status: 'working' })]
              : [],
          }),
        ),
      ),
      http.get(`${API}/api/threads/${BRANCH}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: threadSummary({ id: BRANCH, title: 'Analysis' }),
            entries,
          }),
        ),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, async ({ request }) => {
        forkBodies.push(await request.json());
        return forkAnswer === 'refused'
          ? HttpResponse.json(
              {
                statusCode: 409,
                message: 'The conversation cannot be forked now',
                errorCode: 'FORK_REFUSED',
                reason: 'answering',
              },
              { status: 409 },
            )
          : HttpResponse.json(
              threadSummary({ id: BRANCH, title: 'Analysis' }),
              { status: 201 },
            );
      }),
    );

    const user = userEvent.setup();

    const view = renderWithRuntime({
      pathname: `/chat/${SOURCE}`,
      media: DESKTOP,
    });

    await screen.findByText('What failed overnight?');
    expect(screen.queryByRole('button', { name: 'Ask aside' })).toBeNull();

    // The subagent finished: the re-read shows the button at the answer
    busy = false;

    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );

    view.live.emit('ready', {});

    const ask = await screen.findByRole('button', {
      name: 'Ask aside',
    });

    // Refused: the notice, no tab
    await user.click(ask);

    expect(
      await screen.findByText(
        "Can't branch the chat right now: the agent is still answering.",
      ),
    ).toBeInTheDocument();

    expect(screen.queryByRole('tab', { name: 'Analysis' })).toBeNull();

    // Created: the tab shows the branch with the quote over its own field, its text empty; the conversation stays
    forkAnswer = 'created';
    await user.click(await screen.findByRole('button', { name: 'Ask aside' }));
    const tab = await screen.findByRole('tab', { name: 'Analysis' });
    expect(tab).toHaveAttribute('aria-selected', 'true');
    const panel = screen.getByRole('tabpanel', { name: 'Analysis' });
    // The conversation row names the branch as text.
    expect(within(panel).queryByRole('link', { name: 'Analysis' })).toBeNull();
    expect(await within(panel).findByText('Analysis')).toBeVisible();

    expect(
      await within(panel).findByText('What failed overnight?'),
    ).toBeVisible();

    const field = within(panel).getByRole('textbox', { name: 'Message' });

    expect(
      await within(panel).findByRole('group', { name: 'Quote' }),
    ).toHaveTextContent(quote);

    expect(field).toHaveValue('');
    await waitFor(() => expect(field).toHaveFocus());
    expect(forkBodies).toEqual([{ throughSeq: 2 }, { throughSeq: 2 }]);
    expect(view.router.push).not.toHaveBeenCalled();

    expect(
      screen.getByRole('button', { name: 'Ask aside' }),
    ).toBeInTheDocument();
  });

  it('«Open beside» shows B in the tab; its field sends to B; each stream’s parts appear only in their own conversation', async () => {
    const MAIN = fixtureId(83);
    const BESIDE = fixtureId(84);
    const main = threadSummary({ id: MAIN, title: 'Incident analysis' });
    const beside = threadSummary({ id: BESIDE, title: 'Release notes' });
    const sent: { threadId: unknown; text: unknown }[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([main, beside]))),
      http.get(`${API}/api/threads/${MAIN}`, () => HttpResponse.json(main)),
      http.get(`${API}/api/threads/${MAIN}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: main,
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'What failed overnight?' },
              }),
            ],
          }),
        ),
      ),
      http.get(`${API}/api/threads/${BESIDE}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: beside,
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'Draft the release notes' },
              }),
            ],
          }),
        ),
      ),
      http.post(
        `${API}/api/threads/:id/messages`,
        async ({ params, request }) => {
          const body = (await request.json()) as { text: unknown };
          sent.push({ threadId: params['id'], text: body.text });
          return HttpResponse.json({ messageId: 'm-2' }, { status: 202 });
        },
      ),
    );

    const user = userEvent.setup();

    const view = renderWithRuntime({
      pathname: `/chat/${MAIN}`,
      media: DESKTOP,
    });

    await screen.findByText('What failed overnight?');

    await user.click(
      await screen.findByRole('button', {
        name: 'Actions for chat “Release notes”',
      }),
    );

    await user.click(
      await screen.findByRole('menuitem', { name: 'Open beside' }),
    );

    const panel = await screen.findByRole('tabpanel', {
      name: 'Release notes',
    });

    expect(
      await within(panel).findByText('Draft the release notes'),
    ).toBeVisible();

    expect(within(panel).queryByText('What failed overnight?')).toBeNull();

    // The tab's field sends to B. Focused as the keyboard would: without layout, jsdom gives a pointer press to the
    // panel's resize handle.
    const field = within(panel).getByRole('textbox', { name: 'Message' });
    act(() => field.focus());
    await user.keyboard('Add the date{Enter}');

    await waitFor(() =>
      expect(sent).toEqual([{ threadId: BESIDE, text: 'Add the date' }]),
    );

    // Each stream’s answer parts: B’s through the beside stream, A’s through the main one
    const besideStream = `${API}/api/events?watch=thread%3A${BESIDE}`;

    await waitFor(() =>
      expect(view.live.current({ url: besideStream })).toBeDefined(),
    );

    expect(view.live.current()?.url).toBe(
      `${API}/api/events?watch=thread%3A${MAIN}`,
    );

    view.live.emit(
      'delta',
      {
        agentId: BESIDE,
        generationId: 'generation-1',
        kind: 'text',
        offset: 0,
        text: 'Notes for B',
      },
      { url: besideStream },
    );

    view.live.emit('delta', {
      agentId: MAIN,
      generationId: 'generation-1',
      kind: 'text',
      offset: 0,
      text: 'Findings for A',
    });

    expect(await within(panel).findByText('Notes for B')).toBeVisible();
    expect(screen.getAllByText('Notes for B')).toHaveLength(1);
    const mainPart = await screen.findByText('Findings for A');
    expect(screen.getAllByText('Findings for A')).toHaveLength(1);
    expect(panel.contains(mainPart)).toBe(false);

    expect(view.router.push).not.toHaveBeenCalled();
  });

  it('«To main chat» of an answer in the beside conversation sends its text as the main conversation’s next message', async () => {
    const answer = 'The log collector failed at 03:12.';
    const thread = threadSummary({ id: SOURCE, title: 'Incident analysis' });

    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'What failed overnight?' },
      }),
      historyEntry({ kind: 'model_answer', seq: 2, content: { text: answer } }),
    ];

    const sent: { threadId: unknown; body: unknown }[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/${SOURCE}`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(conversationView({ thread, entries })),
      ),
      http.get(`${API}/api/threads/${BRANCH}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: threadSummary({ id: BRANCH, title: 'Analysis' }),
            entries,
          }),
        ),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, () =>
        HttpResponse.json(threadSummary({ id: BRANCH, title: 'Analysis' }), {
          status: 201,
        }),
      ),
      http.post(
        `${API}/api/threads/:id/messages`,
        async ({ params, request }) => {
          sent.push({ threadId: params['id'], body: await request.json() });
          return HttpResponse.json({ messageId: 'm-3' }, { status: 202 });
        },
      ),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${SOURCE}`, media: DESKTOP });
    await user.click(await screen.findByRole('button', { name: 'Ask aside' }));
    const panel = await screen.findByRole('tabpanel', { name: 'Analysis' });

    // Only the branch's answer has it; the main feed's answer has «Ask aside» instead.
    const toMain = await within(panel).findByRole('button', {
      name: 'To main chat',
    });

    expect(screen.getAllByRole('button', { name: 'To main chat' })).toEqual([
      toMain,
    ]);

    await user.click(toMain);

    expect(
      await within(panel).findByRole('button', { name: 'Sent' }),
    ).toBeInTheDocument();

    expect(sent).toEqual([
      { threadId: SOURCE, body: { text: answer, sendKey: expect.any(String) } },
    ]);

    const mainField = screen
      .getAllByRole('textbox', { name: 'Message' })
      .find((field) => !panel.contains(field));

    expect(mainField).toHaveValue('');
  });
});
