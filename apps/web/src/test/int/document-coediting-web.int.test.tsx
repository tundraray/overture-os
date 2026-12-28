// document-coediting / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/document-coediting/design-web.md (KD-1 .. KD-7, Flows 1 .. 3, DC-1 .. DC-15); UXRD DE-01 .. DE-09,
//   MC-3, MC-4, MC-6, MC-8, MC-9; PRD FR-01, FR-03 .. FR-06.
//
// Harness (src/test/): `renderWithRuntime({ pathname, liveSource })` mounts the shell with mocked next/navigation and a test live
//   source; MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`); answers built to pass the schemas of
//   `packages/contracts`. The documents of the conversation live in one map the handlers read on every request, so a test changes
//   the server's document and sends the live `documents` event, as the API does after a write.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore. The panel, the edit drafts, the leave guard,
//   to-feed, the cards and every component are real.
//
// Budget (part web): Integration 5 of 5, E2E 0.
//
// Lower levels hold the rules these tests only wire, not repeated here: the drafts' and the leave guard's rules
//   (edit-drafts.test.ts, leave-guard.test.ts), the line comparison and its size limits (line-diff.test.ts), the first line of
//   a write's answer (contracts). The server's refusals and their order: apps/api document-coediting-server INT-2.
// Not automated: the caret across a width change (DC-1; jsdom has no layout, the hidden panel already remounts the tab);
//   the edit holding the question when the user leaves the conversation (DC-3; the same `leaveGuard` key the closing paths
//   read); the `notepad_create` row in a subagent's feed (DC-15; the `notepad_create` record's rule `documentCardOf` reads
//   no card outside a conversation's feed).

import { DOCUMENT_MAX_CHARS, type Document } from '@overture-os/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { fixtureTime, historyEntry } from '@overture-os/contracts/testing';
import { conversationView, threadList, threadSummary } from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };
const THREAD_ID = '00000000-0000-4000-8000-00000000000a';
const THREAD = threadSummary({ id: THREAD_ID, title: 'Payments' });
const DOCUMENTS = `${API}/api/documents`;

type OwnDocument = Extract<Document, { access: 'owner' }>;

const document = (overrides: Partial<OwnDocument> = {}): OwnDocument => ({
  id: 7,
  access: 'owner',
  owner: { id: '00000000-0000-4000-8000-000000000001', name: 'Anna' },
  threadId: THREAD_ID,
  agentId: THREAD_ID,
  title: 'Plan',
  description: 'The plan of the migration',
  report: false,
  version: 1,
  writer: 'Main chat',
  person: null,
  chars: 9,
  writing: false,
  updatedAt: fixtureTime(10),
  proposal: null,
  text: 'Line one.',
  proposalText: null,
  readOnly: false,
  ...overrides,
});

/** The chat agent's `notepad_create` call and its result: the feed draws a document card for it (DC-15). */
function created(seq: number, id: number, title: string) {
  const callId = `create-${id}`;
  const args = { title, description: `${title} notes`, text: '' };
  return [
    historyEntry({
      kind: 'model_answer',
      seq,
      content: {
        text: `Wrote ${title}.`,
        toolCalls: [
          { callId, tool: 'notepad_create', server: null, args, state: 'done' },
        ],
      },
    }),
    historyEntry({
      kind: 'tool_result',
      seq: seq + 1,
      content: {
        callId,
        tool: 'notepad_create',
        server: null,
        args,
        outcome: 'success',
        text: `Document ${id}: ${title}\nSize: 0 characters, 1 lines`,
      },
    }),
  ];
}

const NOT_FOUND = (errorCode: string) =>
  HttpResponse.json(
    { statusCode: 404, message: 'Not found', errorCode },
    { status: 404 },
  );

/**
 * The conversation with the chat agent's documents, and the document routes over one map. Every write is recorded
 * as `METHOD path body`; `answer` decides a write's response (default: 500, so a write the test did not expect fails
 * loudly).
 */
