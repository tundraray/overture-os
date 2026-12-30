import { Inject, Injectable } from '@nestjs/common';
import { inRootLaunchSet, ConversationOperations } from '@overture-os/agents';
import {
  isStartable,
  type Language,
  LanguageSchema,
  ScheduleAccessSchema,
  SCHEDULE_NAME_MAX_LENGTH,
  SCHEDULE_RUNS_PAGE_SIZE,
  type ScheduleAgent,
  type ScheduleBody,
  type ScheduleListResponse,
  type ScheduleNextRunRequest,
  type ScheduleNextRunResponse,
  SchedulePauseReasonSchema,
  ScheduleRuleSchema,
  type ScheduleRunsPage,
  type ScheduleRunView,
  ScheduleStateSchema,
  ScheduleTargetSchema,
  type ScheduleView,
  SendRefusalSchema,
  StartableKindSchema,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  Db,
  IdentityUsersRepository,
  type OwnedScheduleRow,
  type ScheduleChange,
  type ScheduleRow,
  type ScheduleRunListRow,
  SchedulesRepository,
} from '@overture-os/db';
import { CLOCK, type Clock } from '@overture-os/runtime';
import { z } from 'zod';
import { AuditLog } from '../audit/audit-log';
import { isUuid } from '../common/is-uuid';
import {
  CursorTimeSchema,
  decodeCursor,
  encodeCursor,
} from '../common/opaque-cursor';
import { LibraryService } from '../library/library.service';
import { nextTermAfter, ruleProblem } from './schedule-rule';
import {
  isLiveConversation,
  ruleInput,
  ScheduleTriggersService,
} from './schedule-triggers.service';
import { invalidSchedule } from './schedules.errors';
import { httpError } from '../common/api-error';

/** Resumable: not completed and not waiting for an answer in a deleted conversation (DC-4). */
const resumable = (schedule: ScheduleRow): boolean =>
  schedule.state !== 'completed' && schedule.pausedBecause === null;

/** The conversation the schedule answers in; without a title it is of a project closed to the owner and names nothing. */
function conversationOf(
  id: string | null,
  title: string | null,
  open: boolean,
): ScheduleView['conversation'] {
  if (id === null) return null;
  if (title === null) return { deleted: true, id: null, title: '' };
  return open ? { deleted: false, id, title } : { deleted: true, id, title };
}

/** One history row; a conversation the owner may not open is not offered: its id is `null`. */
const toRunView = ({
  run,
  conversationOpen,
}: ScheduleRunListRow): ScheduleRunView => ({
  id: run.id,
  dueAt: run.dueAt.toISOString(),
  manual: run.manual,
  conversationId: conversationOpen ? run.conversationId : null,
  refusal: SendRefusalSchema.nullable().parse(run.refusal),
});

/** Position of the last row of a history page: `dueAt` in ms and `id`. */
const RunCursorSchema = z.strictObject({
  d: CursorTimeSchema,
  i: z.string().refine(isUuid),
});

function encodeRunCursor(row: ScheduleRunListRow): string {
  return encodeCursor({ d: row.run.dueAt.getTime(), i: row.run.id });
}

/** Parses a cursor of `encodeRunCursor`; anything else → 400 `INVALID_CURSOR`. */
function decodeRunCursor(cursor: string): { dueAt: Date; id: string } {
  const { d, i } = decodeCursor(cursor, RunCursorSchema, () =>
    httpError('INVALID_CURSOR'),
  );
  return { dueAt: new Date(d), id: i };
}

/**
 * The name of a schedule: the user's, or the start of the instruction on one line, cut at the last word
 * boundary within the limit (a hard cut only inside one long word).
 */
function nameOf(body: ScheduleBody): string {
  if (body.name !== undefined && body.name !== '') return body.name;
  const chars = Array.from(body.instruction.replace(/\s+/g, ' ').trim());
  if (chars.length <= SCHEDULE_NAME_MAX_LENGTH) return chars.join('');
  const space = chars.lastIndexOf(' ', SCHEDULE_NAME_MAX_LENGTH);
  return chars.slice(0, space > 0 ? space : SCHEDULE_NAME_MAX_LENGTH).join('');
}

