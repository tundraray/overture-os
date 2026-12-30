import { SettingsRepository } from '@overture-os/db';
import type { StepContext, StepResult } from '@overture-os/runtime';
import { Inject, Optional } from '@nestjs/common';

import { BaseAgent, type TurnWork } from '../agent/base-agent';
import { CLI_TURNS, ON_TEXT_DELTA } from '../agents.tokens';
import type { OnTextDelta } from '../model/model-client';
import type { CallState } from '../session/call-state';
import { runCliStep } from './cli-step';
import type { CliTurns } from './cli-turns';

/**
 * An agent whose turns a CLI on the user's computer runs: a conversation's root or a child of one. The CLI calls its
 * own model and tools, so the agent's step runs no call and asks no model: it starts the turn on the computer or
 * attaches to the one that runs, and writes its events into the history.
 */
export class CliAgent extends BaseAgent {
  @Inject(CLI_TURNS) readonly turns!: CliTurns;
  @Inject(SettingsRepository)
  readonly settingsRows!: Pick<SettingsRepository, 'read'>;
  /** Gets the text the CLI is writing. */
  @Optional()
  @Inject(ON_TEXT_DELTA)
  readonly onTextDelta?: OnTextDelta;

  /** The CLI runs its calls itself: the platform never does. */
  protected override callsToRun(): readonly CallState[] {
    return [];
  }

  protected override turnStep(
    ctx: StepContext,
    work: TurnWork,
  ): Promise<StepResult> {
    return runCliStep(this, ctx, work);
  }
}
