import type { OutsideAgentTool } from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import { LIST_WORK_TOOL } from '@overture-os/contracts';
import { z } from 'zod';
import type { WorkOverviewService } from './work-overview.service';
import { workOverviewText } from './work-overview-text';
import { groupOf, WORK_GROUPS } from './work-state';

const DESCRIPTION = [
  "Everything the user has in progress, read now: your open activities with what they link to, the user's tasks with their conversations, active schedules, the agents you started and the user's chats, each once, with its state and why, the time of its last event, its term and its link.",
  'Call it for every question about what is going on, what waits for the user, what is ready, failed or overdue. The states change all the time, so call it again for each such question, also right after an earlier one: never answer from a list you read before.',
  'The first line has the number of all items. Name the items in the order of the list, those that wait for the user first, each with its link as it is written, never say that waiting work is going on, and tell who makes the next step: the user, you or the agents.',
  'Your own open cards stand before the items and are not among them.',
].join('\n');

const ListWorkArgsSchema = z.object({});

/**
 * `list_work` of the assistant: a thin adapter over `WorkOverviewService` for the owner of the call. Only the
 * assistant's class names it. The log holds no name from the overview.
 */
export function createListWorkTool(options: {
  readonly overviews: Pick<WorkOverviewService, 'overview'>;
  readonly logger: Logger;
}): OutsideAgentTool<z.infer<typeof ListWorkArgsSchema>> {
  const logger = options.logger.child({ service: 'assistant.list_work' });
  return {
    name: LIST_WORK_TOOL,
    readOnly: true,
    description: DESCRIPTION,
    argsSchema: ListWorkArgsSchema,
    mode: 'outside',
    async execute({ caller, callId }) {
      const startedAt = Date.now();
      const { ownerId, agentId, attendance } = caller;
      const overview = await options.overviews.overview({
        ownerId,
        scheduleId:
          attendance.kind === 'schedule' ? attendance.scheduleId : null,
      });
      const text = workOverviewText(overview);
      logger.info('work overview read', {
        ownerId,
        agentId,
        callId,
        items: overview.items.length,
        groups: Object.fromEntries(
          WORK_GROUPS.map((group) => [
            group,
            overview.items.filter(({ state }) => groupOf(state) === group)
              .length,
          ]),
        ),
        ownCards: overview.ownCards.length,
        durationMs: Date.now() - startedAt,
        textChars: text.length,
      });
      return { kind: 'done', outcome: 'success', text };
    },
  };
}
