import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import { signalConversation } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  activityPath,
  ActivityStatusSchema,
  LanguageSchema,
  trackerTaskPath,
  UserStatusSchema,
  type SendRefusal,
  type ToolChoice,
} from '@overture-os/contracts';
import {
  Db,
  IdentityUsersRepository,
  RuntimeTasksRepository,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
  type IdentityUserRow,
  type TrackerTaskRow,
} from '@overture-os/db';
import {
  CLOCK,
  inSavepoint,
  passDueRows,
  type Clock,
} from '@overture-os/runtime';

import { DUE_PASS_BATCH } from '../chat/due-pass';
import { refusalOf } from '../chat/send-refusal';
import { ConversationsService } from '../chat/threads/conversations.service';

import { noticesRefusal } from './refusal-notice';
import { nextTermAfter, termsThrough, type RuleInput } from './task-rule';
import { whenOf } from './tracker-view';

/** The chip of the task's agent; none for the chat agent. */
export const chipOf = (agentId: string | null): ToolChoice[] =>
  agentId === null ? [] : [{ kind: 'agent', id: agentId }];

/** Where a run writes; `title` — it opens the conversation under this title. */
type Destination =
  | { readonly conversationId: string; readonly title: string | null }
  | { readonly conversationId: null };

/** How a run ended: its instruction went to a conversation, or it was refused. */
interface RunResult {
  readonly conversationId: string | null;
  readonly opened: boolean;
  readonly refusal: SendRefusal | null;
  /** The error of a refused send. */
  readonly error?: unknown;
}

const refusedRun = (refusal: SendRefusal, error?: unknown): RunResult => ({
  conversationId: null,
  opened: false,
  refusal,
  error,
});

/** The title of one of many conversations of a task: «{title} · {day}», the day in the task's zone. */
function dayTitle(
  title: string,
  dueAt: Date,
  { timeZone, language }: { timeZone: string; language: string | null },
): string {
  const day = new Intl.DateTimeFormat(language ?? LanguageSchema.enum.en, {
    day: 'numeric',
    month: 'short',
    timeZone,
  }).format(dueAt);

  return `${title} · ${day}`;
}

/**
 * The runs of tasks and activities at their time: the pass over due terms and the run of one. A run is one transaction
 * that holds the task, moves it to its next term, sends the instruction through the chat's send in a savepoint and
 * writes one row with the conversation or the reason of the refusal. After the commit the runtime owns the work.
 */
