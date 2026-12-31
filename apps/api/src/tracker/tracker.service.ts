import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import {
  ConversationOperations,
  signalChange,
  signalConversation,
  startOfText,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  GENERATED_THREAD_TITLE_MAX_LENGTH,
  TRACKER_RUNS_PAGE_SIZE,
  TrackerAccessSchema,
  TrackerRuleSchema,
  type TrackerAccess,
  type TrackerNextRunResponse,
  type TrackerRunsPage,
  type TrackerTaskCreateBody,
  type TrackerTaskListQuery,
  type TrackerTaskListResponse,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
  type TrackerWhen,
} from '@overture-os/contracts';
import {
  Db,
  IdentityUsersRepository,
  RuntimeTasksRepository,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
  type TrackerTaskChange,
  type TrackerTaskListRow,
  type TrackerTaskRow,
} from '@overture-os/db';
import { CLOCK, type Clock } from '@overture-os/runtime';

import { AuditLog } from '../audit/audit-log';
import { ConversationsService } from '../chat/threads/conversations.service';
import { failureReason, TitleService } from '../chat/threads/title.service';
import { httpError } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import {
  CursorTimeSchema,
  decodeCursor,
  pageOf,
} from '../common/opaque-cursor';

import { TaskReader } from './task-reader';
import { nextTermAfter, timeProblem, type RuleInput } from './task-rule';
import { chipOf } from './task-runs.service';
import {
  answerStart,
  stateOf,
  toRun,
  toSummary,
  toView,
  whenOf,
  type TaskReading,
} from './tracker-view';

/** Position of the last row of a page of runs: `createdAt` in ms and `id`. */
const RunCursorSchema = z.strictObject({
  d: CursorTimeSchema,
  i: z.string().refine(isUuid),
});

/** The title a task has until the model gives it one: the start of its instruction on one line. */
const initialTitle = (instruction: string): string =>
  startOfText(
    instruction.replaceAll(/\s+/g, ' '),
    GENERATED_THREAD_TITLE_MAX_LENGTH,
  );

/** The time columns of a task without a time. */
const NO_TIME = {
  rule: null,
  timeZone: null,
  ruleSetAt: null,
  endsOn: null,
  nextRunAt: null,
  paused: false,
} satisfies TrackerTaskChange;

/** A new task as the form sends it, or with the title the chat gave it and the chat its runs write to. */
type TaskCreation = TrackerTaskCreateBody & {
  readonly title?: string;
  readonly conversationId?: string;
};

/** A change of a task; a `conversationId` is the chat its runs write to from now on. */
type TaskChange = Omit<TrackerTaskPatchBody, 'conversationId'> & {
  readonly conversationId?: string | null;
};

/** Where a change comes from: the form or a tool of the chat. */
type ChangeSource = 'form' | 'chat_tool';

/** A change of the time of an activity and of what its runs may do; `when: null` — it runs no more. */
export type ActivityTimeChange = Pick<
  TrackerTaskPatchBody,
  'paused' | 'access' | 'consent'
> & { readonly when?: TrackerWhen | null };

/** The rule as written, for comparing a stored one with a new one: jsonb does not keep the key order. */
const ruleKey = (rule: unknown): string =>
  JSON.stringify(TrackerRuleSchema.parse(rule));

/**
 * The conversation column a change writes: the chosen one, or none, when the runs go to a new conversation each time or
 * leave a chosen one for the task's own.
 */
function conversationChange(
  { conversationOwn }: TrackerTaskListRow,
  { conversationId, newChatPerRun }: TaskChange,
): TrackerTaskChange {
  if (typeof conversationId === 'string') return { conversationId };
  return newChatPerRun === true || (conversationId === null && !conversationOwn)
    ? { conversationId: null }
    : {};
}

/**
 * The tasks of a user, and the time and the runs of the activities the assistant leads for them. For the operations of
 * a task another user's task, an activity and an id that is not a UUID answer as a missing one. The state is computed
 * at each read from the time of the task, its last run and the conversation of that run. Every write of a task tells
 * its owner's open screens in the same transaction.
 */
