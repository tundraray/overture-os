import { openDecisions, recordCardOf } from './waiting-title';
import { cliOf } from './cli-view';
import {
  ChatRecordToolSchema,
  CliToolSchema,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  MANAGE_SCHEDULE_TOOL,
  ProcedureCallViewSchema,
  SCHEDULE_ACCESS_DROPPED_LINE,
  ScheduleToolActionSchema,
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
  type ConversationNews,
  type ConversationView,
  FileSummarySchema,
  type FileSummary,
  type HistoryEntry,
  type LibraryRecordCard,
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
  parseTaskDoneLine,
  parseTaskLine,
} from '@overture-os/contracts';
import {
  getPartialJsonObjectMeta,
  parsePartialJsonObject,
  type ReadonlyJSONObject,
} from 'assistant-stream/utils';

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
      /** The project of the conversation; `null` — outside projects. */
      projectId: ConversationView['projectId'];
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
      cli: AgentPageView['cli'];
      /** What a CLI's stop left unsent; empty for an agent on a model. */
      delayed: AgentPageView['delayed'];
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
  return { ...view, ...windowMarks(view, pages) };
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
      projectId: page.projectId,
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
    cli: page.cli,
    delayed: page.delayed,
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

// ---------------------------------------------------------------------------------------------------
// Data parts: what the feed components (DocumentCompact, EventLine) receive

