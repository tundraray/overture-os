import {
  CHAT_TASK_TYPE,
  type CliExecutor,
  CliExecutorSchema,
  type FileSummary,
  type Mention,
  type MessageContext,
  type MessageTool,
  type ModelChoice,
  type NotificationLevel,
  NotificationLevelSchema,
  type RunOrigin,
  type ReasoningLevel,
  ReasoningLevelSchema,
  recommendedReasoningLevel,
  type ScheduleMark,
  StartableKindSchema,
} from '@overture-os/contracts';
import {
  type ConversationCli,
  type ConversationRow,
  ConversationsRepository,
  type RootConversationRow,
  type SessionPatch,
} from '@overture-os/db';
import { CLOCK, type Clock } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import { ACCESS_GATE } from '../agents.tokens';
import type { RunStart } from '../start/run-definition';

/** A field of the answer a `task` call asks its subagent for (deep-agents/design-task.md KD-7). */
export const AnswerFieldSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe('The key of the field in the JSON answer'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('What the field holds'),
});

/**
 * The input of an agent task (data-model design-runtime.md, KD-8): only what the conversation does not hold —
 * for a subagent a `task` call started, the fields its answer must have. The version, the name, the team
 * member, the model, the description, the fork point and the start call live on the conversation's row; the
 * assignment and the tools are its `task` entry. The row is written in the transaction that creates the task.
 */
export const AgentTaskInputSchema = z.object({
  answerFields: z.array(AnswerFieldSchema).optional(),
  /** Trusted execution mode of a procedure's semantic operation. */
  procedureReadOnly: z.literal(true).optional(),
  /** A trainer task that runs a test run, not a training (design-test-run.md, KD-1). */
  testRun: z.literal(true).optional(),
  /**
   * The schedule whose turn started this subagent: its permission holds here until the user writes in the root
   * conversation. A subagent started in the user's own turn never has it.
   */
  scheduleId: z.string().min(1).optional(),
  /**
   * A chat root a tracker delegation opened (task-tracker KD-4): its chat declares `tracker_report`. Set once at the
   * start and never removed; a fork and a restart start without it.
   */
  trackerTask: z.literal(true).optional(),
  /**
   * A nightly review root (daily-learning KD-4, KD-7): the runs of its list — the only runs its `read_run` reads —,
   * whether the administrator's button started it, and the start of the review it belongs to, for its log.
   */
  memoryReview: z
    .object({
      runs: z.array(z.uuid()).min(1),
      manual: z.boolean(),
      startedAt: z.iso.datetime(),
    })
    .optional(),
});
export type AgentTaskInput = z.infer<typeof AgentTaskInputSchema>;

/** The input of an agent task, parsed. */
export function agentTaskInputOf(input: unknown): AgentTaskInput {
  return AgentTaskInputSchema.parse(input);
}

/** The longest description made of a text, in characters. */
const DESCRIPTION_LENGTH = 80;

/** The start of a text, at most `maxLength` characters (code points, never half a pair); a cut one ends with an ellipsis. */
export function startOfText(text: string, maxLength: number): string {
  const characters = Array.from(text);
  return characters.length > maxLength
    ? `${characters.slice(0, maxLength - 1).join('')}…`
    : text;
}

/**
 * The description a text gives: its start. Of a root — of its first message;
 * of a card of the assistant — of what its turn began with.
 */
export function descriptionOf(text: string): string {
  return startOfText(text, DESCRIPTION_LENGTH);
}

/** The request of a start: what the conversation's row and its `task` entry are written from (KD-8). */
export interface SessionStart {
  /** The version, the run's name, the team member of a subagent run and the model the start chose. */
  readonly run: RunStart;
  readonly prompt: string;
  readonly description: string;
  /** Set on a fork: the parent's history up to this entry precedes the session's. */
  readonly forkedThroughSeq?: number;
  /** At a conversation's root, what the user chose for its first message; none when absent. */
  readonly tools?: readonly MessageTool[];
  /** At a conversation's root a schedule started, its mark (schedules KD-5). */
  readonly schedule?: ScheduleMark;
  /** The parent's tool call that started this child; absent on a root (data-model design-schema.md R3). */
  readonly startCallId?: string;
  /** A fork that keeps its source's first message: when that message was sent; otherwise the start's time. */
  readonly sentAt?: string;
  /** An imported conversation: the time of its first entry in the export file; otherwise now (history-organisation KD-6). */
  readonly firstEntryAt?: Date;
  /**
   * At a conversation's root, the reasoning level of its model (turn-context KD-2); absent — the model's
   * recommended level (model-catalogue runtime KD-3). A subagent takes its parent's level instead.
   */
  readonly reasoning?: ReasoningLevel;
  /** The files of the first message (conversation-files KD-2); none when absent. */
  readonly files?: readonly FileSummary[];
  /** The mentions of the first message with their snapshots (composer-context KD-1); none when absent. */
  readonly mentions?: readonly Mention[];
  /** At a conversation's root, what the user had open when he sent the first message; no context when absent. */
  readonly screen?: MessageContext['screen'];
  /** The computer the assignment came from, `null` — none; absent on an assignment an agent wrote. */
  readonly installationId?: string | null;
  /** At a conversation's root, the project it belongs to for good; outside projects when absent. */
  readonly projectId?: string;
  /** With a CLI: the computer, the folder and the choice it works with; absent — with a model. */
  readonly cli?: ConversationCli;
}

