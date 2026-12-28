import { expect, it, vi } from 'vitest';
import { AssistantRuntimeProvider } from '@assistant-ui/react';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { Thread } from '@/features/chat/thread/thread.aui';
import { TooltipProvider } from '@overture-os/ui';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import { useShellServices } from '@/lib/shell/shell-services';
import { historyEntry } from '@overture-os/contracts/testing';
import { conversationView } from '@/test/fixtures';
import { act, render, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import { FeedProvider } from './feed-context';
import { createFeedStore, type FeedStore } from './feed-store';
import { useFeedRuntime } from './use-feed-runtime';

function Feed({ feed }: { feed: FeedStore }) {
  const { slots } = useShellServices();
  const runtime = useFeedRuntime(feed, slots.feedWidgets.tools);
  return (
    <FeedProvider feed={feed}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TooltipProvider>
          <Thread />
        </TooltipProvider>
      </AssistantRuntimeProvider>
    </FeedProvider>
  );
}

const TEXT = 'word '.repeat(200).trim();
const search = (callId: string) => ({
  callId,
  tool: 'search',
  server: null,
  args: {},
});

// Catches: a text already on screen emptied and typed again whenever the chain above it gets a step: when the model goes
//   on to a call, when the step is stored, and when the next step starts to reason.
it('a written text stays whole while the working agent goes on', async () => {
  const viewWith = (...later: ReturnType<typeof historyEntry>[]) =>
    conversationView({
      chat: { ...conversationView().chat, status: 'working' },
      entries: [
        historyEntry({ kind: 'task', seq: 1 }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: {
            text: '',
            toolCalls: [{ ...search('c1'), state: 'done' }],
          },
        }),
        historyEntry({ kind: 'tool_result', seq: 3, content: search('c1') }),
        ...later,
      ],
    });
  let view = viewWith();
  const feed = createFeedStore({
    source: { kind: 'thread', threadId: view.thread.id },
    // The store's only call here is the read of the view.
    api: {
      getConversation: () => Promise.resolve(view),
    } as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  await feed.load();
  const { container } = render(
    <ShellServicesProvider>
      <Feed feed={feed} />
    </ShellServicesProvider>,
  );
  const shown = () =>
    container.querySelector('[data-slot="answer-text"]')?.textContent;
  const part = { agentId: 'root', offset: 0 };

  act(() =>
    feed.applyDelta({
      ...part,
      generationId: 'g2',
      kind: 'text',
      text: TEXT,
    }),
  );
  await waitFor(() => expect(shown()).toBe(TEXT));

  act(() =>
    feed.applyDelta({
      ...part,
      generationId: 'g2',
      kind: 'tool_args',
      callId: 'c2',
      tool: 'search',
      text: '{',
    }),
  );
  expect(shown()).toBe(TEXT);

  view = viewWith(
    historyEntry({
      kind: 'model_answer',
      seq: 4,
      content: {
        generationId: 'g2',
        text: TEXT,
        toolCalls: [{ ...search('c2'), state: 'requested' }],
      },
    }),
  );
  await act(() => feed.load());
  expect(shown()).toBe(TEXT);

  act(() =>
    feed.applyDelta({
      ...part,
      generationId: 'g3',
      kind: 'reasoning',
      text: 'Next',
    }),
  );
  expect(shown()).toBe(TEXT);
});
