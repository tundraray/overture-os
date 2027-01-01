import { Inject } from '@nestjs/common';

import {
  ASK_USER_TOOL,
  READ_SKILL_TOOL,
  STOP_AGENT_TOOL,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
} from '@overture-os/contracts';
import { type StepMessage } from '@overture-os/runtime';

import { type AgentTool, type Attendance } from '../../tools';
import { chatTurns, FILES_AND_CODE, ModelAgent } from '../base';

import { TrainerTools } from './tools/trainer-tool-set';

/**
 * The trainer, the `trainer` task type: it improves an agent on its past tasks as the root of its own conversation, or
 * creates a new one with the user as a sub-agent of a chat. The order of its work is its prompt's; it checks versions
 * with `check_versions` in the background and answers the user meanwhile.
 */
export class Trainer extends ModelAgent {
  @Inject(TrainerTools) private readonly trainerTools!: TrainerTools;

  /** The tools of a training; a trainer under a chat also has those that create an agent. */
  protected override get kindTools(): readonly string[] {
    return [
      ...TRAINER_TOOLS,
      TRY_SCRIPT_TOOL,
      ASK_USER_TOOL,
      READ_SKILL_TOOL,
      STOP_AGENT_TOOL,
      ...FILES_AND_CODE,
      ...(this.task.parentId === null ? [] : TEST_RUN_TOOLS),
    ];
  }

  override get kindOwnTools(): readonly AgentTool[] {
    return this.trainerTools.tools;
  }

  /** It asks the user itself; nothing below it does. */
  protected override attendanceOf(): Attendance {
    return { kind: 'user' };
  }

  /** A trainer changes nothing of the user's for real. */
  override get usesPluginActions(): boolean {
    return false;
  }

  /** A user's message starts a new turn, as a chat's does. */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }
}
