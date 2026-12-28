import { NOTEPAD_CREATE_TOOL } from '@overture-os/contracts';
import {
  createdDocumentCard,
  draftDocumentCard,
  reportDocumentOf,
  type DocumentCardData,
} from './document-feed';
import { endsTurn, mentionRefOf, sameMentionRef } from '@overture-os/contracts';
import type {
  AgentNode,
  AgentPageView,
  AgentStatus,
  ChatStatus,
  BackgroundScript,
  ConversationView,
  FileSummary,
  HistoryEntry,
  LiveDelta,
  LiveEvent,
  Mention,
  MentionRef,
  ToolSource,
} from '@overture-os/contracts';
import type { Draft, ReasoningTime } from './draft';
import { isChatFailureReason } from './chat-failure-reason';
import {
  decisionsByCallOf,
  draftToolProgress,
  fileNamesOf,
  savesFile,
  toolProgress,
  toolResultsOf,
} from './tool-progress';

export type MessageMention = {
  ref: MentionRef;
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

export function sourcesByNumber(sources: readonly ToolSource[]): ToolSource[] {
  const latest = new Map(sources.map((source) => [source.number, source]));
  return [...latest.values()].sort((a, b) => a.number - b.number);
}

export function chatMessages(
  view: ConversationView | AgentPageView | null,
  draft: Draft | null,
  reasoningTimes?: ReadonlyMap<number, ReasoningTime>,
) {
  const messages = [];
  let turnSources: ToolSource[] = [];
  let turnKey = view?.entries[0]?.seq.toString() ?? draft?.generationId ?? '';
  const entries = view?.entries ?? [];
  const reports = new Map(
    entries.flatMap((entry) =>
      entry.kind === 'child_report'
        ? [
            [
              entry.content.agentId,
              { ...entry.content, createdAt: entry.createdAt },
            ] as const,
          ]
        : [],
    ),
  );
  const fileNames = fileNamesOf(entries);
  const results = toolResultsOf(entries, view?.scripts ?? []);
  const decisions =
    view &&
    decisionsByCallOf(
      view.decisions,
      'agent' in view ? view.agent.agentId : view.chat.rootAgentId,
    );
  const thread = view && 'thread' in view ? view.thread : null;
  const inheritedThrough = thread?.forkedFrom?.throughSeq ?? 0;
  // A report follows the step that launched its writer; outside this history window it keeps its own position.
  const launchSteps = new Map<string, number>();
  const reported = new Map<
    number,
    { entry: HistoryEntry; card: DocumentCardData }[]
  >();
  if (thread) {
    for (const entry of entries) {
      if (entry.kind === 'model_answer' && entry.seq > inheritedThrough) {
        for (const call of entry.content.toolCalls) {
          for (const agent of call.agentIds ?? [])
            launchSteps.set(agent, entry.seq);
        }
      } else if (entry.kind === 'child_report') {
        const card = reportDocumentOf(entry, inheritedThrough);
        if (!card) continue;
        const seq = launchSteps.get(entry.content.agentId) ?? entry.seq;
        const list = reported.get(seq) ?? [];
        list.push({ entry, card });
        reported.set(seq, list);
      }
    }
  }
  const docRow = (
    id: string,
    entry: HistoryEntry | null,
    document: DocumentCardData,
  ) => ({
    id,
    entry,
    document,
    role: 'document' as const,
    turnKey,
    text: '',
    files: [],
  });
  for (const entry of entries) {
    if (
      entry.kind === 'task' ||
      entry.kind === 'user_message' ||
      entry.kind === 'agent_message'
    ) {
      turnKey = String(entry.seq);
      turnSources = [];
    }
    if (entry.kind === 'task' || entry.kind === 'user_message') {
      const tiles = mentionsAndTiles(
        entry.content,
        view && 'unavailableMentions' in view ? view.unavailableMentions : [],
      );
      if (entry.content.text || tiles.files.length || tiles.mentions.length)
        messages.push({
          ...messageOf(entry),
          ...tiles,
          role: 'user' as const,
          entry,
        });
    } else if (
      entry.kind === 'agent_message' ||
      entry.kind === 'model_answer'
    ) {
      if (entry.kind === 'model_answer' && entry.content.reasoning) {
        messages.push({
          id: 'reasoning-' + entry.content.generationId,
          turnKey,
          role: 'reasoning' as const,
          entry,
          files: [],
          text: entry.content.reasoning,
          timing: reasoningTimes?.get(entry.seq),
          writing: false,
        });
      }
      if (entry.content.text)
        messages.push({
          ...messageOf(entry),
          files: [],
          mentions: [],
          sources: turnSources,
          turnKey,
          entry,
        });
      if (entry.kind !== 'model_answer') continue;
      for (const call of entry.content.toolCalls) {
        const result = results.get(call.callId);
        const sources = result?.sources ?? [];
        if (sources.length)
          turnSources = sourcesByNumber([...turnSources, ...sources]);
        const progress = toolProgress(
          call,
          result,
          decisions?.get(call.callId),
          fileNames,
        );
        const card =
          thread && call.tool === NOTEPAD_CREATE_TOOL
            ? createdDocumentCard(
                progress.args,
                progress.artifact,
                progress.result,
                entry.seq <= inheritedThrough,
              )
            : null;
        if (card) {
          messages.push(docRow(call.callId, entry, card));
          continue;
        }
        messages.push({
          id: call.callId,
          role: 'tool' as const,
          turnKey,
          text: '',
          entry,
          files: savesFile(call) && result?.file ? [result.file] : [],
          sources,
          launch:
            entry.seq > inheritedThrough && call.agentIds?.length
              ? {
                  agentIds: call.agentIds,
                  reports: call.agentIds.flatMap((id) => reports.get(id) ?? []),
                  callId: call.callId,
                  toolName: call.tool,
                  args: call.args,
                }
              : null,
          progress,
          createdAt: entry.createdAt,
        });
      }
    } else if (
      entry.kind === 'event' &&
      (entry.content.event === 'compacted' ||
        (entry.content.event === 'continued' && view && 'agent' in view) ||
        entry.content.event === 'compaction_failed')
    ) {
      messages.push({
        id: seqPartId(entry.seq),
        role: 'compaction' as const,
        turnKey,
        event: entry.content.event,
        text: '',
        files: [],
        entry,
      });
    } else if (
      view &&
      'agent' in view &&
      entry.kind === 'event' &&
      (entry.content.event === 'stopped' ||
        entry.content.event === 'interrupted' ||
        entry.content.event === 'stopped_with_parent' ||
        entry.content.event === 'failed')
    ) {
      messages.push({
        id: seqPartId(entry.seq),
        entry,
        role: 'agent-event' as const,
        event: entry.content.event,
        turnKey,
        text: '',
        files: [],
      });
    } else if (
      entry.kind === 'event' &&
      entry.content.event === 'failed' &&
      isChatFailureReason(entry.content.reason)
    ) {
      messages.push({
        id: seqPartId(entry.seq),
        role: 'failure' as const,
        turnKey,
        text: '',
        files: [],
        entry,
      });
    }
    for (const report of reported.get(entry.seq) ?? []) {
      messages.push(
        docRow(
          'report-document-' + report.entry.seq,
          report.entry,
          report.card,
        ),
      );
    }
    if (
      endsTurn(entry) &&
      (entry.kind === 'event' || entry === entries.at(-1))
    ) {
      turnSources = [];
      turnKey = 'after-' + entry.seq;
    }
  }
  if (draft?.reasoning) {
    messages.push({
      id: 'reasoning-' + draft.generationId,
      turnKey,
      role: 'reasoning' as const,
      entry: null,
      files: [],
      text: draft.reasoning,
      writing: draft.textAt === null && draft.calls.length === 0,
      timing:
        draft.reasoningAt === null
          ? undefined
          : {
              startedAt: draft.reasoningAt,
              completedAt: draft.textAt ?? draft.calls[0]?.at,
            },
    });
  }
  if (draft?.text)
    messages.push({
      entry: null,
      id: draft.generationId,
      role: 'assistant' as const,
      text: draft.text,
      turnKey,
      sources: turnSources,
      files: [],
    });
  for (const call of draft?.calls ?? []) {
    const progress = draftToolProgress(call);
    const card =
      thread && call.tool === NOTEPAD_CREATE_TOOL
        ? draftDocumentCard(call.args, progress.artifact)
        : null;
    if (card) {
      messages.push(docRow(call.callId, null, card));
      continue;
    }
    messages.push({
      id: call.callId,
      role: 'tool' as const,
      turnKey,
      text: '',
      files: [],
      entry: null,
      sources: [],
      launch: null,
      progress,
      createdAt: new Date(call.at).toISOString(),
    });
  }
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

export const FEED_PART = {
  document: 'document',
  event: 'event',
  answerRefused: 'answer-refused',
  testRunCard: 'test-run-card',
  trainingCard: 'training-card',
  trainingRound: 'training-round',
  queued: 'queued',
} as const;
