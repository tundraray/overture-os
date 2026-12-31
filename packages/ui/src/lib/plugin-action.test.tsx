import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { feedViewOf } from '@overture-os/client';
import { feedMessages } from '@overture-os/client/testing';
import type { HistoryEntry } from '@overture-os/contracts';
import {
  conversationView,
  fixtureTime,
  historyEntry,
} from '@overture-os/contracts/testing';

import { ToolBlock } from '../features/chat/thread/tool-block';
import { render, screen, ShellServicesProvider } from '../test-support';

import { pluginActionTitle, pluginName } from './plugin-action';

// The row reads only the message time and the message's parts from the assistant-ui store.
vi.mock('@assistant-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@assistant-ui/react')>();
  return {
    ...actual,
    useAuiState: <T,>(
      select: (state: {
        message: { createdAt: Date; parts: readonly unknown[] };
      }) => T,
    ): T =>
      select({
        message: { createdAt: new Date('2026-10-28T10:00:00.000Z'), parts: [] },
      }),
  };
});

/** An action whose title and plugin the catalogue lacks: a plugin that is no longer shipped. */
const ACTION = {
  plugin: { key: 'old_notes', name: 'Old notes' },
  title: 'Add note',
};

const CALL = {
  callId: 'c1',
  tool: 'plugin__old_notes__add_note',
  server: null,
  args: { text: 'Check the gateway' },
};

/** A call of the shipped plugin that works in the project's folder. */
const folderCall = (action: string, args: Record<string, unknown>) => ({
  callId: 'c1',
  tool: `plugin__project_folder__${action}`,
  server: null,
  args,
});

const FOLDER_ACTION = {
  plugin: { key: 'project_folder', name: 'Project folder' },
  title: 'Action',
};

const WRITE = folderCall('write_file', {
  path: 'totals.csv',
  replace: 'Sales,1200',
  text: 'Sales,1340',
});

const RUN = folderCall('run_program', { command: 'python report.py' });

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'];

/** The feed row of an action with its result. */
function renderRow(
  result: Partial<ToolResult>,
  called: { call: typeof CALL | typeof WRITE; action: typeof ACTION } = {
    call: CALL,
    action: ACTION,
  },
) {
  const { call, action } = called;

  const view = conversationView({
    entries: [
      {
        seq: 1,
        kind: 'action_call',
        createdAt: fixtureTime(1),
        content: { call: { ...call, state: 'done', action } },
      },
      historyEntry({
        kind: 'tool_result',
        seq: 2,
        content: { ...call, ...result },
      }),
    ],
  });

  const part = feedMessages(feedViewOf(view))
    .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
    .find((candidate) => candidate.type === 'tool-call');

  if (part === undefined) throw new Error('no tool call in the feed');

  render(
    <ToolBlock
      callId={part.toolCallId}
      toolName={part.toolName}
      args={part.args}
      argsText={part.argsText}
      result={part.result}
      artifact={part.artifact}
      approval={part.approval}
    />,
    { wrapper: ShellServicesProvider },
  );
}

describe("a plugin action's row", () => {
  // Catches: the row of a plugin that is gone reads by its technical name or loses its details.
  it('reads by the names the call carries and opens its arguments and result', async () => {
    renderRow({ outcome: 'success', text: 'Added' });
    const row = screen.getByRole('button', { name: /^Add note: done/ });
    expect(row).toHaveTextContent('Old notes');
    expect(screen.queryByText(/plugin__/)).toBeNull();

    await userEvent.setup().click(row);

    expect(screen.getByRole('region', { name: 'Arguments' })).toHaveTextContent(
      'Check the gateway',
    );

    expect(screen.getByRole('region', { name: 'Result' })).toHaveTextContent(
      'Added',
    );
  });

  // Catches: a refused action that hides why behind the general refusal or behind the closed details.
  it.each([
    { reason: 'plugin_off', text: 'The plugin “Old notes” is off' },
    { reason: 'invalid_arguments', text: "The call's arguments are invalid" },
  ] as const)('a refusal by $reason names it', ({ reason, text }) => {
    renderRow({
      outcome: 'refused',
      refusalReason: reason,
      text: null,
    });

    expect(
      screen.getByRole('button', { name: /^Add note: refused/ }),
    ).toHaveAttribute('aria-expanded', 'false');

    expect(screen.getByText(text)).toBeVisible();
  });

  // Catches: a program that may have left changes behind reads as a plain stop, or its lost outcome points at an
  // external system.
  it.each([
    {
      result: { outcome: 'interrupted', interruption: 'stopped' },
      text: 'The program was stopped. Some changes may remain: check the folder.',
    },
    {
      result: { outcome: 'tool_error', interruption: 'timed_out' },
      text: 'The program was stopped: its run time ran out. The output up to that point is kept.',
    },
    {
      result: { outcome: 'unknown' },
      text: 'The connection to the computer was lost. The action may have run: check the folder before you repeat it.',
    },
  ] as const)(
    '$result.outcome on the computer says why',
    ({ result, text }) => {
      renderRow(
        { ...result, text: null },
        {
          call: RUN,
          action: FOLDER_ACTION,
        },
      );

      expect(screen.getByText(text)).toBeVisible();
    },
  );

  // Catches: a failed program without its output, a JSON file read as a tool's fields, found files as raw JSON.
  it.each([
    {
      name: 'a failed program',
      call: RUN,
      result: {
        outcome: 'tool_error',
        text: '{"exitCode":2,"output":"No such file"}',
      },
      shown: { Result: 'Exit code2', 'Program output': 'No such file' },
    },
    {
      name: 'a read file',
      call: folderCall('read_file', { path: 'a.json' }),
      result: { outcome: 'success', text: '{"a":1}' },
      shown: { Result: '{"a":1}' },
    },
    {
      name: 'found lines',
      call: folderCall('find_files', { pattern: '**/*', text: 'Sales' }),
      result: {
        outcome: 'success',
        text: '{"files":[{"path":"a.csv","match":{"line":3,"text":"Sales,1"}},{"path":"b.csv"}],"incomplete":false}',
      },
      shown: { Result: 'a.csv:3: Sales,1 b.csv' },
    },
    {
      name: 'a changed file',
      call: WRITE,
      result: {
        outcome: 'success',
        text: '{"path":"totals.csv","change":"modified"}',
      },
      shown: { 'totals.csv': '−Removed: Sales,1200+Added: Sales,1340' },
    },
  ] as const)('$name opens as what it is', async ({ call, result, shown }) => {
    renderRow(result, { call, action: FOLDER_ACTION });
    await userEvent.setup().click(screen.getByRole('button'));

    for (const [name, text] of Object.entries(shown)) {
      expect(screen.getByRole('region', { name })).toHaveTextContent(text);
    }
  });
});

// Catches: a translated action shown by its recorded English title.
it('the catalogue names an action and a plugin before the recorded names', () => {
  const tools = {
    plugin__project_folder__add_note: { title: 'Добавить заметку', args: {} },
  };

  expect(
    pluginActionTitle(tools, {
      pluginKey: 'project_folder',
      action: 'add_note',
      title: 'Add note',
    }),
  ).toBe('Добавить заметку');

  expect(
    pluginName(
      { project_folder: 'Папка проекта' },
      { key: 'project_folder', name: 'Project folder' },
    ),
  ).toBe('Папка проекта');
});
