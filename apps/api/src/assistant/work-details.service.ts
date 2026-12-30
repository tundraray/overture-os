import { Injectable } from '@nestjs/common';

import {
  activityPath,
  ActivityStatusSchema,
  AgentMessageKindSchema,
  ASSISTANT_TASK_TYPE,
  parsePath,
  schedulePath,
  ScheduleStateSchema,
  ScheduleTargetSchema,
  trackerTaskPath,
  TrackerTaskStatusSchema,
  type ActivityLink,
  type ActivityStatus,
  type PathTarget,
  type ToolSource,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  ConversationTasksRepository,
  MessagesRepository,
  RuntimeInboxRepository,
  RuntimeModelCallsRepository,
  RuntimeTasksRepository,
  SchedulesRepository,
  TrackerTasksRepository,
  type ActivityEntryRow,
  type RootConversationRow,
  type SessionTask,
  type TreeTaskRow,
} from '@overture-os/db';

import { AccessService, type OverspentModel } from '../access/access.service';

import { ActivityLinksService } from './activity-links.service';
import { targetsOf } from './activity-state';
import { itemAt, type WorkItem } from './work-items';
import { WorkOverviewService, type ReadMoment } from './work-overview.service';
import { directionPlace, progressOf, type WorkProgress } from './work-progress';
import {
  agentsAmong,
  assignmentScope,
  conversationScope,
  directionsOf,
  unitedScope,
  type WorkScope,
} from './work-scope';
import { spendShares, type Spend, type SpendShare } from './work-spend';
import { conversationPlace, type WorkPlace } from './work-state';

/** The sources one answer names. */
const SOURCES = 15;
/** How much of a finished direction's report an answer shows. */
const REPORT_START_CHARS = 400;

const { user_message: userMessage, agent_message: agentMessage } =
  AgentMessageKindSchema.enum;

/** Why nothing goes on in an item and nothing waits. */
export type WorkRest =
  'read' | 'stopped' | 'done' | 'failed' | 'cancelled' | 'paused' | 'completed';

/** Where the answer of the work comes. */
export type WorkDestination =
  | { readonly kind: 'assistant' | 'none' | 'new_conversations' }
  | { readonly kind: 'conversation'; readonly place: WorkPlace };

export type SpendByShare = Readonly<Record<SpendShare, Spend>>;

/** What an item cost; `shared` — a schedule that writes into a conversation spends as a part of it. */
export type WorkSpend =
  | { readonly kind: 'shared' }
  | {
      readonly kind: 'own';
      readonly shares: SpendByShare;
      /** The models of the item over the user's quota on them now. */
      readonly overspent: readonly OverspentModel[];
    };

/** What an activity holds itself, beside the work it links to. */
export interface ActivityProgress {
  /** The status the assistant gave it. */
  readonly status: ActivityStatus;
  /** The latest first. */
  readonly entries: readonly (Pick<
    ActivityEntryRow,
    'text' | 'status' | 'createdAt'
  > & { readonly links: readonly ActivityLink[] })[];
}

/** An item the link names, before its details are read. */
interface FoundItem {
  readonly link: PathTarget;
  readonly kind: WorkItem['kind'];
  readonly place: WorkPlace;
  /** What to say of the item when nothing goes on in it. */
  readonly rest: { readonly kind: WorkRest; readonly at: Date };
  readonly scope: WorkScope;
  readonly destination: WorkDestination;
  /** The instruction of a schedule, the goal of an activity, or the session that holds the question. */
  readonly question:
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'assignment' | 'last_message'; readonly taskId: string }
    | null;
  /** How the item spends: as its own work, wholly by a schedule's order, or inside a conversation shared with others. */
  readonly spending: 'own' | 'schedule' | 'shared';
  /** `null` — the item is not an activity. */
  readonly activity: ActivityProgress | null;
}

/** One item of the user's work: how far it is and what it cost. */
export interface WorkDetails
  extends
    ReadMoment,
    WorkProgress,
    Pick<FoundItem, 'kind' | 'place' | 'rest' | 'destination' | 'activity'> {
  /** The item as an overview tells it; `undefined` — nothing goes on in it. */
  readonly item: WorkItem | undefined;
  readonly question: string | null;
  readonly steps: readonly Pick<SessionTask, 'subject' | 'status'>[];
  /** The starts of the last answers of the conversations themselves. */
  readonly answers: readonly (WorkPlace & {
    readonly text: string;
    readonly at: Date;
  })[];
  /** The starts of the reports of what finished. */
  readonly reports: readonly (WorkPlace & { readonly text: string })[];
  readonly sources: readonly Pick<ToolSource, 'title' | 'url'>[];
  /** The agents with a message they have not taken from their queue. */
  readonly unread: readonly WorkPlace[];
  readonly spend: WorkSpend;
  /** The spend of the assistant's own conversation, outside any item; `null` — there is none yet. */
  readonly assistantSpend: SpendByShare | null;
}

