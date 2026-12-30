import userEvent from '@testing-library/user-event';
import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  type AgentPageView,
  type DecisionRequest,
  type HistoryEntry,
} from '@overture-os/contracts';
import { createFeedStore, type ThreadsApiClient } from '@overture-os/client';
import {
  agentPageView,
  confirmation,
  historyEntry,
} from '@overture-os/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { createAnnouncerStore } from '../../../announcer-store';
import { WaitingFrameContext } from '../../../card-parts';
import {
  ShellActionsContext,
  type ShellActions,
} from '../../../lib/shell/shell-actions';
import { useShellServices } from '../../../lib/shell/shell-services';
import { render, screen, ShellServicesProvider } from '../../../test-support';
import { TooltipProvider } from '../../../tooltip';
import { QuestionCard } from '../cards/question-card';
import {
  FeedProvider,
  FeedRuntimeProvider,
  useFeed,
} from '../feed/feed-context';
import { useFeedRuntime } from '../feed/use-feed-runtime';
import { Thread } from '../thread/thread.aui';
import { CliPermissionCard } from './cli-cards';

const CLI: NonNullable<AgentPageView['cli']> = {
  executor: 'claude_code',
  placeId: 'p1',
  model: null,
  effort: null,
  costUsd: null,
  offline: false,
  closed: null,
};

/** Draws `children` in the feed of a work Claude Code does. */
async function renderInFeed(
  children: ReactNode,
  page: Partial<Pick<AgentPageView, 'entries' | 'decisions'>> = {},
  newChat = vi.fn(),
) {
  const feed = createFeedStore({
    source: { kind: 'agent', agentId: 'a1' },
    // The only call here: the read of the view.
    api: {
      getAgentPage: () => Promise.resolve(agentPageView({ ...page, cli: CLI })),
    } as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  await feed.load();
  render(
    <ShellServicesProvider>
      <ShellActionsContext.Provider
        value={{ newChat } as unknown as ShellActions}
      >
        <TooltipProvider>
          <FeedProvider feed={feed}>{children}</FeedProvider>
        </TooltipProvider>
      </ShellActionsContext.Provider>
    </ShellServicesProvider>,
  );
}

/** The thread over the feed's own runtime, as a sub-agent's chat draws it. */
function LiveThread() {
  const { feedWidgets } = useShellServices().slots;
  const runtime = useFeedRuntime(useFeed(), feedWidgets.tools);
  return (
    <FeedRuntimeProvider runtime={runtime}>
      <Thread />
    </FeedRuntimeProvider>
  );
}

const renderFeed = (entries: HistoryEntry[], newChat?: () => void) =>
  renderInFeed(
    <LiveThread />,
    { entries: [historyEntry({ kind: 'task', seq: 1 }), ...entries] },
    vi.fn(newChat),
  );

type Result = Partial<
  Extract<HistoryEntry, { kind: 'tool_result' }>['content']
>;

/** The entries of one call with its result. */
const callOf = (tool: string, args: unknown, result: Result) => {
  const call = { callId: 'c1', tool, server: null, args };
  return [
    historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: { text: '', toolCalls: [{ ...call, state: 'done' }] },
    }),
    historyEntry({
      kind: 'tool_result',
      seq: 3,
      content: { ...call, text: null, ...result },
    }),
  ];
};

describe('the row of a CLI call', () => {
  // Catches: the output of a failed command hidden with its failure, or a cut output that reads as the whole one.
  it('shows a failed command with its exit code and the cut output', async () => {
    await renderFeed(
      callOf(
        'cli_command',
        { command: 'npm test' },
        { outcome: 'tool_error', text: '2 failed', exitCode: 1, cut: true },
      ),
    );
    const user = userEvent.setup();
    const row = await screen.findByRole('button', {
      name: /^Command: npm test, tool error/,
    });
    await user.click(row);
    expect(screen.getByRole('region', { name: 'Result' })).toHaveTextContent(
      'Exit code1',
    );
    expect(screen.getByText('2 failed')).toBeVisible();
    expect(
      screen.getByText('The output is cut: only the last part is shown.'),
    ).toBeVisible();
  });

  // Catches: a command of the other CLI, or one hidden in the folded details.
  it('says at once how to sign in to an MCP server', async () => {
    await renderFeed(
      callOf(
        'cli_notice',
        { kind: 'mcp_sign_in', server: 'jira' },
        { outcome: 'success' },
      ),
    );
    expect(await screen.findByText('claude mcp login jira')).toBeVisible();
  });
});

