import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  AskUserArgsSchema,
  ChatRecordToolSchema,
  CREATE_RECORD_TOOL,
  DELETE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  LIBRARY_RECORD_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LibraryRecordCardSchema,
  MANAGE_SCHEDULE_TOOL,
  MANAGE_TASK_TOOL,
  NOTEPAD_CREATE_TOOL,
  PROPOSE_STEPS_TOOL,
  READ_FILE_TOOL,
  SAVE_FILE_TOOL,
  SCHEDULE_ACCESS_DROPPED_LINE,
  ScheduleToolActionSchema,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  TaskToolActionSchema,
  type AgentNode,
  type AgentPageView,
  type AgentStatus,
  type AgentView,
  type AgentWaitReason,
  type AnswerToolCall,
  type ChatRecordTool,
  type ChatStatus,
  type ChipRecord,
  type Confirmation,
  type ConversationView,
  type DeltaKind,
  type FileSummary,
  type HistoryEntry,
  type LibraryRecordCard,
  type Mention,
  type MentionRef,
  type PendingMessage,
  type ScheduleMark,
  type ScheduleToolAction,
  type TaskToolAction,
  type TestRunSummary,
  type ToolCallState,
  type TrainingRound,
  type TRAINER_TOOLS,
  type ToolOutcome,
  type ToolRefusalReason,
  mentionRefOf,
  parseDocumentLine,
  parseTaskDoneLine,
  parseTaskLine,
  sameMentionRef,
} from '@overture-os/contracts';
import type { ThreadMessageLike } from '@assistant-ui/react';
import type { Pill } from '@/features/chat/composer-seed';
import {
  isChatFailureReason,
  type ChatFailureReason,
} from '@/features/admin/access-texts';
import type {
  Announcement,
  AnnouncementValues,
} from '@/lib/live/announcer-store';

/**
 * The feed rule (design-web.md, KD-3, KD-4): pure functions from what the
 * FeedStore holds to assistant-ui messages, the tray and the controls. Nothing here reads a store.
 */

// ---------------------------------------------------------------------------------------------------
// Inputs

/**
 * A conversation or an agent page with every history entry read so far. `hasOlder` — entries older than the first
 * one read exist (live-feed KD-2): the feed holds a window, not the start of the history.
 */
export type FeedView = { hasOlder: boolean } & (
  | {
      kind: 'thread';
      threadId: string;
      /** The conversation's summary: the fork's source and boundary (create-and-test KD-9). */
      thread: ConversationView['thread'];
      chat: ConversationView['chat'];
      entries: readonly HistoryEntry[];
      pending: readonly PendingMessage[];
      decisions: readonly Confirmation[];
      /** Direct children of the root. */
      children: readonly AgentNode[];
      /** The record the conversation last touched (KD-6); null while it has touched none. */
      focus: ConversationView['focus'];
      /** The training this conversation belongs to (self-learning KD-3); null outside a training tree. */
      training: ConversationView['training'];
      /** The root's «seen through» mark at the latest read (improvements KD-4). */
      seenThroughSeq: number;
      /** The tracker task the conversation is linked to, its title as of the latest read (task-tracker KD-5). */
      trackerTask: ConversationView['trackerTask'];
      /** The mention references the employee cannot open now, as of the latest read (composer-context DC-5). */
      unavailableMentions: ConversationView['unavailableMentions'];
      /** The `seq` of the read entries whose text is starred (composer-context KD-6). */
      starredSeqs: ConversationView['starredSeqs'];
      /** The conversation's delayed messages by term, as of the latest read (composer-context KD-5). */
      delayed: ConversationView['delayed'];
    }
  | {
      kind: 'agent';
      agent: AgentPageView['agent'];
      entries: readonly HistoryEntry[];
      pending: readonly PendingMessage[];
      decisions: readonly Confirmation[];
      children: readonly AgentNode[];
      training: AgentPageView['training'];
    }
);

/** A deep agent's run: started from a deep agent record and not as one of its subagents. */
export function isDeepAgentRun(agent: Pick<AgentView, 'origin'>): boolean {
  return agent.origin?.kind === 'deep_agent' && agent.origin.subagent === null;
}

/**
 * A page reports `starredSeqs` and `unavailableMentions` for its own entries only (composer-context DC-5, KD-6): a view
 * read in several pages joins theirs to its own. An agent page has neither.
 */
export function joinWindowMarks(
  view: FeedView,
  pages: readonly (ConversationView | AgentPageView)[],
): FeedView {
  if (view.kind !== 'thread') return view;
  const starred = new Set(view.starredSeqs);
  const unavailable = [...view.unavailableMentions];
  for (const page of pages) {
    if (!('chat' in page)) continue;
    for (const seq of page.starredSeqs) starred.add(seq);
    for (const ref of page.unavailableMentions)
      if (!unavailable.some((other) => sameMentionRef(other, ref)))
        unavailable.push(ref);
  }
  return {
    ...view,
    starredSeqs: [...starred],
    unavailableMentions: unavailable,
  };
}

/** The view of one page read, with that page's entries and its `hasOlder`. */
export function feedViewOf(page: ConversationView | AgentPageView): FeedView {
  if ('chat' in page) {
    return {
      kind: 'thread',
      hasOlder: page.hasOlder,
      threadId: page.thread.id,
      thread: page.thread,
      chat: page.chat,
      entries: page.entries,
      pending: page.pending,
      decisions: page.decisions,
      children: page.agents,
      focus: page.focus,
      training: page.training,
      seenThroughSeq: page.seenThroughSeq,
      trackerTask: page.trackerTask,
      unavailableMentions: page.unavailableMentions,
      starredSeqs: page.starredSeqs,
      delayed: page.delayed,
    };
  }
  return {
    kind: 'agent',
    hasOlder: page.hasOlder,
    agent: page.agent,
    entries: page.entries,
    pending: page.pending,
    decisions: page.decisions,
    children: page.children,
    training: page.training,
  };
}

/**
 * The conversation has no task yet (live-feed KD-3): no `task` entry was read and nothing older than the feed exists.
 * A window of a long conversation lacks the task entry, yet the conversation has one.
 */
export function lacksTask(view: FeedView): boolean {
  return !view.hasOlder && !view.entries.some((entry) => entry.kind === 'task');
}

/** The `seq` the feed starts at while older entries exist (live-feed KD-3); null when it holds the history's start. */
export function windowStartOf(view: FeedView): number | null {
  return view.hasOlder ? (view.entries[0]?.seq ?? null) : null;
}

/**
 * A message the server accepted (202) and the next re-read has not shown yet (KD-4), or a message waiting in the tray
 * for its files before it goes (conversation-files KD-3).
 */
export type OptimisticEntry = {
  localId: string;
  text: string;
  /** How many files the message carries (conversation-files MC-6). */
  files: number;
  /** The accepted message's files in their order, shown on it until the re-read (conversation-files DD §C3); none while it waits. */
  attached: readonly FileSummary[];
  /** Not sent yet: it waits for its files or for a message before it; a re-read never retires it. */
  waiting: boolean;
  /** The tray for a busy agent; the end of the feed for an idle one. */
  place: 'tray' | 'feed';
  /** From the 202; null for a conversation's first message. */
  messageId: string | null;
  /** The conversation's first message: leaves when the `task` entry appears. */
  first: boolean;
  /** The record chip the message was sent with (KD-5); absent for a message without one. */
  record?: ChipRecord | null;
  /** The field's pills the message was sent with, shown on it until the re-read (composer-context Flow 1); absent — none. */
  pills?: readonly Pill[];
  createdAt: string;
};

/** A part of `delta`: `offset` is the length of its kind's text before it, `at` — when it came (ms). */
export type DraftPart = {
  kind: DeltaKind;
  offset: number;
  text: string;
  at: number;
};

/**
 * The observed model call as its parts arrive (model-catalogue KD-5): the answer's text and the reasoning, each with
 * the time its first part came — the reasoning row's duration until the step is stored.
 */
export type Draft = {
  text: string;
  reasoning: string;
  textAt: number | null;
  reasoningAt: number | null;
};

const EMPTY_DRAFT: Draft = {
  text: '',
  reasoning: '',
  textAt: null,
  reasoningAt: null,
};

/**
 * For each kind on its own: `offset` 0 starts that kind anew, an `offset` equal to its length appends, any other
 * part is dropped — a part delivered twice or after a gap neither doubles nor loses text, and the answer's first
 * part keeps the reasoning before it.
 */
