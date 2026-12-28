import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { agentPageView } from '@overture-os/contracts/testing';
import { createTestLiveSource } from '@/test/live-source';
import { server } from '@/test/msw-server';
import { render, screen } from '@/test/render';
import { AgentFeedProvider } from './agent-feed-provider';
import { useFeedSelector } from './feed-context';

// Catches: an agent's tab whose answer shows only after each step, because the main stream watches the conversation; the
// second stream left on an agent whose tab is gone.
it('the tab of an agent shows its answer as the second stream brings it, and lets the stream go', async () => {
  server.use(
    http.get('/api/agents/:id/history', () =>
      HttpResponse.json(agentPageView({ agent: { status: 'working' } })),
    ),
  );
  const source = createTestLiveSource();
  const services = createShellServices({ openEventSource: source.open });
  void services.live.watch('thread:t1');
  function Answer() {
    return (
      <p>{useFeedSelector((state) => JSON.stringify(state.draft), null)}</p>
    );
  }
  const { unmount } = render(
    <ShellServicesContext.Provider value={services}>
      <AgentFeedProvider agentId="a1">
        <Answer />
      </AgentFeedProvider>
    </ShellServicesContext.Provider>,
  );
  const agentStream = {
    url: new URL('/api/events?watch=agent%3Aa1', location.href).href,
  };

  source.emit(
    'delta',
    {
      agentId: 'a1',
      generationId: 'g1',
      kind: 'text',
      offset: 0,
      text: 'Reading the logs',
    },
    agentStream,
  );
  expect(await screen.findByText(/Reading the logs/)).toBeInTheDocument();

  unmount();
  expect(source.current(agentStream)).toBeUndefined();
  services.live.dispose();
});
