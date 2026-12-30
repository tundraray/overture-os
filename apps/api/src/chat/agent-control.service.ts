import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  agentTask,
  asAgent,
  ConversationFiles,
  McpApps,
  type McpAppAnswer,
  type McpAppScope,
  mcpToolName,
  ShownMessages,
  ViewOperations,
  ConversationOperations,
  ControlOperations,
  StartOperations,
  type AgentView as AgentsAgentView,
} from '@overture-os/agents';
import {
  HISTORY_PAGE_SIZE,
  type ActionUnavailableError,
  type AgentPageView,
  type AnswersInvalidError,
  type AwaitingCount,
  type DecisionRequest,
  type DecisionResponse,
  type DeepAgentRunView,
  type HistoryEntry,
  type HistoryQuery,
  type InheritedHistory,
  type InterruptResponse,
  type McpAppRequest,
  type McpAppResource,
  type McpAppResponse,
  type RestartResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type AgentTasksView,
  type SpendResponse,
  type StopResponse,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  DelayedMessagesRepository,
  RuntimeTasksRepository,
  SendKeysRepository,
  TrainingsRepository,
} from '@overture-os/db';
import {
  Inbox,
  monthOf,
  QUESTION_TASK_TYPE,
  RuntimeError,
  type Task,
  TaskControl,
  TokenLedger,
} from '@overture-os/runtime';
import { mcpAnswer, mcpAppToolResult } from '../agents/mcp.errors';
import { apiError, httpError, httpErrorWith } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { CliAccessService } from './cli/cli-access.service';
import { shownDelayed } from './delayed/delayed-message';
import {
  nextAfterSeqOf,
  toAgentTree,
  toAgentView,
  toConfirmation,
  toHistoryEntry,
  toDeepAgentRunView,
  shownPending,
  toPending,
  testRunSummaryOf,
  toWindowFields,
} from './threads/conversation-view';
import { TrainingService } from '../training/training.service';

const agentNotFound = () => httpError('AGENT_NOT_FOUND');

/**
 * The agent routes, decisions and spend. Each route reads the task by its owner and the root of its tree as the owner's conversation; an agent page
 * refuses a conversation's root: for the web the root is not an agent. A malformed, missing or foreign id and one in a
 * conversation closed to the owner answer as a missing one. Agents and the conversations — their root sessions — are
 * reached only through `agents` and `runtime`.
 */
