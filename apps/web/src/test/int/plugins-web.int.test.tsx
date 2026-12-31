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

import {
  bodiesSince,
  trackRequests,
  type RecordedRequest,
} from '@/test/admin-support';
import {
  adminUserPage,
  adminUserSummary,
  RECORD_NOT_FOUND,
  recordDetail,
} from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

vi.mock(
  '@/lib/logger',
  async () => (await import('@/test/admin-support')).loggerModule,
);

const API = 'http://api.test';

/** Anna, the fixtures' default user (`fixtureId(1)`), with the right to lead plugins. */
const LEAD = currentUser({ managePlugins: true });
const ANYA = { id: fixtureId(1), name: 'Anna Smith' };
const BORIS = { id: fixtureId(2), name: 'Bob Peters' };
const SRE_ROLE = { id: fixtureId(40), name: 'SRE', member: false };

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
  it('the lead shares only with users and keeps the roles, a recipient gets no lead controls', async () => {
    const user = userEvent.setup();
    const tracked = trackRequests(server);

    const sreTools = pluginDetail(
      {
        id: fixtureId(20),
        name: 'sre-tools',
        canEdit: true,
        audience: { everyone: true, roles: [SRE_ROLE], users: [] },
      },
      {},
    );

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
            draft: null,
          },
        ],
        versions: null,
      },
    );

    let pluginNow = sreTools;

    serveLibrary({
      viewer: LEAD,
      list: () => [rowOf(pluginNow), rowOf(dbTools)],
      records: () => [pluginNow, dbTools],
    });

    // Act (row 2): the page of Bob's plugin
    const recipientView = renderWithRuntime({
      pathname: `/library/${dbTools.id}`,
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'db-tools' }),
    ).toBeInTheDocument();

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
  });

  it('the lead creates a plugin, releases the base and rolls back after a question', async () => {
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
      draft,
    });

    const needsLogs = [{ name: 'logs', records: ['Log review'] }];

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
          servers: [...needsLogs, { name: 'jira', records: [] }],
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

    view.unmount();
  });

  it('the skill editor sends parts, scripts and the switch with the form, and the agent takes no sixth skill', async () => {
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

    await user.type(
      screen.getAllByRole('textbox', { name: 'When to read' })[1] ?? second,
      'When tests are written',
    );

    await user.type(
      screen.getAllByRole('textbox', { name: 'Part text' })[1] ?? second,
      'How to write tests.',
    );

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

    expect(field).toHaveAttribute('aria-disabled', 'true');

    expect(field).toHaveAccessibleDescription(
      expect.stringContaining('5 of 5 chosen — remove a skill to add another.'),
    );

    agentView.unmount();
  });
});
