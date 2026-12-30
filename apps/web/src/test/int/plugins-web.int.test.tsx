// plugins / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Docs: docs/features/plugins/design-web.md (tests: the lead's window, a recipient without editing, the main path),
//   docs/features/plugins/design-skills.md (the skill editor, the preload limit); PRD: docs/features/plugins/prd.md;
//   UXRD: docs/features/plugins/uxrd.md. Work plans: docs/features/plugins/{web,skills}/20261129-*.md, the tests of the shared run.
// Budget: 3 integration tests, each a different surface with a different data source: the plugin's rights across the
//   library, the plugin page and the sharing dialog (INT-1); the lead's path through the plugin page (INT-2); the skill
//   editor and the agent's skills field (INT-3). E2E: none — the browser rows L1-1 – L1-7 stay the owner's manual check.
// Harness: `renderWithRuntime` (ChatShell inside a router context, mocked next/navigation), MSW from '@/test/msw-server'
//   (`onUnhandledRequest: 'error'`: a request a screen must not send fails the test), `trackRequests` for the bodies.
// Mock boundary: network (MSW), next/navigation, `@/lib/logger`. Real: shell route, `libraryIndex`, `leaveGuard`,
//   `libraryApi`, `adminApi`, `recordAction`, `useResource`, `PluginPage`, `ShareDialog`, `RecordEditor`, the dialogs.
//
// Not repeated here (already caught elsewhere):
//   - who may release, roll back, share, see a plugin and its records, and what a non-admin lead may send as the audience:
//     the API tests (apps/api/test/plugins-library.int.e2e-spec.ts and its neighbours). Every answer below is scripted.
//   - a plugin's record without `canEdit` opens to read, not in the editor, with MC-22, «Copy to yourself» and the menu
//     «Open», «Copy to yourself»: custom-agents-web.int.test.tsx INT-1.
//   - «Use in chat» of a skill and «the note for the recipient»: the rows of record-rules.test.ts of packages/ui; the name of
//     a plugin's record without its prefix: i18n/builtin-name.test.ts.
//   - the composer «+» «Skills» section and the skill chip: shell.new-chat.int.test.tsx.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  RecordDetailSchema,
  type CurrentUser,
  type LibraryChoices,
  type PluginComposition,
  type RecordAudience,
  type RecordDetail,
  type RecordSummary,
  type SkillContent,
} from '@overture-os/contracts';
import {
  agentContent,
  currentUser,
  fixtureId,
  fixtureTime,
  recordSummary,
  threadList,
} from '@overture-os/contracts/testing';

