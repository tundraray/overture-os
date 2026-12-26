import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  ASK_USER_TOOL,
  ChatRecordToolSchema,
  FormSchema,
  CREATE_APP_TOOL,
  CREATE_RECORD_TOOL,
  EDIT_APP_TOOL,
  DELETE_RECORD_TOOL,
  EDIT_RECORD_TOOL,
  LIBRARY_RECORD_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LibraryRecordCardSchema,
  MANAGE_SCHEDULE_TOOL,
  MANAGE_TASK_TOOL,
  NOTEPAD_APPEND_TOOL,
  NOTEPAD_CREATE_TOOL,
  PRESENT_TOOL,
  ProcedureCallViewSchema,
  PROPOSE_STEPS_TOOL,
  READ_FILE_TOOL,
  SAVE_FILE_TOOL,
  SCHEDULE_ACCESS_DROPPED_LINE,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  START_TRAINER_TOOL,
  TASK_TOOL,
  ScheduleToolActionSchema,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TrainerPlanCardSchema,
  TaskToolActionSchema,
  TASK_LIST_TOOLS,
  endsTurn,
  type AgentNode,
  type AgentPageView,
  type AgentStatus,
  type AgentView,
  type AnswerToolCall,
  type AppRef,
  type BackgroundScript,
  type ChatRecordTool,
  type ChatStatus,
  type ChipRecord,
  type Confirmation,
  type ConversationView,
  type DeltaKind,
  FileSummarySchema,
  type FileSummary,
  type Form,
  type HistoryEntry,
  type LibraryRecordCard,
  type Mention,
  type MentionRef,
  type PendingMessage,
  type ProcedureCallView,
  type ScheduleMark,
  type ScheduleToolAction,
  type TaskToolAction,
  type TestRunSummary,
  type ToolCallState,
  type TrainingRound,
  type TRAINER_TOOLS,
  type MessageTool,
  type ToolOutcome,
  type ToolRefusalReason,
  mentionRefOf,
  parseDocumentLine,
  parseTaskDoneLine,
  parseTaskLine,
  sameMentionRef,
} from '@overture-os/contracts';
import type {
  GenerativeUISpec,
  ThreadMessageLike,
  ToolCallMessagePartProps,
} from '@assistant-ui/react';
import { parsePartialJsonObject } from 'assistant-stream/utils';
import { agentDescription } from '@/i18n/builtin-name';
import type { Locale } from '@/i18n/pick-locale';
import type { Pill } from '@/lib/shell/composer-seed';
import {
  isChatFailureReason,
  type ChatFailureReason,
} from '@/features/account/access-texts';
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
 * A conversation or a sub-agent's chat with every history entry read so far. `hasOlder` — entries older than the first
 * one read exist (live-feed KD-2): the feed holds a window, not the start of the history.
 */
export type FeedView = {
  hasOlder: boolean;
  /** The background scripts of the agent whose feed this is, as of the latest read. */
  scripts: readonly BackgroundScript[];
} & (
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
      /** The mention references the user cannot open now, as of the latest read (composer-context DC-5). */
      unavailableMentions: ConversationView['unavailableMentions'];
      /** The `seq` of the read entries whose text is starred (composer-context KD-6). */
      starredSeqs: ConversationView['starredSeqs'];
      /** The conversation's delayed messages by term, as of the latest read (composer-context KD-5). */
      delayed: ConversationView['delayed'];
      /** The tools allowed to the conversation, in the order they were allowed. */
      grantedTools: ConversationView['grantedTools'];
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
 * read in several pages joins theirs to its own. A sub-agent's chat has neither.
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
      scripts: page.scripts,
      focus: page.focus,
      training: page.training,
      seenThroughSeq: page.seenThroughSeq,
      trackerTask: page.trackerTask,
      unavailableMentions: page.unavailableMentions,
      starredSeqs: page.starredSeqs,
      delayed: page.delayed,
      grantedTools: page.grantedTools,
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
    scripts: page.scripts,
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
  /** What the user chose for the message (KD-5); absent — nothing. */
  tools?: readonly MessageTool[];
  /** The field's pills the message was sent with, shown on it until the re-read (composer-context Flow 1); absent — none. */
  pills?: readonly Pill[];
  createdAt: string;
};

/**
 * A part of `delta`: `generationId` — the model call it belongs to; `offset` is the length of its text before it — of
 * its kind's, or of its tool call's arguments — `at` — when it came (ms).
 */
export type DraftPart = {
  generationId: string;
  offset: number;
  text: string;
  at: number;
} & (
  | { kind: Exclude<DeltaKind, 'tool_args'> }
  | { kind: 'tool_args'; callId: string; tool: string }
);

/** A tool call the model is writing: the raw JSON text of its arguments so far and when its first part came (ms). */
export type DraftCall = {
  callId: string;
  tool: string;
  args: string;
  at: number;
};

/**
 * The observed model call as its parts arrive (model-catalogue KD-5): its `generationId`, which its stored answer
 * carries too, the answer's text and the reasoning, each with the time its first part came — the reasoning row's
 * duration until the step is stored — and the tool calls being written, in the order their first parts came.
 */
export type Draft = {
  generationId: string;
  text: string;
  reasoning: string;
  textAt: number | null;
  reasoningAt: number | null;
  calls: readonly DraftCall[];
};

/** The draft a part writes into: the current one when the part is of its model call, else a new empty one. */
function draftOf(draft: Draft | null, part: DraftPart): Draft {
  return draft !== null && draft.generationId === part.generationId
    ? draft
    : {
        generationId: part.generationId,
        text: '',
        reasoning: '',
        textAt: null,
        reasoningAt: null,
        calls: [],
      };
}

/** A call's arguments part by the same offset rule as a text: starts the call anew, appends, or is dropped. */
function applyCallPart(
  draft: Draft | null,
  part: Extract<DraftPart, { kind: 'tool_args' }>,
): Draft | null {
  const current = draftOf(draft, part);
  const index = current.calls.findIndex((call) => call.callId === part.callId);
  const call = current.calls[index];
  if (part.offset !== 0 && part.offset !== call?.args.length) return draft;
  const next: DraftCall =
    part.offset === 0
      ? { callId: part.callId, tool: part.tool, args: part.text, at: part.at }
      : { ...call, args: call.args + part.text };
  return {
    ...current,
    calls:
      index === -1
        ? [...current.calls, next]
        : current.calls.map((other, at) => (at === index ? next : other)),
  };
}

/**
 * A part of another model call than the draft's writes into a new draft. Then, for each kind on its own, and for each
 * tool call's arguments on their own: `offset` 0 starts that text anew, an `offset` equal to its length appends, any
 * other part is dropped and leaves the draft as it was — a part delivered twice or after a gap neither doubles nor
 * loses text, and the answer's first part keeps the reasoning before it.
 */
