import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useAuiState,
} from '@assistant-ui/react';
import type { ThreadsApiClient } from '@overture-os/client';
import { historyEntry, conversationView } from '@overture-os/contracts/testing';
import { createFeedStore, type FeedStore } from '@overture-os/client';
import { TooltipProvider } from '../../../tooltip';
import { createAnnouncerStore } from '../../../announcer-store';
import { FeedProvider } from '../feed/feed-context';
import { useFeedRuntime } from '../feed/use-feed-runtime';
import {
  ShellServicesContext,
  type ShellServices,
} from '../../../lib/shell/shell-services';
import { AssistantMessage } from './message.aui';
import { ThoughtAnnouncer } from './thought-announcer';
import { useHeldThought, useThoughtAnnouncements } from './use-thought';
import {
  act,
  render,
  renderHook,
  waitFor,
  createTestShellServices,
} from '../../../test-support';

type Props = { thought: string | null };

const wait = (ms: number): void =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('the time between thoughts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: a thought replaced before it can be read, or a thought that stays after a call or the answer has begun.
  it('the line holds a thought two seconds before the latest one, and lets it go at once', () => {
    const { result, rerender } = renderHook(
      ({ thought }: Props) => useHeldThought(thought),
      { initialProps: { thought: 'first' } as Props },
    );
    expect(result.current).toBe('first');

    rerender({ thought: 'second' });
    wait(1_000);
    rerender({ thought: 'third' });
    wait(999);
    expect(result.current).toBe('first');
    wait(1);
    expect(result.current).toBe('third');

    rerender({ thought: null });
    expect(result.current).toBeNull();
    rerender({ thought: 'after a call' });
    expect(result.current).toBe('after a call');
  });

  // Catches: announcements closer than ten seconds when a call or a new turn stood between the thoughts, a thought
  //   announced after it is gone, or one announced by a feed that has left the screen.
  it('announces the latest thought at most once in ten seconds, whatever stood between', () => {
    const announcer = createAnnouncerStore();
    const spoken: unknown[] = [];
    announcer.subscribe(({ queue }) =>
      spoken.push(queue.at(-1)?.announcement.values?.thought),
    );
    const { rerender, unmount } = renderHook(
      ({ thought }: Props) => useThoughtAnnouncements(announcer, thought),
      { initialProps: { thought: null } as Props },
    );
    expect(spoken).toEqual([]);

    rerender({ thought: 'first' });
    expect(spoken).toEqual(['first']);
    wait(3_000);
    rerender({ thought: null });
    rerender({ thought: 'second' });
    wait(3_000);
    rerender({ thought: 'third' });
    wait(3_999);
    expect(spoken).toEqual(['first']);
    wait(1);
    expect(spoken).toEqual(['first', 'third']);

    rerender({ thought: 'gone' });
    wait(5_000);
    rerender({ thought: null });
    wait(20_000);
    expect(spoken).toEqual(['first', 'third']);
    rerender({ thought: 'third' });
    expect(spoken).toEqual(['first', 'third']);

    rerender({ thought: 'fourth' });
    rerender({ thought: 'fifth' });
    unmount();
    wait(20_000);
    expect(spoken).toEqual(['first', 'third', 'fourth']);
  });
});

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