/** What a link of the user's names: an item of work, or the assistant's own conversation, of which only the spend is told. */
export type WorkReading =
  | { readonly kind: 'item'; readonly details: WorkDetails }
  | { readonly kind: 'assistant'; readonly spend: SpendByShare };

/** The conversations a user sees, as the overview read them. */
type Roots = readonly RootConversationRow[];

/**
 * Reads one item of a user's work for the assistant. The record is looked up among the user's own before anything
 * inside it is read, and a conversation of a project closed to him is absent here as in the overview.
 */
@Injectable()
export class WorkDetailsService {
  constructor(
    private readonly overviews: WorkOverviewService,
    private readonly tasks: RuntimeTasksRepository,
    private readonly messages: MessagesRepository,
    private readonly steps: ConversationTasksRepository,
    private readonly trackerTasks: TrackerTasksRepository,
    private readonly schedules: SchedulesRepository,
    private readonly activities: AssistantActivitiesRepository,
    private readonly activityLinks: ActivityLinksService,
    private readonly calls: RuntimeModelCallsRepository,
    private readonly inbox: RuntimeInboxRepository,
    private readonly access: AccessService,
  ) {}

  /** `null` — the link names no item of the user: it is of another kind, or the item is missing or another user's. */
  async read({
    ownerId,
    scheduleId,
    link: address,
  }: {
    readonly ownerId: string;
    /** The schedule whose turn asks, for its time zone; `null` — the user's own turn. */
    readonly scheduleId: string | null;
    readonly link: string;
  }): Promise<WorkReading | null> {
    const link = parsePath(address);
    if (link === null) return null;
    const { records, roots, readAt } = await this.overviews.read(ownerId);
    const assistantId = records.assistant?.rootId;
    if (link.kind === 'chat' && link.rootId === assistantId)
      return { kind: 'assistant', spend: await this.ownSpend(link.rootId) };

    const found = await this.find(link, ownerId, roots);
    if (found === null) return null;
    const { scope, kind, place, rest, destination, activity } = found;
    const directions = [
      ...(kind === 'activity' ? agentsAmong(scope.leads) : []),
      ...directionsOf(scope),
    ];
    const [timeZone, question, details, unread, spend, assistantSpend] =
      await Promise.all([
        this.overviews.timeZone(ownerId, scheduleId),
        this.questionOf(found.question),
        this.inside(scope, roots),
        this.unreadIn(scope, roots),
        this.spendOf(ownerId, found),
        assistantId === undefined ? null : this.ownSpend(assistantId),
      ]);
    return {
      kind: 'item',
      details: {
        readAt,
        timeZone,
        kind,
        place,
        rest,
        destination,
        activity,
        item: itemAt(records, found.link, place.path, timeZone),
        question,
        ...progressOf(scope, directions, records),
        ...details,
        unread,
        spend,
        assistantSpend,
      },
    };
  }

  private find(
    link: PathTarget,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    switch (link.kind) {
      case 'chat':
        return this.findChat(link.rootId, ownerId, roots);
      case 'agent':
        return this.findAgent(link, ownerId, roots);
      case 'task':
        return this.findTask(link.id, ownerId, roots);
      case 'schedule':
        return this.findSchedule(link.id, ownerId, roots);
      case 'activity':
        return this.findActivity(link, ownerId, roots);
      case 'document':
        return Promise.resolve(null);
    }
  }

  private async findChat(
    rootId: string,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    const root = roots.find((row) => row.rootId === rootId);
    if (root === undefined) return null;
    return chatItem(root, await this.tasks.listTrees([rootId], ownerId));
  }

  /** An agent of the assistant is an item; an agent of any other conversation works inside that one. */
  private async findAgent(
    { rootId, agentId }: Extract<PathTarget, { kind: 'agent' }>,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    const root = roots.find((row) => row.rootId === rootId);
    if (root === undefined) return null;
    const tree = await this.tasks.listTrees([rootId], ownerId);
    if (root.type !== ASSISTANT_TASK_TYPE)
      return tree.some(({ taskId }) => taskId === agentId)
        ? chatItem(root, tree)
        : null;
    const scope = assignmentScope(tree, agentId);
    if (scope === undefined) return null;
    const [run] = scope.leads;
    return {
      link: { kind: 'agent', rootId, agentId: run.taskId },
      kind: 'agent',
      place: directionPlace(run),
      rest: { kind: 'stopped', at: run.finishedAt ?? root.createdAt },
      scope,
      destination: { kind: 'assistant' },
      question: { kind: 'assignment', taskId: run.taskId },
      spending: 'own',
      activity: null,
    };
  }

