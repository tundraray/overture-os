import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { agentPageView } from '@overture-os/contracts/testing';

import { AgentMetaLine } from '@ui/shared/agent-meta-line';

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent meta line',
  component: AgentMetaLine,
  args: {
    agent: agentPageView().agent,
    openAgent: fn(),
    trainerId: null,
  },
  parameters: {
    docs: {
      description: {
        component:
          "The line under an agent's header: its model or CLI, when it started and, for a sub-agent of a sub-agent, its parent, a button that opens the parent's tab.",
      },
    },
  },
});

export const Agent = meta.story();

export const FromParent = meta.story({
  args: {
    agent: agentPageView({
      agent: { parentId: 'a0', parentDescription: 'Collects the logs' },
    }).agent,
  },
});

export const Cli = meta.story({
  args: { agent: agentPageView({ agent: { model: 'codex' } }).agent },
});

export const Narrow = meta.story({
  args: {
    agent: agentPageView({
      agent: {
        parentId: 'a0',
        parentDescription:
          'Collects the logs of every service of the checkout for the last week',
      },
    }).agent,
  },
  globals: { viewport: { value: 'mobile2' } },
});
