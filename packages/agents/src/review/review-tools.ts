import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  ConversationsRepository,
  DocumentsRepository,
  SettingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import { AGENTS_LOGGER, MASK_SECRETS } from '../agents.tokens';
import { History } from '../session/history';
import type { AgentTool } from '../tools/tool';

import { createReadRunTool } from './read-run';

/**
 * The nightly review's own tool `read_run` (daily-learning KD-7). Built once; `MemoryReview` gives it as its kind's
 * own tool (`BaseAgent.kindOwnTools`).
 */
@Injectable()
export class ReviewTools {
  readonly readRun: AgentTool;

  constructor(
    @Inject(History) history: History,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(DocumentsRepository) documentRows: DocumentsRepository,
    @Inject(ConversationsRepository) conversationRows: ConversationsRepository,
    @Inject(TaskControl) tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(MASK_SECRETS) maskSecrets: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.readRun = createReadRunTool({
      conversationRows,
      documentRows,
      history,
      tasks,
      settingsRows,
      maskSecrets,
      logger,
    });
  }
}
