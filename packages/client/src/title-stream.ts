import { createAssistantStream, type AssistantStream } from 'assistant-stream';

import { describeApiError } from './api-request';
import type { LiveStore } from './live-store';
import type { ShellStatusStore } from './shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';

/** How long the conversation is shown as waiting for its title. */
const TITLE_WAIT_MS = 15_000;

export type TitleStreamDeps = {
  api: Pick<ThreadsApiClient, 'getThread'>;
  live: Pick<LiveStore, 'onChange'>;
  status: ShellStatusStore;
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
};

/**
 * The title the server gives the conversation: it may be there already, or it comes with a `summary` change. Other
 * changes of the conversation send `summary` too, so the wait lasts until the title is there. `null` — the time is
 * over or the conversation is gone.
 */
function writtenTitle(
  remoteId: string,
  { api, live, logger }: TitleStreamDeps,
): Promise<string | null> {
  return new Promise((resolve) => {
    const finish = (title: string | null): void => {
      stopChanges();
      clearTimeout(timer);
      resolve(title);
    };

    const read = async (): Promise<void> => {
      try {
        const { title } = await api.getThread(remoteId);
        if (title !== null) finish(title);
      } catch (error) {
        const failure = describeApiError(error);
        if (failure.kind === 'not_found') {
          finish(null);
          return;
        }

        logger.warn('[web-shell] title read failed', { remoteId, ...failure });
      }
    };

    const stopChanges = live.onChange(
      { kinds: ['summary'], threadId: remoteId },
      () => void read(),
    );

    const timer = setTimeout(() => finish(null), TITLE_WAIT_MS);
    void read();
  });
}

/** Emits the conversation's title as text once the server has written it; the conversation is marked as waiting until then. */
export function createTitleStream(
  remoteId: string,
  deps: TitleStreamDeps,
): AssistantStream {
  const { setTitleWaiting } = deps.status.getState();

  return createAssistantStream(async (controller) => {
    setTitleWaiting(remoteId, true);
    const title = await writtenTitle(remoteId, deps);
    setTitleWaiting(remoteId, false);
    if (title !== null) controller.appendText(title);
  });
}
