import type { InCommitAgentTool, ToolRunResult } from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import {
  type ActivityCall,
  ActivityCallSchema,
  activityPath,
  type ActivityToolArgs,
  ActivityToolArgsSchema,
  AGENTS_TOOL_CONFIRMATION,
  MANAGE_ACTIVITY_TOOL,
  MANAGE_TASK_TOOL,
  parsePath,
  type TaskConfirmationContent,
} from '@overture-os/contracts';
import type {
  ActivityRow,
  AssistantActivitiesRepository,
} from '@overture-os/db';
import type { ActivitiesService } from './activities.service';
import type { ActivityLinksService } from './activity-links.service';

const DESCRIPTION = [
  'Keep your activities: the goals of the user you work on over time. The user follows them on the tab "Activity" and cannot edit them there.',
  `They are not the tasks of the user, which ${MANAGE_TASK_TOOL} changes, and not your own list of steps, which task_create and task_update keep.`,
  'start opens an activity with its title, goal and first entry. update writes an entry and changes the fields you name. Both are done at once.',
  'delete removes an activity with its entries after the user confirms it on a card; what the entries link to stays.',
  'links names what the entry is about, by its address or by the id a tool gave you. The result says how many links are kept: one to nothing the user can open is left out.',
].join('\n');

const NOT_FOUND = {
  kind: 'refused',
  reason: 'invalid_arguments',
  text: 'activity: the user has no such activity. Take its address from your activities.',
} as const;

/** The id an activity's address names; `undefined` for any other text. */
function activityIdOf(address: string | undefined): string | undefined {
  const target = address === undefined ? null : parsePath(address);
  return target?.kind === 'activity' ? target.id : undefined;
}

/**
 * `manage_activity` of the assistant over `ActivitiesService`, for the owner of the call: the activity and its entry
 * commit with the step. Only the assistant's class names it. The log holds no title, goal, entry or link.
 */
export function createManageActivityTool(options: {
  readonly activities: Pick<ActivitiesService, 'start' | 'update'>;
  readonly rows: Pick<AssistantActivitiesRepository, 'findOwned' | 'delete'>;
  readonly links: Pick<ActivityLinksService, 'addressesOf'>;
  readonly logger: Logger;
}): InCommitAgentTool<ActivityToolArgs, readonly string[]> {
  const { activities, rows, links } = options;
  const logger = options.logger.child({ service: 'assistant.manage_activity' });

  /** `undefined` — the address names no activity of the user. */
  async function updated(
    call: Extract<ActivityCall, { action: 'update' }>,
    ownerId: string,
    kept: readonly string[],
  ): Promise<ActivityRow | undefined> {
    const id = activityIdOf(call.activity);
    return id === undefined
      ? undefined
      : activities.update(id, ownerId, { ...call, links: kept });
  }

  return {
    name: MANAGE_ACTIVITY_TOOL,
    description: DESCRIPTION,
    argsSchema: ActivityToolArgsSchema,
    mode: 'in_commit',
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: ({ action }) => action === 'delete',
      editableArgs: false,
      async review({ activity }, { ownerId }) {
        const id = activityIdOf(activity);
        const row =
          id === undefined ? undefined : await rows.findOwned(id, ownerId);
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
      links.addressesOf(args.links ?? [], { ownerId, assistantId: rootId }),
    async execute({ args, caller, callId, prepared = [] }) {
      const { ownerId, rootId, agentId } = caller;
      const call = ActivityCallSchema.parse(args);
      const log = { agentId, callId, action: call.action };
      const done = (id: string, line: string): ToolRunResult => ({
        kind: 'done',
        outcome: 'success',
        text: `Activity: ${activityPath(rootId, id)}\n${line}`,
      });

      if (call.action === 'delete') {
        const id = activityIdOf(call.activity);
        if (id === undefined || !(await rows.delete(id, ownerId)))
          return NOT_FOUND;
        logger.info('activity deleted', { ...log, activityId: id });
        return done(id, 'Deleted.');
      }

      const row =
        call.action === 'start'
          ? await activities.start(ownerId, { ...call, links: prepared })
          : await updated(call, ownerId, prepared);
      if (row === undefined) return NOT_FOUND;
      logger.info('activity written', {
        ...log,
        activityId: row.id,
        status: row.status,
        links: prepared.length,
      });
      return done(
        row.id,
        `Status: ${row.status}. Links kept: ${prepared.length} of ${call.links?.length ?? 0}.`,
      );
    },
  };
}