export function applyDraftPart(
  draft: Draft | null,
  part: DraftPart,
): Draft | null {
  if (part.kind === 'tool_args') return applyCallPart(draft, part);
  const current = draftOf(draft, part);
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

/** A reasoning the feed saw live (chat-elements KD-4, Invariant 5): when it began and ended, ms. */
export type ReasoningTime = { startedAt: number; completedAt: number };

/**
 * The reasoning times after a read that brought `added` entries: once they take the draft's place, the draft's
 * reasoning goes under the new model answer of the draft's model call — its stored step — and lasts until the
 * answer's first part, or until `now` when the step ended without text.
 */
export function reasoningTimesAfterRead({
  times,
  draft,
  added,
  now,
}: {
  times: ReadonlyMap<number, ReasoningTime>;
  draft: Draft | null;
  added: readonly HistoryEntry[];
  now: number;
}): ReadonlyMap<number, ReasoningTime> {
  const startedAt = draft?.reasoningAt ?? null;
  if (draft === null || startedAt === null) return times;
  const answer = added.find(
    (entry) =>
      entry.kind === 'model_answer' &&
      entry.content.generationId === draft.generationId &&
      entry.content.reasoning !== null,
  );
  if (answer === undefined) return times;
  const completedAt =
    draft.textAt !== null && draft.textAt >= startedAt ? draft.textAt : now;
  return new Map(times).set(answer.seq, { startedAt, completedAt });
}

const sameCalls = (
  a: readonly DraftCall[] = [],
  b: readonly DraftCall[] = [],
): boolean =>
  a.length === b.length &&
  a.every(
    (call, index) =>
      call.callId === b[index].callId && call.args === b[index].args,
  );

const sameDraft = (a: Draft | null, b: Draft | null): boolean =>
  a?.generationId === b?.generationId &&
  a?.text === b?.text &&
  a?.reasoning === b?.reasoning &&
  sameCalls(a?.calls, b?.calls);

/**
 * The draft after a successful read: the stored answer of its model call, among the new entries, replaces it; an
 * answer of another call does not, since the draft's call may have started while the read was on the way. A view
 * whose agent is not `working` says no model step is in flight, so a draft the read found unchanged (a `delta` that
 * came after its stored answer, or a call that failed without one) is a leftover. A draft whose answer or reasoning
 * changed while the read was on the way belongs to a step that started after the server built the view, and stays.
 */
export function draftAfterRead({
  draftAtStart,
  draft,
  added,
  view,
}: {
  draftAtStart: Draft | null;
  draft: Draft | null;
  added: readonly HistoryEntry[];
  view: FeedView;
}): Draft | null {
  if (draft === null) return null;
  const stored = added.some(
    (entry) =>
      entry.kind === 'model_answer' &&
      entry.content.generationId === draft.generationId,
  );
  if (stored) return null;
  const status: ChatStatus | AgentStatus =
    view.kind === 'thread' ? view.chat.status : view.agent.status;
  return status !== 'working' && sameDraft(draft, draftAtStart) ? null : draft;
}

// ---------------------------------------------------------------------------------------------------
// Data parts: what the feed components (DocumentCompact, EventLine) receive

/** Names of the `data-*` parts; a component is picked by `MessagePrimitive.Parts` `data.by_name`. */
export const FEED_PART = {
  document: 'document',
  event: 'event',
  answerRefused: 'answer-refused',
  testRunCard: 'test-run-card',
  trainingCard: 'training-card',
  trainingRound: 'training-round',
  queued: 'queued',
} as const;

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

/**
 * The notepad document a report names (feed-widgets KD-1): its card reads the document of the feed's conversation; an
 * inherited one stays with the source conversation and is not read.
 */
export type DocumentPartData = {
  documentId: number;
  title: string;
  inherited: boolean;
  /** The step whose launch named the report's agent: the card stands in that step's subagent block (chat-aui-model KD-5). */
  stepSeq?: number;
};

/** A document whose first part the chat agent is writing: it has no number yet, so its card does not open. */
export type NewDocumentData = {
  documentId: null;
  title: string;
  /** The text written so far. */
  text: string;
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
  /** The training's result from its `notice` entry; null — it left none, or there was nothing to improve. */
  result: TrainingRound | null;
};

/** The trainer's line with a training's result (trainer-continue KD-5), from the `notice` entry's `trainingRound`. */
export type TrainingRoundPartData = {
  createdAt: string;
  /** null — the trainer found nothing to improve. */
  result: TrainingRound | null;
};

/** The schedule card of a successful `manage_schedule` call (chat-scheduling KD-1), read from the call and its result. */
export type ScheduleCardData = {
  /** The schedule of the call: the first line of its result, `Schedule <id>: <name>`. */
  scheduleId: string;
  name: string;
  /** The call's `args.action`: the result word of a pause or a resume; a delete reads nothing. */
  action: ScheduleToolAction;
  /** The result's second line is `SCHEDULE_ACCESS_DROPPED_LINE`: the change took full access away. */
  accessDropped: boolean;
};
/** The plan card carries nothing: it shows the conversation's current list (chat-elements KD-2). */
export type PlanCardData = Record<string, never>;
/** The task card of a successful `manage_task` call (tracker-chat KD-4), read from the call and its result. */
export type TaskCardData = {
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
/**
 * Where an app's build group of a turn stands: writing while the turn runs, fixing
 * errors after an `invalid_arguments` refusal, saved by its last call, not saved when the turn ended on a refusal, and
 * stopped when the turn ended before the last call answered.
 */
export type AppBuildStage =
  'building' | 'fixing' | 'saved' | 'not_saved' | 'stopped';

/**
 * The app card of a build group: on the group's first `create_app` or `edit_app` call; the
 * other calls of the group are rows of the chain.
 */
export type AppBuildData = {
  /** The app's id: known from an edit or from a call that saved it; null — the group never saved the app. */
  appId: string | null;
  /** The last name the group's calls wrote; null — none did. */
  name: string | null;
  stage: AppBuildStage;
  /** The version the group's last success saved, and whether that call was an edit; null — none saved. */
  saved: { version: number; edited: boolean } | null;
  /**
   * What the group's last call writes while the turn builds: a new app's program, or an edit's patch over the
   * app's current program; null once the group has an outcome to show, and for an edit whose app is not named yet.
   */
  preview: AppPreviewSource | null;
};

/** The program text an app card previews: a whole program, or a patch over the current program of `appId`. */
export type AppPreviewSource =
  { program: string } | { appId: string; patch: string };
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

/** The queued row carries nothing: `liveTail` places it by `chat.waitReason`. */
export type QueuedPartData = Record<string, never>;

export type FeedPartName = (typeof FEED_PART)[keyof typeof FEED_PART];

/** What each part of the feed carries; the registry and the parts built here are both checked against it. */
export type FeedPartData = {
  [FEED_PART.document]: DocumentPartData;
  [FEED_PART.event]: EventPartData;
  [FEED_PART.answerRefused]: AnswerRefusedPartData;
  [FEED_PART.testRunCard]: TestRunCardPartData;
  [FEED_PART.trainingCard]: TrainingCardPartData;
  [FEED_PART.trainingRound]: TrainingRoundPartData;
  [FEED_PART.queued]: QueuedPartData;
};

/**
 * The tool name every procedure call's part carries (agent-procedures KD-2): the `procedure__*` names come from an
 * agent's version, and the library finds a call's view by its exact name, so one record draws them all.
 */
export const PROCEDURE_TOOL = 'procedure';

/** A tool call as its part carries it: what a tool record of the feed widget registry reads (feed-widgets KD-1). */
export type ToolCallOf = Pick<
  ToolCallMessagePartProps,
  'toolName' | 'args' | 'result' | 'artifact' | 'mcp'
>;

/** What the view of each tool that has a record in the registry reads from its call (feed-widgets KD-1). */
/** The four tools that start agents: their calls are items of the step's subagent block (chat-aui-model KD-3). */
type LaunchTool =
  | typeof START_AGENT_TOOL
  | typeof START_DEEP_AGENT_TOOL
  | typeof START_TRAINER_TOOL
  | typeof TASK_TOOL;

export type FeedToolData = {
  [ASK_USER_TOOL]: Form;
  [CREATE_APP_TOOL]: AppBuildData;
  [EDIT_APP_TOOL]: AppBuildData;
  [MANAGE_SCHEDULE_TOOL]: ScheduleCardData;
  [MANAGE_TASK_TOOL]: TaskCardData;
  [NOTEPAD_CREATE_TOOL]: DocumentPartData | NewDocumentData;
  [PRESENT_TOOL]: GenerativeUISpec;
  [PROCEDURE_TOOL]: ProcedureCallView;
} & { [K in (typeof TASK_LIST_TOOLS)[number]]: PlanCardData } & {
  [K in LaunchTool]: LaunchData;
};

/** A subagent's last report as its launch call carries it (KD-5): what the report handoff shows (KD-9). */
export type LaunchReport = Pick<
  Extract<HistoryEntry, { kind: 'child_report' }>['content'],
  'agentId' | 'text' | 'toolCalls' | 'durationMs'
> & { createdAt: string };

/**
 * What the subagent block reads from a launch call: the agents it started, in launch order (KD-4), and the last
 * reports of those of them whose report the feed holds (KD-5).
 */
export type LaunchData = {
  agentIds: readonly string[];
  reports: readonly LaunchReport[];
};

const isLaunchReport = (value: unknown): value is LaunchReport =>
  isJsonObject(value) &&
  typeof value['agentId'] === 'string' &&
  (typeof value['text'] === 'string' || value['text'] === null) &&
  typeof value['toolCalls'] === 'number' &&
  typeof value['durationMs'] === 'number' &&
  typeof value['createdAt'] === 'string';

/**
 * A launch call's data (KD-3): the call's `agentIds` and its agents' reports; null for a call that started none — a
 * refusal, an error before the start, the moment before the start is recorded — which the general call row draws.
 */
export function launchOf({
  artifact,
}: Pick<ToolCallOf, 'artifact'>): LaunchData | null {
  if (!isJsonObject(artifact)) return null;
  const ids = artifact['agentIds'];
  const reports = artifact['reports'];
  return Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id) => typeof id === 'string')
    ? {
        agentIds: ids,
        reports: Array.isArray(reports) ? reports.filter(isLaunchReport) : [],
      }
    : null;
}

/**
 * The nodes of a launch call's agents in the tree of its feed (KD-3, DC-3): each id in `agentIds` order, found at any
 * depth; null for an agent the tree does not hold yet.
 */
export function launchNodesOf(
  children: readonly AgentNode[],
  agentIds: readonly string[],
): (AgentNode | null)[] {
  const byId = new Map<string, AgentNode>();
  const walk = (nodes: readonly AgentNode[]): void => {
    for (const node of nodes) {
      byId.set(node.agentId, node);
      walk(node.children);
    }
  };
  walk(children);
  return agentIds.map((id) => byId.get(id) ?? null);
}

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
  procedure?: AnswerToolCall['procedure'];
  /** The agents a launch call started, in launch order (chat-aui-model KD-4); absent when it started none. */
  agentIds?: AnswerToolCall['agentIds'];
  /** The last reports of the agents in `agentIds` the feed holds (KD-5); absent when it holds none. */
  reports?: readonly LaunchReport[];
  /** The `seq` of the model answer that made the call: the launches of one step are one subagent block (KD-2). */
  stepSeq: number;
  /** Copied into a fork: the item the call made stays with the source conversation (KD-9). */
  inherited?: true;
  refusalReason: ToolRefusalReason | null;
  /** The refused model of a refusal by model (MC-16); absent or null otherwise. */
  refusalDetail?: ToolResult['refusalDetail'];
  /** What a code run's script printed; null for other tools and for a failed run. */
  output: string | null;
  /** The tools a `try_script` run recorded and did not send (MC-10); absent for other tools. */
  recorded?: ToolResult['recorded'];
  /** The call's script still runs in the background; absent otherwise. */
  background?: true;
  /** Why a code run ended `interrupted`; absent for any other call. */
  interruption?: ToolResult['interruption'];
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
  /**
   * The file a call's result carries, shown only in the call's expanded details; absent for a call without one and for
   * `save_file`, whose file is a part of its own right after the call (`resultParts`).
   */
  file?: FileSummary;
  /** The first task-list call of its turn: the plan card's place (chat-elements KD-2); absent on every other call. */
  firstTaskListCall?: true;
  /** The app a successful `create_app` or `edit_app` call saved (its result's `app`); absent for every other call. */
  app?: AppRef;
  /** The first call of an app's build group: the app card's place and its state; absent otherwise. */
  appBuild?: AppBuildData;
  startedAt: string | null;
  finishedAt: string | null;
};

/**
 * A pill on a sent message (composer-context UXRD MN-03, DC-6): `unavailable` — no link, the thing is gone or closed to
 * the user; `title` — `null` when it was unavailable already at the send, its kind's word stands in its place.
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
 * `metadata.custom` of a feed message: the source label (MC-9, MC-10, AV-04), the draft mark, what
 * the user chose for his message (KD-5) and the schedule that sent it (schedules SH-07).
 */
export type FeedMessageMeta =
  | {
      kind: 'task';
      tools: readonly MessageTool[];
      schedule: ScheduleMark | null;
      /** The files of the message, in their order (conversation-files AC-09.1, DC-9), without its snapshots' (DC-5). */
      files: readonly FileSummary[];
      /** The pills of the message (composer-context MN-03). */
      mentions: readonly MessageMention[];
      /** The message's text is starred (composer-context KD-6). */
      starred?: true;
    }
  | {
      kind: 'user';
      tools: readonly MessageTool[];
      schedule: ScheduleMark | null;
      files: readonly FileSummary[];
      mentions: readonly MessageMention[];
      starred?: true;
    }
  | {
      kind: 'parent';
      fromConversation: boolean;
      senderDescription: string | null;
    }
  | {
      /** A turn's message (chat-aui-model KD-1): everything the agent did in the turn and its final answer. */
      kind: 'answer';
      /** AV-04: in a sub-agent's chat a turn that ends in an answer without tool calls is the agent's report. */
      report: boolean;
      /** The `seq` of every entry the message draws, in order. */
      seqs: readonly number[];
      /**
       * The `seq` of the turn's final answer without tool calls, the only boundary `throughSeq` takes (improvements
       * KD-3); null — the turn has none.
       */
      answerSeq: number | null;
    }
  /** The draft of a turn whose opening entry the store has not read yet (KD-1). */
  | { kind: 'draft' }
  | { kind: 'part' };

