import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import {
  done,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type ToolRefusal,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  ActivityCallSchema,
  activityPath,
  ActivityToolArgsSchema,
  AGENTS_TOOL_CONFIRMATION,
  MANAGE_ACTIVITY_TOOL,
  MANAGE_TASK_TOOL,
  parsePath,
  TASK_ACCESS_DROPPED_LINE,
  TrackerAccessSchema,
  type ActivityCall,
  type ActivityToolArgs,
  type TrackerDeletionContent,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  Db,
  TrackerTasksRepository,
  type ActivityRow,
  type TrackerTaskRow,
} from '@overture-os/db';
import { inSavepoint } from '@overture-os/runtime';

import {
  NO_RULE,
  RULE_FORMS,
  timeLines,
  timeRefusalOf,
  whenWith,
} from '../tracker/time-in-words';
import { whenOf } from '../tracker/tracker-view';
import { TrackerService } from '../tracker/tracker.service';

import { ActivitiesService } from './activities.service';
import { ActivityLinksService } from './activity-links.service';
import { isOpen } from './activity-state';

const DESCRIPTION = [
  'Keep your activities: the goals of the user you work on over time. The user follows them on the tab "Activity" and cannot edit them there.',
  `They are not the tasks of the user, which he keeps on the page "Tasks" and you change with ${MANAGE_TASK_TOOL}, and not your own list of steps, which task_create and task_update keep.`,
  'start opens an activity with its title, goal and first entry. update writes an entry and changes the fields you name. Both are done at once.',
  'With a rule the goal comes into this conversation as a message at that time, and you do it and answer here. Use it when the user asks you to remind them, to check something again and again or to report here; other work at a time is a task of the user.',
  RULE_FORMS,
  'At its time you only read. An activity with a repeated rule stays in_progress between its runs; done, failed and cancelled remove its time.',
  'A closed activity runs again only when update names both a rule and the status in_progress.',
  'delete removes an activity with its entries after the user confirms it on a card; what the entries link to stays.',
  'links names what the entry is about, by its address or by the id a tool gave you. The result says how many links are kept: one to nothing the user can open is left out.',
].join('\n');

const NOT_FOUND = refused(
  'activity: the user has no such activity. Take its address from your activities.',
);

/** The id an activity's address names; `undefined` for any other text. */
function activityIdOf(address: string | undefined): string | undefined {
  const target = address === undefined ? null : parsePath(address);
  return target?.kind === 'activity' ? target.id : undefined;
}

/** An activity after a call wrote it. */
interface Written {
  readonly row: ActivityRow;
  readonly work: TrackerTaskRow;
  /** Its runs had full access, and the call took it away. */
  readonly accessDropped: boolean;
}

/**
 * `manage_activity` of the assistant over `ActivitiesService` and, for its time, `TrackerService`, for the owner of the
 * call: the activity and its entry commit with the step. Only the assistant's class names it. The log holds no title, goal, entry or link.
 */
@Injectable()
export class ManageActivityTool implements OnModuleInit {
  private readonly logger: Logger;

