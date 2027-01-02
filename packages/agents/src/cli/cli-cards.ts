import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';

import type { Logger } from '@overture-os/common';
import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  CliPermissionSchema,
  CliPlanSchema,
  type CliEvent,
  type CliRequest,
  type OpenCliCall,
} from '@overture-os/contracts';
import { RuntimeTasksRepository } from '@overture-os/db';
import { Inbox, TaskControl } from '@overture-os/runtime';

import { askTellingParent, signalAttention } from '../agents/base';
import {
  ConversationNews,
  type ConfirmationResolutionSchema,
} from '../session';
import { AGENTS_LOGGER } from '../shared';

import type { LedConversation } from './cli-conversation';

type DecisionAnswer = Extract<CliEvent, { kind: 'decision' }>['answer'];

/** The card of a request. */
function cardOf(request: CliRequest): {
  readonly kind: string;
  readonly content: unknown;
} {
  switch (request.kind) {
    case 'permission':
      return {
        kind: AGENTS_CLI_PERMISSION_CONFIRMATION,
        content: CliPermissionSchema.parse(request),
      };
    case 'question':
      return { kind: AGENTS_QUESTION_CONFIRMATION, content: request.questions };
    case 'plan':
      return {
        kind: AGENTS_CLI_PLAN_CONFIRMATION,
        content: CliPlanSchema.parse(request),
      };
  }
}

/** The user's decision as the question of the card keeps it. */
const resolutionOf = (
  answer: Exclude<DecisionAnswer, { kind: 'withdrawn' }>,
): z.infer<typeof ConfirmationResolutionSchema> => ({
  approve: answer.kind !== 'deny',
  ...(answer.kind === 'allow_session' ? { forSession: true } : {}),
  ...(answer.kind === 'form' ? { answers: answer.answers } : {}),
});

/**
 * The cards of a CLI's requests: questions to the user with the ids of the requests. They are decided on the computer of
 * the CLI, and its events open, decide and withdraw them. Every method works in the caller's transaction.
 */
@Injectable()
export class CliCards {
  private readonly logger: Logger;

  constructor(
    @Inject(TaskControl)
    private readonly tasks: Pick<
      TaskControl,
      'ask' | 'answer' | 'stop' | 'get' | 'listTree'
    >,
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(ConversationNews)
    private readonly news: Pick<ConversationNews, 'needsDecision'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.cli-cards' });
  }

  /**
   * Opens the card of a request about the call and calls the user to it; `quiet` — it is closed already, so nobody is
   * called.
   */
  async open(
    { task, address, session }: LedConversation,
    request: CliRequest,
    { callId, tool, server, args }: OpenCliCall['call'],
    quiet: boolean,
  ): Promise<void> {
    const { taskId, rootId } = task;
    const { ownerId, installationId } = address;
    const { kind, content } = cardOf(request);

    const ask = (): Promise<string> =>
      this.tasks.ask(
        taskId,
        ownerId,
        {
          kind,
          payload: {
            agentId: taskId,
            description: session.description,
            callId,
            tool,
            server,
            args,
            content,
            installationId,
          },
        },
        request.requestId,
      );

    if (quiet) {
      await ask();
      return;
    }

    const agent = { ...task, logger: this.logger };

    await askTellingParent({ tasks: this.tasks }, agent, {
      kind,
      ask,
      enqueue: (message) => this.inbox.enqueue({ ...message, ownerId }),
    });

    await signalAttention({ signals: this.signals }, agent, 'decision');
    await this.news.needsDecision({ rootId, ownerId });
  }

  /** Closes an open card with the user's decision, or with none when the program withdrew its request. */
  async close(
    { address: { ownerId } }: LedConversation,
    requestId: string,
    answer: DecisionAnswer,
  ): Promise<void> {
    if (answer.kind === 'withdrawn') {
      await this.tasks.stop(requestId, ownerId);
    } else {
      await this.tasks.answer(requestId, ownerId, resolutionOf(answer));
    }
  }
}
