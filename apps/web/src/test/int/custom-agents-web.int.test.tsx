import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type {
  CurrentUser,
  LibraryChoices,
  RecordDetail,
  RecordSummary,
} from '@overture-os/contracts';
import {
  agentContent,
  currentUser,
  fixtureId,
  recordSummary,
  threadList,
} from '@overture-os/contracts/testing';

import {
  bodiesSince,
  trackRequests,
  type RecordedRequest,
} from '@/test/admin-support';
import { copyResult, RECORD_NOT_FOUND, recordDetail } from '@/test/fixtures';
import { resetRow, server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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

const ANYA = { id: fixtureId(1), name: 'Anna Smith' };
/** The plugin Anna leads: a colleague's record reaches Bob only through it. */
const SRE_TOOLS = { id: fixtureId(100), name: 'sre-tools', key: null };

const RECIPIENT_NOTE =
  'The “sre-tools” plugin is led by Anna Smith. Its agents and skills work with your permissions and connected accounts. Changes in systems happen only after you confirm them. New versions arrive by themselves when the lead releases them.';

const HAIKU = 'anthropic/claude-haiku-4-5';
const SONNET = 'anthropic/claude-sonnet-4-5';
/** «Maximum steps» of a new record as the administrator set it; not the platform's 40. */
const NEW_MAX_TURNS = 25;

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

describe('custom-agents / web - integration (jsdom + MSW)', () => {
  it("a colleague's record shows only the actions its flags allow with the recipient's explanation, and a copy tells what was dropped", async () => {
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
      list: [recordSummary(sharedFields), sreToolsPlugin],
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
              author: { id: BORIS.id, name: BORIS.name },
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
  });

  it('the editor keeps the typed values through a conflict and asks before leaving with unsaved changes', async () => {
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

    expect(
      await screen.findByText(`${CONFLICT_HEAD} Changed there: Description.`),
    ).toBeInTheDocument();

    expect(conflicted.prompt).toHaveValue(TYPED);

    await waitFor(() =>
      expect(
        bodiesSince(tracked.requests, beforeConflict, 'PUT', agentPath),
      ).toEqual([expect.objectContaining({ version: 3 })]),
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
      expect(
        bodiesSince(tracked.requests, beforeMine, 'PUT', agentPath),
      ).toEqual([expect.objectContaining({ version: 4 })]),
    );

    conflicted.view.unmount();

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

    // Assert (row 3): «Stay» keeps the route and the typed instruction
    expect(guarded.view.router.push).not.toHaveBeenCalled();
    expect(guarded.view.router.replace).not.toHaveBeenCalled();
    expect(guarded.prompt).toHaveValue(TYPED);

    guarded.view.unmount();
  });
});
