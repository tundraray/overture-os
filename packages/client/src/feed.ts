import { endsTurn, SAVE_FILE_TOOL } from '@overture-os/contracts';
import type {
  AgentNode,
  AgentStatus,
  AnswerToolCall,
  ChatStatus,
  BackgroundScript,
  ConversationView,
  FileSummary,
  HistoryEntry,
  LiveDelta,
  LiveEvent,
} from '@overture-os/contracts';
import type { Draft } from './draft';

/** An identifier is reserved before the first send. A ready event at that point has no history to read. */
export function createThreadFeed(
  threadId: string,
  feed: {
    hasHistory(): boolean;
    load(): void;
    deleted(): void;
    applyDelta(delta: LiveDelta): void;
  },
) {
  return (event: LiveEvent): void => {
    switch (event.type) {
      case 'ready':
        if (feed.hasHistory()) feed.load();
        return;
      case 'change': {
        const { threadId: target, kind, agentId } = event.data;
        if (target !== threadId || kind === 'documents') return;
        if (kind === 'entries' && agentId !== threadId) return;
        if (kind === 'deleted') feed.deleted();
        else feed.load();
        return;
      }
      case 'delta':
        if (event.data.agentId === threadId) feed.applyDelta(event.data);
    }
  };
}

export const seqPartId = (seq: number): string => `seq-${seq}`;

/** A saved file belongs immediately after its call in the answer. */
export const savesFile = (call: AnswerToolCall): boolean =>
  call.server === null && call.tool === SAVE_FILE_TOOL;

type TextEntry = Extract<
  HistoryEntry,
  { kind: 'task' | 'user_message' | 'agent_message' | 'model_answer' }
>;

export function messageOf(entry: TextEntry) {
  return {
    id: seqPartId(entry.seq),
    role:
      entry.kind === 'model_answer'
        ? ('assistant' as const)
        : ('user' as const),
    text: entry.content.text,
  };
}

export const STOP_EVENTS: ReadonlySet<string> = new Set([
  'interrupted',
  'stopped',
]);

export type TurnTime = {
  streamStartTime: number;
  firstTokenTime?: number;
  totalStreamTime: number;
};

/** Only the last answer of a turn gets a time. A report can wake the same turn after an earlier answer. */
export function turnTimes(
  entries: readonly HistoryEntry[],
): ReadonlyMap<number, TurnTime> {
  const times = new Map<number, TurnTime>();
  let start: number | undefined;
  let firstToken: string | null | undefined;
  let last: number | undefined;
  for (const [index, entry] of entries.entries()) {
    if (
      entry.kind === 'task' ||
      entry.kind === 'user_message' ||
      entry.kind === 'agent_message'
    ) {
      start = Date.parse(
        entry.kind === 'agent_message'
          ? entry.createdAt
          : (entry.content.sentAt ?? entry.createdAt),
      );
      firstToken = undefined;
      last = undefined;
      continue;
    }
    if (entry.kind === 'event' && endsTurn(entry)) start = undefined;
    // A report alone or a window starting midway has no known start.
    if (start === undefined || entry.kind !== 'model_answer') continue;
    if (firstToken === undefined) firstToken = entry.content.firstTokenAt;
    if (!endsTurn(entry)) continue;
    if (last !== undefined) times.delete(last);
    const next = entries[index + 1];
    if (next?.kind === 'event' && STOP_EVENTS.has(next.content.event)) continue;
    last = entry.seq;
    times.set(entry.seq, {
      streamStartTime: start,
      ...(firstToken === null
        ? {}
        : { firstTokenTime: Date.parse(firstToken) - start }),
      totalStreamTime: Date.parse(entry.createdAt) - start,
    });
  }
  return times;
}

export function chatMessages(
  view: ConversationView | null,
  draft: Draft | null,
) {
  const messages = [];
  const entries = view?.entries ?? [];
  const saved = new Map<string, FileSummary>();
  for (const entry of entries) {
    if (entry.kind === 'tool_result' && entry.content.file)
      saved.set(entry.content.callId, entry.content.file);
  }
  for (const entry of entries) {
    if (
      entry.kind === 'task' ||
      entry.kind === 'user_message' ||
      entry.kind === 'agent_message' ||
      entry.kind === 'model_answer'
    ) {
      const message = messageOf(entry);
      const files =
        entry.kind === 'model_answer'
          ? entry.content.toolCalls.flatMap((call) => {
              const file = savesFile(call) && saved.get(call.callId);
              return file ? [file] : [];
            })
          : 'files' in entry.content
            ? entry.content.files
            : [];
      if (message.text || files.length > 0)
        messages.push({ ...message, text: message.text ?? '', files, entry });
    }
  }
  if (draft?.text)
    messages.push({
      entry: null,
      id: draft.generationId,
      role: 'assistant' as const,
      text: draft.text,
      files: [],
    });
  return messages;
}

export const isActive = (status: ChatStatus | AgentStatus): boolean =>
  status === 'working' || status === 'awaiting_confirmation';

const treeActive = (nodes: readonly AgentNode[]): boolean =>
  nodes.some((node) => isActive(node.status) || treeActive(node.children));

export function canForkThread(
  view: Pick<ConversationView, 'thread' | 'chat'> & {
    scripts: readonly BackgroundScript[];
  },
  agents: readonly AgentNode[],
) {
  return (
    view.thread.forkable &&
    !isActive(view.chat.status) &&
    !treeActive(agents) &&
    !view.scripts.some((script) => script.state === 'running')
  );
}

/** A user's own message sent from the composer: a task or a message of theirs that no schedule sent. */
export function isComposerMessage(
  custom: Record<string, unknown> | undefined,
): boolean {
  const kind = custom?.['kind'];
  return (kind === 'task' || kind === 'user') && custom?.['schedule'] == null;
}

/**
 * A message the arrow up and the star take — the user's own from the composer, with visible
 * text, and not the start message (`task`) of a conversation linked to a tracker task.
 */
export function isOwnTextMessage(
  message: { text: string; custom: Record<string, unknown> | undefined },
  trackerTask: boolean,
): boolean {
  const { text, custom } = message;
  return (
    isComposerMessage(custom) &&
    text.trim() !== '' &&
    !(trackerTask && custom?.['kind'] === 'task')
  );
}
