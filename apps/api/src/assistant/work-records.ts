import type {
  ActiveScheduleRow,
  ActivityListRow,
  ConversationScheduleRow,
  ConversationStateFactsRow,
  LatestRunRow,
  RootConversationRow,
  TrackerTaskListRow,
  UnfinishedTaskRow,
} from '@overture-os/db';

/** A conversation that may be an item of work: it has a state, or a delayed message waits in it. */
export interface WorkConversation {
  readonly root: RootConversationRow;
  readonly facts: ConversationStateFactsRow;
  /** The nearest term of its delayed messages; `null` — none waits. */
  readonly delayedUntil: Date | null;
}

/** The user's permanent conversation with the assistant and what it started. */
export interface AssistantWork {
  readonly rootId: string;
  /** The latest run of every assignment it gave. */
  readonly runs: readonly LatestRunRow[];
  /** When it last read an overview; `null` — never. */
  readonly lastOverviewAt: Date | null;
}

/** An open activity of the assistant. */
export interface ActivityWork {
  readonly row: ActivityListRow;
  readonly path: string;
  /** The items its links name: an agent by its latest run, an agent of another conversation by that conversation. */
  readonly itemPaths: readonly string[];
}

/** The records of a user's work at one moment, as the tables hold them. */
export interface WorkRecords {
  readonly conversations: readonly WorkConversation[];
  /** `null` — the user has not written to the assistant yet. */
  readonly assistant: AssistantWork | null;
  /** The last changed first. */
  readonly activities: readonly ActivityWork[];
  /** The unfinished tasks of those conversations and of the assistant's. */
  readonly unfinished: readonly UnfinishedTaskRow[];
  /** Those of them that wait for a free place among the user's running agents. */
  readonly waitingForSlot: ReadonlySet<string>;
  /** The open tracker tasks and subtasks. */
  readonly trackerTasks: readonly TrackerTaskListRow[];
  /** The tracker task of any status each of those conversations was delegated by. */
  readonly taskLinks: readonly {
    readonly conversationId: string;
    readonly taskId: string;
  }[];
  /** The active schedules, the nearest term first. */
  readonly schedules: readonly ActiveScheduleRow[];
  /** The schedules of any state that answer or answered in those conversations. */
  readonly scheduleLinks: readonly ConversationScheduleRow[];
}
