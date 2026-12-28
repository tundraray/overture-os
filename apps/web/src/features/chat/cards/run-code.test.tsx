import type { ComponentProps, ReactElement } from 'react';
import { render, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import type { ThreadMessageLike } from '@assistant-ui/react';
import { describe, expect, it, vi } from 'vitest';
import { DecisionCard } from '@/features/chat/cards/decision/decision-card';
import { WaitingFrameContext, type WaitingCardProps } from '@overture-os/ui';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { feedViewOf } from '@/features/chat/feed/to-feed';
import { feedMessages } from '@/test/feed-messages';
import { fixtureTime, historyEntry } from '@overture-os/contracts/testing';
import { confirmation, conversationView } from '@/test/fixtures';
import { ShellServicesProvider } from '@/test/shell-services';

// The block reads only the message time and the message's parts from the assistant-ui store.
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

type LikePart = Exclude<ThreadMessageLike['content'], string>[number];
type ToolCallLikePart = Extract<LikePart, { type: 'tool-call' }>;

const SCRIPT = [
  'const top = await readResult("r9");',
  'for (const [service] of top.slice(0, 3)) {',
  '  await mcp__backoffice__create_incident_note({ title: `5xx growth in ${service}` });',
  '}',
  'return "notes created: 3";',
].join('\n');
const READ_ARGS = {
  description: 'Counting 5xx errors by service',
  class: 'read',
  script: SCRIPT,
};
const WRITE_ARGS = {
  description: 'Creating incident notes',
  class: 'write',
  script: SCRIPT,
};
/** The platform's order (KD-10): an alphabetical sort would move `count` above `search_logs`. */
const CAN_CALL = [
  { name: 'mcp__backoffice__create_incident_note', changes: true },
  { name: 'mcp__logs__search_logs', changes: false },
  { name: 'mcp__logs__count', changes: false },
];

/** The feed of a conversation with a successful run that printed and a failed run. */
function feed(): ThreadMessageLike[] {
  const view = conversationView({
    entries: [
      historyEntry({
        kind: 'model_answer',
        seq: 1,
        content: {
          text: '',
          toolCalls: [
            {
              callId: 'ok',
              tool: 'run_code',
              server: null,
              args: READ_ARGS,
              state: 'done',
            },
            {
              callId: 'bad',
              tool: 'run_code',
              server: null,
              args: READ_ARGS,
              state: 'done',
            },
          ],
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: 2,
        content: {
          callId: 'ok',
          tool: 'run_code',
          server: null,
          args: READ_ARGS,
          outcome: 'success',
          text: 'notes created: 3',
          output: 'api: 12\nbilling: 7',
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: 3,
        content: {
          callId: 'bad',
          tool: 'run_code',
          server: null,
          args: READ_ARGS,
          outcome: 'tool_error',
          text: 'SyntaxError: Unexpected token',
          output: null,
        },
      }),
    ],
  });
  return feedMessages(feedViewOf(view));
}

/** The open request of a `write` run, asked by the conversation's root. */
function writeRequest(
  overrides: Partial<WaitingCardProps['confirmation']>,
): WaitingCardProps['confirmation'] {
  return confirmation({
    decisionId: 'd-run',
    agentId: 'root',
    tool: 'run_code',
    server: null,
    args: WRITE_ARGS,
    createdAt: fixtureTime(4),
    ...overrides,
  });
}

const partsOf = (messages: ThreadMessageLike[]): LikePart[] =>
  messages.flatMap((message) =>
    typeof message.content === 'string' ? [] : message.content,
  );

function renderBlock(messages: ThreadMessageLike[], callId: string) {
  const part = partsOf(messages).find(
    (candidate): candidate is ToolCallLikePart =>
      candidate.type === 'tool-call' && candidate.toolCallId === callId,
  );
  if (part === undefined)
    throw new Error(`no tool-call part ${callId} in the feed`);
  const props: ComponentProps<typeof ToolFallback> = {
    type: 'tool-call',
    toolCallId: callId,
    toolName: part.toolName,
    args: part.args ?? {},
    argsText: part.argsText ?? '',
    result: part.result,
    isError: part.isError,
    artifact: part.artifact,
    status: { type: 'complete' },
    addResult: vi.fn(),
    resume: vi.fn(),
    respondToApproval: vi.fn<() => Promise<void>>(),
  };
  return within(
    render(<ToolFallback {...props} />, { wrapper: ShellServicesProvider })
      .container,
  );
}

/** A card as the open card of the waiting stack shows it. */
const inStack = (card: ReactElement) => (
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

function renderCard(request: WaitingCardProps['confirmation']) {
  const onDecide = vi.fn<WaitingCardProps['onDecide']>();
  return within(
    render(
      inStack(
        <DecisionCard confirmation={request} byChat onDecide={onDecide} />,
      ),
      { wrapper: ShellServicesProvider },
    ).container,
  );
}

/** The lines of the opened script block, without their numbers. */
const scriptLines = (block: HTMLElement): string[] =>
  Array.from(
    block.querySelectorAll(':scope > div > span:last-child'),
    (line) => line.textContent ?? '',
  );

const canCallItems = (view: ReturnType<typeof within>): string[] =>
  within(view.getByRole('list', { name: 'Can call' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');

describe('run_code in the web (UC-5)', () => {
  // AC-05.2, AC-08.1, UXRD KD-1–KD-7, MC-1–MC-9.
  it('a code run shows its description, class in words, collapsed script, output and the "Can call" list', async () => {
    const user = userEvent.setup();
    const messages = feed();

    // Successful run: the description on the second header line, the rows in KD-2 order, the script
    // collapsed, then its end and «Script output».
    const ok = renderBlock(messages, 'ok');
    const okTrigger = ok.getByRole('button', {
      name: /^Run code: Counting 5xx errors by service, done/,
    });
    expect(okTrigger).toHaveTextContent('Counting 5xx errors by service');
    await user.click(okTrigger);
    const okArgs = ok.getByRole('region', { name: 'Arguments' });
    expect(
      within(okArgs)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Description', 'Run type', 'Script']);
    expect(within(okArgs).getByText('read-only')).toBeInTheDocument();
    expect(
      within(okArgs).getByRole('button', { name: 'Show script' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(ok.queryByRole('region', { name: 'Script' })).toBeNull();
    expect(ok.getByRole('region', { name: 'Result' })).toHaveTextContent(
      'notes created: 3',
    );
    expect(ok.getByRole('region', { name: 'Script output' }).textContent).toBe(
      'api: 12\nbilling: 7',
    );

    // Failed run: only the outcome, neither result nor output.
    const bad = renderBlock(messages, 'bad');
    await user.click(
      bad.getByRole('button', {
        name: /^Run code: Counting 5xx errors by service, tool error/,
      }),
    );
    expect(bad.getByRole('region', { name: 'Arguments' })).toBeInTheDocument();
    expect(bad.queryByRole('region', { name: 'Result' })).toBeNull();
    expect(bad.queryByRole('region', { name: 'Script output' })).toBeNull();

    // Open `write` request: MC-1 alone, the class in words, the script collapsed and opening as it went
    // to the tool, the list in the given order with MC-8, right above the actions.
    const card = renderCard(writeRequest({ content: { canCall: CAN_CALL } }));
    const group = card.getByRole('group', {
      name: 'Decision needed: Run code',
    });
    expect(within(group).queryByText(/run_code/)).toBeNull();
    expect(
      within(group).getByText('writing: can change data in external systems'),
    ).toBeInTheDocument();
    const toggle = within(group).getByRole('button', {
      name: 'Show script',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(group).queryByRole('region', { name: 'Script' })).toBeNull();
    await user.click(toggle);
    expect(
      scriptLines(within(group).getByRole('region', { name: 'Script' })),
    ).toEqual(SCRIPT.split('\n'));

    expect(within(group).getByText('Can call')).toBeInTheDocument();
    expect(canCallItems(within(group))).toEqual([
      'mcp__backoffice__create_incident_note — changes',
      'mcp__logs__search_logs — reads',
      'mcp__logs__count — reads',
    ]);
    expect(
      within(group).getByText(
        "Listed by the platform from the script: the run won't call any other tools",
      ),
    ).toBeInTheDocument();
    const list = within(group).getByRole('list', { name: 'Can call' });
    const approve = within(group).getByRole('button', { name: 'Approve' });
    expect(
      list.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  // A skill's script may be another user's: its code is in the request's content, not in the call's arguments.
  it("a saved script's card shows its description and its code", async () => {
    const user = userEvent.setup();
    const card = renderCard(
      writeRequest({
        tool: 'script__a1b2c3_note',
        args: {},
        content: {
          canCall: [],
          script: { description: 'Creates incident notes', code: SCRIPT },
        },
      }),
    );

    expect(card.getByText('Creates incident notes')).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Show script' }));
    expect(scriptLines(card.getByRole('region', { name: 'Script' }))).toEqual(
      SCRIPT.split('\n'),
    );
  });

  // MC-9, DC-16: an empty list reads MC-9, foreign content gives none.
  it.each([
    {
      name: 'a run naming no tool reads MC-9',
      overrides: { content: { canCall: [] } },
      none: true,
    },
    {
      name: 'content outside the contract shows no list',
      overrides: { content: { tools: [] } },
      none: false,
    },
  ])('$name', ({ overrides, none }) => {
    const card = renderCard(writeRequest(overrides));

    expect(card.queryByRole('list', { name: 'Can call' })).toBeNull();
    expect(
      card.queryByText("No tools: the run won't reach any external systems") !==
        null,
    ).toBe(none);
    expect(card.queryByText('Can call') !== null).toBe(none);
  });
});
