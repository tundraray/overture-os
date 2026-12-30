import {
  ActionCallViewSchema,
  type ActionCallBody,
  type ActionCallView,
} from '@overture-os/contracts';
import { historyEntry } from '@overture-os/contracts/testing';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveChange } from './live-store';
import { pressPluginAction } from './plugin-actions-api';
import { server } from './test-setup';

const BODY: ActionCallBody = {
  callId: '6a1f0c1e-2b0f-4d0e-9f53-0d9d1c9b7a10',
  plugin: 'project_folder',
  action: 'add_note',
  args: { text: 'Buy milk' },
};
const QUEUED: ActionCallView = { call: null, result: null };
const CALL = {
  callId: BODY.callId,
  tool: 'plugin__project_folder__add_note',
  server: null,
  args: BODY.args,
};
const ENDED = ActionCallViewSchema.parse({
  call: { ...CALL, state: 'done' },
  result: historyEntry({
    seq: 2,
    kind: 'tool_result',
    content: { ...CALL, outcome: 'success' },
  }),
  value: { id: 1 },
});

/** The live stream of a page that only a test moves: `emit` tells every subscriber to read again. */
function testLive() {
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    live: {
      onReady: subscribe,
      onChange: (_filter: unknown, listener: (change: LiveChange) => void) =>
        subscribe(() => listener({ threadId: 't1', kind: 'state' })),
    },
    emit: () => {
      for (const listener of listeners) listener();
    },
    listeners,
  };
}

afterEach(() => vi.useRealTimers());

// Catches a press that a lost answer turns into a second run of the action, one that never learns its end after the
// queue, one that goes on asking once it has ended, and one that starts a failing action over and over.
describe('pressPluginAction', () => {
  it.each([
    ['a network failure', () => HttpResponse.error()],
    [
      'a 500 of the proxy',
      () => HttpResponse.text('Internal Server Error', { status: 500 }),
    ],
  ])(
    'repeats a press lost to %s with its call id, waits in the queue and ends with the call',
    async (_, lost) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const pressed: unknown[] = [];
      let state: ActionCallView = QUEUED;
      server.use(
        http.post('/api/threads/t1/actions', async ({ request }) => {
          pressed.push(await request.json());
          return pressed.length === 1
            ? lost()
            : HttpResponse.json(QUEUED, { status: 202 });
        }),
        http.get(`/api/threads/t1/actions/${BODY.callId}`, () =>
          HttpResponse.json(state),
        ),
      );
      const { live, emit, listeners } = testLive();
      const onQueued = vi.fn();

      const press = pressPluginAction({
        live,
        threadId: 't1',
        body: BODY,
        onQueued,
      });
      await vi.waitFor(() => expect(pressed).toHaveLength(1));
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(1000);
        expect(onQueued).toHaveBeenCalledWith(true);
      });
      expect(pressed).toEqual([BODY, BODY]);

      state = ENDED;
      emit();
      await vi.advanceTimersByTimeAsync(1000);
      await expect(press).resolves.toMatchObject({ value: { id: 1 } });
      expect(listeners.size).toBe(0);
    },
  );

  it('ends a press the server failed on instead of sending it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let requests = 0;
    server.use(
      http.post('/api/threads/t1/actions', () => {
        requests += 1;
        return HttpResponse.json(
          { statusCode: 500, message: 'Internal server error' },
          { status: 500 },
        );
      }),
    );
    const { live, listeners } = testLive();

    await expect(
      pressPluginAction({
        live,
        threadId: 't1',
        body: BODY,
        onQueued: vi.fn(),
      }),
    ).rejects.toMatchObject({ status: 500 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toBe(1);
    expect(listeners.size).toBe(0);
  });
});
