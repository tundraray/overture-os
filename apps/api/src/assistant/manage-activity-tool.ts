import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import {
  done,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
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
  type ActivityCall,
  type ActivityToolArgs,
  type TaskConfirmationContent,
} from '@overture-os/contracts';
import {
  AssistantActivitiesRepository,
  type ActivityRow,
} from '@overture-os/db';

import { ActivitiesService } from './activities.service';
import { ActivityLinksService } from './activity-links.service';

const DESCRIPTION = [
  'Keep your activities: the goals of the user you work on over time. The user follows them on the tab "Activity" and cannot edit them there.',
  `They are not the tasks of the user, which ${MANAGE_TASK_TOOL} changes, and not your own list of steps, which task_create and task_update keep.`,
  'start opens an activity with its title, goal and first entry. update writes an entry and changes the fields you name. Both are done at once.',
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

/**
 * `manage_activity` of the assistant over `ActivitiesService`, for the owner of the call: the activity and its entry
 * commit with the step. Only the assistant's class names it. The log holds no title, goal, entry or link.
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
        const content: TaskConfirmationContent = {
          action: 'delete',
          title: row.title,
          subtasks: 0,
        };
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
      const written = (id: string, line: string) =>
        done(`Activity: ${activityPath(rootId, id)}\n${line}`);

      if (call.action === 'delete') {
        const id = activityIdOf(call.activity);
        if (id === undefined || !(await this.rows.delete(id, ownerId)))
          return NOT_FOUND;
        this.logger.info('activity deleted', { ...log, activityId: id });
        return written(id, 'Deleted.');
      }

      const row =
        call.action === 'start'
          ? await this.activities.start(ownerId, { ...call, links: prepared })
          : await this.updated(call, ownerId, prepared);
      if (row === undefined) return NOT_FOUND;
      this.logger.info('activity written', {
        ...log,
        activityId: row.id,
        status: row.status,
        links: prepared.length,
      });
      return written(
        row.id,
        `Status: ${row.status}. Links kept: ${prepared.length} of ${call.links?.length ?? 0}.`,
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly activities: ActivitiesService,
    private readonly rows: AssistantActivitiesRepository,
    private readonly links: ActivityLinksService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'assistant.manage_activity' });
  }

  onModuleInit(): void {
    this.registry.register(this.tool);
  }

  /** `undefined` — the address names no activity of the user. */
  private async updated(
    call: Extract<ActivityCall, { action: 'update' }>,
    ownerId: string,
    kept: readonly string[],
  ): Promise<ActivityRow | undefined> {
    const id = activityIdOf(call.activity);
    return id === undefined
      ? undefined
      : this.activities.update(id, ownerId, { ...call, links: kept });
  }
}
