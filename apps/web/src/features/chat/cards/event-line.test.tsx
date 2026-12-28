import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { describe, expect, it, vi } from 'vitest';
import type { AgentPageView } from '@overture-os/contracts';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { FeedProvider } from '@/features/chat/feed/feed-context';
import { createFeedStore } from '@/features/chat/feed/feed-store';
import { Thread } from '@/features/chat/thread/thread.aui';
import type { ThreadComponents } from '@/features/chat/thread/thread-context';
import { TooltipProvider } from '@overture-os/ui';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import { agentPageView, fixtureTime } from '@overture-os/contracts/testing';
import { fixtureId } from '@/test/fixtures';
import { render, screen } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';

const AGENT_ID = fixtureId(1);

/** A feed that ends with the user's own stop. */
const STOPPED: readonly ThreadMessageLike[] = [
  { id: 'u1', role: 'user', content: 'Test the agent' },
  {
    id: 'e1',
    role: 'assistant',
    content: [
      {
        type: 'data-event',
        data: { event: 'stopped', reason: null, createdAt: fixtureTime(2) },
      },
    ],
  },
];

const TEST_RUN: AgentPageView['training'] = {
  agentId: null,
  trainingId: AGENT_ID,
  isRoot: true,
  testRun: true,
  run: null,
  closedReason: null,
  agentName: null,
  round: null,
};

function Page({ components }: { components: ThreadComponents | undefined }) {
  const runtime = useLocalRuntime(
    { run: () => Promise.resolve({ content: [] }) },
    { initialMessages: STOPPED },
  );
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TooltipProvider>
        <Thread components={components} />
      </TooltipProvider>
    </AssistantRuntimeProvider>
  );
}

describe('"Continue" under the user\'s own stop', () => {
  // Catches: a button on a page that takes no messages, whose press the server refuses as an unknown agent.
  it.each<{
    name: string;
    training: AgentPageView['training'];
    components?: ThreadComponents;
    offered: boolean;
  }>([
    { name: 'an ordinary agent', training: null, offered: true },
    { name: "a test run's trainer", training: TEST_RUN, offered: false },
    {
      name: 'a deleted conversation',
      training: null,
      components: { DeletedNotice: () => null },
      offered: false,
    },
  ])('$name: offered — $offered', async ({ training, components, offered }) => {
    const page = agentPageView({
      agent: { agentId: AGENT_ID, status: 'stopped' },
      training,
    });
    const feed = createFeedStore({
      source: { kind: 'agent', agentId: AGENT_ID },
      // The page's only call here: the read of the view.
      api: {
        getAgentPage: () => Promise.resolve(page),
      } as unknown as ThreadsApiClient,
      announcer: createAnnouncerStore(),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    await feed.load();
    render(
      <ShellServicesProvider>
        <FeedProvider feed={feed}>
          <Page components={components} />
        </FeedProvider>
      </ShellServicesProvider>,
    );

    expect(screen.getByText('Stopped by you')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: 'Continue' })).toHaveLength(
      offered ? 1 : 0,
    );
  });
});
