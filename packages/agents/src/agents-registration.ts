import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  AGENT_TASK_TYPES,
  CLI_AGENT_TASK_TYPE,
  CODE_RUN_TASK_TYPE,
  MEMORY_REVIEW_TASK_TYPE,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  DelayedMessagesRepository,
  MessagesRepository,
  RuntimeInboxRepository,
  RuntimeModelCallsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  HandlerRegistry,
  TaskControl,
  TaskEndHooks,
  TaskInterruptHooks,
} from '@overture-os/runtime';

import { AgentFactory } from './agent/agent-factory';
import { agentOwner } from './agent/agent-state';
import { writeDelivered } from './agent/step/deliver';
import { writePartialAnswer } from './agent/step/partial-answer';
import { closeSentCalls } from './agent/step/sent-calls';
import { AGENTS_CONFIG, AGENTS_LOGGER } from './agents.tokens';
import { endCliTurn } from './cli/cli-end';
import type { AgentsConfig } from './config';
import { ModelClient } from './model/model-client';
import { logReviewSummary } from './review/review-summary';
import { CallRecords } from './session/call-records';
import { ConversationNews } from './session/conversation-news';
import { History } from './session/history';
import { AgentTaskInputSchema, Sessions } from './session/sessions';
import { ScriptTaskInputSchema } from './session/task-tree';
import { CodeRunTask } from './tools/run-code/code-run-task';
import { ScriptChanges } from './tools/run-code/script-changes';
import { ToolRegistry } from './tools/tool-registry';

/**
 * Registers the package in the runtime (plan Notes 8): the agents (`ChatAgent`, `Agent`, `DeepAgent`, `Trainer`, `CliAgent`)
 * as the task handlers of `AGENT_TASK_TYPES` — each step runs on an agent `AgentFactory` builds for it — and the partial
 * answer (runtime-fixes KD-1) as the interrupt hook and as a task end hook that acts only on a `stopped` end,
 * the closing of the calls an ended agent had sent, and of its open calls of plugins' actions, as a task end hook,
 * the closing of a CLI's turn as a task end hook of `cli_agent` tasks,
 * the messages of a failed or lost step and the `failed` event of a runtime failure as a task end hook that writes them
 * into the history, the news of a followed conversation's failure as a task end hook, the summary of a nightly review as a task end hook of `memory_review` tasks,
 * and the handler of a background script's task with its end hook.
 * Once every module has registered its external tools it closes the registry.
 */
/** The name of the hook that closes the sent calls of an ended agent. */
const SENT_CALLS_HOOK = 'agents.sent-calls';
/** The name of the partial answer's hooks in the runtime. */
const PARTIAL_ANSWER_HOOK = 'agents.partial-answer';
/** The name of the hook that closes the turn of a CLI with its task. */
const CLI_END_HOOK = 'agents.cli-end';
/** The name of the hook that keeps the messages of a failed or lost step and marks a runtime failure. */
const DELIVERED_MESSAGES_HOOK = 'agents.delivered-messages';
/** The name of the hook that tells the assistant a conversation it follows failed. */
const CONVERSATION_FAILED_HOOK = 'agents.conversation-failed';
/** The name of the hook that ends the assistant's following of a stopped conversation. */
const CONVERSATION_STOPPED_HOOK = 'agents.conversation-stopped';
/** The name of the nightly review's summary hook. */
const REVIEW_SUMMARY_HOOK = 'agents.review-summary';
/** The name of the hook that takes a background script's run out when its task ends. */
const SCRIPT_END_HOOK = 'agents.script-end';

@Injectable()
export class AgentsRegistration
  implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown
{
  constructor(
    @Inject(HandlerRegistry) private readonly handlers: HandlerRegistry,
    @Inject(AgentFactory)
    private readonly factory: Pick<AgentFactory, 'step'>,
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'seal' | 'toolNames'>,
    @Inject(AGENTS_CONFIG)
    private readonly config: Pick<AgentsConfig, 'allowHttpUrls'>,
    @Inject(AGENTS_LOGGER) private readonly logger: Logger,
    @Inject(TaskInterruptHooks)
    private readonly interruptHooks: Pick<TaskInterruptHooks, 'register'>,
    @Inject(TaskEndHooks)
    private readonly endHooks: Pick<TaskEndHooks, 'register'>,
    @Inject(ModelClient) private readonly modelClient: ModelClient,
    @Inject(History) private readonly history: History,
    @Inject(CallRecords)
    private readonly callRecords: Pick<CallRecords, 'close'>,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(MessagesRepository)
    private readonly messageRows: MessagesRepository,
    @Inject(RuntimeInboxRepository)
    private readonly inboxRows: RuntimeInboxRepository,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(ConversationsRepository)
    private readonly sessionRows: Pick<
      ConversationsRepository,
      'find' | 'update' | 'setFollowedByAssistant'
    >,
    @Inject(RuntimeModelCallsRepository)
    private readonly modelCalls: Pick<RuntimeModelCallsRepository, 'sumTree'>,
    @Inject(CodeRunTask)
    private readonly codeRunTask: Pick<CodeRunTask, 'step' | 'ended'>,
    @Inject(ScriptChanges)
    private readonly scriptChanges: Pick<ScriptChanges, 'after'>,
    @Inject(ConversationNews)
    private readonly news: Pick<ConversationNews, 'failed'>,
    @Inject(DelayedMessagesRepository)
    private readonly delayedRows: Pick<DelayedMessagesRepository, 'insert'>,
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
  ) {}

