import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import { Db } from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import { AgentsProviders } from '../model';
import {
  Sessions,
  type AgentTaskInput,
  type RunStart,
  type SessionStart,
} from '../session';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  AgentsError,
  RECORD_LIBRARY,
  type AccessAudit,
  type AccessGate,
} from '../shared';

import type { RecordLibrary } from './record-library';
import {
  auditStartRefusal,
  resolveStart,
  type NamedStartResolution,
  type StartResolution,
  type StartSource,
} from './resolve-start';

/** An agent created outside a step: its task and its start. */
interface AgentCreation {
  readonly task: Omit<
    Parameters<TaskControl['create']>[0],
    'input' | 'ownerId'
  > & {
    readonly ownerId: string;
  };
  readonly start: SessionStart;
  /** The task's input; empty when absent. */
  readonly input?: AgentTaskInput;
  /** What the creator writes in the same transaction, after the agent's session. */
  readonly after?: (agentId: string) => Promise<void>;
}

/** What an agent starts on, and the log of the start once the agent exists. */
export interface StartedRun {
  readonly run: RunStart;
  done(agentId: string, rootId: string): void;
}

/** The start of an agent outside a step: what it runs on, then its task with its session. */
@Injectable()
export class AgentStarts {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TaskControl) private readonly tasks: Pick<TaskControl, 'create'>,
    @Inject(Sessions)
    private readonly sessions: Pick<Sessions, 'ensureSession'>,
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) private readonly access: AccessGate,
    /** `resolveStart` asks it whether the model of a start has a ready provider. */
    @Inject(AgentsProviders)
    private readonly providers: Pick<AgentsProviders, 'readyConnection'>,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
  }

  /**
   * Creates an agent: its task with its input (`TaskControl.create`), its session written from the start
   * (`Sessions.ensureSession`) and what `after` writes commit together — in the caller's transaction, or in one of
   * its own — so whoever sees the task sees the session. No object is made here: every step builds it anew
   * (`AgentFactory`). With an `exclusiveKey` another unfinished task holds, nothing is written and the answer is
   * `null`.
   */
  createAgent(
    creation: AgentCreation & { readonly task: { exclusiveKey?: undefined } },
  ): Promise<{ agentId: string }>;
  createAgent(creation: AgentCreation): Promise<{ agentId: string } | null>;
  createAgent({
    task,
    start,
    after,
    input = {},
  }: AgentCreation): Promise<{ agentId: string } | null> {
    return this.db.transaction(async () => {
      const taskId = await this.tasks.create({ ...task, input });
      if (taskId === null) return null;

      await this.sessions.ensureSession(
        { taskId, ownerId: task.ownerId, parentId: task.parentId ?? null },
        start,
      );

      await after?.(taskId);
      return { agentId: taskId };
    });
  }

  /**
   * What a start on behalf of the owner runs on by `resolveStart`, or its refusal; only a refusal of the access gate
   * writes an `access_denied` record. The caller logs the outcome.
   */
  async resolve(
    ownerId: string,
    source: StartSource,
    callerModel: string | null,
  ): Promise<StartResolution> {
    const resolution = await resolveStart(
      { ownerId, source, callerModel },
      {
        library: this.library,
        access: this.access,
        providers: this.providers,
      },
    );

    if (resolution.kind === 'refused') {
      await auditStartRefusal(this.audit, resolution);
    }

    return resolution;
  }

  /**
   * The version, name and model of a start by {@link resolve}, and the log of the start once its agent exists; a
   * refusal is logged and is `START_REFUSED` with its reason and model, and no agent is made.
   */
  async startRun(
    ownerId: string,
    source: StartSource,
    place: {
      readonly parentId: string | null;
      readonly callerModel: string | null;
    },
  ): Promise<StartedRun> {
    const startedAt = Date.now();
    const { parentId, callerModel } = place;
    const resolution = await this.resolve(ownerId, source, callerModel);

    const entry = {
      ownerId,
      parentId,
      source: source.kind,
      resolution,
      startedAt,
    };

    if (resolution.kind === 'refused') {
      this.logger.info(
        'agents start refused',
        startLogFields({
          ...entry,
          rootId: null,
          agentId: null,
          refusal: resolution.reason,
        }),
      );

      throw new AgentsError(
        'START_REFUSED',
        `A start from source ${source.kind} is refused: ${resolution.reason}`,
        {
          refusal: { reason: resolution.reason, model: resolution.model },
        },
      );
    }

    return {
      run: resolution.run,
      done: (agentId, rootId) =>
        this.logger.info(
          'agents start done',
          startLogFields({ ...entry, rootId, agentId, refusal: null }),
        ),
    };
  }
}

/** One start as the log gets it (Logging): no prompt and no record content. */
export interface StartLogEntry {
  readonly ownerId: string;
  readonly rootId: string | null;
  readonly parentId: string | null;
  /** The started agent; `null` when the start was refused. */
  readonly agentId: string | null;
  /** The kind of the start's source, `name` for a call by name; `null` when nothing was resolved. */
  readonly source: StartSource['kind'] | 'name' | null;
  /** The record the start named, when it named one by id. */
  readonly recordId?: string;
  /** The name a call gave. */
  readonly name?: string;
  /** The records chosen for the message a call by name answers; absent — none. */
  readonly chosenRecordIds?: readonly string[];
  /** What the start procedure answered; `null` when it was not asked. */
  readonly resolution: NamedStartResolution | null;
  /** The refusal of the start, when it was refused. */
  readonly refusal: string | null;
  readonly startedAt: number;
}

/**
 * The fields of the `agents start done` or `agents start refused` record: the record, its version and the
 * subagent (Logging).
 */
export function startLogFields(entry: StartLogEntry): Record<string, unknown> {
  const run =
    entry.resolution?.kind === 'started' || entry.resolution?.kind === 'cli'
      ? entry.resolution.run
      : null;

  return {
    ownerId: entry.ownerId,
    rootId: entry.rootId,
    parentId: entry.parentId,
    agentId: entry.agentId,
    source: entry.source,
    recordId: run?.version.agentId ?? entry.recordId ?? null,
    name: run?.name ?? entry.name ?? null,
    chosenRecordIds: entry.chosenRecordIds ?? [],
    versionId: run?.version.id ?? null,
    version: run?.version.number ?? null,
    subagent: run?.subagent ?? null,
    model: run?.model ?? null,
    outcome: entry.refusal ?? 'started',
    refusedModel:
      entry.resolution?.kind === 'refused' ? entry.resolution.model : null,
    durationMs: Date.now() - entry.startedAt,
  };
}