function serveConversation(initial: readonly OwnDocument[]) {
  const docs = new Map(initial.map((doc) => [doc.id, doc]));
  const writes: string[] = [];
  let answer: (write: string) => Response = () =>
    HttpResponse.json(
      { statusCode: 500, message: 'unexpected' },
      { status: 500 },
    );
  const view = conversationView({
    thread: THREAD,
    entries: [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Plan the migration' },
      }),
      ...initial.flatMap((doc, index) =>
        created(2 + index * 2, doc.id, doc.title),
      ),
    ],
  });
  const recorded = async (request: Request, path: string) => {
    const text = await request.text();
    const write = `${request.method} ${path}${text === '' ? '' : ` ${text}`}`;
    writes.push(write);
    return answer(write);
  };
  server.use(
    threadListHandler(() => HttpResponse.json(threadList([THREAD]))),
    http.get(`${API}/api/threads/${THREAD_ID}`, () =>
      HttpResponse.json(THREAD),
    ),
    http.get(`${API}/api/threads/${THREAD_ID}/history`, () =>
      HttpResponse.json(view),
    ),
    http.get(`${API}/api/threads/${THREAD_ID}/documents`, () =>
      HttpResponse.json({ documents: [...docs.values()] }),
    ),
    http.get(`${DOCUMENTS}/:id`, ({ params }) => {
      const doc = docs.get(Number(params['id']));
      return doc === undefined
        ? NOT_FOUND('DOCUMENT_NOT_FOUND')
        : HttpResponse.json(doc);
    }),
    http.get(`${DOCUMENTS}/:id/comments`, () =>
      HttpResponse.json({ comments: [] }),
    ),
    http.put(`${DOCUMENTS}/:id`, ({ request, params }) =>
      recorded(request, `/${String(params['id'])}`),
    ),
    http.post(`${DOCUMENTS}/:id/revert`, ({ request, params }) =>
      recorded(request, `/${String(params['id'])}/revert`),
    ),
    http.post(`${DOCUMENTS}/:id/proposal/:decision`, ({ request, params }) =>
      recorded(
        request,
        `/${String(params['id'])}/proposal/${String(params['decision'])}`,
      ),
    ),
  );
  return {
    writes,
    set(id: number, patch: Partial<OwnDocument>): OwnDocument {
      const next = { ...docs.get(id), ...patch } as OwnDocument;
      docs.set(id, next);
      return next;
    },
    remove(id: number): void {
      docs.delete(id);
    },
    answer(next: (write: string) => Response): void {
      answer = next;
    },
  };
}

/** Renders the conversation and waits for its feed and its live source. */
async function renderConversation() {
  const live = createTestLiveSource();
  const user = userEvent.setup();
  renderWithRuntime({
    pathname: `/chat/${THREAD_ID}`,
    media: DESKTOP,
    liveSource: live,
  });
  await screen.findByText('Plan the migration');
  await waitFor(() =>
    expect(live.current()?.url).toBe(
      `${API}/api/events?watch=thread%3A${THREAD_ID}`,
    ),
  );
  /** The live `documents` event of the conversation, as the API sends it after a write. */
  const documentsChanged = (): void =>
    live.emit('change', { threadId: THREAD_ID, kind: 'documents' });
  return { user, documentsChanged };
}

const panel = (): HTMLElement =>
  screen.getByRole('complementary', { name: 'Panel' });

/** The pills of the panel, left to right — the pinned Overview first — each as «name» or «name (selected)». */
const pills = (): string[] =>
  within(panel())
    .queryAllByRole('tab')
    .map(
      (tab) =>
        `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? ' (selected)' : ''}`,
    );

const tabBody = (): HTMLElement => within(panel()).getByRole('tabpanel');

/** «Open» of the document's card in the feed. */
async function openCard(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  await user.click(
    await screen.findByRole('button', { name: `Open “${title}” in panel` }),
  );
}

const field = (): HTMLElement =>
  within(tabBody()).getByRole('textbox', { name: 'Document text' });

/** Replaces the document's text in the editor; it comes as a paste, since jsdom has no layout to type by. */
async function typeText(
  user: ReturnType<typeof userEvent.setup>,
  text: string,
): Promise<void> {
  const editor = await within(tabBody()).findByRole('textbox', {
    name: 'Document text',
  });
  editor.focus();
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(text);
}

