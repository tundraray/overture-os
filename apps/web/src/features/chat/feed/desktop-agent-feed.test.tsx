import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import type { LiveEvent, HistoryQuery } from '@overture-os/contracts';
import {
  agentPageView,
  conversationMatch,
  historyEntry,
} from '@/test/fixtures';
import { render, waitFor } from '@/test/render';
import {
  createAgentFeed,
  initialAgentFeed,
} from '../../../../../desktop/src/renderer/agent-feed';
import {
  useSearchTarget,
  isMessageMatch,
} from '../../../../../desktop/src/renderer/search';

it('keeps agent deltas and history independent of the root with the same sequence numbers', async () => {
  let feed = initialAgentFeed;
  const agentListener = vi.fn<(id: string, event: LiveEvent) => void>();
  const rootListener = vi.fn<(id: string | null, event: LiveEvent) => void>();
  const offAgent = vi.fn(),
    offRoot = vi.fn();
  const api = {
    getAgentPage: vi.fn(async (_id: string, query: HistoryQuery) =>
      agentPageView({
        agent: { status: 'working' },
        entries: query.afterSeq ? [] : [historyEntry({ kind: 'task', seq: 7 })],
      }),
    ),
    onAgentEvent: (cb: (id: string, event: LiveEvent) => void) => {
      agentListener.mockImplementation(cb);
      return offAgent;
    },
    onEvent: (cb: (id: string | null, event: LiveEvent) => void) => {
      rootListener.mockImplementation(cb);
      return offRoot;
    },
    watchAgent: vi.fn(async () => {}),
    unwatchAgent: vi.fn(async () => {}),
  };
  const chat = createAgentFeed(
    'a1',
    (next) => {
      feed = next;
    },
    api,
  );
  const close = chat.activate();
  await chat.reload();
  const delta = (id: string): LiveEvent => ({
    type: 'delta',
    data: {
      kind: 'text',
      agentId: id,
      generationId: 'g1',
      text: 'agent answer',
      offset: 0,
    },
  });
  agentListener('another', delta('another'));
  rootListener('t1', delta('t1'));
  expect(feed.draft).toBeNull();
  agentListener('a1', delta('a1'));
  expect(feed.draft?.text).toBe('agent answer');
  rootListener('t1', {
    type: 'change',
    data: { threadId: 't1', agentId: 't1', kind: 'entries' },
  });
  expect(api.getAgentPage).toHaveBeenCalledTimes(1);
  rootListener('t1', {
    type: 'change',
    data: { threadId: 't1', agentId: 'a1', kind: 'entries' },
  });
  await waitFor(() =>
    expect(api.getAgentPage).toHaveBeenLastCalledWith('a1', { afterSeq: 7 }),
  );
  close();
  expect(api.unwatchAgent).toHaveBeenCalledWith('a1');
  expect(offAgent).toHaveBeenCalledOnce();
  expect(offRoot).toHaveBeenCalledOnce();
});

it('loads the preceding page and marks the selected call when a tool result shares the message sequence in another feed', async () => {
  const match = conversationMatch({
    threadId: 't1',
    agent: { agentId: 'a1', name: 'Research' },
    place: 'tool_result',
    callId: 'second',
    seq: 7,
  });
  if (!isMessageMatch(match)) throw new Error('Expected a history match');
  const target = match;
  const earlier = vi.fn(async () => {});
  const conversation = { earlier };
  const result = historyEntry({ kind: 'tool_result', seq: 7 });
  function Found({ loaded }: { loaded: boolean }) {
    const scroller = useRef<HTMLDivElement>(null),
      follow = useRef(true);
    useSearchTarget(
      target,
      true,
      {
        view: {
          entries: loaded
            ? [historyEntry({ kind: 'model_answer', seq: 5 }), result]
            : [result],
          hasOlder: !loaded,
        },
        error: null,
      },
      scroller,
      follow,
      conversation,
    );
    return (
      <>
        <div data-message-id="seq-7" data-testid="root" />
        <div ref={scroller}>
          <div data-message-id="seq-7" data-testid="agent-message" />
          {loaded && (
            <>
              <div data-call-id="first" />
              <div data-call-id="second" data-testid="target" />
            </>
          )}
        </div>
      </>
    );
  }
  const screen = render(<Found loaded={false} />);
  expect(earlier).toHaveBeenCalledOnce();
  screen.rerender(<Found loaded />);
  expect(screen.getByTestId('target')).toHaveAttribute('data-search-target');
  expect(screen.getByTestId('target')).toHaveFocus();
  expect(screen.getByTestId('agent-message')).not.toHaveAttribute(
    'data-search-target',
  );
  expect(screen.getByTestId('root')).not.toHaveAttribute('data-search-target');
});
