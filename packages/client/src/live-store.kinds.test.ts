import { describe, expect, it, vi } from 'vitest';

import { createLiveStore, type LiveEventSource } from './live-store';
import { silentAnnouncer } from './testing';

/** `EventSource.OPEN`; Node has no `EventSource`. */
const OPEN = 1;

/** The raw source: a row sends a body the shared test source would not let through its types (an unknown kind). */
class RawSource extends EventTarget implements LiveEventSource {
  readyState = OPEN;
  close(): void {}
  send(type: string, body: string): void {
    this.dispatchEvent(new MessageEvent(type, { data: body }));
  }
}

const X = 'thread-x';
const Y = 'thread-y';

describe('live-store - subscription by kind', () => {
  it.each([
    {
      row: 'entries of the root agent of thread X',
      type: 'change',
      body: { threadId: X, kind: 'entries', agentId: X },
      called: { feedX: ['change'], list: [], attention: [], notice: [] },
    },
    {
      row: 'entries of a subagent of thread X',
      type: 'change',
      body: { threadId: X, kind: 'entries', agentId: 'subagent' },
      called: { feedX: [], list: [], attention: [], notice: [] },
    },
    {
      row: 'state of thread Y',
      type: 'change',
      body: { threadId: Y, kind: 'state' },
      called: { feedX: [], list: ['change'], attention: [], notice: [] },
    },
    {
      row: 'deleted of thread X',
      type: 'change',
      body: { threadId: X, kind: 'deleted' },
      called: {
        feedX: ['change'],
        list: ['change'],
        attention: [],
        notice: [],
      },
    },
    {
      row: 'a kind the web does not know',
      type: 'change',
      body: { threadId: X, kind: 'archived' },
      called: { feedX: ['ready'], list: ['ready'], attention: [], notice: [] },
    },
    {
      row: 'a change that fails the schema',
      type: 'change',
      body: { kind: 'state' },
      called: { feedX: ['ready'], list: ['ready'], attention: [], notice: [] },
    },
    {
      row: 'attention',
      type: 'attention',
      body: { threadId: X, event: 'answer' },
      called: { feedX: [], list: [], attention: ['attention'], notice: [] },
    },
    {
      row: 'notice',
      type: 'notice',
      body: {
        kind: 'schedule_refused',
        path: '/schedules/s-1',
        name: 'Digest',
        refusal: 'not_accepted',
      },
      called: { feedX: [], list: [], attention: [], notice: ['notice'] },
    },
  ])(
    '$row reaches only the subscribers of its kind and thread; an unknown one reaches all as ready',
    ({ type, body, called }) => {
      let source: RawSource | undefined;
      const live = createLiveStore({
        openEventSource: () => {
          source = new RawSource();
          return source;
        },
        announcer: silentAnnouncer,
        logger: { warn: vi.fn() },
      });
      void live.watch(null);
      const seen = {
        feedX: [] as string[],
        list: [] as string[],
        attention: [] as string[],
        notice: [] as string[],
      };
      // The feed of thread X and the conversation list, as design-web subscribes them; each also listens to `ready`.
      live.onChange(
        {
          kinds: ['entries', 'state', 'summary', 'deleted'],
          threadId: X,
          agentId: X,
        },
        () => seen.feedX.push('change'),
      );
      live.onReady(() => seen.feedX.push('ready'));
      live.onChange({ kinds: ['state', 'summary', 'deleted'] }, () =>
        seen.list.push('change'),
      );
      live.onReady(() => seen.list.push('ready'));
      live.onAttention(() => seen.attention.push('attention'));
      live.onNotice(() => seen.notice.push('notice'));

      source?.send(type, JSON.stringify(body));

      expect(seen).toEqual(called);
    },
  );
});
