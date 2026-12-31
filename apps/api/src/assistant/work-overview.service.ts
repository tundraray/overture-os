import { Inject, Injectable } from '@nestjs/common';

import {
  activityPath,
  ASSISTANT_TASK_TYPE,
  LIST_WORK_TOOL,
  parsePath,
  subAgentPath,
  TaskStatusSchema,
  threadPath,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  ConversationsRepository,
  DelayedMessagesRepository,
  MessagesRepository,
  RuntimeTasksRepository,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
  type ActivityListRow,
  type RootConversationRow,
} from '@overture-os/db';
import {
  CLOCK,
  QUESTION_TASK_TYPE,
  TaskControl,
  type Clock,
} from '@overture-os/runtime';

import { conversationState } from '../chat/threads/chat-status';
import { TaskReader } from '../tracker/task-reader';
import { stateOf } from '../tracker/tracker-view';
import { TrackerService } from '../tracker/tracker.service';

import { isOpen, targetsOf } from './activity-state';
import { ownCards, workItems, type OwnCard, type WorkItem } from './work-items';
import type {
  ActivityWork,
  AssistantWork,
  WorkConversation,
  WorkRecords,
} from './work-records';
import { assignmentScope } from './work-scope';

/** What an overview is read for. */
export interface OverviewRequest {
  readonly ownerId: string;
  /** The tracker task whose run at its time asks, for its time zone; `null` — the user's own turn. */
  readonly trackerTaskId: string | null;
}

/** When and in what time zone a user's work was read. */
export interface ReadMoment {
  /** The time before the reads: what ends later is told by the next overview. */
  readonly readAt: Date;
  readonly timeZone: string;
}

/** The user's work at one moment, in the order it is told. */
export interface WorkOverview extends ReadMoment {
  readonly items: readonly WorkItem[];
  readonly ownCards: readonly OwnCard[];
}

/**
 * Reads everything a user has in progress for the assistant. Every read is bounded by the user, and a conversation of a
 * project closed to him is left out with the list of his conversations. The number of queries does not depend on how
 * much work there is, and nothing is written.
 */
