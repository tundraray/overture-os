import type { Logger } from '@overture-os/common';
import {
  ASK_USER_TOOL,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  PROPOSE_STEPS_TOOL,
  PRESENT_TOOL,
  READ_SKILL_TOOL,
  START_TRAINER_TOOL,
  MANAGE_TASK_TOOL,
  TRACKER_REPORT_TOOL,
} from '@overture-os/contracts';
import { type RecordHeader } from '../start/record-library';
import type { StepContext, StepMessage } from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import { AGENTS_LOGGER } from '../agents.tokens';
import { NOTEPAD_TOOLS_WITHOUT_PAST } from '../deep/deep-definition';
import {
  CHAT_LISTING_BUDGET,
  type ChatListing,
  chatListing,
} from '../start/chat-listing';
import type { AgentTool, ToolDeclaration } from '../tools/tool';
import { presentTool } from '../tools/presentation/present';
import { StartTrainer } from '../training/start-trainer';
import { BaseAgent, withSkillCatalogue } from './base-agent';
import { withCoreAgentPolicy } from './core-policy';
import { FILES_AND_CODE } from './own-tools';
import { chatTurns } from './step/deliver';
import type { TurnEnd } from './step/model-step';
import { agentOwner } from './agent-state';

/**
 * The chat: the root of a conversation, the agent the user talks to (design-agents.md KD-2, KD-6). Its task
 * is created only by `sessions.start` and the restart of a root, with the `chat` task type. Over the shared step it differs in this:
 * it declares itself a root — so it gets the root's tools and always keeps a task list — and lists the user's
 * records as they are now in the descriptions of its tools, starts a new turn with every message of the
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
    return this.input.trackerTask === true
      ? this.startTrainer.tools
      : [...this.startTrainer.tools, presentTool];
  }

  /**
   * `ask_user` and `read_skill`, which a turn keeps only while its list holds a skill (agent-guidance KD-1;
   * plugins design-skills.md, KD-3); `propose_steps`, offered only in plan mode (turn-context KD-4); `start_trainer`,
   * offered only for a message that asks for the trainer; the notepad over
   * the whole conversation, without past documents (document-coediting KD-6); in a conversation a tracker delegation
   * opened, `tracker_report` too, and outside one `manage_task`;
   * the app build tools `create_app` and `edit_app`, which `apps/api` registers as deferred tools.
   */
  protected override get kindTools(): readonly string[] {
    return [
      ASK_USER_TOOL,
      READ_SKILL_TOOL,
      PROPOSE_STEPS_TOOL,
      START_TRAINER_TOOL,
      ...(this.input.trackerTask === true ? [] : [PRESENT_TOOL]),
      ...NOTEPAD_TOOLS_WITHOUT_PAST,
      this.input.trackerTask === true ? TRACKER_REPORT_TOOL : MANAGE_TASK_TOOL,
      ...FILES_AND_CODE,
      CREATE_APP_TOOL,
      EDIT_APP_TOOL,
    ];
  }

  /**
   * The declaration lists whom the chat may start as the user's library is now: the agents for
   * `start_agent`, the deep agents for `start_deep_agent` — and the skills it offers for `read_skill`, one
   * catalogue from the owner's list (agent-guidance KD-7; plugins design-skills.md, KD-2).
   */
  override async offeredDeclaration(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<ToolDeclaration> {
    const listing = await this.listing(ctx, listed);
    return withSkillCatalogue(
      {
        ...this.declaration,
        startable: listing.agents,
        deepAgents: listing.deepAgents,
      },
      listed,
      listing.skills,
    );
  }

  /** The chat listing of the root's owner (KD-4): the step's list and his session counts, read now. */
  private async listing(
    ctx: StepContext,
    headers: readonly RecordHeader[],
  ): Promise<ChatListing> {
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

  /** Every message of the user starts a new turn (DC-1). */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /** An answer without tool calls is the chat's reply: it waits for the next message, whatever its children do. */
  override async endOfTurn(): Promise<TurnEnd> {
    return {
      ending: { kind: 'wait' },
      inFlight: { unfinished: 0, pending: 0 },
    };
  }
}
