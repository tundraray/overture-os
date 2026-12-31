import type { ChatApi } from './chat-api';
import { createCoalescedRunner } from './coalesced-runner';

/** Marks the entries seen in one opening of a conversation. A later observation retries a failed mark. */
export function createSeenMarker({
  api,
  threadId,
  onError,
}: {
  api: Pick<ChatApi, 'markSeen'>;
  threadId: string;
  onError?: (throughSeq: number, error: unknown) => void;
}) {
  let requested = 0;
  let seen = 0;

  const runner = createCoalescedRunner(
    async () => {
      const throughSeq = requested;
      if (throughSeq <= seen) return;

      try {
        await api.markSeen(threadId, throughSeq);
        seen = Math.max(seen, throughSeq);
      } catch (error) {
        onError?.(throughSeq, error);
      }
    },
    { minIntervalMs: 0 },
  );

  return {
    observe(lastSeq: number, seenThroughSeq: number) {
      seen = Math.max(seen, seenThroughSeq);
      if (lastSeq <= requested) return;

      requested = lastSeq;
      void runner.request();
    },
    cancel: runner.cancel,
  };
}
