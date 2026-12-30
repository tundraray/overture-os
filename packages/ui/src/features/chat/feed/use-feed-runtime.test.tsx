// chat-library / phase 1 - the feed runtime's running state and queue (unit: a real FeedStore over a stub api, the
// library's own composer primitives). PRD: docs/features/chat-library/prd.md (FR-09, AC-07.3, AC-14.2).
//
// One table: the feed is running exactly when its own agent works, and a message typed while it works goes to the
// store at once. Not tested: the tray's rendering of the pending list (queue-tray), the store's send (feed-store tests).

import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAuiState,
} from '@assistant-ui/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  ApiRequestError,
  createFeedStore,
  type CliChip,
  type FeedStore,
  type ThreadsApiClient,
} from '@overture-os/client';
import type { ConversationView, PreparedPlace } from '@overture-os/contracts';
import {
  agentNode,
  conversationView,
  historyEntry,
} from '@overture-os/contracts/testing';

import { createAnnouncerStore } from '../../../announcer-store';
import {
  act,
  createTestShellServices,
  render,
  renderHook,
  screen,
  waitFor,
} from '../../../test-support';

import { neverSaved, sendFromSeat, useFeedRuntime } from './use-feed-runtime';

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

const NO_TOOLS = {};
const noSend = () => Promise.resolve();

describe('useFeedRuntime - a piece of the answer rebuilds only the turn being written', () => {
  // Catches: a finished turn's message built or translated again for every piece, so a long conversation slows the
  //   answer down; a draft part written into the settled turn, so the next piece draws it twice.
  it('keeps the messages of finished turns and draws each draft part once', async () => {
    const call = { callId: 'c1', tool: 'search', server: null, args: {} };
    const feed = await loadedFeed(
      conversationView({
        chat: { ...base, status: 'working' },
        entries: [
          historyEntry({ kind: 'task', seq: 1 }),
          historyEntry({ kind: 'model_answer', seq: 2 }),
          historyEntry({ kind: 'user_message', seq: 3 }),
          historyEntry({ kind: 'model_answer', seq: 4 }),
          historyEntry({ kind: 'user_message', seq: 5 }),
          historyEntry({
            kind: 'model_answer',
            seq: 6,
            content: { text: '', toolCalls: [{ ...call, state: 'done' }] },
          }),
          historyEntry({ kind: 'tool_result', seq: 7, content: call }),
        ],
      }),
    );
    const { result } = renderHook(() => useFeedRuntime(feed, NO_TOOLS, noSend));
    const held = () => result.current.thread.getState().messages;
    const piece = (
      kind: 'reasoning' | 'text',
      offset: number,
      text: string,
    ): void =>
      act(() =>
        feed.applyDelta({
          agentId: 'root',
          generationId: 'generation-2',
          kind,
          offset,
          text,
        }),
      );
    /** The ids of the messages the runtime holds now and did not hold before the pieces. */
    const rebuiltBy = (write: () => void): string[] => {
      const before = new Set(held());
      write();
      return held()
        .filter((message) => !before.has(message))
        .map((message) => message.id);
    };
    expect(held()).toHaveLength(6);

    expect(rebuiltBy(() => piece('reasoning', 0, 'Look'))).toEqual(['turn-5']);
    expect(
      rebuiltBy(() => {
        piece('text', 0, 'Hel');
        piece('text', 3, 'lo');
      }),
    ).toEqual(['turn-5']);
    expect(
      held()
        .at(-1)
        ?.content.map((part) =>
          part.type === 'text' || part.type === 'reasoning'
            ? `${part.type}:${part.text}`
            : part.type,
        ),
    ).toEqual(['tool-call', 'reasoning:Look', 'text:Hello']);
  });
});

describe('neverSaved - the first message of a new conversation did not go', () => {
  const failure = (status?: number) =>
    new ApiRequestError({
      kind: status === undefined ? 'network' : 'http',
      method: 'POST',
      path: '/api/threads/t-1/messages',
      status,
    });

  // Catches: a delete of a conversation the server never had; a conversation the server did save left in the list with
  //   its message back in the field, to be sent and paid for twice.
  it.each([
    { row: 'refused', uploadFailed: false, cause: failure(409), saved: false },
    {
      row: 'a file did not upload',
      uploadFailed: true,
      cause: failure(),
      saved: false,
    },
    {
      row: 'no answer came',
      uploadFailed: false,
      cause: failure(),
      saved: true,
    },
    {
      row: 'server error',
      uploadFailed: false,
      cause: failure(502),
      saved: true,
    },
  ])('$row: may be saved - $saved', ({ uploadFailed, cause, saved }) => {
    expect(neverSaved({ uploadFailed, cause })).toBe(!saved);
  });
});

