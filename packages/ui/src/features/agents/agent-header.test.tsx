import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createFeedStore, type ThreadsApiClient } from '@overture-os/client';
import { agentPageView, fixtureId } from '@overture-os/contracts/testing';

import { createAnnouncerStore } from '../../lib/announcer-store';
import {
  render,
  screen,
  ShellServicesProvider,
  waitFor,
} from '../../test-support';
import { FeedProvider } from '../chat/feed/feed-context';

import { AgentTabHeader } from './agent-header';

const AGENT_ID = fixtureId(1);

/** The header of an agent of a training tree; the stop marks the agent stopped. */
async function renderHeader(training: { testRun: boolean; isRoot: boolean }) {
  let status: 'working' | 'stopped' = 'working';
  const stopped: string[] = [];

  const api = {
    getAgentPage: () =>
      Promise.resolve(
        agentPageView({
          agent: { agentId: AGENT_ID, status },
          training: {
            agentId: null,
            trainingId: training.isRoot ? AGENT_ID : fixtureId(2),
            status: 'running',
            checks: [],
            closedReason: null,
            agentName: null,
            ...training,
          },
        }),
      ),
    stopAgent: (id: string) => {
      stopped.push(id);
      status = 'stopped';
      return Promise.resolve({ stopped: true });
    },
  };

  const feed = createFeedStore({
    source: { kind: 'agent', agentId: AGENT_ID },
    // The header's only calls: the read of the view and the stop.
    api: api as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });

  await feed.load();

  render(
    <ShellServicesProvider>
      <FeedProvider feed={feed}>
        <AgentTabHeader name="Research" />
      </FeedProvider>
    </ShellServicesProvider>,
  );

  return stopped;
}

describe('AgentTabHeader: the control inside a training tree', () => {
  // Catches: a test run the user cannot stop; a restart offered where the server refuses it; focus lost with the button.
  it("stops a test run by its trainer's chat and then offers no restart", async () => {
    const stopped = await renderHeader({ testRun: true, isRoot: true });
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stopped).toEqual([AGENT_ID]);

    await waitFor(() =>
      expect(screen.queryByRole('button')).not.toBeInTheDocument(),
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
  });

  it.each([
    ['an agent inside a test run', { testRun: true, isRoot: false }],
    ['an agent inside a training', { testRun: false, isRoot: false }],
    ["a training's trainer", { testRun: false, isRoot: true }],
  ])('offers no control to %s', async (_, training) => {
    await renderHeader(training);
    expect(screen.getByRole('heading', { level: 2 })).not.toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