@Injectable()
export class WorkOverviewService {
  constructor(
    private readonly conversations: ConversationsRepository,
    private readonly tasks: RuntimeTasksRepository,
    private readonly messages: MessagesRepository,
    private readonly trackerTasks: TrackerTasksRepository,
    private readonly delayedMessages: DelayedMessagesRepository,
    private readonly activities: AssistantActivitiesRepository,
    private readonly runRows: TrackerTaskRunsRepository,
    private readonly taskReader: TaskReader,
    private readonly tracker: TrackerService,
    private readonly control: TaskControl,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async overview({
    ownerId,
    trackerTaskId,
  }: OverviewRequest): Promise<WorkOverview> {
    const [{ readAt, records }, timeZone] = await Promise.all([
      this.read(ownerId),
      this.timeZone(ownerId, trackerTaskId),
    ]);
    return {
      readAt,
      timeZone,
      items: workItems(records),
      ownCards: ownCards(records),
    };
  }

  /** The zone the date section of the turn's request is written in. */
  async timeZone(
    ownerId: string,
    trackerTaskId: string | null,
  ): Promise<string> {
    const task =
      trackerTaskId === null
        ? undefined
        : await this.trackerTasks.findWork(trackerTaskId, ownerId);
    return task?.timeZone ?? this.tracker.timeZoneOf(ownerId);
  }

  /** The records of the user's work, and every conversation he sees with them. */
  async read(ownerId: string): Promise<{
    readonly readAt: Date;
    readonly records: WorkRecords;
    readonly roots: readonly RootConversationRow[];
  }> {
    const readAt = this.clock.now();
    const [roots, delayed, taskRows, activities] = await Promise.all([
      this.conversations.roots(ownerId),
      this.delayedMessages.nextTerms(ownerId),
      this.trackerTasks.list(ownerId),
      this.activities.listOwned(ownerId),
    ]);
    const assistantRoot = roots.find(
      ({ type }) => type === ASSISTANT_TASK_TYPE,
    );
    const conversations = await this.withStates(
      roots.filter((root) => root !== assistantRoot),
      new Map(delayed.map((row) => [row.conversationId, row.sendAt])),
    );
    const ids = conversations.map(({ root }) => root.rootId);
    const [assistant, activityWork, unfinished, taskLinks, tasks] =
      await Promise.all([
        assistantRoot === undefined
          ? null
          : this.assistantWork(assistantRoot.rootId, ownerId),
        assistantRoot === undefined
          ? []
          : this.openActivities(activities, assistantRoot.rootId, ownerId),
        this.tasks.listUnfinished(
          assistantRoot === undefined ? ids : [...ids, assistantRoot.rootId],
          ownerId,
        ),
        this.trackerTasks.openedBy(ids, ownerId),
        this.taskReader.read(taskRows, ownerId),
      ]);
    const records = {
      conversations,
      assistant,
      activities: activityWork,
      unfinished,
      waitingForSlot: await this.control.waitingForSlot(
        ownerId,
        unfinished.map((task) => ({
          ...task,
          status: TaskStatusSchema.parse(task.status),
        })),
      ),
      tasks: tasks.filter((task) => stateOf(task) !== 'done'),
      taskLinks,
    };
    return { readAt, records, roots };
  }

  /** The roots that have a state or a delayed message, with the facts of their states. */
  private async withStates(
    roots: readonly RootConversationRow[],
    delayedUntil: ReadonlyMap<string, Date>,
  ): Promise<WorkConversation[]> {
    const facts = new Map(
      (
        await this.conversations.stateFacts(
          roots.map(({ rootId }) => rootId),
          QUESTION_TASK_TYPE,
        )
      ).map((row) => [row.rootId, row]),
    );
    return roots.flatMap((root) => {
      const rootFacts = facts.get(root.rootId);
      const sendAt = delayedUntil.get(root.rootId) ?? null;
      return rootFacts === undefined ||
        (conversationState(rootFacts) === null && sendAt === null)
        ? []
        : [{ root, facts: rootFacts, delayedUntil: sendAt }];
    });
  }

  /** The open ones among the activities, with the items their links name. */
  private async openActivities(
    rows: readonly ActivityListRow[],
    assistantId: string,
    ownerId: string,
  ): Promise<ActivityWork[]> {
    const open = rows.filter(({ status }) => isOpen(status));
    const lastRuns = await this.runRows.lastOf(
      open.map(({ id }) => id),
      ownerId,
    );
    const refusedRunOf = (id: string): ActivityWork['refusedRun'] => {
      const run = lastRuns.find((last) => last.run.taskId === id)?.run;
      return run?.refusal ? { reason: run.refusal, at: run.createdAt } : null;
    };
    const tree = open.some(({ links }) =>
      targetsOf(links).some(({ kind }) => kind === 'agent'),
    )
      ? await this.tasks.listTrees([assistantId], ownerId)
      : [];
    const itemPathOf = (link: string): string => {
      const target = parsePath(link);
      if (target?.kind !== 'agent') return link;
      if (target.rootId !== assistantId) return threadPath(target.rootId);
      const [latest] = assignmentScope(tree, target.agentId)?.leads ?? [];
      return latest === undefined
        ? link
        : subAgentPath(assistantId, latest.taskId);
    };
    return open.map((row) => ({
      row,
      path: activityPath(assistantId, row.id),
      itemPaths: row.links.map(itemPathOf),
      refusedRun: refusedRunOf(row.id),
    }));
  }

  private async assistantWork(
    rootId: string,
    ownerId: string,
  ): Promise<AssistantWork> {
    const [runs, lastOverviewAt] = await Promise.all([
      this.conversations.latestRuns(rootId, ownerId),
      this.messages.lastSuccessAt(rootId, LIST_WORK_TOOL),
    ]);
    return { rootId, runs, lastOverviewAt };
  }
}
