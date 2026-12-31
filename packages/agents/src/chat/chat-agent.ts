import { Inject } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  ASK_USER_TOOL,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  PRESENT_TOOL,
  PROPOSE_STEPS_TOOL,
  READ_SKILL_TOOL,
  START_TRAINER_TOOL,
} from '@overture-os/contracts';
import type { StepContext, StepMessage } from '@overture-os/runtime';

import {
  BaseAgent,
  chatTurns,
  childrenInFlight,
  FILES_AND_CODE,
  GO_ON,
  isBlank,
  onlyStoppedWork,
  withCoreAgentPolicy,
  type TurnAnswer,
  type TurnEnd,
} from '../agent';
import { agentOwner } from '../session';
import { AGENTS_LOGGER } from '../shared';
import {
  CHAT_LISTING_BUDGET,
  chatListing,
  NOTEPAD_TOOLS_WITHOUT_PAST,
  type CatalogueLines,
  type RecordHeader,
} from '../start';
import { presentTool, type AgentTool } from '../tools';
import { StartTrainer } from '../training';

/**
 * The chat: the root of a conversation, the agent the user talks to. Its task
 * is created only by `sessions.start` and the restart of a root, with the `chat` task type. Over the shared step it
 * differs in this:
 * it declares itself a root — so it gets the root's tools and always keeps a task list — and is told of the user's
 * records as they are now, starts a new turn with every message of the
 * user, never ends by itself — it waits for the next message.
 */
export class ChatAgent extends BaseAgent {
  override get executionPrompt(): string {
    return withCoreAgentPolicy(this.definition.prompt);
  }

  /** Logs the chat listing of each model call. */
  @Inject(AGENTS_LOGGER) private readonly logger!: Logger;
  @Inject(StartTrainer) private readonly startTrainer!: StartTrainer;

  protected override get root(): boolean {
    return true;
  }

  /** The chat's trainer and user-facing visual report tools. */
  override get kindOwnTools(): readonly AgentTool[] {
    return [...this.startTrainer.tools, presentTool];
  }

  /**
   * `ask_user` and `read_skill`; `propose_steps`, which runs only in plan mode; `start_trainer`, which runs only for a
   * message that asks for the trainer; the visual report; the notepad over the whole conversation, without past
   * documents; the app build tools `create_app` and `edit_app`, which `apps/api` registers as deferred tools.
   */
  protected override get kindTools(): readonly string[] {
    return [
      ASK_USER_TOOL,
      READ_SKILL_TOOL,
      PROPOSE_STEPS_TOOL,
      START_TRAINER_TOOL,
      PRESENT_TOOL,
      ...NOTEPAD_TOOLS_WITHOUT_PAST,
      ...FILES_AND_CODE,
      CREATE_APP_TOOL,
      EDIT_APP_TOOL,
    ];
  }

  /** The agents, the deep agents and the skills of the user's library in one budget, by his session counts read now. */
  override async catalogueLines(
    ctx: StepContext,
    headers: readonly RecordHeader[],
  ): Promise<CatalogueLines> {
    const startedAt = Date.now();
    const counts = await this.conversationRows.recordCounts(agentOwner(ctx));

    const sessionCounts = new Map(
      counts.map((row) => [row.recordId, row.sessions]),
    );

    const listing = chatListing({
      headers,
      sessionCounts,
      budget: CHAT_LISTING_BUDGET,
    });

    this.logger.child({ service: 'agents.tools' }).info('chat listing built', {
      ownerId: ctx.ownerId,
      agentId: ctx.taskId,
      visible: headers.length,
      described: listing.described,
      skills: listing.skills.length,
      length: [
        ...listing.agents,
        ...listing.deepAgents,
        ...listing.skills,
      ].reduce((sum, line) => sum + line.length, 0),
      durationMs: Date.now() - startedAt,
    });

    return listing;
  }

  /** Every message of the user starts a new turn. */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /**
   * An answer without tool calls is the chat's reply: it waits for the next message, whatever its children do. A text
   * cut off before its end is only the first part of the reply: a notice asks for the rest, and `maxTurns` bounds how
   * often. An empty answer is a reply only while the user is owed nothing: a child or a background script still works,
   * and its end resumes the chat, work was stopped after the chat had already answered, or the model had nothing to add
   * to a cut-off answer.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    if (answer.cutOff && !isBlank(answer.text)) {
      return {
        ending: GO_ON,
        inFlight: { unfinished: 0, pending: 0 },
      };
    }
    if (
      !isBlank(answer.text) ||
      (answer.goesOnFromCut && !answer.cutOff) ||
      (answer.turnEnded && onlyStoppedWork(ctx.messages))
    ) {
      return {
        ending: { kind: 'wait' },
        inFlight: { unfinished: 0, pending: 0 },
      };
    }

    const inFlight = await childrenInFlight(this, ctx);
    return {
      ending: {
        kind:
          inFlight.unfinished + inFlight.pending > 0 ? 'wait' : 'empty_answer',
      },
      inFlight,
    };
  }
}
