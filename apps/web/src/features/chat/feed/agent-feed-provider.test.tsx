import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import {
  useShellServices,
  type ShellServices,
} from '@/lib/shell/shell-services';
import { agentPageView } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { render, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import { AgentFeedProvider } from './agent-feed-provider';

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
