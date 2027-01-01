import type { StoryContext } from '@storybook/nextjs-vite';
import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { adminRecordPath, adminRecordTabPath } from '@overture-os/client';
import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { startingWith, text } from '../testing/play';

import {
  jira,
  rolePageHandlers,
  serverPageHandlers,
  SRE_ID,
  userPageHandlers,
} from './data';

const ROLE_TOOLS = adminRecordPath('roles', SRE_ID);
const SERVER_ACCESS = adminRecordTabPath('servers', 'jira', 'access');
const USER_TOOLS = adminRecordPath('users', fixtureId(1));
const TOOL_SETTINGS = adminRecordPath('servers', 'jira');

const RULES = `
Who may use the tools of the MCP servers: one row per server or per role, a level chosen from a list and the total of tools it gives. Single tools open under a row. Four variants: a role's servers, a server's roles, a user's servers and the settings of a server's tools.

**When to use.** Levels are collected on the screen and saved by one panel at the bottom, all or none. The settings of a server's tools are the other way: each control saves at once, with no panel. Do not use the editor for rights that are a plain yes or no: those are switches.

**Text.** The phrase of a level says what the holder gets, not how it works. A total is always two numbers: a level that gives nothing reads "—", never "0 of 78". Names of tools and roles are not translated; a tool the server gave no title shows its technical name.

**Draft.** The count is of changed rows, not of checkmarks; a row put back to what is saved stops counting. "Selected" starts from what the previous level gave: every tool after "All", the reading ones after "Read only", nothing after "None", every tool denied after "Denied"; a saved "Selected" returns its saved marks. Marks are remembered until the save when the row leaves "Selected". "Read only" and "All" also give tools that appear later, "Selected" only the checked ones. A refused save applies nothing and keeps every change on screen.

**Leaving.** With unsaved changes a link, "Back" and closing the browser tab ask "Leave without saving?", with "Stay" focused. Switching the tabs of the same page keeps the changes and asks nothing; the tab with changes is marked.

**Keyboard.** Tab follows the rows; the opened tools come right after their row: search, groups, tools. Space changes a checkbox. Esc clears a search field that has text. Ctrl+S or Cmd+S saves while focus is inside the editor.

**Focus.** Choosing a level and opening a row leave focus on the control. After "Discard" it goes to the filter's search field; after a save that passed it stays on "Save"; a refused save moves it to the error above the panel.

**Names for a screen reader.** The table has a caption naming the holder. A level choice is "Access: {server}", "Access of role {role}" or "Personal access: {server}". The button that opens a row is "Tools {server}" and says whether it is open. A group's chevron is "Change: {server}" or "Read: {server}", its checkbox "All changing tools {server}" or "All read tools {server}" and is mixed when part is checked. A tool's checkbox is "{title} ({technical name})", described by its marks; its other controls are "Personal: {title}", "Available: {title}", "Class: {title}", "Keep as changing: {title}" and "Reset to the server's mark: {title}".

**Announcements.** The panel is the region "Saving". The number of changes is said politely a second after the last change, not on every press; "Saved" politely; the error as an alert. A changed row and a tool that is off differ by a dot and a word, not by colour alone.

**Tool settings.** A move to "Reads" lets calls go without the user's confirmation, so it is confirmed; so is a return to the server's mark that reads. A move to "Changes" saves at once. A tool that is not reviewed counts as changing. A tool whose class changed stays in its group until the tab opens again and says where it now belongs. A refusal puts the control back and names the reason under the row.
`;

/** Chooses a level in the list of the server "github". */
const chooseLevel =
  (level: 'all' | 'pick') =>
  async ({ canvas, userEvent }: StoryContext) => {
    await userEvent.click(
      await canvas.findByRole(
        'combobox',
        { name: text('admin.levels.accessName.server', { server: 'github' }) },
        { timeout: 5000 },
      ),
    );

    await userEvent.click(
      await screen.findByRole('option', {
        name: startingWith(text(`admin.levels.role.${level}.label`)),
      }),
    );
  };