export function applyDraftPart(
  draft: Draft | null,
  part: DraftPart,
): Draft | null {
  const current = draft ?? EMPTY_DRAFT;
  if (part.kind === 'text') {
    if (part.offset === 0)
      return { ...current, text: part.text, textAt: part.at };
    return part.offset === current.text.length
      ? { ...current, text: current.text + part.text }
      : draft;
  }
  if (part.offset === 0)
    return { ...current, reasoning: part.text, reasoningAt: part.at };
  return part.offset === current.reasoning.length
    ? { ...current, reasoning: current.reasoning + part.text }
    : draft;
}

const sameDraft = (a: Draft | null, b: Draft | null): boolean =>
  a?.text === b?.text && a?.reasoning === b?.reasoning;

/**
 * The draft after a successful read: new entries replace it, and a view whose agent is not `working`
 * says no model step is in flight, so a draft the read found (a `delta` that came after its stored
 * answer) is a leftover. A draft whose answer or reasoning changed while the read was on the way belongs to a step
 * that started after the server built the view, and stays.
 */
export function draftAfterRead({
  draftAtStart,
  draft,
  added,
  view,
}: {
  draftAtStart: Draft | null;
  draft: Draft | null;
  added: number;
  view: FeedView;
}): Draft | null {
  if (added > 0) return null;
  const status: ChatStatus | AgentStatus =
    view.kind === 'thread' ? view.chat.status : view.agent.status;
  return status !== 'working' && sameDraft(draft, draftAtStart) ? null : draft;
}

// ---------------------------------------------------------------------------------------------------
// Data parts: what the feed components (RunCard, AgentReport, EventLine) receive

/** Names of the `data-*` parts; a component is picked by `MessagePrimitive.Parts` `data.by_name`. */
export const FEED_PART = {
  runCard: 'run-card',
  report: 'report',
  document: 'document',
  event: 'event',
  answerRefused: 'answer-refused',
  offer: 'offer',
  plan: 'plan',
  testRunCard: 'test-run-card',
  trainingCard: 'training-card',
  trainingRound: 'training-round',
  scheduleCard: 'schedule-card',
  taskCard: 'task-card',
  queued: 'queued',
  file: 'file',
} as const;

/** The deep agent card also shows the question of the brief that started it (agent-run-card.md, part 4). */
export type RunCardPartData = AgentNode & { briefQuestion?: string };
/** The record tools that change a record: their refusal reads "Not saved:" and the platform's text (KD-4). */
export const RECORD_CHANGE_TOOLS: ReadonlySet<string> = new Set<ChatRecordTool>(
  [CREATE_RECORD_TOOL, EDIT_RECORD_TOOL, DELETE_RECORD_TOOL],
);

/** One of the chat's record tools (deep-agents design-agent-types.md). */
export function isRecordTool(toolName: string): toolName is ChatRecordTool {
  return ChatRecordToolSchema.safeParse(toolName).success;
}

/** The content of a `library.record` card; null for any other decision and for content outside the contract. */
export function recordCardOf(
  confirmation: Confirmation,
): LibraryRecordCard | null {
  if (confirmation.kind !== LIBRARY_RECORD_CONFIRMATION) return null;
  const card = LibraryRecordCardSchema.safeParse(confirmation.content);
  return card.success ? card.data : null;
}
export type ReportPartData = Extract<
  HistoryEntry,
  { kind: 'child_report' }
>['content'] & {
  createdAt: string;
  /** The report's entry: with the feed's source it is the key of its tab (feed-widgets KD-4). */
  seq: number;
  /** Copied into a fork: its agent's conversation and document stay with the source (KD-9). */
  inherited: boolean;
};

/**
 * The notepad document a report names, a part of its own right after the report (feed-widgets KD-1): its card reads
 * the document of the feed's conversation; an inherited one stays with the source conversation and is not read.
 */
export type DocumentPartData = {
  documentId: number;
  title: string;
  inherited: boolean;
};

/** The trainer's "There is a similar agent" card (create-and-test KD-4): the state from the summary, the time of the call. */
export type OfferPartData = {
  offer: NonNullable<TestRunSummary['offer']>;
  createdAt: string;
  /** The trainer's answer that made the call: with the call it is the key of the card's tab (feed-widgets KD-4). */
  seq: number;
};

/** The trainer's "Plan" card: the state from the summary, the plan from the call's arguments. */
export type PlanPartData = {
  plan: TestRunSummary['plans'][number];
  createdAt: string;
  /** The trainer's answer that made the call: with the call it is the key of the card's tab (feed-widgets KD-4). */
  seq: number;
  name: string;
  description: string;
  servers: readonly string[];
  tests: readonly { task: string; expected: string }[];
};

/** A test run card (KD-5): its rounds, numbered from 1; `last` shows the run's status and step. */
export type TestRunCardPartData = {
  createdAt: string;
  first: boolean;
  last: boolean;
  rounds: readonly (TestRunSummary['rounds'][number] & { number: number })[];
};
/**
 * A training's card (trainer-continue KD-5): one per training of the conversation in the read window. `number` counts
 * back from the latest card, which is `training.round`; the latest card follows `TrainingView`, an earlier one shows
 * the result its `notice` left.
 */
export type TrainingCardPartData = {
  number: number;
  /** The training's agent, kept after its deletion (`training.agentName`). */
  name: string;
  last: boolean;
  /** The training's result from its `notice` entry; null — it left none (no version, or not ended yet). */
  result: TrainingRound | null;
};

/** The trainer's line with a training's result (trainer-continue KD-5), from the `notice` entry's `trainingRound`. */
export type TrainingRoundPartData = {
  createdAt: string;
  /** null — the training ended without a version. */
  result: TrainingRound | null;
};

/** The schedule card of a successful `manage_schedule` call (chat-scheduling KD-1), read from the call and its result. */
export type ScheduleCardPartData = {
  /** The schedule of the call: the first line of its result, `Schedule <id>: <name>`. */
  scheduleId: string;
  name: string;
  /** The call's `args.action`: the result word of a pause or a resume; a delete reads nothing. */
  action: ScheduleToolAction;
  /** The result's second line is `SCHEDULE_ACCESS_DROPPED_LINE`: the change took full access away. */
  accessDropped: boolean;
};
/** The task card of a successful `manage_task` call (tracker-chat KD-4), read from the call and its result. */
export type TaskCardPartData = {
  /** The task of the call: the first line of its result, `Task <id>: <title>`. */
  taskId: string;
  title: string;
  /** The call's `args.action`: the card's result word. */
  action: TaskToolAction;
  /** The result's second line says the comment went to the agent too (tracker-chat design-extras.md KD-5). */
  forwarded: boolean;
  /** The agent of a delegation by the result's second line: its name, `null` — the chat agent; absent otherwise. */
  agent?: string | null;
};
/** The event's `model` is the model of a `failed` event's call, which QS-01 and the provider line name (turn-context KD-8). */
export type EventPartData = Extract<
  HistoryEntry,
  { kind: 'event' }
>['content'] & { createdAt: string };

/**
 * An agent's refused answer (uxrd.md MC-15), from the `notice` entry: the final subagent whose completed report
 * is lacking.
 */
export type AnswerRefusedPartData = {
  createdAt: string;
  missingReport: string;
};

/** The queued row (turn-context KD-5) carries nothing: `toFeed` places it by `chat.waitReason`. */
export type QueuedPartData = Record<string, never>;

/** The file a `save_file` call saved (conversation-files KD-5): its card downloads it from the feed's conversation. */
export type FilePartData = { file: FileSummary };

export type FeedPartName = (typeof FEED_PART)[keyof typeof FEED_PART];

/** What each part of the feed carries; the registry and the parts built here are both checked against it. */
export type FeedPartData = {
  [FEED_PART.runCard]: RunCardPartData;
  [FEED_PART.report]: ReportPartData;
  [FEED_PART.document]: DocumentPartData;
  [FEED_PART.event]: EventPartData;
  [FEED_PART.answerRefused]: AnswerRefusedPartData;
  [FEED_PART.offer]: OfferPartData;
  [FEED_PART.plan]: PlanPartData;
  [FEED_PART.testRunCard]: TestRunCardPartData;
  [FEED_PART.trainingCard]: TrainingCardPartData;
  [FEED_PART.trainingRound]: TrainingRoundPartData;
  [FEED_PART.scheduleCard]: ScheduleCardPartData;
  [FEED_PART.taskCard]: TaskCardPartData;
  [FEED_PART.queued]: QueuedPartData;
  [FEED_PART.file]: FilePartData;
};

/**
 * `error` of the reply error block TH-08: the root's failure reason (MC-11) and the model of the failed call from
 * the `failed` event (turn-context KD-8) — the conversation's model is the next turn's, not necessarily the one that
 * failed; `null` reads without the name.
 */
export type ReplyErrorData = {
  reason: ChatFailureReason;
  model: string | null;
};