/** A `conversations` row: the run's name, parent, origin read through its version, and first-run mark. */
export interface Session {
  readonly taskId: string;
  /** `null` for a root session. */
  readonly parentId: string | null;
  readonly ownerId: string;
  /** The version the run is on: the one copy of its definition; only the assistant goes over to another at the start of a turn. */
  readonly versionId: string;
  /** The run's name, as its start gave it. */
  readonly name: string;
  /**
   * The agent the run's version is of (KD-6): its current name and owner, the version's number; a root
   * session carries the default agent `chat`.
   */
  readonly origin: RunOrigin;
  /** The owner had no earlier conversation with this agent; never set on a root session. */
  readonly firstRun: boolean;
  readonly description: string;
  /** The model and reasoning level the turn runs on (turn-context KD-2). */
  readonly model: string;
  readonly reasoning: ReasoningLevel;
  /** A root's saved choice for its next turn; `null` — none, and always on any other session. */
  readonly nextChoice: ModelChoice | null;
  /** The parent's tool call that started this session; `null` on a root. */
  readonly startCallId: string | null;
  /** Set on a fork: the parent's history up to this entry precedes this session's. */
  readonly forkedThroughSeq: number | null;
  readonly turns: number;
  readonly interrupted: boolean;
  readonly closed: boolean;
  readonly lastInputTokens: number | null;
  /** The last provider overflow has not ended in a model answer yet (runtime-fixes design-steps.md, KD-5). */
  readonly overflowed: boolean;
  /** What a conversation with a CLI keeps; `null` — with a model. */
  readonly cli: ConversationCli | null;
  readonly createdAt: Date;
}

/** A root session as its owner lists it: the conversation it is to the user. */
export interface RootSession {
  readonly rootId: string;
  readonly ownerId: string;
  /** Empty until a title is written. */
  readonly title: string;
  /** The owner set the title by hand: no generated title replaces it (read-marks). */
  readonly titleSetByHand: boolean;
  readonly createdAt: Date;
  /** The last change, in milliseconds: the key of the owner's list. */
  readonly updatedAt: Date;
  /** The type of the root's task: an ordinary chat, the assistant or a training. */
  readonly type: string;
  /** The root is a chat, which a fork may copy (create-and-test design-fork.md, KD-4). */
  readonly forkable: boolean;
  /**
   * The source of a fork and the last inherited entry; `title` is `null` for a deleted source; `threadId` and `title`
   * are `null` when the history came from an export file (history-organisation KD-6).
   */
  readonly forkedFrom: {
    readonly threadId: string | null;
    readonly title: string | null;
    readonly throughSeq: number;
  } | null;
  /** The live forks of this conversation. */
  readonly forkCount: number;
  /** The last entry of the root's history the owner has seen (improvements design-server.md, KD-7). */
  readonly seenThroughSeq: number;
  /** The conversation's own notification level; `null` — the owner's default (live-feed KD-7). */
  readonly notificationLevel: NotificationLevel | null;
  /** When it was pinned; `null` — not pinned (history-organisation KD-1). */
  readonly pinnedAt: Date | null;
  /** The owner's section of it; on an archived one — the section it returns to. */
  readonly sectionId: string | null;
  /** When it was archived; `null` — not in the archive. */
  readonly archivedAt: Date | null;
  /** The project it belongs to; `null` — outside projects. */
  readonly projectId: string | null;
  /** The CLI it is with; `null` — with a model. */
  readonly executor: CliExecutor | null;
}

