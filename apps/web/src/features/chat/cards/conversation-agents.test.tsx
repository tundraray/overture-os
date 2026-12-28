import { afterEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { FeedProvider } from '@/features/chat/feed/feed-context';
import { createFeedStore } from '@/features/chat/feed/feed-store';
import { runningScripts } from '@/features/chat/feed/to-feed';
import { Toaster } from '@/components/ui/sonner';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import { backgroundScript, conversationView } from '@/test/fixtures';
import { render, screen, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import { ConversationAgents } from './conversation-agents';

describe('ConversationAgents: "Stop" of a background script', () => {
  afterEach(() => {
    // sonner keeps its toasts in a module store: one test's toast must not reach the next.
    toast.dismiss();
  });

  // Catches: a stop that goes to the whole agent instead of the pressed script; a refusal the user never sees; a button
  //   that stays unavailable after a refusal.
  it('sends the id of the pressed script; after a refusal it says so and can be pressed again', async () => {
    const view = conversationView({
      scripts: [
        backgroundScript({ id: 'script-1', callId: 'c1', title: 'Counting' }),
        backgroundScript({ id: 'script-2', callId: 'c2', title: 'Exporting' }),
      ],
    });
    const stopped: string[] = [];
    let refuse: (error: Error) => void = () => undefined;
    const api = {
      getConversation: () => Promise.resolve(view),
      stopAgent: (id: string) => {
        stopped.push(id);
        return new Promise<never>((_, reject) => {
          refuse = reject;
        });
      },
    };
    const feed = createFeedStore({
      source: { kind: 'thread', threadId: view.thread.id },
      // The component's only calls: the read of the view and the stop.
      api: api as unknown as ThreadsApiClient,
      announcer: createAnnouncerStore(),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    await feed.load();
    const user = userEvent.setup();
    render(
      <ShellServicesProvider>
        <FeedProvider feed={feed}>
          <ConversationAgents
            agents={[]}
            scripts={runningScripts(feed.getState().view)}
          />
          <Toaster />
        </FeedProvider>
      </ShellServicesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Scripts · 2' }));
    const stop = screen.getByRole('button', {
      name: 'Stop script: Exporting',
    });
    await user.click(stop);
    expect(stopped).toEqual(['script-2']);
    expect(stop).toHaveAttribute('aria-disabled', 'true');

    refuse(new Error('no connection'));
    expect(
      await screen.findByText("Couldn't stop the script. Try again."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(stop).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(stop);
    expect(stopped).toEqual(['script-2', 'script-2']);
  });
});
