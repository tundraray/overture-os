import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import type { RecordSummary } from '@overture-os/contracts';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { LibraryCard } from '@ui/features/library/library-card';
import { CardGrid } from '@ui/features/library/record-card';
import { cliOnComputer } from '@ui/testing/computer';
import { Platform } from '../environments';
import { text } from '../testing/play';

import {
  AGENT,
  CLI_PLUGIN,
  DEEP_AGENT,
  FOLDER_PLUGIN,
  libraryHandler,
  LibraryParts,
  MY_PLUGIN,
  NO_MODEL_AGENT,
  OTHER_PLUGIN,
  PLUGIN_AGENT,
  SHARED_AGENT,
  SKILL,
  SYSTEM_AGENT,
} from './data';

const CLI_AGENT = recordSummary({
  id: fixtureId(33),
  name: 'claude_code:Claude Code',
  description: 'The Claude Code program on this computer',
  mine: false,
  author: null,
  plugin: { id: CLI_PLUGIN.id, name: 'claude_code', key: 'claude_code' },
  canEdit: false,
  canDelete: false,
});

function Cards({
  records,
  showSource = true,
}: {
  records: RecordSummary[];
  showSource?: boolean;
}) {
  return (
    <LibraryParts width="max-w-240">
      <div className="@container">
        <CardGrid>
          {records.map((record) => (
            <LibraryCard
              key={record.id}
              record={record}
              showSource={showSource}
            />
          ))}
        </CardGrid>
      </div>
    </LibraryParts>
  );
}

const meta = preview.meta({
  title: 'Blocks/Library/Library row',
  component: LibraryCard,
  args: { record: AGENT, showSource: true },
  parameters: {
    docs: {
      description: {
        component: [
          'One record in a grid of the library: an agent, a deep agent, a skill or a plugin. It says what the record is, where it is from, what it does and what the viewer lacks to run it, and opens the record’s page. A plugin’s card can turn the plugin on without opening it. Other records of Space use the same frame.',
          'Menu: one’s own record has "Use in chat", "Open", "Add to plugin" (only while the viewer leads a plugin), "Copy to yourself" and "Delete"; a deep agent of one’s own also "Refine in chat", unavailable while others have access. A record from a plugin or without an owner has "Use in chat", "Open" and "Copy to yourself"; an administrator also gets "Open in panel". A plugin has "Open" and, for who may delete it, "Delete plugin". "Use in chat" is absent where the record cannot start for the viewer. A skill’s "Use in chat" puts the skill into the message field and starts nothing.',
          'Text: the description is the author’s own and is not translated; at most three lines. Notes and the composition name systems by their display names, three of them and "and N more".',
          'Keyboard and screen reader: the grid is a list, a card is an item. The name is a link; Tab goes to the name, the menu and the switch, and a click on the card’s background is for mouse and touch only. The kind of the record is said in words before the description, the icon is decorative. The menu button is "Actions: {name}", the switch is "Plugin “{name}”" and carries its position in aria-checked. Every note is a word with an icon, never colour alone. A refused copy or switch is an alert inside the card.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Mine = meta.story({
  render: () => (
    <Cards records={[AGENT, SKILL, DEEP_AGENT]} showSource={false} />
  ),
});

export const FromOthers = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[SHARED_AGENT, PLUGIN_AGENT, SYSTEM_AGENT]} />,
});

export const MissingSystemsAndModel = meta.story({
  render: () => <Cards records={[NO_MODEL_AGENT, SHARED_AGENT]} />,
});

export const Plugins = meta.story({
  render: () => <Cards records={[MY_PLUGIN, OTHER_PLUGIN, FOLDER_PLUGIN]} />,
});

export const MenuOpen = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[DEEP_AGENT]} showSource={false} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('library.row.actions', { name: 'Payment research' }),
      }),
    );
  },
});

export const CopyRefused = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[SYSTEM_AGENT]} />,
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${SYSTEM_AGENT.id}`, () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('library.row.actions', { name: 'Release notes' }),
      }),
    );

    await userEvent.click(
      await screen.findByRole('menuitem', { name: text('library.row.copy') }),
    );
  },
});

export const SwitchRefused = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[OTHER_PLUGIN]} />,
  beforeEach: ({ msw }) => {
    msw.use(
      http.put(`/api/library/${OTHER_PLUGIN.id}/enabled`, () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('switch'));
  },
});

export const TurnOffWithTasks = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[MY_PLUGIN]} />,
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/tracker/tasks', () =>
        HttpResponse.json([
          {
            id: fixtureId(40),
            title: 'Morning check of alerts',
            state: 'in_progress',
            when: null,
            nextRunAt: '2027-01-02T08:00:00.000Z',
            paused: false,
            agent: {
              id: PLUGIN_AGENT.id,
              kind: 'agent',
              name: PLUGIN_AGENT.name,
            },
            conversation: null,
            unread: false,
            lastRefusal: null,
          },
        ]),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('switch'));
  },
});

export const CliAgentInBrowser = meta.story({
  tags: ['!autodocs'],
  render: () => <Cards records={[CLI_AGENT]} />,
});

export const CliChecking = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <Platform cliOnComputer={cliOnComputer({ status: 'checking' })}>
      <Cards records={[CLI_PLUGIN, CLI_AGENT]} />
    </Platform>
  ),
});

export const CliNotReady = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <Platform
      cliOnComputer={cliOnComputer({ status: 'sign_in', version: '2.1.0' })}
    >
      <Cards records={[CLI_PLUGIN, CLI_AGENT]} />
    </Platform>
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Cards records={[NO_MODEL_AGENT, MY_PLUGIN]} />,
});