describe('sendFromSeat - the first message to a CLI', () => {
  const CODEX: CliChip = {
    cli: 'codex',
    id: '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40',
    name: 'Codex',
  };

  /**
   * Sends "fix it" on the model "old" to a new Codex conversation in the folder C:/work, whose preparation ends as
   * `place`; `picked` — the model the user picks while it runs.
   */
  async function sendTo(place: PreparedPlace, picked: string | null = null) {
    const view = conversationView();
    const target = view.thread.id;
    const steps: string[] = [];
    const sendThreadMessage = vi.fn(() => {
      steps.push('server');
      return Promise.resolve({ messageId: 'm-1' });
    });
    const feed = createFeedStore({
      source: { kind: 'thread', threadId: target },
      api: {
        getConversation: () => Promise.resolve(view),
        sendThreadMessage,
      } as unknown as ThreadsApiClient,
      announcer: createAnnouncerStore(),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    const composerSeed = createTestShellServices().composerSeed;
    composerSeed.put(target, { cli: CODEX });
    composerSeed.chooseFolder(target, 'C:/work');
    composerSeed.chooseCli(target, { model: 'old', effort: null });
    const preparePlace = vi.fn(() => {
      steps.push('computer');
      if (picked !== null)
        composerSeed.chooseCli(target, { model: picked, effort: null });
      return Promise.resolve(place);
    });
    await sendFromSeat(feed, 'fix it', {
      composerSeed,
      target,
      computer: {
        state: vi.fn(),
        check: vi.fn(),
        chooseFolder: vi.fn(),
        placeOf: vi.fn(),
        preparePlace,
      },
    });
    return {
      feed,
      composerSeed,
      target,
      steps,
      preparePlace,
      sendThreadMessage,
    };
  }

  // Catches: the server starting the program before its folder and files are on the computer, or on the main agent.
  it('prepares the folder on the computer and only then starts the conversation', async () => {
    const { steps, preparePlace, sendThreadMessage, target } = await sendTo({
      status: 'ready',
    });

    expect(steps).toEqual(['computer', 'server']);
    expect(preparePlace).toHaveBeenCalledWith(
      target,
      { folder: 'C:/work' },
      [],
    );
    expect(sendThreadMessage).toHaveBeenCalledWith(
      target,
      'fix it',
      expect.any(String),
      expect.objectContaining({ agentId: CODEX.id }),
    );
  });

  // Catches: a model picked while the message is prepared, wiped or replaced once the message went or was refused.
  it.each<{ place: PreparedPlace; picked: string | null; kept?: string }>([
    { place: { status: 'ready' }, picked: 'new', kept: 'new' },
    { place: { status: 'ready' }, picked: null, kept: undefined },
    { place: { status: 'folder_unavailable' }, picked: 'new', kept: 'new' },
    { place: { status: 'folder_unavailable' }, picked: null, kept: 'old' },
  ])(
    '$place.status, picked meanwhile: $picked - the field keeps $kept',
    async ({ place, picked, kept }) => {
      const { composerSeed, target } = await sendTo(place, picked);

      expect(composerSeed.getState().cliChoices.get(target)?.model).toBe(kept);
    },
  );

  // Catches: a message lost, or sent without its agent the next time, when the folder is not there.
  it('an unavailable folder keeps the text, the agent and the folder, and the server hears nothing', async () => {
    const { feed, composerSeed, target, sendThreadMessage } = await sendTo({
      status: 'folder_unavailable',
    });

    expect(sendThreadMessage).not.toHaveBeenCalled();
    expect(feed.getState().sendFailure).toMatchObject({ text: 'fix it' });
    expect(composerSeed.getState().chips.get(target)).toEqual([CODEX]);
    expect(composerSeed.getState().folders.get(target)).toBe('C:/work');
  });
});
