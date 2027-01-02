import type {
  ControlOperations,
  ConversationFiles,
  ConversationOperations,
  InCommitAgentTool,
  ToolCaller,
  ToolRegistry,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import { CHAT_TASK_TYPE, type TrackerAccess } from '@overture-os/contracts';
import type {
  AssistantActivitiesRepository,
  ConversationsRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';

import type { ConversationsService } from '../chat/threads/conversations.service';

import type { ActivityFeedService } from './activity-feed.service';
import { SteeringTools } from './steering-tools';
import type { WorkOverviewService } from './work-overview.service';

const TARGET = '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40';

/** Runs one tool in a task's run at its time: its result and the actions that reached the target conversation. */
async function runByTask(toolName: string, access: TrackerAccess) {
  const reached: string[] = [];
  const logger = { child: () => logger, info: () => undefined };
  const registered: InCommitAgentTool<unknown>[] = [];

  new SteeringTools(
    {
      register: (tool: InCommitAgentTool<unknown>) => registered.push(tool),
    } as unknown as ToolRegistry,
    {
      root: async () => ({
        rootId: TARGET,
        ownerId: 'user-1',
        type: CHAT_TASK_TYPE,
        title: 'Orders',
      }),
    } as unknown as ConversationOperations,
    {
      stop: async () => {
        reached.push('stop');
        return [];
      },
    } as unknown as ControlOperations,
    {
      sendWithoutKey: async () => {
        reached.push('message');
        return { messageId: 'm-1' };
      },
    } as unknown as ConversationsService,
    {
      setFollowedByAssistant: async (_rootId: string, followed: boolean) => {
        reached.push(followed ? 'follow' : 'unfollow');
      },
    } as unknown as ConversationsRepository,
    { listUnfinished: async () => [] } as unknown as RuntimeTasksRepository,
    {} as AssistantActivitiesRepository,
    {} as ActivityFeedService,
    {} as WorkOverviewService,
    {} as ConversationFiles,
    logger as unknown as Logger,
  ).onModuleInit();

  const tool = registered.find(({ name }) => name === toolName);

  const result = await tool?.execute({
    args: { link: `/chat/${TARGET}`, message: 'only the first', follow: true },
    callId: 'call-1',
    caller: {
      agentId: 'assistant-1',
      ownerId: 'user-1',
      attendance: { kind: 'tracker_task', trackerTaskId: 'night', access },
    } as ToolCaller,
  } as never);

  return { result, reached };
}

describe('steering tools in the run of a task at its time', () => {
  it.each([
    { tool: 'message_conversation', actions: ['message'] },
    { tool: 'stop_conversation', actions: ['stop', 'unfollow'] },
    { tool: 'follow_conversation', actions: ['follow'] },
  ])(
    '$tool runs with full access and is refused with read access',
    async ({ tool, actions }) => {
      const full = await runByTask(tool, 'full');
      expect(full.result).toMatchObject({ kind: 'done', outcome: 'success' });
      expect(full.reached).toEqual(actions);

      const read = await runByTask(tool, 'read');

      expect(read.result).toMatchObject({
        kind: 'refused',
        reason: 'unattended',
      });

      expect(read.reached).toEqual([]);
    },
  );
});
