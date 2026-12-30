import type { Logger } from '@overture-os/common';
import type { Db } from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import type { McpCall } from '../tools/call-check';

import { TrainingBudget } from './training-budget';
import { recordedMcpCall, trainingIdOf } from './training-tree';

const OWNER = 'owner';
const TRAINER = 'trainer';
const log = { info: () => {}, warn: () => {}, child: () => log };
const logger = log as unknown as Logger;

const task = (taskId: string, type: string, parentId: string | null) =>
  ({ taskId, type, parentId, rootId: 'chat', ownerId: OWNER }) as Task;

/** A chat with a sub-agent of its own and the trainer of a test run, whose replay delegated to a subagent. */
const TREE = [
  task('chat', 'chat', null),
  task('sibling', 'agent', 'chat'),
  task(TRAINER, 'trainer', 'chat'),
  task('replay', 'deep_agent', TRAINER),
  task('replay-subagent', 'agent', 'replay'),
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

// KD-3 under a chat root. Catches: a replay of a test run sending a changing call because the root is a chat; the chat's
//   own changing calls, or another sub-agent's, swallowed as a training's.
describe('the training mark under a chat root', () => {
  it.each([
    ['chat', null],
    ['sibling', null],
    [TRAINER, 'recorded'],
    ['replay', 'recorded'],
    ['replay-subagent', 'recorded'],
  ])('a changing MCP call of %s -> %s', async (agentId, outcome) => {
    const answer = await changingCall(agentId);
    expect(answer?.kind === 'done' ? answer.outcome : null).toBe(outcome);
  });
});

// KD-5 under a chat root. Catches: the chat's spend counted against the cap; a replay's left out; the cap stopping the chat.
describe('the cap of a test run under a chat root', () => {
  const COSTS: Record<string, number> = {
    chat: 100,
    sibling: 100,
    [TRAINER]: 1,
    replay: 1,
    'replay-subagent': 1,
  };

  async function ask(capUsd: number) {
    const stopped: string[] = [];
    const budget = new TrainingBudget(
      { transaction: (run: () => unknown) => run() } as unknown as Db,
      {
        find: async (id: string) => (id === TRAINER ? { capUsd } : undefined),
        markCapped: async () => true,
      } as unknown as ConstructorParameters<typeof TrainingBudget>[1],
      {
        sumTasks: async (ids) =>
          String(ids.reduce((sum, id) => sum + COSTS[id]!, 0)),
      },
      {
        listTree: async () => TREE,
        stop: async (id) => {
          stopped.push(id);
          return [id];
        },
      },
      logger,
    );
    const refused = await budget
      .ensure({
        trainingId: TRAINER,
        rootId: 'chat',
        ownerId: OWNER,
        taskId: 'replay',
        model: 'model',
        logger,
      })
      .then(
        () => false,
        () => true,
      );
    return { refused, stopped };
  }

  it('counts the trainer and everything below it, and stops only the trainer', async () => {
    expect(await ask(4)).toEqual({ refused: false, stopped: [] });
    expect(await ask(3)).toEqual({ refused: true, stopped: [TRAINER] });
  });
});