type LikePart = Exclude<ThreadMessageLike['content'], string>[number];
type ToolCallLikePart = Extract<LikePart, { type: 'tool-call' }>;
type JsonObject = NonNullable<ToolCallLikePart['args']>;
type MessageTiming = NonNullable<
  NonNullable<ThreadMessageLike['metadata']>['timing']
>;

/**
 * A text part of a turn's message (KD-1, KD-2): `id` is `seq-{seq}` of its answer, `draft` for the draft's;
 * `intermediate` — more steps of the turn follow it, so it is no final answer; `goesOn` — a part of a cut-off answer
 * that later text of the turn goes on from, so it belongs to the final answer; `status` — the text is written whole:
 * it shows at once wherever it moves in the message, while the text still written is revealed as it comes.
 */
export type FeedTextPart = {
  type: 'text';
  id: string;
  text: string;
  intermediate?: true;
  goesOn?: true;
  status?: { type: 'complete' };
};

/** A source of a call's result, right after the call (KD-6): it knows its call and its number. */
export type FeedSourcePart = {
  type: 'source';
  sourceType: 'url';
  /** `{callId}:{number}`. */
  id: string;
  url: string;
  title: string;
  callId: string;
  number: number;
};

/**
 * The file a `save_file` call saved, right after the call (KD-5): the library's `file` part with the file's id, type and
 * name, and the file's kind and size besides.
 */
export type FeedFilePart = {
  type: 'file';
  /** The call that saved the file. */
  id: string;
  /** The file's id in the feed's conversation. */
  data: string;
  sourceType: 'id';
  mimeType: string;
  filename: string;
  kind: FileSummary['kind'];
  size: number;
};

/** The conversation file a `file` part names (KD-5); null for any other part. */
export function feedFileOf(part: {
  readonly type: string;
}): FileSummary | null {
  if (part.type !== 'file') return null;
  return (
    FileSummarySchema.safeParse({
      id: Reflect.get(part, 'data'),
      name: Reflect.get(part, 'filename'),
      mediaType: Reflect.get(part, 'mimeType'),
      kind: Reflect.get(part, 'kind'),
      size: Reflect.get(part, 'size'),
    }).data ?? null
  );
}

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
// The feed build

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'] & {
  /** The call's script still runs in the background (`withScript`). */
  background?: true;
};
type NoticeContent = Extract<HistoryEntry, { kind: 'notice' }>['content'];

const time = (iso: string): number => Date.parse(iso);

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function meta(custom: FeedMessageMeta): ThreadMessageLike['metadata'] {
  return { custom };
}

/** The `id` of a part an entry gives: its text, reasoning, event or notice line (KD-1). */
const seqPartId = (seq: number): string => `seq-${seq}`;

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

/**
 * The call's run (KD-2): start and end from its result; a call without a result started when its answer was written,
 * so a chain of thought tells how long its running steps take.
 */
function callTimingOf(
  result: ToolResult | undefined,
  answeredAt: string,
): NonNullable<ToolCallLikePart['timing']> {
  const startedAt = time(result?.startedAt ?? answeredAt);
  const finishedAt = result?.finishedAt ?? null;
  return finishedAt === null
    ? { startedAt }
    : { startedAt, completedAt: time(finishedAt) };
}

/** The agents a call launched; none for an inherited call, since a fork copies no child agents. */
const launchedIdsOf = (
  call: AnswerToolCall,
  inherited: boolean,
): NonNullable<AnswerToolCall['agentIds']> =>
  inherited ? [] : (call.agentIds ?? []);

/**
 * The result of a call whose script went to the background: nothing to show while the script runs, then its real end.
 * The recorded text is written for the model. The call's own times stay, so the chain's time does not change.
 */
function withScript(result: ToolResult, script: BackgroundScript): ToolResult {
  if (script.state === 'running')
    return { ...result, text: null, output: null, background: true };
  const { outcome, text, output, interruption } = script;
  return { ...result, outcome, text, output, interruption };
}

function toolCallPart(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  {
    answeredAt,
    recordName,
    savedRecord,
    fileName,
    reports = [],
    decision,
    inherited,
    firstTaskListCall,
    stepSeq,
  }: Pick<
    ToolCallArtifact,
    'recordName' | 'savedRecord' | 'fileName' | 'reports' | 'stepSeq'
  > & {
    /** When the answer that made the call was written. */
    answeredAt: string;
    /** The decision the call asked the user for; absent for a call that asked nothing. */
    decision?: Confirmation;
    inherited: boolean;
    firstTaskListCall: boolean;
  },
): ToolCallLikePart {
  const outcome = result?.outcome ?? null;
  // The arguments the call ran with — an approved request's, the user's edit included — else the model's (FR-11,
  // AC-12.1).
  const approvedAnswer =
    decision?.resolution?.approve === true ? decision.resolution : null;
  const ranArgs = approvedAnswer === null ? call.args : approvedAnswer.args;
  const agentIds = launchedIdsOf(call, inherited);
  const file = result?.file ?? null;
  const artifact: ToolCallArtifact = {
    // The answer entry may mark a call done before the feed has read its result: until then the call still runs.
    state:
      result !== undefined
        ? 'done'
        : call.state === 'done'
          ? 'sending'
          : call.state,
    outcome,
    server: call.server,
    toolTitle: call.toolTitle,
    argLabels: call.argLabels,
    scriptCode: call.scriptCode,
    ...(call.procedure === undefined ? {} : { procedure: call.procedure }),
    ...(agentIds.length === 0 ? {} : { agentIds }),
    ...(reports.length === 0 ? {} : { reports }),
    stepSeq,
    ...(inherited ? { inherited: true as const } : {}),
    refusalReason: result?.refusalReason ?? null,
    refusalDetail: result?.refusalDetail ?? null,
    output: result?.output ?? null,
    recorded: result?.recorded,
    background: result?.background,
    interruption: result?.interruption,
    recordName,
    savedRecord,
    fileName,
    ...(file === null || savesFile(call) ? {} : { file }),
    ...(firstTaskListCall ? { firstTaskListCall: true as const } : {}),
    ...(result?.app === undefined ? {} : { app: result.app }),
    startedAt: result?.startedAt ?? null,
    finishedAt: result?.finishedAt ?? null,
  };
  return {
    type: 'tool-call',
    toolCallId: call.callId,
    // A procedure's own name stays in its projection (agent-procedures KD-2).
    toolName: call.procedure === undefined ? call.tool : PROCEDURE_TOOL,
    args: isJsonObject(ranArgs) ? ranArgs : {},
    argsText: JSON.stringify(ranArgs ?? null),
    result: result?.text ?? undefined,
    isError: outcome !== null && ERROR_OUTCOMES.has(outcome),
    artifact,
    ...mcpAppOf(call, result),
    ...(decision === undefined ? {} : { approval: approvalOf(decision) }),
    timing: callTimingOf(result, answeredAt),
  };
}

/**
 * `mcp.app` of a call's part (chat-forms KD-5, «Часть вызова в ленте»): the `ui://` widget its result names and the
 * server's name, only on a successful MCP call; the library draws such a part with the MCP App slot.
 */
function mcpAppOf(
  call: AnswerToolCall,
  result: ToolResult | undefined,
): Pick<ToolCallLikePart, 'mcp'> {
  return call.server === null ||
    result?.outcome !== 'success' ||
    result.resourceUri === undefined
    ? {}
    : {
        mcp: {
          app: { resourceUri: result.resourceUri, serverId: call.server },
        },
      };
}

/**
 * The part of the call `callId` among `entries`, as the feed builds it, when it carries a widget (`mcp.app`): what the
 * `mcp_app` tab draws (chat-forms KD-5). Null while `entries` lack the call or its result, or the call has no widget.
 */
export function mcpAppCallOf(
  entries: readonly HistoryEntry[],
  callId: string,
): ToolCallLikePart | null {
  let call: AnswerToolCall | undefined;
  let answer: { createdAt: string; seq: number } = { createdAt: '', seq: 0 };
  let result: ToolResult | undefined;
  for (const entry of entries) {
    if (entry.kind === 'model_answer' && call === undefined) {
      call = entry.content.toolCalls.find(
        (candidate) => candidate.callId === callId,
      );
      answer = entry;
    }
    if (entry.kind === 'tool_result' && entry.content.callId === callId)
      result = entry.content;
  }
  if (call === undefined || result === undefined) return null;
  const part = toolCallPart(call, result, {
    answeredAt: answer.createdAt,
    stepSeq: answer.seq,
    inherited: false,
    firstTaskListCall: false,
  });
  return part.mcp === undefined ? null : part;
}

/** The result text of a built-in call that succeeded; null for an MCP call, before the result and for any other outcome. */
function successText({ result, artifact }: ToolCallOf): string | null {
  return isJsonObject(artifact) &&
    artifact['server'] === null &&
    artifact['outcome'] === 'success' &&
    typeof result === 'string'
    ? result
    : null;
}

/** The first line of a `manage_schedule` result (chat-scheduling design-server.md). */
const SCHEDULE_RESULT_TITLE = /^Schedule (\S+): (.+)$/;

/**
 * The schedule card of a `manage_schedule` call (chat-scheduling KD-1); null before the result, for a call that did not
 * succeed and for a result whose first line does not name a schedule or whose action is unknown — those stay the
 * call's row.
 */
