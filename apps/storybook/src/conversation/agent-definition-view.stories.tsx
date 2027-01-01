import preview from '#.storybook/preview';

import {
  agentContent,
  deepAgentContent,
  fixtureId,
} from '@overture-os/contracts/testing';

import { AgentDefinitionView } from '@ui/elements/agent-definition-view';

const AGENT = {
  description: 'Finds the causes of errors in the logs',
  kind: 'agent' as const,
  content: agentContent({
    prompt:
      'Read the error log of the last day.\nGroup the errors by cause.\nFor each cause give one example and the first time it happened.\nSay what changed before that time.\nPropose a fix.\nName what you could not check.\nKeep the report to one page.',
    servers: ['logs', 'jira'],
    agents: [fixtureId(1), fixtureId(2)],
  }),
};

const DEEP_AGENT = {
  description: 'Reviews the errors of the week as a team',
  kind: 'deep_agent' as const,
  content: deepAgentContent({ finalSubagent: 'Analyst' }),
};

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent definition view',
  component: AgentDefinitionView,
  args: {
    definition: AGENT,
    missingRights: [],
    variant: 'page',
    recordLabel: (id: string) =>
      id === fixtureId(1) ? { name: 'Report writer' } : undefined,
  },
  decorators: [
    (Story) => (
      <div className="@container max-w-2xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          "An agent's or deep agent's definition as label and value: on a decision card that creates a record, on one that edits it, on the record's page and in the diagram panel beside a conversation.",
          '',
          '- Changes are words ("changed", "new", "Removed: …"), never colour alone.',
          '- On a card long instructions fold after six lines; "Show all" is a button with `aria-expanded`.',
          '- A system the viewer has no right to is marked as unavailable.',
          '- The team is a set, not a queue: by name, without numbers or arrows.',
        ].join('\n'),
      },
    },
  },
});

export const OnPage = meta.story();

export const OnCard = meta.story({
  args: {
    variant: 'card',
    missingRights: [{ subagent: null, servers: ['jira'], model: null }],
  },
});

export const EditedCard = meta.story({
  args: {
    variant: 'edit',
    changes: [
      { field: 'prompt' },
      { field: 'servers', removed: ['sentry'] },
      { field: 'agents', removed: [fixtureId(3)] },
    ],
  },
});

export const DeepAgent = meta.story({ args: { definition: DEEP_AGENT } });

export const DiagramPanel = meta.story({
  args: { definition: DEEP_AGENT, variant: 'schema' },
});

export const Narrow = meta.story({
  args: { definition: DEEP_AGENT },
  globals: { viewport: { value: 'mobile2' } },
});
