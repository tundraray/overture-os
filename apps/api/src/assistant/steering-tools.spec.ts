import type { ToolCaller } from '@overture-os/agents';
import { CHAT_TASK_TYPE, type ScheduleAccess } from '@overture-os/contracts';

import { createSteeringTools } from './steering-tools';

const TARGET = '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40';

/** Runs one tool in a turn of a schedule: its result and the actions that reached the target conversation. */
async function runScheduled(toolName: string, access: ScheduleAccess) {
  const reached: string[] = [];
  const logger = { child: () => logger, info: () => undefined };
  const tools = createSteeringTools({
    conversationOps: {
      root: async () => ({
        rootId: TARGET,
        ownerId: 'user-1',
        type: CHAT_TASK_TYPE,
        title: 'Orders',
      }),
    },
    chats: {
      sendWithoutKey: async () => {
        reached.push('message');
        return { messageId: 'm-1' };
      },
    },
    control: {
      stop: async () => {
        reached.push('stop');
        return [];
      },
    },
    conversations: {
      setFollowedByAssistant: async (_rootId: string, followed: boolean) => {
        reached.push(followed ? 'follow' : 'unfollow');
      },
    },
    tasks: { listUnfinished: async () => [] },
    logger,
  } as unknown as Parameters<typeof createSteeringTools>[0]);
  const tool = tools.find(({ name }) => name === toolName);
  const result = await tool?.execute({
    args: { link: `/chat/${TARGET}`, message: 'only the first', follow: true },
    callId: 'call-1',
    caller: {
      agentId: 'assistant-1',
      ownerId: 'user-1',
      attendance: { kind: 'schedule', scheduleId: 'night', access },
    } as ToolCaller,
  } as never);
  return { result, reached };
}

describe('steering tools in a turn of a schedule', () => {
  it.each([
    { tool: 'message_conversation', actions: ['message'] },
    { tool: 'stop_conversation', actions: ['stop', 'unfollow'] },
    { tool: 'follow_conversation', actions: ['follow'] },
  ])(
    '$tool runs with full access and is refused with read access',
    async ({ tool, actions }) => {
      const full = await runScheduled(tool, 'full');
      expect(full.result).toMatchObject({ kind: 'done', outcome: 'success' });
      expect(full.reached).toEqual(actions);

      const read = await runScheduled(tool, 'read');
      expect(read.result).toMatchObject({
        kind: 'refused',
        reason: 'unattended',
      });
      expect(read.reached).toEqual([]);
    },
  );
});
