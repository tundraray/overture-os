// custom-agents / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/custom-agents/design-web.md, Test Strategy UC-1..UC-11, UC-E1..UC-E6;
//   PRD: docs/features/custom-agents/prd.md FR-20..FR-29 (AC-20.1 .. AC-29.1); UXRD: docs/features/custom-agents/uxrd.md.
// Budget Used: 3/3 integration tests for the part (INT-1, INT-2, INT-3), all in this file, each naming the defect no other test catches
//   (see "Catches"). The three are three different surfaces with three different data sources (the record page, the editor form, the
//   feed's run labels); merging them would put unrelated failures into one test.
//   0/2 E2E: the repo has no browser tool (no Playwright, no `e2e` directory), so
//   the design's table of L1 browser scenarios stays the manual real-browser acceptance, exactly as in agent-platform-web and
//   enterprise-access-admin. The two spikes of that table (the browser «Back» guard, the chip in a new conversation) are L1 only:
//   jsdom has no real history stack.
// Test Type: Integration. Each `it` is a long scenario of rows; `resetRow()` separates the rows (toasts dismissed, handlers reset).
//
// Harness (src/test/, same as agent-platform-web.int.test.tsx and enterprise-access-admin.int.test.tsx):
//   `renderWithRuntime({ pathname })` mounts ChatRuntimeProvider + ChatShell + Toaster inside a RouterContext.Provider (a `next/link`
//   click reaches the router spy) with mocked next/navigation (controlled pathname, router spy). setup.ts dismisses the toasts after each
//   test. MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`: a request a screen must NOT send fails the test);
//   `trackRequests`, `logRecords`, `loggerModule` from '@/test/admin-support'; the fixtures of '@/test/fixtures' (`recordSummary`,
//   `recordDetail`, `agentContent`, `copyResult`, `agentNode`, `conversationView`, ...),
//   built to pass the schemas of `packages/contracts`; `createTestLiveSource()` for the `/api/events` frames.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore, the clipboard, and `@/lib/logger` (the Sentry/console
//   boundary). Real: shell route parsing, `libraryIndex`, `composerSeed`, `createdHandoff`, `leaveGuard` and the other shell stores,
//   `libraryApi`, `systemLibraryApi`, `apiRequest` with its handlers, `useResource`, `to-feed`, `useFeedRuntime`, `RecordEditor`,
//   `useRecordForm`, the cards, toast and announcer. Do NOT mock any of them.
//
// Server-side proofs are NOT repeated here: that an invisible record answers like a missing one, who may change what, the version check on
//   the server, the copy's dropped tools and replaced model, `START_REFUSED` and the run limit are proven by the API tests of `library`
//   and `agents` (apps/api/test/custom-agents-library.int.e2e-spec.ts, apps/api/test/custom-agents-runtime.int.e2e-spec.ts,
//   packages/agents/test/custom-agents-runtime.int.e2e-spec.ts). Every
//   server answer below is a scripted MSW response; the test proves what the browser shows, sends and keeps for it. The panel's
//   administrator gate is proven by enterprise-access-admin.int.test.tsx (INT-1).
//
// Proven by unit tests (NOT repeated here):
//   - `parseShellRoute` table (lib/shell-route.test.ts): `/library`, `/library/<id>`, `/library/new/agent` before the id, the
//     panel's `/admin/library`, `/shared`, `new/...`, `<id>`; a tab is an address (DC-6, AC-24.1 half "the tab survives a
//     reload and «Back»").
//   - `describeLibraryError` table (packages/ui, features/library/library-errors.test.ts): every row of the design's errors table -> place and text; unknown code ->
//     «Couldn't save: {reason}».
//   - the web rules table (packages/ui, features/library/record-rules.test.ts): «Use in chat» (AC-26.2, `missingRights` with a null subagent and a
//     model), «changed after the run», «the note for the recipient», the one function comparing two agent definitions into field labels (MC-7).
//   - `useRecordForm` reducer (packages/ui, features/library/use-record-form.test.ts): clean / changed / saving / saved / conflict, «has
//     changes» as a comparison, «Discard changes», «Take the saved version» and «Undo» (invariants 1 and 2).
//   - `leaveGuard` store (features/shell/leave-guard.test.ts): `hold` / `release` / `confirmLeave`, nothing held -> no question.
//   - `composerSeed` store (features/chat/composer-seed.test.ts): one chip per conversation, the text is taken once.
//
// `not automated`: the browser «Back» guard and the beforeunload question (KD-4, the spike), the chip in a new conversation across a real
//   navigation, 360 px width, touch targets, theme and contrast, focus order and announcements across screens (NFR-05) - the L1 table.
//   Logging fields are asserted only where a row below shows an error being handled.
//
// AC proof map (one proof per AC; the DC rows of the design are listed beside):
//   AC-20.1 INT-1 | AC-20.2 INT-1 | AC-21.1 INT-2 | AC-21.2 INT-2 | AC-24.1 unit (the tab as an address) | AC-25.1 INT-3 | AC-25.2 INT-1 (library) + INT-3 (card) | AC-26.2 INT-1 + unit (the rule) | AC-27.1 INT-3 |
//   AC-27.2 INT-3 | AC-27.3 INT-3 | AC-28.1 INT-3 (card and the sub-agent's tab) | AC-29.1 INT-1 + INT-3 | DC-1 INT-1 | DC-2 INT-2 | DC-3 INT-2 |
//   DC-5 INT-1 | DC-6 unit | DC-7 INT-3 | DC-11 INT-3. The workflow form (AC-22.x, DC-4) and the record drafts (AC-26.1, DC-8–DC-10, DC-12)
//   were removed by deep-agents (design-agent-types.md, KD-1, KD-3).