  private readonly tool: InCommitAgentTool<
    ActivityToolArgs,
    readonly string[]
  > = {
    name: MANAGE_ACTIVITY_TOOL,
    description: DESCRIPTION,
    argsSchema: ActivityToolArgsSchema,
    mode: 'in_commit',
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: ({ action }) => action === 'delete',
      editableArgs: false,
      review: async ({ activity }, { ownerId }) => {
        const id = activityIdOf(activity);

        const row =
          id === undefined ? undefined : await this.rows.findOwned(id, ownerId);

        if (row === undefined) return NOT_FOUND;

        const content: TrackerDeletionContent = { title: row.title };
        return { kind: 'card', content };
      },
    },
    loggedArgs: ({ action, activity, status, links: given }) => ({
      action,
      activityId: activityIdOf(activity),
      status,
      links: given?.length ?? 0,
    }),
    /** The addresses of the records the links name, read before the transaction. */
    prepare: ({ args, caller: { ownerId, rootId } }) =>
      this.links.addressesOf(args.links ?? [], {
        ownerId,
        assistantId: rootId,
      }),
    execute: async ({ args, caller, callId, prepared }) => {
      const { ownerId, rootId, agentId } = caller;
      const call = ActivityCallSchema.parse(args);
      const log = { agentId, callId, action: call.action };

      const written = (id: string, ...lines: readonly string[]) =>
        done([`Activity: ${activityPath(rootId, id)}`, ...lines].join('\n'));

      if (call.action === 'delete') {
        const id = activityIdOf(call.activity);
        if (id === undefined || !(await this.rows.delete(id, ownerId))) {
          return NOT_FOUND;
        }

        this.logger.info('activity deleted', { ...log, activityId: id });
        return written(id, 'Deleted.');
      }

      // A refused time takes the entry back with it.
      const result = await inSavepoint(this.db, () =>
        this.write(call, ownerId, prepared),
      );

      if (!result.ok) {
        const refusal = timeRefusalOf(result.error);
        if (refusal === undefined) throw result.error;

        return refusal;
      }
      if ('kind' in result.value) return result.value;

      const { row, work, accessDropped } = result.value;

      this.logger.info('activity written', {
        ...log,
        activityId: row.id,
        status: row.status,
        links: prepared.length,
        nextRunAt: work.nextRunAt,
        accessDropped,
      });

      const when = whenOf(work);
      return written(
        row.id,
        `Status: ${row.status}. Links kept: ${prepared.length} of ${call.links?.length ?? 0}.`,
        ...(accessDropped ? [TASK_ACCESS_DROPPED_LINE] : []),
        ...(when === null ? [] : timeLines(when, work)),
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly activities: ActivitiesService,
    private readonly rows: AssistantActivitiesRepository,
    private readonly links: ActivityLinksService,
    private readonly db: Db,
    private readonly works: TrackerTasksRepository,
    private readonly tracker: TrackerService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'assistant.manage_activity' });
  }

  onModuleInit(): void {
    this.registry.register(this.tool);
  }

  /** Writes the entry, the named fields and the time; a new goal or time leaves the runs only read access. */
  private async write(
    call: Exclude<ActivityCall, { action: 'delete' }>,
    ownerId: string,
    links: readonly string[],
  ): Promise<Written | ToolRefusal> {
    const { rule, timeZone, endDate, goal } = call;

    const id =
      call.action === 'start' ? undefined : activityIdOf(call.activity);

    const saved =
      id === undefined ? undefined : await this.works.findWork(id, ownerId);

    const when =
      rule === null
        ? null
        : whenWith(
            saved === undefined ? null : whenOf(saved),
            { rule, timeZone, endDate },
            await this.tracker.timeZoneOf(ownerId),
          );

    if (when === null && rule !== null) return NO_RULE;

    const row = await this.writeEntry(call, id, ownerId, links);
    if (row === undefined) return NOT_FOUND;

    const work = await this.tracker.updateActivityTime(row.id, ownerId, {
      when: isOpen(row.status) ? when : null,
      paused: call.action === 'update' ? call.paused : undefined,
      access:
        when === undefined && goal === undefined
          ? undefined
          : TrackerAccessSchema.enum.read,
    });

    return {
      row,
      work,
      accessDropped: saved !== undefined && saved.access !== work.access,
    };
  }

  /** `undefined` — the address names no activity of the user. */
  private async writeEntry(
    call: Exclude<ActivityCall, { action: 'delete' }>,
    id: string | undefined,
    ownerId: string,
    links: readonly string[],
  ): Promise<ActivityRow | undefined> {
    if (call.action === 'start') {
      return this.activities.start(ownerId, { ...call, links });
    }

    return id === undefined
      ? undefined
      : this.activities.update(id, ownerId, { ...call, links });
  }
}
