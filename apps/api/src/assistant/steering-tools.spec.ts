import type {
  ControlOperations,
  ConversationFiles,
  ConversationOperations,
  InCommitAgentTool,
  ToolCaller,
  ToolRegistry,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import {
  activityPath,
  CHAT_TASK_TYPE,
  type TrackerAccess,
} from '@overture-os/contracts';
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
const OWN_ACTIVITY = '0b7e4d2c-91a5-4f63-8c1e-5d2a9b3f6e02';
const FOREIGN_ACTIVITY = 'c3a9e8f1-7b24-4d0e-a6f5-1e8d2c4b9a03';

/** The activities of two users by their ids. */
const OWNER_OF = new Map([
  [OWN_ACTIVITY, 'user-1'],
  [FOREIGN_ACTIVITY, 'user-2'],
]);

/** Runs one tool for `user-1`: its result, the actions that reached other conversations and the messages sent. */
async function runTool(
  toolName: string,
  attendance: ToolCaller['attendance'],
  activity?: string,
) {
  const reached: string[] = [];
  const sent: object[] = [];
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
      sendWithoutKey: async (
        _conversationId: string,
        _ownerId: string,
        message: object,
        options: object,
      ) => {
        reached.push('message');
        sent.push({ ...message, ...options });
        return { messageId: 'm-1' };
      },
    } as unknown as ConversationsService,
    {
      setFollowedByAssistant: async (_rootId: string, followed: boolean) => {
        reached.push(followed ? 'follow' : 'unfollow');
      },
    } as unknown as ConversationsRepository,
    { listUnfinished: async () => [] } as unknown as RuntimeTasksRepository,
    {
      findOwned: async (id: string, ownerId: string) =>
        OWNER_OF.get(id) === ownerId ? { id, title: 'Deliveries' } : undefined,
    } as unknown as AssistantActivitiesRepository,
    { read: async () => [] } as unknown as ActivityFeedService,
    { timeZone: async () => 'UTC' } as unknown as WorkOverviewService,
    {
      upload: async () => {
        reached.push('file');
        return { id: 'file-1' };
      },
    } as unknown as ConversationFiles,
    logger as unknown as Logger,
  ).onModuleInit();

  const tool = registered.find(({ name }) => name === toolName);

  const call = {
    args: {
      link: `/chat/${TARGET}`,
      title: 'Late deliveries',
      message: 'only the first',
      follow: true,
      activity: activity && activityPath(TARGET, activity),
    },
    callId: 'call-1',
    caller: {
      agentId: 'assistant-1',
      ownerId: 'user-1',
      attendance,
    } as ToolCaller,
  };

  const prepared = await tool?.prepare?.(call);
  const result = await tool?.execute({ ...call, prepared } as never);

  return { result, reached, sent };
}

describe('steering tools in the run of a task at its time', () => {
  const byTask = (access: TrackerAccess): ToolCaller['attendance'] => ({
    kind: 'tracker_task',
    trackerTaskId: 'night',
    access,
  });

  it.each([
    { tool: 'message_conversation', actions: ['message'] },
    { tool: 'start_conversation', actions: ['message'] },
    { tool: 'stop_conversation', actions: ['stop', 'unfollow'] },
    { tool: 'follow_conversation', actions: ['follow'] },
  ])(
    '$tool runs with full access and is refused with read access',
    async ({ tool, actions }) => {
      const full = await runTool(tool, byTask('full'));
      expect(full.result).toMatchObject({ kind: 'done', outcome: 'success' });
      expect(full.reached).toEqual(actions);

      const read = await runTool(tool, byTask('read'));

      expect(read.result).toMatchObject({
        kind: 'refused',
        reason: 'unattended',
      });

      expect(read.reached).toEqual([]);
    },
  );
});

// Red if a conversation is begun with an activity that is not the user's, without the feed it was to have, or with a
// first message that reads as the user's own.
it.each([
  {
    name: 'goes with the feed of an activity of the user',
    activity: OWN_ACTIVITY,
    kind: 'done',
    actions: ['file', 'message'],
    messages: [{ files: ['file-1'], fromAssistant: true }],
  },
  {
    name: "is refused with another user's activity",
    activity: FOREIGN_ACTIVITY,
    kind: 'refused',
    actions: [],
    messages: [],
  },
])(
  'start_conversation $name',
  async ({ activity, kind, actions, messages }) => {
    const { result, reached, sent } = await runTool(
      'start_conversation',
      { kind: 'user' },
      activity,
    );

    expect(result).toMatchObject({ kind });
    expect(reached).toEqual(actions);
    expect(sent).toMatchObject(messages);
  },
);
