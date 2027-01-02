import 'reflect-metadata';

import {
  Module,
  type DynamicModule,
  type FactoryProvider,
  type ModuleMetadata,
} from '@nestjs/common';

import { createCodeRunner, type CodeRunner } from '@overture-os/code-runner';
import { LOGGER, maskSecrets, type Logger } from '@overture-os/common';

import { AgentsRegistration } from './agents-registration';
import { AgentFactory } from './agents/agent-factory';
import { OwnTools, PromptBlocks } from './agents/base';
import {
  CliActionSet,
  CliCards,
  CliDelivery,
  CliHistory,
  CliRecords,
} from './agents/cli';
import { ReviewTools } from './agents/review';
import {
  StartTrainer,
  TrainerTools,
  TrainingOperations,
} from './agents/training';
import { AppFunctions, AppStore } from './apps';
import { ConversationFiles } from './files';
import {
  ConnectRequests,
  McpAccounts,
  McpApps,
  McpClient,
  McpElicitations,
  McpRegistry,
  McpSignIn,
  MidStepQuestions,
  ServerTasks,
} from './mcp';
import {
  AgentsEmbeddings,
  AgentsProviders,
  createEmbeddingClient,
  createMastraTurnClient,
  ModelClient,
} from './model';
import {
  ActionOperations,
  ControlOperations,
  ConversationCopies,
  ConversationOperations,
  ReviewOperations,
  StartOperations,
  ViewOperations,
} from './operations';
import { LocalActionRuns, PluginActionTools } from './plugin-actions';
import { ConversationNews, History, Sessions, ShownMessages } from './session';
import {
  AGENT_TURN_CLIENT,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  APP_CODE_RUNNER,
  CODE_RUNNER,
  EMBEDDING_CLIENT,
  MASK_SECRETS,
  type AgentsConfig,
} from './shared';
import { AgentStarts } from './start';
import {
  BackgroundRuns,
  CallRecords,
  CodeCalls,
  CodeRunTask,
  McpCalls,
  MemoryRecords,
  MemorySearch,
  NotepadDocuments,
  QdrantVectors,
  RunCodeTool,
  RuntimeTools,
  ScriptChanges,
  ToolRegistry,
  ToolRunner,
  UnreadMessages,
} from './tools';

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
  // What the computer of a CLI tells of its conversation, and the actions it gets for the CLI.
  CliHistory,
  CliActionSet,
  // The operations on a conversation as a whole.
  ConversationOperations,
  // A new conversation from an existing history: a fork, an import.
  ConversationCopies,
  // The start of a training.
  TrainingOperations,
  // The start of a nightly review of one pair.
  ReviewOperations,
  // The MCP registry and the users' connections.
  McpRegistry,
  McpAccounts,
  // The bridge of MCP App widgets and open apps to MCP servers.
  McpApps,
  // The store of an open app.
  AppStore,
  // The functions of an open app in the sandbox.
  AppFunctions,
  // The model provider registry: the only entry point of `apps/api` to `model_providers`.
  AgentsProviders,
  // Vectors on the default embedding model for the platform's own features.
  AgentsEmbeddings,
  // `completeText`: one call of the default chat model outside any task (the conversation title).
  ModelClient,
  // The one rule of changing a memory record, for the tools and the memory screens.
  MemoryRecords,
  // The one rule of changing a notepad document, for the tools and the document routes.
  NotepadDocuments,
  // What a person sees of a message's mentions and files, for the queue the API reads itself.
  ShownMessages,
  // Conversation files: the write, its kind and limit, and the files of a tree.
  ConversationFiles,
];

/**
 * The agents package. It works over the pool and the repositories of
 * `DbModule` and the services of `RuntimeModule`, both global; the package reads no environment.
 *
 * In memory it keeps only the tools (the runtime tools, the agents' own tools and the registry of external tools),
 * the open MCP connection requests, the token refreshes in flight and the scripts running in the background — an
 * agent object lives for one step; the MCP registry, the accounts and every run's version are in Postgres.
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
        // Keys come only from the process's secret memory: the provider registry remembers each one it reads.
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
        // The data of the blocks of every model and compaction call.
        PromptBlocks,
        McpClient,
        MidStepQuestions,
        McpElicitations,
        McpSignIn,
        ConnectRequests,
        ServerTasks,
        ScriptChanges,
        UnreadMessages,
        // The sending of MCP calls, the check of a script's calls and the runner of a step's calls.
        McpCalls,
        CodeCalls,
        ToolRunner,
        // The tools of the plugins' actions, which a step builds from the owner's records.
        PluginActionTools,
        LocalActionRuns,
        // The conversations with the CLIs on the users' computers: the cards, the entries and the step that sends words.
        CliCards,
        CliRecords,
        CliDelivery,
        // The vector store in Qdrant, the only code that calls it.
        MemorySearch,
        QdrantVectors,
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
        // Builds an agent for each step; the agents' own `@Inject` properties are filled from this module.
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