  private async findTask(
    id: string,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    const task = await this.trackerTasks.findOwned(id, ownerId);
    if (task === undefined) return null;
    const subtasks = await this.trackerTasks.subtasks(id, ownerId);
    const linked = new Set(
      await this.trackerTasks.conversationIds([
        id,
        ...subtasks.map((subtask) => subtask.id),
      ]),
    );
    const conversations = roots.filter(({ rootId }) => linked.has(rootId));
    const [latest] = conversations;
    return {
      link: { kind: 'task', id },
      kind: 'task',
      place: { name: task.title, path: trackerTaskPath(id) },
      rest: {
        kind:
          task.status === TrackerTaskStatusSchema.enum.cancelled
            ? 'cancelled'
            : 'done',
        at: task.updatedAt,
      },
      scope: await this.conversationsScope(conversations, ownerId),
      destination:
        latest === undefined
          ? { kind: 'none' }
          : { kind: 'conversation', place: conversationPlace(latest) },
      question:
        latest === undefined
          ? null
          : { kind: 'last_message', taskId: latest.rootId },
      spending: 'own',
      activity: null,
    };
  }

  private async findSchedule(
    id: string,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    const schedule = (await this.schedules.findOwned(id, ownerId))?.schedule;
    if (schedule === undefined) return null;
    const isShared =
      schedule.target === ScheduleTargetSchema.enum.this_conversation;
    const started = new Set(
      isShared ? [] : await this.schedules.runConversations(id),
    );
    const target = roots.find(
      ({ rootId }) => rootId === schedule.conversationId,
    );
    return {
      link: { kind: 'schedule', id },
      kind: 'schedule',
      place: { name: schedule.name, path: schedulePath(id) },
      rest: {
        kind:
          schedule.state === ScheduleStateSchema.enum.paused
            ? 'paused'
            : 'completed',
        at: schedule.updatedAt,
      },
      scope: await this.conversationsScope(
        roots.filter(
          ({ rootId, type }) =>
            started.has(rootId) && type !== ASSISTANT_TASK_TYPE,
        ),
        ownerId,
      ),
      destination: isShared
        ? sharedDestination(target)
        : { kind: 'new_conversations' },
      question: { kind: 'text', text: schedule.instruction },
      spending: isShared ? 'shared' : 'schedule',
      activity: null,
    };
  }

  /** An activity, closed too, with the work of everything it links to, each task once. */
  private async findActivity(
    { rootId, id }: Extract<PathTarget, { kind: 'activity' }>,
    ownerId: string,
    roots: Roots,
  ): Promise<FoundItem | null> {
    const row = await this.activities.findOwned(id, ownerId);
    if (row === undefined) return null;
    const [entries, shown, linked] = await Promise.all([
      this.activities.entries(id, ownerId),
      this.activityLinks.shown(row.links, ownerId),
      Promise.all(
        targetsOf(row.links).map((target) => this.find(target, ownerId, roots)),
      ),
    ]);
    const { failed, cancelled } = ActivityStatusSchema.enum;
    return {
      link: { kind: 'activity', rootId, id },
      kind: 'activity',
      place: { name: row.title, path: activityPath(rootId, id) },
      rest: {
        kind:
          row.status === failed || row.status === cancelled
            ? row.status
            : 'done',
        at: row.updatedAt,
      },
      scope: unitedScope(linked.flatMap((item) => item?.scope ?? [])),
      destination: { kind: 'assistant' },
      question: { kind: 'text', text: row.goal },
      spending: 'own',
      activity: {
        status: row.status,
        entries: entries.map(({ text, status, createdAt, links }) => ({
          text,
          status,
          createdAt,
          links: links.flatMap((link) => shown.get(link) ?? []),
        })),
      },
    };
  }

  private async conversationsScope(
    conversations: Roots,
    ownerId: string,
  ): Promise<WorkScope> {
    return conversationScope(
      await this.tasks.listTrees(
        conversations.map(({ rootId }) => rootId),
        ownerId,
      ),
    );
  }

  private async questionOf(
    question: FoundItem['question'],
  ): Promise<string | null> {
    if (question === null) return null;
    switch (question.kind) {
      case 'text':
        return question.text;
      case 'last_message':
        return (await this.messages.lastTypedText(question.taskId)) ?? null;
      case 'assignment': {
        const [assignment] = await this.messages.taskTexts([question.taskId]);
        return assignment?.text ?? null;
      }
    }
  }