  onModuleInit(): void {
    const partialAnswer = {
      modelClient: this.modelClient,
      history: this.history,
      logger: this.logger.child({ service: 'agents.partial-answer' }),
    };
    this.interruptHooks.register(PARTIAL_ANSWER_HOOK, async (task) => {
      await writePartialAnswer(partialAnswer, task, 'interrupt');
      await this.sessionRows.setFollowedByAssistant(task.taskId, false);
    });
    const sentCalls = {
      history: this.history,
      tasks: this.tasks,
      callRecords: this.callRecords,
      logger: this.logger.child({ service: 'agents.sent-calls' }),
    };
    this.endHooks.register(SENT_CALLS_HOOK, async (end) => {
      if (AGENT_TASK_TYPES.includes(end.type))
        await closeSentCalls(sentCalls, end);
    });
    this.endHooks.register(PARTIAL_ANSWER_HOOK, async (end) => {
      if (end.status === 'stopped')
        await writePartialAnswer(partialAnswer, end, 'stop');
    });
    const cliEnd = {
      history: this.history,
      sessions: this.sessions,
      messageRows: this.messageRows,
      tasks: this.tasks,
      scriptChanges: this.scriptChanges,
      conversationRows: this.sessionRows,
      inboxRows: this.inboxRows,
      delayedRows: this.delayedRows,
      signals: this.signals,
      logger: this.logger.child({ service: 'agents.cli-end' }),
    };
    // Ahead of the delivered messages: the results of the calls precede the event that ends the turn.
    this.endHooks.register(CLI_END_HOOK, async (end) => {
      if (end.type === CLI_AGENT_TASK_TYPE) await endCliTurn(cliEnd, end);
    });
    this.endHooks.register(DELIVERED_MESSAGES_HOOK, async (end) => {
      // Only an agent has a history to write into.
      if (AGENT_TASK_TYPES.includes(end.type))
        await writeDelivered(
          {
            history: this.history,
            sessions: this.sessions,
            messageRows: this.messageRows,
            tasks: this.tasks,
            scriptChanges: this.scriptChanges,
          },
          end,
        );
    });
    this.endHooks.register(CONVERSATION_FAILED_HOOK, async (end) => {
      if (
        end.status === 'failed' &&
        end.parentId === null &&
        AGENT_TASK_TYPES.includes(end.type)
      )
        await this.news.failed({
          rootId: end.rootId,
          ownerId: agentOwner(end),
        });
    });
    this.endHooks.register(CONVERSATION_STOPPED_HOOK, async (end) => {
      if (end.status === 'stopped')
        await this.sessionRows.setFollowedByAssistant(end.taskId, false);
    });
    this.endHooks.register(SCRIPT_END_HOOK, async (end) => {
      if (end.type === CODE_RUN_TASK_TYPE) await this.codeRunTask.ended(end);
    });
    const reviewSummary = {
      tasks: this.tasks,
      history: this.history,
      sessionRows: this.sessionRows,
      modelCalls: this.modelCalls,
      logger: this.logger.child({ service: 'agents.review' }),
    };
    this.endHooks.register(REVIEW_SUMMARY_HOOK, async (end) => {
      if (end.type === MEMORY_REVIEW_TASK_TYPE)
        await logReviewSummary(reviewSummary, end);
    });
    // The agent task types the runtime runs: every step builds and starts the task's agent anew (`AgentFactory`).
    for (const type of AGENT_TASK_TYPES) {
      this.handlers.register({
        type,
        inputSchema: AgentTaskInputSchema,
        step: (ctx) => this.factory.step(ctx),
      });
    }
    this.handlers.register({
      type: CODE_RUN_TASK_TYPE,
      inputSchema: ScriptTaskInputSchema,
      step: (ctx) => this.codeRunTask.step(ctx),
    });
  }

  /**
   * Closes the registration of external tools: every module has registered its own in `onModuleInit`. Records and
   * their models are checked at each start; no MCP connection is opened (a connection lives for one call).
   */
  onApplicationBootstrap(): void {
    const startedAt = Date.now();
    this.registry.seal();
    this.logger.info('agents started', {
      tools: this.registry.toolNames(),
      allowHttpUrls: this.config.allowHttpUrls,
      durationMs: Date.now() - startedAt,
    });
  }

  /** Logs the stop; nothing of MCP outlives a call, so nothing is closed. */
  onApplicationShutdown(): void {
    this.logger.info('agents stopped');
  }
}
