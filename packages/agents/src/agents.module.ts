import 'reflect-metadata';

import {
  Module,
  type DynamicModule,
  type FactoryProvider,
  type ModuleMetadata,
} from '@nestjs/common';

import { createCodeRunner, type CodeRunner } from '@overture-os/code-runner';
import { LOGGER, maskSecrets, type Logger } from '@overture-os/common';

import { AgentFactory } from './agent/agent-factory';
import { OwnTools } from './agent/own-tools';
import { PromptBlocks } from './agent/prompt-blocks';
import { AgentsRegistration } from './agents-registration';
import {
  AGENT_TURN_CLIENT,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  APP_CODE_RUNNER,
  CODE_RUNNER,
  EMBEDDING_CLIENT,
  MASK_SECRETS,
} from './agents.tokens';
import { AppFunctions } from './apps/app-functions';
import { AppStore } from './apps/app-store';
import { LocalActionRuns } from './apps/local-action-runs';
import { PluginActionTools } from './apps/plugin-action-tools';
import type { AgentsConfig } from './config';
import { ConversationFiles } from './files/conversation-files';
import { ConnectRequests } from './mcp/connect-requests';
import { McpAccounts } from './mcp/mcp-accounts';
import { McpApps } from './mcp/mcp-apps';
import { McpClient } from './mcp/mcp-client';
import { McpElicitations } from './mcp/mcp-elicitations';
import { McpRegistry } from './mcp/mcp-registry';
import { McpSignIn } from './mcp/mcp-sign-in';
import { MidStepQuestions } from './mcp/mid-step-questions';
import { ServerSchedules } from './mcp/server-schedules';
import { createEmbeddingClient } from './model/embeddings/embedding-client';
import { AgentsEmbeddings } from './model/embeddings/embeddings';
import { createMastraTurnClient } from './model/mastra-turn';
import { ModelClient } from './model/model-client';
import { AgentsProviders } from './model/providers/provider-registry';
import { ActionOperations } from './operations/action-operations';
import { AgentStarts } from './operations/agent-starts';
import { ControlOperations } from './operations/control-operations';
import { ConversationCopies } from './operations/conversation-copies';
import { ConversationOperations } from './operations/conversation-operations';
import { ReviewOperations } from './operations/review-operations';
import { StartOperations } from './operations/start-operations';
import { ViewOperations } from './operations/view-operations';
import { ReviewTools } from './review/review-tools';
import { CallRecords } from './session/call-records';
import { ConversationNews } from './session/conversation-news';
import { History } from './session/history';
import { Sessions } from './session/sessions';
import { ShownMessages } from './session/shown-messages';
import { RuntimeTools } from './tools/agents/runtime-tools';
import { CodeCalls } from './tools/code-call';
import { MemoryRecords } from './tools/memory/memory-records';
import { MemorySearch } from './tools/memory/memory-search';
import { QdrantVectors } from './tools/memory/qdrant-vectors';
import { NotepadDocuments } from './tools/notepad/notepad-documents';
import { BackgroundRuns } from './tools/run-code/background-runs';
import { CodeRunTask } from './tools/run-code/code-run-task';
import { RunCodeTool } from './tools/run-code/run-code';
import { ScriptChanges } from './tools/run-code/script-changes';
import { McpCalls } from './tools/tool-execution';
import { ToolRegistry } from './tools/tool-registry';
import { ToolRunner } from './tools/tool-runner';
import { UnreadMessages } from './tools/unread-messages';
import { StartTrainer } from './training/start-trainer';
import { TrainerTools } from './training/trainer-tool-set';
import { TrainingBudget } from './training/training-budget';
import { TrainingOperations } from './training/training-operations';

/**
 * Where the composition root gets the agents settings from (parsed by `parseAgentsConfig`), the modules that
 * export the ports it implements (`ACCESS_GATE`, `ACCESS_AUDIT`, `RECORD_LIBRARY` and
 * `ON_TEXT_DELTA`), and the logger of the package when it is not the application's `LOGGER`.
 */
type AgentsModuleOptions = Pick<ModuleMetadata, 'imports'> &
  Pick<
    FactoryProvider<AgentsConfig | Promise<AgentsConfig>>,
    'inject' | 'useFactory'
  > & {
    readonly logger?: () => Logger;
  };