@Injectable()
export class TrackerService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly tasks: TrackerTasksRepository,
    private readonly runRows: TrackerTaskRunsRepository,
    private readonly reader: TaskReader,
    private readonly users: IdentityUsersRepository,
    /** The sender of the live events. */
    private readonly signals: RuntimeTasksRepository,
    private readonly chats: ConversationsService,
    private readonly titles: TitleService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    private readonly auditLog: AuditLog,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'tracker' });
  }

  /** The owner's tasks, recently changed first; `q` is searched in the title and the instruction. */
  async list(
    ownerId: string,
    query: TrackerTaskListQuery,
  ): Promise<TrackerTaskListResponse> {
    return (await this.readings(ownerId, query)).map(toSummary);
  }

  /** The tasks of {@link list} with all their fields. */
  async listViews(
    ownerId: string,
    query: TrackerTaskListQuery,
  ): Promise<TrackerTaskView[]> {
    return (await this.readings(ownerId, query)).map(toView);
  }

  /** The zone a new time of the user is counted in: of the profile, else the server's. */
  async timeZoneOf(ownerId: string): Promise<string> {
    const profile = await this.users.turnProfile(ownerId);
    return profile?.timeZone ?? Temporal.Now.timeZoneId();
  }

  /**
   * Creates a task and, unless it has a title, starts naming it. Without a time its instruction goes at once to a new
   * conversation, which is written with the task and its run in one transaction, so a refused send leaves nothing.
   * `installationId` — the computer it was written on; `null` — the web.
   */
  async create(
    ownerId: string,
    body: TaskCreation,
    installationId: string | null,
  ): Promise<TrackerTaskView> {
    const task =
      body.when === null
        ? await this.createNow(ownerId, body, installationId)
        : await this.createWithTime(ownerId, body);
    if (body.title === undefined) void this.name(task);
    return this.get(task.id, ownerId);
  }

  async get(id: string, ownerId: string): Promise<TrackerTaskView> {
    const row = await this.owned(id, ownerId);
    const [reading] = await this.reader.read([row], ownerId);
    if (reading === undefined) throw new Error(`Task ${id} was not read`);
    return toView(reading);
  }

  /** The nearest run of a time; writes nothing. */
  nextRun(when: TrackerWhen): TrackerNextRunResponse {
    const now = this.clock.now();
    return {
      nextRunAt: this.firstRun({ ...when, ruleSetAt: now }, now).toISOString(),
    };
  }

  /** Changes the named fields; the work a run has started goes on. */
  async update(
    id: string,
    ownerId: string,
    patch: TaskChange,
    source: ChangeSource,
  ): Promise<TrackerTaskView> {
    await this.db.transaction(async () => {
      const row = await this.owned(id, ownerId);
      const { task } = row;
      const { title, instruction, agentId, access, newChatPerRun } = patch;
      if (agentId !== undefined && agentId !== task.agentId)
        await this.checkAgent(ownerId, agentId);
      await this.changeAccess(task, patch, source);
      await this.tasks.update(id, ownerId, {
        title,
        instruction,
        agentId,
        access,
        newChatPerRun,
        ...this.timeChange(task, patch),
        ...conversationChange(row, patch),
      });
      await this.announce(
        ownerId,
        title === undefined || title === task.title
          ? []
          : await this.tasks.conversationIds([id]),
      );
    });
    return this.get(id, ownerId);
  }

  /**
   * Sets, changes or removes the time of the user's activity, pauses or resumes its runs and changes what they may do.
   * Its message goes to the conversation with the assistant, so it takes no conversation and no agent. Returns the
   * activity after the change.
   */
  async updateActivityTime(
    id: string,
    ownerId: string,
    change: ActivityTimeChange,
  ): Promise<TrackerTaskRow> {
    const { when, paused } = change;
    return this.db.transaction(async () => {
      const activity = await this.ownedActivity(id, ownerId);
      await this.changeAccess(activity, change, 'chat_tool');
      await this.tasks.change(id, {
        access: change.access,
        ...(when === null
          ? NO_TIME
          : this.timeChange(activity, { when, paused })),
      });
      await this.announce(ownerId);
      return this.ownedActivity(id, ownerId);
    });
  }

  /** Deletes the task with its runs; its conversations stay, and what is going on in them goes on. */
  async delete(id: string, ownerId: string): Promise<void> {
    await this.db.transaction(async () => {
      await this.owned(id, ownerId);
      const conversationIds = await this.tasks.conversationIds([id]);
      await this.tasks.delete(id, ownerId);
      await this.announce(ownerId, conversationIds);
    });
  }

  /** A page of the task's runs, the latest first. */
  async runs(
    id: string,
    ownerId: string,
    cursor?: string,
  ): Promise<TrackerRunsPage> {
    await this.owned(id, ownerId);
    return this.pageOfRuns(id, ownerId, cursor);
  }

  /** A page of the runs of the user's activity, the latest first. */
  async activityRuns(
    id: string,
    ownerId: string,
    cursor?: string,
  ): Promise<TrackerRunsPage> {
    await this.ownedActivity(id, ownerId);
    return this.pageOfRuns(id, ownerId, cursor);
  }

  private async readings(
    ownerId: string,
    { state, q }: TrackerTaskListQuery,
  ): Promise<TaskReading[]> {
    const rows = await this.tasks.list(ownerId, q);
    const tasks = await this.reader.read(rows, ownerId);
    return state === undefined
      ? tasks
      : tasks.filter((task) => stateOf(task) === state);
  }

  private async pageOfRuns(
    id: string,
    ownerId: string,
    cursor: string | undefined,
  ): Promise<TrackerRunsPage> {
    const position =
      cursor === undefined
        ? undefined
        : decodeCursor(cursor, RunCursorSchema, () =>
            httpError('INVALID_CURSOR'),
          );
    const rows = await this.runRows.page({
      taskId: id,
      ownerId,
      limit: TRACKER_RUNS_PAGE_SIZE + 1,
      ...(position === undefined
        ? {}
        : { after: { createdAt: new Date(position.d), id: position.i } }),
    });
    const { page, nextCursor } = pageOf(
      rows,
      TRACKER_RUNS_PAGE_SIZE,
      ({ run }) =>
        ({ d: run.createdAt.getTime(), i: run.id }) satisfies z.infer<
          typeof RunCursorSchema
        >,
    );
    const failures = await this.reader.failuresOf(page);
    return {
      runs: page.map((row) =>
        toRun(row, failures.get(row.run.id) ?? null, answerStart),
      ),
      nextCursor,
    };
  }

  private createNow(
    ownerId: string,
    { instruction, agentId, title = initialTitle(instruction) }: TaskCreation,
    installationId: string | null,
  ): Promise<TrackerTaskRow> {
    const conversationId = randomUUID();
    return this.db.transaction(async () => {
      await this.chats.sendWithoutKey(
        conversationId,
        ownerId,
        { text: instruction, installationId, tools: chipOf(agentId) },
        { title },
      );
      const task = await this.tasks.insert({
        ownerId,
        title,
        instruction,
        agentId,
        conversationId,
      });
      await this.runRows.insert({
        taskId: task.id,
        conversationId,
        opened: true,
      });
      await this.announce(ownerId);
      return task;
    });
  }

  private async createWithTime(
    ownerId: string,
    body: Exclude<TaskCreation, { when: null }>,
  ): Promise<TrackerTaskRow> {
    const { instruction, agentId, when, newChatPerRun, access } = body;
    const now = this.clock.now();
    const nextRunAt = this.firstRun({ ...when, ruleSetAt: now }, now);
    this.checkConsent(access, body.consent);
    await this.checkAgent(ownerId, agentId);
    return this.db.transaction(async () => {
      const task = await this.tasks.insert({
        ownerId,
        title: body.title ?? initialTitle(instruction),
        instruction,
        agentId,
        rule: when.rule,
        timeZone: when.timeZone,
        ruleSetAt: now,
        endsOn: when.endDate,
        nextRunAt,
        newChatPerRun,
        conversationId: body.conversationId,
        access,
      });
      if (access === TrackerAccessSchema.enum.full)
        await this.auditAccess(task, null, 'form');
      await this.announce(ownerId);
      return task;
    });
  }

  /**
   * The time columns a change writes. The next run is counted again from now when the rule, its zone or the end date
   * changes and when the runs are resumed; `every_hours` keeps its count while the rule and the zone stay. A pause
   * without a run ahead changes nothing.
   */
  private timeChange(
    task: TrackerTaskRow,
    patch: Pick<TrackerTaskPatchBody, 'when' | 'paused'>,
  ): TrackerTaskChange {
    if (patch.when === undefined && patch.paused === undefined) return {};
    const now = this.clock.now();
    const saved = whenOf(task);
    const when = patch.when ?? saved;
    if (when === null) return {};
    const ruleKept =
      saved !== null &&
      ruleKey(saved.rule) === ruleKey(when.rule) &&
      saved.timeZone === when.timeZone;
    const ruleSetAt = (ruleKept ? task.ruleSetAt : null) ?? now;
    const input = { ...when, ruleSetAt };
    const timeKept = ruleKept && saved.endDate === when.endDate;
    const nextRunAt = timeKept
      ? task.paused
        ? nextTermAfter(input, now)
        : task.nextRunAt
      : this.firstRun(input, now);
    const paused =
      patch.paused === true
        ? task.paused || nextRunAt !== null
        : (patch.paused ?? task.paused);
    return {
      rule: when.rule,
      timeZone: when.timeZone,
      ruleSetAt,
      endsOn: when.endDate,
      paused,
      nextRunAt: paused ? null : nextRunAt,
    };
  }

  /** The first run of a time after `now`; 400 `TRACKER_TIME_INVALID` for a time that cannot be saved. */
  private firstRun(input: RuleInput, now: Date): Date {
    const problem = timeProblem(input);
    if (problem !== null) throw httpError('TRACKER_TIME_INVALID', problem);
    const next = nextTermAfter(input, now);
    if (next === null) throw httpError('TRACKER_TIME_INVALID', 'past');
    return next;
  }

  /** Full access is given only with the user's consent. */
  private checkConsent(access: TrackerAccess, consent?: boolean): void {
    if (access === TrackerAccessSchema.enum.full && consent !== true)
      throw httpError('TRACKER_CONSENT_REQUIRED');
  }

  /** Checks the consent to another level of access and records the change; without one does nothing. */
  private async changeAccess(
    task: TrackerTaskRow,
    { access, consent }: Pick<TrackerTaskPatchBody, 'access' | 'consent'>,
    source: ChangeSource,
  ): Promise<void> {
    if (access === undefined || access === task.access) return;
    this.checkConsent(access, consent);
    await this.auditAccess({ ...task, access }, task.access, source);
  }

  /** 404 `RECORD_NOT_FOUND` for an agent the owner's chat may not start. */
  private async checkAgent(
    ownerId: string,
    agentId: string | null,
  ): Promise<void> {
    await this.chats.checkedParts(ownerId, { tools: chipOf(agentId) });
  }

  /** The audit record of full access given or taken away; `before` is `null` for a new task. */
  private auditAccess(
    { id, ownerId, access }: TrackerTaskRow,
    before: string | null,
    source: ChangeSource,
  ): Promise<void> {
    return this.auditLog.record({
      kind: 'tracker_task_access',
      actor: ownerId,
      objectType: 'tracker_task',
      objectId: id,
      before: before === null ? null : { access: before },
      after: { access },
      outcome: 'ok',
      reason: source,
    });
  }

  /** Tells the owner's screens that the tasks changed, and each of these conversations that its captions did. */
  private async announce(
    ownerId: string,
    conversationIds: readonly string[] = [],
  ): Promise<void> {
    await signalConversation(this.signals, {
      ownerId,
      event: { type: 'tasks', data: {} },
    });
    for (const threadId of conversationIds)
      await signalChange(this.signals, { ownerId, threadId, kind: 'summary' });
  }

  /**
   * Gives a new task a title by the model, and the conversation its run opened with it, unless the task has another
   * title by then. Without a title from the model the initial one stays.
   */
  private async name(task: TrackerTaskRow): Promise<void> {
    const { id: taskId, ownerId } = task;
    const startedAt = Date.now();
    try {
      const title = await this.titles.modelTitle(ownerId, [task.instruction]);
      const written = title !== '' && (await this.retitle(task, title));
      this.logger.info('task title generated', {
        taskId,
        ownerId,
        written,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      this.logger.warn('task title not generated', {
        taskId,
        ownerId,
        reason: failureReason(error),
        error,
        durationMs: Date.now() - startedAt,
      });
    }
  }

  private retitle(
    { id, ownerId, title: initial }: TrackerTaskRow,
    title: string,
  ): Promise<boolean> {
    return this.db.transaction(async () => {
      const task = await this.tasks.retitle(id, ownerId, initial, title);
      if (task === undefined) return false;
      const row = await this.owned(id, ownerId);
      if (task.conversationId !== null && row.conversationOwn)
        await this.conversationOps.retitleRoot(
          task.conversationId,
          ownerId,
          title,
        );
      await this.announce(ownerId, await this.tasks.conversationIds([id]));
      return true;
    });
  }

  /** The owner's task; 404 `TRACKER_TASK_NOT_FOUND` otherwise. */
  private async owned(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskListRow> {
    const row = isUuid(id)
      ? await this.tasks.findListed(id, ownerId)
      : undefined;
    if (row === undefined) throw httpError('TRACKER_TASK_NOT_FOUND');
    return row;
  }

  /** The owner's activity; 404 `ACTIVITY_NOT_FOUND` otherwise. */
  private async ownedActivity(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskRow> {
    const row = isUuid(id) ? await this.tasks.findWork(id, ownerId) : undefined;
    if (row?.ledBy !== 'assistant') throw httpError('ACTIVITY_NOT_FOUND');
    return row;
  }
}