  /** What the sessions of the item hold: the steps of their lists, the answers, the reports and the sources. */
  private async inside(
    scope: WorkScope,
    roots: Roots,
  ): Promise<Pick<WorkDetails, 'steps' | 'answers' | 'reports' | 'sources'>> {
    const reporters = [...scope.leads, ...directionsOf(scope)];
    const conversations = scope.leads.filter(
      ({ taskId, rootId }) => taskId === rootId,
    );
    const [steps, answers, reports, sources] = await Promise.all([
      this.steps.listOf(scope.leads.map(({ taskId }) => taskId)),
      this.messages.lastAnswerStarts(
        conversations.map(({ taskId }) => taskId),
        REPORT_START_CHARS,
      ),
      this.tasks.reportStarts(
        reporters.map(({ taskId }) => taskId),
        REPORT_START_CHARS,
      ),
      this.messages.lastSources(
        scope.tasks.map(({ taskId }) => taskId),
        SOURCES,
      ),
    ]);
    const texts = new Map(reports.map(({ taskId, text }) => [taskId, text]));
    return {
      steps,
      sources,
      answers: conversations.flatMap((task) =>
        answers
          .filter(({ taskId }) => taskId === task.taskId)
          .map(({ text, createdAt }) => ({
            ...placeOf(task, roots),
            text,
            at: createdAt,
          })),
      ),
      reports: reporters.flatMap((task) => {
        const text = texts.get(task.taskId);
        return text === undefined ? [] : [{ ...directionPlace(task), text }];
      }),
    };
  }

  /** The agents of the item a message of the user or of another agent waits for. */
  private async unreadIn(
    { tasks }: WorkScope,
    roots: Roots,
  ): Promise<WorkPlace[]> {
    const taskIds = tasks.map(({ taskId }) => taskId);
    const [fromUser, fromAgents] = await Promise.all([
      this.inbox.withPending(taskIds, userMessage),
      this.inbox.withPending(taskIds, agentMessage),
    ]);
    return tasks
      .filter(({ taskId }) => fromUser.has(taskId) || fromAgents.has(taskId))
      .map((task) => placeOf(task, roots));
  }

  private async spendOf(
    ownerId: string,
    { scope, spending }: FoundItem,
  ): Promise<WorkSpend> {
    if (spending === 'shared') return { kind: 'shared' };
    const earlierIds = new Set(scope.earlier.map(({ taskId }) => taskId));
    const taskIds = [...scope.tasks.map(({ taskId }) => taskId), ...earlierIds];
    const calls = await this.calls.sumByPurpose(taskIds);
    return {
      kind: 'own',
      shares: spendShares(calls, {
        leadIds: new Set(scope.leads.map(({ taskId }) => taskId)),
        earlierIds,
        startedBySchedule: spending === 'schedule',
      }),
      overspent: await this.access.overspent(ownerId, [
        ...new Set(calls.map(({ model }) => model)),
      ]),
    };
  }

  /** The spend of the assistant's own calls, without its agents. */
  private async ownSpend(rootId: string): Promise<SpendByShare> {
    return spendShares(await this.calls.sumByPurpose([rootId]), {
      leadIds: new Set([rootId]),
      earlierIds: new Set(),
      startedBySchedule: false,
    });
  }
}

function placeOf(task: TreeTaskRow, roots: Roots): WorkPlace {
  const root = roots.find(({ rootId }) => rootId === task.taskId);
  return root === undefined ? directionPlace(task) : conversationPlace(root);
}

function chatItem(
  root: RootConversationRow,
  tree: readonly TreeTaskRow[],
): FoundItem {
  const { rootId, updatedAt, createdAt } = root;
  const place = conversationPlace(root);
  return {
    link: { kind: 'chat', rootId },
    kind: 'chat',
    place,
    rest: { kind: 'read', at: updatedAt ?? createdAt },
    scope: conversationScope(tree),
    destination: { kind: 'conversation', place },
    question: { kind: 'last_message', taskId: rootId },
    spending: 'own',
    activity: null,
  };
}

/** The conversation a schedule writes into; `undefined` — the user cannot open it. */
function sharedDestination(
  root: RootConversationRow | undefined,
): WorkDestination {
  if (root === undefined) return { kind: 'none' };
  return root.type === ASSISTANT_TASK_TYPE
    ? { kind: 'assistant' }
    : { kind: 'conversation', place: conversationPlace(root) };
}
