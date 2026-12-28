// composer-context / web - Integration (Vitest + RTL + MSW 2, jsdom, real assistant-ui runtime)
// Design Doc: docs/features/composer-context/design-web.md; UXRD: docs/features/composer-context/uxrd.md.
// PRD: docs/features/composer-context/prd.md FR-07 .. FR-11 (AC-07.x, AC-08.x, AC-09.x, AC-10.x, AC-11.x), AC-03.6.
//
// Harness (src/test/): `renderWithRuntime({ pathname })` mounts the shell with mocked next/navigation and a test live source; a
//   «reload» is `unmount()` and a new `renderWithRuntime` over the same `localStorage` (as `feed-widgets-web.int.test.tsx`).
// Mock boundary: network only (MSW) + next/navigation + the live source. The composer, its `@` list, pills, dialogs, the scheduled
//   block and the feed store are real.
//
// Budget (part web): Integration 4, E2E 0.
//
// Proven elsewhere and not repeated here:
// - unit `quote.test.ts`: the quote put first in the message, no message of a quote alone, the bubble's split (AC-05.1,
//   AC-05.3, SQ-02, SQ-04; chat-library AC-11.4).
// - unit `composer-seed.test.ts`: the draft's key per user, unparsable values, tiles that do not go into the draft, pills
//   moving with the chip into a created conversation (NFR-03, DC-12, AC-10.2, DC-4).
// - unit `to-feed.test.ts`: which own message the arrow and the star take (KD-6); how a pill of a sent message reads (DC-5, DC-6).
// - unit `delayed-errors.test.ts`, `send-later-terms.test.ts`: the refusal texts and the preset terms (DC-13 .. DC-15, LT-01).
// - unit `feed-store.window.test.ts`: the stars of every read page kept through a re-read.
// - `shell.workspace.int.test.tsx` UC-4: «Ask aside» forks through the answer and puts the quote over the branch's field.
// - not automated: the selection's actions and «Ask aside» from a fragment (AC-05.1, AC-06.1, AC-06.2; jsdom has no selection
//   layout, checked in the browser); AC-10.5 (another browser has another `localStorage`).

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  ConversationView,
  DelayedMessage,
  MentionOptionsResponse,
  PromptHistoryResponse,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { fixtureTime, historyEntry } from '@overture-os/contracts/testing';
import {
  conversationView,
  fixtureId,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD = fixtureId(301);
const OTHER = fixtureId(302);
const TASK = fixtureId(303);
const FORK = fixtureId(304);
const DELAYED = fixtureId(305);

/** The list, the summary and the history of the conversation; `view` is read at every request. */
function serveConversation(view: () => ConversationView) {
  server.use(
    threadListHandler(() => HttpResponse.json(threadList([view().thread]))),
    http.get(`${API}/api/threads/${THREAD}`, () =>
      HttpResponse.json(view().thread),
    ),
    http.get(`${API}/api/threads/${THREAD}/history`, () =>
      HttpResponse.json(view()),
    ),
  );
}

/** The bodies of the sends to the conversation; `answer` decides each status (202 by default). */
function recordSends(answer: () => 202 | 409 = () => 202): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post(`${API}/api/threads/${THREAD}/messages`, async ({ request }) => {
      bodies.push(await request.json());
      return answer() === 202
        ? HttpResponse.json({ messageId: 'm-9' }, { status: 202 })
        : HttpResponse.json(
            {
              statusCode: 409,
              message: 'The conversation does not accept messages now',
              errorCode: 'START_REFUSED',
            },
            { status: 409 },
          );
    }),
  );
  return bodies;
}

const field = (): HTMLTextAreaElement =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });

