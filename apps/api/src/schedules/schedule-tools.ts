import {
  HttpException,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';

import {
  done,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type ToolRefusal,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  ApiErrorSchema,
  LIST_SCHEDULES_TOOL,
  MANAGE_SCHEDULE_TOOL,
  SCHEDULE_ACCESS_DROPPED_LINE,
  ScheduleAccessSchema,
  ScheduleCallSchema,
  SchedulesErrorCodeSchema,
  ScheduleToolArgsSchema,
  type ScheduleBody,
  type ScheduleCall,
  type ScheduleToolArgs,
  type ScheduleView,
} from '@overture-os/contracts';
import { IdentityUsersRepository } from '@overture-os/db';
import { CLOCK, type Clock } from '@overture-os/runtime';

import { SchedulesService } from './schedules.service';

// ---------- Descriptions ----------

const LIST_DESCRIPTION = [
  "List the user's schedules and the current local date, day of the week and time.",
  'For each schedule: id, name, state, rule with its time zone, next run, agent, where it replies, access level and instruction.',
  'Call it before manage_schedule: to find the schedule the user means, to count dates like "tomorrow" from the local time, and to see whether such a schedule already exists.',
].join('\n');

const MANAGE_DESCRIPTION = [
  "Create, change, pause, resume or delete one of the user's schedules. It is done at once, without a confirmation.",
  'Before create, call list_schedules and do not create a schedule the list already has.',
  'A rule is in local time of the schedule\'s time zone: {kind:"once",date:"YYYY-MM-DD",time:"HH:MM"}, {kind:"daily",time}, {kind:"weekdays",days:[1..7, 1 is Monday],time}, {kind:"every_hours",hours}.',
  'A new schedule takes the time zone list_schedules shows unless the user named another; a change keeps the zone unless you pass timeZone.',
  'change: pass scheduleId and only the fields that change. pause, resume, delete: pass only scheduleId.',
  'A schedule made or changed here only reads when it runs: a change it would make is described in its answer. Full access, where a run makes changes without a person, is given only by the user in the schedule form; a change here sets a schedule back to read.',
  'The result starts with "Schedule <id>: <name>"; tell the user the name, the next run and where the runs write, as the result says it.',
].join('\n');

/** One text for a malformed, missing, another's and deleted id: the chat learns nothing of other schedules. */
const NOT_FOUND_TEXT =
  'scheduleId: there is no schedule with this id among your schedules';

// ---------- Text ----------

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** `YYYY-MM-DD HH:MM, <weekday>` of an instant in a time zone. */
function localTime(instant: Date, timeZone: string): string {
  const local = Temporal.Instant.fromEpochMilliseconds(
    instant.getTime(),
  ).toZonedDateTimeISO(timeZone);
  const time = local.toPlainTime().toString({ smallestUnit: 'minute' });
  return `${local.toPlainDate().toString()} ${time}, ${WEEKDAYS[local.dayOfWeek - 1]}`;
}

function nextRunLine(view: ScheduleView): string {
  if (view.nextRunAt === null)
    return `No next run: the schedule is ${view.state}.`;
  return `Next run: ${localTime(new Date(view.nextRunAt), view.timeZone)} (${view.timeZone}).`;
}

/** Where the saved schedule's runs write, as the conversation of the call sees it. */
function placeLine({ target, conversation }: ScheduleView, rootId: string) {
  if (target === 'new_conversation')
    return 'Runs write to a new conversation each time.';
  return `Runs write to ${conversation?.id === rootId ? 'this' : 'another'} conversation.`;
}

function scheduleText(view: ScheduleView): string {
  return [
    `- id: ${view.id}`,
    `  name: ${view.name}`,
    `  state: ${view.state}${view.pausedBecause === null ? '' : ` (${view.pausedBecause})`}`,
    `  rule: ${JSON.stringify(view.rule)} in ${view.timeZone}`,
    `  next run: ${view.nextRunAt === null ? 'none' : localTime(new Date(view.nextRunAt), view.timeZone)}`,
    `  agent: ${view.agent === null ? 'the chat agent' : `${view.agent.id} ${view.agent.name}${view.agent.available ? '' : ' (unavailable)'}`}`,
    `  replies: ${[view.target, view.conversation?.id, view.conversation?.deleted && '(deleted)'].filter(Boolean).join(' ')}`,
    `  access: ${view.access}`,
    `  instruction: ${view.instruction}`,
  ].join('\n');
}

// ---------- Refusals ----------

/**
 * The refusal of a service error: the model reads the field and the rule.
 * Anything else than the service's own answer is thrown on.
 */
function refusalOf(error: unknown): ToolRefusal {
  if (!(error instanceof HttpException)) throw error;
  const answer = ApiErrorSchema.parse(error.getResponse());
  const code = SchedulesErrorCodeSchema.parse(answer.errorCode);
  switch (code) {
    case 'SCHEDULE_NOT_FOUND':
      return refused(NOT_FOUND_TEXT);
    case 'RECORD_NOT_FOUND':
      return refused(
        'agentId: there is no agent with this id among the agents the user can choose in «+»',
        'agent_not_visible',
      );
    case 'THREAD_NOT_FOUND':
      return refused(
        'target: this conversation cannot take the runs of a schedule; use new_conversation',
      );
    case 'SCHEDULE_NOT_RUNNABLE':
      return refused(
        'scheduleId: this schedule cannot be resumed: it is completed, or its conversation is deleted and it needs a change first',
      );
    case 'VALIDATION_FAILED':
    case 'INVALID_CURSOR':
      return refused([answer.message].flat().join('; '));
  }
}

// ---------- Tools ----------

/** What the tools read of their caller: the user and the call's conversation. */
type Caller = { readonly ownerId: string; readonly rootId: string };

/** What a call did: its result, the schedule and whether the change took full access away. */
interface Acted {
  readonly text: string;
  readonly scheduleId: string;
  readonly accessDropped: boolean;
}

/** The first line of a result names the schedule. */
const headLine = ({ id, name }: ScheduleView): string =>
  `Schedule ${id}: ${name}`;

const ListSchedulesArgsSchema = z.object({});

/**
 * `list_schedules` and `manage_schedule` of the main chat: built-in, `rootOnly` and `in_commit`, so the schedule row
 * and the call's result commit together with the step. Each is a thin adapter over `SchedulesService`, the methods the
 * form's routes call: the rule, the agent, the conversation, the zone and the access level are checked there. Both act
 * for `caller.ownerId` only. The log never names the instruction.
 */
@Injectable()
export class ScheduleTools implements OnModuleInit {
  private readonly logger: Logger;

  private readonly listSchedules: InCommitAgentTool<
    z.infer<typeof ListSchedulesArgsSchema>,
    string
  > = {
    name: LIST_SCHEDULES_TOOL,
    readOnly: true,
    description: LIST_DESCRIPTION,
    argsSchema: ListSchedulesArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    prepare: async ({ caller }) => {
      const { timeZone } = await this.schedules.chatDefaults(caller.ownerId);
      const list = (await this.schedules.list(caller.ownerId)).schedules;
      return [
        `Now: ${localTime(this.clock.now(), timeZone)} (${timeZone})`,
        list.length === 0
          ? 'Schedules: none'
          : `Schedules (${list.length}):\n${list.map(scheduleText).join('\n')}`,
      ].join('\n');
    },
    execute: async ({ prepared }) => done(prepared),
  };

  private readonly manageSchedule: InCommitAgentTool<ScheduleToolArgs> = {
    name: MANAGE_SCHEDULE_TOOL,
    description: MANAGE_DESCRIPTION,
    argsSchema: ScheduleToolArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    // A schedule's run changes no schedule, at any access level: the tools step refuses its call before `execute`.
    attendedOnly: true,
    // The instruction is the user's text: only what names the call goes to the log.
    loggedArgs: ({ action, scheduleId, rule, target }) => ({
      action,
      scheduleId,
      ruleKind: rule?.kind,
      target,
    }),
    execute: async ({ args, caller, callId }) => {
      try {
        const acted = await this.act(ScheduleCallSchema.parse(args), caller);
        // The runner's record of the call has neither the schedule a create made nor the access a change took away.
        this.logger.info('schedule tool call', {
          agentId: caller.agentId,
          callId,
          scheduleId: acted.scheduleId,
          accessDropped: acted.accessDropped,
        });
        return done(acted.text);
      } catch (error) {
        return refusalOf(error);
      }
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly schedules: SchedulesService,
    /** Tells the assistant's conversation: its id is issued to a user. */
    private readonly users: IdentityUsersRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'schedules.chat_tools' });
  }

  onModuleInit(): void {
    this.registry.register(this.listSchedules);
    this.registry.register(this.manageSchedule);
  }

  /**
   * Where a named target puts the runs: whatever the model named, a schedule made or moved from the assistant's
   * conversation comes to it.
   */
  private async placeOf(
    named: ScheduleBody['target'],
    { rootId }: Caller,
  ): Promise<Pick<ScheduleBody, 'target' | 'conversationId'>> {
    if (
      named === 'this_conversation' ||
      (await this.users.assistantOwner(rootId)) !== undefined
    )
      return { target: 'this_conversation', conversationId: rootId };
    return { target: named, conversationId: null };
  }

  /** The body of a change: the saved one with the named fields over it, always `read`. */
  private async changeBody(
    call: Extract<ScheduleCall, { action: 'change' }>,
    caller: Caller,
  ): Promise<{ body: ScheduleBody; was: ScheduleBody }> {
    const saved = await this.schedules.savedBody(
      call.scheduleId,
      caller.ownerId,
    );
    const was = saved.body;
    // A target names the conversation of the call; without one a deleted conversation moves to it.
    const target =
      call.target ??
      (was.target === 'this_conversation' && saved.conversationDeleted
        ? 'this_conversation'
        : undefined);
    const place =
      target === undefined
        ? { target: was.target, conversationId: was.conversationId }
        : await this.placeOf(target, caller);
    return {
      was,
      body: {
        name: call.name ?? was.name,
        instruction: call.instruction ?? was.instruction,
        agentId: call.agentId === undefined ? was.agentId : call.agentId,
        rule: call.rule ?? was.rule,
        timeZone: call.timeZone ?? was.timeZone,
        ...place,
        language: was.language,
        access: ScheduleAccessSchema.enum.read,
      },
    };
  }

  /** Runs the action through the service; the result's first line names the schedule. */
  private async act(call: ScheduleCall, caller: Caller): Promise<Acted> {
    const { ownerId } = caller;
    switch (call.action) {
      case 'create': {
        const defaults = await this.schedules.chatDefaults(ownerId);
        const view = await this.schedules.create(
          ownerId,
          {
            ...(call.name === undefined ? {} : { name: call.name }),
            instruction: call.instruction,
            agentId: call.agentId ?? null,
            rule: call.rule,
            timeZone: call.timeZone ?? defaults.timeZone,
            ...(await this.placeOf(call.target, caller)),
            language: defaults.language,
            access: ScheduleAccessSchema.enum.read,
          },
          'chat_tool',
        );
        return {
          text: [
            headLine(view),
            `Created. ${nextRunLine(view)}`,
            placeLine(view, caller.rootId),
          ].join('\n'),
          scheduleId: view.id,
          accessDropped: false,
        };
      }
      case 'change': {
        const { scheduleId } = call;
        const { body, was } = await this.changeBody(call, caller);
        const view = await this.schedules.update(
          scheduleId,
          ownerId,
          body,
          'chat_tool',
        );
        const accessDropped = was.access === ScheduleAccessSchema.enum.full;
        return {
          text: [
            headLine(view),
            ...(accessDropped ? [SCHEDULE_ACCESS_DROPPED_LINE] : []),
            `Changed. ${nextRunLine(view)}`,
            placeLine(view, caller.rootId),
          ].join('\n'),
          scheduleId,
          accessDropped,
        };
      }
      case 'pause': {
        const { scheduleId } = call;
        const view = await this.schedules.pause(scheduleId, ownerId);
        return {
          text: [headLine(view), 'Paused.'].join('\n'),
          scheduleId,
          accessDropped: false,
        };
      }
      case 'resume': {
        const { scheduleId } = call;
        const view = await this.schedules.resume(scheduleId, ownerId);
        return {
          text: [
            headLine(view),
            `Resumed. ${nextRunLine(view)}`,
            placeLine(view, caller.rootId),
          ].join('\n'),
          scheduleId,
          accessDropped: false,
        };
      }
      case 'delete': {
        const { scheduleId } = call;
        const view = await this.schedules.get(scheduleId, ownerId);
        await this.schedules.delete(scheduleId, ownerId);
        return {
          text: [headLine(view), 'Deleted.'].join('\n'),
          scheduleId,
          accessDropped: false,
        };
      }
    }
  }
}
