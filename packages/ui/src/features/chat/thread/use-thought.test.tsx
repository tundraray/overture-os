import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useAuiState,
} from '@assistant-ui/react';
import { describe, expect, it, vi } from 'vitest';

import {
  createFeedStore,
  type FeedStore,
  type ThreadsApiClient,
} from '@overture-os/client';
import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { TooltipProvider } from '../../../elements/tooltip';
import { createAnnouncerStore } from '../../../lib/announcer-store';
import {
  ShellServicesContext,
  type ShellServices,
} from '../../../lib/shell/shell-services';
import {
  act,
  createTestShellServices,
  render,
  waitFor,
} from '../../../test-support';
import { FeedProvider } from '../feed/feed-context';
import { useFeedRuntime } from '../feed/use-feed-runtime';

import { AssistantMessage } from './message.aui';
import { ThoughtAnnouncer } from './thought-announcer';

function Turn() {
  const role = useAuiState((s) => s.message.role);
  return role === 'assistant' ? <AssistantMessage /> : null;
}

/** These feeds only show messages: nothing is sent. */
const noSend = () => Promise.resolve();

function Feed({
  feed,
  services,
}: {
  feed: FeedStore;
  services: ShellServices;
}) {
  const runtime = useFeedRuntime(
    feed,
    services.slots.feedWidgets.tools,
    noSend,
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Viewport>
          <ThreadPrimitive.Messages>{() => <Turn />}</ThreadPrimitive.Messages>
        </ThreadPrimitive.Viewport>
        <ThoughtAnnouncer />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

describe('the thought of a going turn', () => {
  // Catches: the line that keeps «Working» while the agent reasons or the thought once the answer is being written, and
  //   an announcement that goes past the feed's own announcer, so a beside conversation speaks without focus.
  it('stands in the chain line until the answer begins and is announced through its feed', async () => {
    const call = { callId: 'c1', tool: 'search', server: 'logs', args: {} };

    const view = conversationView({
      chat: { ...conversationView().chat, status: 'working' },
      entries: [
        historyEntry({ kind: 'task', seq: 1 }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: { text: '', toolCalls: [{ ...call, state: 'done' }] },
        }),
        historyEntry({ kind: 'tool_result', seq: 3, content: call }),
      ],
    });

    const announcer = createAnnouncerStore();
    const services = createTestShellServices();

    const feed = createFeedStore({
      source: { kind: 'thread', threadId: view.thread.id },
      api: {
        getConversation: () => Promise.resolve(view),
      } as unknown as ThreadsApiClient,
      announcer,
      logger: { info: vi.fn(), warn: vi.fn() },
    });

    await feed.load();

    const { container } = render(
      <ShellServicesContext.Provider value={services}>
        <FeedProvider feed={feed}>
          <TooltipProvider>
            <Feed feed={feed} services={services} />
          </TooltipProvider>
        </FeedProvider>
      </ShellServicesContext.Provider>,
    );

    const piece = (kind: 'reasoning' | 'text', text: string): void =>
      act(() =>
        feed.applyDelta({
          agentId: 'root',
          generationId: 'generation-2',
          kind,
          offset: 0,
          text,
        }),
      );

    const line = () =>
      container.querySelector('[data-slot="chain-trigger"]')?.textContent;

    await waitFor(() => expect(line()).toBe('Working'));

    piece('reasoning', 'The search is done. I compare the');
    await waitFor(() => expect(line()).toBe('The search is done.'));

    await waitFor(() =>
      expect(
        announcer.getState().queue.map(({ announcement }) => announcement),
      ).toEqual([
        {
          key: 'announce.thought',
          values: { thought: 'The search is done.' },
        },
      ]),
    );

    expect(services.announcer.getState().queue).toEqual([]);

    piece('text', 'Here is');
    await waitFor(() => expect(line()).toBe('Working'));
  });
});