/** Reads a root's row as a root session; a row without a title or a list time is not a root's. */
export function toRootSession(row: RootConversationRow): RootSession {
  if (row.title === null || row.updatedAt === null) {
    throw new Error(`Session ${row.rootId} is not a root session`);
  }
  return {
    rootId: row.rootId,
    ownerId: row.ownerId,
    title: row.title,
    titleSetByHand: row.titleSetByHand,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    type: row.type,
    forkable: row.type === CHAT_TASK_TYPE,
    forkedFrom:
      row.forkedThroughSeq === null
        ? null
        : {
            threadId: row.forkedFromId,
            title: row.forkedFromTitle,
            throughSeq: row.forkedThroughSeq,
          },
    forkCount: row.forkCount,
    seenThroughSeq: row.seenThroughSeq,
    notificationLevel: NotificationLevelSchema.nullable().parse(
      row.notificationLevel,
    ),
    pinnedAt: row.pinnedAt,
    sectionId: row.sectionId,
    archivedAt: row.archivedAt,
    projectId: row.projectId,
    executor: CliExecutorSchema.nullable().parse(row.executor),
  };
}

/** The task a session is written for: its owner and parent are copied into the row. */
export interface SessionTask {
  readonly taskId: string;
  readonly ownerId: string;
  /** `null` for a root. */
  readonly parentId: string | null;
}

function originOf(row: ConversationRow): RunOrigin {
  return {
    recordId: row.agentId,
    kind: StartableKindSchema.parse(row.agentKind),
    version: row.versionNumber,
    name: row.agentName,
    author:
      row.agentOwnerId === null
        ? null
        : { id: row.agentOwnerId, name: z.string().parse(row.agentOwnerName) },
    builtinKey: row.builtinKey,
    subagent: row.subagent,
  };
}

function toSession(row: ConversationRow): Session {
  return {
    taskId: row.id,
    parentId: row.parentId,
    ownerId: row.ownerId,
    versionId: row.agentVersionId,
    name: row.name,
    origin: originOf(row),
    firstRun: row.firstRun,
    description: row.description,
    model: row.model,
    reasoning: ReasoningLevelSchema.parse(row.reasoning),
    nextChoice:
      row.nextModel === null || row.nextReasoning === null
        ? null
        : {
            model: row.nextModel,
            reasoning: ReasoningLevelSchema.parse(row.nextReasoning),
          },
    startCallId: row.startCallId,
    forkedThroughSeq: row.forkedThroughSeq,
    turns: row.turns,
    interrupted: row.interrupted,
    closed: row.closed,
    lastInputTokens: row.lastInputTokens,
    overflowed: row.overflowed,
    cli: row.cli,
    createdAt: row.createdAt,
  };
}

/** Where a fork's history comes from and the entry it is read through (create-and-test KD-3, read-marks). */
export interface ForkMark {
  /** Absent for a history loaded from an export file (history-organisation KD-6). */
  readonly forkedFromId?: string;
  readonly forkedThroughSeq: number;
  readonly seenThroughSeq: number;
  /** The source's input size, for a fork that copied the history; absent for one that copied nothing. */
  readonly lastInputTokens?: number | null;
}

/**
 * The sessions of agents as the package makes and reads them, over the queries of
 * `ConversationsRepository`, inside the caller's transaction: a row is made from the task input and
 * read back as a `Session`. Every other read and write of `conversations` goes to the repository
 * directly.
 */
@Injectable()
export class Sessions {
  constructor(
    @Inject(ConversationsRepository)
    private readonly rows: ConversationsRepository,
    @Inject(CLOCK) private readonly clock: Pick<Clock, 'now'>,
    @Inject(ACCESS_GATE) private readonly access: Pick<AccessGate, 'model'>,
  ) {}

  /**
   * Creates the session and its `task` entry with `seq` 1 unless the session exists (plan Notes 11): every
   * starter calls it in the transaction that creates the task (KD-8); `ON CONFLICT DO NOTHING` keeps a repeat
   * of that transaction safe. The version, the name, the team member and the model come from the start, the
   * reasoning level from `startLevel`, the parent and the root from the task; `first_run` is set when the owner had no earlier conversation with the
   * version's agent. A root session starts with an empty title and its list time. The root's `task` entry is sent
   * at the start's time; a subagent's has no send time (turn-context KD-1).
   */
  async ensureSession(task: SessionTask, start: SessionStart): Promise<void> {
    const { taskId, ownerId } = task;
    const { run } = start;
    const root = task.parentId === null;
    const firstRun = root
      ? false
      : !(await this.rows.ranBefore(ownerId, run.version.agentId, taskId));
    await this.rows.create(
      {
        id: taskId,
        parentId: task.parentId,
        ownerId,
        startCallId: start.startCallId ?? null,
        name: run.name,
        description: start.description,
        model: run.model,
        reasoning: await this.startLevel(task, start),
        agentVersionId: run.version.id,
        subagent: run.subagent,
        firstRun,
        forkedThroughSeq: start.forkedThroughSeq ?? null,
        projectId: start.projectId ?? null,
        cli: start.cli ?? null,
      },
      // The tools of a conversation's first message stay on the root's task (plan Notes 9a).
      {
        text: start.prompt,
        tools: [...(start.tools ?? [])],
        schedule: start.schedule ?? null,
        sentAt: root ? (start.sentAt ?? this.clock.now().toISOString()) : null,
        files: [...(start.files ?? [])],
        mentions: [...(start.mentions ?? [])],
        context:
          start.screen === undefined
            ? null
            : {
                projectId: start.projectId ?? null,
                threadId: taskId,
                screen: start.screen,
              },
        ...(start.installationId === undefined
          ? {}
          : { installationId: start.installationId }),
      },
      start.firstEntryAt,
    );
  }