/** What the modules above the agents inject. */
const PUBLIC_SERVICES = [
  // The external tools of upper parts are registered in it in `onModuleInit`.
  ToolRegistry,
  // The agent operations.
  StartOperations,
  ControlOperations,
  ViewOperations,
  // The plugins' actions the user calls from a plugin's tab.
  ActionOperations,
  // The operations on a conversation as a whole.
  ConversationOperations,
  // A new conversation from an existing history: a fork, an import.
  ConversationCopies,
  // The start of a training (self-learning design-training.md, KD-1).
  TrainingOperations,
  // The start of a nightly review of one pair (daily-learning KD-4).
  ReviewOperations,
  // The MCP registry and the users' connections (ADR-0014).
  McpRegistry,
  McpAccounts,
  // The bridge of MCP App widgets and open apps to MCP servers.
  McpApps,
  // The store of an open app.
  AppStore,
  // The functions of an open app in the sandbox.
  AppFunctions,
  // The model provider registry: the only entry point of `apps/api` to `model_providers` (ADR-0019).
  AgentsProviders,
  // Vectors on the default embedding model for the platform's own features (KD-6).
  AgentsEmbeddings,
  // `completeText`: one call of the default chat model outside any task (the conversation title).
  ModelClient,
  // The one rule of changing a memory record, for the tools and the memory screens (memory-hygiene KD-3).
  MemoryRecords,
  // The one rule of changing a notepad document, for the tools and the document routes (document-coediting KD-5).
  NotepadDocuments,
  // What a person sees of a message's mentions and files, for the queue the API reads itself.
  ShownMessages,
  // Conversation files: the write, its kind and limit, and the files of a tree (conversation-files KD-1, KD-3).
  ConversationFiles,
];

/**
 * The agents package (design-agents.md, Contract). It works over the pool and the repositories of
 * `DbModule` and the services of `RuntimeModule`, both global; the package reads no environment (ADR-0004).
 *
 * In memory it keeps only the tools (the runtime tools, the agents' own tools and the registry of external tools),
 * the open MCP connection requests, the token refreshes in flight and the scripts running in the background — an agent object lives for one step; the MCP registry, the accounts and every run's version are in Postgres
 * (ADR-0001, ADR-0017).
 *
 * `onModuleInit` — the registrations in the runtime (`AgentsRegistration`); `onApplicationBootstrap` — the
 * registry of external tools closes.
 */
@Module({})
export class AgentsModule {
  static forRootAsync(options: AgentsModuleOptions): DynamicModule {
    return {
      module: AgentsModule,
      imports: options.imports ?? [],
      providers: [
        {
          provide: AGENTS_CONFIG,
          inject: options.inject ?? [],
          useFactory: options.useFactory,
        },
        {
          provide: AGENTS_LOGGER,
          inject: [LOGGER],
          useFactory: (logger: Logger): Logger =>
            (options.logger?.() ?? logger).child({ component: 'agents' }),
        },
        // Keys come only from the process's secret memory: the provider registry remembers each one it reads (KD-7).
        { provide: MASK_SECRETS, useValue: maskSecrets },
        { provide: AGENT_TURN_CLIENT, useFactory: createMastraTurnClient },
        { provide: EMBEDDING_CLIENT, useFactory: createEmbeddingClient },
        {
          provide: CODE_RUNNER,
          inject: [AGENTS_CONFIG, AGENTS_LOGGER],
          useFactory: (config: AgentsConfig, logger: Logger): CodeRunner =>
            createCodeRunner({
              maxConcurrent: config.codeRun.maxConcurrent,
              logger: logger.child({ service: 'agents.code-runner' }),
            }),
        },
        {
          provide: APP_CODE_RUNNER,
          inject: [AGENTS_LOGGER],
          useFactory: (logger: Logger): CodeRunner =>
            createCodeRunner({
              maxConcurrent: Number.POSITIVE_INFINITY,
              logger: logger.child({ service: 'agents.app-code-runner' }),
            }),
        },
        Sessions,
        History,
        ShownMessages,
        CallRecords,
        ConversationNews,
        // The data of the blocks of every model and compaction call (step-prompt-block.md).
        PromptBlocks,
        McpClient,
        MidStepQuestions,
        McpElicitations,
        McpSignIn,
        ConnectRequests,
        ServerSchedules,
        ScriptChanges,
        UnreadMessages,
        // The sending of MCP calls, the check of a script's calls and the runner of a step's calls.
        McpCalls,
        CodeCalls,
        ToolRunner,
        // The tools of the plugins' actions, which a step builds from the owner's records.
        PluginActionTools,
        LocalActionRuns,
        // The vector store in Qdrant, the only code that calls it; a test replaces it whole (outbound-call.md).
        MemorySearch,
        QdrantVectors,
        TrainingBudget,
        RunCodeTool,
        // Scripts that outlived their call: the live runs and the task that adopts them.
        BackgroundRuns,
        CodeRunTask,
        // The runtime tools and the agents' own tools (tool-declaration.md).
        RuntimeTools,
        OwnTools,
        // The own tools of the trainer, of the chat and of the nightly review, given by their classes (`kindOwnTools`).
        TrainerTools,
        StartTrainer,
        ReviewTools,
        // Builds an agent for each step; the agents' own `@Inject` properties are filled from this module (agent-launch.md).
        AgentFactory,
        AgentsRegistration,
        // The start of an agent outside a step, for the operations below.
        AgentStarts,
        ...PUBLIC_SERVICES,
      ],
      exports: PUBLIC_SERVICES,
    };
  }
}
