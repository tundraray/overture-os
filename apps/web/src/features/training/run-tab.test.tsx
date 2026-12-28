import type { TestRunView } from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { fixtureTime } from '@overture-os/contracts/testing';
import { deepAgentContent, fixtureId } from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server } from '@/test/msw-server';
import { render, screen } from '@/test/render';
import { RunTab } from './run-tab';

// The conversation's feed lives in the chat runtime, which the tab alone has none of.
vi.mock('@/lib/shell/main-view-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shell/main-view-state')>()),
  useConversationFeed: () => null,
}));

const RUN_ID = fixtureId(1);
const AGENT_ID = fixtureId(2);

const round = (
  fix: number,
  version: number,
): TestRunView['rounds'][number] => ({
  versionId: fixtureId(10 + version),
  version,
  fix,
  passed: 1,
  total: 1,
  errors: 0,
  toolCalls: 1,
  costUsd: 0.1,
  hypothesis: null,
  texts: {
    model: null,
    servers: [],
    prompt: `Instructions ${version}`,
    subagents: [],
    scripts: [],
    procedures: [],
    skills: [],
  },
  canActivate: fix > 0,
  requested: false,
});

const result = {
  conversationId: null,
  verdict: 'passed',
  reason: null,
  assessment: null,
  errors: 0,
  toolCalls: 1,
  costUsd: 0.1,
} as const;

// Catches: a fix named after its version's number once a version made outside the run stands between the run's own.
it('a fix goes by its number in the run in the summary, the tests, the changes and its activation', async () => {
  server.use(
    http.get(`http://api.test/api/test-runs/${RUN_ID}`, () =>
      HttpResponse.json({
        id: RUN_ID,
        description: 'An agent for payment errors',
        startedAt: fixtureTime(0),
        status: 'done',
        failureReason: null,
        cappedAt: null,
        spentUsd: 0.2,
        capUsd: 2,
        pool: [],
        phase: 'result',
        plan: null,
        taken: null,
        agent: {
          id: AGENT_ID,
          name: 'Payments',
          description: 'Payment errors',
          deleted: false,
          content: deepAgentContent(),
        },
        tests: [{ task: 'Task', expected: 'Result', rounds: [result, result] }],
        rounds: [round(0, 1), round(1, 3)],
        fixSkipped: null,
        fixExplanation: null,
        activatedAt: null,
        activeVersion: 2,
        canDelete: true,
      } satisfies TestRunView),
    ),
  );
  const services = createShellServices({
    openEventSource: createTestLiveSource().open,
  });
  const { container } = render(
    <ShellServicesContext.Provider value={services}>
      <RunTab
        threadId={RUN_ID}
        run={{
          agentId: AGENT_ID,
          trainingId: RUN_ID,
          isRoot: false,
          testRun: true,
          run: null,
          closedReason: null,
          agentName: 'Payments',
          round: 1,
        }}
      />
    </ShellServicesContext.Provider>,
  );

  expect(
    await screen.findByRole('button', { name: 'Make active: Fix 1' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('heading', { name: 'What fix 1 changes' }),
  ).toBeInTheDocument();
  expect(container).toHaveTextContent('Fix 1: 1 of 1');
  expect(container).not.toHaveTextContent(/fix 2/i);
  services.live.dispose();
});