describe('composer-context / web - the composer carries context, repeats and sends later', () => {
  // WEB-1: AC-07.1 "after `@` and part of a title: agents, conversations, documents and tasks, each of its kind". AC-07.2 "the
  //   chosen one is a pill in the field". DC-7 "a refused send gives the pills back". AC-07.4 "a sent message shows what it
  //   mentioned and leads there". AC-07.5 "the edit field holds the same pills", sent as `edit.mentions`.
  // Catches: (1) the `@` list not asking the server with the text and the conversation, or a group missing; (2) a choice that
  //   leaves the typed `@bill` in the field or puts no pill; (3) a send without `mentions`, or a refused send that loses the pills;
  //   (4) a sent pill without its link; (5) an edit that drops the original's mentions from the fork's body.
  it('WEB-1 AC-07.1, AC-07.2, AC-07.4, AC-07.5, DC-7: `@` lists the user own things, a choice is a pill that goes as `mentions` and survives a refusal; a sent pill leads to its thing, an edit keeps it', async () => {
    const thread = threadSummary({ id: THREAD, title: 'Billing' });
    const view = conversationView({
      thread,
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: {
            text: 'Look at billing',
            mentions: [
              {
                kind: 'conversation',
                id: OTHER,
                title: 'Outage review',
                text: 'User: what failed?',
                fileId: null,
              },
            ],
          },
        }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: { text: 'Done' },
        }),
      ],
    });
    serveConversation(() => view);
    const queries: { q: string | null; threadId: string | null }[] = [];
    server.use(
      http.get(`${API}/api/mentions`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        queries.push({ q: params.get('q'), threadId: params.get('threadId') });
        return HttpResponse.json({
          conversations: [],
          documents: [],
          tasks: [
            {
              id: TASK,
              title: 'Billing task',
              status: 'in_progress',
              updatedAt: fixtureTime(10),
            },
          ],
        } satisfies MentionOptionsResponse);
      }),
    );
    let refuse = true;
    const sends = recordSends(() => (refuse ? 409 : 202));
    const forks: unknown[] = [];
    server.use(
      http.post(`${API}/api/threads/${THREAD}/fork`, async ({ request }) => {
        forks.push(await request.json());
        return HttpResponse.json(
          threadSummary({ id: FORK, title: 'Billing' }),
          {
            status: 201,
          },
        );
      }),
    );
    const user = userEvent.setup();
    const shell = renderWithRuntime({ pathname: `/chat/${THREAD}` });
    await screen.findByText('Look at billing');

    // AC-07.4: the sent message's pill leads to the conversation
    expect(
      screen.getByRole('link', { name: /conversation .Outage review./ }),
    ).toHaveAttribute('href', `/chat/${OTHER}`);

    // AC-07.1, AC-07.2: `@` and a part of the title list the task; the choice is a pill, the typed part goes
    const message = field();
    await user.type(message, 'Compare with @bill');
    const option = await screen.findByRole('option', {
      name: 'Billing task, task',
    });
    expect(queries.at(-1)).toEqual({ q: 'bill', threadId: THREAD });
    expect(screen.getByText('Tasks')).toBeInTheDocument();
    await user.click(option);
    expect(message).toHaveValue('Compare with ');
    expect(
      screen.getByRole('group', { name: /Mention: task .Billing task./ }),
    ).toBeInTheDocument();

    // DC-7: a refused send gives the text and the pill back; the next one carries the mention
    await user.type(message, 'it{Enter}');
    await waitFor(() => expect(sends).toHaveLength(1));
    await waitFor(() => expect(message).toHaveValue('Compare with it'));
    expect(
      screen.getByRole('group', { name: /Mention: task .Billing task./ }),
    ).toBeInTheDocument();
    refuse = false;
    await user.type(message, '{Enter}');
    await waitFor(() => expect(sends).toHaveLength(2));
    expect(sends).toEqual([
      {
        text: 'Compare with it',
        sendKey: expect.any(String),
        mentions: [{ kind: 'task', id: TASK }],
      },
      {
        text: 'Compare with it',
        sendKey: expect.any(String),
        mentions: [{ kind: 'task', id: TASK }],
      },
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole('group', { name: /Mention: task .Billing task./ }),
      ).toBeNull(),
    );

    // AC-07.5: the edit field holds the original's pill, and the fork carries its reference
    const original = screen
      .getByText('Look at billing')
      .closest<HTMLElement>('[data-role="user"]');
    if (original === null) throw new Error('no own message');
    await user.click(within(original).getByRole('button', { name: 'Edit' }));
    const editor = screen
      .getByRole('textbox', { name: 'Edit' })
      .closest<HTMLElement>('[data-slot="aui_user-message-edit"]');
    if (editor === null) throw new Error('no edit field');
    expect(
      within(editor).getByRole('group', {
        name: /Mention: conversation .Outage review./,
      }),
    ).toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(shell.router.push).toHaveBeenCalledWith(`/chat/${FORK}`),
    );
    expect(forks).toEqual([
      {
        edit: {
          seq: 1,
          text: 'Look at billing',
          mentions: [{ kind: 'conversation', id: OTHER }],
        },
      },
    ]);
  });

  // WEB-2: AC-09.1 "the empty field and ↑: the text of the last own message". AC-09.2 "with text in the field ↑ works as today".
  //   AC-10.1 "typed text comes back after a reload". AC-10.3 "a sent message leaves the field empty after a reload". AC-10.4 "the
  //   field of a new conversation survives a reload too".
  // Catches: (1) ↑ in an empty field that takes nothing, an answer or an older message; (2) ↑ that replaces typed text; (3) a
  //   draft not saved, saved under another conversation or lost on the way back; (4) a sent text that comes back after a reload;
  //   (5) the new conversation's field not saved.
  it('WEB-2 AC-09.1, AC-09.2, AC-10.1, AC-10.3, AC-10.4: ↑ in the empty field repeats the last own message; the field survives a reload until it is sent, in a new conversation too', async () => {
    const thread = threadSummary({ id: THREAD, title: 'Reports' });
    const view = conversationView({
      thread,
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'First question' },
        }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: { text: 'One' },
        }),
        historyEntry({
          kind: 'user_message',
          seq: 3,
          content: { text: 'Second question' },
        }),
        historyEntry({
          kind: 'model_answer',
          seq: 4,
          content: { text: 'Two' },
        }),
      ],
    });
    serveConversation(() => view);
    const sends = recordSends();
    const user = userEvent.setup();
    const reload = async (pathname: string) => {
      const shell = renderWithRuntime({ pathname });
      await screen.findByRole('textbox', { name: 'Message' });
      return shell;
    };

    // AC-09.1, AC-09.2
    let shell = await reload(`/chat/${THREAD}`);
    await screen.findByText('Two');
    await user.click(field());
    await user.keyboard('{ArrowUp}');
    expect(field()).toHaveValue('Second question');
    await user.clear(field());
    await user.type(field(), 'Draft text{ArrowUp}');
    expect(field()).toHaveValue('Draft text');

    // AC-10.1: the reload brings the text back; AC-10.3: once sent, the reload brings nothing
    shell.unmount();
    shell = await reload(`/chat/${THREAD}`);
    await waitFor(() => expect(field()).toHaveValue('Draft text'));
    await user.type(field(), '{Enter}');
    await waitFor(() => expect(sends).toHaveLength(1));
    await waitFor(() => expect(field()).toHaveValue(''));
    shell.unmount();
    shell = await reload(`/chat/${THREAD}`);
    await screen.findByText('Two');
    expect(field()).toHaveValue('');
    shell.unmount();

    // AC-10.4: the field of a new conversation
    shell = await reload('/');
    await user.type(field(), 'A new idea');
    shell.unmount();
    await reload('/');
    await waitFor(() => expect(field()).toHaveValue('A new idea'));
  });

  // WEB-3: AC-11.5 "a started conversation and a message in the field, else «Send later» is unavailable". AC-11.1, AC-11.2 "a
  //   preset term: the field empties, the scheduled block shows the message". AC-11.4 "a refused message stays with its reason".
  //   AC-03.6 «Send now» and «Delete». DC-10 a `change state` event re-reads the block.
  // Catches: (1) «Send later» open on an empty field; (2) a delayed message that leaves its text in the field or never reaches
  //   the block; (3) a refusal the block does not show after a live event; (4) «Send now» or «Delete» that calls the wrong row or
  //   leaves it shown; (5) a row already gone that shows an error.
  it('WEB-3 AC-11.1, AC-11.2, AC-11.4, AC-11.5, AC-03.6, DC-10: «Send later» needs a message; the delayed message leaves the field for the scheduled block, shows its refusal after a live event, and goes by «Send now» or «Delete»', async () => {
    const thread = threadSummary({ id: THREAD, title: 'Team' });
    let delayed: DelayedMessage[] = [];
    const view = () =>
      conversationView({
        thread,
        entries: [
          historyEntry({ kind: 'task', seq: 1, content: { text: 'Hello' } }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'Hi' },
          }),
        ],
        delayed,
      });
    serveConversation(view);
    const row = (text: string, refusal: DelayedMessage['refusal']) => ({
      id: DELAYED,
      text,
      files: [],
      tools: [],
      mentions: [],
      sendAt: '2099-01-01T09:00:00.000Z',
      createdAt: fixtureTime(3),
      refusal,
    });
    const created: unknown[] = [];
    const calls: string[] = [];
    server.use(
      http.post(`${API}/api/threads/${THREAD}/delayed`, async ({ request }) => {
        created.push(await request.json());
        delayed = [row('Ping the team', null)];
        return HttpResponse.json(delayed[0], { status: 201 });
      }),
      http.post(
        `${API}/api/threads/${THREAD}/delayed/:delayedId/send`,
        ({ params }) => {
          calls.push(`send ${String(params['delayedId'])}`);
          delayed = [];
          return HttpResponse.json({ refusal: null });
        },
      ),
      http.delete(
        `${API}/api/threads/${THREAD}/delayed/:delayedId`,
        ({ params }) => {
          calls.push(`delete ${String(params['delayedId'])}`);
          delayed = [];
          return HttpResponse.json(
            {
              statusCode: 404,
              message: 'Delayed message not found',
              errorCode: 'DELAYED_NOT_FOUND',
            },
            { status: 404 },
          );
        },
      ),
    );
    const user = userEvent.setup();
    const shell = renderWithRuntime({ pathname: `/chat/${THREAD}` });
    await screen.findByText('Hi');

    // AC-11.5: unavailable on an empty field
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(
      await screen.findByRole('menuitem', { name: /Send later/ }),
    ).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');

    // AC-11.1, AC-11.2: a preset term; the field empties, the block shows the message
    await user.type(field(), 'Ping the team');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /Send later/ }),
    );
    await user.click(await screen.findByRole('button', { name: /In an hour/ }));
    const block = await screen.findByRole('region', {
      name: 'Scheduled messages',
    });
    expect(within(block).getByText('Ping the team')).toBeInTheDocument();
    expect(field()).toHaveValue('');
    expect(created).toEqual([
      { text: 'Ping the team', sendAt: expect.any(String) },
    ]);
    const { sendAt } = created[0] as { sendAt: string };
    expect(new Date(sendAt).getTime()).toBeGreaterThan(Date.now());

    // AC-11.4, DC-10: the server refused it; a live `change state` re-reads the block with the reason
    delayed = [row('Ping the team', 'conversation_closed')];
    await waitFor(() =>
      expect(shell.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${THREAD}`,
      ),
    );
    shell.live.emit('ready', {});
    shell.live.emit('change', { threadId: THREAD, kind: 'state' });
    expect(
      await within(block).findByText(
        'Not sent: the conversation no longer accepts messages',
      ),
    ).toBeInTheDocument();

    // AC-03.6: «Send now» sends this row and the block goes
    await user.click(within(block).getByRole('button', { name: 'Send now' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Scheduled messages' }),
      ).toBeNull(),
    );

    // «Delete» of a row already gone: the row goes without an error
    delayed = [row('Ping again', null)];
    shell.live.emit('change', { threadId: THREAD, kind: 'state' });
    const again = await screen.findByRole('region', {
      name: 'Scheduled messages',
    });
    await user.click(within(again).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Scheduled messages' }),
      ).toBeNull(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls).toEqual([`send ${DELAYED}`, `delete ${DELAYED}`]);
  });

  // WEB-4: AC-08.1 "«My prompts»: favourites first; «This conversation» and «All conversations»". AC-08.2 "the chosen text goes
  //   where the caret is". AC-08.4 "a star put or taken off in «My prompts» or on the own message in the feed". DC-8.
  // Catches: (1) the scope not sent as the conversation's id; (2) the chosen text replacing the field or appended at its end;
  //   (3) a star that calls the wrong message or the wrong method, or the feed's star that does not show the change.
  it('WEB-4 AC-08.1, AC-08.2, AC-08.4, DC-8: «My prompts» searches this conversation or all, puts the chosen text at the caret and stars it; the feed star of the own message puts and takes off the star', async () => {
    const thread = threadSummary({ id: THREAD, title: 'Reports' });
    let starredSeqs: number[] = [];
    const view = () =>
      conversationView({
        thread,
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Send the weekly report' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'Sent' },
          }),
        ],
        starredSeqs,
      });
    serveConversation(view);
    const scopes: (string | null)[] = [];
    const stars: string[] = [];
    server.use(
      http.get(`${API}/api/prompts`, ({ request }) => {
        scopes.push(new URL(request.url).searchParams.get('threadId'));
        return HttpResponse.json({
          prompts: [
            {
              text: 'Check the queue',
              marks: [],
              threadId: OTHER,
              seq: 3,
              threadTitle: 'Queue',
              sentAt: fixtureTime(20),
              starred: true,
            },
            {
              text: 'Send the weekly report',
              marks: [],
              threadId: THREAD,
              seq: 1,
              threadTitle: 'Reports',
              sentAt: fixtureTime(10),
              starred: false,
            },
          ],
          nextCursor: null,
        } satisfies PromptHistoryResponse);
      }),
      http.put(
        `${API}/api/threads/:threadId/messages/:seq/star`,
        ({ params }) => {
          stars.push(
            `put ${String(params['threadId'])} ${String(params['seq'])}`,
          );
          if (params['threadId'] === THREAD) starredSeqs = [1];
          return new HttpResponse(null, { status: 204 });
        },
      ),
      http.delete(
        `${API}/api/threads/:threadId/messages/:seq/star`,
        ({ params }) => {
          stars.push(
            `delete ${String(params['threadId'])} ${String(params['seq'])}`,
          );
          starredSeqs = [];
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${THREAD}` });
    await screen.findByText('Sent');

    // AC-08.4 in the feed: the own message's star puts and takes off the star
    const own = screen
      .getByText('Send the weekly report')
      .closest<HTMLElement>('[data-role="user"]');
    if (own === null) throw new Error('no own message');
    const feedStar = within(own).getByRole('button', { name: 'Favourite' });
    expect(feedStar).toHaveAttribute('aria-pressed', 'false');
    await user.click(feedStar);
    await waitFor(() =>
      expect(feedStar).toHaveAttribute('aria-pressed', 'true'),
    );
    await user.click(feedStar);
    await waitFor(() =>
      expect(feedStar).toHaveAttribute('aria-pressed', 'false'),
    );

    // AC-08.1: the dialog lists favourites first and searches this conversation by its id
    await user.type(field(), 'Before  after');
    field().setSelectionRange(7, 7);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /My prompts/ }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'My prompts' });
    await within(dialog).findByRole('group', { name: 'Favourites' });
    await user.click(
      within(dialog).getByRole('radio', { name: 'This conversation' }),
    );
    await waitFor(() => expect(scopes).toEqual([null, THREAD]));

    // AC-08.4 in the dialog: the star of a row calls its own message
    const rowStars = within(dialog).getAllByRole('button', {
      name: 'Favourite',
    });
    await user.click(rowStars[1] as HTMLElement);
    await waitFor(() =>
      expect(rowStars[1]).toHaveAttribute('aria-pressed', 'true'),
    );

    // AC-08.2: the chosen text goes where the caret was
    await user.click(
      within(dialog).getByRole('button', { name: /^Send the weekly report,/ }),
    );
    await waitFor(() =>
      expect(field()).toHaveValue('Before Send the weekly report after'),
    );
    expect(stars).toEqual([
      `put ${THREAD} 1`,
      `delete ${THREAD} 1`,
      `put ${THREAD} 1`,
    ]);
  });
});