import type {
  ConversationView,
  CurrentUser,
  LibraryChoices,
  RecordDetail,
  RecordSummary,
  RunOrigin,
} from '@overture-os/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import {
  logRecords,
  trackRequests,
  type RecordedRequest,
} from '@/test/admin-support';
import {
  currentUser,
  agentPageView,
  fixtureTime,
  historyEntry,
  conversationView,
  threadSummary,
  confirmation,
  fixtureId,
  agentContent,
  agentNode,
  threadList,
  recordSummary,
} from '@overture-os/contracts/testing';
import { copyResult, recordDetail } from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server, threadListHandler } from '@/test/msw-server';
import { saveAgentTab } from '@/test/panel';
import { renderWithRuntime } from '@/test/render-with-runtime';

vi.mock(
  '@/lib/logger',
  async () => (await import('@/test/admin-support')).loggerModule,
);

const API = 'http://api.test';

/** Bob, the viewer; the fixtures' default user (`fixtureId(1)`) is Anna, the author of the shared records. */
const BORIS = currentUser({
  id: fixtureId(2),
  email: 'boris@corp.example',
  name: 'Bob Peters',
});
const ANYA = { id: fixtureId(1), name: 'Anna Smith', disabled: false };
/** The plugin Anna leads: a colleague's record reaches Bob only through it. */
const SRE_TOOLS = { id: fixtureId(100), name: 'sre-tools', key: null };
const RECIPIENT_NOTE =
  'The “sre-tools” plugin is led by Anna Smith. Its agents and skills work with your permissions and connected accounts. Changes in systems happen only after you confirm them. New versions arrive by themselves when the lead releases them.';
const HAIKU = 'anthropic/claude-haiku-4-5';
const SONNET = 'anthropic/claude-sonnet-4-5';
/** «Maximum steps» of a new record as the administrator set it; not the platform's 40. */
const NEW_MAX_TURNS = 25;

/** The one body of every invisible record: the server answers it like a missing one (ADR-0016). */
const RECORD_NOT_FOUND = {
  statusCode: 404,
  message: 'Record not found',
  errorCode: 'RECORD_NOT_FOUND',
};

type LibraryAnswers = {
  viewer?: CurrentUser;
  list?: RecordSummary[];
  /** What `GET /api/library/:id` returns; any other id gets RECORD_NOT_FOUND. */
  records?: RecordDetail[];
};