/** `artifact` of a `tool-call` part: what tool-call.md shows besides arguments and result. */
export type ToolCallArtifact = {
  state: ToolCallState;
  outcome: ToolOutcome | null;
  server: string | null;
  /** The tool's human title and the labels of its arguments; absent when the tool gives none. */
  toolTitle?: AnswerToolCall['toolTitle'];
  argLabels?: AnswerToolCall['argLabels'];
  /** The code of a saved script, on a call of that script. */
  scriptCode?: AnswerToolCall['scriptCode'];
  refusalReason: ToolRefusalReason | null;
  /** The refused model of a refusal by model (MC-16); absent or null otherwise. */
  refusalDetail?: ToolResult['refusalDetail'];
  /** What a code run's script printed; null for other tools and for a failed run. */
  output: string | null;
  /** The tools a `try_script` run recorded and did not send (MC-10); absent for other tools. */
  recorded?: ToolResult['recorded'];
  /** The record a record tool's call names (MC-23); absent or null for other tools and when the feed does not know it. */
  recordName?: string | null;
  /**
   * The record an approved record card's call created or changed (feed-widgets KD-5): its expanded row offers "Use in
   * chat" and "Open"; absent or null for any other call.
   */
  savedRecord?: ChipRecord | null;
  /**
   * The file a file tool's call names (conversation-files design-web.md, §C3): `save_file`'s `name`, `read_file`'s file among the
   * summaries the feed holds; absent or null for other tools and when the feed does not know the file.
   */
  fileName?: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

/**
 * A pill on a sent message (composer-context UXRD MN-03, DC-6): `unavailable` — no link, the thing is gone or closed to
 * the employee; `title` — `null` when it was unavailable already at the send, its kind's word stands in its place.
 */
export type MessageMention = {
  ref: MentionRef;
  title: string | null;
  unavailable: boolean;
};

/**
 * A message's pills and the files left as its tiles: a snapshot written as a file is no tile (DC-5); a mention without
 * a title or among `unavailable` is shown unavailable (DC-6).
 */
function mentionsAndTiles(
  content: { files: readonly FileSummary[]; mentions: readonly Mention[] },
  unavailable: readonly MentionRef[],
): Pick<Extract<FeedMessageMeta, { kind: 'user' }>, 'files' | 'mentions'> {
  const { files, mentions } = content;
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

/**
 * `metadata.custom` of a feed message: the source label (MC-9, MC-10, AV-04), the draft mark, the
 * record chip an employee's message was sent with (KD-5) and the schedule that sent it (schedules SH-07).
 * `toolFree` marks an answer without tool calls, the only boundary `throughSeq` takes (improvements KD-3); the
 * fork boundary itself is the message's `seq`, read from its id by `feedSeqOf`.
 */
export type FeedMessageMeta =
  | {
      kind: 'task';
      record: ChipRecord | null;
      schedule: ScheduleMark | null;
      /** The files of the message, in their order (conversation-files AC-09.1, DC-9), without its snapshots' (DC-5). */
      files: readonly FileSummary[];
      /** The pills of the message (composer-context MN-03). */
      mentions: readonly MessageMention[];
      testRun?: true;
      /** The message's text is starred (composer-context KD-6). */
      starred?: true;
    }
  | {
      kind: 'user';
      record: ChipRecord | null;
      schedule: ScheduleMark | null;
      files: readonly FileSummary[];
      mentions: readonly MessageMention[];
      testRun?: true;
      starred?: true;
    }
  | {
      kind: 'parent';
      fromConversation: boolean;
      senderDescription: string | null;
    }
  | { kind: 'answer'; report: boolean; toolFree: boolean }
  | { kind: 'draft' }
  | { kind: 'part' };

type LikePart = Exclude<ThreadMessageLike['content'], string>[number];
type ToolCallLikePart = Extract<LikePart, { type: 'tool-call' }>;
type JsonObject = NonNullable<ToolCallLikePart['args']>;

/** A successful start is its run row instead of the call row (feed-widgets KD-5); any other outcome keeps the row. */
const STARTS = new Set<string>([START_AGENT_TOOL, START_DEEP_AGENT_TOOL]);
const ERROR_OUTCOMES = new Set<ToolOutcome>([
  'tool_error',
  'transport_failure',
  'auth_required',
  'refused',
  'rejected',
  'interrupted',
  'unknown',
]);

// ---------------------------------------------------------------------------------------------------
// toFeed

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'];
type NoticeContent = Extract<HistoryEntry, { kind: 'notice' }>['content'];

const time = (iso: string): number => Date.parse(iso);

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function meta(custom: FeedMessageMeta): ThreadMessageLike['metadata'] {
  return { custom };
}

/**
 * The name a record tool's call reads by: the `name` it writes, or the name its record has on the feed's latest
 * record card (a delete or a read names only the id; a deleted record is in no library list).
 */
function recordNameOf(
  call: AnswerToolCall,
  cards: readonly LibraryRecordCard[],
): string | null {
  if (!isRecordTool(call.tool)) return null;
  const written = stringField(call.args, 'name');
  if (written !== undefined) return written;
  const recordId = stringField(call.args, 'recordId');
  const card =
    recordId === undefined
      ? undefined
      : cards.findLast((c) => c.recordId === recordId);
  return (card?.next ?? card?.previous)?.name ?? null;
}

function toolCallPart(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  {
    recordName,
    savedRecord,
    fileName,
    awaiting,
  }: Pick<ToolCallArtifact, 'recordName' | 'savedRecord' | 'fileName'> & {
    awaiting: boolean;
  },
): ToolCallLikePart {
  const outcome = result?.outcome ?? null;
  const artifact: ToolCallArtifact = {
    state:
      result !== undefined
        ? 'done'
        : awaiting
          ? 'awaiting_confirmation'
          : call.state,
    outcome,
    server: call.server,
    toolTitle: call.toolTitle,
    argLabels: call.argLabels,
    scriptCode: call.scriptCode,
    refusalReason: result?.refusalReason ?? null,
    refusalDetail: result?.refusalDetail ?? null,
    output: result?.output ?? null,
    recorded: result?.recorded,
    recordName,
    savedRecord,
    fileName,
    startedAt: result?.startedAt ?? null,
    finishedAt: result?.finishedAt ?? null,
  };
  return {
    type: 'tool-call',
    toolCallId: call.callId,
    toolName: call.tool,
    args: isJsonObject(call.args) ? call.args : {},
    argsText: JSON.stringify(call.args ?? null),
    result: result?.text ?? undefined,
    isError: outcome !== null && ERROR_OUTCOMES.has(outcome),
    artifact,
  };
}

/** The first line of a `manage_schedule` result (chat-scheduling design-server.md). */
const SCHEDULE_RESULT_TITLE = /^Schedule (\S+): (.+)$/;

/**
 * The schedule card of a `manage_schedule` call; null for any other call, before the result, for a call that did not
 * succeed and for a result whose first line does not name a schedule — those stay the call's block.
 */
function scheduleCardOf(
  call: AnswerToolCall,
  result: ToolResult | undefined,
): ScheduleCardPartData | null {
  if (
    call.tool !== MANAGE_SCHEDULE_TOOL ||
    call.server !== null ||
    result?.outcome !== 'success'
  )
    return null;
  const lines = (result.text ?? '').split('\n');
  const title = SCHEDULE_RESULT_TITLE.exec(lines[0]);
  const action = ScheduleToolActionSchema.safeParse(
    stringField(call.args, 'action'),
  );
  if (title === null || !action.success) return null;
  return {
    scheduleId: title[1],
    name: title[2],
    action: action.data,
    accessDropped: lines[1] === SCHEDULE_ACCESS_DROPPED_LINE,
  };
}

/**
 * The task card of a `manage_task` call (tracker-chat KD-4); null for any other call, before the result, for a call
 * that did not succeed and for a result whose first line names no task — those stay the call's row.
 */
function taskCardOf(
  call: AnswerToolCall,
  result: ToolResult | undefined,
): TaskCardPartData | null {
  if (
    call.tool !== MANAGE_TASK_TOOL ||
    call.server !== null ||
    result?.outcome !== 'success'
  )
    return null;
  const named = parseTaskLine(result.text ?? '');
  const action = TaskToolActionSchema.safeParse(
    stringField(call.args, 'action'),
  );
  if (named === null || !action.success) return null;
  return {
    taskId: named.id,
    title: named.title,
    action: action.data,
    ...parseTaskDoneLine(result.text ?? ''),
  };
}

/**
 * The document card of the chat agent's `notepad_create` call (document-coediting KD-7); null for any other call,
 * before the result, for a call that did not succeed and for a result whose first line names no document — those
 * stay the call's row. Subagent and deep agent feeds build no such card: their document comes under the report.
 */
function documentCardOf(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  { chatDocuments }: Pick<EntryContext, 'chatDocuments'>,
): Omit<DocumentPartData, 'inherited'> | null {
  if (
    !chatDocuments ||
    call.tool !== NOTEPAD_CREATE_TOOL ||
    call.server !== null ||
    result?.outcome !== 'success'
  )
    return null;
  const named = parseDocumentLine(result.text ?? '');
  return named === null ? null : { documentId: named.id, title: named.title };
}

/**
 * Every call has its row, a waiting one too (feed-widgets KD-5, Invariant 5), except the five a card stands for:
 * a successful start, a schedule's call, a task's call, the chat agent's new document and a trainer's offer or plan.
 */
function isDrawnCall(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  context: EntryContext,
): boolean {
  if (context.cardCalls.has(call.callId)) return false;
  if (scheduleCardOf(call, result) !== null) return false;
  if (taskCardOf(call, result) !== null) return false;
  if (documentCardOf(call, result, context) !== null) return false;
  return !(STARTS.has(call.tool) && result?.outcome === 'success');
}

/** A part with the data its name carries. */
type DataPart = {
  [K in FeedPartName]: { name: K; data: FeedPartData[K] };
}[FeedPartName];

/** A feed message of `data-*` parts, drawn by the feed widget registry. */
function partsMessage(
  id: string,
  createdAt: string,
  parts: readonly { name: FeedPartName; data: unknown }[],
): ThreadMessageLike {
  return {
    id,
    role: 'assistant',
    createdAt: new Date(createdAt),
    content: parts.map(({ name, data }) => ({ type: `data-${name}`, data })),
    metadata: meta({ kind: 'part' }),
  };
}

function dataMessage<K extends FeedPartName>(
  id: string,
  createdAt: string,
  name: K,
  data: FeedPartData[K],
): ThreadMessageLike {
  return partsMessage(id, createdAt, [{ name, data }]);
}

/** The feed line of a deep agent's refused answer; null for a notice meant for the model only. */
function answerRefusedOf(
  content: NoticeContent,
  createdAt: string,
): AnswerRefusedPartData | null {
  const { missingReport } = content;
  return missingReport === undefined ? null : { missingReport, createdAt };
}

/** What `entryMessage` needs besides the entry, computed once per feed. */
type EntryContext = {
  results: ReadonlyMap<string, ToolResult>;
  cards: readonly LibraryRecordCard[];
  /** Calls drawn as the trainer's cards. */
  cardCalls: ReadonlySet<string>;
  /** Calls of approved record cards by the record they created or changed (`savedRecordsOf`). */
  savedRecords: ReadonlyMap<string, ChipRecord>;
  /** The tools the feed's agent waits on an open decision for (`toolKey`). */
  awaitedTools: ReadonlySet<string>;
  /** The names of the files the feed's entries carry, by id: what a `read_file` row names. */
  fileNames: ReadonlyMap<string, string>;
  /** Entries up to this `seq` are a fork's copy; 0 — none. */
  inheritedThrough: number;
  /** The feed is a conversation's: the chat agent's `notepad_create` is a document card (KD-7). */
  chatDocuments: boolean;
  /** The test run's description: its message carries the action chip; null — none. */
  descriptionSeq: number | null;
};

function entryMessage(
  view: FeedView,
  entry: HistoryEntry,
  context: EntryContext,
): ThreadMessageLike | null {
  const {
    results,
    cards,
    savedRecords,
    awaitedTools,
    fileNames,
    inheritedThrough,
    descriptionSeq,
  } = context;
  const id = `seq-${entry.seq}`;
  const testRun =
    entry.seq === descriptionSeq ? { testRun: true as const } : {};
  const starred =
    view.kind === 'thread' && view.starredSeqs.includes(entry.seq)
      ? { starred: true as const }
      : {};
  const createdAt = new Date(entry.createdAt);
  const unavailable = view.kind === 'thread' ? view.unavailableMentions : [];
  switch (entry.kind) {
    case 'task': {
      // A task carries a chip only at the conversation's root, whose task is the conversation's first message.
      const atRoot =
        view.kind === 'thread' || view.agent.agentId === view.agent.rootId;
      const record = atRoot ? entry.content.record : null;
      const schedule = atRoot ? entry.content.schedule : null;
      return {
        id,
        role: 'user',
        createdAt,
        content: entry.content.text,
        metadata: meta({
          kind: 'task',
          record,
          schedule,
          ...mentionsAndTiles(entry.content, unavailable),
          ...testRun,
          ...starred,
        }),
      };
    }
    case 'user_message': {
      const { record, schedule } = entry.content;
      return {
        id,
        role: 'user',
        createdAt,
        content: entry.content.text,
        metadata: meta({
          kind: 'user',
          record,
          schedule,
          ...mentionsAndTiles(entry.content, unavailable),
          ...testRun,
          ...starred,
        }),
      };
    }
    case 'agent_message': {
      const sender = entry.content.agentId;
      const rootId =
        view.kind === 'thread' ? view.chat.rootAgentId : view.agent.rootId;
      const senderDescription =
        view.kind === 'agent' && sender === view.agent.parentId
          ? (view.agent.parentDescription ?? null)
          : null;
      return {
        id,
        role: 'user',
        createdAt,
        content: entry.content.text,
        metadata: meta({
          kind: 'parent',
          fromConversation: sender === rootId,
          senderDescription,
        }),
      };
    }
    case 'model_answer': {
      const parts: LikePart[] = [];
      // turn-context AC-02.6: the model's reasoning stands before its answer, drawn by the reasoning row.
      if (entry.content.reasoning !== null)
        parts.push({ type: 'reasoning', text: entry.content.reasoning });
      if (entry.content.text !== '')
        parts.push({ type: 'text', text: entry.content.text });
      for (const call of entry.content.toolCalls) {
        const result = results.get(call.callId);
        if (isDrawnCall(call, result, context))
          parts.push(
            toolCallPart(call, result, {
              recordName: recordNameOf(call, cards),
              savedRecord: savedRecords.get(call.callId) ?? null,
              fileName: fileNameOf(call, fileNames),
              awaiting: awaitedTools.has(toolKey(call)),
            }),
          );
      }
      if (parts.length === 0) return null;
      const toolFree = entry.content.toolCalls.length === 0;
      // AV-04: on an agent page the answer that ends a turn without calls is the agent's report.
      const report = view.kind === 'agent' && toolFree;
      return {
        id,
        role: 'assistant',
        createdAt,
        content: parts,
        metadata: meta({ kind: 'answer', report, toolFree }),
      };
    }
    case 'child_report': {
      const inherited = entry.seq <= inheritedThrough;
      const data: ReportPartData = {
        ...entry.content,
        createdAt: entry.createdAt,
        seq: entry.seq,
        inherited,
      };
      const parts: DataPart[] = [{ name: FEED_PART.report, data }];
      const named = entry.content.document;
      // The report and the document it names are two items: two parts in a row (feed-widgets KD-1).
      if (named !== null) {
        const document: DocumentPartData = {
          documentId: named.id,
          title: named.title,
          inherited,
        };
        parts.push({ name: FEED_PART.document, data: document });
      }
      return partsMessage(id, entry.createdAt, parts);
    }
    case 'event': {
      const { event, reason, model } = entry.content;
      // A copied `forked` marks the source's own fork: only this conversation's boundary is a divider (KD-9).
      if (event === 'forked' && entry.seq <= inheritedThrough) return null;
      // TH-08: a model failure of the conversation's root, or its model refused by access (MC-11), is the
      // answer's error block; a spent quota and a disabled owner stay event lines (QS-01, MC-14).
      if (
        view.kind === 'thread' &&
        event === 'failed' &&
        isChatFailureReason(reason)
      ) {
        const error: ReplyErrorData = { reason, model };
        return {
          id,
          role: 'assistant',
          createdAt,
          content: [],
          status: { type: 'incomplete', reason: 'error', error },
          // The failure is an event, not a model answer: no fork boundary.
          metadata: meta({
            kind: 'answer',
            report: false,
            toolFree: false,
          }),
        };
      }
      const data: EventPartData = {
        event,
        reason,
        model,
        createdAt: entry.createdAt,
      };
      return dataMessage(id, entry.createdAt, FEED_PART.event, data);
    }
    case 'notice': {
      // MC-15: a refusal over open tasks or a lacking final report is a feed line built from the entry's fields; a
      // training's result is the trainer's line (trainer-continue KD-5); other notices are for the model only.
      const { trainingRound } = entry.content;
      if (trainingRound !== undefined)
        return dataMessage(id, entry.createdAt, FEED_PART.trainingRound, {
          createdAt: entry.createdAt,
          result: trainingRound,
        });
      const data = answerRefusedOf(entry.content, entry.createdAt);
      return data === null
        ? null
        : dataMessage(id, entry.createdAt, FEED_PART.answerRefused, data);
    }
    case 'tool_result':
    case 'compaction':
      // A result is a part of its call; compaction summaries are for the model only.
      return null;
  }
}

type Floating = { createdAt: string; message: ThreadMessageLike };

/** A string field of an unknown value. */
function stringField(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const field: unknown = Reflect.get(value, key);
  return typeof field === 'string' && field !== '' ? field : undefined;
}

/**
 * The question of the confirmed brief that started a deep agent: the last approved brief created not later than
 * it whose confirmed deep agent name is the run's, without case (data-model design-agents.md, KD-5: a temporary
 * deep agent has no record, only its name). The run card stands right under that brief. The built `AgentNode`
 * carries no brief, so the feed's own decisions are the source.
 */
function briefQuestionOf(
  decisions: readonly Confirmation[],
  node: AgentNode,
): string | undefined {
  if (!isDeepAgentRun(node)) return undefined;
  const brief = decisions
    .filter(
      (c) =>
        c.kind === AGENTS_BRIEF_CONFIRMATION &&
        c.resolution?.approve === true &&
        stringField(c.resolution.args, 'deepAgent')?.toLowerCase() ===
          node.name.toLowerCase() &&
        time(c.createdAt) <= time(node.createdAt),
    )
    .sort((a, b) => time(b.createdAt) - time(a.createdAt))[0];
  if (brief?.resolution == null) return undefined;
  return (
    stringField(brief.resolution.args, 'question') ??
    stringField(brief.content, 'question')
  );
}

/** An array field of an unknown value; empty when it is not an array. */
function arrayField(value: unknown, key: string): readonly unknown[] {
  if (typeof value !== 'object' || value === null) return [];
  const field: unknown = Reflect.get(value, key);
  return Array.isArray(field) ? field : [];
}

/** The plan card's content from the `propose_plan` call's arguments (plan Notes 3.5: read by field, no schema). */
export function planPart(
  plan: PlanPartData['plan'],
  call: AnswerToolCall,
  { createdAt, seq }: { createdAt: string; seq: number },
): PlanPartData {
  return {
    plan,
    createdAt,
    seq,
    name: stringField(call.args, 'name') ?? '',
    description: stringField(call.args, 'description') ?? '',
    servers: arrayField(call.args, 'servers').filter(
      (server) => typeof server === 'string',
    ),
    tests: arrayField(call.args, 'tests').map((test) => ({
      task: stringField(test, 'task') ?? '',
      expected: stringField(test, 'expected') ?? '',
    })),
  };
}

/**
 * The test run's cards of the calls in one trainer's answer (KD-4, KD-5, Invariant 3): the offer and each plan in
 * place of the call; the first test run card at the call that started round 1 (`create_agent`) with the rounds not
 * asked for; a card of its own at the call that started each round asked for after the summary.
 */
function runParts(
  run: TestRunSummary,
  entry: HistoryEntry,
): ThreadMessageLike[] {
  if (entry.kind !== 'model_answer') return [];
  const rounds = run.rounds.map((round, index) => ({
    ...round,
    number: index + 1,
  }));
  const asked = rounds.filter((round) => round.requested);
  const at = entry.createdAt;
  const card = (
    id: string,
    first: boolean,
    cardRounds: TestRunCardPartData['rounds'],
    last: boolean,
  ): ThreadMessageLike =>
    dataMessage(`test-run-${id}`, at, FEED_PART.testRunCard, {
      createdAt: at,
      first,
      last,
      rounds: cardRounds,
    } satisfies TestRunCardPartData);
  const parts: ThreadMessageLike[] = [];
  for (const call of entry.content.toolCalls) {
    if (run.offer?.callId === call.callId) {
      const data: OfferPartData = {
        offer: run.offer,
        createdAt: at,
        seq: entry.seq,
      };
      parts.push(
        dataMessage(`offer-${call.callId}`, at, FEED_PART.offer, data),
      );
    }
    const plan = run.plans.find((p) => p.callId === call.callId);
    if (plan !== undefined) {
      parts.push(
        dataMessage(
          `plan-${call.callId}`,
          at,
          FEED_PART.plan,
          planPart(plan, call, { createdAt: at, seq: entry.seq }),
        ),
      );
    }
    if (rounds[0]?.startCallId === call.callId) {
      const first = rounds.filter((round) => !round.requested);
      parts.push(card('first', true, first, asked.length === 0));
    }
    const round = asked.find((r) => r.startCallId === call.callId);
    if (round !== undefined)
      parts.push(
        card(
          `${round.number}`,
          false,
          [round],
          round === asked[asked.length - 1],
        ),
      );
  }
  return parts;
}

/** The trainer's tool that starts the next training of the conversation (trainer-continue design-server.md, KD-4). */
const RETRAIN_TOOL = 'retrain' satisfies (typeof TRAINER_TOOLS)[number];

/**
 * The training cards of a training's own conversation by where they stand (KD-5, Invariant 4): -1 — the start of the
 * feed, which only a window holding the history's start shows; otherwise the `seq` of the answer whose `retrain` call
 * succeeded. A `notice` with `trainingRound` gives its result to the card before it. Empty outside a training's root.
 */
function trainingCardsOf(
  view: FeedView,
  entries: readonly HistoryEntry[],
  results: ReadonlyMap<string, ToolResult>,
): Map<number, TrainingCardPartData> {
  const training = view.kind === 'thread' ? view.training : null;
  if (training === null || training.testRun || !training.isRoot)
    return new Map();
  const cards: { at: number; result: TrainingRound | null }[] = view.hasOlder
    ? []
    : [{ at: -1, result: null }];
  for (const entry of entries) {
    if (
      entry.kind === 'model_answer' &&
      entry.content.toolCalls.some(
        (call) =>
          call.tool === RETRAIN_TOOL &&
          call.server === null &&
          results.get(call.callId)?.outcome === 'success',
      )
    )
      cards.push({ at: entry.seq, result: null });
    const last = cards.at(-1);
    if (
      entry.kind === 'notice' &&
      entry.content.trainingRound !== undefined &&
      last !== undefined
    )
      last.result = entry.content.trainingRound;
  }
  const latest = training.round ?? cards.length;
  return new Map(
    cards.map(({ at, result }, index) => [
      at,
      {
        number: latest - (cards.length - 1 - index),
        name: training.agentName ?? '',
        last: index === cards.length - 1,
        result,
      },
    ]),
  );
}

function trainingCardMessage(
  at: number,
  createdAt: string,
  data: TrainingCardPartData,
): ThreadMessageLike {
  return dataMessage(
    `training-card-${at === -1 ? 'start' : at}`,
    createdAt,
    FEED_PART.trainingCard,
    data,
  );
}

/** The file a file tool's call names: `save_file` writes `name`, `read_file` reads `fileId`; null for other calls. */
function fileNameOf(
  call: AnswerToolCall,
  fileNames: ReadonlyMap<string, string>,
): string | null {
  if (call.server !== null) return null;
  if (call.tool === SAVE_FILE_TOOL)
    return stringField(call.args, 'name') ?? null;
  if (call.tool !== READ_FILE_TOOL) return null;
  const fileId = stringField(call.args, 'fileId');
  return fileId === undefined ? null : (fileNames.get(fileId) ?? null);
}

/** The names of the files the entries carry, by id: message and task files and the files agents saved. */
function fileNamesOf(entries: readonly HistoryEntry[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of entries) {
    const files =
      entry.kind === 'task' || entry.kind === 'user_message'
        ? entry.content.files
        : entry.kind === 'tool_result' && entry.content.file !== null
          ? [entry.content.file]
          : [];
    for (const file of files) names.set(file.id, file.name);
  }
  return names;
}

/**
 * The file cards of one answer's `save_file` calls (conversation-files KD-5), in call order: each stands right under
 * the answer, so under its last call row, not at the end of the turn. A save that wrote no file has none.
 */
function fileCards(
  entry: HistoryEntry,
  results: ReadonlyMap<string, ToolResult>,
): ThreadMessageLike[] {
  if (entry.kind !== 'model_answer') return [];
  return entry.content.toolCalls.flatMap((call) => {
    const file =
      call.tool === SAVE_FILE_TOOL && call.server === null
        ? (results.get(call.callId)?.file ?? null)
        : null;
    return file === null
      ? []
      : dataMessage(`file-${call.callId}`, entry.createdAt, FEED_PART.file, {
          file,
        });
  });
}

/**
 * The document cards of one answer's `notepad_create` calls in a conversation's feed (document-coediting KD-7), in
 * call order, right under the answer like a file card. A fork's copied card stays with the source conversation.
 */
function documentCards(
  entry: HistoryEntry,
  context: EntryContext,
): ThreadMessageLike[] {
  if (entry.kind !== 'model_answer') return [];
  const inherited = entry.seq <= context.inheritedThrough;
  return entry.content.toolCalls.flatMap((call) => {
    const card = documentCardOf(
      call,
      context.results.get(call.callId),
      context,
    );
    return card === null
      ? []
      : dataMessage(
          `document-${call.callId}`,
          entry.createdAt,
          FEED_PART.document,
          {
            ...card,
            inherited,
          },
        );
  });
}

/**
 * The schedule and task cards of the calls in one answer, in call order (chat-scheduling KD-1, tracker-chat KD-4):
 * each call has its own card.
 */
function scheduleAndTaskCards(
  entry: HistoryEntry,
  results: ReadonlyMap<string, ToolResult>,
): ThreadMessageLike[] {
  if (entry.kind !== 'model_answer') return [];
  return entry.content.toolCalls.flatMap((call) => {
    const result = results.get(call.callId);
    const schedule = scheduleCardOf(call, result);
    if (schedule !== null)
      return dataMessage(
        `schedule-${call.callId}`,
        entry.createdAt,
        FEED_PART.scheduleCard,
        schedule,
      );
    const task = taskCardOf(call, result);
    return task === null
      ? []
      : dataMessage(
          `task-${call.callId}`,
          entry.createdAt,
          FEED_PART.taskCard,
          task,
        );
  });
}

/**
 * The test run's description (KD-4 table): the first `user_message` right after the fork's `forked` event, or the
 * `task` of a test run without a fork. `empty` — the event is followed by something else: the chip stands alone.
 */
function descriptionOf(
  entries: readonly HistoryEntry[],
): { seq: number } | { emptyAfter: number } | null {
  const forked = entries.findLastIndex(
    (entry) => entry.kind === 'event' && entry.content.event === 'forked',
  );
  if (forked === -1) {
    const task = entries.find((entry) => entry.kind === 'task');
    return task === undefined ? null : { seq: task.seq };
  }
  const next = entries[forked + 1];
  return next?.kind === 'user_message'
    ? { seq: next.seq }
    : { emptyAfter: entries[forked].seq };
}

/** A finished call of the feed's own agent, in `seq` order: its id, its tool, its result and when the result was written. */
type FinishedCall = {
  callId: string;
  tool: string;
  result: ToolResult;
  at: number;
};

/**
 * The calls of approved record cards that created or changed their record (feed-widgets KD-5, DA-11). A card names no
 * call, so its call is the first one of the same tool the feed's agent wrote after the decision: the conversation's
 * root runs one call at a time, and the call's result is written only once the employee has decided
 * (design-agent-types.md, Flow 1).
 */
function savedRecordsOf(
  view: FeedView,
  calls: readonly FinishedCall[],
): Map<string, ChipRecord> {
  const ownerId =
    view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;
  const saved = new Map<string, ChipRecord>();
  for (const confirmation of view.decisions) {
    const card = recordCardOf(confirmation);
    if (
      card?.next == null ||
      confirmation.agentId !== ownerId ||
      confirmation.resolution?.approve !== true
    )
      continue;
    const decidedAt = time(confirmation.resolvedAt ?? confirmation.createdAt);
    const call = calls.find(
      (c) => c.tool === confirmation.tool && c.at >= decidedAt,
    );
    if (call?.result.outcome === 'success')
      saved.set(call.callId, {
        id: card.recordId,
        kind: card.kind,
        name: card.next.name,
      });
  }
  return saved;
}

const toolKey = ({ tool, server }: { tool: string; server: string | null }) =>
  `${server ?? ''}/${tool}`;

/**
 * A call that waits for the employee (feed-widgets KD-5): the answer entry keeps the state it was read with, and a
 * re-read brings only newer entries, so a call read before its decision opened would stay "running". The open
 * decisions of the feed's own agent name the tools it waits on; the agent runs one call at a time, so an unfinished
 * call of such a tool is the one that waits — the state a full read gives the call.
 */
function awaitedToolsOf(view: FeedView): Set<string> {
  const ownerId =
    view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;
  return new Set(
    view.decisions
      .filter((d) => d.status === 'open' && d.agentId === ownerId)
      .map(toolKey),
  );
}

/**
 * A run row created before the feed's first entry while older entries exist (live-feed KD-3): it belongs above the
 * window and is not drawn, unless its subagent still works or waits.
 */
function olderThanWindow(view: FeedView, createdAt: string): boolean {
  const first = view.entries[0];
  return (
    view.hasOlder &&
    first !== undefined &&
    time(createdAt) < time(first.createdAt)
  );
}

/** The run rows of the direct children, by creation time; equal times keep the API's list order. */
function runRows(view: FeedView): Floating[] {
  const shown = view.children.filter(
    (node) => isActive(node.status) || !olderThanWindow(view, node.createdAt),
  );
  const rows = shown.map((node) => {
    const data: RunCardPartData = {
      ...node,
      briefQuestion: briefQuestionOf(view.decisions, node),
    };
    return {
      createdAt: node.createdAt,
      message: dataMessage(
        `agent-${node.agentId}`,
        node.createdAt,
        FEED_PART.runCard,
        data,
      ),
    };
  });
  // Array.prototype.sort is stable: ties keep the API order.
  return rows.sort((a, b) => time(a.createdAt) - time(b.createdAt));
}

function optimisticMessage(entry: OptimisticEntry): ThreadMessageLike {
  return {
    id: `local-${entry.localId}`,
    role: 'user',
    createdAt: new Date(entry.createdAt),
    content: entry.text,
    metadata: meta({
      kind: 'user',
      record: entry.record ?? null,
      schedule: null,
      files: entry.attached,
      mentions: (entry.pills ?? []).map((pill) => ({
        ...pill,
        unavailable: false,
      })),
    }),
  };
}

/**
 * The draft is complete for assistant-ui on purpose: a `running` last message makes the library
 * derive `isRunning` and disable "Send" (spike S-1, b2), while FR-16 keeps sending open. So the reasoning row cannot
 * learn from the part's status that it is still going; the feed reads that from a draft without answer text (model-catalogue KD-5).
 * The reasoning stands before the answer; it ends when the answer's first part came after it.
 */
function draftMessage(draft: Draft): ThreadMessageLike {
  const content: LikePart[] = [];
  if (draft.reasoning !== '' && draft.reasoningAt !== null)
    content.push({
      type: 'reasoning',
      text: draft.reasoning,
      timing:
        draft.textAt !== null && draft.textAt >= draft.reasoningAt
          ? { startedAt: draft.reasoningAt, completedAt: draft.textAt }
          : { startedAt: draft.reasoningAt },
    });
  if (draft.text !== '') content.push({ type: 'text', text: draft.text });
  return {
    id: 'draft',
    role: 'assistant',
    content,
    status: { type: 'complete', reason: 'unknown' },
    metadata: meta({ kind: 'draft' }),
  };
}

/**
 * The root waiting for a place under the running-agents limit (turn-context KD-5): an assistant message with the one
 * queued row, complete for assistant-ui like the draft, so "Send" and "Interrupt" stay open.
 */
function queuedMessage(): ThreadMessageLike {
  const data: QueuedPartData = {};
  return {
    id: 'queued',
    role: 'assistant',
    content: [{ type: `data-${FEED_PART.queued}`, data }],
    status: { type: 'complete', reason: 'unknown' },
    metadata: meta({ kind: 'part' }),
  };
}

/** Entries that end the trainer's turn: what the person or a parent says next. */
const OPENS_TURN = new Set<HistoryEntry['kind']>([
  'task',
  'user_message',
  'agent_message',
]);

/**
 * Feed messages with stable ids (`seq-*`, `agent-*`, `local-*`, `draft`): entries
 * by `seq`; each direct child after the last entry created not later than it (KD-3); a test run's
 * cards and the schedule cards at the end of the turn that made their calls, a file card and the chat agent's new
 * document card right after the answer that made them; optimistic feed entries, then the draft, last.
 */
export function toFeed(
  view: FeedView,
  draft: Draft | null,
  optimistic: readonly OptimisticEntry[],
): ThreadMessageLike[] {
  const entries = [...view.entries].sort((a, b) => a.seq - b.seq);
  const results = new Map<string, ToolResult>();
  const toolOf = new Map<string, string>();
  const calls: FinishedCall[] = [];
  for (const entry of entries) {
    if (entry.kind === 'model_answer') {
      for (const call of entry.content.toolCalls)
        toolOf.set(call.callId, call.tool);
    }
    if (entry.kind === 'tool_result') {
      results.set(entry.content.callId, entry.content);
      const tool = toolOf.get(entry.content.callId);
      if (tool !== undefined)
        calls.push({
          callId: entry.content.callId,
          tool,
          result: entry.content,
          at: time(entry.createdAt),
        });
    }
  }
  const run = view.kind === 'thread' ? (view.training?.run ?? null) : null;
  const description = run === null ? null : descriptionOf(entries);
  const context: EntryContext = {
    results,
    cards: view.decisions.flatMap(
      (confirmation) => recordCardOf(confirmation) ?? [],
    ),
    cardCalls: new Set(
      run === null
        ? []
        : [
            ...(run.offer === null ? [] : [run.offer.callId]),
            ...run.plans.map((plan) => plan.callId),
          ],
    ),
    savedRecords: savedRecordsOf(view, calls),
    awaitedTools: awaitedToolsOf(view),
    fileNames: fileNamesOf(entries),
    inheritedThrough:
      view.kind === 'thread' ? (view.thread.forkedFrom?.throughSeq ?? 0) : 0,
    chatDocuments: view.kind === 'thread',
    descriptionSeq:
      description !== null && 'seq' in description ? description.seq : null,
  };

  // Anchor −1 places an item before every entry.
  const anchored = new Map<number, ThreadMessageLike[]>();
  for (const item of runRows(view)) {
    const at = time(item.createdAt);
    let anchor = -1;
    entries.forEach((entry, index) => {
      if (time(entry.createdAt) <= at) anchor = index;
    });
    anchored.set(anchor, [...(anchored.get(anchor) ?? []), item.message]);
  }

  const trainingCards = trainingCardsOf(view, entries, results);
  const startCard = trainingCards.get(-1);
  const messages: ThreadMessageLike[] = [
    ...(startCard === undefined || entries[0] === undefined
      ? []
      : [trainingCardMessage(-1, entries[0].createdAt, startCard)]),
    ...(anchored.get(-1) ?? []),
  ];
  // The trainer's cards and the schedule and task cards wait for the end of the turn: the agent's text, often in a later
  // answer, explains them first, so a card stands under the reply.
  let turnCards: ThreadMessageLike[] = [];
  entries.forEach((entry, index) => {
    if (OPENS_TURN.has(entry.kind)) {
      messages.push(...turnCards);
      turnCards = [];
    }
    const message = entryMessage(view, entry, context);
    if (message !== null) messages.push(message);
    // A training card stands right under the answer that started the training, not at the end of its long turn.
    const trainingCard = trainingCards.get(entry.seq);
    if (trainingCard !== undefined)
      messages.push(
        trainingCardMessage(entry.seq, entry.createdAt, trainingCard),
      );
    messages.push(...fileCards(entry, results));
    messages.push(...documentCards(entry, context));
    if (
      description !== null &&
      'emptyAfter' in description &&
      description.emptyAfter === entry.seq
    )
      messages.push({
        id: 'test-run-description',
        role: 'user',
        createdAt: new Date(entry.createdAt),
        content: '',
        metadata: meta({
          kind: 'user',
          record: null,
          schedule: null,
          files: [],
          mentions: [],
          testRun: true,
        }),
      });
    if (run !== null) turnCards.push(...runParts(run, entry));
    turnCards.push(...scheduleAndTaskCards(entry, results));
    messages.push(...(anchored.get(index) ?? []));
  });
  messages.push(...turnCards);
  for (const entry of optimistic) {
    if (entry.place === 'feed') messages.push(optimisticMessage(entry));
  }
  if (draft !== null && (draft.text !== '' || draft.reasoning !== ''))
    messages.push(draftMessage(draft));
  else if (view.kind === 'thread' && view.chat.waitReason === 'agent_limit')
    messages.push(queuedMessage());
  return messages;
}

// ---------------------------------------------------------------------------------------------------
// Selectors

/**
 * Whether the feed's last call on the schedule took its full access away (feed-widgets MC-11): the schedule's form in
 * its tab says so and how to give it back.
 */
export function accessDroppedOf(
  view: FeedView | null,
  scheduleId: string,
): boolean {
  if (view === null) return false;
  const results = new Map<string, ToolResult>();
  for (const entry of view.entries)
    if (entry.kind === 'tool_result')
      results.set(entry.content.callId, entry.content);
  const cards = [...view.entries]
    .sort((a, b) => a.seq - b.seq)
    .flatMap((entry) =>
      entry.kind === 'model_answer'
        ? entry.content.toolCalls.map((call) =>
            scheduleCardOf(call, results.get(call.callId)),
          )
        : [],
    )
    .filter((card) => card?.scheduleId === scheduleId);
  return cards.at(-1)?.accessDropped === true;
}

/** Whether a queued message is the one an optimistic feed entry already draws (KD-4). */
export function drawsPending(
  entry: OptimisticEntry,
  pending: PendingMessage,
): boolean {
  return (
    entry.place === 'feed' &&
    pending.source === 'user' &&
    pending.messageId === entry.messageId
  );
}

/** The agent of an agent page's view; null for a conversation and before the first read. */
export const selectAgent = (view: FeedView | null) =>
  view?.kind === 'agent' ? view.agent : null;

/** The conversation of a conversation's view; null for an agent page and before the first read. */
export const selectThreadId = (view: FeedView | null): string | null =>
  view?.kind === 'thread' ? view.threadId : null;

/** The conversation a feed stands in: the conversation itself, or the agent page's own (feed-widgets KD-6). */
export const feedThreadIdOf = (view: FeedView | null): string | null =>
  view === null
    ? null
    : view.kind === 'thread'
      ? view.threadId
      : view.agent.threadId;

/** The status the controls follow: a conversation's `chat.status`, an agent's own; null before the first read. */
const statusOf = (view: FeedView | null): ChatStatus | AgentStatus | null =>
  view === null
    ? null
    : view.kind === 'thread'
      ? view.chat.status
      : view.agent.status;

/** "Interrupt" next to "Send": the agent works. */
export const canInterrupt = (view: FeedView | null): boolean =>
  statusOf(view) === 'working';

/** The tray's hint "Waiting for your decision…" with "Go to request". */
const awaitsDecision = (view: FeedView | null): boolean =>
  statusOf(view) === 'awaiting_confirmation';

/** The agent works or waits for a decision: a new message goes to the tray (KD-4). */
export const isBusy = (view: FeedView | null): boolean =>
  canInterrupt(view) || awaitsDecision(view);

const isActive = (status: ChatStatus | AgentStatus): boolean =>
  status === 'working' || status === 'awaiting_confirmation';

const treeActive = (nodes: readonly AgentNode[]): boolean =>
  nodes.some((node) => isActive(node.status) || treeActive(node.children));

/**
 * The branch buttons (improvements KD-3): a conversation that is a chat, whose root and every agent of its tree
 * neither works nor waits for a decision — the facts the server refuses a fork by. False for an agent page.
 */
export const canFork = (view: FeedView | null): boolean =>
  view?.kind === 'thread' &&
  view.thread.forkable &&
  !isActive(view.chat.status) &&
  !treeActive(view.children);

/** An employee's own message sent from the composer: a task or a message of theirs that no schedule sent. */
export function isComposerMessage(
  custom: Record<string, unknown> | undefined,
): boolean {
  const kind = custom?.['kind'];
  return (kind === 'task' || kind === 'user') && custom?.['schedule'] == null;
}

/**
 * composer-context KD-6: a message the arrow up and the star take — the employee's own from the composer, not a test
 * run's description, with visible text, and not the start message (`task`) of a conversation linked to a tracker task.
 */
export function isOwnTextMessage(
  message: { text: string; custom: Record<string, unknown> | undefined },
  trackerTask: boolean,
): boolean {
  const { text, custom } = message;
  return (
    isComposerMessage(custom) &&
    custom?.['testRun'] !== true &&
    text.trim() !== '' &&
    !(trackerTask && custom?.['kind'] === 'task')
  );
}

/** The unread range a conversation fixes when it opens (improvements KD-4): the entries after `afterSeq` through `throughSeq`. */
export type UnreadRange = { afterSeq: number; throughSeq: number };

const SEQ_ID = /^seq-(\d+)$/;

/**
 * The `seq` of the history entry a feed message draws (its id `seq-N`); null for any other message.
 * `useExternalStoreRuntime` with `convertMessage` converts the feed one message at a time and never joins adjacent
 * answers, so every drawn entry keeps its own id.
 */
export function feedSeqOf(messageId: string): number | null {
  const match = SEQ_ID.exec(messageId);
  return match === null ? null : Number(match[1]);
}

/** A feed message as the divider rule reads it: from `toFeed`, or as assistant-ui holds it. */
type FeedMessageRef = {
  readonly id?: string | undefined;
  readonly metadata?:
    { readonly custom?: Record<string, unknown> | undefined } | undefined;
};

/**
 * The `seq` of the message the new-messages divider stands before (improvements KD-4, UXRD IM-10): the first message of the
 * range the employee did not send from the composer — a schedule's message counts; null when there is none.
 * `windowStart` — `windowStartOf` the feed: a window that starts after the seen-through mark has no divider, since
 * the first unread message may lie above it (live-feed KD-3, AC-07.2).
 */
export function newDividerSeq(
  messages: readonly FeedMessageRef[],
  range: UnreadRange | null,
  windowStart: number | null,
): number | null {
  if (range === null) return null;
  if (windowStart !== null && windowStart > range.afterSeq) return null;
  for (const message of messages) {
    const seq = message.id === undefined ? null : feedSeqOf(message.id);
    if (seq === null || seq <= range.afterSeq || seq > range.throughSeq)
      continue;
    if (!isComposerMessage(message.metadata?.custom)) return seq;
  }
  return null;
}

/** An agent of the strip "Conversation agents" (improvements UXRD IM-11). */
export type StripAgent = {
  agentId: string;
  name: string;
  builtinKey: string | null;
  status: 'working' | 'awaiting_confirmation';
  /** The agent's own wait reason, not its subtree's: the strip shows «Queued» only when the agent itself waits (KD-5). */
  waitReason: AgentWaitReason | null;
  /** The open decision of the agent or of an agent under it: the card a waiting agent leads to; null — its run card. */
  decisionId: string | null;
};

const subtreeIds = (node: AgentNode): string[] => [
  node.agentId,
  ...node.children.flatMap(subtreeIds),
];

const subtreeWaits = (node: AgentNode): boolean =>
  node.status === 'awaiting_confirmation' || node.children.some(subtreeWaits);

/**
 * The strip "Conversation agents" (improvements IM-11, AC-12.1, AC-12.2): the root's direct children that work or wait, the
 * waiting first. An agent whose subagent waits — a deep agent's step — stands as waiting and leads to that decision.
 * Empty for an agent page and before the first read.
 */
export function stripAgents(view: FeedView | null): StripAgent[] {
  if (view?.kind !== 'thread') return [];
  const agents = view.children
    .filter((node) => isActive(node.status))
    .map((node): StripAgent => {
      const ids = new Set(subtreeIds(node));
      const open = view.decisions.find(
        (d) => d.status === 'open' && ids.has(d.agentId),
      );
      return {
        agentId: node.agentId,
        name: node.name,
        builtinKey: node.origin?.builtinKey ?? null,
        status: subtreeWaits(node) ? 'awaiting_confirmation' : 'working',
        waitReason: node.waitReason,
        decisionId: open?.decisionId ?? null,
      };
    });
  // Array.prototype.sort is stable: each group keeps the API's order.
  return agents.sort(
    (a, b) =>
      Number(b.status === 'awaiting_confirmation') -
      Number(a.status === 'awaiting_confirmation'),
  );
}

/** The conversation's root asks (MC-19): "Chat wants to run:", "Chat asks:". False for an agent page. */
export const askedByChat = (view: FeedView, decision: Confirmation): boolean =>
  view.kind === 'thread' && decision.agentId === view.chat.rootAgentId;

/**
 * The waiting stack (feed-widgets KD-5, AC-05.2, AC-05.5): the open decisions of the whole run tree, which the read
 * view already holds, in the order they were made; equal times keep the API's list order. Empty before the first read.
 */
export function waitingDecisions(view: FeedView | null): Confirmation[] {
  if (view === null) return [];
  // Array.prototype.sort is stable: ties keep the API order.
  return view.decisions
    .filter((decision) => decision.status === 'open')
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
}

/** A card's title as a value of a phrase: the tool, the question as asked, or a catalogue phrase. */
export type WaitingTitle = AnnouncementValues[string];

const RECORD_HEADING = {
  create: 'agents.recordCard.create',
  edit: 'agents.recordCard.edit',
  delete: 'agents.recordCard.delete',
} as const;

/**
 * The title of a waiting card (message-queue.md, part 4): an action's tool, a brief's "Brief · {name}", a record
 * card's action, the first question asked, the personal instruction card's title. The stack's head and MC-7 read it.
 */
export function waitingTitleOf(decision: Confirmation): WaitingTitle {
  const tool =
    decision.server === null
      ? { builtinTool: decision.tool }
      : (decision.toolTitle ?? decision.tool);
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
      return tool;
    // KD-3: the head, the call row and the group name read the one label of `propose_steps` in `tools.json`.
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return { builtinTool: PROPOSE_STEPS_TOOL };
    case AGENTS_BRIEF_CONFIRMATION: {
      const name = stringField(decision.args, 'deepAgent');
      return name === undefined
        ? { message: 'library.brief.title' }
        : { message: 'library.brief.titleNamed', values: { name } };
    }
    case LIBRARY_RECORD_CONFIRMATION: {
      const card = recordCardOf(decision);
      if (card === null) return tool;
      if (card.action === 'create')
        return { message: RECORD_HEADING.create, values: { kind: card.kind } };
      const name = card.previous?.name;
      return name === undefined
        ? tool
        : { message: RECORD_HEADING[card.action], values: { name } };
    }
    case AGENTS_QUESTION_CONFIRMATION: {
      const asked = AskUserArgsSchema.safeParse(decision.content);
      return asked.success ? asked.data.questions[0].question : tool;
    }
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return { message: 'agents.instructions.title' };
    // MC-44: "Connect {server}"; the card's `server` is the server it asks for.
    case AGENTS_CONNECT_CONFIRMATION:
      return decision.server === null
        ? tool
        : {
            message: 'agents.connect.title',
            values: { server: decision.server },
          };
  }
}

/** Who asks, in the head of a waiting card (message-queue.md, part 4); null for a brief and a personal instruction. */
export function waitingSourceOf(
  view: FeedView,
  decision: Confirmation,
): Announcement | null {
  const byChat = askedByChat(view, decision);
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
    case LIBRARY_RECORD_CONFIRMATION:
      return byChat
        ? { key: 'agents.decision.byChat' }
        : {
            key: 'agents.decision.byAgent',
            values: { description: decision.description },
          };
    // MC-5: "Chat proposes:", "Agent “{name}” proposes:".
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return {
        key: 'agents.actionPlan.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description: decision.description,
        },
      };
    // MC-44: "The chat asks you to connect:", "Agent “{description}” asks you to connect:".
    case AGENTS_CONNECT_CONFIRMATION:
      return {
        key: 'agents.connect.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description: decision.description,
        },
      };
    case AGENTS_QUESTION_CONFIRMATION:
      return {
        key: 'agents.question.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description: decision.description,
        },
      };
    case AGENTS_BRIEF_CONFIRMATION:
    case IDENTITY_INSTRUCTIONS_CONFIRMATION:
      return null;
  }
}

