import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_FILE_MB_MAX,
  MEGABYTE,
  type Section,
  type ThreadListResponse,
  type ThreadSummary,
} from '@overture-os/contracts';
import {
  conversationMatch,
  conversationView,
  fixtureId,
  historyEntry,
  searchResponse,
  threadSummary,
} from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };
const NOW = new Date('2026-10-28T12:00:00+01:00');
const PLAN = threadSummary({ id: fixtureId(401), title: 'Release plan' });
const BUDGET = threadSummary({ id: fixtureId(402), title: 'Budget' });
const WORK: Section = { id: fixtureId(411), name: 'Work' };
const TRAVEL: Section = { id: fixtureId(412), name: 'Travel' };

const OLD = threadSummary({
  id: fixtureId(403),
  title: 'Old plan',
  archivedAt: '2026-10-20T10:00:00.000Z',
});

type User = ReturnType<typeof userEvent.setup>;

/** GET /api/threads page 1: the dates list, the pinned ones and the sections with their conversations. */
function firstPage({
  dates = [],
  pinned = [],
  sections = [],
}: {
  dates?: ThreadSummary[];
  pinned?: ThreadSummary[];
  sections?: (Section & { threads: ThreadSummary[] })[];
}): ThreadListResponse {
  const item = (thread: ThreadSummary) => ({
    ...thread,
    state: null,
    stateAt: null,
    answered: false,
    titleSetByHand: false,
    projectId: null,
  });

  return {
    threads: dates.map(item),
    pinned: pinned.map(item),
    sections: sections.map((section) => ({
      ...section,
      threads: section.threads.map(item),
    })),
    nextCursor: null,
    counts: null,
    assistant: null,
  };
}

/** Every request of `method` to a path under `/api` that `matches`, with its body. */
function recordRequests(
  method: string,
  matches: (path: string) => boolean,
): { path: string; body: unknown }[] {
  const seen: { path: string; body: unknown }[] = [];

  server.events.on('request:start', ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== method || !matches(path)) return;

    void request
      .clone()
      .text()
      .then((text) =>
        seen.push({ path, body: text === '' ? undefined : JSON.parse(text) }),
      );
  });

  return seen;
}

/** The text of each element the feed marks as its target (search, a message link, an outline row). */
const markedTexts = (): string[] =>
  Array.from(document.querySelectorAll('[data-search-target]')).map(
    (element) => element.textContent ?? '',
  );

const history = (): HTMLElement =>
  screen.getByRole('navigation', { name: 'Chat history' });

/** The titles of the conversations in the group named `name`; empty when the group is not there or holds none. */
function titlesIn(name: string): string[] {
  const group = within(history()).queryByRole('list', { name });
  if (group === null) return [];

  return within(group)
    .queryAllByRole('link')
    .map((link) => link.textContent ?? '');
}

/** The «⋯» menu of the conversation row, opened. */
async function openRowMenu(user: User, title: string): Promise<HTMLElement> {
  await user.click(
    await within(history()).findByRole('button', {
      name: `Actions for chat “${title}”`,
    }),
  );

  return screen.findByRole('menu');
}

/** «Move to section» of the row's menu: the submenu opens from the keyboard (a pointer never settles on it in jsdom). */
async function openMoveMenu(user: User, title: string): Promise<void> {
  await openRowMenu(user, title);
  (await screen.findByRole('menuitem', { name: 'Move to section' })).focus();
  await user.keyboard('{ArrowRight}');
}

afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
});

