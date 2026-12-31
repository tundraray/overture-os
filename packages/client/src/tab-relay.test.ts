import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import { createLiveStore } from './live-store';
import { createTabRelay } from './tab-relay';
import { createTestLiveSource, silentAnnouncer } from './testing';

/** How long the store keeps the stream of a hidden tab. */
const HIDDEN_CLOSE_DELAY_MS = 5000;

const attention = { threadId: 'thread-x', event: 'answer' } as const;

function setVisibility(visibility: DocumentVisibilityState): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Hides the tabs for long enough that those needing no stream close it. */
function hideForLong(): void {
  setVisibility('hidden');
  vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS);
}

const openTabs: { close: () => void }[] = [];

/** Each tab watches its own conversation, so the address of a stream tells which tab opens it. */
const sourceOfUrl = new Map<string, ReturnType<typeof createTestLiveSource>>();

/** A tab of `userId`: its own stream source and store; all tabs share the document's visibility. */
async function openTab(userId: string, isAnswering = () => false) {
  const source = createTestLiveSource();
  const target = `thread:tab-${openTabs.length}` as const;
  sourceOfUrl.set(`/api/events?watch=${encodeURIComponent(target)}`, source);

  vi.stubGlobal('EventSource', function (url: string) {
    return sourceOfUrl.get(url)?.open(url);
  });

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  const relay = createTabRelay({
    currentUser: createStore(() => ({ user: { id: userId } })),
    logger,
  });

  const live = createLiveStore({
    announcer: silentAnnouncer,
    logger,
    relay,
    isAnswering,
  });

  const attentions: unknown[] = [];
  let readies = 0;
  live.onAttention((event) => attentions.push(event));
  live.onReady(() => (readies += 1));
  void live.watch(target);
  // The lock is granted asynchronously: a tab opened later must queue behind this one.
  await navigator.locks.query();

  const tab = {
    source,
    relay,
    attentions,
    readies: () => readies,
    streaming: () => source.current() !== undefined,
    close: () => live.dispose(),
  };

  openTabs.push(tab);
  return tab;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  for (const tab of openTabs.splice(0)) tab.close();
  sourceOfUrl.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Hidden tabs share one live stream', () => {
  it('a hidden tab closes its stream, hears attention through the leading tab and reopens when visible', async () => {
    const leader = await openTab('user-a');
    const other = await openTab('user-a');
    const stranger = await openTab('user-b');
    expect(leader.relay.leads()).toBe(true);
    expect([leader.streaming(), other.streaming()]).toEqual([true, true]);

    hideForLong();
    expect([leader.streaming(), other.streaming()]).toEqual([true, false]);

    leader.source.emit('attention', attention);
    await vi.waitFor(() => expect(other.attentions).toEqual([attention]));
    expect(leader.attentions).toEqual([attention]);
    expect(stranger.attentions).toEqual([]);

    setVisibility('visible');
    expect(other.streaming()).toBe(true);
    other.source.emit('ready', {});
    expect(other.readies()).toBe(1);
  });

  it('when the leading tab goes, the next hidden tab opens its stream and its ready reaches the others', async () => {
    const leader = await openTab('user-a');
    const next = await openTab('user-a');
    const last = await openTab('user-a');
    hideForLong();
    expect(next.streaming()).toBe(false);

    leader.close();

    await vi.waitFor(() => expect(next.streaming()).toBe(true));
    next.source.emit('ready', {});
    await vi.waitFor(() => expect(last.readies()).toBe(1));
  });

  it('a tab hidden right after a message was sent keeps its stream for the answer about to start', async () => {
    await openTab('user-a');
    let answering = false;
    const tab = await openTab('user-a', () => answering);

    setVisibility('hidden');
    tab.source.emit('ping', {});
    expect(tab.streaming()).toBe(true);
    answering = true;
    vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS);
    expect(tab.streaming()).toBe(true);
  });

  it('hiding a tab again starts the delay anew', async () => {
    await openTab('user-a');
    const tab = await openTab('user-a');

    setVisibility('hidden');
    vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS - 1);
    setVisibility('visible');
    setVisibility('hidden');
    vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS - 1);
    expect(tab.streaming()).toBe(true);
  });

  it('a hidden tab keeps its stream while its conversation is answering', async () => {
    await openTab('user-a');
    let answering = true;
    const tab = await openTab('user-a', () => answering);

    hideForLong();
    expect(tab.streaming()).toBe(true);

    answering = false;
    tab.source.emit('ping', {});
    expect(tab.streaming()).toBe(false);
  });
});
