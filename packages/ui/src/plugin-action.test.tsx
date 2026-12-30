import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { feedViewOf } from '@overture-os/client';
import { feedMessages } from '@overture-os/client/testing';
import type { Confirmation, HistoryEntry } from '@overture-os/contracts';
import {
  confirmation,
  conversationView,
  fixtureTime,
  historyEntry,
} from '@overture-os/contracts/testing';
import { WaitingFrameContext } from './card-parts';
import { DecisionCard } from './features/chat/cards/decision/decision-card';
import { pluginActionTitle, pluginName } from './plugin-action';
import { render, screen, ShellServicesProvider } from './test-support';
import { ToolProgressRow } from './tool-progress-row';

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

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'];

/** The feed row of a pressed action with its result and the user's answer to its card. */
function renderRow(
  result: Partial<ToolResult>,
  resolution: Confirmation['resolution'] = null,
) {
  const view = conversationView({
    entries: [
      {
        seq: 1,
        kind: 'action_call',
        createdAt: fixtureTime(1),
        content: {
          source: 'button',
          call: { ...CALL, state: 'done', action: ACTION },
        },
      },
      historyEntry({
        kind: 'tool_result',
        seq: 2,
        content: { ...CALL, ...result },
      }),
    ],
    decisions:
      resolution === null
        ? []
        : [
            confirmation({
              ...CALL,
              decisionId: 'd1',
              agentId: 'root',
              action: ACTION,
              status: 'resolved',
              resolution,
              resolvedAt: fixtureTime(2),
            }),
          ],
  });
  const part = feedMessages(feedViewOf(view))
    .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
    .find((candidate) => candidate.type === 'tool-call');
  if (part === undefined) throw new Error('no tool call in the feed');
  render(
    <ToolProgressRow
      callId={part.toolCallId}
      toolName={part.toolName}
      args={part.args}
      argsText={part.argsText}
      result={part.result}
      artifact={part.artifact}
      approval={part.approval}
      createdAt={fixtureTime(1)}
      renderFile={() => null}
      sources={[]}
    />,
  );
}

describe("a plugin action's row", () => {
  // Catches: the row of a plugin that is gone reads by its technical name or loses its details.
  it('reads by the names the call carries and opens its arguments, decision and result', async () => {
    renderRow(
      { outcome: 'success', text: 'Added' },
      { approve: true, args: CALL.args, allowInConversation: true },
    );
    const row = screen.getByRole('button', { name: /^Add note: done/ });
    expect(row).toHaveTextContent('Old notes');
    expect(screen.queryByText(/plugin__/)).toBeNull();

    await userEvent.setup().click(row);
    expect(screen.getByRole('region', { name: 'Arguments' })).toHaveTextContent(
      'Check the gateway',
    );
    expect(
      screen.getByText('Decision: allowed in this conversation'),
    ).toBeVisible();
    expect(screen.getByRole('region', { name: 'Result' })).toHaveTextContent(
      'Added',
    );
  });

  // Catches: a refused action that hides why behind the general refusal or behind the closed details.
  it.each([
    { reason: 'plugin_off', text: 'The plugin “Old notes” is off' },
    { reason: 'desktop_required', text: 'Available in Desktop' },
    {
      reason: 'no_access',
      text: "You don't have permission for this action",
    },
    { reason: 'invalid_arguments', text: "The call's arguments are invalid" },
  ] as const)('a refusal by $reason names it', ({ reason, text }) => {
    renderRow({ outcome: 'refused', refusalReason: reason, text: null });
    expect(
      screen.getByRole('button', { name: /^Add note: refused/ }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(text)).toBeVisible();
  });
});

// Catches: an action's card with the technical name, or without «Allow in this conversation», which its call has no
// server to be told by.
it("a plugin action's card names the action and the plugin and takes the permission for the conversation", async () => {
  const onDecide = vi.fn().mockResolvedValue(undefined);
  render(
    <WaitingFrameContext.Provider
      value={{
        head: null,
        expanded: true,
        bodyId: 'body',
        fold: () => undefined,
      }}
    >
      <DecisionCard
        confirmation={confirmation({
          ...CALL,
          decisionId: 'd1',
          action: ACTION,
        })}
        byChat
        onDecide={onDecide}
      />
    </WaitingFrameContext.Provider>,
    { wrapper: ShellServicesProvider },
  );
  expect(
    screen.getByRole('group', { name: 'Decision needed: Add note' }),
  ).toHaveTextContent('Old notes');
  expect(screen.queryByText(/plugin__/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Allow in this conversation' }));
  expect(onDecide).toHaveBeenCalledWith({
    approve: true,
    allowInConversation: true,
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