export type TrayEntry = {
  /** `messageId` of a queued message or `local-*` of an optimistic one. */
  id: string;
  /** MC-21: "You", "Agent", "Report". */
  source: 'user' | 'parent' | 'report';
  /** The message text; for a report — the description of the agent that reported. */
  text: string;
  /** The files of the employee's message (conversation-files MC-6); 0 for any other entry. */
  files: number;
};

export type Tray = {
  entries: TrayEntry[];
  /** Blocked by a decision: the hint with "Go to request". */
  blocked: boolean;
};

/** Queued messages the feed does not draw, then optimistic tray entries. */
export function trayEntries(
  view: FeedView | null,
  optimistic: readonly OptimisticEntry[],
): Tray {
  const inTray = optimistic.filter((entry) => entry.place === 'tray');
  const local: TrayEntry[] = inTray.map((entry) => ({
    id: `local-${entry.localId}`,
    source: 'user',
    text: entry.text,
    files: entry.files,
  }));
  if (view === null) return { entries: local, blocked: false };

  // A queued copy of an optimistic tray entry (a re-read started before its 202) is not drawn twice.
  const localIds = new Set(inTray.map((entry) => entry.messageId));
  const queued: TrayEntry[] = view.pending
    .filter(
      (p) =>
        !localIds.has(p.messageId) &&
        !optimistic.some((entry) => drawsPending(entry, p)),
    )
    .map((p) =>
      p.source === 'report'
        ? {
            id: p.messageId,
            source: 'report',
            text: p.agentDescription,
            files: 0,
          }
        : {
            id: p.messageId,
            source: p.source,
            text: p.text,
            files: p.source === 'user' ? p.files.length : 0,
          },
    );
  return { entries: [...queued, ...local], blocked: awaitsDecision(view) };
}