@Injectable()
export class TaskRunsService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly tasks: TrackerTasksRepository,
    private readonly runRows: TrackerTaskRunsRepository,
    private readonly users: IdentityUsersRepository,
    /** The sender of the live events. */
    private readonly signals: RuntimeTasksRepository,
    private readonly chats: ConversationsService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'tracker.runs' });
  }

  /**
   * One pass: a batch of due terms from the earliest, each claimed on its own, so a failure of one is logged and leaves
   * the rest. `true` — the batch was full and some claim went through.
   */
  async pass(): Promise<boolean> {
    return passDueRows({
      due: await this.tasks.listDue(this.clock.now(), DUE_PASS_BATCH),
      limit: DUE_PASS_BATCH,
      claim: (task) => this.claimDue(task),
      fieldsOf: (task) => ({
        trackerTaskId: task.id,
        ownerId: task.ownerId,
        dueAt: task.nextRunAt?.toISOString() ?? null,
      }),
      logger: this.logger,
      messages: { pass: 'task pass', failed: 'task claim failed' },
    });
  }

  /**
   * Claims the due term of a task: holds its row and, only while it still waits for this term, runs it once for the
   * last of the missed terms and moves it to the next one after now. A late claim writes nothing.
   */
  private async claimDue(due: TrackerTaskRow): Promise<void> {
    const startedAt = Date.now();
    const now = this.clock.now();

    await this.db.transaction(async () => {
      const task = await this.tasks.hold(due.id);
      const expected = task?.nextRunAt ?? null;
      const when = task === undefined ? null : whenOf(task);
      if (
        task === undefined ||
        when === null ||
        task.ruleSetAt === null ||
        expected === null ||
        expected.getTime() !== due.nextRunAt?.getTime()
      ) {
        this.logger.info('task term already claimed', {
          trackerTaskId: due.id,
          ownerId: due.ownerId,
          expectedDueAt: due.nextRunAt?.toISOString() ?? null,
          durationMs: Date.now() - startedAt,
        });

        return;
      }

      const rule: RuleInput = { ...when, ruleSetAt: task.ruleSetAt };
      const terms = termsThrough(rule, expected, now);

      await this.run(task, {
        dueAt: terms.at(-1) ?? expected,
        missed: Math.max(terms.length - 1, 0),
        nextRunAt: nextTermAfter(rule, now),
        timeZone: when.timeZone,
        startedAt,
      });
    });
  }

  /** The run in the claim's transaction: the send, the change of the task and the row of the run. */
  private async run(
    task: TrackerTaskRow,
    term: {
      readonly dueAt: Date;
      /** The terms before it the server missed. */
      readonly missed: number;
      readonly nextRunAt: Date | null;
      readonly timeZone: string;
      /** When the claim began, in ms. */
      readonly startedAt: number;
    },
  ): Promise<void> {
    const { id: trackerTaskId, ownerId } = task;
    const owner = await this.users.findById(ownerId);
    if (owner === undefined) {
      throw new Error(`Task ${trackerTaskId} has an unknown owner ${ownerId}`);
    }

    const ownerActive = owner.status === UserStatusSchema.enum.active;
    const destination = await this.destinationOf(task, owner, term);

    const { conversationId, opened, refusal, error } = ownerActive
      ? await this.send(task, destination)
      : refusedRun('not_accepted');

    // Only a conversation the user chose can be gone: without it the task has nowhere to answer.
    const paused = destination.conversationId === null;

    await this.tasks.change(trackerTaskId, {
      nextRunAt: paused ? null : term.nextRunAt,
      ...(paused ? { paused } : {}),
      ...(opened && !task.newChatPerRun ? { conversationId } : {}),
      ...(task.ledBy === 'assistant' && refusal === null
        ? { status: ActivityStatusSchema.enum.in_progress }
        : {}),
    });

    // Read before the insert: the new row would be the last one.
    const previous = await this.runRows.last(trackerTaskId);

    const { id: runId } = await this.runRows.insert({
      taskId: trackerTaskId,
      conversationId,
      opened,
      refusal,
    });

    await signalConversation(this.signals, {
      ownerId,
      event: { type: 'tasks', data: {} },
    });

    const noticed =
      refusal !== null && noticesRefusal({ refusal, previous, ownerActive });

    if (noticed) {
      await signalConversation(this.signals, {
        ownerId,
        event: {
          type: 'notice',
          data: {
            kind: 'task_refused',
            path:
              task.ledBy === 'assistant'
                ? activityPath(owner.assistantThreadId, trackerTaskId)
                : trackerTaskPath(trackerTaskId),
            name: task.title,
            refusal,
          },
        },
      });
    }

    // An error outside the known reasons is a failure of the platform; every other refusal is expected.
    const level =
      refusal === 'not_accepted' && error !== undefined ? 'error' : 'info';

    this.logger[level](refusal === null ? 'task run' : 'task run refused', {
      trackerTaskId,
      ownerId,
      ledBy: task.ledBy,
      runId,
      dueAt: term.dueAt.toISOString(),
      missed: term.missed,
      nextRunAt: term.nextRunAt?.toISOString() ?? null,
      agentId: task.agentId,
      instructionLength: task.instruction.length,
      conversationId,
      opened,
      refusal,
      paused,
      ownerActive,
      noticed,
      durationMs: Date.now() - term.startedAt,
      ...(error === undefined ? {} : { error }),
    });
  }

  /**
   * Where the run writes: an activity — to the owner's conversation with the assistant; a task — to its conversation
   * while the owner can open it, else to a new one, but a conversation the user chose is never replaced.
   */
  private async destinationOf(
    task: TrackerTaskRow,
    owner: IdentityUserRow,
    { dueAt, timeZone }: { readonly dueAt: Date; readonly timeZone: string },
  ): Promise<Destination> {
    if (task.ledBy === 'assistant') {
      return { conversationId: owner.assistantThreadId, title: null };
    }
    if (task.newChatPerRun) {
      return {
        conversationId: randomUUID(),
        title: dayTitle(task.title, dueAt, {
          timeZone,
          language: owner.language,
        }),
      };
    }
    if (task.conversationId !== null) {
      const row = await this.tasks.findListed(task.id, task.ownerId);
      if (row?.conversationOpen === true) {
        return { conversationId: task.conversationId, title: null };
      }
      if (row?.conversationOwn !== true) return { conversationId: null };
    }

    return { conversationId: randomUUID(), title: task.title };
  }

  /**
   * Sends the instruction with the chip of the agent and the mark of the task, in a savepoint: a refusal or another
   * error after which the transaction goes on rolls back only the send's writes, and one that aborts the transaction is
   * thrown and rolls the claim back.
   */
  private async send(
    task: TrackerTaskRow,
    destination: Destination,
  ): Promise<RunResult> {
    if (destination.conversationId === null) {
      return refusedRun('conversation_closed');
    }

    const { conversationId, title } = destination;

    const sent = await inSavepoint(this.db, () =>
      this.chats.sendWithoutKey(
        conversationId,
        task.ownerId,
        {
          text: task.instruction,
          installationId: null,
          tools: chipOf(task.agentId),
        },
        {
          trackerTaskId: task.id,
          ...(title === null ? {} : { title }),
        },
      ),
    );

    return sent.ok
      ? { conversationId, opened: title !== null, refusal: null }
      : refusedRun(refusalOf(sent.error), sent.error);
  }
}