  /**
   * The level a session starts on (model-catalogue runtime KD-3): a subagent's is its parent's stored level; a
   * root's is the start's level, else the recommended level of its model's verdict, `off` on a refusal (the
   * step ends on that refusal anyway). The verdict is read in the caller's transaction.
   */
  private async startLevel(
    task: SessionTask,
    start: SessionStart,
  ): Promise<ReasoningLevel> {
    if (task.parentId !== null) {
      const parent = await this.rows.find(task.parentId);
      if (parent === undefined)
        throw new Error(
          `Session ${task.taskId} has no parent ${task.parentId}`,
        );
      return ReasoningLevelSchema.parse(parent.reasoning);
    }
    if (start.reasoning !== undefined) return start.reasoning;
    const verdict = await this.access.model(
      task.ownerId,
      start.run.model,
      task.ownerId,
    );
    return verdict.kind === 'allowed'
      ? recommendedReasoningLevel(verdict.reasoningLevels)
      : ReasoningLevelSchema.enum.off;
  }

  /** The session of the agent; `undefined` when it has none yet. */
  async get(taskId: string): Promise<Session | undefined> {
    const row = await this.rows.find(taskId);
    return row === undefined ? undefined : toSession(row);
  }

  /** The sessions of the given agents by task id; an agent without a session is absent. */
  async getMany(taskIds: readonly string[]): Promise<Map<string, Session>> {
    const rows = await this.rows.findMany(taskIds);
    return new Map(rows.map((row) => [row.id, toSession(row)]));
  }

  // The named transitions of the session row; a patch a step built itself is written to the repository as built.

  /** An `interrupt` and no other message: marked "interrupted", the turn counter reset (KD-3). */
  interrupted(taskId: string, prelude: SessionPatch): Promise<void> {
    return this.rows.update(taskId, {
      ...prelude,
      interrupted: true,
      turns: 0,
    });
  }

  /** The agent failed (DC-1): closed, the turn counter reset, the overflow mark cleared. */
  failed(taskId: string, patch: SessionPatch): Promise<void> {
    return this.rows.update(taskId, {
      ...patch,
      turns: 0,
      closed: true,
      overflowed: false,
    });
  }

  /** A provider overflow (runtime-fixes KD-5): the overflow mark set, by which the next step compacts. */
  overflowed(taskId: string, patch: SessionPatch): Promise<void> {
    return this.rows.update(taskId, { ...patch, overflowed: true });
  }

  /**
   * The step's debt written before the model call (runtime-fixes KD-1): the prelude's fields, a start of the requests
   * just built and the turn counter.
   */
  turnPrepared(
    taskId: string,
    base: SessionPatch,
    turns: number,
  ): Promise<void> {
    return this.rows.update(taskId, { ...base, turns });
  }

  /**
   * A compaction written (context-compaction KD-7): no input size until the next call, the overflow mark cleared, the
   * start of the requests cleared, so the next model step builds it from the state then.
   */
  compacted(
    taskId: string,
    prelude: SessionPatch | undefined,
    turns: number,
  ): Promise<void> {
    return this.rows.update(taskId, {
      ...prelude,
      turns,
      lastInputTokens: null,
      requestStart: null,
      overflowed: false,
    });
  }

  /** A summary not taken (context-compaction KD-7): `last_input_tokens` stays, the overflow mark is cleared. */
  compactionFailed(taskId: string, patch: SessionPatch): Promise<void> {
    return this.rows.update(taskId, { ...patch, overflowed: false });
  }

  /** The fork's mark. */
  forkMarked(taskId: string, mark: ForkMark): Promise<void> {
    return this.rows.update(taskId, { ...mark });
  }

  /** A copy of the source's hand mark of the title (read-marks): a title typed by hand stays protected. */
  titleMarkCopied(taskId: string, titleSetByHand: boolean): Promise<void> {
    return this.rows.update(taskId, { titleSetByHand });
  }
}
