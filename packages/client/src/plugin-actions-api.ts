import {
  ActionCallViewSchema,
  PluginActionsSchema,
  type ActionCallBody,
  type ActionCallView,
  type PluginActions,
  type PluginActionsQuery,
} from '@overture-os/contracts';
import { apiRequest, isApiRequestError } from './api-request';
import { createCoalescedRunner } from './coalesced-runner';
import type { LiveStore } from './live-store';

const pressesRoute = (threadId: string): string =>
  `/api/threads/${encodeURIComponent(threadId)}/actions`;

/** The actions of the shipped plugins and the presses of their buttons in a conversation. */
export const pluginActionsApi = {
  /** Every shipped plugin with its actions; without a place no reason that depends on the project's folder is given. */
  list: ({
    threadId,
    projectId,
  }: PluginActionsQuery): Promise<PluginActions[]> => {
    const params = new URLSearchParams();
    if (threadId !== undefined) params.set('threadId', threadId);
    if (projectId !== undefined) params.set('projectId', projectId);
    return apiRequest({
      path:
        params.size === 0
          ? '/api/plugin-actions'
          : `/api/plugin-actions?${params.toString()}`,
      schema: PluginActionsSchema.array(),
    });
  },
  /** Runs an action or puts it in the conversation's queue; the same `callId` again joins the same press. */
  press: (threadId: string, body: ActionCallBody): Promise<ActionCallView> =>
    apiRequest({
      path: pressesRoute(threadId),
      method: 'POST',
      body,
      schema: ActionCallViewSchema,
    }),
  /** What became of an accepted press. */
  pressState: (threadId: string, callId: string): Promise<ActionCallView> =>
    apiRequest({
      path: `${pressesRoute(threadId)}/${encodeURIComponent(callId)}`,
      schema: ActionCallViewSchema,
    }),
};

/** A press whose call has ended. */
export type EndedPress = Extract<
  ActionCallView,
  { result: { kind: 'tool_result' } }
>;

const hasEnded = (view: ActionCallView): view is EndedPress =>
  view.result !== null;

/** How long after a request that got no answer it is sent again. */
const LOST_REQUEST_RETRY_MS = 3000;
/**
 * The request got no answer of the server: the network failed, or a proxy before the server answered in its place, a
 * 5xx without the message that every error of the server carries.
 */
const isUnanswered = (error: unknown): boolean =>
  isApiRequestError(error) &&
  (error.kind === 'network' ||
    (error.status !== undefined &&
      error.status >= 500 &&
      error.bodyMessage === undefined));

/** The least time between two reads of one press. */
const REREAD_INTERVAL_MS = 500;

/**
 * One press from its first request to the call's end. It is read again on each change of the conversation and each time
 * the live stream opens. A request that got no answer is sent again: until the server has answered once it is the press
 * itself with its `callId`, so the action runs once. Any other failure of a request rejects.
 */
export function pressPluginAction({
  live,
  threadId,
  body,
  onQueued,
}: {
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  threadId: string;
  body: ActionCallBody;
  /** Whether the press waits in the conversation's queue, at each answer until the call ends. */
  onQueued: (queued: boolean) => void;
}): Promise<EndedPress> {
  return new Promise((resolve, reject) => {
    let accepted = false;
    let ended = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const end = (settle: () => void): void => {
      ended = true;
      clearTimeout(retry);
      runner.cancel();
      for (const unsubscribe of unsubscribers) unsubscribe();
      settle();
    };
    const ask = async (): Promise<void> => {
      clearTimeout(retry);
      try {
        const view = await (accepted
          ? pluginActionsApi.pressState(threadId, body.callId)
          : pluginActionsApi.press(threadId, body));
        accepted = true;
        if (hasEnded(view)) end(() => resolve(view));
        else onQueued(view.call === null);
      } catch (error) {
        if (isUnanswered(error))
          retry = setTimeout(request, LOST_REQUEST_RETRY_MS);
        else end(() => reject(error));
      }
    };
    const runner = createCoalescedRunner(ask, {
      minIntervalMs: REREAD_INTERVAL_MS,
    });
    const request = (): void => {
      if (!ended) void runner.request();
    };
    const unsubscribers = [
      live.onChange({ kinds: ['entries', 'state'], threadId }, request),
      live.onReady(request),
    ];
    request();
  });
}
