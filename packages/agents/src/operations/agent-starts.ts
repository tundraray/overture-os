import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import { Db } from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { AgentsError } from '../errors';
import { AgentsProviders } from '../model/providers/provider-registry';
import {
  Sessions,
  type AgentTaskInput,
  type SessionStart,
} from '../session/sessions';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartResolution,
  type StartSource,
} from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { startLogFields } from '../tools/agents/start-child';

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
    if (resolution.kind === 'refused')
      await auditStartRefusal(this.audit, resolution);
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
