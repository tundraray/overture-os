import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  AgentsRepository,
  ConversationsRepository,
  DocumentsRepository,
  MemoriesRepository,
  MessagesRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingChecksRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import { AgentsProviders } from '../../../model';
import { History, Sessions } from '../../../session';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  MASK_SECRETS,
  RECORD_LIBRARY,
  type AccessAudit,
  type AccessGate,
  type AgentsConfig,
} from '../../../shared';
import type { RecordLibrary } from '../../../start';
import { RunCodeTool, ToolRegistry, type AgentTool } from '../../../tools';

import { createCheckVersionsTool } from './check-versions';
import { createProposeVersionTool } from './propose-version';
import { createTrainerTools } from './trainer-tools';
import { createTryScriptTool } from './try-script';

/**
 * The trainer's own tools but those that create an agent, which the api registers: its reads, `propose_version`,
 * `check_versions` and `try_script`. Built once; `Trainer` gives them as its kind's own tools
 * (`ModelAgent.kindOwnTools`).
 */
@Injectable()
export class TrainerTools {
  readonly tools: readonly AgentTool[];

  constructor(
    @Inject(History) history: History,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(MemoriesRepository) memoryRows: MemoriesRepository,
    @Inject(DocumentsRepository) documentRows: DocumentsRepository,
    @Inject(MessagesRepository) messageRows: MessagesRepository,
    @Inject(TrainingsRepository) trainingRows: TrainingsRepository,
    @Inject(TrainingChecksRepository) checkRows: TrainingChecksRepository,
    @Inject(AgentsRepository) agentRows: AgentsRepository,
    @Inject(ConversationsRepository) conversationRows: ConversationsRepository,
    @Inject(RuntimeModelCallsRepository)
    modelCallRows: RuntimeModelCallsRepository,
    @Inject(ToolRegistry) registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    @Inject(RunCodeTool) runCode: RunCodeTool,
    @Inject(TaskControl) tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(RECORD_LIBRARY) library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(Sessions) sessions: Sessions,
    @Inject(AgentsProviders) providers: AgentsProviders,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_CONFIG) { maxDepth }: Pick<AgentsConfig, 'maxDepth'>,
    @Inject(MASK_SECRETS) maskSecrets: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.tools = [
      ...createTrainerTools({
        trainingRows,
        checkRows,
        agentRows,
        conversationRows,
        memoryRows,
        messageRows,
        modelCallRows,
        documentRows,
        settingsRows,
        history,
        tasks,
        access,
        registry,
        library,
        maskSecrets,
        logger,
      }),
      createProposeVersionTool({
        trainingRows,
        agentRows,
        access,
        registry,
        library,
        logger,
      }),
      createCheckVersionsTool({
        trainingRows,
        checkRows,
        agentRows,
        conversationRows,
        sessions,
        library,
        access,
        providers,
        audit,
        maxDepth,
        logger,
      }),
      createTryScriptTool({ trainingRows, agentRows, runCode, registry }),
    ];
  }
}
