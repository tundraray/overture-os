import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  AgentsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  DocumentsRepository,
  MemoriesRepository,
  MessagesRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import type { AccessGate } from '../access-gate';
import {
  ACCESS_GATE,
  AGENTS_LOGGER,
  MASK_SECRETS,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { History } from '../session/history';
import type { RecordLibrary } from '../start/record-library';
import { RunCodeTool } from '../tools/run-code/run-code';
import type { AgentTool } from '../tools/tool';
import { ToolRegistry } from '../tools/tool-registry';

import { createProposeVersionTool } from './propose-version';
import { createRetrainTool } from './retrain';
import { createTrainerTools } from './trainer-tools';
import { createTryScriptTool } from './try-script';

/**
 * The trainer's own tools (design-training.md KD-1; design-test-run.md): its training tools, `propose_version`,
 * `retrain`, `try_script` and `test_results` of its test-run mode. Built once; `Trainer` gives them as its kind's own
 * tools (`BaseAgent.kindOwnTools`), its declaration picks those of its mode.
 */
@Injectable()
export class TrainerTools {
  readonly tools: readonly AgentTool[];

  constructor(
    @Inject(History) history: History,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(ConversationTasksRepository)
    sessionTaskRows: ConversationTasksRepository,
    @Inject(MemoriesRepository) memoryRows: MemoriesRepository,
    @Inject(DocumentsRepository) documentRows: DocumentsRepository,
    @Inject(MessagesRepository) messageRows: MessagesRepository,
    @Inject(TrainingsRepository) trainingRows: TrainingsRepository,
    @Inject(AgentsRepository) agentRows: AgentsRepository,
    @Inject(ConversationsRepository) conversationRows: ConversationsRepository,
    @Inject(RuntimeModelCallsRepository)
    modelCallRows: RuntimeModelCallsRepository,
    @Inject(ToolRegistry) registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    @Inject(RunCodeTool) runCode: RunCodeTool,
    @Inject(TaskControl) tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(RECORD_LIBRARY) library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(MASK_SECRETS) maskSecrets: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.tools = [
      ...createTrainerTools({
        trainingRows,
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
        sessionTaskRows,
        access,
        registry,
        library,
        logger,
      }),
      createRetrainTool({
        trainingRows,
        agentRows,
        conversationRows,
        sessionTaskRows,
        modelCallRows,
        settingsRows,
        history,
        access,
        registry,
        logger,
      }),
      createTryScriptTool({ trainingRows, agentRows, runCode, registry }),
    ];
  }
}