/** The library as the server answers the viewer: who they are, the list, the records, the editor's choices. */
function serveLibrary({
  viewer = BORIS,
  list = [],
  records = [],
}: LibraryAnswers): void {
  server.use(
    http.get(`${API}/api/auth/me`, () => HttpResponse.json(viewer)),
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/library`, () => HttpResponse.json(list)),
    http.get(`${API}/api/library/choices`, () =>
      HttpResponse.json({
        servers: ['logs'],
        defaultModel: HAIKU,
        defaultMaxTurns: NEW_MAX_TURNS,
      } satisfies LibraryChoices),
    ),
    http.get(`${API}/api/library/:id`, ({ params }) => {
      const record = records.find((candidate) => candidate.id === params['id']);
      return record === undefined
        ? HttpResponse.json(RECORD_NOT_FOUND, { status: 404 })
        : HttpResponse.json(record);
    }),
  );
}

/** «METHOD path» of the library requests since request number `from`. */
const libraryRequestsSince = (
  requests: readonly RecordedRequest[],
  from: number,
): string[] =>
  requests
    .slice(from)
    .filter((request) => request.path.startsWith('/api/library'))
    .map((request) => `${request.method} ${request.path}`);

/** Row boundary inside a long scenario: the toasts and the handlers the row stacked do not reach the next row. */
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };

function resetRow(): void {
  toast.dismiss();
  server.resetHandlers();
}

describe('custom-agents / web - integration (jsdom + MSW)', () => {
  // INT-1 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: AC-20.1 "Given Anna's agent has Jira and Bob has no right to Jira, when Bob opens the agent in the library, then Jira is marked as
  //   unavailable to him"; AC-20.2 "Given Bob copies the record, then he sees the list of dropped tools (AC-05.1) and the replaced model
  //   (AC-05.3, AC-05.4)"; AC-25.2 "Given the system agent
  //   `general-purpose`, when a user sees it in the library or on a card, then a plain-words mark says the company gave the agent,
  //   and the user nowhere sees that the agent is built in"; AC-26.2 "…turned off «offer in the main chat», when Bob opens the agent in
  //   the library, then he has no «Use in chat» button"; AC-29.1 (the page half: the explanation to the recipient). Design: UC-1,
  //   UC-2, UC-E1, UC-E3, DC-1, DC-5, invariant 3 and 5.
  // Behavior: the user opens `/library`, a colleague's page or a missing address -> `libraryIndex` and `GET /api/library/:id` answer ->
  //   the card, the menu and the page show exactly the actions the flags and the viewer's rights allow, and an invisible record is one screen.
  // Rows (Bob is the viewer; responses are `recordSummary` / `recordDetail` fixtures):
  //   1. Given Anna's agent in her plugin «sre-tools» with `offerInChat: false` and Jira that Bob has no right to, and `general-purpose` from the company;
  //      When Bob opens `/library` and then `/library/<id>` of Anna's agent; Then the card carries the note about Jira, the card menu and the page
  //      have no «Use in chat» (the button is absent, not disabled), the page shows the recipient's
  //      explanation (who shared it and with which role, rights and accounts are Bob's, changes only after confirmation, who may remove it)
  //      with no field to answer; `general-purpose` sits in «System» labelled «built-in».
  //   2. Given Anna's agent with Jira and a model Bob has no access to; When he chooses «Copy to yourself» and confirms the dialog (the
  //      dialog names Jira); Then `POST …/copy` is sent once, the toast names the dropped tool and both models (the replaced and the
  //      replacement), and its «Open» leads to the copy's page.
  //   3. `GET /api/library/:id` answers 404 for each of: a deleted one (the list still holds its row) and a missing one (two calls, one
  //      body); Then every address shows the same RV-02 screen with «Go to library», focus on the `h1`, and nothing of the record's name.
  // Catches: an action button drawn for a viewer the flags forbid (the web trusting nothing but the server, then showing a button whose use is
  //   always refused); the recipient asked a question instead of told; a
  //   copy that hides the dropped tools or the replaced model from the one who must know; two different screens for a deleted and a
  //   missing record, which would let a viewer tell «exists» from «does not exist» (ADR-0016).
  // @category: core-functionality
  // @dependency: parseShellRoute, MainView, libraryIndex, libraryApi, LibraryScreen, LibraryCard, RecordPage, DefinitionView, RecordLabel, ThreadNotice (RV-02), MSW, next/navigation mock
  // @complexity: high
  it("INT-1: a colleague's record shows only the actions its flags allow with the recipient's explanation, a copy tells what was dropped, and every 404 is one screen", async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);

    // Arrange (rows 1-2): Anna's agent in her plugin «sre-tools», not offered in Bob's chat, with Jira and a model he has no right to;
    //   `general-purpose` from the company
    const sharedFields = {
      id: fixtureId(11),
      name: 'Incident review',
      mine: false,
      author: ANYA,
      plugin: SRE_TOOLS,
      offerInChat: false,
      missingRights: [{ subagent: null, servers: ['jira'], model: SONNET }],
      canEdit: false,
      canShare: false,
      canDelete: false,
    } satisfies Partial<RecordSummary> & Pick<RecordSummary, 'id'>;
    const shared = recordDetail({
      ...sharedFields,
      content: agentContent({ servers: ['logs', 'jira'], model: SONNET }),
    });
    const company = recordSummary({
      id: fixtureId(12),
      name: 'general-purpose',
      builtinKey: 'general-purpose',
      mine: false,
      author: null,
      offerInChat: true,
      canEdit: false,
      canShare: false,
      canDelete: false,
    });
    const adminMade = recordSummary({
      ...company,
      id: fixtureId(13),
      name: 'Deep research',
      builtinKey: null,
    });
    const sreToolsPlugin = recordSummary({
      id: SRE_TOOLS.id,
      kind: 'plugin',
      name: SRE_TOOLS.name,
      mine: false,
      author: ANYA,
      enabled: true,
      canEdit: false,
      canDelete: false,
    });
    serveLibrary({
      list: [recordSummary(sharedFields), company, adminMade, sreToolsPlugin],
      records: [shared],
    });
    const copyId = fixtureId(201);
    server.use(
      http.post(`${API}/api/library/:id/copy`, () =>
        HttpResponse.json(
          copyResult({
            record: recordDetail({
              id: copyId,
              name: 'Incident review',
              author: { id: BORIS.id, name: BORIS.name, disabled: false },
            }),
            removedServers: [{ subagent: null, servers: ['jira'] }],
            replacedModels: [{ subagent: null, from: SONNET, to: HAIKU }],
          }),
        ),
      ),
    );
    const view = renderWithRuntime({ pathname: '/library' });

    // Assert (row 1, library): the card sits in the group of Anna's turned-on plugin and notes Jira; its menu has neither
    //   «Use in chat» nor «Share»; the company's agent sits in «System» labelled «built-in»
    const pluginGroup = await screen.findByRole('region', {
      name: 'sre-tools · 1',
    });
    expect(
      within(pluginGroup).getByText(
        "jira isn't available to you — the agent will run without it",
      ),
    ).toBeInTheDocument();
    const system = screen.getByRole('region', { name: 'System · 2' });
    expect(within(system).getByText('built-in')).toBeInTheDocument();
    expect(within(system).getByText('system')).toBeInTheDocument();
    await user.click(
      within(pluginGroup).getByRole('button', {
        name: 'Actions: Incident review',
      }),
    );
    expect(
      (await screen.findAllByRole('menuitem')).map((item) => item.textContent),
    ).toEqual(['Open', 'Copy to yourself']);

    // Act (row 1): «Open»
    await user.click(screen.getByRole('menuitem', { name: 'Open' }));
    expect(view.router.push).toHaveBeenCalledWith(`/library/${shared.id}`);
    view.setPathname(`/library/${shared.id}`);

    // Assert (row 1, page): no «Use in chat» (absent, not disabled); the recipient is told, not asked
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Incident review',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy to yourself' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use in chat' })).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent(RECIPIENT_NOTE);
    expect(screen.queryByRole('textbox')).toBeNull();
    // The page reads `choices` on open (model names); let that read start so it is not counted against the dialog below
    await waitFor(() =>
      expect(libraryRequestsSince(tracked.requests, 0)).toContain(
        'GET /api/library/choices',
      ),
    );

    // Act (row 2): «Copy to yourself» opens the dialog naming Jira; nothing is sent before «Copy»
    const beforeCopy = tracked.requests.length;
    await user.click(screen.getByRole('button', { name: 'Copy to yourself' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Copy “Incident review” to yourself?',
    });
    expect(dialog).toHaveTextContent(
      "Systems you have no access to won't be included: jira",
    );
    expect(libraryRequestsSince(tracked.requests, beforeCopy)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Copy' }));

    // Assert (row 2): one POST; the toast names the dropped tool and both models; its «Open» leads to the copy's page
    expect(
      await screen.findByText('Copy “Incident review” saved', {
        selector: '[data-title]',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Systems you have no access to weren't included: jira. The Sonnet model isn't available to you — Haiku is set instead.",
      ),
    ).toBeInTheDocument();
    expect(
      libraryRequestsSince(tracked.requests, beforeCopy).filter((request) =>
        request.startsWith('POST'),
      ),
    ).toEqual([`POST /api/library/${shared.id}/copy`]);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(view.router.push).toHaveBeenLastCalledWith(`/library/${copyId}`);
    view.unmount();

    // Arrange (row 3): a deleted record (the list still holds it, read a moment before the deletion) and a missing one; every
    //   `GET /api/library/:id` answers the same 404
    resetRow();
    const hidden = [fixtureId(33), fixtureId(34)];
    const deletedRow = recordSummary({
      id: hidden[0] ?? '',
      name: 'Releases report',
      mine: false,
      author: ANYA,
    });
    serveLibrary({ list: [deletedRow] });
    const beforeHidden = tracked.requests.length;
    const hiddenView = renderWithRuntime({
      pathname: `/library/${hidden[0] ?? ''}`,
    });

    // Assert (row 3): every address shows the same RV-02 screen, focus on its `h1`, nothing of the record
    const screens: string[] = [];
    for (const [index, id] of hidden.entries()) {
      if (index > 0) hiddenView.setPathname(`/library/${id}`);
      const heading = await screen.findByRole('heading', {
        level: 1,
        name: 'Not found',
      });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(
        screen.getByRole('link', { name: 'Go to library' }),
      ).toHaveAttribute('href', '/library');
      expect(document.title).toBe('Not found — Overture OS');
      expect(document.body.textContent).not.toContain('Releases report');
      screens.push(heading.closest('section')?.textContent ?? '');
    }
    expect(screens).toEqual(
      hidden.map(
        () =>
          "Not foundThis agent or deep agent doesn't exist: it was deleted, closed to you, or the link is wrong.Go to library",
      ),
    );
    expect(
      libraryRequestsSince(tracked.requests, beforeHidden).filter((request) =>
        request.startsWith('GET /api/library/'),
      ),
    ).toEqual(hidden.map((id) => `GET /api/library/${id}`));
    hiddenView.unmount();
  });

  // INT-2 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: AC-21.1 "Given Anna lost the right to Jira and her agent has Jira, when she opens the editor, then Jira is marked and the agent can
  //   still be saved"; AC-21.2 "Given the record was changed in another tab, when Anna saves, then she sees the conflict (AC-08.1)". Design: UC-3, UC-E2,
  //   DC-2, DC-3, KD-3, Flow 1, invariants 1 and 2.
  // Behavior: the author edits -> the form keeps the saved version and the typed values apart -> «Save» sends the version the edit started
  //   from -> a conflict leaves the typed values in place and offers two actions -> leaving with unsaved changes asks first.
  // Rows (`PUT /api/library/:id` and `GET /api/library/:id` scripted per row; the tracker reads the request bodies):
  //   1. Given Anna's agent with Jira and no right to it (version 3); When she opens the editor, changes the instruction and saves; Then Jira is
  //      marked and does not block «Save»; the `PUT` body carries `version: 3` and the new instruction; the panel shows «Saved»
  //      and `libraryIndex` is re-read.
  //   2. Same form, the save answers 409 `RECORD_VERSION_CONFLICT` and `GET` returns version 4 with a different description; Then the block of
  //      MC-10 stands above the panel, names the fields that differ between 4 and 3 (and only them), the typed instruction is still in the
  //      field; «Save my changes» sends `version: 4`. «Take the saved version» makes form and saved version 4 and the toast «Undo»
  //      puts the typed instruction back over version 4. In a second pass the `GET` after the conflict fails: the block is shown
  //      without the field list and without «Take the saved version».
  //   3. Given a changed form; When she clicks a sidebar item, then «New chat»; Then the dialog of MC-11 opens with the focus on
  //      «Stay»; «Stay» keeps the route and the typed values, «Leave without saving» goes (router `replace` of the spare entry). Given a clean form the
  //      same two clicks go without a question.
  // Catches: a save that sends the current stored version instead of the version the edit started from (a silent overwrite of the other tab's
  //   change - invariant 2); a conflict that clears what the author typed (invariant 1); a sidebar or «New chat» route that bypasses
  //   `leaveGuard` and loses a long instruction.
  // @category: core-functionality
  // @dependency: RecordEditor, useRecordForm, leaveGuard, ShellLink, newChat action, libraryApi, libraryIndex, ConfirmDialog (MC-11), MSW, next/navigation mock
  // @complexity: high
  it('INT-2: the editor saves with the version the edit started from, keeps the typed values through a conflict, and asks before leaving with unsaved changes', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);
    const ANYA_VIEWER = currentUser();
    const TYPED = 'Find the causes of the errors and suggest a fix.';
    const VERSION_CONFLICT = {
      statusCode: 409,
      message: 'Record version conflict',
      errorCode: 'RECORD_VERSION_CONFLICT',
    };
    const CONFLICT_HEAD =
      'You already saved changes in another window or in a chat.';

    /** Bodies of the `method path` requests since request number `from`. */
    const bodiesSince = (
      from: number,
      method: string,
      path: string,
    ): unknown[] =>
      tracked.requests
        .slice(from)
        .filter((request) => request.method === method && request.path === path)
        .map((request) => request.body);
    /** What `GET /api/library/<id>` answers from now on; any other path of that pattern (`choices`) falls through. */
    const answerRecord = (id: string, answer: () => Response): void => {
      server.use(
        http.get(`${API}/api/library/:id`, ({ params }) =>
          params['id'] === id ? answer() : undefined,
        ),
      );
    };
    /** The answer of every `PUT /api/library/:id`, switched per step. */
    let putAnswer: () => Response = () =>
      HttpResponse.json(VERSION_CONFLICT, { status: 409 });
    const servePut = (): void => {
      server.use(http.put(`${API}/api/library/:id`, () => putAnswer()));
    };

    // Anna's agent at version 3 with Jira, which she has no right to any more (`choices.servers` holds only «logs»)
    const agentFields = {
      id: fixtureId(51),
      name: 'Log review',
      version: 3,
    } satisfies Partial<RecordSummary> & Pick<RecordSummary, 'id'>;
    const agentPath = `/api/library/${agentFields.id}`;
    const agentV3 = recordDetail({
      ...agentFields,
      content: agentContent({ servers: ['logs', 'jira'] }),
    });
    const agentV4 = recordDetail({
      ...agentFields,
      version: 4,
      description: 'Looks for the causes of errors in logs and metrics',
      content: agentContent({ servers: ['logs', 'jira'] }),
    });
    const openAgentEditor = async () => {
      serveLibrary({
        viewer: ANYA_VIEWER,
        list: [recordSummary(agentFields)],
        records: [agentV3],
      });
      servePut();
      const view = renderWithRuntime({
        pathname: `/library/${agentFields.id}`,
      });
      const prompt = await screen.findByRole('textbox', {
        name: 'Instructions',
      });
      return {
        view,
        prompt,
        panel: screen.getByRole('region', { name: 'Saving' }),
      };
    };

    // Row 1: Jira is marked and does not block «Save»; the `PUT` carries version 3 and the new instruction
    putAnswer = () =>
      HttpResponse.json(
        recordDetail({
          ...agentFields,
          version: 4,
          content: agentContent({ servers: ['logs', 'jira'], prompt: TYPED }),
        }),
      );
    const first = await openAgentEditor();
    expect(
      screen.getByText('not available to you').closest('div'),
    ).toHaveTextContent('jira');
    await user.clear(first.prompt);
    await user.type(first.prompt, TYPED);
    const beforeSave = tracked.requests.length;
    await user.click(within(first.panel).getByRole('button', { name: 'Save' }));
    expect(await within(first.panel).findByText('Saved')).toBeInTheDocument();
    await waitFor(() =>
      expect(bodiesSince(beforeSave, 'PUT', agentPath)).toEqual([
        expect.objectContaining({
          version: 3,
          content: expect.objectContaining({
            prompt: TYPED,
            servers: ['logs', 'jira'],
          }),
        }),
      ]),
    );
    await waitFor(() =>
      expect(libraryRequestsSince(tracked.requests, beforeSave)).toContain(
        'GET /api/library',
      ),
    );
    first.view.unmount();

    // Row 2: the save answers 409 and the record reads as version 4 with another description
    resetRow();
    putAnswer = () => HttpResponse.json(VERSION_CONFLICT, { status: 409 });
    const conflicted = await openAgentEditor();
    answerRecord(agentFields.id, () => HttpResponse.json(agentV4));
    await user.clear(conflicted.prompt);
    await user.type(conflicted.prompt, TYPED);
    const beforeConflict = tracked.requests.length;
    await user.click(
      within(conflicted.panel).getByRole('button', { name: 'Save' }),
    );

    // Assert (row 2): MC-10 names only the field that differs between 4 and 3; the typed instruction stays; the record is read once
    expect(
      await screen.findByText(`${CONFLICT_HEAD} Changed there: Description.`),
    ).toBeInTheDocument();
    expect(conflicted.prompt).toHaveValue(TYPED);
    await waitFor(() =>
      expect(bodiesSince(beforeConflict, 'PUT', agentPath)).toEqual([
        expect.objectContaining({ version: 3 }),
      ]),
    );
    expect(
      libraryRequestsSince(tracked.requests, beforeConflict).filter(
        (request) => request === `GET ${agentPath}`,
      ),
    ).toHaveLength(1);

    // Act (row 2): «Save my changes» carries the saved version 4
    const beforeMine = tracked.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save my changes' }));
    await waitFor(() =>
      expect(bodiesSince(beforeMine, 'PUT', agentPath)).toEqual([
        expect.objectContaining({ version: 4 }),
      ]),
    );
    await screen.findByRole('button', { name: 'Take the saved version' });

    // Act (row 2): «Take the saved version» makes form and saved version 4; «Undo» puts the typed instruction back over it
    await user.click(
      screen.getByRole('button', { name: 'Take the saved version' }),
    );
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Looks for the causes of errors in logs and metrics',
    );
    expect(conflicted.prompt).toHaveValue(
      'Find the causes of the errors in the logs and list them.',
    );
    expect(screen.queryByText(CONFLICT_HEAD)).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(conflicted.prompt).toHaveValue(TYPED);
    conflicted.view.unmount();

    // Row 2, second pass: the read after the conflict fails -> the block without the field list and without «Take the saved version»
    resetRow();
    putAnswer = () => HttpResponse.json(VERSION_CONFLICT, { status: 409 });
    const unread = await openAgentEditor();
    answerRecord(agentFields.id, () =>
      HttpResponse.json(
        { statusCode: 500, message: 'Internal server error' },
        { status: 500 },
      ),
    );
    await user.clear(unread.prompt);
    await user.type(unread.prompt, TYPED);
    await user.click(
      within(unread.panel).getByRole('button', { name: 'Save' }),
    );
    expect(await screen.findByText(CONFLICT_HEAD)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Save my changes' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Take the saved version' }),
    ).toBeNull();
    unread.view.unmount();

    // Row 3: a changed form -> the sidebar item and «New chat» each ask MC-11 first
    resetRow();
    const sidebar = (): HTMLElement => {
      const element = document.querySelector<HTMLElement>(
        '[data-slot="sidebar"]',
      );
      if (element === null) throw new Error('the sidebar is not rendered');
      return element;
    };
    const askedThenStay = async (): Promise<void> => {
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Leave without saving?',
      });
      const stay = within(dialog).getByRole('button', { name: 'Stay' });
      await waitFor(() => expect(stay).toHaveFocus());
      await user.click(stay);
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    };
    const guarded = await openAgentEditor();
    await user.clear(guarded.prompt);
    await user.type(guarded.prompt, TYPED);

    await user.click(within(sidebar()).getByRole('link', { name: 'Space' }));
    await askedThenStay();
    await user.click(
      within(sidebar()).getByRole('button', { name: 'New chat' }),
    );
    await askedThenStay();

    // Assert (row 3): «Stay» keeps the route and the typed instruction
    expect(guarded.view.router.push).not.toHaveBeenCalled();
    expect(guarded.view.router.replace).not.toHaveBeenCalled();
    expect(guarded.prompt).toHaveValue(TYPED);

    // Act (row 3): «Leave without saving» goes
    await user.click(
      within(sidebar()).getByRole('button', { name: 'New chat' }),
    );
    const leave = await screen.findByRole('alertdialog', {
      name: 'Leave without saving?',
    });
    await user.click(
      within(leave).getByRole('button', { name: 'Leave without saving' }),
    );
    await waitFor(() =>
      expect(guarded.view.router.replace.mock.calls).toEqual([['/']]),
    );
    guarded.view.unmount();

    // Row 3, a clean form: the same two go at once, without a question
    const clean = await openAgentEditor();
    await user.click(within(sidebar()).getByRole('link', { name: 'Space' }));
    await user.click(
      within(sidebar()).getByRole('button', { name: 'New chat' }),
    );
    expect(clean.view.router.push.mock.calls.map(([href]) => href)).toEqual([
      '/space',
      '/',
    ]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    clean.view.unmount();
  });

  // INT-3 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: AC-25.1 "Given Anna's agent in Bob's conversation asks to confirm a changing action, then the card shows the agent's name and the plugin «sre-tools»";
  //   AC-28.1 "…Bob sees that the agent changed after the start and can run it again on version 2" (the half of the sub-agent's tab). Design: UC-7,
  //   UC-9, UC-10 (render half), UC-E6, DC-7, DC-11, KD-2.
  // Behavior: the conversation and `GET /api/library` are read on open -> the decision card's label takes name and author from `origin` and
  //   the plugin from the live data; the sub-agent's tab shows the run's version and the restart hint of the live one.
  // Rows (`conversationView` with `agentNode.origin`, `confirmation`):
  //   1. Given Anna's agent that asks Bob to confirm an action, with `origin` (record, version 1, name) and the record in the live data in
  //      the plugin «sre-tools»; When Bob opens the conversation; Then the decision card is labelled «… · plugin sre-tools» (name from
  //      `origin`, plugin from the live data).
  //   3. Given Anna's agent whose run started on version 1 and the live data at version 2; When Bob opens the sub-agent's tab; Then the hint reads
  //      «Will run on version 2», the running agent still shows version 1, and the tab has the line of MC-17 and no button of its own.
  //      With the record absent from the live data the tab's «Start over» is disabled with the hint of MC-17; pressing the enabled one
  //      while the restart answers 409 `START_REFUSED` `model_not_allowed` shows the notice with the reason, and the address does not change.
  //   4. `GET /api/library` fails; Then the labels render without the plugin and without the version line, the error is logged once with the
  //      route, the status and the reason, and nothing else on the screen breaks.
  // Catches: a label that takes author, version or name from the live record instead of `origin`; an absent record rendered as a broken
  //   link or as a «changed» line; a refused restart that opens a new agent anyway.
  // @category: core-functionality
  // @dependency: to-feed, FeedStore, libraryIndex, DecisionCard, AgentMeta, AgentTabHeader, RecordLabel, StateBadge, LiveStore (test live source), MSW, next/navigation mock
  // @complexity: high
  it('INT-3: record labels take name, author and version from the origin and the audience from the live data, and a changed record offers a restart on the new version', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);
    const THREAD = threadSummary({ id: 'a', title: 'Export' });
    const anyaAuthor = { id: ANYA.id, name: ANYA.name };
    const colleagues = {
      mine: false,
      author: ANYA,
      plugin: SRE_TOOLS,
      canEdit: false,
      canShare: false,
      canDelete: false,
    };

    // Anna's agent: the runs started on version 1 «Incident review»; the live row is version 2, renamed, in her plugin «sre-tools»
    const agentId = fixtureId(71);
    const agentOrigin = {
      recordId: agentId,
      kind: 'agent',
      version: 1,
      name: 'Incident review',
      author: anyaAuthor,
      builtinKey: null,
      subagent: null,
    } satisfies RunOrigin;
    const liveAgent = recordSummary({
      id: agentId,
      name: 'Incident and outage review',
      version: 2,
      ...colleagues,
    });
    /** Conversation `a` as the server holds it; the history of `a3`, Anna's agent run again later. */
    const held: ConversationView = conversationView({
      thread: THREAD,
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'Look into incident 42' },
        }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: { text: 'Starting the review.' },
        }),
      ],
      decisions: [
        confirmation({
          decisionId: 'd1',
          agentId: 'a1',
          description: 'Check of incident 42',
          origin: agentOrigin,
          createdAt: fixtureTime(6),
        }),
      ],
      agents: [
        agentNode({
          agentId: 'a1',
          origin: agentOrigin,
          firstRun: true,
          description: 'Check of incident 42',
          status: 'awaiting_confirmation',
          createdAt: fixtureTime(3),
        }),
      ],
    });
    const historyOfA3 = agentPageView({
      agent: {
        agentId: 'a3',
        origin: agentOrigin,
        description: 'Check of incident 41',
        status: 'completed',
        threadId: 'a',
      },
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'Check incident 41' },
        }),
      ],
    });
    const serveRuns = (list: RecordSummary[]): void => {
      serveLibrary({ list });
      server.use(
        threadListHandler(() => HttpResponse.json(threadList([THREAD]))),
        http.get(`${API}/api/threads/a`, () => HttpResponse.json(THREAD)),
        http.get(`${API}/api/threads/a/history`, ({ request }) => {
          const afterSeq = Number(
            new URL(request.url).searchParams.get('afterSeq'),
          );
          return HttpResponse.json({
            ...held,
            entries: held.entries.filter((entry) => entry.seq > afterSeq),
          });
        }),
        http.get(`${API}/api/agents/a3/history`, () =>
          HttpResponse.json(historyOfA3),
        ),
      );
    };
    /** The record label a card shows: the element around the record's name link. */
    const labelOf = (scope: HTMLElement, name: string): HTMLElement => {
      const label = within(scope).getByRole('link', { name }).parentElement;
      if (label === null)
        throw new Error(`the label of «${name}» is not rendered`);
      return label;
    };
    serveRuns([liveAgent]);
    const live = createTestLiveSource();
    const view = renderWithRuntime({ pathname: '/chat/a', liveSource: live });
    await screen.findByText('Starting the review.');
    await waitFor(() =>
      expect(live.current()?.url).toBe(`${API}/api/events?watch=thread%3Aa`),
    );

    // Assert (row 1): the decision card names the asking agent's record - name and author from `origin`
    const decision = view.container.querySelector<HTMLElement>(
      '[data-decision-id="d1"]',
    );
    if (decision === null)
      throw new Error('the decision card d1 is not rendered');
    const decisionLabel = labelOf(decision, 'Incident review');
    expect(
      within(decision).getByRole('link', { name: 'Incident review' }),
    ).toHaveAttribute('href', `/library/${agentId}`);
    expect(decisionLabel).toHaveTextContent(', plugin sre-tools');
    expect(decisionLabel).toHaveTextContent('· plugin sre-tools');
    expect(decision).not.toHaveTextContent('Incident and outage review');

    view.unmount();

    // Arrange (row 3, the tab): `a3` ran Anna's agent on version 1; the live record is at version 2
    resetRow();
    serveRuns([liveAgent]);
    saveAgentTab(
      'a',
      { agentId: 'a3', name: 'Check of incident 41' },
      BORIS.id,
    );
    const tabView = renderWithRuntime({ pathname: '/chat/a', media: DESKTOP });
    const tab = await screen.findByRole('complementary', { name: 'Panel' });
    const restart = await within(tab).findByRole('button', {
      name: 'Start over',
    });

    // Assert (row 3, the tab): the hint names the live version; the running agent keeps version 1; MC-17 without a button of its own
    await waitFor(() =>
      expect(restart).toHaveAccessibleDescription('Will run on version 2'),
    );
    expect(restart).toBeEnabled();
    const tabLabel = labelOf(tab, 'Incident review');
    expect(tabLabel).toHaveTextContent('version 1');
    expect(tabLabel).not.toHaveTextContent('version 2');
    expect(
      within(tab).getByText('The agent changed after the run: now version 2'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();

    // Act (row 3, the tab): «Start over» while the restart answers 409 `START_REFUSED` `model_not_allowed`
    server.use(
      http.post(`${API}/api/agents/a3/restart`, () =>
        HttpResponse.json(
          {
            statusCode: 409,
            message: 'Start refused',
            errorCode: 'START_REFUSED',
            reason: 'model_not_allowed',
            model: SONNET,
          },
          { status: 409 },
        ),
      ),
    );
    await user.click(restart);

    // Assert (row 3, the tab): the notice says why and offers the record; no new agent is opened, the address stays
    expect(
      await screen.findByText(
        "The Sonnet model isn't available to you — the agent didn't start. Copy it to yourself — the copy gets your model",
      ),
    ).toBeInTheDocument();
    expect(
      tracked.requests.filter(
        (request) =>
          request.method === 'POST' &&
          request.path === '/api/agents/a3/restart',
      ),
    ).toHaveLength(1);
    expect(tabView.router.push).not.toHaveBeenCalled();
    expect(tabView.router.replace).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(tabView.router.push.mock.calls).toEqual([[`/library/${agentId}`]]);
    tabView.unmount();

    // Row 3, the record absent from the live data: the tab's «Start over» is disabled with the MC-17 hint
    resetRow();
    serveRuns([]);
    const goneView = renderWithRuntime({ pathname: '/chat/a', media: DESKTOP });
    const goneTab = await screen.findByRole('complementary', { name: 'Panel' });
    const blocked = await within(goneTab).findByRole('button', {
      name: 'Start over',
    });
    await waitFor(() => expect(blocked).toBeDisabled());
    expect(blocked).toHaveAccessibleDescription(
      "The agent isn't available — can't start over",
    );
    expect(screen.queryByRole('link', { name: 'Incident review' })).toBeNull();
    expect(document.body).not.toHaveTextContent('changed after the run');
    goneView.unmount();
    window.localStorage.clear();

    // Row 4: `GET /api/library` fails - the labels render without the plugin and without the «changed» line, logged once
    resetRow();
    serveRuns([liveAgent]);
    server.use(
      http.get(`${API}/api/library`, () =>
        HttpResponse.json(
          {
            statusCode: 500,
            message: 'Internal server error',
            reason: 'database_unavailable',
          },
          { status: 500 },
        ),
      ),
    );
    const listFailures = (): unknown[] =>
      logRecords.filter(
        (record) => record.message === 'library: list read failed',
      );
    const failedView = renderWithRuntime({ pathname: '/chat/a' });
    await screen.findByText('Starting the review.');
    await waitFor(() => expect(listFailures()).toHaveLength(1));

    // Assert (row 4): the labels keep name and author of the origin, with no audience, no «changed» line, no restart, no note
    expect(document.body).not.toHaveTextContent('changed after the run');
    expect(document.body).not.toHaveTextContent('unavailable');
    expect(document.body).not.toHaveTextContent('work with your permissions');
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    // ...and nothing else breaks: the conversation and the decision card are on screen
    expect(
      failedView.container.querySelector('[data-decision-id="d1"]'),
    ).toHaveTextContent('wants to run:');
    expect(screen.getByText('Look into incident 42')).toBeInTheDocument();
    expect(listFailures()).toEqual([
      {
        level: 'warn',
        message: 'library: list read failed',
        fields: expect.objectContaining({
          method: 'GET',
          path: '/api/library',
          status: 500,
          reason: 'database_unavailable',
        }),
      },
    ]);
    failedView.unmount();
  });
});
