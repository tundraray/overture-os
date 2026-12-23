import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ConversationOperations,
  signalConversation,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  schedulePath,
  ScheduleRuleSchema,
  type SendRefusal,
} from '@overture-os/contracts';
import {
  Db,
  RuntimeTasksRepository,
  type ScheduleRow,
  type ScheduleRunRow,
  SchedulesRepository,
} from '@overture-os/db';
import { CLOCK, type Clock, inSavepoint } from '@overture-os/runtime';
import { isUuid } from '../common/is-uuid';
import { SCHEDULE_PASS_BATCH } from '../chat/due-pass';
import { refusalOf } from '../chat/send-refusal';
import { ConversationsService } from '../chat/threads/conversations.service';
import { IdentityDirectory } from '../identity/identity-directory';
import { noticesRefusal } from './refusal-notice';
import { nextTermAfter, type RuleInput, termsThrough } from './schedule-rule';
import { httpError } from '../common/api-error';

export const ruleInput = (row: ScheduleRow): RuleInput => ({
  rule: ScheduleRuleSchema.parse(row.rule),
  timeZone: row.timeZone,
  ruleSetAt: row.ruleSetAt,
});

/** The id is the owner's live root of a chat (`forkable` marks a chat root, not a trainer or a test run). */
export async function isLiveChat(
  conversationOps: Pick<ConversationOperations, 'root'>,
  conversationId: string,
  ownerId: string,
): Promise<boolean> {
  if (!isUuid(conversationId)) return false;
  const root = await conversationOps.root(conversationId, ownerId);
  return root?.forkable === true;
}

/** The title of a trigger's new conversation: «{name} · {day}», the day in the schedule's zone and language. */
function titleOf(schedule: ScheduleRow, dueAt: Date): string {
  const day = new Intl.DateTimeFormat(schedule.language, {
    day: 'numeric',
    month: 'short',
    timeZone: schedule.timeZone,
  }).format(dueAt);
  return `${schedule.name} · ${day}`;
}

/** What one trigger is: its term, whether it is manual, and the terms the server missed before it. */
interface Term {
  readonly dueAt: Date;
  readonly manual: boolean;
  readonly missed: number;
}

/** How a trigger ended: the conversation its instruction went to, or the reason it was not sent. */
type TriggerResult = (
  | { readonly conversationId: string; readonly refusal: null }
  | { readonly conversationId: null; readonly refusal: SendRefusal }
) & {
  /** The error of a refused send. */
  readonly error?: unknown;
  readonly ownerActive: boolean;
  /** When the work on the trigger began, in ms. */
  readonly startedAt: number;
};

/**
 * The trigger service: the pass over due terms and the trigger of a term — one transaction that holds the schedule,
 * moves it to its next term, sends the instruction through the chat's send in a savepoint and writes one history row
 * with the conversation or the reason of the refusal. A refusal at a term is told to the owner. After the commit the
 * runtime owns the work; the schedule knows no statuses. «Run now» triggers without moving the term.
 */
