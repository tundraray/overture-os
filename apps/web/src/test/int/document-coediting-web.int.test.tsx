import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { DOCUMENT_MAX_CHARS, type Document } from '@overture-os/contracts';
import {
  conversationView,
  fixtureTime,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';
import { createTestLiveSource } from '@overture-os/ui/testing';

import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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

/** The chat agent's `notepad_create` call and its result: the feed draws a document card for it. */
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

describe('document co-editing: web integration (jsdom + MSW)', () => {
  // Catches: a draft lost when its tab is left or the panel is hidden; a
  //   closing path (×, Delete) that closes without the question; a question that names the
  //   other document, or «Leave» that closes the wrong tab or drops the other draft; «Stay» that closes anyway; the
  //   chat agent's
  //   `notepad_create` drawn as a call row without a card.
  it('an edit survives tab switches and a hidden panel; each closing path asks about its own document only', async () => {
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

    // back to Plan, then the panel hidden and shown — the draft is the same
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

    // Delete on the Plan pill asks about Plan; «Stay» keeps the tab and the draft
    within(panel()).getByRole('tab', { name: 'Plan' }).focus();
    await user.keyboard('{Delete}');
    const asked = await screen.findByRole('alertdialog');
    expect(asked).toHaveTextContent('Your changes to “Plan” will be lost.');
    await user.click(within(asked).getByRole('button', { name: 'Stay' }));
    expect(pills()).toEqual(['Overview', 'Plan (selected)', 'Notes']);
    expect(field().textContent).toBe('Plan text, mine.');

    // × of the Notes pill asks about Notes only; leaving closes Notes and keeps the Plan draft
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
    expect(router.replace).toHaveBeenCalledWith('/space');
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // The router commits the new address later than the click.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(back).not.toHaveBeenCalled();
    window.history.replaceState(null, '', '/space');
    setPathname('/space');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(back).not.toHaveBeenCalled();

    setPathname('/space/documents/7');
    expect(await screen.findByText('There is no such item')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Document text' })).toBeNull();
  });

  it('the limit stops a save without a request; a change under the edit asks which text stays and «Keep mine» saves over the newest version', async () => {
    const conversation = serveConversation([
      document({ id: 7, title: 'Plan' }),
    ]);

    const { user, documentsChanged } = await renderConversation();
    await openCard(user, 'Plan');
    const save = () => within(tabBody()).findByRole('button', { name: 'Save' });

    // one character over the limit — the error over the save row, the caret in the text, no request
    await typeText(user, 'x'.repeat(DOCUMENT_MAX_CHARS + 1));
    await user.click(await save());

    expect(
      await within(tabBody()).findByText(
        /^Shorten the text by 1 character: a document can hold up to/,
      ),
    ).toBeInTheDocument();

    expect(field()).toHaveFocus();
    expect(conversation.writes).toEqual([]);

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

    // «Show difference» puts the comparison in place of the text, «Back to editing» returns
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

    // a second change while the choice is open; «Keep mine» saves over the newest version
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

    // «Take current» puts the saved text into the editor, and the save row leaves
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

  it('the card marks a waiting proposal live; after a save «Accept» asks first; a proposal gone shows the notice', async () => {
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

    // the agent's proposal arrives — the card says so without a reload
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

    // the block and the comparison count the same lines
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

    // saved after the proposal — «Accept» asks first, and «Take suggestion» accepts from the version on screen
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

  // Catches: a version row without its kind, the person or the agent;
  //   a version view that draws another text; a restore that sends another version, or ends without the restored text
  //   or with
  //   focus elsewhere than «Versions»; a read-only document that can still be typed in or offers «Restore this version».
  it('the versions name kind and author, a restore shows the restored text with focus on «Versions»; a read-only document offers no edit and no restore', async () => {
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

    // newest first, each with its kind and author; a row opens the version's text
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

    // the restore sends the version on screen, then the document shows the restored text with focus on «Versions»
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
