'use client';

import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import type { HistoryEntry, HistoryQuery } from '@overture-os/contracts';
import {
  sourceKeyOf,
  type FeedSource,
  type ThreadsApiClient,
  feedAgentIdOf,
  feedViewOf,
  mcpAppCallOf,
} from '@overture-os/client';
import { TabState } from '../../../tab-state';
import { useResource } from '../../../use-resource';
import { useReadErrors } from '../../../read-errors';
import { isNotFound } from '../../../admin-errors';
import { McpAppTabBody } from './mcp-app-frame';
import { useShellServices } from '../../../lib/shell/shell-services';

/** Where a widget stands: its feed's source and its call's `callId` (feed-widget.md, «Вкладка панели»). */
type McpAppKey = { source: FeedSource; callId: string };

/** The call with its widget and the agent whose `mcp-apps` route serves it. */
type McpAppCall = {
  part: ToolCallMessagePartProps;
  serverId: string;
  agentId: string;
};

/** The panel's copy is a finished call: nothing gives it a result or an answer. */
const finishedCall = (): never => {
  throw new Error('A widget call in the panel takes no result');
};

/**
 * The call `callId` of the source's history (chat-forms KD-5): its windows are read from the latest back until they
 * hold the call and its result, so the call is found however far back it stands. Null when the history has no such
 * call with a widget.
 */
async function readMcpAppCall(
  api: ThreadsApiClient,
  { source, callId }: McpAppKey,
): Promise<McpAppCall | null> {
  let entries: readonly HistoryEntry[] = [];
  let query: HistoryQuery = {};
  for (;;) {
    const page =
      source.kind === 'agent'
        ? await api.getAgentPage(source.agentId, query)
        : await api.getConversation(source.threadId, query);
    const view = feedViewOf(page);
    entries = [...page.entries, ...entries];
    const part = mcpAppCallOf(entries, callId);
    const serverId = part?.mcp?.app?.serverId;
    if (part !== null && serverId !== undefined)
      return {
        part: {
          ...part,
          toolCallId: callId,
          args: part.args ?? {},
          argsText: part.argsText ?? '',
          status: { type: 'complete' },
          addResult: finishedCall,
          resume: finishedCall,
          respondToApproval: finishedCall,
        },
        serverId,
        agentId: feedAgentIdOf(view),
      };
    const first = page.entries[0];
    if (!page.hasOlder || first === undefined) return null;
    query = { beforeSeq: first.seq };
  }
}

/**
 * FW-05: the widget of a call on the whole body of its tab (mcp-app-frame.md, «Во вкладке панели»), drawn by the same
 * renderer as in the feed, with the FW-03 states. Read once: a finished call does not change.
 */
export function McpAppTab({
  app,
  onClose,
}: {
  app: McpAppKey;
  onClose: () => void;
}) {
  const { apiClient } = useShellServices();
  const call = useResource(
    () => readMcpAppCall(apiClient, app),
    `${sourceKeyOf(app.source)}|${app.callId}`,
    'chat',
    useReadErrors(),
  );
  return (
    <TabState
      resource={call}
      gone="other"
      onClose={onClose}
      isNotFound={isNotFound}
    >
      {({ part, serverId, agentId }) => (
        <McpAppTabBody part={part} serverId={serverId} agentId={agentId} />
      )}
    </TabState>
  );
}