@Injectable()
export class ScheduleTriggersService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    @Inject(SchedulesRepository)
    private readonly schedules: SchedulesRepository,
    private readonly conversations: ConversationsService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    private readonly identity: IdentityDirectory,
    /** The sender of the owner's notices (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'schedules.triggers' });
  }

  /**
   * One pass: the due terms of active schedules, a batch from the earliest, each claimed on its own,
   * so a failure of one is logged and leaves the rest. `true` — the batch was full and some claim went through.
   */
  async pass(): Promise<boolean> {
    const startedAt = Date.now();
    const due = await this.schedules.listDue(
      this.clock.now(),
      SCHEDULE_PASS_BATCH,
    );
    let failed = 0;
    for (const schedule of due) {
      const claimStartedAt = Date.now();
      try {
        await this.claimDue(schedule);
      } catch (error) {
        failed += 1;
        // The whole claim rolled back: the term stays due and the next pass claims it again.
        this.logger.error('schedule claim failed', {
          scheduleId: schedule.id,
          ownerId: schedule.ownerId,
          dueAt: schedule.nextRunAt?.toISOString() ?? null,
          durationMs: Date.now() - claimStartedAt,
          error,
        });
      }
    }
    // A batch whose every claim failed made no progress: the next pass waits the period instead of spinning.
    const more = due.length === SCHEDULE_PASS_BATCH && failed < due.length;
    this.logger.info('schedule pass', {
      due: due.length,
      failed,
      more,
      durationMs: Date.now() - startedAt,
    });
    return more;
  }

  /**
   * «Run now»: a manual trigger at this moment in any state; neither the state nor the next term change.
   * 409 `SCHEDULE_NOT_RUNNABLE` for a `this_conversation` schedule whose conversation is gone: nothing is written,
   * and its next term pauses it.
   */
  async runNow(scheduleId: string): Promise<ScheduleRunRow> {
    const dueAt = this.clock.now();
    return this.db.transaction(async () => {
      const held = await this.schedules.hold(scheduleId);
      if (held === undefined) throw httpError('SCHEDULE_NOT_FOUND');
      if (!(await this.targetAlive(held))) {
        this.logger.info('schedule run now refused: conversation gone', {
          scheduleId,
          ownerId: held.ownerId,
          conversationId: held.conversationId,
          dueAt: dueAt.toISOString(),
        });
        throw httpError('SCHEDULE_NOT_RUNNABLE');
      }
      return this.trigger(held, { dueAt, manual: true, missed: 0 });
    });
  }

  /**
   * Claims the due term of a schedule: holds its row, and only while it still waits for this term moves it to the
   * next term after now — one trigger for the last of the missed terms, a `once` schedule completed by the same
   * move. A late claim writes nothing. A `this_conversation` schedule whose conversation is gone is paused instead,
   * and its trigger is refused `conversation_closed`.
   */
  private async claimDue(due: ScheduleRow): Promise<void> {
    const expected = due.nextRunAt;
    if (expected === null) return;
    const startedAt = Date.now();
    const now = this.clock.now();
    const fields = {
      scheduleId: due.id,
      ownerId: due.ownerId,
      expectedDueAt: expected.toISOString(),
    };
    await this.db.transaction(async () => {
      const held = await this.schedules.hold(due.id);
      if (
        held?.state !== 'active' ||
        held.nextRunAt?.getTime() !== expected.getTime()
      ) {
        this.logger.info('schedule term already claimed', {
          ...fields,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      const input = ruleInput(held);
      const terms = termsThrough(input, expected, now);
      const term: Term = {
        dueAt: terms.at(-1) ?? expected,
        manual: false,
        missed: Math.max(terms.length - 1, 0),
      };
      if (!(await this.targetAlive(held))) {
        await this.schedules.update(held.id, held.ownerId, {
          state: 'paused',
          pausedBecause: 'conversation_deleted',
          nextRunAt: null,
        });
        this.logger.info('schedule paused at its term: conversation gone', {
          ...fields,
          conversationId: held.conversationId,
        });
        await this.writeRun(held, term, {
          conversationId: null,
          refusal: 'conversation_closed',
          ownerActive: await this.identity.isActive(held.ownerId),
          startedAt,
        });
        return;
      }
      const next = nextTermAfter(input, now);
      await this.schedules.update(
        held.id,
        held.ownerId,
        next === null
          ? { state: 'completed', nextRunAt: null }
          : { state: 'active', nextRunAt: next },
      );
      await this.trigger(held, term);
    });
  }

  /**
   * The trigger in the claim's transaction: a disabled owner sends nothing; otherwise the chat's send of the
   * instruction, chip and mark into the schedule's conversation or a new id, in a savepoint. A refusal or another
   * error after which the transaction goes on rolls back only the send's writes, and the row is written with the
   * reason; an error that aborts the transaction is thrown and rolls the claim back.
   */
  private async trigger(
    schedule: ScheduleRow,
    term: Term,
  ): Promise<ScheduleRunRow> {
    const startedAt = Date.now();
    const { ownerId } = schedule;
    if (!(await this.identity.isActive(ownerId)))
      return this.writeRun(schedule, term, {
        conversationId: null,
        refusal: 'not_accepted',
        ownerActive: false,
        startedAt,
      });
    const target =
      schedule.target === 'this_conversation' &&
      schedule.conversationId !== null
        ? schedule.conversationId
        : randomUUID();
    const sent = await inSavepoint(this.db, () =>
      this.conversations.sendWithoutKey(
        target,
        ownerId,
        {
          text: schedule.instruction,
          ...(schedule.agentId === null
            ? {}
            : { tools: [{ kind: 'agent', id: schedule.agentId }] }),
        },
        {
          schedule: {
            scheduleId: schedule.id,
            name: schedule.name,
            manual: term.manual,
          },
          ...(schedule.target === 'new_conversation'
            ? { title: titleOf(schedule, term.dueAt) }
            : {}),
        },
      ),
    );
    return this.writeRun(schedule, term, {
      ...(sent.ok
        ? { conversationId: target, refusal: null }
        : {
            conversationId: null,
            refusal: refusalOf(sent.error),
            error: sent.error,
          }),
      ownerActive: true,
      startedAt,
    });
  }

  /**
   * Writes the history row of a trigger, sent or refused, and in the same transaction tells the owner about a refusal
   * when the rule says so: the notice leaves with the commit and never without the row.
   */
  private async writeRun(
    schedule: ScheduleRow,
    term: Term,
    { conversationId, refusal, error, ownerActive, startedAt }: TriggerResult,
  ): Promise<ScheduleRunRow> {
    const { ownerId } = schedule;
    // Read before the insert: the new row would be the latest one.
    const previous = await this.schedules.lastRun(schedule.id);
    const run = await this.schedules.insertRun({
      id: randomUUID(),
      scheduleId: schedule.id,
      dueAt: term.dueAt,
      manual: term.manual,
      conversationId,
      refusal,
    });
    const noticed =
      refusal !== null &&
      noticesRefusal({
        refusal,
        manual: term.manual,
        previous: previous?.run,
        ownerActive,
      });
    if (noticed)
      await signalConversation(this.signals, {
        ownerId,
        event: {
          type: 'notice',
          data: {
            kind: 'schedule_refused',
            path: schedulePath(schedule.id),
            name: schedule.name,
            refusal,
          },
        },
      });
    // An error outside the known reasons is a failure of the platform; every other refusal is expected.
    const level =
      refusal === 'not_accepted' && error !== undefined ? 'error' : 'info';
    this.logger[level](
      refusal === null ? 'schedule triggered' : 'schedule trigger refused',
      {
        scheduleId: schedule.id,
        ownerId,
        dueAt: term.dueAt.toISOString(),
        manual: term.manual,
        missed: term.missed,
        target: schedule.target,
        agentId: schedule.agentId,
        instructionLength: schedule.instruction.length,
        runId: run.id,
        conversationId,
        refusal,
        ownerActive,
        noticed,
        durationMs: Date.now() - startedAt,
        ...(error === undefined ? {} : { error }),
      },
    );
    return run;
  }

  /** A `this_conversation` schedule needs its conversation alive as a chat; a new-conversation one always runs. */
  private async targetAlive(schedule: ScheduleRow): Promise<boolean> {
    if (schedule.target !== 'this_conversation') return true;
    return (
      schedule.conversationId !== null &&
      isLiveChat(
        this.conversationOps,
        schedule.conversationId,
        schedule.ownerId,
      )
    );
  }
}