/** Brings the editor under the settings of the server's page into view. */
const showEditor =
  (search: 'admin.servers.access.search' | 'admin.servers.tools.search') =>
  async ({ canvas }: StoryContext) => {
    const field = await canvas.findByRole(
      'searchbox',
      { name: text(search) },
      { timeout: 5000 },
    );

    field.scrollIntoView();
  };

const meta = preview.meta({
  title: 'Blocks/Admin servers/Access level editor',
  component: WebShell,
  args: { path: ROLE_TOOLS },
  parameters: {
    layout: 'fullscreen',
    docs: { description: { component: RULES } },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...rolePageHandlers());
  },
});

/** With an unsaved level a link out of the page asks first. */
export const Leaving = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await chooseLevel('all')(context);

    await context.userEvent.click(
      context.canvas.getByRole('link', { name: text('admin.section.users') }),
    );

    await screen.findByRole('alertdialog', {
      name: text('shell.leaveGuard.title'),
    });
  },
});

/** A role's servers: the levels "None", "Read only", "All" and "Selected", one tool of "jira" no longer on the server. */
export const RoleServers = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.levels.toolsOf', { server: 'jira' }) },
        { timeout: 5000 },
      ),
    );
  },
});

export const Changed = meta.story({
  tags: ['!autodocs'],
  play: chooseLevel('pick'),
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.put('/api/admin/roles/:id/levels', () => delay('infinite')));
  },
  play: async (context) => {
    await chooseLevel('all')(context);

    await context.userEvent.click(
      context.canvas.getByRole('button', {
        name: text('admin.levels.bar.save'),
      }),
    );
  },
});

export const SaveRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put('/api/admin/roles/:id/levels', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
  play: async (context) => {
    await chooseLevel('all')(context);

    await context.userEvent.click(
      context.canvas.getByRole('button', {
        name: text('admin.levels.bar.save'),
      }),
    );
  },
});

export const NoMatches = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole(
        'searchbox',
        { name: text('admin.levels.searchServer') },
        { timeout: 5000 },
      ),
      'gitlab',
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/roles/:id/levels', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/roles/:id/levels', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const NoServers = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/roles/:id/levels', () =>
        HttpResponse.json({ servers: [] }),
      ),
    );
  },
});

export const ServerRoles = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={SERVER_ACCESS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers());
  },
  play: showEditor('admin.servers.access.search'),
});

export const GiveRolesAccess = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={SERVER_ACCESS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers());
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.servers.access.grant') },
        { timeout: 5000 },
      ),
    );
  },
});

export const UserServers = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={USER_TOOLS} />,
  beforeEach: ({ msw }) => {
    msw.use(...userPageHandlers());
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.levels.toolsOf', { server: 'jira' }) },
        { timeout: 5000 },
      ),
    );
  },
});

export const ToolSettings = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={TOOL_SETTINGS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers());
  },
  play: showEditor('admin.servers.tools.search'),
});

export const ReadingClassConfirmation = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={TOOL_SETTINGS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers());
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'combobox',
        {
          name: text('admin.servers.tools.className', {
            title: 'Create a task',
          }),
        },
        { timeout: 5000 },
      ),
    );

    await userEvent.click(
      await screen.findByRole('option', {
        name: text('admin.servers.tools.class.reads'),
      }),
    );
  },
});

export const ToolChangeRefused = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={TOOL_SETTINGS} />,
  beforeEach: ({ msw }) => {
    msw.use(
      ...serverPageHandlers(),
      http.patch('/api/admin/mcp-servers/:name/tools/:tool', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'switch',
        {
          name: text('admin.servers.tools.availableName', {
            title: 'Create a task',
          }),
        },
        { timeout: 5000 },
      ),
    );
  },
});

export const NoToolsYet = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={TOOL_SETTINGS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers(jira({ tools: [] })));
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

export const NarrowToolSettings = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <WebShell path={TOOL_SETTINGS} />,
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers());
  },
});
