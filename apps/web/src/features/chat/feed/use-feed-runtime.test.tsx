// chat-library / phase 1 - the feed runtime's running state and queue (unit: a real FeedStore over a stub api, the
// library's own composer primitives). PRD: docs/features/chat-library/prd.md (FR-09, AC-07.3, AC-14.2).
//
// One table: the feed is running exactly when its own agent works, and a message typed while it works goes to the
// store at once. Not tested: the tray's rendering of the pending list (queue-tray), the store's send (feed-store tests).

import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAuiState,
} from '@assistant-ui/react';
import type { ConversationView } from '@overture-os/contracts';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import { agentNode, conversationView } from '@/test/fixtures';
import { render, screen, waitFor } from '@/test/render';
import { createFeedStore, type FeedStore } from './feed-store';
import { useFeedRuntime } from './use-feed-runtime';

async function loadedFeed(view: ConversationView): Promise<FeedStore> {
  const api = {
    getConversation: vi.fn(() => Promise.resolve(view)),
  } as unknown as ThreadsApiClient;
  const feed = createFeedStore({
    source: { kind: 'thread', threadId: view.thread.id },
    api,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  await feed.load();
  return feed;
}

function RunningProbe() {
  const running = useAuiState((s) => s.thread.isRunning);
  return <output aria-label="running">{running ? 'yes' : 'no'}</output>;
}

function Harness({
  feed,
  send,
}: {
  feed: FeedStore;
  send: (text: string) => Promise<void>;
}) {
  const runtime = useFeedRuntime(feed, {}, send);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <RunningProbe />
      <ComposerPrimitive.Root>
        <ComposerPrimitive.Input aria-label="Message" />
        <ComposerPrimitive.Send>Send</ComposerPrimitive.Send>
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

const base = conversationView().chat;

describe('useFeedRuntime - running state and queue (FR-09, AC-07.3)', () => {
  // Catches: the library closing "Send" or Enter while the agent works, holding the message until the run ends, or the
  //   running state taken from a background agent of the conversation instead of its own.
  it.each([
    {
      row: 'own agent works: running, the message goes at once',
      view: conversationView({ chat: { ...base, status: 'working' } }),
      running: 'yes',
    },
    {
      row: 'only a background agent works: not running',
      view: conversationView({
        agents: [agentNode({ agentId: 'child', status: 'working' })],
      }),
      running: 'no',
    },
  ])('$row', async ({ view, running }) => {
    const user = userEvent.setup();
    const feed = await loadedFeed(view);
    const send = vi.fn<(text: string) => Promise<void>>(() =>
      Promise.resolve(),
    );
    render(<Harness feed={feed} send={send} />);

    expect(screen.getByRole('status', { name: 'running' })).toHaveTextContent(
      running,
    );
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'first');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledWith('first'));

    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'second');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(send).toHaveBeenLastCalledWith('second'));
    expect(send).toHaveBeenCalledTimes(2);
  });
});