/** The rule as written, for comparing a stored one with a new one: jsonb does not keep the key order. */
const ruleKey = (rule: unknown): string =>
  JSON.stringify(ScheduleRuleSchema.parse(rule));

/** Through what the user saves a schedule: the schedule form, or the chat's `manage_schedule` on his behalf. */
export type ScheduleSavedThrough = 'form' | 'chat_tool';

/**
 * A user's schedules (design-schedules.md, C3, Flow 2): the routes. The owner is the
 * session's; another user's schedule answers as a missing one, and so does an id that is not a UUID. The agent
 * passes the chip rule of a message, the conversation is the owner's live one. The next term is counted in
 * the transaction that writes the schedule; «Run now» goes to the trigger service.
 */
@Injectable()
export class SchedulesService {
  constructor(
    private readonly db: Db,
    @Inject(SchedulesRepository)
    private readonly schedules: SchedulesRepository,
    @Inject(AgentsRepository) private readonly agents: AgentsRepository,
    @Inject(IdentityUsersRepository)
    private readonly users: IdentityUsersRepository,
    private readonly library: LibraryService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    private readonly triggers: ScheduleTriggersService,
    private readonly auditLog: AuditLog,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Every schedule of the owner: active by the next term, then paused, then completed. */
  async list(ownerId: string): Promise<ScheduleListResponse> {
    const rows = await this.schedules.listOwned(ownerId);
    return {
      schedules: await Promise.all(rows.map((row) => this.toView(row))),
    };
  }

  /**
   * Flow 2: checks the body (`checked`), then writes the schedule with its next term; the form's route and the
   * chat's `manage_schedule` both call it (chat-scheduling KD-1).
   */
  async create(
    ownerId: string,
    body: ScheduleBody,
    through: ScheduleSavedThrough,
  ): Promise<ScheduleView> {
    const now = this.clock.now();
    const conversationId = await this.checked(ownerId, body, now);
    const id = await this.db.transaction(async () => {
      const nextRunAt = this.firstTerm(body, now);
      const row = await this.schedules.insert({
        ownerId,
        name: nameOf(body),
        instruction: body.instruction,
        agentId: body.agentId,
        rule: body.rule,
        timeZone: body.timeZone,
        language: body.language,
        target: body.target,
        conversationId,
        state: 'active',
        pausedBecause: null,
        nextRunAt,
        ruleSetAt: now,
        access: body.access,
      });
      await this.auditAccess(ownerId, row.id, null, body.access, through);
      return row.id;
    });
    return this.get(id, ownerId);
  }

  /**
   * The zone and language of a schedule the chat creates, and the zone of the local time `list_schedules` gives
   * (chat-scheduling KD-5): the zone of his profile (turn-context AC-01.9), else of the owner's schedule changed
   * last, else the server's; the language of his profile, else of that schedule, else `en`.
   */
  async chatDefaults(
    ownerId: string,
  ): Promise<{ timeZone: string; language: Language }> {
    const latest = await this.schedules.latestOwned(ownerId);
    const user = await this.users.findById(ownerId);
    return {
      timeZone:
        user?.timeZone ??
        latest?.timeZone ??
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      language: LanguageSchema.parse(
        user?.language ?? latest?.language ?? LanguageSchema.enum.en,
      ),
    };
  }

  /**
   * The saved schedule as the body of a change, and whether its conversation is deleted or closed to him: a change from the chat
   * keeps every field it does not name (chat-scheduling KD-1), the zone and language included (AC-15.3).
   */
  async savedBody(
    id: string,
    ownerId: string,
  ): Promise<{ body: ScheduleBody; conversationDeleted: boolean }> {
    const { schedule, conversationOpen } = await this.owned(id, ownerId);
    return {
      body: {
        name: schedule.name,
        instruction: schedule.instruction,
        agentId: schedule.agentId,
        rule: ScheduleRuleSchema.parse(schedule.rule),
        timeZone: schedule.timeZone,
        target: ScheduleTargetSchema.parse(schedule.target),
        conversationId: schedule.conversationId,
        language: LanguageSchema.parse(schedule.language),
        access: ScheduleAccessSchema.parse(schedule.access),
      },
      conversationDeleted: !conversationOpen,
    };
  }

  /** The nearest term from now of a rule; nothing is written. */
  nextRun(request: ScheduleNextRunRequest): ScheduleNextRunResponse {
    const now = this.clock.now();
    this.checkRule(request, now);
    return { nextRunAt: this.firstTerm(request, now).toISOString() };
  }

  async get(id: string, ownerId: string): Promise<ScheduleView> {
    return this.toView(await this.owned(id, ownerId));
  }

  /**
   * Changes the schedule (AC-10.1, FR-09) after the checks of `checked`, for the form and the chat alike: the
   * conversation is the body's by its target (chat-scheduling KD-6); the next term is counted again from now, a
   * completed schedule with a term ahead is active again, and a pause for a deleted conversation is lifted while
   * the schedule stays paused (`resume` restarts it).
   */
  async update(
    id: string,
    ownerId: string,
    body: ScheduleBody,
    through: ScheduleSavedThrough,
  ): Promise<ScheduleView> {
    const { schedule } = await this.owned(id, ownerId);
    const now = this.clock.now();
    const conversationId = await this.checked(ownerId, body, now);
    const ruleChanged =
      ruleKey(schedule.rule) !== ruleKey(body.rule) ||
      schedule.timeZone !== body.timeZone;
    const ruleSetAt = ruleChanged ? now : schedule.ruleSetAt;
    const paused = schedule.state === 'paused';
    await this.db.transaction(async () => {
      await this.schedules.update(id, ownerId, {
        name: nameOf(body),
        instruction: body.instruction,
        agentId: body.agentId,
        rule: body.rule,
        timeZone: body.timeZone,
        language: body.language,
        target: body.target,
        conversationId,
        state: paused ? 'paused' : 'active',
        pausedBecause: null,
        nextRunAt: paused ? null : this.firstTerm({ ...body, ruleSetAt }, now),
        ruleSetAt,
        access: body.access,
      });
      await this.auditAccess(
        ownerId,
        id,
        schedule.access,
        body.access,
        through,
      );
    });
    return this.get(id, ownerId);
  }

  /** Pauses an active schedule; the conversations of its triggers are left alone, a completed schedule does not change. */
  async pause(id: string, ownerId: string): Promise<ScheduleView> {
    const { schedule } = await this.owned(id, ownerId);
    if (schedule.state === 'active')
      await this.change(id, ownerId, { state: 'paused', nextRunAt: null });
    return this.get(id, ownerId);
  }

  /**
   * Resumes a paused schedule from its nearest future term (AC-02.2): 409 `SCHEDULE_NOT_RUNNABLE` for a
   * completed one and for one waiting for an answer in a deleted conversation (DC-4). A `once` schedule whose
   * term passed while it was paused is completed: a term on pause is not caught up.
   */
  async resume(id: string, ownerId: string): Promise<ScheduleView> {
    const { schedule } = await this.owned(id, ownerId);
    if (!resumable(schedule)) throw httpError('SCHEDULE_NOT_RUNNABLE');
    if (schedule.state === 'paused') {
      const next = nextTermAfter(ruleInput(schedule), this.clock.now());
      await this.change(
        id,
        ownerId,
        next === null
          ? { state: 'completed', nextRunAt: null }
          : { state: 'active', nextRunAt: next },
      );
    }
    return this.get(id, ownerId);
  }

  /** Deletes the schedule with its history; the conversations of its runs stay (AC-02.3). */
  async delete(id: string, ownerId: string): Promise<void> {
    const deleted = isUuid(id) && (await this.schedules.delete(id, ownerId));
    if (!deleted) throw httpError('SCHEDULE_NOT_FOUND');
  }

  /** A page of the schedule's history, latest terms first (`SCHEDULE_RUNS_PAGE_SIZE`, `nextCursor`). */
  async runs(
    id: string,
    ownerId: string,
    cursor?: string,
  ): Promise<ScheduleRunsPage> {
    await this.owned(id, ownerId);
    const after = cursor === undefined ? undefined : decodeRunCursor(cursor);
    const rows = await this.schedules.runsPage(
      id,
      SCHEDULE_RUNS_PAGE_SIZE + 1,
      after,
    );
    const page = rows.slice(0, SCHEDULE_RUNS_PAGE_SIZE);
    const last = page.at(-1);
    return {
      runs: page.map(toRunView),
      nextCursor:
        rows.length > SCHEDULE_RUNS_PAGE_SIZE && last
          ? encodeRunCursor(last)
          : null,
    };
  }

  /** «Run now» (FR-11, DC-4): the trigger service's manual trigger of the owner's schedule. */
  async runNow(id: string, ownerId: string): Promise<ScheduleRunView> {
    await this.owned(id, ownerId);
    const run = await this.triggers.runNow(id);
    return toRunView({ run, conversationOpen: true });
  }

  /** The chip of the schedule's agent by the chip rule now (AC-01.3); `null` — it does not pass. */
  private async agentChip(
    ownerId: string,
    agentId: string,
  ): Promise<Omit<ScheduleAgent, 'available'> | null> {
    const resolved = await this.library.resolve(ownerId, agentId);
    // A skill never starts: it answers as a missing record (agent-guidance KD-5).
    if (
      resolved === null ||
      !isStartable(resolved) ||
      !inRootLaunchSet(resolved)
    )
      return null;
    return { id: resolved.id, kind: resolved.kind, name: resolved.name };
  }

  /** The owner's schedule; a malformed, missing or foreign id is `SCHEDULE_NOT_FOUND`. */
  private async owned(id: string, ownerId: string): Promise<OwnedScheduleRow> {
    const row = isUuid(id)
      ? await this.schedules.findOwned(id, ownerId)
      : undefined;
    if (row === undefined) throw httpError('SCHEDULE_NOT_FOUND');
    return row;
  }

  private async change(
    id: string,
    ownerId: string,
    change: ScheduleChange,
  ): Promise<void> {
    await this.db.transaction(() => this.schedules.update(id, ownerId, change));
  }

  /**
   * The checks of a body the form and the chat share: the rule, the consent to `full` (chat-scheduling KD-2), the
   * conversation by the target and the agent. Returns the conversation the schedule keeps: none with
   * `new_conversation`, the owner's live one with `this_conversation` (KD-6). Nothing is written.
   */
  private async checked(
    ownerId: string,
    body: ScheduleBody,
    now: Date,
  ): Promise<string | null> {
    this.checkRule(body, now);
    if (body.access === ScheduleAccessSchema.enum.full && body.consent !== true)
      throw invalidSchedule(
        'consent: full access is given only with the consent of the user',
      );
    let conversationId: string | null = null;
    if (body.target === ScheduleTargetSchema.enum.this_conversation) {
      if (body.conversationId === null) throw httpError('THREAD_NOT_FOUND');
      await this.liveConversation(body.conversationId, ownerId);
      conversationId = body.conversationId;
    }
    await this.checkAgent(ownerId, body.agentId);
    return conversationId;
  }

  /**
   * One `audit_events` row for a save that gives, keeps or takes away `full`, written with the schedule for the form
   * and the chat alike: the user, the time, the schedule, the level before (none for a new schedule) and after,
   * and through what it was saved. A save that stays at `read` writes none, pause and resume do not come here.
   */
  private async auditAccess(
    ownerId: string,
    scheduleId: string,
    before: string | null,
    after: ScheduleBody['access'],
    through: ScheduleSavedThrough,
  ): Promise<void> {
    const { full } = ScheduleAccessSchema.enum;
    if (before !== full && after !== full) return;
    await this.auditLog.record({
      kind: 'schedule_access',
      actor: ownerId,
      objectType: 'schedule',
      objectId: scheduleId,
      before: before === null ? null : { access: before },
      after: { access: after },
      outcome: 'ok',
      reason: through,
    });
  }

  /** 400 `VALIDATION_FAILED` for a rule a schedule may not have (DC-2). */
  private checkRule(
    { rule, timeZone }: Pick<ScheduleBody, 'rule' | 'timeZone'>,
    now: Date,
  ): void {
    const problem = ruleProblem(rule, timeZone, now);
    if (problem !== null) throw invalidSchedule(problem);
  }

  /** The first term after `now` of a rule `checkRule` passed; `ruleSetAt` defaults to now. */
  private firstTerm(
    {
      rule,
      timeZone,
      ruleSetAt,
    }: Pick<ScheduleBody, 'rule' | 'timeZone'> & { ruleSetAt?: Date },
    now: Date,
  ): Date {
    const term = nextTermAfter(
      { rule, timeZone, ruleSetAt: ruleSetAt ?? now },
      now,
    );
    if (term === null) throw invalidSchedule('rule: the time is in the past');
    return term;
  }

  /**
   * The owner's live conversation, a chat or the assistant's; a malformed, missing, deleted or foreign id is
   * `THREAD_NOT_FOUND` (DC-1), and so is a training: its root refuses the trigger's message.
   */
  private async liveConversation(
    conversationId: string,
    ownerId: string,
  ): Promise<void> {
    if (
      !(await isLiveConversation(this.conversationOps, conversationId, ownerId))
    )
      throw httpError('THREAD_NOT_FOUND');
  }

  /** The chip rule of a message (AC-01.3): an agent the owner's chat may not start is `RECORD_NOT_FOUND`. */
  private async checkAgent(
    ownerId: string,
    agentId: string | null,
  ): Promise<void> {
    if (agentId !== null && (await this.agentChip(ownerId, agentId)) === null)
      throw httpError('RECORD_NOT_FOUND');
  }

  /** The schedule's agent: its chip and whether the chip rule passes now (UXRD SH-05). */
  private async agentOf(
    ownerId: string,
    agentId: string | null,
  ): Promise<ScheduleAgent | null> {
    if (agentId === null) return null;
    const chip = await this.agentChip(ownerId, agentId);
    if (chip !== null) return { ...chip, available: true };
    const row = await this.agents.findAny(agentId);
    if (row === undefined)
      throw new Error(`Schedule agent ${agentId} has no row`);
    return {
      id: row.id,
      kind: StartableKindSchema.parse(row.kind),
      name: row.name,
      available: false,
    };
  }

  private async toView({
    schedule,
    conversationTitle,
    conversationOpen,
  }: OwnedScheduleRow): Promise<ScheduleView> {
    const { ownerId } = schedule;
    // One after another: `manage_schedule` reads the view inside the step's transaction, on one client.
    const agent = await this.agentOf(ownerId, schedule.agentId);
    const lastRun = await this.schedules.lastRun(schedule.id);
    return {
      id: schedule.id,
      name: schedule.name,
      instruction: schedule.instruction,
      rule: ScheduleRuleSchema.parse(schedule.rule),
      timeZone: schedule.timeZone,
      target: ScheduleTargetSchema.parse(schedule.target),
      createdAt: schedule.createdAt.toISOString(),
      agent,
      conversation: conversationOf(
        schedule.conversationId,
        conversationTitle,
        conversationOpen,
      ),
      state: ScheduleStateSchema.parse(schedule.state),
      pausedBecause: SchedulePauseReasonSchema.nullable().parse(
        schedule.pausedBecause,
      ),
      nextRunAt: schedule.nextRunAt?.toISOString() ?? null,
      lastRun: lastRun === undefined ? null : toRunView(lastRun),
      access: ScheduleAccessSchema.parse(schedule.access),
    };
  }
}
