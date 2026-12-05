import type { Logger } from '@overture-os/common';
import {
  AGENT_TASK_TYPES,
  MEMORY_REVIEW_TASK_TYPE,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  RuntimeModelCallsRepository,
} from '@overture-os/db';
import {
  HandlerRegistry,
  TaskControl,
  TaskEndHooks,
  TaskInterruptHooks,
} from '@overture-os/runtime';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';

import { AgentFactory } from './agent/agent-factory';
import { writePartialAnswer } from './agent/step/partial-answer';
import { AGENTS_CONFIG, AGENTS_LOGGER } from './agents.tokens';
import type { AgentsConfig } from './config';
import { ModelClient } from './model/model-client';
import { History } from './session/history';
import { AgentTaskInputSchema } from './session/sessions';
import { logReviewSummary } from './review/review-summary';
import { ToolRegistry } from './tools/tool-registry';

/**
 * Registers the package in the runtime (plan Notes 8): the agents (`ChatAgent`, `Agent`, `DeepAgent`, `Trainer`)
 * as the task handlers of `AGENT_TASK_TYPES` — each step runs on an agent `AgentFactory` builds for it — and the partial
 * answer (runtime-fixes KD-1) as the interrupt hook and as a task end hook that acts only on a `stopped` end, and
 * the summary of a nightly review (daily-learning NFR-01) as a task end hook of `memory_review` tasks.
 * Once every module has registered its external tools it closes the registry.
 */
/** The name of the partial answer's hooks in the runtime. */
const PARTIAL_ANSWER_HOOK = 'agents.partial-answer';
/** The name of the nightly review's summary hook. */
const REVIEW_SUMMARY_HOOK = 'agents.review-summary';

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
    @Inject(TaskControl) private readonly tasks: Pick<TaskControl, 'get'>,
    @Inject(ConversationsRepository)
    private readonly sessionRows: Pick<ConversationsRepository, 'find'>,
    @Inject(RuntimeModelCallsRepository)
    private readonly modelCalls: Pick<RuntimeModelCallsRepository, 'sumTree'>,
  ) {}

  onModuleInit(): void {
    const partialAnswer = {
      modelClient: this.modelClient,
      history: this.history,
      logger: this.logger.child({ service: 'agents.partial-answer' }),
    };
    this.interruptHooks.register(PARTIAL_ANSWER_HOOK, (task) =>
      writePartialAnswer(partialAnswer, task, 'interrupt'),
    );
    this.endHooks.register(PARTIAL_ANSWER_HOOK, async (end) => {
      if (end.status === 'stopped')
        await writePartialAnswer(partialAnswer, end, 'stop');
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