/** One of the chat's record tools (deep-agents design-agent-types.md). */
export function isRecordTool(toolName: string): toolName is ChatRecordTool {
  return ChatRecordToolSchema.safeParse(toolName).success;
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

/** What a conversation the assistant follows told it, from the `notice` entry's `news`. */
export type NewsPartData = ConversationNews & { createdAt: string };

/** The queued row carries nothing: `liveTail` places it by `chat.waitReason`. */
export type QueuedPartData = Record<string, never>;

/** The line of a CLI's feed after its last entry: a turn runs and its computer is not connected. */
export type CliOfflineData = Record<string, never>;

export type FeedPartName = (typeof FEED_PART)[keyof typeof FEED_PART];

/** What each part of the feed carries; the registry and the parts built here are both checked against it. */
export type FeedPartData = {
  [FEED_PART.document]: DocumentPartData;
  [FEED_PART.event]: EventPartData;
  [FEED_PART.answerRefused]: AnswerRefusedPartData;
  [FEED_PART.news]: NewsPartData;
  [FEED_PART.testRunCard]: TestRunCardPartData;
  [FEED_PART.trainingCard]: TrainingCardPartData;
  [FEED_PART.trainingRound]: TrainingRoundPartData;
  [FEED_PART.queued]: QueuedPartData;
  [FEED_PART.cliOffline]: CliOfflineData;
};

/**
 * The tool name every procedure call's part carries (agent-procedures KD-2): the `procedure__*` names come from an
 * agent's version, and the library finds a call's view by its exact name, so one record draws them all.
 */
export const PROCEDURE_TOOL = 'procedure';

/** A tool call as its part carries it: what a tool record of the feed widget registry reads (feed-widgets KD-1). */
export type ToolCallOf = {
  readonly toolName: string;
  readonly args: unknown;
  readonly result?: unknown;
  readonly artifact?: unknown;
  readonly mcp?: { readonly app?: { readonly resourceUri: string } };
};

import { createdDocumentCard, reportDocumentOf } from './document-feed';
import {
  FEED_PART,
  canForkThread,
  isActive,
  isComposerMessage,
  mentionsAndTiles,
  messageOf,
  seqPartId,
  turnTimes,
  type TurnTime,
  type MessageMention,
} from './feed';
import { windowMarks } from './history';
import {
  fileNamesOf,
  stringField,
  toolProgress,
  toolResultsOf,
  draftToolProgress,
  decisionsByCallOf,
  type ToolResult,
  savesFile,
  type PermissionDecision,
} from './tool-progress';
import {
  isChatFailureReason,
  isCliReplyFailure,
  type ChatFailureReason,
  type CliReplyFailure,
} from './chat-failure-reason';
import type { Draft, DraftCall, ReasoningTime } from './draft';
import type { Pill } from './composer-choices';
import type { LaunchReport, LaunchData } from './agent-launch';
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
 * `error` of the reply error block TH-08: the root's failure reason (MC-11) and the model of the failed call from
 * the `failed` event (turn-context KD-8) — the conversation's model is the next turn's, not necessarily the one that
 * failed; `null` reads without the name. A failed turn of a CLI adds the words of the program and the time its limit is
 * lifted.
 */
export type ReplyErrorData = {
  reason: ChatFailureReason | CliReplyFailure;
  model: string | null;
} & Pick<EventPartData, 'detail' | 'resetAt'>;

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
  /** The plugin and the title of the called action; absent for any other call. */
  action?: AnswerToolCall['action'];
  /** The user's answer to the card of a CLI's permission; absent when no card was answered. */
  decision?: PermissionDecision | undefined;
  /** The agents a launch call started, in launch order (chat-aui-model KD-4); absent when it started none. */
  agentIds?: AnswerToolCall['agentIds'];
  /** The last reports of the agents in `agentIds` the feed holds (KD-5); absent when it holds none. */
  reports?: readonly LaunchReport[];
  /** The `seq` of the model answer that made the call: the launches of one step are one subagent block (KD-2). */
  stepSeq: number;
  /** Copied into a fork: the item the call made stays with the source conversation (KD-9). */
  inherited?: true;
  refusalReason: ToolRefusalReason | null;
  /** What the refusal names: the refused model; absent or null otherwise. */
  refusalDetail?: ToolResult['refusalDetail'];
  /** What a code run's script printed; null for other tools and for a failed run. */
  output: string | null;
  /** The tools a `try_script` run recorded and did not send (MC-10); absent for other tools. */
  recorded?: ToolResult['recorded'];
  /** The call's script still runs in the background; absent otherwise. */
  background?: true;
  /** Why a code run or a program on the user's computer was cut off; absent for any other call. */
  interruption?: ToolResult['interruption'];
  /** The result holds only the last part of the output of a CLI's call; absent otherwise. */
  cut?: true;
  /** The code a CLI's command ended with; absent when it named none and for any other call. */
  exitCode?: number;
  /** What the sub-agent of a `cli_agent` call did, in order; absent on any other call. */
  steps?: readonly FeedPart[];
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
 * `metadata.custom` of a feed message: the source label (MC-9, MC-10, AV-04), the draft mark, what
 * the user chose for his message (KD-5) and the schedule that sent it (schedules SH-07).
 */
export type FeedMessageMeta =
  | {
      kind: 'task';
      tools: readonly MessageTool[];
      schedule: ScheduleMark | null;
      /** The user's words, passed on by their assistant. */
      fromAssistant?: true;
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
      /** The user's words, passed on by their assistant. */
      fromAssistant?: true;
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

/** The model's reasoning of one step; `timing` only for a reasoning the feed saw live. */
type FeedReasoningPart = {
  type: 'reasoning';
  id: string;
  text: string;
  timing?: { startedAt: number; completedAt?: number };
  status?: { type: 'running' };
};

/** A tool call; `artifact` is a `ToolCallArtifact`, read where it is shown. */
export type FeedToolCallPart = {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  args: ReadonlyJSONObject;
  argsText: string;
  result?: string;
  isError?: boolean;
  artifact: unknown;
  /** The `ui://` widget of a successful MCP call and the server it belongs to. */
  mcp?: { app: { resourceUri: string; serverId: string } };
  approval?: NonNullable<ReturnType<typeof toolProgress>['approval']>;
  timing: { startedAt: number; completedAt?: number };
};

type FeedDataPart = { type: `data-${string}`; id?: string; data: unknown };

export type FeedPart =
  | FeedTextPart
  | FeedReasoningPart
  | FeedSourcePart
  | FeedFilePart
  | FeedToolCallPart
  | FeedDataPart;

/** A message of the feed in the shape assistant-ui takes: the clients hand it over as it is. */
export type FeedMessage = {
  role: 'user' | 'assistant';
  id: string;
  createdAt?: Date;
  content: string | readonly FeedPart[];
  status?:
    | { type: 'running' }
    | { type: 'complete'; reason: 'unknown' }
    | { type: 'incomplete'; reason: 'error'; error: ReplyErrorData };
  metadata: {
    custom: FeedMessageMeta;
    timing?: TurnTime & { totalChunks: number; toolCallCount: number };
  };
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

type NoticeContent = Extract<HistoryEntry, { kind: 'notice' }>['content'];
type ModelAnswer = Extract<HistoryEntry, { kind: 'model_answer' }>;

const time = (iso: string): number => Date.parse(iso);

function isJsonObject(value: unknown): value is ReadonlyJSONObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function meta(custom: FeedMessageMeta): FeedMessage['metadata'] {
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

/**
 * The call's run (KD-2): start and end from its result; a call without a result started when its answer was written,
 * so a chain of thought tells how long its running steps take.
 */
function callTimingOf(
  result: ToolResult | undefined,
  answeredAt: string,
): FeedToolCallPart['timing'] {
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
function toolCallPart(
  call: AnswerToolCall,
  result: ToolResult | undefined,
  {
    answeredAt,
    recordName,
    savedRecord,
    fileNames,
    reports = [],
    decision,
    inherited,
    firstTaskListCall,
    stepSeq,
    steps,
  }: Pick<
    ToolCallArtifact,
    'recordName' | 'savedRecord' | 'reports' | 'stepSeq' | 'steps'
  > & {
    fileNames: ReadonlyMap<string, string>;
    /** When the answer that made the call was written. */
    answeredAt: string;
    /** The decision the call asked the user for; absent for a call that asked nothing. */
    decision?: Confirmation;
    inherited: boolean;
    firstTaskListCall: boolean;
  },
): FeedToolCallPart {
  const progress = toolProgress(call, result, decision, fileNames);
  const agentIds = launchedIdsOf(call, inherited);
  const artifact: ToolCallArtifact = {
    ...progress.artifact,
    ...(agentIds.length === 0 ? {} : { agentIds }),
    ...(reports.length === 0 ? {} : { reports }),
    stepSeq,
    recordName,
    savedRecord,
    ...(inherited && { inherited: true }),
    ...(firstTaskListCall && { firstTaskListCall: true }),
    ...(steps !== undefined && { steps }),
  };
  return {
    type: 'tool-call',
    toolCallId: call.callId,
    // A procedure's own name stays in its projection (agent-procedures KD-2).
    toolName: call.procedure === undefined ? call.tool : PROCEDURE_TOOL,
    args: isJsonObject(progress.args) ? progress.args : {},
    argsText: progress.argsText,
    result: progress.result,
    isError:
      progress.artifact.outcome !== null &&
      ERROR_OUTCOMES.has(progress.artifact.outcome),
    artifact,
    ...mcpAppOf(call, result),
    ...(progress.approval === undefined ? {} : { approval: progress.approval }),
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
): Pick<FeedToolCallPart, 'mcp'> {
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
): FeedToolCallPart | null {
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
    fileNames: fileNamesOf(entries),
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
  return createdDocumentCard(
    call.args,
    call.artifact,
    call.result,
    isJsonObject(call.artifact) && call.artifact['inherited'] === true,
  );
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

/** What the sub-agent of a `cli_agent` call did; empty for any other call. */
export function cliStepsOf({
  artifact,
}: Pick<ToolCallOf, 'artifact'>): readonly FeedPart[] {
  return isJsonObject(artifact) && Array.isArray(artifact['steps'])
    ? (artifact['steps'] as readonly FeedPart[])
    : [];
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
function dataPart(id: string, { name, data }: DataPart): FeedPart {
  return { type: `data-${name}`, id, data };
}

/** A feed message of `data-*` parts of its own: a report's document, a line between turns, the first training card. */
function partsMessage(
  id: string,
  createdAt: string,
  parts: readonly DataPart[],
): FeedMessage {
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
    const { agentId, text, toolCalls, durationMs } = entry.content;
    const documents = reports.get(agentId)?.documents ?? [];
    const document = reportDocumentOf(entry, inheritedThrough);
    if (document !== null) documents.push(document);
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

function optimisticMessage(entry: OptimisticEntry): FeedMessage {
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
function draftParts(draft: Draft): FeedPart[] {
  const parts: FeedPart[] = [];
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
function draftCallPart(call: DraftCall): FeedToolCallPart {
  const progress = draftToolProgress(call);
  return {
    type: 'tool-call',
    toolCallId: progress.callId,
    toolName: progress.toolName,
    args: parsePartialJsonObject(progress.argsText) ?? {},
    argsText: progress.argsText,
    artifact: { ...progress.artifact, stepSeq: 0 } satisfies ToolCallArtifact,
    timing: { startedAt: call.at },
  };
}

/**
 * The draft as a message of its own: complete for assistant-ui, since the agent's work reaches the library as the
 * runtime's `isRunning` (`useFeedRuntime`). The reasoning row reads that the reasoning is still going from a draft
 * without answer text and without calls; an app being built has its card here too.
 */
function draftMessage(parts: FeedPart[]): FeedMessage {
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
function queuedMessage(): FeedMessage {
  const data: QueuedPartData = {};
  return {
    id: 'queued',
    role: 'assistant',
    content: [{ type: `data-${FEED_PART.queued}`, data }],
    status: { type: 'complete', reason: 'unknown' },
    metadata: meta({ kind: 'part' }),
  };
}

const CLI_AGENT_TOOL = CliToolSchema.enum.cli_agent;

const TASK_LIST_TOOL_NAMES: ReadonlySet<string> = new Set(TASK_LIST_TOOLS);

/** A turn as the feed build gathers its message: built in entry order, then drawn by `turnMessage`. */
type Turn = {
  /** `turn-{seq}` of the entry that opened it, or of its first entry in the window. */
  id: string;
  createdAt: string;
  /** The chain: reasoning, text, calls with their results, lines, in entry order. */
  parts: FeedPart[];
  /** The calls that wait for the user, in call order: under the chain, before the final answer (KD-2). */
  awaiting: FeedPart[];
  /** The event that ended the turn: under the chain, after the final answer. */
  end: FeedPart | null;
  seqs: number[];
  answerSeq: number | null;
  /** The chat's failure that ended the turn (TH-08): the message's error. */
  failure: ReplyErrorData | null;
  timing: TurnTime | undefined;
  calls: number;
  taskListCalled: boolean;
  /** The next answer goes on from a cut-off one. */
  goesOn: boolean;
};

const newTurn = (seq: number, createdAt: string): Turn => ({
  id: `turn-${seq}`,
  createdAt,
  parts: [],
  awaiting: [],
  end: null,
  seqs: [],
  answerSeq: null,
  failure: null,
  timing: undefined,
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
type AppBuildGroup = { appId: string | null; calls: FeedToolCallPart[] };

/** What a call's part carries, read where it is: a draft's call has no artifact yet. */
const artifactOf = (part: FeedToolCallPart): Partial<ToolCallArtifact> =>
  isJsonObject(part.artifact)
    ? (part.artifact as Partial<ToolCallArtifact>)
    : {};

/**
 * The turn's build groups: `edit_app` joins its `appId`'s group; `create_app` calls up to and including the
 * first success are one group, and the next `create_app` starts another; a call whose app is known joins that app.
 */
function appBuildGroups(parts: readonly FeedPart[]): AppBuildGroup[] {
  const groups: AppBuildGroup[] = [];
  const byApp = new Map<string, AppBuildGroup>();
  let creating: AppBuildGroup | null = null;
  for (const part of parts) {
    if (part.type !== 'tool-call' || !APP_BUILD_TOOLS.has(part.toolName))
      continue;
    const artifact = artifactOf(part);
    if (artifact.server != null) continue;
    const editedId =
      part.toolName === EDIT_APP_TOOL ? (editedAppId(part) ?? null) : null;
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

/** The app an `edit_app` call names, once its id is written whole. */
const editedAppId = ({ args }: FeedToolCallPart): string | undefined =>
  getPartialJsonObjectMeta(args)?.partialPath[0] === 'appId'
    ? undefined
    : stringField(args, 'appId');

/** What a build call's arguments give the preview so far. */
function previewOf(call: FeedToolCallPart): AppPreviewSource | null {
  if (call.toolName === CREATE_APP_TOOL)
    return { program: stringField(call.args, 'program') ?? '' };
  const appId = editedAppId(call);
  return appId === undefined
    ? null
    : { appId, patch: stringField(call.args, 'patch') ?? '' };
}

/** The turn's parts with each app card's state on its build group's first call. */
function withAppBuilds(parts: FeedPart[], running: boolean): FeedPart[] {
  const cards = new Map<FeedToolCallPart, AppBuildData>();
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
): FeedMessage {
  const parts = withAppBuilds(turn.parts, running);
  // The final answer is every text after the turn's last call: it stands last, as one text, so the reasoning between
  // its pieces joins the chain above it. An answer's text a later call follows is a step of the chain.
  const answerFrom =
    parts.findLastIndex((part) => part.type === 'tool-call') + 1;
  const isAnswerText = (part: FeedPart): boolean =>
    part.type === 'text' && !('intermediate' in part);
  // A cut-off answer is one with the answers that go on from it: its parts stay in the final answer whatever calls
  // came with them.
  const earlierTexts = parts.slice(0, answerFrom).filter(isAnswerText);
  const cutParts = new Set(
    earlierTexts.slice(
      earlierTexts.findLastIndex((part) => !('goesOn' in part)) + 1,
    ),
  );
  const isFinal = (part: FeedPart, index: number): boolean =>
    cutParts.has(part) || (index >= answerFrom && isAnswerText(part));
  const final = parts.filter(isFinal);
  // A training's result line a notice gave after the final answer stays under it, where the trainer's line reads.
  const lastFinal = parts.findLastIndex(isFinal);
  const isClosingLine = (part: FeedPart, index: number): boolean =>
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
  const chain = parts.flatMap((part, index): FeedPart[] => {
    if (isFinal(part, index) || isClosingLine(part, index)) return [];
    if (part.type === 'reasoning' && index >= thinkingFrom)
      return [{ ...part, status: { type: 'running' } }];
    if (part.type !== 'text') return [part];
    const step = { ...part, intermediate: true as const };
    return [step];
  });
  const timing: FeedMessage['metadata']['timing'] | null = turn.timing
    ? { ...turn.timing, totalChunks: 0, toolCallCount: turn.calls }
    : null;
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
  times: ReadonlyMap<number, TurnTime>;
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
  /** The answers of each sub-agent of a CLI, by the call that started it. */
  subagentAnswers: ReadonlyMap<string, readonly ModelAnswer[]>;
};

/**
 * What stands right after a call, in the order of KD-5: its sources, the file `save_file` saved, the test run cards and the training card
 * it started. The documents of the agents a step launched stand after its last launch call (`launchDocumentParts`).
 */
function resultParts(
  call: AnswerToolCall,
  answeredAt: string,
  context: CallContext,
): FeedPart[] {
  const result = context.results.get(call.callId);
  const parts: FeedPart[] = (result?.sources ?? []).map((source) => {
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
): FeedPart[] =>
  agentIds.flatMap((agentId) =>
    (context.agentReports.get(agentId)?.documents ?? []).map((document) =>
      dataPart(`document-${document.documentId}`, {
        name: FEED_PART.document,
        data: { ...document, stepSeq },
      }),
    ),
  );

type CallSource = Pick<HistoryEntry, 'seq' | 'createdAt'>;

/**
 * What the sub-agent of a CLI's `cli_agent` call did: its reasoning, texts and calls. Its last text is the call's
 * result, so the steps do not repeat it.
 */
function subagentSteps(callId: string, context: CallContext): FeedPart[] {
  const steps = (context.subagentAnswers.get(callId) ?? []).flatMap(
    (entry): FeedPart[] => {
      const { reasoning, text, toolCalls } = entry.content;
      const id = seqPartId(entry.seq);
      return [
        ...(reasoning === null
          ? []
          : [{ type: 'reasoning' as const, id, text: reasoning }]),
        ...(text === '' ? [] : [{ type: 'text' as const, id, text }]),
        ...toolCalls.map((call) => callPart(call, entry, context, false)),
      ];
    },
  );
  const last = steps.at(-1);
  return last?.type === 'text' &&
    last.text === context.results.get(callId)?.text
    ? steps.slice(0, -1)
    : steps;
}

/** The part of a call as the feed's entries tell of it. */
function callPart(
  call: AnswerToolCall,
  { seq, createdAt }: CallSource,
  context: CallContext,
  firstTaskListCall: boolean,
): FeedToolCallPart {
  const inherited = seq <= context.inheritedThrough;
  const result = context.results.get(call.callId);
  const decision = context.decisions.get(call.callId);
  return toolCallPart(call, result, {
    answeredAt: createdAt,
    recordName: recordNameOf(call, context.cards),
    savedRecord: savedRecordOf(decision, result),
    fileNames: context.fileNames,
    reports: launchedIdsOf(call, inherited).flatMap(
      (agentId) => context.agentReports.get(agentId)?.last ?? [],
    ),
    decision,
    inherited,
    firstTaskListCall,
    stepSeq: seq,
    ...(call.tool === CLI_AGENT_TOOL && {
      steps: subagentSteps(call.callId, context),
    }),
  });
}

/** A call joins its turn with what it gave; a call that waits for the user stands under the chain. */
function addCall(
  turn: Turn,
  call: AnswerToolCall,
  source: CallSource,
  {
    firstTaskListCall,
    context,
  }: { firstTaskListCall: boolean; context: CallContext },
): void {
  const part = callPart(call, source, context, firstTaskListCall);
  const awaiting =
    !context.results.has(call.callId) &&
    context.decisions.get(call.callId)?.status === 'open';
  turn.seqs.push(
    ...(context.subagentAnswers.get(call.callId) ?? []).map(({ seq }) => seq),
  );
  turn.calls += 1;
  if (awaiting) turn.awaiting.push(part);
  else turn.parts.push(part, ...resultParts(call, source.createdAt, context));
}

/** A model answer joins its turn: its reasoning and text, then each call with what it gave (KD-1, KD-5). */
function addAnswer(
  turn: Turn,
  entry: ModelAnswer,
  next: HistoryEntry | undefined,
  context: CallContext,
): void {
  const { reasoning, toolCalls } = entry.content;
  const { id, text } = messageOf(entry);
  turn.seqs.push(entry.seq);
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
      id,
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
    addCall(turn, call, entry, {
      firstTaskListCall: call === taskListCall,
      context,
    });
    // The documents follow the step's last launch, so they never split its subagent block (KD-5).
    if (call === lastLaunch)
      turn.parts.push(...launchDocumentParts(stepLaunches, entry.seq, context));
  }
  if (endsTurn(entry)) {
    turn.answerSeq = entry.seq;
    turn.timing = context.times.get(entry.seq);
  }
}

/** A message of the user or of an agent: the entry that opens a turn (KD-1). */
function openingMessage(
  view: FeedView,
  entry: Extract<
    HistoryEntry,
    { kind: 'task' | 'user_message' | 'agent_message' }
  >,
): FeedMessage {
  const { id, text } = messageOf(entry);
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
      content: text,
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
    content: text,
    metadata: meta({
      kind: entry.kind === 'task' ? 'task' : 'user',
      tools: atRoot ? entry.content.tools : [],
      schedule: atRoot ? entry.content.schedule : null,
      ...(entry.content.fromAssistant && { fromAssistant: true }),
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
  { view, messages }: { view: FeedView; messages: FeedMessage[] },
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
  messages: FeedMessage[],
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
    messages: FeedMessage[];
    context: CallContext;
    launched: ReadonlyMap<string, string>;
  },
): Turn | null {
  const { view, messages, context } = feed;
  const turnAt = (): Turn => turn ?? newTurn(entry.seq, entry.createdAt);
  switch (entry.kind) {
    case 'task':
    case 'user_message':
    case 'agent_message':
      closeTurn(turn, feed);
      messages.push(openingMessage(view, entry));
      return newTurn(entry.seq, entry.createdAt);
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
      return current;
    }
    case 'action_call': {
      const current = turnAt();
      current.seqs.push(entry.seq);
      addCall(current, entry.content.call, entry, {
        firstTaskListCall: false,
        context,
      });
      return current;
    }
    case 'tool_result':
      // A result is a part right after its call; the entry still belongs to the turn.
      turn?.seqs.push(entry.seq);
      return turn;
    case 'event': {
      const { event, reason, model, detail, resetAt } = entry.content;
      // A copied `forked` marks the source's own fork: only this conversation's boundary is a divider (KD-9).
      if (event === 'forked' && entry.seq <= context.inheritedThrough)
        return turn;
      // TH-08: a model failure of the conversation's root, or its model refused by access (MC-11), is the turn's
      // error block; a spent quota and a disabled owner stay event lines (QS-01, MC-14).
      // The user's own CLI fails the same way in its conversation and as an agent of another one.
      if (
        event === 'failed' &&
        (isCliReplyFailure(reason) ||
          (view.kind === 'thread' && isChatFailureReason(reason)))
      ) {
        const current = turnAt();
        current.seqs.push(entry.seq);
        current.failure = { reason, model, detail, resetAt };
        return closeTurn(current, feed);
      }
      placeLine(
        turn,
        entry,
        {
          name: FEED_PART.event,
          data: { ...entry.content, createdAt: entry.createdAt },
        },
        messages,
      );
      return endsTurn(entry) ? closeTurn(turn, feed) : turn;
    }
    case 'notice': {
      const { news } = entry.content;
      if (news !== undefined) {
        // News starts a turn of the assistant, as a message of the user does.
        closeTurn(turn, feed);
        messages.push(
          partsMessage(seqPartId(entry.seq), entry.createdAt, [
            {
              name: FEED_PART.news,
              data: { ...news, createdAt: entry.createdAt },
            },
          ]),
        );
        return newTurn(entry.seq, entry.createdAt);
      }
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

/** The entries of the feed's own agent, and the answers of a CLI's sub-agents by the call each of them stands inside. */
function splitSubagents(all: readonly HistoryEntry[]) {
  const subagentAnswers = new Map<string, ModelAnswer[]>();
  const entries = all.filter((entry) => {
    if (entry.kind !== 'model_answer') return true;
    const { parentCallId } = entry.content;
    if (parentCallId === undefined) return true;
    subagentAnswers.set(parentCallId, [
      ...(subagentAnswers.get(parentCallId) ?? []),
      entry,
    ]);
    return false;
  });
  return { entries, subagentAnswers };
}

/** A sub-agent of a CLI has not finished in the turn. */
const subagentWorks = (turn: Turn): boolean =>
  turn.parts.some(
    (part) =>
      part.type === 'tool-call' &&
      part.toolName === CLI_AGENT_TOOL &&
      isJsonObject(part.artifact) &&
      part.artifact['outcome'] === null,
  );

/** The part of the feed that stays the same while the model writes. */
export type SettledFeed = {
  view: FeedView;
  /** The messages no draft changes. */
  messages: FeedMessage[];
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
  const all = [...view.entries].sort((a, b) => a.seq - b.seq);
  const { entries, subagentAnswers } = splitSubagents(all);
  const results = toolResultsOf(all, view.scripts);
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
  }
  const trainingCards = trainingCardsOf(view, entries, results);
  const context: CallContext = {
    times: turnTimes(entries),
    results,
    cards: view.decisions.flatMap(
      (confirmation) => recordCardOf(confirmation) ?? [],
    ),
    decisions: decisionsByCallOf(view.decisions, feedAgentIdOf(view)),
    fileNames: fileNamesOf(entries),
    inheritedThrough,
    testRunCards: testRunCardsOf(view, launched),
    trainingCards,
    agentReports: agentReportsOf(entries, inheritedThrough),
    reasoningTimes,
    subagentAnswers,
  };
  const first = entries[0];
  const messages: FeedMessage[] = [];
  if (first !== undefined && trainingCards.start !== null)
    messages.push(
      partsMessage('training-card-start', first.createdAt, [
        { name: FEED_PART.trainingCard, data: trainingCards.start },
      ]),
    );

  const feed = { view, messages, context, launched };
  let turn: Turn | null = null;
  for (let index = 0; index < entries.length; index += 1)
    turn = placeEntry(turn, entries[index], entries[index + 1], feed);

  // After an answer without calls the agent's next step answers a message the store has not read yet, so the turn
  // before it is done. A result after such an answer is of a button's press the agent did not wait for.
  const last = entries.findLast((entry) => entry.kind !== 'tool_result');
  // A CLI's turn goes on while a sub-agent it left in the background works.
  if (
    last?.kind === 'model_answer' &&
    endsTurn(last) &&
    !(turn !== null && isBusy(view) && subagentWorks(turn))
  )
    turn = closeTurn(turn, feed);
  return { view, messages, openTurn: turn };
}

/**
 * The messages after the settled ones: the open turn with the draft's parts, the optimistic feed entries, then the
 * draft's own message when no turn is open, or the queued row. The settled feed is only read, so the next piece of the
 * answer starts from the same turn.
 */
export function liveTail(
  { view, openTurn }: Pick<SettledFeed, 'view' | 'openTurn'>,
  draft: Draft | null,
  optimistic: readonly OptimisticEntry[],
): FeedMessage[] {
  const messages: FeedMessage[] = [];
  const live = draft === null ? [] : draftParts(draft);
  if (openTurn !== null) {
    const written = openTurn.goesOn
      ? live.map((part) =>
          part.type === 'text' ? { ...part, goesOn: true as const } : part,
        )
      : live;
    const turn = { ...openTurn, parts: [...openTurn.parts, ...written] };
    // The request of a CLI's sub-agent stands inside its call, and the turn itself goes on.
    const running =
      statusOf(view) === 'working' ||
      (cliOf(view) !== null && awaitsDecision(view) && !turn.awaiting.length);
    if (drawsMessage(turn)) messages.push(turnMessage(turn, { view, running }));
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
  const lastEntry = view.entries.at(-1);
  if (cliOf(view)?.offline === true && lastEntry !== undefined)
    messages.push(
      partsMessage('cli-offline', lastEntry.createdAt, [
        { name: FEED_PART.cliOffline, data: {} },
      ]),
    );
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

/**
 * The feed's own agent waits for the user's answer to its card; the agents it started do not count. The assistant is
 * idle meanwhile, and "Interrupt" closes the card.
 */
export const hasOwnOpenCard = (view: FeedView | null): boolean =>
  view !== null &&
  waitingDecisions(view).some(
    (decision) => decision.agentId === feedAgentIdOf(view),
  );

/**
 * The branch buttons (improvements KD-3): a conversation that is a chat, whose root and every agent of its tree
 * neither works nor waits for a decision, and that runs no background script — the facts the server refuses a fork by.
 * False for a sub-agent's chat.
 */
export const canFork = (view: FeedView | null): boolean =>
  view?.kind === 'thread' && canForkThread(view, view.children);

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

/** Every agent of the tree in one list, the nested right after their parent. */

/** A background script that still runs. */
export type RunningScript = Extract<BackgroundScript, { state: 'running' }>;

/** The running background scripts of the feed's agent, in the server's order; empty before the first read. */
export const runningScripts = (view: FeedView | null): RunningScript[] =>
  view === null
    ? []
    : view.scripts.filter((script) => script.state === 'running');

export function waitingDecisions(view: FeedView | null) {
  return view === null ? [] : openDecisions(view.decisions);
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
  /** The user's words, passed on by their assistant. */
  fromAssistant?: true;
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
            ...(p.source === 'user' &&
              p.fromAssistant && { fromAssistant: true }),
          },
    );
  return { entries: [...queued, ...local], blocked: awaitsDecision(view) };
}