describe('the failed turn of a CLI', () => {
  // Catches: a retry that would run the work on the user's computer again, or a dead end without the way out.
  it('offers a new chat and no retry when the session is gone', async () => {
    const newChat = vi.fn();
    await renderFeed(
      [
        historyEntry({
          kind: 'event',
          seq: 2,
          content: {
            event: 'failed',
            reason: 'cli_session_missing',
            model: null,
          },
        }),
      ],
      newChat,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The Claude Code session is unavailable and can't be continued.",
    );
    expect(screen.queryByRole('button', { name: /again|retry/i })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'New chat' }));
    expect(newChat).toHaveBeenCalledOnce();
  });
});

const openCard = (card: ReactNode) => (
  <WaitingFrameContext.Provider
    value={{
      head: null,
      expanded: true,
      bodyId: 'body',
      fold: () => undefined,
    }}
  >
    {card}
  </WaitingFrameContext.Provider>
);

const permission = (
  session: 'none' | 'same' | 'all_edits',
  overrides: { otherDesktop?: true } = {},
) =>
  confirmation({
    decisionId: 'd1',
    kind: AGENTS_CLI_PERMISSION_CONFIRMATION,
    tool: 'cli_edit',
    server: null,
    args: {
      files: [{ path: 'q.sql', change: 'update', diff: '@@ -1 +1 @@\n-a\n+b' }],
    },
    content: { subject: 'edit', target: 'q.sql', session },
    ...overrides,
  });

/** What a card sends when its buttons are pressed in the order given. */
async function decisionsOf(
  card: (onDecide: (decision: DecisionRequest) => Promise<void>) => ReactNode,
  act: (user: ReturnType<typeof userEvent.setup>) => Promise<void>,
) {
  const sent: DecisionRequest[] = [];
  await renderInFeed(
    openCard(
      card((decision) => {
        sent.push(decision);
        return Promise.resolve();
      }),
    ),
  );
  await act(userEvent.setup());
  return sent;
}

describe('the cards of a CLI', () => {
  // Catches: a permission until the reply ends sent as a single one, or one that does not say it covers every edit.
  it('allows until the reply ends and says it covers every edit', async () => {
    const sent = await decisionsOf(
      (onDecide) => (
        <CliPermissionCard
          confirmation={permission('all_edits')}
          byChat={false}
          onDecide={onDecide}
        />
      ),
      async (user) => {
        expect(
          screen.getByText(
            'Allowing until the reply ends covers all file edits and file commands such as rm and mkdir.',
          ),
        ).toBeVisible();
        await user.click(
          screen.getByRole('button', { name: 'Allow until the reply ends' }),
        );
      },
    );
    expect(sent).toEqual([{ approve: true, forSession: true }]);
  });

  // Catches: a permission the program does not offer, which the server refuses.
  it('offers a single permission when the program has no other', async () => {
    await decisionsOf(
      (onDecide) => (
        <CliPermissionCard
          confirmation={permission('none')}
          byChat={false}
          onDecide={onDecide}
        />
      ),
      () => Promise.resolve(),
    );
    expect(
      screen.queryByRole('button', { name: 'Allow until the reply ends' }),
    ).toBeNull();
  });

  // Catches: a question of another computer answered here by a key or by "Skip".
  it('only reads a question that belongs to another computer', async () => {
    const question = confirmation({
      decisionId: 'd1',
      kind: AGENTS_QUESTION_CONFIRMATION,
      tool: 'cli_question',
      server: null,
      otherDesktop: true,
      args: {},
      content: {
        steps: [
          {
            kind: 'choice',
            id: 's1',
            header: 'Base',
            question: 'Which base?',
            options: [{ label: 'Test' }, { label: 'Staging' }],
          },
        ],
      },
    });
    const sent = await decisionsOf(
      (onDecide) => (
        <QuestionCard
          confirmation={question}
          byChat={false}
          onDecide={onDecide}
        />
      ),
      async (user) => {
        await user.click(screen.getByRole('radio', { name: /Test/ }));
        await user.keyboard('{Enter}');
        await user.click(screen.getByRole('button', { name: 'Skip' }));
      },
    );
    expect(sent).toEqual([]);
    expect(
      screen.getByRole('button', { name: 'Skip' }),
    ).toHaveAccessibleDescription(
      'This call belongs to another computer. Answer it there.',
    );
  });
});
