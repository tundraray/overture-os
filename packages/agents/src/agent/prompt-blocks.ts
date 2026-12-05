import {
  parseSettingsValue,
  type ScheduleAccess,
  ScheduleAccessSchema,
  type SettingsValue,
} from '@overture-os/contracts';
import {
  ConversationTasksRepository,
  IdentityUsersRepository,
  MemoriesRepository,
  SchedulesRepository,
  SettingsRepository,
} from '@overture-os/db';
import type { Logger } from '@overture-os/common';
import { CLOCK, type Clock, type StepContext } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { memoryBlock } from '../tools/memory/memory-tools';
import { readToolResultSettings } from '../tools/results/large-result';
import { agentOwner } from './agent-state';
import { type TurnContext, turnContextOf } from './step/turn-context';

/** The line before the administrator's text (agent-guidance design-server.md, KD-3): no envelope, it is instructions. */
const ORGANISATION_HEADING =
  "Instructions from your organisation's administrator, for every agent:";
/** The line before the text of the employee the task runs for. */
const PERSONAL_HEADING = 'Instructions from the employee you work for:';

/** The two instruction blocks of a model step, each `null` when its text is empty (AC-03.2, AC-04.7). */
export interface InstructionBlocks {
  readonly organisation: string | null;
  readonly personal: string | null;
}

function block(heading: string, text: string): string | null {
  return text === '' ? null : `${heading}\n${text}`;
}

/**
 * The data of the blocks of a model or compaction call (step-prompt-block.md), read fresh before every call and
 * never kept (ADR-0023): the instructions, the turn context, the memory index, the session's task list for the state
 * message, a schedule's access level and the settings of large results.
 */
@Injectable()
export class PromptBlocks {
  constructor(
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    /** The owner's personal instruction (agent-guidance KD-4) and his name and zone (turn-context KD-1). */
    @Inject(IdentityUsersRepository)
    private readonly userRows: Pick<
      IdentityUsersRepository,
      'instructions' | 'turnProfile'
    >,
    @Inject(MemoriesRepository)
    private readonly memoryRows: Pick<MemoriesRepository, 'index'>,
    /** The schedule whose mark the conversation's last message carries (improvements KD-2). */
    @Inject(SchedulesRepository)
    private readonly scheduleRows: Pick<SchedulesRepository, 'findOwned'>,
    @Inject(ConversationTasksRepository)
    private readonly sessionTaskRows: Pick<ConversationTasksRepository, 'list'>,
    /** The date of the turn context block (turn-context KD-1); the tests fix it. */
    @Inject(CLOCK) private readonly clock: Pick<Clock, 'now'>,
  ) {}

  /**
   * The organisation's and the task owner's instructions (KD-4): the key `organisation_instructions` and the owner's
   * `instructions` — the employee the run is for, not the version's author (AC-04.2). The log carries lengths only.
   */
  async instructions(ctx: StepContext): Promise<InstructionBlocks> {
    const ownerId = agentOwner(ctx);
    const row = await this.settingsRows.read('organisation_instructions');
    const organisation = parseSettingsValue(
      'organisation_instructions',
      row.value,
    ).text;
    const personal = await this.userRows.instructions(ownerId);
    if (personal === undefined)
      throw new Error(
        `Agent task ${ctx.taskId} has an unknown owner ${ownerId}`,
      );
    ctx.logger.info('instruction blocks read', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId,
      stepNo: ctx.stepNo,
      organisationChars: organisation.length,
      personalChars: personal.length,
    });
    return {
      organisation: block(ORGANISATION_HEADING, organisation),
      personal: block(PERSONAL_HEADING, personal),
    };
  }

  /**
   * The turn context of a step (KD-1, NFR-02): by the owner of the step's task only — his name and zone, and the zone
   * of `scheduleId`, the schedule whose mark the root's last message carries (`messageMarksOf`, read once by the
   * step); a deleted schedule's turn takes the employee's zone.
   */
  async turnContext(
    ctx: StepContext,
    scheduleId: string | null,
  ): Promise<TurnContext> {
    const ownerId = agentOwner(ctx);
    const profile = await this.userRows.turnProfile(ownerId);
    if (profile === undefined)
      throw new Error(
        `Agent task ${ctx.taskId} has an unknown owner ${ownerId}`,
      );
    const schedule =
      scheduleId === null
        ? undefined
        : await this.scheduleRows.findOwned(scheduleId, ownerId);
    const context = turnContextOf({
      now: this.clock.now(),
      scheduleZone: schedule?.schedule.timeZone ?? null,
      employeeZone: profile.timeZone,
      systemZone: Temporal.Now.timeZoneId(),
      name: profile.name,
    });
    ctx.logger.info('turn context read', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId,
      stepNo: ctx.stepNo,
      timeZone: context.timeZone,
      zoneSource: context.zoneSource,
    });
    return context;
  }

  /** The memory block of a step (`memoryBlock`): the same records give the same text in the model and compaction steps. */
  memory(
    caller: Parameters<typeof memoryBlock>[1],
    logger: Logger,
  ): Promise<string | null> {
    return memoryBlock(
      { memoryRows: this.memoryRows, settingsRows: this.settingsRows },
      caller,
      logger,
    );
  }

  /** The session's task list, for the state message of every model call (context-compaction KD-6). */
  taskList(taskId: string): ReturnType<ConversationTasksRepository['list']> {
    return this.sessionTaskRows.list(taskId);
  }

  /**
   * The access level of a schedule, read by its id and the owner; a deleted or another's schedule reads as none:
   * `read` (chat-scheduling KD-3).
   */
  async scheduleAccess(
    scheduleId: string,
    ownerId: string,
  ): Promise<ScheduleAccess> {
    const schedule = await this.scheduleRows.findOwned(scheduleId, ownerId);
    return schedule === undefined
      ? ScheduleAccessSchema.enum.read
      : ScheduleAccessSchema.parse(schedule.schedule.access);
  }

  /** The settings of large results: the compaction's previews and a `task` ending's threshold (tool-result-reading R-5). */
  toolResultSettings(): Promise<SettingsValue<'tool_result_settings'>> {
    return readToolResultSettings(this.settingsRows);
  }
}