export function scheduleCardOf(call: ToolCallOf): ScheduleCardData | null {
  const text = successText(call);
  if (text === null) return null;
  const lines = text.split('\n');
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
 * The task card of a `manage_task` call (tracker-chat KD-4); null before the result, for a call that did not succeed
 * and for a result whose first line names no task — those stay the call's row.
 */
export function taskCardOf(call: ToolCallOf): TaskCardData | null {
  const text = successText(call);
  if (text === null) return null;
  const named = parseTaskLine(text);
  const action = TaskToolActionSchema.safeParse(
    stringField(call.args, 'action'),
  );
  if (named === null || !action.success) return null;
  return {
    taskId: named.id,
    title: named.title,
    action: action.data,
    ...parseTaskDoneLine(text),
  };
}

/**
 * The document card of the chat agent's `notepad_create` call: until the result, the title and the text written so far,
 * once both have begun; then the document the result names. Null outside a conversation's feed, for a call that did not
 * succeed and for a result whose first line names no document — those stay the call's row. A subagent's or deep agent's
 * document comes under its launch call or its report instead.
 */
export function documentCardOf(
  call: ToolCallOf,
  feedKind: FeedView['kind'] | null,
): DocumentPartData | NewDocumentData | null {
  if (feedKind !== 'thread') return null;
  if (isJsonObject(call.artifact) && call.artifact['outcome'] === null) {
    const title = stringField(call.args, 'title');
    const written = stringField(call.args, 'text');
    return title && written ? { documentId: null, title, text: written } : null;
  }
  const text = successText(call);
  const named = text === null ? null : parseDocumentLine(text);
  return named === null
    ? null
    : {
        documentId: named.id,
        title: named.title,
        inherited:
          isJsonObject(call.artifact) && call.artifact['inherited'] === true,
      };
}

/**
 * The text the model is adding to the document right now; null when it writes none. The number counts only once the text
 * after it has begun: until then `1` may be the start of `12`.
 */
export function arrivingTextOf(
  draft: Draft | null,
  documentId: number,
): string | null {
  for (const { tool, args } of draft?.calls ?? []) {
    if (tool !== NOTEPAD_APPEND_TOOL) continue;
    const written = parsePartialJsonObject(args);
    if (written === undefined) continue;
    const text = stringField(written, 'text');
    if (text && written['document'] === documentId) return text;
  }
  return null;
}

/**
 * The plan card of a task-list call (chat-elements KD-2, AC-16.1, AC-16.5): only the first call of its turn in a
 * conversation's feed; every other call, and every call in an agent's feed, stays the call's row.
 */
export function planCardOf(
  { artifact }: ToolCallOf,
  feedKind: FeedView['kind'] | null,
): PlanCardData | null {
  return feedKind === 'thread' &&
    isJsonObject(artifact) &&
    artifact['firstTaskListCall'] === true
    ? {}
    : null;
}

/** The app card of a build group's first call; null for every other call, which stays a row. */
export function appBuildOf({ artifact }: ToolCallOf): AppBuildData | null {
  return isJsonObject(artifact) && isJsonObject(artifact['appBuild'])
    ? (artifact['appBuild'] as AppBuildData)
    : null;
}

/** The operations of a procedure call (agent-procedures KD-2); null when its projection is missing or unreadable. */
export function procedureOf({
  artifact,
}: ToolCallOf): ProcedureCallView | null {
  return (
    ProcedureCallViewSchema.safeParse(
      isJsonObject(artifact) ? artifact['procedure'] : undefined,
    ).data ?? null
  );
}

/** A part with the data its name carries. */
type DataPart = {
  [K in FeedPartName]: { name: K; data: FeedPartData[K] };
}[FeedPartName];

/** A `data-*` part of the feed, drawn by the feed widget registry; `id` keys it among its message's parts. */
function dataPart(id: string, { name, data }: DataPart): LikePart {
  return { type: `data-${name}`, id, data };
}

/** A feed message of `data-*` parts of its own: a report's document, a line between turns, the first training card. */
function partsMessage(
  id: string,
  createdAt: string,
  parts: readonly DataPart[],
): ThreadMessageLike {
  return {
    id,
    role: 'assistant',
    createdAt: new Date(createdAt),
    content: parts.map(({ name, data }) => ({ type: `data-${name}`, data })),
    metadata: meta({ kind: 'part' }),
  };
}

/** The feed line of a deep agent's refused answer; null for a notice meant for the model only. */
function answerRefusedOf(
  content: NoticeContent,
  createdAt: string,
): AnswerRefusedPartData | null {
  const { missingReport } = content;
  return missingReport === undefined ? null : { missingReport, createdAt };
}

/**
 * The line a notice gives (MC-15, trainer-continue KD-5): a training's result is the trainer's line, a refusal over a
 * lacking final report names the subagent; null for a notice meant for the model only.
 */
function noticeLineOf(
  content: NoticeContent,
  createdAt: string,
): DataPart | null {
  if (content.trainingRound !== undefined)
    return {
      name: FEED_PART.trainingRound,
      data: { createdAt, result: content.trainingRound },
    };
  const refused = answerRefusedOf(content, createdAt);
  return refused === null
    ? null
    : { name: FEED_PART.answerRefused, data: refused };
}

/** A string field of an unknown value. */
function stringField(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const field: unknown = Reflect.get(value, key);
  return typeof field === 'string' && field !== '' ? field : undefined;
}

/** A test run card as `testRunCardsOf` places it; the answer of its call gives its time. */
type TestRunCard = Omit<TestRunCardPartData, 'createdAt'> & { key: string };

/**
 * The test run's cards by the call they stand right after. In the chat that started the run: one card with every round,
 * at the call that launched the trainer. On the trainer's page: the first card at the call that started round 1
 * (`create_agent`) with the rounds not asked for; a card of its own at the call that started each round asked for after
 * the summary.
 */
function testRunCardsOf(
  view: FeedView,
  launchCalls: ReadonlyMap<string, string>,
): Map<string, TestRunCard[]> {
  const cards = new Map<string, TestRunCard[]>();
  const { training } = view;
  if (training === null || training.run === null) return cards;
  const rounds = training.run.rounds.map((round, index) => ({
    ...round,
    number: index + 1,
  }));
  if (view.kind === 'thread' && !training.isRoot) {
    const launch = launchCalls.get(training.trainingId);
    if (launch !== undefined && rounds.length > 0)
      cards.set(launch, [
        { key: 'test-run-first', first: true, last: true, rounds },
      ]);
    return cards;
  }
  const asked = rounds.filter((round) => round.requested);
  const place = (callId: string, card: TestRunCard) =>
    cards.set(callId, [...(cards.get(callId) ?? []), card]);
  const [first] = rounds;
  if (first !== undefined)
    place(first.startCallId, {
      key: 'test-run-first',
      first: true,
      last: asked.length === 0,
      rounds: rounds.filter((round) => !round.requested),
    });
  asked.forEach((round, index) =>
    place(round.startCallId, {
      key: `test-run-${round.number}`,
      first: false,
      last: index === asked.length - 1,
      rounds: [round],
    }),
  );
  return cards;
}

/** The trainer's tool that starts the next training of the conversation (trainer-continue design-server.md, KD-4). */
const RETRAIN_TOOL = 'retrain' satisfies (typeof TRAINER_TOOLS)[number];

/** The training cards of a feed: the first at the start of the feed, each next one by the `retrain` call it follows. */
type TrainingCards = {
  start: TrainingCardPartData | null;
  byCall: ReadonlyMap<string, TrainingCardPartData>;
};

/**
 * The training cards of a training's own conversation by where they stand (KD-5, Invariant 4): the first one at the
 * start of the feed, which only a window holding the history's start shows; each next one right after the `retrain`
 * call that succeeded. A `notice` with `trainingRound` gives its result to the card before it. None outside a
 * training's root.
 */
function trainingCardsOf(
  view: FeedView,
  entries: readonly HistoryEntry[],
  results: ReadonlyMap<string, ToolResult>,
): TrainingCards {
  const training = view.kind === 'thread' ? view.training : null;
  if (training === null || training.testRun || !training.isRoot)
    return { start: null, byCall: new Map() };
  const cards: { callId: string | null; result: TrainingRound | null }[] =
    view.hasOlder ? [] : [{ callId: null, result: null }];
  for (const entry of entries) {
    if (entry.kind === 'model_answer')
      for (const call of entry.content.toolCalls)
        if (
          call.tool === RETRAIN_TOOL &&
          call.server === null &&
          results.get(call.callId)?.outcome === 'success'
        )
          cards.push({ callId: call.callId, result: null });
    const last = cards.at(-1);
    if (
      entry.kind === 'notice' &&
      entry.content.trainingRound !== undefined &&
      last !== undefined
    )
      last.result = entry.content.trainingRound;
  }
  const latest = training.round ?? cards.length;
  const data = cards.map(({ callId, result }, index) => ({
    callId,
    card: {
      number: latest - (cards.length - 1 - index),
      name: training.agentName ?? '',
      last: index === cards.length - 1,
      result,
    },
  }));
  return {
    start: data.find(({ callId }) => callId === null)?.card ?? null,
    byCall: new Map(
      data.flatMap(({ callId, card }) =>
        callId === null ? [] : [[callId, card] as const],
      ),
    ),
  };
}

/** A `save_file` call: the file it saved is a file the agent made for the user, a part of its own after the call. */
const savesFile = (call: AnswerToolCall): boolean =>
  call.server === null && call.tool === SAVE_FILE_TOOL;

/** The file a file tool's call names: `save_file` writes `name`, `read_file` reads `fileId`; null for other calls. */
function fileNameOf(
  call: AnswerToolCall,
  fileNames: ReadonlyMap<string, string>,
): string | null {
  if (savesFile(call)) return stringField(call.args, 'name') ?? null;
  if (call.server !== null || call.tool !== READ_FILE_TOOL) return null;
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
 * The decision of each call of the feed's own agent that asked the user, by the call's id (chat-aui-model FR-10): the
 * call's request state; the decisions of the agents under it belong to their own calls. A call that asked more than
 * once (an MCP server's second request) is read by its open decision, else by its last one.
 */
function decisionsByCallOf(view: FeedView): Map<string, Confirmation> {
  const ownerId = feedAgentIdOf(view);
  const byCall = new Map<string, Confirmation>();
  for (const decision of view.decisions)
    if (
      decision.agentId === ownerId &&
      byCall.get(decision.callId)?.status !== 'open'
    )
      byCall.set(decision.callId, decision);
  return byCall;
}

/**
 * The library's approval gate of a call that asked the user (chat-aui-model FR-10, FR-12): pending while the decision
 * is open, approved or not once answered, `cancelled` once the call ended without an answer.
 */
function approvalOf(decision: Confirmation): ToolCallLikePart['approval'] {
  const id = decision.decisionId;
  if (decision.status === 'open') return { id };
  if (decision.status === 'cancelled') return { id, resolution: 'cancelled' };
  return { id, approved: decision.resolution?.approve === true };
}

/**
 * The record an approved record card's call created or changed (feed-widgets KD-5, DA-11): the card's call, once it
 * ended successfully; null for any other call.
 */
function savedRecordOf(
  decision: Confirmation | undefined,
  result: ToolResult | undefined,
): ChipRecord | null {
  if (
    decision === undefined ||
    decision.resolution?.approve !== true ||
    result?.outcome !== 'success'
  )
    return null;
  const card = recordCardOf(decision);
  return card?.next == null
    ? null
    : { id: card.recordId, kind: card.kind, name: card.next.name };
}

/** What the window's reports of one subagent give its launch call (chat-aui-model KD-5). */
type AgentReports = {
  /** The notepad documents its reports name, in order. */
  documents: DocumentPartData[];
  /** Its last report. */
  last: LaunchReport;
};

/**
 * The window's `child_report` entries by the reporting agent (KD-5, KD-9): the documents they name, which stand after the
 * last launch call of the step that launched the agent when the call is in the feed, else in the report's place; and
 * the last report, which the launch call carries to the block's report handoff.
 */
function agentReportsOf(
  entries: readonly HistoryEntry[],
  inheritedThrough: number,
): Map<string, AgentReports> {
  const reports = new Map<string, AgentReports>();
  for (const entry of entries) {
    if (entry.kind !== 'child_report') continue;
    const { agentId, text, toolCalls, durationMs, document } = entry.content;
    const documents = reports.get(agentId)?.documents ?? [];
    if (document !== null)
      documents.push({
        documentId: document.id,
        title: document.title,
        inherited: entry.seq <= inheritedThrough,
      });
    reports.set(agentId, {
      documents,
      last: {
        agentId,
        text,
        toolCalls,
        durationMs,
        createdAt: entry.createdAt,
      },
    });
  }
  return reports;
}

function optimisticMessage(entry: OptimisticEntry): ThreadMessageLike {
  return {
    id: `local-${entry.localId}`,
    role: 'user',
    createdAt: new Date(entry.createdAt),
    content: entry.text,
    metadata: meta({
      kind: 'user',
      tools: entry.tools ?? [],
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
 * The parts of the step being written (model-catalogue KD-5): its reasoning, which ends when the answer's first part
 * came after it, then its text. They end the open turn's message, or make the draft message while the store has not
 * read the turn's opening entry (KD-1).
 */
function draftParts(draft: Draft): LikePart[] {
  const parts: LikePart[] = [];
  const { reasoningAt } = draft;
  if (draft.reasoning !== '' && reasoningAt !== null) {
    // The reasoning ends when the answer's text or a tool call started after it.
    const answeredAt = [draft.textAt, ...draft.calls.map((call) => call.at)]
      .filter((at): at is number => at !== null && at >= reasoningAt)
      .sort((a, b) => a - b)[0];
    parts.push({
      type: 'reasoning',
      id: 'draft',
      text: draft.reasoning,
      timing:
        answeredAt === undefined
          ? { startedAt: reasoningAt }
          : { startedAt: reasoningAt, completedAt: answeredAt },
    });
  }
  if (draft.text !== '') {
    const text: FeedTextPart = {
      type: 'text',
      id: 'draft',
      text: draft.text,
      // The model writes its text before its calls.
      ...(draft.calls.length > 0 && { status: { type: 'complete' } }),
    };
    parts.push(text);
  }
  parts.push(...draft.calls.map(draftCallPart));
  return parts;
}

/**
 * A call the model is writing: a running call with the raw text of its arguments and what of them already
 * parses; its id is the call's, so the answer's stored call takes its place.
 */
function draftCallPart({
  callId,
  tool,
  args,
  at,
}: DraftCall): ToolCallLikePart {
  const artifact: ToolCallArtifact = {
    state: 'requested',
    outcome: null,
    server: null,
    // The step is not stored yet; its launches still group together.
    stepSeq: 0,
    refusalReason: null,
    output: null,
    startedAt: null,
    finishedAt: null,
  };
  return {
    type: 'tool-call',
    toolCallId: callId,
    toolName: tool,
    args: parsePartialJsonObject(args) ?? {},
    argsText: args,
    artifact,
    timing: { startedAt: at },
  };
}

/**
 * The draft as a message of its own: complete for assistant-ui, since the agent's work reaches the library as the
 * runtime's `isRunning` (`useFeedRuntime`). The reasoning row reads that the reasoning is still going from a draft
 * without answer text and without calls; an app being built has its card here too.
 */
function draftMessage(parts: LikePart[]): ThreadMessageLike {
  return {
    id: 'draft',
    role: 'assistant',
    content: withAppBuilds(parts, true),
    status: { type: 'complete', reason: 'unknown' },
    metadata: meta({ kind: 'draft' }),
  };
}

/**
 * The root waiting for a place under the running-agents limit (turn-context KD-5): an assistant message with the one
 * queued row. Complete for assistant-ui like the draft: the queued row, not the message's status, says the root waits.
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

const TASK_LIST_TOOL_NAMES: ReadonlySet<string> = new Set(TASK_LIST_TOOLS);

/** The events after which a turn's answer gets no time (EL-08) and «Continue» is offered (EL-06): the user cut the turn short. */
export const STOP_EVENTS: ReadonlySet<string> = new Set([
  'interrupted',
  'stopped',
]);

/** When an opening entry started its turn: a message's send time; null — a report opens it without a time. */
function turnStartOf(entry: HistoryEntry): number | null {
  switch (entry.kind) {
    case 'task':
    case 'user_message':
      return time(entry.content.sentAt ?? entry.createdAt);
    case 'agent_message':
      return time(entry.createdAt);
    default:
      return null;
  }
}

/** A turn as the feed build gathers its message: built in entry order, then drawn by `turnMessage`. */
type Turn = {
  /** `turn-{seq}` of the entry that opened it, or of its first entry in the window. */
  id: string;
  createdAt: string;
  /** The chain: reasoning, text, calls with their results, lines, in entry order. */
  parts: LikePart[];
  /** The calls that wait for the user, in call order: under the chain, before the final answer (KD-2). */
  awaiting: LikePart[];
  /** The event that ended the turn: under the chain, after the final answer. */
  end: LikePart | null;
  seqs: number[];
  answerSeq: number | null;
  /** The chat's failure that ended the turn (TH-08): the message's error. */
  failure: ReplyErrorData | null;
  /** When the message that opened the turn was sent; null — a report or a start above the window opened it. */
  startedAt: number | null;
  /** The first piece of the turn's first model answer: undefined before that answer, null — not recorded. */
  firstTokenAt: number | null | undefined;
  /** The final answer's time when the turn is timed (chat-elements KD-4). */
  endedAt: number | null;
  calls: number;
  taskListCalled: boolean;
  /** The next answer goes on from a cut-off one. */
  goesOn: boolean;
};

const newTurn = (
  seq: number,
  createdAt: string,
  startedAt: number | null,
): Turn => ({
  id: `turn-${seq}`,
  createdAt,
  parts: [],
  awaiting: [],
  end: null,
  seqs: [],
  answerSeq: null,
  failure: null,
  startedAt,
  firstTokenAt: undefined,
  endedAt: null,
  calls: 0,
  taskListCalled: false,
  goesOn: false,
});

/** A turn draws a message once it holds a part or a failure: a turn opened a moment ago has none yet. */
const drawsMessage = (turn: Turn): boolean =>
  turn.parts.length > 0 ||
  turn.awaiting.length > 0 ||
  turn.end !== null ||
  turn.failure !== null;

const APP_BUILD_TOOLS: ReadonlySet<string> = new Set([
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
]);

/** An app's build group of a turn: its calls in order and the app's id once known. */
type AppBuildGroup = { appId: string | null; calls: ToolCallLikePart[] };

/** What a call's part carries, read where it is: a draft's call has no artifact yet. */
const artifactOf = (part: ToolCallLikePart): Partial<ToolCallArtifact> =>
  isJsonObject(part.artifact)
    ? (part.artifact as Partial<ToolCallArtifact>)
    : {};

/**
 * The turn's build groups: `edit_app` joins its `appId`'s group; `create_app` calls up to and including the
 * first success are one group, and the next `create_app` starts another; a call whose app is known joins that app.
 */
function appBuildGroups(parts: readonly LikePart[]): AppBuildGroup[] {
  const groups: AppBuildGroup[] = [];
  const byApp = new Map<string, AppBuildGroup>();
  let creating: AppBuildGroup | null = null;
  for (const part of parts) {
    if (part.type !== 'tool-call' || !APP_BUILD_TOOLS.has(part.toolName))
      continue;
    const artifact = artifactOf(part);
    if (artifact.server != null) continue;
    const editedId =
      part.toolName === EDIT_APP_TOOL
        ? (stringField(part.args, 'appId') ?? null)
        : null;
    const savedId = artifact.app?.appId ?? null;
    const knownId = editedId ?? savedId;
    let group: AppBuildGroup | undefined =
      (knownId === null ? undefined : byApp.get(knownId)) ??
      (part.toolName === CREATE_APP_TOOL ? (creating ?? undefined) : undefined);
    if (group === undefined) {
      group = { appId: null, calls: [] };
      groups.push(group);
      if (part.toolName === CREATE_APP_TOOL) creating = group;
    }
    group.calls.push(part);
    if (knownId !== null && group.appId === null) {
      group.appId = knownId;
      byApp.set(knownId, group);
    }
    if (group === creating && savedId !== null) creating = null;
  }
  return groups;
}

/** A group's card, or null when every call was refused for a reason other than `invalid_arguments`. */
function appBuildOfGroup(
  { appId, calls }: AppBuildGroup,
  running: boolean,
): AppBuildData | null {
  const outcomes = calls.map(artifactOf);
  if (
    outcomes.every(
      (artifact) =>
        artifact.outcome === 'refused' &&
        artifact.refusalReason !== 'invalid_arguments',
    )
  )
    return null;
  let name: string | null = null;
  let saved: AppBuildData['saved'] = null;
  for (const [index, call] of calls.entries()) {
    name = stringField(call.args, 'name') ?? name;
    const { outcome, app } = outcomes[index];
    if (outcome === 'success' && app !== undefined)
      saved = { version: app.version, edited: call.toolName === EDIT_APP_TOOL };
  }
  const last = outcomes[outcomes.length - 1];
  const answered =
    last.outcome != null &&
    last.outcome !== 'interrupted' &&
    (last.outcome !== 'success' || last.app !== undefined);
  const stage: AppBuildStage =
    last.outcome === 'success' && last.app !== undefined
      ? 'saved'
      : answered
        ? running
          ? 'fixing'
          : 'not_saved'
        : running
          ? 'building'
          : 'stopped';
  return {
    appId,
    name,
    stage,
    saved,
    preview:
      stage === 'building' || stage === 'fixing'
        ? previewOf(calls[calls.length - 1])
        : null,
  };
}

/** What a build call's arguments give the preview so far. */
function previewOf(call: ToolCallLikePart): AppPreviewSource | null {
  if (call.toolName === CREATE_APP_TOOL)
    return { program: stringField(call.args, 'program') ?? '' };
  const appId = stringField(call.args, 'appId');
  return appId === undefined
    ? null
    : { appId, patch: stringField(call.args, 'patch') ?? '' };
}

/** The turn's parts with each app card's state on its build group's first call. */
function withAppBuilds(parts: LikePart[], running: boolean): LikePart[] {
  const cards = new Map<ToolCallLikePart, AppBuildData>();
  for (const group of appBuildGroups(parts)) {
    const card = appBuildOfGroup(group, running);
    if (card !== null) cards.set(group.calls[0], card);
  }
  if (cards.size === 0) return parts;
  return parts.map((part) => {
    if (part.type !== 'tool-call') return part;
    const card = cards.get(part);
    return card === undefined
      ? part
      : { ...part, artifact: { ...artifactOf(part), appBuild: card } };
  });
}

/**
 * The turn's message (KD-1, KD-2): the chain, the waiting calls, the final answer, the training's result line after
 * it, the event that ended the turn. The reasoning a going turn stands on — after its last call and text, while no call
 * waits for the user — is marked `running`: the chain stands first, so its place in the message no longer tells it.
 * `running` while the feed's agent works on the open turn, so a call without a result reads «running»; a chat's
 * failure is `incomplete` with the error block's data.
 */
function turnMessage(
  turn: Turn,
  { view, running }: { view: FeedView; running: boolean },
): ThreadMessageLike {
  const parts = withAppBuilds(turn.parts, running);
  // The final answer is every text after the turn's last call: it stands last, as one text, so the reasoning between
  // its pieces joins the chain above it. An answer's text a later call follows is a step of the chain.
  const answerFrom =
    parts.findLastIndex((part) => part.type === 'tool-call') + 1;
  const isAnswerText = (part: LikePart): boolean =>
    part.type === 'text' && !('intermediate' in part);
  // A cut-off answer is one with the answers that go on from it: its parts stay in the final answer whatever calls
  // came with them.
  const earlierTexts = parts.slice(0, answerFrom).filter(isAnswerText);
  const cutParts = new Set(
    earlierTexts.slice(
      earlierTexts.findLastIndex((part) => !('goesOn' in part)) + 1,
    ),
  );
  const isFinal = (part: LikePart, index: number): boolean =>
    cutParts.has(part) || (index >= answerFrom && isAnswerText(part));
  const final = parts.filter(isFinal);
  // A training's result line a notice gave after the final answer stays under it, where the trainer's line reads.
  const lastFinal = parts.findLastIndex(isFinal);
  const isClosingLine = (part: LikePart, index: number): boolean =>
    lastFinal !== -1 &&
    index > lastFinal &&
    part.type === `data-${FEED_PART.trainingRound}`;
  const closing = parts.filter(isClosingLine);
  const thinkingFrom =
    running && turn.awaiting.length === 0
      ? parts.findLastIndex(
          (part) => part.type === 'tool-call' || part.type === 'text',
        ) + 1
      : parts.length;
  const chain = parts.flatMap((part, index): LikePart[] => {
    if (isFinal(part, index) || isClosingLine(part, index)) return [];
    if (part.type === 'reasoning' && index >= thinkingFrom)
      return [{ ...part, status: { type: 'running' } }];
    if (part.type !== 'text') return [part];
    const step = { ...part, intermediate: true as const };
    return [step];
  });
  const timing: MessageTiming | null =
    turn.startedAt === null || turn.endedAt === null
      ? null
      : {
          streamStartTime: turn.startedAt,
          ...(turn.firstTokenAt == null
            ? {}
            : { firstTokenTime: turn.firstTokenAt - turn.startedAt }),
          totalStreamTime: turn.endedAt - turn.startedAt,
          totalChunks: 0,
          toolCallCount: turn.calls,
        };
  return {
    id: turn.id,
    role: 'assistant',
    createdAt: new Date(turn.createdAt),
    content: [
      ...chain,
      ...turn.awaiting,
      ...final,
      ...closing,
      ...(turn.end === null ? [] : [turn.end]),
    ],
    status:
      turn.failure !== null
        ? { type: 'incomplete', reason: 'error', error: turn.failure }
        : running
          ? { type: 'running' }
          : { type: 'complete', reason: 'unknown' },
    metadata: {
      custom: {
        kind: 'answer',
        report: view.kind === 'agent' && turn.answerSeq !== null,
        seqs: turn.seqs,
        answerSeq: turn.answerSeq,
      } satisfies FeedMessageMeta,
      ...(timing === null ? {} : { timing }),
    },
  };
}

/** What a call gives besides its own part, computed once per feed. */
type CallContext = {
  results: ReadonlyMap<string, ToolResult>;
  cards: readonly LibraryRecordCard[];
  /** The decision each call asked the user for, by the call's id (`decisionsByCallOf`). */
  decisions: ReadonlyMap<string, Confirmation>;
  /** The names of the files the feed's entries carry, by id: what a `read_file` row names. */
  fileNames: ReadonlyMap<string, string>;
  /** Entries up to this `seq` are a fork's copy; 0 — none. */
  inheritedThrough: number;
  testRunCards: ReadonlyMap<string, readonly TestRunCard[]>;
  trainingCards: TrainingCards;
  agentReports: ReadonlyMap<string, AgentReports>;
  /** The reasoning times the feed's store measured live, by the answer's `seq` (KD-6). */
  reasoningTimes: ReadonlyMap<number, ReasoningTime>;
};

/**
 * What stands right after a call, in the order of KD-5: its sources, the file `save_file` saved, the test run cards and the training card
 * it started. The documents of the agents a step launched stand after its last launch call (`launchDocumentParts`).
 */
function resultParts(
  call: AnswerToolCall,
  answeredAt: string,
  context: CallContext,
): LikePart[] {
  const result = context.results.get(call.callId);
  const parts: LikePart[] = (result?.sources ?? []).map((source) => {
    const part: FeedSourcePart = {
      type: 'source',
      sourceType: 'url',
      id: `${call.callId}:${source.number}`,
      url: source.url,
      title: source.title,
      callId: call.callId,
      number: source.number,
    };
    return part;
  });
  const file = result?.file ?? null;
  if (file !== null && savesFile(call)) {
    const part: FeedFilePart = {
      type: 'file',
      id: call.callId,
      data: file.id,
      sourceType: 'id',
      mimeType: file.mediaType,
      filename: file.name,
      kind: file.kind,
      size: file.size,
    };
    parts.push(part);
  }
  for (const { key, ...card } of context.testRunCards.get(call.callId) ?? [])
    parts.push(
      dataPart(key, {
        name: FEED_PART.testRunCard,
        data: { ...card, createdAt: answeredAt },
      }),
    );
  const training = context.trainingCards.byCall.get(call.callId);
  if (training !== undefined)
    parts.push(
      dataPart(`training-card-${call.callId}`, {
        name: FEED_PART.trainingCard,
        data: training,
      }),
    );
  return parts;
}

/**
 * The documents of the agents a step's launch calls started: after the step's last launch call, each with the step's
 * `seq`, so it joins the step's subagent block (KD-5).
 */
const launchDocumentParts = (
  agentIds: readonly string[],
  stepSeq: number,
  context: CallContext,
): LikePart[] =>
  agentIds.flatMap((agentId) =>
    (context.agentReports.get(agentId)?.documents ?? []).map((document) =>
      dataPart(`document-${document.documentId}`, {
        name: FEED_PART.document,
        data: { ...document, stepSeq },
      }),
    ),
  );

/** A model answer joins its turn: its reasoning and text, then each call with what it gave (KD-1, KD-5). */
function addAnswer(
  turn: Turn,
  entry: Extract<HistoryEntry, { kind: 'model_answer' }>,
  next: HistoryEntry | undefined,
  context: CallContext,
): void {
  const { reasoning, text, toolCalls, firstTokenAt } = entry.content;
  turn.seqs.push(entry.seq);
  if (turn.firstTokenAt === undefined)
    turn.firstTokenAt = firstTokenAt === null ? null : time(firstTokenAt);
  // turn-context AC-02.6: the model's reasoning stands before its answer. Only a reasoning the feed saw live has a
  // duration (chat-elements KD-4, Invariant 5).
  if (reasoning !== null) {
    const timing = context.reasoningTimes.get(entry.seq);
    turn.parts.push({
      type: 'reasoning',
      id: seqPartId(entry.seq),
      text: reasoning,
      ...(timing === undefined ? {} : { timing }),
    });
  }
  if (text !== '') {
    const hasCalls = toolCalls.length > 0;
    const goesOn =
      (next?.kind === 'notice' && next.content.goesOn === true) ||
      (turn.goesOn && hasCalls);
    // The model writes its text before its calls: an answer with calls has more steps after its text.
    const part: FeedTextPart = {
      type: 'text',
      id: seqPartId(entry.seq),
      text,
      status: { type: 'complete' },
      ...(hasCalls && !goesOn ? { intermediate: true as const } : {}),
      ...(goesOn ? { goesOn: true as const } : {}),
    };
    turn.parts.push(part);
  }
  turn.goesOn = false;
  const taskListCall = turn.taskListCalled
    ? undefined
    : toolCalls.find(
        (call) => call.server === null && TASK_LIST_TOOL_NAMES.has(call.tool),
      );
  turn.taskListCalled ||= taskListCall !== undefined;
  const inherited = entry.seq <= context.inheritedThrough;
  const stepLaunches = toolCalls.flatMap((call) =>
    launchedIdsOf(call, inherited),
  );
  const lastLaunch = toolCalls.findLast(
    (call) => launchedIdsOf(call, inherited).length > 0,
  );
  for (const call of toolCalls) {
    const result = context.results.get(call.callId);
    const decision = context.decisions.get(call.callId);
    const awaiting = result === undefined && decision?.status === 'open';
    const part = toolCallPart(call, result, {
      answeredAt: entry.createdAt,
      recordName: recordNameOf(call, context.cards),
      savedRecord: savedRecordOf(decision, result),
      fileName: fileNameOf(call, context.fileNames),
      reports: launchedIdsOf(call, inherited).flatMap(
        (agentId) => context.agentReports.get(agentId)?.last ?? [],
      ),
      decision,
      inherited,
      firstTaskListCall: call === taskListCall,
      stepSeq: entry.seq,
    });
    turn.calls += 1;
    if (awaiting) turn.awaiting.push(part);
    else turn.parts.push(part, ...resultParts(call, entry.createdAt, context));
    // The documents follow the step's last launch, so they never split its subagent block (KD-5).
    if (call === lastLaunch)
      turn.parts.push(...launchDocumentParts(stepLaunches, entry.seq, context));
  }
  if (toolCalls.length === 0) turn.answerSeq = entry.seq;
}

/** A message of the user or of an agent: the entry that opens a turn (KD-1). */
function openingMessage(
  view: FeedView,
  entry: Extract<
    HistoryEntry,
    { kind: 'task' | 'user_message' | 'agent_message' }
  >,
): ThreadMessageLike {
  const id = seqPartId(entry.seq);
  const createdAt = new Date(entry.createdAt);
  if (entry.kind === 'agent_message') {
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
  const starred =
    view.kind === 'thread' && view.starredSeqs.includes(entry.seq)
      ? { starred: true as const }
      : {};
  const unavailable = view.kind === 'thread' ? view.unavailableMentions : [];
  // A task carries tools only at the conversation's root, whose task is the conversation's first message.
  const atRoot =
    entry.kind === 'user_message' ||
    view.kind === 'thread' ||
    view.agent.agentId === view.agent.rootId;
  return {
    id,
    role: 'user',
    createdAt,
    content: entry.content.text,
    metadata: meta({
      kind: entry.kind === 'task' ? 'task' : 'user',
      tools: atRoot ? entry.content.tools : [],
      schedule: atRoot ? entry.content.schedule : null,
      ...mentionsAndTiles(entry.content, unavailable),
      ...starred,
    }),
  };
}

/**
 * What a subagent's report draws in its turn (KD-9, Invariant 5): nothing while its agent's launch call is in the
 * feed — the block shows the report as a handoff — else only the document it names, in its place (KD-5).
 */
function reportDocument(
  entry: Extract<HistoryEntry, { kind: 'child_report' }>,
  {
    inheritedThrough,
    launched,
  }: { inheritedThrough: number; launched: ReadonlyMap<string, string> },
): DataPart | null {
  const named = entry.content.document;
  if (named === null || launched.has(entry.content.agentId)) return null;
  return {
    name: FEED_PART.document,
    data: {
      documentId: named.id,
      title: named.title,
      inherited: entry.seq <= inheritedThrough,
    },
  };
}

/** The turn's message once the turn closes (KD-1); null — the next entry finds no turn open. */
function closeTurn(
  turn: Turn | null,
  { view, messages }: { view: FeedView; messages: ThreadMessageLike[] },
): null {
  if (turn !== null && drawsMessage(turn))
    messages.push(turnMessage(turn, { view, running: false }));
  return null;
}

/** A line of an event or a notice: a step of the open turn, or a message of its own between turns. */
function placeLine(
  turn: Turn | null,
  entry: HistoryEntry,
  line: DataPart,
  messages: ThreadMessageLike[],
): void {
  if (turn === null) {
    messages.push(partsMessage(seqPartId(entry.seq), entry.createdAt, [line]));
    return;
  }
  turn.seqs.push(entry.seq);
  const part = dataPart(seqPartId(entry.seq), line);
  if (endsTurn(entry)) turn.end = part;
  else turn.parts.push(part);
}

/**
 * One entry into the feed (KD-1): an opening entry closes the turn before it, draws its own message and opens the
 * next turn; any other entry joins the open turn, or starts one when the window began inside a turn. Returns the turn
 * open after the entry.
 */
function placeEntry(
  turn: Turn | null,
  entry: HistoryEntry,
  next: HistoryEntry | undefined,
  feed: {
    view: FeedView;
    messages: ThreadMessageLike[];
    context: CallContext;
    launched: ReadonlyMap<string, string>;
  },
): Turn | null {
  const { view, messages, context } = feed;
  const turnAt = (): Turn => turn ?? newTurn(entry.seq, entry.createdAt, null);
  switch (entry.kind) {
    case 'task':
    case 'user_message':
    case 'agent_message':
      closeTurn(turn, feed);
      messages.push(openingMessage(view, entry));
      return newTurn(entry.seq, entry.createdAt, turnStartOf(entry));
    case 'child_report': {
      // The report wakes the agent inside its open turn: only the document it may name joins the turn.
      const current = turnAt();
      current.seqs.push(entry.seq);
      const document = reportDocument(entry, {
        inheritedThrough: context.inheritedThrough,
        launched: feed.launched,
      });
      if (document !== null)
        current.parts.push(dataPart(seqPartId(entry.seq), document));
      return current;
    }
    case 'model_answer': {
      const current = turnAt();
      addAnswer(current, entry, next, context);
      // An answer without calls ends the agent's work so far, not the turn: a report or a notice may wake it again.
      // EL-08: an answer an interrupt or a stop follows gets no time.
      if (endsTurn(entry))
        current.endedAt =
          next?.kind === 'event' && STOP_EVENTS.has(next.content.event)
            ? null
            : time(entry.createdAt);
      return current;
    }
    case 'tool_result':
      // A result is a part right after its call; the entry still belongs to the turn.
      turn?.seqs.push(entry.seq);
      return turn;
    case 'event': {
      const { event, reason, model } = entry.content;
      // A copied `forked` marks the source's own fork: only this conversation's boundary is a divider (KD-9).
      if (event === 'forked' && entry.seq <= context.inheritedThrough)
        return turn;
      // TH-08: a model failure of the conversation's root, or its model refused by access (MC-11), is the turn's
      // error block; a spent quota and a disabled owner stay event lines (QS-01, MC-14).
      if (
        view.kind === 'thread' &&
        event === 'failed' &&
        isChatFailureReason(reason)
      ) {
        const current = turnAt();
        current.seqs.push(entry.seq);
        current.failure = { reason, model };
        return closeTurn(current, feed);
      }
      placeLine(
        turn,
        entry,
        {
          name: FEED_PART.event,
          data: { event, reason, model, createdAt: entry.createdAt },
        },
        messages,
      );
      return endsTurn(entry) ? closeTurn(turn, feed) : turn;
    }
    case 'notice': {
      const line = noticeLineOf(entry.content, entry.createdAt);
      if (line !== null) placeLine(turn, entry, line, messages);
      if (turn !== null && entry.content.goesOn === true) turn.goesOn = true;
      return turn;
    }
    case 'compaction':
      // Compaction summaries are for the model only.
      return turn;
  }
}

/** The part of the feed that stays the same while the model writes. */
export type SettledFeed = {
  view: FeedView;
  /** The messages no draft changes. */
  messages: ThreadMessageLike[];
  /** The turn the next step continues, not a message yet; null — the next step starts a message of its own. */
  openTurn: Turn | null;
};

/**
 * The feed of what the store has read, with stable ids: each opening entry its own message (`seq-*`), then one message
 * per turn (`turn-*`) with the turn's parts in entry order, each call's results right after it; lines between turns
 * (`seq-*`); the first training card first. The turn still open is left to `liveTail`.
 */
export function settledFeed(
  view: FeedView,
  reasoningTimes: ReadonlyMap<number, ReasoningTime>,
): SettledFeed {
  const entries = [...view.entries].sort((a, b) => a.seq - b.seq);
  const results = new Map<string, ToolResult>();
  /** The call that launched each agent, by the agent's id. */
  const launched = new Map<string, string>();
  const inheritedThrough =
    view.kind === 'thread' ? (view.thread.forkedFrom?.throughSeq ?? 0) : 0;
  for (const entry of entries) {
    if (entry.kind === 'model_answer') {
      for (const call of entry.content.toolCalls) {
        for (const agentId of launchedIdsOf(
          call,
          entry.seq <= inheritedThrough,
        ))
          launched.set(agentId, call.callId);
      }
    }
    if (entry.kind === 'tool_result')
      results.set(entry.content.callId, entry.content);
  }
  for (const script of view.scripts) {
    const result = results.get(script.callId);
    if (result !== undefined)
      results.set(script.callId, withScript(result, script));
  }
  const trainingCards = trainingCardsOf(view, entries, results);
  const context: CallContext = {
    results,
    cards: view.decisions.flatMap(
      (confirmation) => recordCardOf(confirmation) ?? [],
    ),
    decisions: decisionsByCallOf(view),
    fileNames: fileNamesOf(entries),
    inheritedThrough,
    testRunCards: testRunCardsOf(view, launched),
    trainingCards,
    agentReports: agentReportsOf(entries, inheritedThrough),
    reasoningTimes,
  };
  const first = entries[0];
  const messages: ThreadMessageLike[] =
    trainingCards.start === null || first === undefined
      ? []
      : [
          partsMessage('training-card-start', first.createdAt, [
            { name: FEED_PART.trainingCard, data: trainingCards.start },
          ]),
        ];

  const feed = { view, messages, context, launched };
  let turn: Turn | null = null;
  for (let index = 0; index < entries.length; index += 1)
    turn = placeEntry(turn, entries[index], entries[index + 1], feed);

  // After an answer without calls the agent's next step answers a message the store has not read yet, so the turn
  // before it is done.
  const last = entries.at(-1);
  if (last?.kind === 'model_answer' && endsTurn(last))
    turn = closeTurn(turn, feed);
  return { view, messages, openTurn: turn };
}

/**
 * The messages after the settled ones: the open turn with the draft's parts, the optimistic feed entries, then the
 * draft's own message when no turn is open, or the queued row. The settled feed is only read, so the next piece of the
 * answer starts from the same turn.
 */
export function liveTail(
  { view, openTurn }: SettledFeed,
  draft: Draft | null,
  optimistic: readonly OptimisticEntry[],
): ThreadMessageLike[] {
  const messages: ThreadMessageLike[] = [];
  const live = draft === null ? [] : draftParts(draft);
  if (openTurn !== null) {
    const written = openTurn.goesOn
      ? live.map((part) =>
          part.type === 'text' ? { ...part, goesOn: true as const } : part,
        )
      : live;
    const turn = { ...openTurn, parts: [...openTurn.parts, ...written] };
    if (drawsMessage(turn))
      messages.push(
        turnMessage(turn, { view, running: statusOf(view) === 'working' }),
      );
  }
  for (const entry of optimistic) {
    if (entry.place === 'feed') messages.push(optimisticMessage(entry));
  }
  if (openTurn === null && live.length > 0) messages.push(draftMessage(live));
  else if (
    live.length === 0 &&
    view.kind === 'thread' &&
    view.chat.waitReason === 'agent_limit'
  )
    messages.push(queuedMessage());
  return messages;
}

// ---------------------------------------------------------------------------------------------------
// Selectors

/**
 * The feed's last successful `manage_schedule` call on the schedule: the `seq` of its result, by which an open tab knows
 * a new change, and whether it took the full access away; null without such a call.
 */
export function lastScheduleCallOf(
  view: FeedView | null,
  scheduleId: string,
): { seq: number; accessDropped: boolean } | null {
  let last: { seq: number; accessDropped: boolean } | null = null;
  for (const entry of view?.entries ?? []) {
    if (
      entry.kind !== 'tool_result' ||
      entry.content.tool !== MANAGE_SCHEDULE_TOOL ||
      (last !== null && entry.seq < last.seq)
    )
      continue;
    const { tool, server, args, outcome, text } = entry.content;
    const card = scheduleCardOf({
      toolName: tool,
      args,
      result: text ?? undefined,
      artifact: { server, outcome },
    });
    if (card?.scheduleId === scheduleId)
      last = { seq: entry.seq, accessDropped: card.accessDropped };
  }
  return last;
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

/** The agent of a sub-agent's view; null for a conversation and before the first read. */
export const selectAgent = (view: FeedView | null) =>
  view?.kind === 'agent' ? view.agent : null;

/** The conversation of a conversation's view; null for a sub-agent and before the first read. */
export const selectThreadId = (view: FeedView | null): string | null =>
  view?.kind === 'thread' ? view.threadId : null;

/** The conversation a feed stands in: the conversation itself, or the sub-agent's own (feed-widgets KD-6). */
export const feedThreadIdOf = (view: FeedView | null): string | null =>
  view === null
    ? null
    : view.kind === 'thread'
      ? view.threadId
      : view.agent.threadId;

/** The agent whose feed this is: a conversation's root, or the sub-agent itself. */
export const feedAgentIdOf = (view: FeedView): string =>
  view.kind === 'thread' ? view.chat.rootAgentId : view.agent.agentId;

/** The status the controls follow: a conversation's `chat.status`, an agent's own; null before the first read. */
export const statusOf = (
  view: FeedView | null,
): ChatStatus | AgentStatus | null =>
  view === null
    ? null
    : view.kind === 'thread'
      ? view.chat.status
      : view.agent.status;

/** The tray's hint "Waiting for your decision…" with "Go to request". */
const awaitsDecision = (view: FeedView | null): boolean =>
  statusOf(view) === 'awaiting_confirmation';

/**
 * The agent works or waits for a decision: "Interrupt" stands next to "Send", and a new message goes to the tray.
 */
export const isBusy = (view: FeedView | null): boolean => {
  const status = statusOf(view);
  return status !== null && isActive(status);
};

export const isActive = (status: ChatStatus | AgentStatus): boolean =>
  status === 'working' || status === 'awaiting_confirmation';

const treeActive = (nodes: readonly AgentNode[]): boolean =>
  nodes.some((node) => isActive(node.status) || treeActive(node.children));

/**
 * The branch buttons (improvements KD-3): a conversation that is a chat, whose root and every agent of its tree
 * neither works nor waits for a decision, and that runs no background script — the facts the server refuses a fork by.
 * False for a sub-agent's chat.
 */
export const canFork = (view: FeedView | null): boolean =>
  view?.kind === 'thread' &&
  view.thread.forkable &&
  !isActive(view.chat.status) &&
  !treeActive(view.children) &&
  runningScripts(view).length === 0;

/** A user's own message sent from the composer: a task or a message of theirs that no schedule sent. */
export function isComposerMessage(
  custom: Record<string, unknown> | undefined,
): boolean {
  const kind = custom?.['kind'];
  return (kind === 'task' || kind === 'user') && custom?.['schedule'] == null;
}

/**
 * composer-context KD-6: a message the arrow up and the star take — the user's own from the composer, with visible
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

/** The unread range a conversation fixes when it opens (improvements KD-4): the entries after `afterSeq` through `throughSeq`. */
export type UnreadRange = { afterSeq: number; throughSeq: number };

const SEQ_ID = /^seq-(\d+)$/;

/**
 * The `seq` of the history entry a feed message or a part of a turn's message draws (its id `seq-N`); null for any
 * other id.
 */
export function feedSeqOf(messageId: string): number | null {
  const match = SEQ_ID.exec(messageId);
  return match === null ? null : Number(match[1]);
}

/** A feed message as the divider rule reads it: as the feed build gives it, or as assistant-ui holds it. */
type FeedMessageRef = {
  readonly id?: string | undefined;
  readonly metadata?:
    { readonly custom?: Record<string, unknown> | undefined } | undefined;
};

/**
 * The history entries a feed message draws: a turn's message names them in its data (chat-aui-model KD-1), any other
 * message is the one entry its id `seq-N` names; none for a message that draws no entry.
 */
export function messageSeqsOf(message: FeedMessageRef): readonly number[] {
  const seqs: unknown = message.metadata?.custom?.['seqs'];
  if (Array.isArray(seqs))
    return seqs.filter((seq): seq is number => typeof seq === 'number');
  const seq = message.id === undefined ? null : feedSeqOf(message.id);
  return seq === null ? [] : [seq];
}

/**
 * The `seq` the new-messages divider stands before (improvements KD-4, UXRD IM-10): the first entry of the range in the
 * first message among whose entries the range has one and that the user did not send from the composer — a
 * schedule's message counts; null when there is none. The divider stands before the message that draws that entry.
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
    const seq = messageSeqsOf(message).find(
      (each) => each > range.afterSeq && each <= range.throughSeq,
    );
    if (seq !== undefined && !isComposerMessage(message.metadata?.custom))
      return seq;
  }
  return null;
}

/** The agent or an agent under it waits for the user. */
export const subtreeWaits = (node: AgentNode): boolean =>
  node.status === 'awaiting_confirmation' || node.children.some(subtreeWaits);

/**
 * The agents of one level with their own children ordered the same way: the waiting first, then the working and
 * queued, then the rest; the newest first in each group.
 */
export function orderAgents(nodes: readonly AgentNode[]): AgentNode[] {
  const group = (node: AgentNode): number =>
    subtreeWaits(node) ? 0 : isActive(node.status) ? 1 : 2;
  return nodes
    .map((node) => ({ ...node, children: orderAgents(node.children) }))
    .sort(
      (a, b) => group(a) - group(b) || time(b.createdAt) - time(a.createdAt),
    );
}

/** Every agent of the tree in one list, the nested right after their parent. */
export const withNested = (nodes: readonly AgentNode[]): AgentNode[] =>
  nodes.flatMap((node) => [node, ...withNested(node.children)]);

/** A background script that still runs. */
export type RunningScript = Extract<BackgroundScript, { state: 'running' }>;

/** The running background scripts of the feed's agent, in the server's order; empty before the first read. */
export const runningScripts = (view: FeedView | null): RunningScript[] =>
  view === null
    ? []
    : view.scripts.filter((script) => script.state === 'running');

/** The conversation's root asks (MC-19): "Chat wants to run:", "Chat asks:". False for a sub-agent's chat. */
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
      // question-card.md, part 3: the form's title, else the question or the title of its first step.
      const asked = FormSchema.safeParse(decision.content);
      if (!asked.success) return tool;
      const [first] = asked.data.steps;
      return (
        asked.data.title ??
        (first.kind === 'choice' ? first.question : first.title)
      );
    }
    // question-card.md, part 3: a server's request is titled by the called tool.
    case AGENTS_ELICITATION_CONFIRMATION:
      return tool;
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
    // create-and-test CT-08: "Plan · {name}" of the trainer's plan.
    case TRAINER_PLAN_CONFIRMATION: {
      const plan = TrainerPlanCardSchema.safeParse(decision.content);
      return plan.success
        ? {
            message: 'chat.testRun.plan.title',
            values: { name: plan.data.name },
          }
        : tool;
    }
    case TRAINER_OFFER_CONFIRMATION:
      return { message: 'chat.testRun.offer.title' };
  }
}

/**
 * Who asks, in the head of a waiting card (message-queue.md, part 4), the agent named in `locale`; null for a brief and a
 * personal instruction.
 */
export function waitingSourceOf(
  view: FeedView,
  decision: Confirmation,
  locale: Locale,
): Announcement | null {
  const byChat = askedByChat(view, decision);
  const description = agentDescription(decision, locale);
  switch (decision.kind) {
    case AGENTS_TOOL_CONFIRMATION:
    case LIBRARY_RECORD_CONFIRMATION:
      return byChat
        ? { key: 'agents.decision.byChat' }
        : {
            key: 'agents.decision.byAgent',
            values: { description },
          };
    // MC-5: "Chat proposes:", "Agent “{name}” proposes:".
    case AGENTS_ACTION_PLAN_CONFIRMATION:
      return {
        key: 'agents.actionPlan.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description,
        },
      };
    // MC-44: "The chat asks you to connect:", "Agent “{description}” asks you to connect:".
    case AGENTS_CONNECT_CONFIRMATION:
      return {
        key: 'agents.connect.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description,
        },
      };
    // The trainer asks as the chat's sub-agent does (create-and-test KD-3).
    case AGENTS_QUESTION_CONFIRMATION:
    case TRAINER_PLAN_CONFIRMATION:
    case TRAINER_OFFER_CONFIRMATION:
      return {
        key: 'agents.question.source',
        values: {
          who: byChat ? 'chat' : 'agent',
          description,
        },
      };
    // question-card.md, part 3: the server asks, not the agent — "Server {name} asks for data:".
    case AGENTS_ELICITATION_CONFIRMATION:
      return decision.server === null
        ? null
        : {
            key: 'agents.elicitation.source',
            values: { server: decision.server },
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
  /** The files of the user's message (conversation-files MC-6); 0 for any other entry. */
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
