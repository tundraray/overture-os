import {
  applyDraftPart,
  createCoalescedRunner,
  draftAfterRead,
  reasoningTimesAfterRead,
  readOpenToolEntries,
  readToEnd,
  threadRefusal,
} from '@overture-os/client';
import type {
  AgentPageView,
  HistoryQuery,
  LiveEvent,
} from '@overture-os/contracts';
import type { Desktop } from '../shared/desktop';
import type { Feed } from './conversation';
import { emptyFeed } from './conversation';

type AgentFeed = Omit<Feed, 'view'> & {
  view: AgentPageView | null;
  gone: boolean;
};
export const initialAgentFeed: AgentFeed = {
  ...emptyFeed,
  view: null,
  gone: false,
};

type AgentFeedApi = Pick<
  Desktop,
  'onEvent' | 'onAgentEvent' | 'watchAgent' | 'unwatchAgent' | 'getAgentPage'
>;
export function createAgentFeed(
  agentId: string,
  publish: (next: AgentFeed) => void,
  api: AgentFeedApi = window.desktop,
) {
  let feed = initialAgentFeed;
  let active = false;
  let generation = 0;
  let loadingEarlier = false;
  const readPage = (query: HistoryQuery) => api.getAgentPage(agentId, query);
  function patch(changes: Partial<AgentFeed>) {
    if (!active) return;
    feed = { ...feed, ...changes };
    publish(feed);
  }
  const reads = createCoalescedRunner(
    async () => {
      const version = generation;
      const { view, draft: draftAtStart } = feed;
      try {
        const { page, pages, added } = await readToEnd(
          readPage,
          view?.entries.at(-1)?.seq ?? null,
        );
        const updated = await readOpenToolEntries(
          readPage,
          view?.entries ?? [],
        );
        if (version !== generation) return;
        const previous = feed.view;
        patch({
          view: {
            ...page,
            entries: [
              ...(previous?.entries ?? []).map(
                (entry) => updated.get(entry.seq) ?? entry,
              ),
              ...added,
            ],
            hasOlder: previous?.hasOlder ?? pages[0]?.hasOlder ?? false,
          },
          draft: draftAfterRead({
            draftAtStart,
            draft: feed.draft,
            added,
            status: page.agent.status,
          }),
          reasoningTimes: reasoningTimesAfterRead({
            times: feed.reasoningTimes,
            draft: feed.draft,
            added,
            now: Date.now(),
          }),
          error: null,
          gone: false,
        });
      } catch (error) {
        if (version !== generation) return;
        if (threadRefusal(error)?.code === 'AGENT_NOT_FOUND')
          patch({ view: null, gone: true, error: null });
        else patch({ error: 'shell.notice.loadError.title' });
      }
    },
    { minIntervalMs: 0 },
  );
  function change(event: LiveEvent) {
    if (event.type !== 'change') return;
    if (
      event.data.kind === 'entries'
        ? event.data.agentId === agentId
        : event.data.threadId === feed.view?.agent.threadId
    )
      void reads.request();
  }
  function connect() {
    void api
      .watchAgent(agentId)
      .catch(() => patch({ error: 'chat.connectFailed' }));
  }
  return {
    reload: reads.request,
    connect,
    activate() {
      active = true;
      const offAgent = api.onAgentEvent((id, event) => {
        if (id !== agentId) return;
        if (event.type === 'ready') void reads.request();
        else if (event.type === 'delta' && event.data.agentId === agentId)
          patch({
            draft: applyDraftPart(feed.draft, {
              ...event.data,
              at: Date.now(),
            }),
          });
      });
      const offThread = api.onEvent((_id, event) => change(event));
      connect();
      return () => {
        active = false;
        generation++;
        reads.cancel();
        offAgent();
        offThread();
        void api.unwatchAgent(agentId);
      };
    },
    async earlier() {
      const first = feed.view?.entries[0];
      if (!first || loadingEarlier || !feed.view?.hasOlder) return;
      loadingEarlier = true;
      try {
        const page = await readPage({ beforeSeq: first.seq });
        if (feed.view)
          patch({
            view: {
              ...feed.view,
              hasOlder: page.hasOlder,
              entries: [
                ...page.entries.filter((entry) => entry.seq < first.seq),
                ...feed.view.entries,
              ],
            },
            error: null,
          });
      } catch {
        patch({ error: 'chat.loadEarlierFailed' });
      } finally {
        loadingEarlier = false;
      }
    },
  };
}