describe('history-organisation / web - the list, the archive, links, the outline, import and the palette', () => {
  it('the row menu pins and moves the conversation after the server agrees, a refusal leaves it in place with a notice, a deleted section sends its conversations to the date groups', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let moveStatus = 500;

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          firstPage({
            dates: [PLAN],
            sections: [{ ...WORK, threads: [BUDGET] }],
          }),
        ),
      ),
      http.put(`${API}/api/threads/:id/place`, async ({ request }) => {
        const body = (await request.json()) as { place: string };
        return new HttpResponse(null, {
          status: body.place === 'pinned' ? 204 : moveStatus,
        });
      }),
      http.post(`${API}/api/sections`, () =>
        HttpResponse.json(TRAVEL, { status: 201 }),
      ),
      http.delete(
        `${API}/api/sections/:id`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );

    const places = recordRequests('PUT', (path) => path.endsWith('/place'));

    const sectionWrites = recordRequests('POST', (path) =>
      path.startsWith('/api/sections'),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });
    await within(history()).findByRole('link', { name: 'Release plan' });
    expect(titlesIn('Work')).toEqual(['Budget']);

    // Pin: the row goes to «Pinned» and keeps focus
    const menu = await openRowMenu(user, 'Release plan');
    await user.click(within(menu).getByRole('menuitem', { name: 'Pin' }));
    await waitFor(() => expect(titlesIn('Pinned')).toEqual(['Release plan']));

    await waitFor(() =>
      expect(
        within(history()).getByRole('link', { name: 'Release plan' }),
      ).toHaveFocus(),
    );

    await openMoveMenu(user, 'Release plan');
    const work = await screen.findByRole('menuitemradio', { name: 'Work' });
    work.focus();
    await user.keyboard('{Enter}');

    expect(
      await screen.findByText("Couldn't move the conversation. Try again."),
    ).toBeInTheDocument();

    expect(titlesIn('Pinned')).toEqual(['Release plan']);
    expect(titlesIn('Work')).toEqual(['Budget']);

    // Into a new section «Travel»: created, then the move; the pin is gone
    moveStatus = 204;
    await openMoveMenu(user, 'Release plan');

    await user.click(
      await screen.findByRole('menuitem', { name: 'New section' }),
    );

    const name = await screen.findByRole('textbox', { name: 'Section name' });
    await user.clear(name);
    await user.type(name, 'Travel{Enter}');
    await waitFor(() => expect(titlesIn('Travel')).toEqual(['Release plan']));
    expect(titlesIn('Pinned')).toEqual([]);

    expect(sectionWrites).toEqual([
      { path: '/api/sections', body: { name: 'Travel' } },
    ]);

    expect(places.map(({ body }) => body)).toEqual([
      { place: 'pinned' },
      { place: 'section', sectionId: WORK.id },
      { place: 'section', sectionId: TRAVEL.id },
    ]);

    // Delete «Work»: after the confirmation its conversation stands in «Today»
    await user.click(
      within(history()).getByRole('button', {
        name: 'Actions for section “Work”',
      }),
    );

    await user.click(
      await screen.findByRole('menuitem', { name: 'Delete section' }),
    );

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete section?',
    });

    await user.click(
      within(dialog).getByRole('button', { name: 'Delete section' }),
    );

    await waitFor(() => expect(titlesIn('Today')).toEqual(['Budget']));
    expect(within(history()).queryByRole('list', { name: 'Work' })).toBeNull();
    expect(titlesIn('Travel')).toEqual(['Release plan']);
  });

  it('archive from the menu with «Restore», a refusal keeps the row, the archive screen searches and restores, an archived conversation shows its strip', async () => {
    let archived = new Set<string>([OLD.id]);
    let budgetStatus = 500;

    const summaryOf = (thread: ThreadSummary): ThreadSummary => ({
      ...thread,
      archivedAt: archived.has(thread.id) ? '2026-10-20T10:00:00.000Z' : null,
    });

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          firstPage({
            dates: [BUDGET].filter((thread) => !archived.has(thread.id)),
            sections: [
              {
                ...WORK,
                threads: [PLAN].filter((thread) => !archived.has(thread.id)),
              },
            ],
          }),
        ),
      ),
      http.put(
        `${API}/api/threads/:id/archived`,
        async ({ params, request }) => {
          const id = String(params['id']);
          const body = (await request.json()) as { archived: boolean };
          if (id === BUDGET.id && body.archived) {
            return new HttpResponse(null, { status: budgetStatus });
          }

          archived = new Set(archived);
          if (body.archived) archived.add(id);
          else archived.delete(id);

          return new HttpResponse(null, { status: 204 });
        },
      ),
      http.get(`${API}/api/archive`, () =>
        HttpResponse.json({
          threads: [OLD].filter((thread) => archived.has(thread.id)),
          nextCursor: null,
        }),
      ),
      http.get(`${API}/api/search`, () =>
        HttpResponse.json(
          searchResponse([
            conversationMatch({
              threadId: OLD.id,
              title: 'Old plan',
              archivedAt: '2026-10-20T10:00:00.000Z',
            }),
          ]),
        ),
      ),
      http.get(`${API}/api/threads/${OLD.id}`, () =>
        HttpResponse.json(summaryOf(OLD)),
      ),
      http.get(`${API}/api/threads/${OLD.id}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(summaryOf(OLD), ['Plan the trip', 'Done.']),
        ),
      ),
    );

    const searches: URLSearchParams[] = [];

    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/search') searches.push(url.searchParams);
    });

    const archiveWrites = recordRequests('PUT', (path) =>
      path.endsWith('/archived'),
    );

    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: '/' });
    await within(history()).findByRole('link', { name: 'Release plan' });

    let menu = await openRowMenu(user, 'Budget');
    await user.click(within(menu).getByRole('menuitem', { name: 'Archive' }));

    expect(
      await screen.findByText("Couldn't archive the conversation. Try again."),
    ).toBeInTheDocument();

    expect(
      within(history()).getByRole('link', { name: 'Budget' }),
    ).toBeInTheDocument();

    // Archive «Release plan» from «Work», then «Restore» from the notice: it is back in «Work»
    menu = await openRowMenu(user, 'Release plan');
    await user.click(within(menu).getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(titlesIn('Work')).toEqual([]));

    const notice = (await screen.findByText(/Release plan.+archived/)).closest(
      '[data-sonner-toast]',
    );

    if (!(notice instanceof HTMLElement)) throw new Error('no archive notice');

    await user.click(within(notice).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(titlesIn('Work')).toEqual(['Release plan']));

    // The archive screen: its search asks for archived matches only, «Restore» takes the conversation out of the archive
    view.unmount();
    const screenView = renderWithRuntime({ pathname: '/chat/archive' });

    const list = await screen.findByRole('list', {
      name: 'Archived conversations',
    });

    expect(within(list).getAllByRole('link')).toHaveLength(1);

    await user.type(
      screen.getByRole('searchbox', { name: 'Search archive' }),
      'trip',
    );

    await waitFor(() =>
      expect(
        searches.map((params) => [params.get('q'), params.get('archived')]),
      ).toEqual([['trip', 'true']]),
    );

    const restoreOld = await screen.findByRole('button', {
      name: 'Restore “Old plan” from archive',
    });

    await user.click(restoreOld);

    expect(
      await screen.findByText(/Old plan.+is back in the list/),
    ).toBeInTheDocument();

    expect(archiveWrites.map(({ path, body }) => [path, body])).toEqual([
      [`/api/threads/${BUDGET.id}/archived`, { archived: true }],
      [`/api/threads/${PLAN.id}/archived`, { archived: true }],
      [`/api/threads/${PLAN.id}/archived`, { archived: false }],
      [`/api/threads/${OLD.id}/archived`, { archived: false }],
    ]);

    await user.clear(screen.getByRole('searchbox', { name: 'Search archive' }));
    expect(await screen.findByText('The archive is empty')).toBeInTheDocument();
    budgetStatus = 204;

    // An archived conversation opened by its address shows the strip; it goes once the summary drops the mark
    screenView.unmount();
    archived = new Set([OLD.id]);
    const opened = renderWithRuntime({ pathname: `/chat/${OLD.id}` });

    const strip = await screen.findByRole('region', {
      name: 'Archived conversation',
    });

    await user.click(
      within(strip).getByRole('button', {
        name: 'Restore conversation from archive',
      }),
    );

    opened.live.emit('change', { threadId: OLD.id, kind: 'summary' });

    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Archived conversation' }),
      ).toBeNull(),
    );
  });

  it('an import is refused before sending when too large, each refusal names its reason, an accepted file opens the conversation marked imported', async () => {
    const imported = threadSummary({
      id: fixtureId(404),
      title: 'Payment errors (import)',
      forkedFrom: { threadId: null, title: null, throughSeq: 2 },
    });

    let answer: () => Response = () =>
      HttpResponse.json(imported, { status: 201 });

    /** The multipart bodies of the imports: jsdom's Request cannot parse them back into a form. */
    const sent: string[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(firstPage({ dates: [PLAN] }))),
      http.post(`${API}/api/threads/import`, async ({ request }) => {
        sent.push(await request.text());
        return answer();
      }),
      http.get(`${API}/api/threads/${imported.id}`, () =>
        HttpResponse.json(imported),
      ),
      http.get(`${API}/api/threads/${imported.id}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: imported,
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'What failed?' },
              }),
              historyEntry({
                kind: 'model_answer',
                seq: 2,
                content: { text: 'Two payments failed.' },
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
    );

    const refusal = (status: number, body: object) => () =>
      HttpResponse.json(
        { statusCode: status, message: 'Refused', ...body },
        {
          status,
        },
      );

    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: '/' });
    await within(history()).findByRole('link', { name: 'Release plan' });

    const input = document.querySelector<HTMLInputElement>(
      'input[type="file"][accept="application/json,.json"]',
    );

    if (input === null) throw new Error('no import input');

    const exportFile = (): File =>
      new File(['{"format":"overture-os.conversation"}'], 'export.json', {
        type: 'application/json',
      });

    const tooBig = exportFile();

    Object.defineProperty(tooBig, 'size', {
      value: MAX_FILE_MB_MAX * MEGABYTE + 1,
    });

    const rows: {
      row: string;
      file: File;
      answer?: () => Response;
      text: RegExp;
    }[] = [
      {
        row: 'over 25 MB, before sending',
        file: tooBig,
        text: /^The file is larger than 25 MB\. No conversation was created\.$/,
      },
      {
        row: 'IMPORT_INVALID',
        file: exportFile(),
        answer: refusal(400, { errorCode: 'IMPORT_INVALID' }),
        text: /^This is not an Overture OS export file, or it is damaged\./,
      },
      {
        row: 'IMPORT_FILE_TOO_LARGE',
        file: exportFile(),
        answer: refusal(413, {
          errorCode: 'IMPORT_FILE_TOO_LARGE',
          fileName: 'notes.pdf',
          limitMb: 20,
        }),
        text: /^File .notes\.pdf. in the export is larger than 20 MB\./,
      },
      {
        row: 'FILE_TOO_LARGE',
        file: exportFile(),
        answer: refusal(413, { errorCode: 'FILE_TOO_LARGE', limitMb: 25 }),
        text: /^The file is larger than 25 MB\./,
      },
      {
        row: 'START_REFUSED',
        file: exportFile(),
        answer: refusal(409, {
          errorCode: 'START_REFUSED',
          reason: 'model_not_configured',
          model: null,
        }),
        text: /^No chat model is set up\. Contact your Overture OS administrator\.$/,
      },
    ];

    for (const { row, file, answer: refused, text } of rows) {
      if (refused !== undefined) answer = refused;

      await user.upload(input, file);

      expect({
        row,
        shown: (await screen.findByText(text)).textContent,
      }).toEqual({ row, shown: expect.stringMatching(text) as string });

      act(() => {
        toast.dismiss();
      });

      await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    }

    expect(view.router.push).not.toHaveBeenCalled();

    answer = () => HttpResponse.json(imported, { status: 201 });
    await user.upload(input, exportFile());

    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${imported.id}`),
    );

    // Four refusals and the accepted file reached the server, each with a file part and the English title mark.
    expect(sent).toHaveLength(5);

    for (const body of sent) {
      expect(body).toMatch(/name="titleSuffix"\r\n\r\n\(import\)\r\n/);
      // jsdom's File reaches the network without its name and bytes: only the part is there to see.
      expect(body).toMatch(/name="file"; filename=/);
    }

    view.setPathname(`/chat/${imported.id}`);

    expect(
      await screen.findByText(/^Imported from file ·/),
    ).toBeInTheDocument();

    expect(screen.queryByText(/Forked from/)).toBeNull();
  });

  it('a message link marks its message once, an unknown one opens the conversation plainly; the outline lists, filters and shows messages in the feed', async () => {
    const thread = threadSummary({ id: fixtureId(405), title: 'Payments' });

    const outlineRow = (
      seq: number,
      author: 'user' | 'agent',
      text: string,
      files: string[] = [],
    ) => ({ seq, author, text, files, at: '2026-10-28T10:00:00.000Z' });

    server.use(
      threadListHandler(() =>
        HttpResponse.json(firstPage({ dates: [thread] })),
      ),
      http.get(`${API}/api/threads/${thread.id}`, () =>
        HttpResponse.json(thread),
      ),
      http.get(`${API}/api/threads/${thread.id}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(thread, [
            'What failed?',
            'Two payments failed.',
            'Which ones?',
            'Orders 17 and 18.',
          ]),
        ),
      ),
      http.get(`${API}/api/threads/${thread.id}/outline`, () =>
        HttpResponse.json({
          rows: [
            outlineRow(1, 'user', 'What failed?', ['logs.txt']),
            outlineRow(2, 'agent', 'Two payments failed.'),
            outlineRow(3, 'user', 'Which ones?'),
            outlineRow(4, 'agent', ''),
          ],
        }),
      ),
    );

    const user = userEvent.setup();

    // A link to a message the conversation lacks: it opens unmarked, and `m` leaves the address
    let view = renderWithRuntime({
      pathname: `/chat/${thread.id}`,
      search: '?m=99',
      media: DESKTOP,
    });

    await screen.findByText('Orders 17 and 18.');
    expect(window.location.search).toBe('');
    expect(markedTexts()).toEqual([]);
    view.unmount();

    // A link to the third message: marked and focused, read once
    view = renderWithRuntime({
      pathname: `/chat/${thread.id}`,
      search: '?m=3',
      media: DESKTOP,
    });

    await waitFor(() =>
      expect(markedTexts()).toEqual([expect.stringContaining('Which ones?')]),
    );

    const target = document.querySelector<HTMLElement>('[data-search-target]');
    await waitFor(() => expect(target).toHaveFocus());
    expect(window.location.search).toBe('');

    // The outline: every row with its author and attachment, the filter, a row shown in the feed
    await user.click(screen.getByRole('button', { name: 'Open panel' }));
    screen.getByRole('button', { name: 'Open conversation view' }).focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Outline' }));

    const outline = await screen.findByRole('list', {
      name: 'Conversation outline',
    });

    const rowNames = (): string[] =>
      within(outline)
        .getAllByRole('button')
        .map((row) => row.getAttribute('aria-label') ?? '');

    expect(rowNames()).toEqual([
      expect.stringMatching(/^You, .+: What failed\?, has attachment$/),
      expect.stringMatching(/^Chat, .+: Two payments failed\.$/),
      expect.stringMatching(/^You, .+: Which ones\?$/),
      expect.stringMatching(/^Chat, .+: Answer without text$/),
    ]);

    await user.click(screen.getByRole('radio', { name: 'Mine' }));

    await waitFor(() =>
      expect(rowNames()).toEqual([
        expect.stringMatching(/What failed\?/),
        expect.stringMatching(/Which ones\?/),
      ]),
    );

    const first = within(outline).getAllByRole('button')[0];
    if (first === undefined) throw new Error('no outline row');

    // From the keyboard: jsdom's zero-size layout puts every pointer press inside the panel's resize handle, which takes focus.
    first.focus();
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(markedTexts()).toEqual([expect.stringContaining('What failed?')]),
    );

    expect(first).toHaveFocus();
  });

  it('Ctrl+K opens the palette from the message field, Esc gives focus back, a found conversation opens at its message, Alt+Enter does not send', async () => {
    const budget = threadSummary({ ...BUDGET, title: 'Budget review' });

    server.use(
      threadListHandler(() =>
        HttpResponse.json(firstPage({ dates: [PLAN, budget] })),
      ),
      http.get(`${API}/api/threads/:id`, ({ params }) =>
        HttpResponse.json(params['id'] === PLAN.id ? PLAN : budget),
      ),
      http.get(`${API}/api/threads/${PLAN.id}/history`, () =>
        HttpResponse.json(conversationWithTurns(PLAN, ['Plan it', 'Planned.'])),
      ),
      http.get(`${API}/api/threads/${budget.id}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(budget, [
            'Check the budget',
            'Checked.',
            'Any overspend in Q3?',
            'None.',
          ]),
        ),
      ),
      http.get(`${API}/api/search`, () =>
        HttpResponse.json(
          searchResponse([
            conversationMatch({
              threadId: budget.id,
              title: 'Budget review',
              seq: 3,
              snippet: {
                text: 'Any overspend in Q3?',
                marks: [{ start: 4, end: 13 }],
              },
            }),
          ]),
        ),
      ),
    );

    const sends = recordRequests('POST', (path) => path.endsWith('/messages'));
    const searches: (string | null)[] = [];

    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/search') {
        searches.push(url.searchParams.get('q'));
      }
    });

    const user = userEvent.setup();

    const view = renderWithRuntime({
      pathname: `/chat/${PLAN.id}`,
      media: DESKTOP,
    });

    await screen.findByText('Planned.');
    const field = screen.getByRole('textbox', { name: 'Message' });
    await user.click(field);
    await user.type(field, 'Draft');
    await user.keyboard('{Alt>}{Enter}{/Alt}');
    expect(sends).toEqual([]);

    // From the field: the palette opens; Esc closes it and the field has focus again
    await user.keyboard('{Control>}k{/Control}');

    const palette = await screen.findByRole('dialog', {
      name: 'Command palette',
    });

    await user.keyboard('{Escape}');
    await waitFor(() => expect(palette).not.toBeInTheDocument());
    await waitFor(() => expect(field).toHaveFocus());

    // A found conversation: chosen, it opens at its message
    await user.keyboard('{Control>}k{/Control}');

    const input = await within(
      await screen.findByRole('dialog', { name: 'Command palette' }),
    ).findByRole('combobox');

    await user.type(input, 'overspend');
    await screen.findByRole('option', { name: /Budget review/ });
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${budget.id}`),
    );

    expect(searches).toContain('overspend');
    view.setPathname(`/chat/${budget.id}`);

    await waitFor(() =>
      expect(markedTexts()).toEqual([
        expect.stringContaining('Any overspend in Q3?'),
      ]),
    );

    expect(sends).toEqual([]);
  });
});
