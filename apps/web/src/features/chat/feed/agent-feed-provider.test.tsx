import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { createShellServices } from '@/features/shell/create-shell-services';
import { BesideTabContext } from '@/lib/shell/beside-tab';
import {
  ShellServicesContext,
  useShellServices,
  type ShellServices,
} from '@/lib/shell/shell-services';
import { agentPageView } from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server } from '@/test/msw-server';
import { render, screen, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import { AgentFeedProvider } from './agent-feed-provider';
import { useFeedSelector } from './feed-context';

// Catches: the live stream of a hidden tab closed in the middle of the answer of the agent whose page is open.
it('the open page of an agent tells whether that agent is answering', async () => {
  server.use(
    http.get('/api/agents/:id/history', () =>
      HttpResponse.json(agentPageView({ agent: { status: 'working' } })),
    ),
  );
  let services: ShellServices | undefined;
  function Page({ agentId }: { agentId: string | null }) {
    services = useShellServices();
    return agentId === null ? null : (
      <AgentFeedProvider agentId={agentId}>{null}</AgentFeedProvider>
    );
  }
  const page = (agentId: string | null) => (
    <ShellServicesProvider>
      <Page agentId={agentId} />
    </ShellServicesProvider>
  );
  const { rerender } = render(page('a1'));

  await waitFor(() =>
    expect(services?.feeds.isAnswering('agent:a1')).toBe(true),
  );
  expect(services?.feeds.isAnswering('agent:a2')).toBe(false);

  rerender(page(null));
  expect(services?.feeds.isAnswering('agent:a1')).toBe(false);
});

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
      <BesideTabContext value={{ open: () => {} }}>
        <AgentFeedProvider agentId="a1">
          <Answer />
        </AgentFeedProvider>
      </BesideTabContext>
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
