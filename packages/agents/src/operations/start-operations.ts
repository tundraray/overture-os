import type { Logger } from '@overture-os/common';
import {
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  THREAD_TITLE_MAX_LENGTH,
} from '@overture-os/contracts';
import { ConversationsRepository, Db } from '@overture-os/db';
import { isFinished, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { AgentsError } from '../errors';
import { AgentsProviders } from '../model/providers/provider-registry';
import type { RecordLibrary } from '../start/record-library';
import type { StartSource } from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { History } from '../session/history';
import {
  type AgentTaskInput,
  type Session,
  Sessions,
  type SessionStart,
} from '../session/sessions';
import { childTypeOf } from '../tools/agents/start-child';
import { inTrainingTree } from '../training/training-tree';
import type { AgentRef, StartRequest } from './agent-sessions';
import {
  type AgentCreationDeps,
  agentNotFound,
  agentTask,
  asAgent,
  createAgent,
  OPERATION_LOG,
  startRun,
  type StartRunDeps,
} from './operation-support';
import { createLogged } from '../logged-run';

/**
 * Where a restart takes its version (data-model design-agents.md): an
 * agent or a root starts anew on the active version of the same agent, as the owner sees it now, under the
 * restarted conversation's name; a subagent and a forked child restart on the version, name and model of the
 * restarted conversation. A forked root starts anew like any root.
 */
function restartSource(run: RunStart, session: Session): StartSource {
  if (
    run.subagent !== null ||
    (session.parentId !== null && session.forkedThroughSeq !== null)
  ) {
    return { kind: 'restart', run };
  }
  return {
    kind: 'record',
    recordId: run.version.agentId,
    expected: run.version.kind,
    name: run.name,
  };
}

/**
 * The operations that make an agent: the start of a conversation's root and the restart of a finished agent. The
 * fork of a conversation and the import of an export file are `ConversationOperations`.
 */
@Injectable()
export class StartOperations {
  private readonly logger: Logger;
  private readonly logged: ReturnType<typeof createLogged>;
  private readonly creation: AgentCreationDeps;
  private readonly starting: StartRunDeps;

  constructor(
    @Inject(Db) db: Db,
    @Inject(Sessions) private readonly sessions: Sessions,
    /** A restart repeats the assignment of the restarted session's `task` entry (KD-6). */
    @Inject(History) private readonly history: History,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'create' | 'get' | 'listTree'>,
    @Inject(ConversationsRepository)
    private readonly sessionRows: ConversationsRepository,
    /** `resolveStart` asks it for the agent of a start or a restart; a restart reads the restarted version. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(AgentsProviders) providers: Pick<AgentsProviders, 'connection'>,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
    this.logged = createLogged(this.logger, OPERATION_LOG);
    this.creation = { db, tasks, sessions };
    this.starting = {
      library: this.library,
      access,
      providers,
      audit,
      logger: this.logger,
    };
  }

  /**
   * Starts a conversation's root — a chat, on the employee's choice of model and level when the first message
   * carries one (turn-context KD-2). A schedule's start carries its mark, which goes to the root's `task`
   * entry, and the title, written in the transaction that creates the root (schedules KD-5, KD-6). A tracker
   * delegation's start puts its mark into the root's task input (task-tracker KD-4).
   */
  start({
    agentId,
    ownerId,
    prompt,
    description,
    record,
    schedule,
    plan,
    files,
    mentions,
    title,
    trackerTask,
    choice,
  }: StartRequest): Promise<{ agentId: string }> {
    return this.logged(
      'start',
      {
        agentId: agentId ?? null,
        ownerId,
        recordId: record?.id ?? null,
        scheduleId: schedule?.scheduleId ?? null,
        trackerTask: trackerTask ?? false,
        chosenModel: choice?.model ?? null,
        reasoning: choice?.reasoning ?? null,
        plan: plan ?? false,
        fileIds: files?.map((file) => file.id) ?? [],
        mentions: mentions?.length ?? 0,
      },
      async () => {
        const started = await startRun(
          this.starting,
          ownerId,
          {
            kind: 'builtin',
            builtinKey: CHAT_BUILTIN_KEY,
            ...(choice === undefined ? {} : { model: choice.model }),
          },
          { parentId: null, callerModel: null },
        );
        const created = await this.createRoot(
          ownerId,
          {
            run: started.run,
            prompt,
            description,
            ...(choice === undefined ? {} : { reasoning: choice.reasoning }),
            ...(record === undefined ? {} : { record }),
            ...(schedule === undefined ? {} : { schedule }),
            ...(plan === undefined ? {} : { plan }),
            ...(files === undefined ? {} : { files }),
            ...(mentions === undefined ? {} : { mentions }),
          },
          {
            ...(agentId === undefined ? {} : { agentId }),
            ...(trackerTask === undefined ? {} : { input: { trackerTask } }),
            ...(title === undefined
              ? {}
              : {
                  after: async (rootId: string) => {
                    await this.sessionRows.titleRootIfEmpty(
                      rootId,
                      ownerId,
                      title.slice(0, THREAD_TITLE_MAX_LENGTH),
                    );
                  },
                }),
          },
        );
        started.done(created.agentId, created.agentId);
        return created;
      },
      ({ agentId }) => ({ agentId }),
    );
  }

  restart({ agentId, ownerId }: AgentRef): Promise<{ agentId: string }> {
    return this.logged(
      'restart',
      { agentId, ownerId },
      async () => {
        const task = await agentTask(this.tasks, agentId, ownerId);
        // A training tree is not resumed (self-learning design-training.md KD-3, place 5).
        if (await inTrainingTree(this.tasks, task))
          throw agentNotFound(agentId);
        if (!isFinished(task.status)) {
          throw new AgentsError(
            'NOT_FINISHED',
            `Agent ${agentId} is ${task.status}, not finished`,
          );
        }
        const session = await this.sessions.get(agentId);
        if (session === undefined)
          throw new Error(`Finished agent ${agentId} has no session`);
        const restarted: RunStart = {
          version: await this.library.version(session.versionId),
          name: session.name,
          subagent: session.origin.subagent,
          model: session.model,
        };
        // AC-09.2: the same assignment and parent; the version by the start table, the model by the chain
        // with the same parent (KD-3). The history starts anew, and a restarted fork does not inherit its parent's.
        const started = await startRun(
          this.starting,
          ownerId,
          restartSource(restarted, session),
          {
            parentId: task.parentId,
            callerModel: await this.parentModel(task.parentId),
          },
        );
        // A restarted child keeps the call that started the agent it replaces; its task keeps its files (DC-12)
        // and its mentions with their snapshots (composer-context Invariant 3).
        const assignment = await this.history.task(agentId);
        const restartStart: SessionStart = {
          run: started.run,
          description: session.description,
          prompt: assignment.text,
          files: assignment.files,
          mentions: assignment.mentions,
          ...(session.startCallId === null
            ? {}
            : { startCallId: session.startCallId }),
        };
        const created =
          task.parentId === null
            ? await this.createRoot(ownerId, restartStart)
            : await this.createChild(ownerId, task.parentId, restartStart);
        started.done(created.agentId, task.rootId);
        return created;
      },
      (restarted) => ({ restartedAs: restarted.agentId }),
    );
  }

  /** The model of the parent's conversation, the second link of the chain (KD-3); `null` for a root. */
  private async parentModel(parentId: string | null): Promise<string | null> {
    if (parentId === null) return null;
    const parent = await this.sessions.get(parentId);
    if (parent === undefined)
      throw new Error(`Parent agent ${parentId} has no session`);
    return parent.model;
  }

  /**
   * Creates a root — a chat: of two starts with one `agentId` the second waits for the first and is `TASK_EXISTS`;
   * `after` writes in the same transaction.
   */
  private createRoot(
    ownerId: string,
    start: SessionStart,
    options: {
      readonly agentId?: string;
      readonly input?: AgentTaskInput;
      readonly after?: (rootId: string) => Promise<void>;
    } = {},
  ): Promise<{ agentId: string }> {
    const { agentId, input, after } = options;
    return createAgent(this.creation, {
      task: {
        type: CHAT_TASK_TYPE,
        ownerId,
        ...(agentId === undefined ? {} : { taskId: agentId }),
      },
      start,
      ...(input === undefined ? {} : { input }),
      ...(after === undefined ? {} : { after }),
    });
  }

  /** Creates an agent of its run's type in the place of a finished one under its parent. */
  private createChild(
    ownerId: string,
    parentId: string,
    start: SessionStart,
  ): Promise<{ agentId: string }> {
    return asAgent(
      createAgent(this.creation, {
        task: { type: childTypeOf(start.run), ownerId, parentId },
        start,
      }),
    );
  }
}
