import {
  DelayedMessagesRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import {
  type StepContext,
  type StepResult,
  TaskControl,
} from '@overture-os/runtime';
import { Inject, Optional } from '@nestjs/common';

import { BaseAgent, type TurnWork } from '../agent/base-agent';
import { closesOpen, type StepPlan } from '../agent/step/prelude';
import { CLI_TURNS, ON_TEXT_DELTA } from '../agents.tokens';
import { MidStepQuestions } from '../mcp/mid-step-questions';
import type { OnTextDelta } from '../model/model-client';
import type { CallState } from '../session/call-state';
import { isQueuedMessage, runCliStep } from './cli-step';
import type { CliTurns } from './cli-turns';

/**
 * An agent whose turns a CLI on the user's computer runs: a conversation's root or a child of one. The CLI calls its
 * own model and tools, so the agent's step asks no model: it starts the turn on the computer or attaches to the one that
 * runs, writes its events into the history and runs the plugins' actions the CLI calls. A press of a button runs between
 * the turns, as in any conversation.
 */
export class CliAgent extends BaseAgent {
  @Inject(CLI_TURNS) readonly turns!: CliTurns;
  @Inject(SettingsRepository)
  readonly settingsRows!: Pick<SettingsRepository, 'read'>;
  /** Asks about the CLI's requests, hears the answers, and withdraws the cards of those that are gone. */
  @Inject(MidStepQuestions)
  readonly questions!: Pick<MidStepQuestions, 'ask' | 'hear'>;
  @Inject(TaskControl) readonly control!: Pick<TaskControl, 'stop'>;
  /** Keeps the messages an interrupt found in the queue. */
  @Inject(DelayedMessagesRepository)
  readonly delayedRows!: Pick<DelayedMessagesRepository, 'insert'>;
  /** The whole results of the actions the CLI called. */
  @Inject(ToolResultsRepository)
  readonly resultRows!: Pick<ToolResultsRepository, 'findForRun'>;
  /** Gets the text the CLI is writing. */
  @Optional()
  @Inject(ON_TEXT_DELTA)
  readonly onTextDelta?: OnTextDelta;

  /** The CLI's own calls it runs itself, and those of actions run beside its turn: only a press is left. */
  protected override callsToRun(plan: StepPlan): readonly CallState[] {
    return closesOpen(plan)
      ? []
      : plan.open.filter(({ origin }) => origin.kind === 'button');
  }

  /** A message to the CLI goes only into a turn, so one that came to this step waits for the next. */
  override toolStep(
    ...step: Parameters<BaseAgent['toolStep']>
  ): Promise<StepResult> {
    const [ctx] = step;
    ctx.leaveInQueue(ctx.messages.filter(isQueuedMessage));
    return super.toolStep(...step);
  }

  /** Its turn on the computer has to be stopped first. */
  protected override restsOnInterrupt(): boolean {
    return false;
  }

  protected override turnStep(
    ctx: StepContext,
    work: TurnWork,
  ): Promise<StepResult> {
    return runCliStep(this, ctx, work);
  }
}