import { trackRequests, type RecordedRequest } from '@/test/admin-support';
import {
  adminUserPage,
  adminUserSummary,
  copyResult,
  recordDetail,
  roleSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

vi.mock(
  '@/lib/logger',
  async () => (await import('@/test/admin-support')).loggerModule,
);

const API = 'http://api.test';

/** Anna, the fixtures' default user (`fixtureId(1)`), with the right to lead plugins. */
const LEAD = currentUser({ managePlugins: true });
const ANYA = { id: fixtureId(1), name: 'Anna Smith', disabled: false };
const BORIS = { id: fixtureId(2), name: 'Bob Peters', disabled: false };
const SRE_ROLE = { id: fixtureId(40), name: 'SRE', member: false };

const RECORD_NOT_FOUND = {
  statusCode: 404,
  message: 'Record not found',
  errorCode: 'RECORD_NOT_FOUND',
};

/** A plugin as `GET /api/library/:id` answers it: Anna leads it, version 1, nothing in it. */
function pluginDetail(
  overrides: Partial<RecordSummary> & Pick<RecordSummary, 'id' | 'name'>,
  composition: Partial<PluginComposition> = {},
  servers: string[] = [],
): RecordDetail {
  return RecordDetailSchema.parse({
    ...recordSummary({
      kind: 'plugin',
      description: 'On-call tools',
      enabled: false,
      canShare: true,
      ...overrides,
      composition: {
        records: [],
        servers: [],
        versions: [
          {
            version: 1,
            createdAt: fixtureTime(0),
            author: ANYA,
            active: true,
          },
        ],
        ...composition,
      },
    }),
    content: { records: [], servers },
  });
}

/** The library row of a record's page answer: the schema keeps the summary's fields and drops the content. */
const rowOf = (detail: RecordDetail): RecordSummary => recordSummary(detail);

/** A skill record of Anna's with its content. */
function skillDetail(
  overrides: Partial<RecordSummary> & Pick<RecordSummary, 'id'>,
  content: SkillContent,
): RecordDetail {
  return RecordDetailSchema.parse({
    ...recordSummary({ kind: 'skill', ...overrides }),
    connectedSkills: [],
    content,
  });
}

/** The library as the server answers the viewer; `records()` is read on every `GET /api/library/:id`. */
function serveLibrary({
  viewer,
  list,
  records,
  servers = ['logs', 'jira'],
}: {
  viewer: CurrentUser;
  list: () => RecordSummary[];
  records: () => RecordDetail[];
  servers?: string[];
}): void {
  server.use(
    http.get(`${API}/api/auth/me`, () => HttpResponse.json(viewer)),
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/library`, () => HttpResponse.json(list())),
    http.get(`${API}/api/library/choices`, () =>
      HttpResponse.json({
        servers,
        defaultModel: 'anthropic/claude-haiku-4-5',
        defaultMaxTurns: 25,
      } satisfies LibraryChoices),
    ),
    http.get(`${API}/api/library/:id`, ({ params }) => {
      const record = records().find((item) => item.id === params['id']);
      return record === undefined
        ? HttpResponse.json(RECORD_NOT_FOUND, { status: 404 })
        : HttpResponse.json(record);
    }),
  );
}

/** Bodies of `METHOD path` since request number `from`. */
const bodiesSince = (
  requests: readonly RecordedRequest[],
  from: number,
  method: string,
  path: string,
): unknown[] =>
  requests
    .slice(from)
    .filter((request) => request.method === method && request.path === path)
    .map((request) => request.body);

/** «METHOD path» of the writes since request number `from`. */
const writesSince = (
  requests: readonly RecordedRequest[],
  from: number,
): string[] =>
  requests
    .slice(from)
    .filter((request) => request.method !== 'GET')
    .map((request) => `${request.method} ${request.path}`);

describe('plugins / web - integration (jsdom + MSW)', () => {
  // INT-1 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: AC-15.3, AC-23.1 (the lead shares only with users and keeps the administrator's roles); AC-22.4, AC-25.2 (a
  //   recipient reads a plugin without the lead's controls); MC-14 (the source of a card). Design: KD-4, KD-6, KD-10.
  // Rows:
  //   1. The library of Anna: her skill in «Mine»; three plugins in «Plugins»; the turned-on plugin of Bob has its group,
  //      its record shown without the `db-tools:` prefix; her own plugin without the right reads «led by Anna Smith», the
  //      one she leads «led by you»; the turned-off plugin gives no group.
  //   2. The plugin of Bob without `canEdit` / `canShare`: no base form, release, rollback, composition actions,
  //      versions or «Who can see it»; MC-22 is shown.
  //   3. Anna leads «sre-tools», which the administrator shared with «All users» and «SRE»: the dialog has no role
  //      search and no «✕» at the administrator's rows, adds Gail, and sends `everyone` and `roleIds` as read.
  //   4. The administrator on the same plugin searches roles and removes «SRE».
  // Catches: a lead's dialog that offers roles or drops the administrator's choice in the body (the save would wipe the
  //   roles, or be refused 403 for good); a plugin page that shows the lead's controls by anything but `canEdit`;
  //   «led by you» on a plugin whose owner lost the right; a turned-off plugin's records in the library.
  it('INT-1: the lead shares only with users and keeps the roles, a recipient gets no lead controls, the library groups follow the flags', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);

    const ownSkill = recordSummary({
      id: fixtureId(11),
      kind: 'skill',
      name: 'Code review',
    });
    const sreTools = pluginDetail(
      {
        id: fixtureId(20),
        name: 'sre-tools',
        canEdit: true,
        audience: { everyone: true, roles: [SRE_ROLE], users: [] },
      },
      {},
    );
    const infra = pluginDetail({
      id: fixtureId(21),
      name: 'infra',
      canEdit: false,
      canShare: false,
      canDelete: false,
    });
    const dbTools = pluginDetail(
      {
        id: fixtureId(22),
        name: 'db-tools',
        mine: false,
        author: BORIS,
        enabled: true,
        canEdit: false,
        canShare: false,
        canDelete: false,
        audience: { roles: [] },
      },
      {
        records: [
          {
            id: fixtureId(31),
            kind: 'skill',
            name: 'Code review',
            description: 'How to review migrations',
            version: 1,
            draft: null,
          },
        ],
        versions: null,
      },
    );
    const dbSkill = recordSummary({
      id: fixtureId(31),
      kind: 'skill',
      name: 'db-tools:Code review',
      mine: false,
      author: BORIS,
      plugin: { id: dbTools.id, name: 'db-tools', key: null },
      canEdit: false,
      canDelete: false,
    });
    const infraRecord = recordSummary({
      id: fixtureId(32),
      name: 'infra:Shift report',
      plugin: { id: infra.id, name: 'infra', key: null },
      canEdit: false,
    });
    let pluginNow = sreTools;
    let viewer = LEAD;
    serveLibrary({
      viewer: LEAD,
      list: () => [
        ownSkill,
        rowOf(pluginNow),
        rowOf(infra),
        rowOf(dbTools),
        dbSkill,
        infraRecord,
      ],
      records: () => [pluginNow, infra, dbTools],
    });
    const view = renderWithRuntime({ pathname: '/library' });

    // Assert (row 1): the groups and the sources
    const mine = await screen.findByRole('region', { name: 'Mine · 1' });
    expect(within(mine).getByText('Code review')).toBeInTheDocument();
    const plugins = screen.getByRole('region', { name: 'Plugins · 3' });
    const pluginCard = (name: string): HTMLElement => {
      const card = within(plugins).getByRole('link', { name }).closest('li');
      if (card === null) throw new Error(`no card of ${name}`);
      return card;
    };
    expect(pluginCard('sre-tools')).toHaveTextContent('led by you');
    expect(pluginCard('infra')).toHaveTextContent('led by Anna Smith');
    expect(pluginCard('infra')).not.toHaveTextContent('led by you');
    expect(pluginCard('db-tools')).toHaveTextContent('led by Bob Peters');
    const dbGroup = screen.getByRole('region', { name: /^db-tools · 1/ });
    expect(
      within(dbGroup).getByRole('link', { name: /^Code review/ }),
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('db-tools:Code review');
    expect(screen.queryByRole('region', { name: /^infra · / })).toBeNull();
    expect(document.body).not.toHaveTextContent('Shift report');
    view.unmount();

    // Act (row 2): the page of Bob's plugin
    const recipientView = renderWithRuntime({
      pathname: `/library/${dbTools.id}`,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'db-tools' }),
    ).toBeInTheDocument();

    // Assert (row 2): only the reading and MC-22
    expect(screen.getByRole('note')).toHaveTextContent(
      'The “db-tools” plugin is led by Bob Peters.',
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    for (const name of [
      /^Release version/,
      /^Roll back/,
      /^Who can see it/,
      'Add your record',
      /^Actions: Code review/,
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('heading', { name: 'Versions' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Contents' })).toBeNull();
    recipientView.unmount();

    // Arrange (row 3): Anna on her plugin; the search finds Gail; the save answers the new circle
    const galya = adminUserSummary({
      id: fixtureId(50),
      name: 'Gail Cotton',
      email: 'galya@corp.example',
    });
    const savedAudience: RecordAudience = {
      everyone: true,
      roles: [SRE_ROLE],
      users: [{ id: galya.id, name: galya.name }],
    };
    server.use(
      http.get(`${API}/api/admin/users`, () =>
        HttpResponse.json(adminUserPage([galya])),
      ),
      http.put(`${API}/api/library/:id/audience`, () => {
        pluginNow = pluginDetail({
          ...sreTools,
          audience: savedAudience,
        });
        return HttpResponse.json(pluginNow);
      }),
    );
    const leadView = renderWithRuntime({ pathname: `/library/${sreTools.id}` });
    await user.click(
      await screen.findByRole('button', {
        name: 'Who can see it: All users, SRE',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Share “sre-tools”',
    });

    // Assert (row 3): users only; the administrator's rows stand without «✕»
    expect(
      within(dialog).queryByRole('combobox', {
        name: 'Find a role or user',
      }),
    ).toBeNull();
    const holders = within(dialog).getByRole('list', {
      name: 'Who can see it',
    });
    expect(
      within(holders).getAllByText('chosen by an administrator'),
    ).toHaveLength(2);
    expect(within(holders).queryByRole('button')).toBeNull();

    // Act (row 3): Gail is found and chosen; «Save»
    await user.type(
      within(dialog).getByRole('combobox', {
        name: 'Find a user by name or email',
      }),
      'Gail',
    );
    // The list is read again for the full text and is blank until that answer arrives; the option to pick is the one
    // that answer brings, not the one the first letters found.
    await waitFor(() =>
      expect(
        tracked.requests.some(
          (request) =>
            request.path === '/api/admin/users' &&
            request.search.includes('Gail'),
        ),
      ).toBe(true),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Gail Cotton, user' }),
    );
    const beforeSave = tracked.requests.length;
    // The popup closes after the pick; until it has gone the dialog behind it is hidden from the accessibility tree.
    await user.click(
      await within(dialog).findByRole('button', { name: 'Save' }),
    );

    // Assert (row 3): `everyone` and the roles go back as read, Gail among the users; no role list was read
    expect(
      await screen.findByText('Now visible to: All users, SRE, Gail Cotton', {
        selector: '[data-title]',
      }),
    ).toBeInTheDocument();
    expect(
      bodiesSince(
        tracked.requests,
        beforeSave,
        'PUT',
        `/api/library/${sreTools.id}/audience`,
      ),
    ).toEqual([
      { everyone: true, roleIds: [SRE_ROLE.id], userIds: [galya.id] },
    ]);
    expect(
      tracked.requests.some((request) => request.path === '/api/admin/roles'),
    ).toBe(false);
    leadView.unmount();

    // Arrange (row 4): the administrator on the same plugin
    viewer = currentUser({ isAdmin: true });
    pluginNow = sreTools;
    server.use(
      http.get(`${API}/api/auth/me`, () => HttpResponse.json(viewer)),
      http.get(`${API}/api/admin/roles`, () =>
        HttpResponse.json([
          roleSummary({ id: SRE_ROLE.id }),
          roleSummary({ id: fixtureId(41), name: 'Finance' }),
        ]),
      ),
    );
    const adminView = renderWithRuntime({
      pathname: `/library/${sreTools.id}`,
    });
    await user.click(
      await screen.findByRole('button', {
        name: 'Who can see it: All users, SRE',
      }),
    );
    const adminDialog = await screen.findByRole('dialog', {
      name: 'Share “sre-tools”',
    });

    // Act + Assert (row 4): roles are searched; «SRE» is removed and the body loses it
    await user.click(
      await within(adminDialog).findByRole('combobox', {
        name: 'Find a role or user',
      }),
    );
    expect(
      await screen.findByRole('option', { name: 'Finance, role' }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(
      await within(adminDialog).findByRole('button', {
        name: 'Remove: SRE, role',
      }),
    );
    const beforeAdminSave = tracked.requests.length;
    await user.click(within(adminDialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        bodiesSince(
          tracked.requests,
          beforeAdminSave,
          'PUT',
          `/api/library/${sreTools.id}/audience`,
        ),
      ).toEqual([{ everyone: true, roleIds: [], userIds: [] }]),
    );
    adminView.unmount();
  });

  // INT-2 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: UC-4, UC-5, UC-6 (create, copy in, release, roll back); AC-08.1, AC-10.1, AC-12.x, AC-13.x; Flow 1, Flow 3; KD-2, KD-3.
  // Rows (the plugin's answer changes with every write, as the server would answer):
  //   1. «New plugin» → one `POST /api/library` of kind `plugin` → the plugin's page, «Version 1 is active», no rollback.
  //   2. «Add your record» → one copy with `pluginId` → the row «not released».
  //   3. The description changed and «jira» added by hand; «Release version 2» refused 409 → the refusal stands above the
  //      block, the typed base stays; the second press sends name, description and servers — never the composition.
  //   4. «Roll back to version 1» asks first; only «Roll back» sends the version the lead saw.
  //   5. «Remove from plugin» asks first and marks the row; «Return to plugin» brings it back.
  // Catches: a release body that carries the composition or loses the hand-added server or the edited description; a
  //   release refusal that is swallowed or clears the typed base; a rollback without a question or with the wrong version;
  //   «Remove» / «Return» that send nothing or leave the row's mark stale.
  it('INT-2: the lead creates a plugin, adds a copy, releases the base, rolls back after a question, removes and restores a record', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);
    const PLUGIN_ID = fixtureId(20);
    const COPY_ID = fixtureId(301);
    const pluginPath = `/api/library/${PLUGIN_ID}`;
    const own = recordSummary({ id: fixtureId(11), name: 'Log review' });
    const copyRow = (draft: 'new' | 'changed' | 'removed' | null) => ({
      id: COPY_ID,
      kind: 'agent' as const,
      name: 'Log review',
      description: 'Looks for the causes of errors in the logs',
      version: 1,
      draft,
    });
    const needsLogs = [
      { name: 'logs', records: ['Log review'], manual: false },
    ];
    const v1 = pluginDetail({
      id: PLUGIN_ID,
      name: 'sre-tools',
      description: 'On-call tools',
      canEdit: true,
    });
    let pluginNow: RecordDetail | null = null;
    serveLibrary({
      viewer: LEAD,
      list: () => (pluginNow === null ? [own] : [own, rowOf(pluginNow)]),
      records: () => (pluginNow === null ? [] : [pluginNow]),
    });
    server.use(
      http.post(`${API}/api/library`, () => {
        pluginNow = v1;
        return HttpResponse.json(v1);
      }),
    );
    const view = renderWithRuntime({ pathname: '/library' });

    // Act (row 1): «New plugin», the name and the description, «Create»
    const plugins = await screen.findByRole('region', { name: /^Plugins · / });
    await user.click(
      within(plugins).getByRole('button', { name: 'New plugin' }),
    );
    const newDialog = await screen.findByRole('dialog', {
      name: 'New plugin',
    });
    await user.type(
      within(newDialog).getByRole('textbox', { name: 'Name' }),
      'sre-tools',
    );
    await user.type(
      within(newDialog).getByRole('textbox', { name: 'Description' }),
      'On-call tools',
    );
    await user.click(within(newDialog).getByRole('button', { name: 'Create' }));

    // Assert (row 1): one create of kind `plugin`, then the plugin's page
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/library/${PLUGIN_ID}`),
    );
    expect(bodiesSince(tracked.requests, 0, 'POST', '/api/library')).toEqual([
      {
        kind: 'plugin',
        name: 'sre-tools',
        description: 'On-call tools',
      },
    ]);
    view.setPathname(`/library/${PLUGIN_ID}`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'sre-tools' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Version 1 is active/, {
        selector: 'p[role="status"]',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Roll back/ })).toBeNull();

    // Act (row 2): the copy of «Log review» goes into the plugin
    server.use(
      http.post(`${API}/api/library/:id/copy`, () => {
        pluginNow = pluginDetail(
          { ...v1 },
          { records: [copyRow('new')], servers: needsLogs },
        );
        return HttpResponse.json(
          copyResult({
            record: recordDetail({
              id: COPY_ID,
              name: 'Log review',
              plugin: { id: PLUGIN_ID, name: 'sre-tools', key: null },
            }),
          }),
        );
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Add your record' }));
    const addDialog = await screen.findByRole('dialog', {
      name: 'Add to plugin',
    });
    await user.click(
      within(addDialog).getByRole('combobox', { name: 'Record' }),
    );
    await user.click(await screen.findByRole('option', { name: /Log review/ }));
    const beforeCopy = tracked.requests.length;
    await user.click(within(addDialog).getByRole('button', { name: 'Add' }));

    // Assert (row 2): one copy with `pluginId`; the row is marked unreleased
    expect(await screen.findByText('not released')).toBeInTheDocument();
    expect(
      bodiesSince(
        tracked.requests,
        beforeCopy,
        'POST',
        `/api/library/${own.id}/copy`,
      ),
    ).toEqual([{ language: 'en', pluginId: PLUGIN_ID }]);
    expect(screen.getByText('Unreleased changes: 1')).toBeInTheDocument();

    // Act (row 3): the description and a hand-added «jira»; the first release is refused
    const description = screen.getByRole('textbox', { name: 'Description' });
    await user.clear(description);
    await user.type(description, 'SRE on-call tools');
    await user.click(screen.getByRole('combobox', { name: 'Add system' }));
    await user.click(await screen.findByRole('option', { name: 'jira' }));
    let releaseAnswer = (): Response =>
      HttpResponse.json(
        {
          statusCode: 409,
          message: 'Record version conflict',
          errorCode: 'RECORD_VERSION_CONFLICT',
        },
        { status: 409 },
      );
    server.use(http.put(`${API}${pluginPath}`, () => releaseAnswer()));
    const beforeRelease = tracked.requests.length;
    await user.click(screen.getByRole('button', { name: 'Release version 2' }));

    // Assert (row 3): the refusal is shown, the typed base stays
    expect(
      await screen.findByText(
        'You already saved changes in another window or in a chat.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'SRE on-call tools',
    );
    expect(screen.getByText('added by hand')).toBeInTheDocument();

    // Act (row 3): the second release goes through
    releaseAnswer = () => {
      pluginNow = pluginDetail(
        {
          ...v1,
          version: 2,
          description: 'SRE on-call tools',
        },
        {
          records: [copyRow(null)],
          servers: [...needsLogs, { name: 'jira', records: [], manual: true }],
          versions: [
            {
              version: 2,
              createdAt: fixtureTime(60),
              author: ANYA,
              active: true,
            },
            {
              version: 1,
              createdAt: fixtureTime(0),
              author: ANYA,
              active: false,
            },
          ],
        },
        ['jira'],
      );
      return HttpResponse.json(pluginNow);
    };
    await user.click(screen.getByRole('button', { name: 'Release version 2' }));

    // Assert (row 3): both presses sent the base and the servers, never the records
    expect(
      await screen.findByText(
        'Version 2 is released. Recipients use it from their next run.',
        { selector: '[data-title]' },
      ),
    ).toBeInTheDocument();
    const release = {
      kind: 'plugin',
      name: 'sre-tools',
      description: 'SRE on-call tools',
      version: 1,
      content: { servers: ['jira'] },
    };
    expect(
      bodiesSince(tracked.requests, beforeRelease, 'PUT', pluginPath),
    ).toEqual([release, release]);
    await waitFor(() =>
      expect(
        screen.getByText(/^Version 2 is active/, {
          selector: 'p[role="status"]',
        }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText('not released')).toBeNull();

    // Act (row 4): «Roll back to version 1» asks first
    const beforeRollback = tracked.requests.length;
    await user.click(
      screen.getByRole('button', { name: 'Roll back to version 1' }),
    );
    const rollbackDialog = await screen.findByRole('alertdialog', {
      name: 'Roll “sre-tools” back to version 1?',
    });
    expect(writesSince(tracked.requests, beforeRollback)).toEqual([]);
    server.use(
      http.post(`${API}${pluginPath}/rollback`, () => {
        pluginNow = pluginDetail(
          { ...v1, description: 'SRE on-call tools' },
          {
            records: [copyRow('new')],
            servers: needsLogs,
            versions: [
              {
                version: 2,
                createdAt: fixtureTime(60),
                author: ANYA,
                active: false,
              },
              {
                version: 1,
                createdAt: fixtureTime(0),
                author: ANYA,
                active: true,
              },
            ],
          },
        );
        return HttpResponse.json(pluginNow);
      }),
    );
    await user.click(
      within(rollbackDialog).getByRole('button', { name: 'Roll back' }),
    );

    // Assert (row 4): one rollback from the version the lead saw
    await waitFor(() =>
      expect(
        screen.getByText(/^Version 1 is active/, {
          selector: 'p[role="status"]',
        }),
      ).toBeInTheDocument(),
    );
    expect(
      bodiesSince(
        tracked.requests,
        beforeRollback,
        'POST',
        `${pluginPath}/rollback`,
      ),
    ).toEqual([{ version: 2 }]);
    expect(await screen.findByText('not released')).toBeInTheDocument();

    // Act (row 5): «Remove from plugin» asks first, then marks the row
    server.use(
      http.delete(`${API}/api/library/:id`, () => {
        pluginNow = pluginDetail(
          { ...v1, description: 'SRE on-call tools' },
          { records: [copyRow('removed')], servers: needsLogs },
        );
        return new HttpResponse(null, { status: 204 });
      }),
      http.post(`${API}/api/library/:id/restore`, () => {
        pluginNow = pluginDetail(
          { ...v1, description: 'SRE on-call tools' },
          { records: [copyRow('new')], servers: needsLogs },
        );
        return HttpResponse.json(
          recordDetail({
            id: COPY_ID,
            name: 'Log review',
            plugin: { id: PLUGIN_ID, name: 'sre-tools', key: null },
          }),
        );
      }),
    );
    const beforeRemove = tracked.requests.length;
    await user.click(
      screen.getByRole('button', { name: 'Actions: Log review' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Remove from plugin' }),
    );
    const removeDialog = await screen.findByRole('alertdialog', {
      name: 'Remove “Log review” from the plugin?',
    });
    expect(writesSince(tracked.requests, beforeRemove)).toEqual([]);
    await user.click(
      within(removeDialog).getByRole('button', { name: 'Remove' }),
    );
    expect(
      await screen.findByText('will be removed on release'),
    ).toBeInTheDocument();

    // Act (row 5): «Return to plugin»
    await user.click(
      screen.getByRole('button', { name: 'Actions: Log review' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Return to plugin' }),
    );

    // Assert (row 5): one delete, one restore of the copy; the mark follows
    expect(await screen.findByText('not released')).toBeInTheDocument();
    expect(writesSince(tracked.requests, beforeRemove)).toEqual([
      `DELETE /api/library/${COPY_ID}`,
      `POST /api/library/${COPY_ID}/restore`,
    ]);
    view.unmount();
  });

  // INT-3 ---------------------------------------------------------------------------------------------------------------------------------
  // AC: AC-07.1 (parts and scripts, checks before sending), AC-07.2 (the auto-invocation switch saved with the form),
  //   AC-07.3 (no more than five preloaded skills). Design: design-skills.md KD-3; UXRD MC-4, MC-6.
  // Rows:
  //   1. Anna's skill with a part «Style» and a script: a second part named «style» and then an empty name each give the
  //      error under that name field and send nothing; the name «Tests», the switch off and «Save» send one `PUT`
  //      with both parts, the script as read and `offerInChat: false`.
  //   2. Her agent with five skills: the field «Skills» says the limit and takes no sixth.
  // Catches: a save that drops the parts or the scripts, or sends the switch apart from the form; a repeated or empty part
  //   name that reaches the server (or stands nowhere near its field); a sixth skill the server would refuse.
  it('INT-3: the skill editor sends parts, scripts and the switch with the form, stops repeated and empty part names at the field, and the agent takes no sixth skill', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);
    const SKILL_ID = fixtureId(71);
    const skillPath = `/api/library/${SKILL_ID}`;
    const style = {
      name: 'Style',
      description: 'When style is argued about',
      text: "The team's style rules.",
    };
    const script = {
      name: 'countLines',
      description: 'Counts the diff lines',
      inputFields: [],
      outputFields: null,
      code: 'return input.split("\\n").length;',
      class: 'read' as const,
    };
    const content: SkillContent = {
      text: 'Check the diff step by step.',
      parts: [style],
      scripts: [script],
    };
    const skill = skillDetail(
      {
        id: SKILL_ID,
        name: 'Code review',
        description: 'When changes need checking',
        offerInChat: true,
      },
      content,
    );
    const skills = [12, 13, 14, 15, 16, 17].map((n, index) =>
      recordSummary({
        id: fixtureId(n),
        kind: 'skill',
        name: `Skill ${index + 1}`,
      }),
    );
    const agent = recordDetail({
      id: fixtureId(81),
      name: 'Log collection',
      content: agentContent({
        skills: skills
          .slice(0, 5)
          .map((row) => ({ recordId: row.id, versionId: fixtureId(200) })),
      }),
    });
    serveLibrary({
      viewer: LEAD,
      list: () => [rowOf(skill), ...skills, rowOf(agent)],
      records: () => [skill, agent],
    });
    server.use(
      http.put(`${API}${skillPath}`, () =>
        HttpResponse.json(skillDetail({ id: SKILL_ID, version: 2 }, content)),
      ),
    );
    const view = renderWithRuntime({ pathname: `/library/${SKILL_ID}` });
    const panel = await screen.findByRole('region', { name: 'Saving' });
    const beforeEdit = tracked.requests.length;

    // Act (row 1): a second part named «style»; «Save»
    await user.click(screen.getByRole('button', { name: 'Add a part' }));
    const names = screen.getAllByRole('textbox', { name: 'Part name' });
    const second = names[1];
    if (second === undefined) throw new Error('no second part');
    await user.type(second, 'style');
    await user.type(
      screen.getAllByRole('textbox', { name: 'When to read' })[1] ?? second,
      'When tests are written',
    );
    await user.type(
      screen.getAllByRole('textbox', { name: 'Part text' })[1] ?? second,
      'How to write tests.',
    );
    await user.click(within(panel).getByRole('button', { name: 'Save' }));

    // Assert (row 1): the repeat stands under the second name; nothing sent
    await waitFor(() =>
      expect(second).toHaveAccessibleDescription(
        expect.stringContaining('The skill already has such a part'),
      ),
    );
    expect(second).toHaveAttribute('aria-invalid', 'true');

    // Act + Assert (row 1): an empty name is refused the same way
    await user.clear(second);
    await user.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(second).toHaveAccessibleDescription(
        expect.stringContaining('Enter the part’s name'),
      ),
    );
    expect(writesSince(tracked.requests, beforeEdit)).toEqual([]);

    // Act (row 1): the name «Tests», the switch off, «Save»
    await user.type(second, 'Tests');
    await user.click(
      screen.getByRole('switch', { name: 'Agents pick it up themselves' }),
    );
    await user.click(within(panel).getByRole('button', { name: 'Save' }));

    // Assert (row 1): one `PUT` with both parts, the script as read and the switch
    expect(await within(panel).findByText('Saved')).toBeInTheDocument();
    expect(bodiesSince(tracked.requests, beforeEdit, 'PUT', skillPath)).toEqual(
      [
        {
          kind: 'skill',
          name: 'Code review',
          description: 'When changes need checking',
          version: 1,
          offerInChat: false,
          content: {
            text: 'Check the diff step by step.',
            parts: [
              style,
              {
                name: 'Tests',
                description: 'When tests are written',
                text: 'How to write tests.',
              },
            ],
            scripts: [script],
          },
        },
      ],
    );
    view.unmount();

    // Act (row 2): the agent with five skills
    const agentView = renderWithRuntime({ pathname: `/library/${agent.id}` });
    const field = await screen.findByRole('combobox', { name: 'Skills' });

    // Assert (row 2): MC-6 and no sixth
    expect(field).toHaveAttribute('aria-disabled', 'true');
    expect(field).toHaveAccessibleDescription(
      expect.stringContaining('5 of 5 chosen — remove a skill to add another.'),
    );
    agentView.unmount();
  });
});