describe('document-coediting / web - integration (jsdom + MSW)', () => {
  // AC-01.2, DC-1, DC-2, DC-3, DC-15 (KD-1, KD-2; MC-3). Catches: a draft lost when its tab is left or the panel is hidden; a
  //   closing path (×, Delete) that closes without the question; a question that names the
  //   other document, or «Leave» that closes the wrong tab or drops the other draft; «Stay» that closes anyway; the chat agent's
  //   `notepad_create` drawn as a call row without a card.
  it('DC-1 .. DC-3, DC-15: an edit survives tab switches and a hidden panel; each closing path asks about its own document only', async () => {
    serveConversation([
      document({ id: 7, title: 'Plan', text: 'Plan text.' }),
      document({ id: 8, title: 'Notes', text: 'Notes text.' }),
    ]);
    const { user } = await renderConversation();

    // Both cards open their tabs; each tab gets its own edit
    await openCard(user, 'Plan');
    await typeText(user, 'Plan text, mine.');
    await openCard(user, 'Notes');
    await typeText(user, 'Notes text, mine.');
    expect(pills()).toEqual(['Overview', 'Plan', 'Notes (selected)']);

    // DC-1: back to Plan, then the panel hidden and shown — the draft is the same
    await user.click(within(panel()).getByRole('tab', { name: 'Plan' }));
    expect(field().textContent).toBe('Plan text, mine.');
    const toggle = screen
      .getAllByRole('button', { name: /^(Open|Hide) panel$/ })
      .find((button) => button.hasAttribute('aria-expanded'));
    if (toggle === undefined) throw new Error('no panel button');
    await user.click(toggle);
    expect(screen.queryByRole('complementary', { name: 'Panel' })).toBeNull();
    await user.click(toggle);
    expect(
      await within(panel()).findByRole('textbox', { name: 'Document text' }),
    ).toHaveTextContent('Plan text, mine.');

    // DC-2: Delete on the Plan pill asks about Plan; «Stay» keeps the tab and the draft
    within(panel()).getByRole('tab', { name: 'Plan' }).focus();
    await user.keyboard('{Delete}');
    const asked = await screen.findByRole('alertdialog');
    expect(asked).toHaveTextContent('Your changes to “Plan” will be lost.');
    await user.click(within(asked).getByRole('button', { name: 'Stay' }));
    expect(pills()).toEqual(['Overview', 'Plan (selected)', 'Notes']);
    expect(field().textContent).toBe('Plan text, mine.');

    // DC-3: × of the Notes pill asks about Notes only; leaving closes Notes and keeps the Plan draft
    const notesPill = within(panel()).getByRole('tab', { name: 'Notes' });
    const close = notesPill.parentElement?.querySelector('button[aria-hidden]');
    if (!(close instanceof HTMLElement)) throw new Error('no × on the pill');
    await user.click(close);
    const notesAsked = await screen.findByRole('alertdialog');
    expect(notesAsked).toHaveTextContent(
      'Your changes to “Notes” will be lost.',
    );
    await user.click(
      within(notesAsked).getByRole('button', { name: 'Leave without saving' }),
    );
    await waitFor(() =>
      expect(pills()).toEqual(['Overview', 'Plan (selected)']),
    );
    expect(field().textContent).toBe('Plan text, mine.');
  });

  // Catches: an unsaved edit that disappears with its document, or a tab of it that closes without asking.
  it('a document deleted under an edit keeps the edit on the screen until the tab is closed on purpose', async () => {
    const conversation = serveConversation([
      document({ id: 7, title: 'Plan' }),
    ]);
    const { user, documentsChanged } = await renderConversation();
    await openCard(user, 'Plan');
    await typeText(user, 'Line one, mine.');

    conversation.remove(7);
    documentsChanged();
    const lost = await within(tabBody()).findByRole('alert');
    expect(lost).toHaveTextContent('The document is gone or closed to you.');
    expect(field().textContent).toBe('Line one, mine.');
    await user.click(within(lost).getByRole('button', { name: 'Copy text' }));
    expect(await window.navigator.clipboard.readText()).toBe('Line one, mine.');

    within(panel()).getByRole('tab', { name: 'Plan' }).focus();
    await user.keyboard('{Delete}');
    const asked = await screen.findByRole('alertdialog');
    expect(asked).toHaveTextContent('Your changes to “Plan” will be lost.');
    await user.click(
      within(asked).getByRole('button', { name: 'Leave without saving' }),
    );
    // The last tab closed: the panel stays open on Overview.
    await waitFor(() => expect(pills()).toEqual(['Overview (selected)']));
  });

  // Catches: a step back in the browser's history that undoes the way to Space, and a refused document drawn again.
  it('«To Space» leaves a document closed under an edit without a question and without a step back', async () => {
    const conversation = serveConversation([
      document({ id: 7, title: 'Plan' }),
    ]);
    server.use(
      http.get(`${API}/api/space`, () =>
        HttpResponse.json({ items: [], total: 0, nextCursor: null }),
      ),
    );
    const user = userEvent.setup();
    const { router, setPathname } = renderWithRuntime({
      pathname: '/space/documents/7',
      media: DESKTOP,
    });
    const text = await screen.findByRole('textbox', { name: 'Document text' });
    text.focus();
    await user.keyboard('{Control>}a{/Control}');
    await user.paste('Line one, mine.');
    const back = vi.spyOn(window.history, 'back');
    // Restored here too when an expectation fails.
    onTestFinished(() => back.mockRestore());

    conversation.remove(7);
    conversation.answer(() => NOT_FOUND('DOCUMENT_NOT_FOUND'));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'To Space' }));
    expect(router.push).toHaveBeenCalledWith('/space');
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // The router commits the new address later than the click.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(back).not.toHaveBeenCalled();
    window.history.pushState(null, '', '/space');
    setPathname('/space');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(back).not.toHaveBeenCalled();

    setPathname('/space/documents/7');
    expect(await screen.findByText('There is no such item')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Document text' })).toBeNull();
  });

  // AC-05.1, AC-05.2, DC-4, DC-5, DC-13, DC-14 (KD-4, KD-6, Flow 1; MC-2, MC-4). Catches: a request over the limit; a live change
  //   that overwrites the draft or shows no MC-4 line; «Save» under a change that sends at once; «Keep mine» that sends the
  //   version the edit started from or the one the choice opened on instead of the newest; «Take current» that keeps the draft
  //   or leaves the save row; «Show difference» that does not replace the text, stays beside the comparison or does not get
  //   focus back.
  it('DC-4, DC-5, DC-13, DC-14: the limit stops a save without a request; a change under the edit asks which text stays and «Keep mine» saves over the newest version', async () => {
    const conversation = serveConversation([
      document({ id: 7, title: 'Plan' }),
    ]);
    const { user, documentsChanged } = await renderConversation();
    await openCard(user, 'Plan');
    const save = () => within(tabBody()).findByRole('button', { name: 'Save' });

    // DC-4: one character over the limit — the error over the save row, the caret in the text, no request
    await typeText(user, 'x'.repeat(DOCUMENT_MAX_CHARS + 1));
    await user.click(await save());
    expect(
      await within(tabBody()).findByText(
        /^Shorten the text by 1 character: a document can hold up to/,
      ),
    ).toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(conversation.writes).toEqual([]);

    // DC-5: the agent writes under the edit — the MC-4 line, the draft untouched, «Save» opens the choice without a request
    await typeText(user, 'Line one, mine.');
    conversation.set(7, {
      version: 2,
      writer: 'Research',
      text: 'Line one.\nLine two.',
      updatedAt: fixtureTime(20),
    });
    documentsChanged();
    expect(
      await within(tabBody()).findByText(
        /^The document changed while you were editing: Research.*When you save/,
      ),
    ).toBeInTheDocument();
    expect(field().textContent).toBe('Line one, mine.');
    await user.click(await save());
    expect(
      await within(tabBody()).findByText(
        /^The document changed while you were editing: Research.*Which text/,
      ),
    ).toBeInTheDocument();
    expect(conversation.writes).toEqual([]);

    // DC-13: «Show difference» puts the comparison in place of the text, «Back to editing» returns
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Show difference' }),
    );
    expect(
      within(tabBody()).getByRole('heading', {
        name: 'What changes if you keep your edit',
      }),
    ).toBeInTheDocument();
    expect(
      within(tabBody()).queryByRole('textbox', { name: 'Document text' }),
    ).toBeNull();
    expect(
      within(tabBody()).queryByRole('button', { name: 'Show difference' }),
    ).toBeNull();
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Back to editing' }),
    );
    expect(
      within(tabBody()).getByRole('button', { name: 'Show difference' }),
    ).toHaveFocus();

    // DC-14: a second change while the choice is open; «Keep mine» saves over the newest version
    conversation.set(7, {
      version: 3,
      writer: 'Analyst',
      text: 'Line one.\nLine three.',
      updatedAt: fixtureTime(30),
    });
    documentsChanged();
    await within(tabBody()).findByText(
      /^The document changed while you were editing: Analyst/,
    );
    conversation.answer(() =>
      HttpResponse.json(
        conversation.set(7, {
          version: 4,
          writer: null,
          person: 'Anna',
          text: 'Line one, mine.',
        }),
      ),
    );
    // By keyboard: without a layout the panel's resize handle takes the focus of any press of the pointer.
    within(tabBody()).getByRole('button', { name: 'Keep mine' }).focus();
    await user.keyboard('{Enter}');
    // The save ends in the text: «Saved» in place of the buttons, the caret where it was
    expect(await within(tabBody()).findByText('Saved')).toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(field().textContent).toBe('Line one, mine.');
    expect(
      within(tabBody()).queryByRole('button', { name: 'Save' }),
    ).toBeNull();
    expect(conversation.writes).toEqual([
      'PUT /7 {"text":"Line one, mine.","expectedVersion":3}',
    ]);

    // DC-13: «Take current» puts the saved text into the editor, and the save row leaves
    await typeText(user, 'Line one, mine again.');
    conversation.set(7, {
      version: 5,
      writer: 'Research',
      person: null,
      text: 'Line five.',
    });
    documentsChanged();
    await within(tabBody()).findByText(
      /^The document changed while you were editing: Research.*When you save/,
    );
    await user.click(await save());
    await user.click(
      await within(tabBody()).findByRole('button', { name: 'Take current' }),
    );
    await waitFor(() => expect(field().textContent).toBe('Line five.'));
    expect(
      within(tabBody()).queryByRole('button', { name: 'Save' }),
    ).toBeNull();
    expect(conversation.writes).toHaveLength(1);
  });

  // AC-03.1 .. AC-03.4, DC-7 .. DC-10 (KD-3, Flow 3; MC-6, MC-8). Catches: a card without the proposal mark, or one that keeps it
  //   after the decision, without a reload; a block whose summary differs from the comparison's; «Accept» after a save that
  //   sends before the choice, or sends another version; a proposal gone by a live change or by 404 that still shows its lines
  //   or its decision.
  it('DC-7 .. DC-10: the card marks a waiting proposal live; after a save «Accept» asks first; a proposal gone shows MC-6', async () => {
    const conversation = serveConversation([
      document({
        id: 7,
        title: 'Plan',
        version: 2,
        writer: null,
        person: 'Anna',
      }),
    ]);
    const { user, documentsChanged } = await renderConversation();
    const card = await screen.findByRole('button', {
      name: 'Open “Plan” in panel',
    });
    expect(card).toHaveTextContent('Document · v2');

    // DC-7: the agent's proposal arrives — the card says so without a reload
    const proposal = {
      writer: 'Research',
      at: fixtureTime(40),
      afterSave: true,
    };
    conversation.set(7, {
      proposal,
      proposalText: 'Line one.\nLine two.\nLine three.',
    });
    documentsChanged();
    await waitFor(() =>
      expect(card).toHaveTextContent('Suggestion awaits your decision'),
    );

    // DC-8: the block and the comparison count the same lines
    await openCard(user, 'Plan');
    const block = await within(tabBody()).findByRole('region', {
      name: "Agent's suggestion",
    });
    expect(block).toHaveTextContent('Lines added: 2, removed: 0');
    expect(block).toHaveTextContent(
      'The document was saved after this suggestion',
    );
    await user.click(
      within(block).getByRole('button', { name: 'Review changes' }),
    );
    expect(tabBody()).toHaveTextContent('Lines added: 2, removed: 0');

    // DC-9: saved after the proposal — «Accept» asks first, and «Take suggestion» accepts from the version on screen
    await user.click(within(tabBody()).getByRole('button', { name: 'Accept' }));
    expect(
      await within(tabBody()).findByText(
        'The document was saved after this suggestion. Which text should stay?',
      ),
    ).toBeInTheDocument();
    expect(conversation.writes).toEqual([]);
    conversation.answer(() =>
      HttpResponse.json(
        conversation.set(7, {
          version: 3,
          writer: 'Research',
          person: 'Anna',
          text: 'Line one.\nLine two.\nLine three.',
          proposal: null,
          proposalText: null,
        }),
      ),
    );
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Take suggestion' }),
    );
    const versionsButton = await within(tabBody()).findByRole('button', {
      name: 'Versions',
    });
    await waitFor(() => expect(versionsButton).toHaveFocus());
    expect(conversation.writes).toEqual([
      `POST /7/proposal/accept {"expectedVersion":2,"expectedProposalAt":"${fixtureTime(40)}"}`,
    ]);
    documentsChanged();
    await waitFor(() =>
      expect(card).not.toHaveTextContent('Suggestion awaits your decision'),
    );

    // DC-10: a new proposal decided in another window — the open comparison shows MC-6, «Back to document» reads again
    conversation.set(7, {
      proposal: { ...proposal, afterSave: false, at: fixtureTime(50) },
      proposalText: 'Line one.',
    });
    documentsChanged();
    await user.click(
      await within(tabBody()).findByRole('button', { name: 'Review changes' }),
    );
    conversation.set(7, { proposal: null, proposalText: null });
    documentsChanged();
    expect(
      await within(tabBody()).findByText(
        'This suggestion is gone: it was already accepted or rejected',
      ),
    ).toBeInTheDocument();
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Back to document' }),
    );

    // DC-10: the next proposal is gone on the server only — «Reject» answers 404 and shows MC-6 instead of the lines
    conversation.set(7, {
      proposal: { ...proposal, afterSave: false, at: fixtureTime(60) },
      proposalText: 'Line zero.',
    });
    documentsChanged();
    await user.click(
      await within(tabBody()).findByRole('button', { name: 'Review changes' }),
    );
    conversation.answer(() => NOT_FOUND('PROPOSAL_NOT_FOUND'));
    await user.click(within(tabBody()).getByRole('button', { name: 'Reject' }));
    expect(
      await within(tabBody()).findByText(
        'This suggestion is gone: it was already accepted or rejected',
      ),
    ).toBeInTheDocument();
    expect(
      within(tabBody()).queryByRole('button', { name: 'Accept' }),
    ).toBeNull();
    expect(conversation.writes.at(-1)).toBe(
      `POST /7/proposal/reject {"expectedProposalAt":"${fixtureTime(60)}"}`,
    );
  });

  it('requires a new decision when a suggestion changes during partial acceptance', async () => {
    const at = fixtureTime(40);
    const original = 'One.\nMiddle.\nThree.';
    const conversation = serveConversation([
      document({
        id: 7,
        title: 'Plan',
        version: 2,
        text: original,
        writer: null,
        person: 'Anna',
        proposal: { writer: 'Research', at, afterSave: false },
        proposalText: 'First.\nMiddle.\nThird.',
      }),
    ]);
    const { user } = await renderConversation();
    await openCard(user, 'Plan');
    await user.click(
      await within(tabBody()).findByRole('button', { name: 'Review changes' }),
    );
    await user.click(
      within(tabBody()).getByRole('checkbox', { name: 'Keep change 2 of 2' }),
    );
    const updatedAt = fixtureTime(50);
    conversation.answer(() => {
      conversation.set(7, {
        proposal: { writer: 'Research', at: updatedAt, afterSave: false },
        proposalText: 'New first.\nMiddle.\nNew third.',
      });
      return HttpResponse.json(
        { statusCode: 409, message: 'Conflict', errorCode: 'PROPOSAL_CHANGED' },
        { status: 409 },
      );
    });
    await user.click(
      within(tabBody()).getByRole('button', {
        name: 'Accept selected: 1 of 2',
      }),
    );
    await within(tabBody()).findByText(
      /The suggestion changed while you were reading it/,
    );
    expect(conversation.writes).toEqual([
      `PUT /7 ${JSON.stringify({ text: 'First.\nMiddle.\nThree.', expectedVersion: 2, expectedProposalAt: at })}`,
    ]);
    expect(
      within(tabBody()).getByRole('checkbox', { name: 'Keep change 2 of 2' }),
    ).toBeChecked();
    conversation.answer(() =>
      HttpResponse.json(
        conversation.set(7, { proposal: null, proposalText: null }),
      ),
    );
    await user.click(within(tabBody()).getByRole('button', { name: 'Reject' }));
    await within(tabBody()).findByRole('button', { name: 'Versions' });
    expect(conversation.writes.at(-1)).toBe(
      `POST /7/proposal/reject ${JSON.stringify({ expectedProposalAt: updatedAt })}`,
    );
  });

  // AC-04.1 .. AC-04.3, AC-01.4, DC-6, DC-11, DC-12 (FR-04; MC-7, MC-9). Catches: a version row without its kind, the person or the agent;
  //   a version view that draws another text; a restore that sends another version, or ends without the restored text or with
  //   focus elsewhere than «Versions»; a read-only document that can still be typed in or offers «Restore this version».
  it('DC-6, DC-11, DC-12: the versions name kind and author, a restore shows the restored text with focus on «Versions»; a read-only document offers no edit and no restore', async () => {
    const conversation = serveConversation([
      document({
        id: 7,
        title: 'Plan',
        version: 3,
        writer: null,
        person: 'Anna',
        text: 'Third.',
      }),
    ]);
    const versions = [
      {
        version: 3,
        kind: 'changed',
        writer: null,
        person: 'Anna',
        at: fixtureTime(30),
        revertedFrom: null,
      },
      {
        version: 2,
        kind: 'accepted',
        writer: 'Research',
        person: 'Anna',
        at: fixtureTime(20),
        revertedFrom: null,
      },
      {
        version: 1,
        kind: 'created',
        writer: 'Main chat',
        person: null,
        at: fixtureTime(10),
        revertedFrom: null,
      },
    ];
    server.use(
      http.get(`${DOCUMENTS}/7/versions`, () =>
        HttpResponse.json({ versions }),
      ),
      http.get(`${DOCUMENTS}/7/versions/1`, () =>
        HttpResponse.json({ ...versions[2], text: 'First.' }),
      ),
    );
    const { user, documentsChanged } = await renderConversation();
    await openCard(user, 'Plan');

    // DC-11: newest first, each with its kind and author; a row opens the version's text
    await user.click(
      await within(tabBody()).findByRole('button', { name: 'Versions' }),
    );
    const rows = await within(tabBody()).findAllByRole('button', {
      name: /^Open version from/,
    });
    expect(
      rows.map((row) => row.textContent?.split(' · ').slice(0, 2).join(' · ')),
    ).toEqual([
      'Edited · Anna',
      'Suggestion accepted · Research, decided by Anna',
      'Created · Main chat',
    ]);
    await user.click(rows[2]!);
    expect(await within(tabBody()).findByText('First.')).toBeInTheDocument();

    // DC-12: the restore sends the version on screen, then the document shows the restored text with focus on «Versions»
    conversation.answer(() =>
      HttpResponse.json(conversation.set(7, { version: 4, text: 'First.' })),
    );
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Restore this version' }),
    );
    const versionsButton = await within(tabBody()).findByRole('button', {
      name: 'Versions',
    });
    await waitFor(() => expect(versionsButton).toHaveFocus());
    await waitFor(() => expect(field()).toHaveTextContent('First.'));
    expect(conversation.writes).toEqual([
      'POST /7/revert {"version":1,"expectedVersion":3}',
    ]);

    // DC-6: read only — the reading view instead of the editor, the MC-9 line, and no restore in the version view
    conversation.set(7, { readOnly: true });
    documentsChanged();
    expect(
      await within(tabBody()).findByText(
        "Read only: documents can't be edited in this conversation",
      ),
    ).toBeInTheDocument();
    expect(
      within(tabBody()).queryByRole('textbox', { name: 'Document text' }),
    ).toBeNull();
    expect(within(tabBody()).getByText('First.')).toBeInTheDocument();
    await user.click(
      within(tabBody()).getByRole('button', { name: 'Versions' }),
    );
    await user.click(
      (
        await within(tabBody()).findAllByRole('button', {
          name: /^Open version from/,
        })
      )[2]!,
    );
    await within(tabBody()).findByText('First.');
    expect(
      within(tabBody()).queryByRole('button', { name: 'Restore this version' }),
    ).toBeNull();
  });
});
