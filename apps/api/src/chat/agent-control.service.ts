import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AgentsError,
  agentTask,
  asAgent,
  McpApps,
  type McpAppAnswer,
  type McpAppScope,
  mcpToolName,
  ViewOperations,
  ConversationOperations,
  ControlOperations,
  StartOperations,
  type AgentView as AgentsAgentView,
  type RootSession,
  toRootSession,
} from '@overture-os/agents';
import {
  HISTORY_PAGE_SIZE,
  type AgentListNode,
  type AgentListPage,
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
  SendKeysRepository,
} from '@overture-os/db';
import { Inbox, monthOf, TaskControl, TokenLedger } from '@overture-os/runtime';
import { mcpAnswer, mcpAppToolResult } from '../agents/mcp.errors';
import { apiError, httpError, httpErrorWith } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { AGENT_LIST_PAGE_SIZE } from './chat.tokens';
import {
  nextAfterSeqOf,
  toAgentTree,
  toAgentView,
  toConfirmation,
  toHistoryEntry,
  toDeepAgentRunView,
  toPending,
  testRunSummaryOf,
  toWindowFields,
} from './threads/conversation-view';
import { toThreadSummary } from './threads/thread-summary';
import { TrainingService } from '../training/training.service';
import {
  decodeThreadCursor,
  selectThreadPage,
  sortThreadsForList,
} from './threads/thread-cursor';

const agentNotFound = () => httpError('AGENT_NOT_FOUND');

/** A top agent of the list with the position the list order and its cursor read. */
type ListedAgent = {
  readonly updatedAt: Date;
  readonly id: string;
  readonly node: AgentListNode;
};

