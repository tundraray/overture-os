import {
  endsTurn,
  mentionRefOf,
  sameMentionRef,
  type AgentNode,
  type AgentStatus,
  type ChatStatus,
  type BackgroundScript,
  type ConversationView,
  type FileSummary,
  type HistoryEntry,
  type LiveDelta,
  type LiveEvent,
  type Mention,
  type MentionRef,
  type ShownMentionRef,
  type ToolSource,
} from '@overture-os/contracts';

export type MessageMention = {
  ref: ShownMentionRef;
  title: string | null;
  unavailable: boolean;
};

/** Snapshot files belong to their mention. Only independent attachments get a file tile. */
export function mentionsAndTiles(
  {
    files,
    mentions,
  }: { files: readonly FileSummary[]; mentions: readonly Mention[] },
  unavailable: readonly MentionRef[],
): { files: FileSummary[]; mentions: MessageMention[] } {
  return {
    files: files.filter(
      (file) => !mentions.some((mention) => mention.fileId === file.id),
    ),
    mentions: mentions.map((mention) => {
      const ref = mentionRefOf(mention);
      return {
        ref,
        title: mention.title,
        unavailable:
          ref.id === null ||
          mention.title === null ||
          unavailable.some((other) => sameMentionRef(other, ref)),
      };
    }),
  };
}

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
      entry.kind === 'agent_message' ||
      (entry.kind === 'notice' && entry.content.news !== undefined)
    ) {
      start = Date.parse(
        entry.kind === 'task' || entry.kind === 'user_message'
          ? (entry.content.sentAt ?? entry.createdAt)
          : entry.createdAt,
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

export function sourcesByNumber(sources: readonly ToolSource[]): ToolSource[] {
  const latest = new Map(sources.map((source) => [source.number, source]));
  return [...latest.values()].sort((a, b) => a.number - b.number);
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

export const FEED_PART = {
  document: 'document',
  event: 'event',
  answerRefused: 'answer-refused',
  news: 'news',
  testRunCard: 'test-run-card',
  trainingCard: 'training-card',
  trainingRound: 'training-round',
  queued: 'queued',
  cliOffline: 'cli-offline',
} as const;
