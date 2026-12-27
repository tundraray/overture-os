import type { ComponentProps } from 'react';
import { EDIT_RECORD_TOOL, PROPOSE_STEPS_TOOL } from '@overture-os/contracts';
import { render, screen, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import type { ToolCallArtifact } from '@/features/chat/feed/to-feed';
import { ShellServicesProvider } from '@/test/shell-services';

const store = vi.hoisted(() => ({ parts: [] as readonly unknown[] }));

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
        message: {
          createdAt: new Date('2026-11-16T10:00:00.000Z'),
          parts: store.parts,
        },
      }),
  };
});

const AUTH_REQUIRED: ToolCallArtifact = {
  state: 'done',
  outcome: 'auth_required',
  server: 'backoffice',
  stepSeq: 4,
  refusalReason: null,
  output: null,
  startedAt: '2026-11-16T10:00:00.000Z',
  finishedAt: '2026-11-16T10:00:01.000Z',
};

describe('ToolFallback', () => {
  // AC-14.5 (web), UXRD RF-01 «The token did not refresh», MC-10.
  it('an auth_required call shows «sign-in needed», the MC-10 line with a link to /account and no result block', async () => {
    const user = userEvent.setup();
    const props: ComponentProps<typeof ToolFallback> = {
      type: 'tool-call',
      toolCallId: 'c1',
      toolName: 'search_issues',
      args: { query: '5xx' },
      argsText: '{"query":"5xx"}',
      result: 'Unauthorized',
      isError: true,
      artifact: AUTH_REQUIRED,
      status: { type: 'complete' },
      addResult: vi.fn(),
      resume: vi.fn(),
      respondToApproval: vi.fn<() => Promise<void>>(),
    };
    render(<ToolFallback {...props} />, { wrapper: ShellServicesProvider });

    const trigger = screen.getByRole('button', {
      name: /^search_issues: sign-in needed/,
    });
    // The line is visible while the block is still collapsed.
    const line = screen.getByText(
      (_, element) =>
        element?.tagName === 'P' &&
        element.textContent ===
          'Connect your backoffice account in “My access”',
    );
    expect(
      within(line).getByRole('link', { name: 'My access' }),
    ).toHaveAttribute('href', '/account');

    await user.click(trigger);
    expect(
      screen.getByRole('region', { name: 'Arguments' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Result' })).toBeNull();
  });

  // UC-3, IM-03 (server AC-03.2): a schedule's run refused a change no one could confirm — MC-2, never the
  // general refusal and never a record tool's «Not saved:».
  it.each([
    { toolName: 'send_email', server: 'gmail' },
    { toolName: EDIT_RECORD_TOOL, server: null },
  ])(
    'an unattended refusal of $toolName shows the MC-2 line',
    ({ toolName, server }) => {
      const props: ComponentProps<typeof ToolFallback> = {
        type: 'tool-call',
        toolCallId: 'c2',
        toolName,
        args: {},
        argsText: '{}',
        result: 'The schedule may not change this without a confirmation.',
        isError: true,
        artifact: {
          ...AUTH_REQUIRED,
          outcome: 'refused',
          server,
          refusalReason: 'unattended',
        },
        status: { type: 'complete' },
        addResult: vi.fn(),
        resume: vi.fn(),
        respondToApproval: vi.fn<() => Promise<void>>(),
      };
      render(<ToolFallback {...props} />, { wrapper: ShellServicesProvider });

      expect(
        screen.getByText(
          "The schedule isn't allowed to do this — there was no one to approve it",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Not saved:/)).toBeNull();
      expect(screen.queryByText('The platform refused the call')).toBeNull();
    },
  );

  // Only a successful `propose_steps` reads «approved», other tools stay «done»; a card taken away unanswered does
  // not hide the outcome its call ended with, and without one reads «no answer».
  it.each<
    Pick<ToolCallArtifact, 'outcome' | 'server'> &
      Pick<ComponentProps<typeof ToolFallback>, 'toolName' | 'approval'> & {
        trigger: RegExp;
      }
  >([
    {
      toolName: PROPOSE_STEPS_TOOL,
      outcome: 'success',
      server: null,
      trigger: /^Proposed steps: approved/,
    },
    {
      toolName: 'notepad_list',
      outcome: 'success',
      server: null,
      trigger: /^Notepad documents: done/,
    },
    {
      toolName: 'search_issues',
      outcome: 'auth_required',
      server: 'backoffice',
      approval: { id: 'd1', resolution: 'cancelled' },
      trigger: /^search_issues: sign-in needed/,
    },
    {
      toolName: 'create_issue',
      outcome: 'unknown',
      server: 'backoffice',
      approval: { id: 'd1', resolution: 'cancelled' },
      trigger: /^create_issue: outcome unknown/,
    },
    {
      toolName: 'create_issue',
      outcome: null,
      server: 'backoffice',
      approval: { id: 'd1', resolution: 'cancelled' },
      trigger: /^create_issue: no answer/,
    },
  ])(
    'a $toolName call that ended $outcome reads its outcome word',
    async ({ toolName, outcome, server, approval, trigger }) => {
      const result = 'The user approved these steps.';
      const props: ComponentProps<typeof ToolFallback> = {
        type: 'tool-call',
        toolCallId: 'c3',
        toolName,
        args: { steps: ['Create the task'] },
        argsText: '{"steps":["Create the task"]}',
        result,
        isError: false,
        artifact: { ...AUTH_REQUIRED, outcome, server },
        ...(approval === undefined ? {} : { approval }),
        status: { type: 'complete' },
        addResult: vi.fn(),
        resume: vi.fn(),
        respondToApproval: vi.fn<() => Promise<void>>(),
      };
      render(<ToolFallback {...props} />, { wrapper: ShellServicesProvider });

      const button = screen.getByRole('button', { name: trigger });
      expect(button).toBeInTheDocument();
      if (outcome === 'unknown') {
        expect(
          screen.getByText(/Check the external system before trying again/),
        ).toBeVisible();
        await userEvent.setup().click(button);
        expect(screen.getByRole('region', { name: 'Arguments' })).toBeVisible();
        expect(screen.queryByRole('region', { name: 'Result' })).toBeNull();
        expect(screen.queryByText(result)).toBeNull();
      }
    },
  );

  // chat-aui-model AC-06.1, AC-06.2 (TL-07, MC-5): the collapsed row names the number of the call's own sources; the
  // open row shows their chips as the first block of its details.
  it.each([
    {
      name: 'a call with two sources',
      sources: 2,
      trigger: /^search: done, .+, 2 sources$/,
      firstBlock: 'Sources',
    },
    {
      name: 'a call without sources',
      sources: 0,
      trigger: /^search: done(?!.*source)/,
      firstBlock: 'Arguments',
    },
  ])('$name', async ({ sources, trigger: name, firstBlock }) => {
    const user = userEvent.setup();
    const source = (callId: string, number: number) => ({
      type: 'source',
      id: `${callId}:${number}`,
      url: `https://wiki.test/${number}`,
      title: `Runbook ${number}`,
      callId,
      number,
    });
    store.parts = [
      ...Array.from({ length: sources }, (_, index) => source('c4', index + 1)),
      source('other', 9),
    ];
    render(
      <ToolFallback
        type="tool-call"
        toolCallId="c4"
        toolName="search"
        args={{ q: 'runbook' }}
        argsText={'{"q":"runbook"}'}
        result="found"
        isError={false}
        artifact={{ ...AUTH_REQUIRED, outcome: 'success', server: 'wiki' }}
        status={{ type: 'complete' }}
        addResult={vi.fn()}
        resume={vi.fn()}
        respondToApproval={vi.fn<() => Promise<void>>()}
      />,
      { wrapper: ShellServicesProvider },
    );

    const trigger = screen.getByRole('button', { name });
    expect(screen.queryByRole('region', { name: 'Sources' })).toBeNull();

    await user.click(trigger);
    const regions = screen
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-label'));
    expect(regions[0]).toBe(firstBlock);
    expect(screen.queryByRole('link', { name: /Runbook 9/ })).toBeNull();
  });
});
