import type { Logger } from '@overture-os/common';
import {
  ASSISTANT_BUILTIN_KEY,
  ASSISTANT_TASK_TYPE,
  CHAT_BUILTIN_KEY,
  CHAT_TASK_TYPE,
  CLI_AGENT_TASK_TYPE,
  THREAD_TITLE_MAX_LENGTH,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  MessagesRepository,
} from '@overture-os/db';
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
import { latestComputer } from '../apps/call-address';
import type { RecordLibrary } from '../start/record-library';
import { cliRun, newCli } from '../start/cli-start';
import type { StartSource } from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { History } from '../session/history';
import {
  type AgentTaskInput,
  agentTaskInputOf,
  descriptionOf,
  type Session,
  Sessions,
  type SessionStart,
} from '../session/sessions';
import { childTypeOf, startLogFields } from '../tools/agents/start-child';
import { trainingIdOf } from '../training/training-tree';
import type { AgentRef, CliStartRequest, StartRequest } from './agent-sessions';
import {
  type AgentCreationDeps,
  agentNotFound,
  agentTask,
  asAgent,
  createAgent,
  type StartedRun,
  startRun,
  type StartRunDeps,
} from './operation-support';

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
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<MessagesRepository, 'lastSentFrom'>,
    /** `resolveStart` asks it for the agent of a start or a restart; a restart reads the restarted version. */
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(AgentsProviders)
    providers: Pick<AgentsProviders, 'readyConnection'>,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.sessions' });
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
   * Starts a conversation's root — a chat or the owner's assistant, on the user's choice of model and level when the first message
   * carries one (turn-context KD-2). A schedule's start carries its mark, which goes to the root's `task`
   * entry, and the title, written in the transaction that creates the root (schedules KD-5, KD-6). A tracker
   * delegation's start puts its mark into the root's task input (task-tracker KD-4).
   */
  async start({
    agentId,
    ownerId,
    assistant,
    prompt,
    description,
    tools,
    schedule,
    files,
    mentions,
    screen,
    installationId,
    title,
    trackerTask,
    choice,
    projectId,
  }: StartRequest): Promise<{ agentId: string }> {
    const { type, builtinKey } = assistant
      ? { type: ASSISTANT_TASK_TYPE, builtinKey: ASSISTANT_BUILTIN_KEY }
      : { type: CHAT_TASK_TYPE, builtinKey: CHAT_BUILTIN_KEY };
    const started = await startRun(
      this.starting,
      ownerId,
      {
        kind: 'builtin',
        builtinKey,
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
        installationId,
        ...(choice === undefined ? {} : { reasoning: choice.reasoning }),
        ...(tools === undefined ? {} : { tools }),
        ...(schedule === undefined ? {} : { schedule }),
        ...(files === undefined ? {} : { files }),
        ...(mentions === undefined ? {} : { mentions }),
        ...(screen === undefined ? {} : { screen }),
        ...(projectId === undefined ? {} : { projectId }),
      },
      {
        type,
        ...(agentId === undefined ? {} : { agentId }),
        ...(trackerTask === undefined ? {} : { input: { trackerTask } }),
        ...(title === undefined
          ? {}
          : { after: (rootId) => this.writeTitle(rootId, ownerId, title) }),
      },
    );
    started.done(created.agentId, created.agentId);
    return created;
  }

  /**
   * Starts a conversation with a CLI on the user's computer: its root runs on the version of the CLI's agent the caller
   * found and asks for no model of the platform; its title is there from the start.
   */
  async startCli({
    agentId,
    versionId,
    name,
    executor,
    ownerId,
    prompt,
    title,
    installationId,
    choice,
    ...message
  }: CliStartRequest): Promise<{ agentId: string }> {
    const version = await this.library.version(versionId);
    const created = await this.createRoot(
      ownerId,
      {
        ...message,
        run: cliRun(version, name, executor),
        prompt,
        description: descriptionOf(prompt),
        installationId,
        reasoning: 'off',
        cli: newCli({ installationId, placeId: agentId }, choice),
      },
      {
        agentId,
        type: CLI_AGENT_TASK_TYPE,
        after: (rootId) => this.writeTitle(rootId, ownerId, title),
      },
    );
    this.logger.info('cli conversation started', {
      ownerId,
      rootId: agentId,
      executor,
      versionId,
      installationId,
    });
    return created;
  }

  private async writeTitle(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<void> {
    await this.sessionRows.titleRootIfEmpty(
      rootId,
      ownerId,
      title.slice(0, THREAD_TITLE_MAX_LENGTH),
    );
  }

  async restart({ agentId, ownerId }: AgentRef): Promise<{ agentId: string }> {
    const task = await agentTask(this.tasks, agentId, ownerId);
    // Nothing of a training is restarted (self-learning design-training.md KD-3, place 5).
    if ((await trainingIdOf(this.tasks, task)) !== null)
      throw agentNotFound(agentId);
    if (task.type === CLI_AGENT_TASK_TYPE && task.parentId === null)
      throw new AgentsError(
        'RETRY_NOT_AVAILABLE',
        `The conversation ${agentId} with a CLI is not restarted`,
      );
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
    const started =
      session.cli === null
        ? await startRun(
            this.starting,
            ownerId,
            restartSource(restarted, session),
            {
              parentId: task.parentId,
              callerModel: await this.parentModel(task.parentId),
            },
          )
        : this.sameCliRun(ownerId, task.parentId, restarted);
    // A restarted child keeps the call that started the agent it replaces; its task keeps its files,
    // its mentions with their snapshots and what the user had open.
    const assignment = await this.history.task(agentId);
    const restartStart: SessionStart = {
      run: started.run,
      description: session.description,
      prompt: assignment.text,
      // The assignment is the same, so it stays with the computer the finished agent worked on.
      installationId: latestComputer(
        await this.messageRows.lastSentFrom(
          agentId,
          task.finishedAt ?? undefined,
        ),
      ),
      files: assignment.files,
      mentions: assignment.mentions,
      ...(assignment.context === null
        ? {}
        : { screen: assignment.context.screen }),
      ...(session.startCallId === null
        ? {}
        : { startCallId: session.startCallId }),
      // The same computer, folder and choice; the CLI starts a new session for the new conversation.
      ...(session.cli === null
        ? {}
        : { cli: newCli(session.cli, session.cli) }),
    };
    const created =
      task.parentId === null
        ? await this.createRoot(ownerId, restartStart, { type: CHAT_TASK_TYPE })
        : await this.createChild(
            ownerId,
            task.parentId,
            restartStart,
            // What the parent bound the child to (read-only mode, answer fields) binds its replacement too. The user
            // restarts it himself, so it has no schedule's permission.
            { ...agentTaskInputOf(task.input), scheduleId: undefined },
          );
    started.done(created.agentId, task.rootId);
    return created;
  }

  /** The run of a restarted agent in a CLI: the same version, with no model of the platform to check. */
  private sameCliRun(
    ownerId: string,
    parentId: string | null,
    run: RunStart,
  ): StartedRun {
    const startedAt = Date.now();
    return {
      run,
      done: (agentId, rootId) =>
        this.logger.info(
          'agents start done',
          startLogFields({
            ownerId,
            rootId,
            parentId,
            agentId,
            source: 'restart',
            resolution: { kind: 'cli', run },
            refusal: null,
            startedAt,
          }),
        ),
    };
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
   * Creates a root of the task type `type`: of two starts with one `agentId` the second waits for the first and is `TASK_EXISTS`;
   * `after` writes in the same transaction.
   */
  private createRoot(
    ownerId: string,
    start: SessionStart,
    options: {
      readonly type: string;
      readonly agentId?: string;
      readonly input?: AgentTaskInput;
      readonly after?: (rootId: string) => Promise<void>;
    },
  ): Promise<{ agentId: string }> {
    const { type, agentId, input, after } = options;
    return createAgent(this.creation, {
      task: {
        type,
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
    input: AgentTaskInput,
  ): Promise<{ agentId: string }> {
    return asAgent(
      createAgent(this.creation, {
        task: { type: childTypeOf(start.run), ownerId, parentId },
        start,
        input,
      }),
    );
  }
}
