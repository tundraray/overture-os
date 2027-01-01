import { z } from 'zod';
import type { StoreApi } from 'zustand/vanilla';

type RelayLogger = Record<
  'info' | 'error',
  (message: string, fields: Record<string, unknown>) => void
>;

/** A frame the leading tab passes on, with its data as the stream sent it: the receiving store checks it. */
const RelayedFrameSchema = z.object({
  type: z.enum(['ready', 'change', 'attention', 'notice', 'tasks']),
  data: z.unknown(),
});

export type RelayedFrame = z.infer<typeof RelayedFrameSchema>;

export type TabRelay = {
  /** Waits to lead; `onLead` is called once this tab does, `onFrame` on each frame of another leading tab. */
  start: (handlers: {
    onLead: () => void;
    onFrame: (frame: RelayedFrame) => void;
  }) => void;
  /** Hands the lead to the next waiting tab and stops listening. */
  stop: () => void;
  leads: () => boolean;
  /** Passes a frame on to the user's other tabs; does nothing in a tab that does not lead. */
  post: (frame: RelayedFrame) => void;
};

/**
 * One live stream for all hidden tabs of a user, because a browser opens at most six HTTP/1.1 connections to a host.
 * The tab holding a Web Lock leads: it keeps its stream even when hidden and passes the frames on through a
 * `BroadcastChannel`; when it goes, the browser gives the lock to the next tab. The lock and the channel carry the
 * user's id, so a tab left open under another sign-in is not reached. Before the user is read, and without Web Locks
 * (a page served over plain HTTP), no tab leads.
 */
export function createTabRelay({
  currentUser,
  logger,
}: {
  currentUser: Pick<
    StoreApi<{ user: { id: string } | null }>,
    'getState' | 'subscribe'
  >;
  logger: RelayLogger;
}): TabRelay {
  let stopping = new AbortController();
  let channel: BroadcastChannel | null = null;
  let leading = false;

  return {
    start: ({ onLead, onFrame }) => {
      stopping = new AbortController();
      const { signal } = stopping;

      const join = (userId: string): void => {
        if (!('locks' in navigator)) return;

        const name = `live:${userId}`;
        channel = new BroadcastChannel(name);

        channel.onmessage = (message: MessageEvent<unknown>) => {
          const frame = RelayedFrameSchema.safeParse(message.data);
          if (frame.success) onFrame(frame.data);
        };

        navigator.locks
          .request(name, { signal }, () => {
            if (signal.aborted) return;

            leading = true;

            logger.info('live: this tab keeps the stream for hidden tabs', {
              userId,
            });

            onLead();
            // The lock is held until this promise settles.
            return new Promise<void>((release) => {
              signal.addEventListener('abort', () => release());
            });
          })
          .catch((error: unknown) => {
            // Stopping withdraws a request still waiting, which rejects it.
            if (!signal.aborted) {
              logger.error('live: waiting for the tab lock failed', { error });
            }
          });
      };

      const { user } = currentUser.getState();
      if (user !== null) {
        join(user.id);
        return;
      }

      const unsubscribe = currentUser.subscribe((state) => {
        if (state.user === null) return;

        unsubscribe();
        join(state.user.id);
      });

      signal.addEventListener('abort', unsubscribe);
    },
    stop: () => {
      stopping.abort();
      channel?.close();
      channel = null;
      leading = false;
    },
    leads: () => leading,
    post: (frame) => {
      if (leading) channel?.postMessage(frame);
    },
  };
}
