import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ToolCallArtifact } from '@overture-os/client';

import {
  render,
  screen,
  ShellServicesProvider,
  within,
} from '../../../test-support';

import { ToolFallback } from './tool-fallback.aui';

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
  it('an auth_required call shows «sign-in needed», a line with a link to /account and no result block', async () => {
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

  it.each([{ toolName: 'send_email', server: 'gmail' }])(
    'an unattended refusal of $toolName shows the refusal line',
    ({ toolName, server }) => {
      const props: ComponentProps<typeof ToolFallback> = {
        type: 'tool-call',
        toolCallId: 'c2',
        toolName,
        args: {},
        argsText: '{}',
        result: 'The task may not change this without a confirmation.',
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
          "The task isn't allowed to do this — there was no one to approve it",
        ),
      ).toBeInTheDocument();

      expect(screen.queryByText(/Not saved:/)).toBeNull();
      expect(screen.queryByText('The platform refused the call')).toBeNull();
    },
  );

  // A card taken away unanswered does
  // not hide the outcome its call ended with, and without one reads «no answer».
  it.each<
    Pick<ToolCallArtifact, 'outcome' | 'server'> &
      Pick<ComponentProps<typeof ToolFallback>, 'toolName' | 'approval'> & {
        trigger: RegExp;
      }
  >([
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
});