/**
 * The agent routes, decisions and spend (design-chat.md, Contract Definitions, KD-7,
 * DC-3). Every agent operation starts with `ViewOperations.get` (the owner check of the package) and
 * refuses a conversation's root: for the web the root is not an agent. A malformed, missing or foreign
 * id answers as a missing one. Agents and the conversations — their root sessions — are reached only
 * through `agents` and `runtime`.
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
    @Inject(TokenLedger) private readonly ledger: TokenLedger,
    @Inject(AGENT_LIST_PAGE_SIZE) private readonly pageSize: number,
    @Inject(SendKeysRepository) private readonly sendKeys: SendKeysRepository,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    /** The training of an agent for its page and its closing reason (trainer-continue KD-1). */
    private readonly training: TrainingService,
    /** The bridge of MCP App widgets (chat-forms KD-5, KD-6). */
    @Inject(McpApps) private readonly mcpApps: McpApps,
    @Inject(TaskControl)
    private readonly taskControl: Pick<TaskControl, 'get'>,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.agent-control' });
  }

  /**
   * KD-7: the top agents (children of roots) of all the owner's conversations, newest first
   * (`createdAt` DESC, then `agentId` DESC), with their subtrees and conversation.
   */
  async page(ownerId: string, cursor?: string): Promise<AgentListPage> {
    const position =
      cursor === undefined ? undefined : decodeThreadCursor(cursor);
    const roots = (await this.conversations.roots(ownerId)).map(toRootSession);
    const perConversation = await Promise.all(
      roots.map(async (root) => this.topAgentsOf(root, ownerId)),
    );
    const page = selectThreadPage({
      sorted: sortThreadsForList(perConversation.flat()),
      ...(position === undefined ? {} : { cursor: position }),
      size: this.pageSize,
    });
    return {
      agents: page.threads.map((listed) => listed.node),
      nextCursor: page.nextCursor,
    };
  }

  /** NV-01: open decision requests across all the owner's conversations. */
  async awaiting(ownerId: string): Promise<AwaitingCount> {
    const roots = await this.conversations.roots(ownerId);
    const counts = await Promise.all(
      roots.map(async ({ rootId }) => {
        const confirmations = await unlessDeleted(
          this.views.confirmations(rootId, ownerId),
        );
        return confirmations.filter(
          (confirmation) => confirmation.status === 'open',
        ).length;
      }),
    );
    return { count: counts.reduce((sum, count) => sum + count, 0) };
  }

  /** `AgentPageView`: the agent with its conversation, a window of its history (live-feed KD-5), its queue, own requests, subtree and background scripts. */
  async history(
    agentId: string,
    ownerId: string,
    query: HistoryQuery,
  ): Promise<AgentPageView> {
    const view = await this.agent(agentId, ownerId);
    const conversation = await this.conversationOps.root(view.rootId, ownerId);
    if (conversation === undefined) throw agentNotFound();
    const [views, window, messages, confirmations, scripts, training] =
      await Promise.all([
        this.views.list(view.rootId, ownerId),
        this.views.window({
          agentId,
          ownerId,
          ...query,
          limit: HISTORY_PAGE_SIZE,
        }),
        this.inbox.listPending(agentId, ownerId),
        this.views.confirmations(view.rootId, ownerId),
        this.views.scripts(agentId, view.rootId, ownerId),
        this.training.ofAgent(agentId, ownerId),
      ]);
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
        threadId: conversation.rootId,
        threadTitle: toThreadSummary(conversation).title,
        ...(parentDescription === undefined ? {} : { parentDescription }),
      },
      ...toWindowFields(window, query),
      pending: toPending(messages, views, scripts, confirmations),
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
    if (!isUuid(agentId)) throw agentNotFound();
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
    { text, sendKey }: SendMessageRequest,
  ): Promise<SendMessageResponse> {
    const sent = await this.db.transaction(async () => {
      if (!(await this.sendKeys.claim(ownerId, sendKey))) return undefined;
      await this.agent(agentId, ownerId);
      return this.control.send({ agentId, ownerId, text });
    });
    this.logger.info('agent send', {
      sendKey,
      ownerId,
      agentId,
      outcome: sent === undefined ? 'repeat' : 'new',
    });
    return { messageId: sent?.messageId ?? null };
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
    const task = await asAgent(this.taskControl.get(agentId, ownerId));
    if (
      task.parentId === null &&
      (await this.training.ofConversation(agentId)) === undefined
    )
      throw agentNotFound();
    return { stopped: await this.control.stop({ agentId, ownerId }) };
  }

  /**
   * A new agent with the same task; `NOT_FINISHED`, `PARENT_FINISHED` and `START_REFUSED` (409 with the
   * reason and the model) come from the packages.
   */
  async restart(agentId: string, ownerId: string): Promise<RestartResponse> {
    await this.agent(agentId, ownerId);
    return this.starts.restart({ agentId, ownerId });
  }

  /**
   * Flow 4: a decision on a request of any agent of the owner; edited arguments (a brief's too) pass unchanged.
   * «Allow in this conversation» on a card that is not a changing MCP tool's is 400, and the card stays open
   * (improvements design-server.md Flow 2). A token goes only on a connection card of a `token` server, and such a
   * card is approved only with one (personal-token DC-3): 400 `connect_mismatch` otherwise; a server gone or no
   * longer his answers the registry's 404 `MCP_SERVER_NOT_FOUND`. Answers that fail the check of the open question
   * card's form are 400 `answers_invalid` with the violations by id, and the card stays open (chat-forms KD-2); a
   * server's request (`agents.elicitation`) is checked so on an accept, and a comment on it is 400.
   */
  async decide(
    decisionId: string,
    ownerId: string,
    decision: DecisionRequest,
  ): Promise<DecisionResponse> {
    if (!isUuid(decisionId)) throw httpError('DECISION_NOT_FOUND');
    const outcome = await mcpAnswer(
      this.control.resolveConfirmation({
        decisionId,
        ownerId,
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
      }),
    );
    switch (outcome.outcome) {
      case 'not_mcp_card':
      case 'not_question_card':
      case 'comment_refused':
        throw httpError('VALIDATION_FAILED');
      case 'answers_invalid':
        throw httpErrorWith('VALIDATION_FAILED', {
          reason: 'answers_invalid',
          violations: outcome.violations,
        } satisfies Pick<AnswersInvalidError, 'reason' | 'violations'>);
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
    if (!isUuid(agentId)) throw agentNotFound();
    await agentTask(this.taskControl, agentId, ownerId);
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
   * The common step of every agent operation (DC-3): the owner's agent that is not a conversation's
   * root; a malformed, missing, foreign or root id is `AGENT_NOT_FOUND`.
   */
  private async agent(
    agentId: string,
    ownerId: string,
  ): Promise<AgentsAgentView> {
    if (!isUuid(agentId)) throw agentNotFound();
    const view = await this.views.get(agentId, ownerId);
    if (view.parentId === null) throw agentNotFound();
    return view;
  }

  /** The top agents of one conversation with their subtrees; none when its tree was deleted meanwhile. */
  private async topAgentsOf(
    root: RootSession,
    ownerId: string,
  ): Promise<ListedAgent[]> {
    const views = await unlessDeleted(this.views.list(root.rootId, ownerId));
    const threadTitle = toThreadSummary(root).title;
    return toAgentTree(views, root.rootId).map((node) => ({
      updatedAt: new Date(node.createdAt),
      id: node.agentId,
      node: { ...node, threadId: root.rootId, threadTitle },
    }));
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

/**
 * A tree read of a conversation that was deleted between listing the conversations and reading its
 * tree (Flow 6): the conversation is gone, so it contributes nothing to the owner's lists.
 */
async function unlessDeleted<T>(read: Promise<T[]>): Promise<T[]> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof AgentsError && error.code === 'AGENT_NOT_FOUND')
      return [];
    throw error;
  }
}
