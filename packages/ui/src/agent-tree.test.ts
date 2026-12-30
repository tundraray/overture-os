import { describe, expect, it } from 'vitest';

import type { AgentNode } from '@overture-os/contracts';
import { agentNode, fixtureTime } from '@overture-os/contracts/testing';

import { orderAgents } from './agent-tree';

describe('orderAgents', () => {
  /** Each agent on its own line, the nested ones indented under their parent. */
  const lines = (nodes: readonly AgentNode[]): string[] =>
    nodes.flatMap((node) => [
      node.agentId,
      ...lines(node.children).map((line) => `  ${line}`),
    ]);

  // Catches: a finished or a nested agent missing from the tree, a waiting agent below a working one.
  it.each([
    {
      name: 'the waiting, then the working and queued, then the finished; the newest first in each group',
      agents: [
        agentNode({
          agentId: 'done-old',
          status: 'completed',
          createdAt: fixtureTime(1),
        }),
        agentNode({
          agentId: 'waits',
          status: 'awaiting_confirmation',
          createdAt: fixtureTime(2),
        }),
        agentNode({
          agentId: 'works',
          status: 'working',
          createdAt: fixtureTime(3),
        }),
        agentNode({
          agentId: 'queued',
          status: 'working',
          waitReason: 'agent_limit',
          createdAt: fixtureTime(4),
        }),
        agentNode({
          agentId: 'failed-new',
          status: 'failed',
          createdAt: fixtureTime(5),
        }),
      ],
      expected: ['waits', 'queued', 'works', 'failed-new', 'done-old'],
    },
    {
      name: 'an agent whose nested agent waits stands with the waiting; each level is ordered the same way',
      agents: [
        agentNode({
          agentId: 'works',
          status: 'working',
          createdAt: fixtureTime(9),
        }),
        agentNode({
          agentId: 'deep',
          status: 'working',
          createdAt: fixtureTime(1),
          children: [
            agentNode({
              agentId: 'sub-done',
              parentId: 'deep',
              status: 'completed',
              createdAt: fixtureTime(3),
            }),
            agentNode({
              agentId: 'sub-waits',
              parentId: 'deep',
              status: 'awaiting_confirmation',
              createdAt: fixtureTime(2),
            }),
          ],
        }),
      ],
      expected: ['deep', '  sub-waits', '  sub-done', 'works'],
    },
  ])('$name', ({ agents, expected }) => {
    expect(lines(orderAgents(agents))).toEqual(expected);
  });
});