@Injectable()
export class AgentControlService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    @Inject(ViewOperations) private readonly views: ViewOperations,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ControlOperations) private readonly control: ControlOperations,
    @Inject(StartOperations) private readonly starts: StartOperations,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(ShownMessages) private readonly shownMessages: ShownMessages,
    @Inject(TokenLedger) private readonly ledger: TokenLedger,
    @Inject(SendKeysRepository) private readonly sendKeys: SendKeysRepository,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    /** The training of an agent for its page and its closing reason (trainer-continue KD-1). */
    private readonly training: TrainingService,
    private readonly trainings: TrainingsRepository,
    private readonly cliAccess: CliAccessService,
    @Inject(ConversationFiles)
    private readonly files: Pick<ConversationFiles, 'ownSummaries'>,
    @Inject(DelayedMessagesRepository)
    private readonly delayedRows: DelayedMessagesRepository,
    /** The bridge of MCP App widgets (chat-forms KD-5, KD-6). */
    @Inject(McpApps) private readonly mcpApps: McpApps,
    @Inject(TaskControl)
    private readonly taskControl: Pick<TaskControl, 'get'>,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.agent-control' });
  }

  /** NV-01: open decision requests across all the owner's conversations. */
  async awaiting(ownerId: string): Promise<AwaitingCount> {
    const roots = await this.conversations.roots(ownerId);
    const open = await this.taskRows.listWaitingOfType(
      ownerId,
      QUESTION_TASK_TYPE,
      roots.map(({ rootId }) => rootId),
    );
    return { count: open.length };
  }

  /** `AgentPageView`: the agent with its conversation, a window of its history (live-feed KD-5), its queue, own requests, subtree and background scripts. */
  async history(
    requestedAgentId: string,
    ownerId: string,
    query: HistoryQuery,
    installationId: string | null,
  ): Promise<AgentPageView> {
    const task = await this.seenAgentTask(requestedAgentId, ownerId);
    if (task.parentId === null) throw agentNotFound();
    const agentId = task.taskId;
    const [
      { agents: views, confirmations, scripts },
      window,
      messages,
      training,
      conversation,
      delayed,
    ] = await Promise.all([
      this.views.historyTree({
        agentId,
        rootId: task.rootId,
        ownerId,
        installationId,
      }),
      this.views.window({
        agentId,
        ownerId,
        ...query,
        limit: HISTORY_PAGE_SIZE,
      }),
      this.inbox.listPending(agentId, ownerId),
      this.training.ofAgent(agentId, ownerId),
      this.conversations.find(agentId),
      this.delayedRows.listOfConversation(agentId, ownerId),
    ]);
    const view = views.find((candidate) => candidate.agentId === agentId);
    if (view === undefined || conversation === undefined) throw agentNotFound();
    // design v1.2 (A-2): the parent's description, unless the parent is the conversation's root.
    const parent = views.find(
      (candidate) => candidate.agentId === view.parentId,
    );
    const parentDescription =
      parent === undefined || parent.parentId === null
        ? undefined
        : parent.description;
    return {
      agent: {
        ...toAgentView(view),
        threadId: task.rootId,
        ...(parentDescription === undefined ? {} : { parentDescription }),
      },
      ...toWindowFields(window, query),
      pending: await shownPending(
        this.shownMessages,
        ownerId,
        toPending(messages, views, scripts, confirmations),
      ),
      decisions: confirmations
        .filter((confirmation) => confirmation.agentId === agentId)
        .map((confirmation) => toConfirmation(confirmation, views)),
      children: toAgentTree(views, agentId),
      scripts,
      training: await this.training.conversationTraining(training, {
        agentId,
        run:
          training?.id === agentId && training.description !== null
            ? await testRunSummaryOf(
                this.views,
                this.training,
                training,
                ownerId,
              )
            : null,
        closedReason:
          training === undefined
            ? null
            : await this.training.closedReason(training),
      }),
      cli: await this.cliAccess.view(conversation, installationId),
      delayed: await shownDelayed(this.shownMessages, ownerId, delayed),
    };
  }

  /** AV-05: the fork parent's entries through `throughSeq`; empty for an agent that is not a fork. */
  async inherited(
    agentId: string,
    ownerId: string,
    afterSeq: number,
  ): Promise<InheritedHistory> {
    const { forkedFrom } = await this.agent(agentId, ownerId);
    if (forkedFrom === null) return { entries: [], nextAfterSeq: null };
    const page = await this.views.history({
      agentId: forkedFrom.agentId,
      ownerId,
      afterSeq,
      limit: HISTORY_PAGE_SIZE,
    });
    const entries: HistoryEntry[] = page
      .filter((entry) => entry.seq <= forkedFrom.throughSeq)
      .map(toHistoryEntry);
    const last = page.at(-1);
    // A full page that ends before the fork point has more to read; anything else is read through.
    const more =
      nextAfterSeqOf(page) !== null &&
      last !== undefined &&
      last.seq < forkedFrom.throughSeq;
    return { entries, nextAfterSeq: more ? last.seq : null };
  }

  /** A deep agent's run (`DeepAgentRunView`); any other agent is `RUN_NOT_FOUND` (from `agents`). */
  async run(agentId: string, ownerId: string): Promise<DeepAgentRunView> {
    await this.agent(agentId, ownerId);
    return toDeepAgentRunView(await this.views.run(agentId, ownerId));
  }

  /**
   * The task list of any of the owner's sessions, the conversation's root included, in number order; a
   * session without one has an empty list (deep-agents KD-5), and the subagents of its `task` calls (design-task.md).
   * A malformed, missing or foreign id is `AGENT_NOT_FOUND`.
   */
  async tasks(agentId: string, ownerId: string): Promise<AgentTasksView> {
    await this.seenAgentTask(agentId, ownerId);
    return this.views.taskList(agentId, ownerId);
  }

  /**
   * A message to the agent; to a finished agent it continues with its history. One transaction takes the send key
   * first (runtime-fixes design-send.md, KD-1, KD-2), then checks the agent and queues the message; a key this
   * user has already sent is a repeat: `messageId` null and nothing is queued.
   */
  async send(
    agentId: string,
    ownerId: string,
    { sendKey, ...message }: SendMessageRequest,
    installationId: string | null,
  ): Promise<SendMessageResponse> {
    const sent = await this.db.transaction(async () => {
      if (!(await this.sendKeys.claim(ownerId, sendKey))) return undefined;
      return this.sendWithoutKey(agentId, ownerId, {
        ...message,
        installationId,
      });
    });
    this.logger.info('agent send', {
      sendKey,
      ownerId,
      agentId,
      outcome: sent === undefined ? 'repeat' : 'new',
      fileIds: message.files ?? [],
    });
    return { messageId: sent?.messageId ?? null };
  }

  /**
   * A message to the agent in the caller's transaction; one a CLI leads takes it only while the CLI can work, with the
   * sender's own files and the choice it runs on from its next turn. An agent on a model takes text alone: `files` and
   * `cli` are 400 `VALIDATION_FAILED`.
   */
  async sendWithoutKey(
    agentId: string,
    ownerId: string,
    {
      text,
      files: fileIds,
      cli,
      installationId,
    }: Pick<SendMessageRequest, 'text' | 'files' | 'cli'> & {
      readonly installationId: string | null;
    },
  ): Promise<{ readonly messageId: string }> {
    await this.agent(agentId, ownerId);
    const withCli = (await this.conversations.find(agentId))?.cli != null;
    if (!withCli && (fileIds !== undefined || cli !== undefined))
      throw httpError('VALIDATION_FAILED');
    await this.cliAccess.check(agentId, installationId);
    const files = await this.files.ownSummaries(ownerId, fileIds ?? []);
    if (files === undefined) throw httpError('FILE_NOT_FOUND');
    if (cli !== undefined) await this.conversations.update(agentId, { cli });
    return this.control.send({ agentId, ownerId, text, files, installationId });
  }

  /** As the conversation's interrupt (FR-16). */
  async interrupt(
    agentId: string,
    ownerId: string,
  ): Promise<InterruptResponse> {
    await this.agent(agentId, ownerId);
    return { outcome: await this.control.interrupt({ agentId, ownerId }) };
  }

  /**
   * An agent, a background script by its id, or a training's root (the trainer): "Stop" of a training conversation
   * stops it. A script that has already ended answers with an empty list.
   */
  async stop(agentId: string, ownerId: string): Promise<StopResponse> {
    if (!isUuid(agentId)) throw agentNotFound();
    const task = await asAgent(this.seenTask(agentId, ownerId));
    if (
      task.parentId === null &&
      (await this.trainings.find(agentId)) === undefined
    )
      throw agentNotFound();
    return { stopped: await this.control.stop({ agentId, ownerId }) };
  }

  /**
   * A new agent with the same task; one a CLI leads starts on its own computer, whichever client asks, while the CLI can
   * work there. `NOT_FINISHED`, `PARENT_FINISHED` and `START_REFUSED` (409 with the
   * reason and the model) come from the packages.
   */
  async restart(agentId: string, ownerId: string): Promise<RestartResponse> {
    await this.agent(agentId, ownerId);
    await this.cliAccess.checkRestart(agentId);
    return this.starts.restart({ agentId, ownerId });
  }

  /**
   * Flow 4: a decision on a request of any agent of the owner; edited arguments (a brief's too) pass unchanged.
   * «Allow in this conversation» on a card that is not a changing MCP tool's is 400, and the card stays open
   * (improvements design-server.md Flow 2). A token goes only on a connection card of a `token` server, and such a
   * card is approved only with one (personal-token DC-3): 400 `connect_mismatch` otherwise; a server gone or no
   * longer his answers the registry's 404 `MCP_SERVER_NOT_FOUND`. Answers that fail the check of the open question
   * card's form are 400 `answers_invalid` with the violations by id, and the card stays open (chat-forms KD-2); a
   * server's request (`agents.elicitation`) is checked so on an accept, and a comment on it is 400, as is
   * «allow until the reply ends» on a card that does not offer it. A card of an action
   * on the user's computer is answered only there: 409 `ACTION_UNAVAILABLE` from any other client, the card stays open.
   */
  async decide(
    decisionId: string,
    ownerId: string,
    decision: DecisionRequest,
    installationId: string | null,
  ): Promise<DecisionResponse> {
    if (!isUuid(decisionId)) throw httpError('DECISION_NOT_FOUND');
    await this.seenTask(decisionId, ownerId);
    const outcome = await mcpAnswer(
      this.control.resolveConfirmation({
        decisionId,
        ownerId,
        installationId,
        approve: decision.approve,
        ...(decision.args === undefined ? {} : { args: decision.args }),
        ...(decision.allowInConversation === true
          ? { allowInConversation: true }
          : {}),
        ...(decision.answers === undefined
          ? {}
          : { answers: decision.answers }),
        ...(decision.token === undefined ? {} : { token: decision.token }),
        ...(decision.comment === undefined
          ? {}
          : { comment: decision.comment }),
        ...(decision.forSession === undefined
          ? {}
          : { forSession: decision.forSession }),
      }),
    );
    switch (outcome.outcome) {
      case 'not_mcp_card':
      case 'not_question_card':
      case 'comment_refused':
      case 'session_refused':
        throw httpError('VALIDATION_FAILED');
      case 'answers_invalid':
        throw httpErrorWith('VALIDATION_FAILED', {
          reason: 'answers_invalid',
          violations: outcome.violations,
        } satisfies Pick<AnswersInvalidError, 'reason' | 'violations'>);
      case 'other_desktop':
        throw httpErrorWith('ACTION_UNAVAILABLE', {
          reason: outcome.outcome,
        } satisfies Pick<ActionUnavailableError, 'reason'>);
      case 'connect_mismatch':
        throw apiError(
          400,
          'VALIDATION_FAILED',
          'The decision does not match the connection card',
          'connect_mismatch',
        );
      default:
        return { outcome: outcome.outcome };
    }
  }

  /**
   * A widget's request of an MCP App in a conversation of the owner (chat-forms, «Операции»): any agent of it, the
   * conversation's root included, since the root calls tools too; a malformed, missing or foreign id is
   * `AGENT_NOT_FOUND` before the server gets anything. `resources/list` lists nothing.
   */
  async mcpApp(
    agentId: string,
    ownerId: string,
    request: McpAppRequest,
  ): Promise<McpAppResponse> {
    await this.seenAgentTask(agentId, ownerId);
    if (request.method === 'resources/list') return { resources: [] };
    const scope: McpAppScope = {
      ownerId,
      server: request.params.serverId,
      source: { kind: 'widget', agentId },
    };
    if (request.method === 'tools/call')
      return mcpAppToolResult(
        await this.mcpApps.callTool(scope, {
          tool: request.params.name,
          args: request.params.arguments ?? {},
        }),
        mcpToolName(scope.server, request.params.name),
      );
    return mcpAppResourceResult(
      await this.mcpApps.readResource(scope, request.params.uri),
    );
  }

  /** The owner's spend in the current UTC month (AC-29.1). */
  async spend(ownerId: string): Promise<SpendResponse> {
    const month = monthOf(new Date());
    const { costUsd } = await this.ledger.monthSpend(ownerId, month);
    return { month, costUsd };
  }

  /**
   * The owner's task whose conversation he sees; one in a conversation closed to him is `TASK_NOT_FOUND` of the
   * runtime, as a missing one.
   */
  private async seenTask(taskId: string, ownerId: string): Promise<Task> {
    const task = await this.taskControl.get(taskId, ownerId);
    if ((await this.conversationOps.root(task.rootId, ownerId)) === undefined)
      throw new RuntimeError('TASK_NOT_FOUND', `Task ${taskId} not found`);
    return task;
  }

  /** The task of an agent in a conversation the owner sees, its root included. */
  private seenAgentTask(agentId: string, ownerId: string): Promise<Task> {
    if (!isUuid(agentId)) throw agentNotFound();
    return agentTask(
      { get: (id, owner) => this.seenTask(id, owner) },
      agentId,
      ownerId,
    );
  }

  /** The owner's agent outside the conversation root. */
  private async agent(
    agentId: string,
    ownerId: string,
  ): Promise<AgentsAgentView> {
    if (!isUuid(agentId)) throw agentNotFound();
    const view = await this.views.get(agentId, ownerId);
    if (
      view.parentId === null ||
      (await this.conversationOps.root(view.rootId, ownerId)) === undefined
    )
      throw agentNotFound();
    return view;
  }
}

/** The HTTP answer of a widget's resource read: its widget, 409 `MCP_APP_REFUSED`, 400 or 502, each with its reason. */
function mcpAppResourceResult(
  answer: McpAppAnswer<McpAppResource>,
): McpAppResource {
  switch (answer.kind) {
    case 'result':
      return answer.result;
    case 'refused':
      throw httpError('MCP_APP_REFUSED', answer.reason);
    case 'not_app_resource':
      throw httpError('VALIDATION_FAILED');
    case 'failed':
      throw httpError('MCP_APP_FAILED', answer.reason);
  }
}
