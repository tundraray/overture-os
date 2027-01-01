import type { Logger } from '@overture-os/common';
import type { Task } from '@overture-os/runtime';

import type { McpCall } from '../../../tools/calls/call-check';

import { recordedMcpCall, trainingIdOf } from './training-tree';

const OWNER = 'owner';
const TRAINER = 'trainer';
const log = { info: () => {}, warn: () => {}, child: () => log };
const logger = log as unknown as Logger;

const task = (taskId: string, type: string, parentId: string | null) =>
  ({ taskId, type, parentId, rootId: 'chat', ownerId: OWNER }) as Task;

/** A chat with a sub-agent of its own and the trainer of a test run, whose check has a run that delegated to a subagent. */
const TREE = [
  task('chat', 'chat', null),
  task('sibling', 'agent', 'chat'),
  task(TRAINER, 'trainer', 'chat'),
  task('check', 'training_check', TRAINER),
  task('run', 'deep_agent', 'check'),
  task('run-subagent', 'agent', 'run'),
];

const tasks = {
  get: async (taskId: string) => TREE.find((one) => one.taskId === taskId)!,
};

/** A changing MCP call of the agent, marked as its start marks it. */
async function changingCall(agentId: string) {
  const trainingId = await trainingIdOf(tasks, await tasks.get(agentId));
  return recordedMcpCall(
    {
      callId: 'call',
      caller: { agentId, rootId: 'chat', ownerId: OWNER, trainingId },
      tool: {
        name: 'create_note',
        mcp: { server: 'notes', tool: 'create_note', readOnly: false },
      },
    } as unknown as McpCall,
    logger,
  );
}

describe('the training mark under a chat root', () => {
  it.each([
    ['chat', null],
    ['sibling', null],
    [TRAINER, 'recorded'],
    ['run', 'recorded'],
    ['run-subagent', 'recorded'],
  ])('a changing MCP call of %s -> %s', async (agentId, outcome) => {
    const answer = await changingCall(agentId);
    expect(answer?.kind === 'done' ? answer.outcome : null).toBe(outcome);
  });
});
