import preview from '#.storybook/preview';

import { agentContent, deepAgentContent } from '@overture-os/contracts/testing';

import { Button } from '@ui/elements/button';
import {
  DefinitionView,
  RecordNote,
  SkillContentView,
} from '@ui/features/library/definition-view';
import { BORIS } from '../testing/people';

import {
  AGENT,
  libraryHandler,
  LibraryParts,
  SKILL,
  SKILL_CONTENT,
} from './data';

const LONG_PROMPT = Array.from(
  { length: 12 },
  (_, index) =>
    `${index + 1}. Read the logs of the service and write down what you see.`,
).join('\n');

const agent = {
  kind: 'agent',
  description: 'Looks into failed payments by logs and tickets',
  content: agentContent({
    prompt: LONG_PROMPT,
    servers: ['sentry', 'jira'],
    agents: [AGENT.id],
  }),
} as const;

const deepAgent = {
  kind: 'deep_agent',
  description: 'Answers questions about the payment documentation',
  content: deepAgentContent({
    servers: ['confluence'],
    finalSubagent: 'Answer',
    subagents: ['Answer', 'Plan', 'Gather'].map((name) => ({
      name,
      description:
        name === 'Gather'
          ? 'Gathers the data on one direction, and on a narrow panel this line wraps instead of being cut'
          : `The ${name.toLowerCase()} of the team`,
      prompt: LONG_PROMPT,
      servers: name === 'Gather' ? ['confluence'] : [],
      model: 'anthropic/claude-haiku-4-5',
      maxTurns: 20,
      maxRuns: 3,
    })),
  }),
} as const;

const meta = preview.meta({
  title: 'Blocks/Library/Definition view',
  component: DefinitionView,
  args: {
    definition: agent,
    missingRights: [{ subagent: null, servers: ['jira'], model: null }],
    variant: 'page',
    recordHref: (id) => `/library/${id}`,
  },
  decorators: [
    (Story) => (
      <LibraryParts>
        <Story />
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'A record’s definition, read-only, in the order a person reads it: what it does, what it works with, what it can do, and for a deep agent who the team is. Used on a record’s page, in the card that confirms creating or changing a record, in the schema panel beside the conversation and in the administrator panel. A deep agent’s view says it receives only the task, and shows the team as a set, not a queue: by name, without numbers or arrows.',
          'Text: the author’s texts are not translated or cut in the middle and keep their line breaks; only a subagent’s "when to call" line is cut at the end. Numbers are tabular. An empty value is "—". A system the viewer has no right to is marked "not available to you": it drops out at the launch.',
          'Keyboard and screen reader: a description list (label dt, value dd); the team is a list named for the subagents, a subagent’s name is read first. "Show all" and "Details" are buttons with aria-expanded and aria-controls; focus stays on the button. Tab goes only to those buttons and the links of record labels. The recipient’s note is plain text (note) and is not announced. A mark is a word, its icon decorative.',
          'A deep agent’s procedures, when its version has them, are native details and summary, open from the keyboard; long names and values wrap; an empty list is not shown.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Agent = meta.story();

export const DeepAgent = meta.story({
  args: {
    definition: deepAgent,
    missingRights: [{ subagent: null, servers: ['confluence'], model: null }],
  },
});

export const InACard = meta.story({
  args: { definition: deepAgent, missingRights: [], variant: 'card' },
});

export const Panel = meta.story({
  args: { definition: deepAgent, missingRights: [], variant: 'schema' },
});

export const Skill = meta.story({
  args: {
    definition: {
      kind: 'skill',
      description: SKILL.description,
      content: SKILL_CONTENT,
      offerInChat: true,
    },
    missingRights: [],
  },
});

export const WithSkillsAndRecipientNote = meta.story({
  args: {
    recipient: { plugin: 'sre-tools', lead: BORIS.name },
    connectedSkills: [
      { id: SKILL.id, name: SKILL.name, description: SKILL.description },
      {
        id: AGENT.id.replace('10', '98'),
        name: 'Unlisted skill',
        description: 'Not in the library list',
      },
    ],
    skillsAction: (
      <Button variant="outline" size="sm">
        Edit
      </Button>
    ),
  },
});

export const SkillTextOnly = meta.story({
  render: () => <SkillContentView content={SKILL_CONTENT} />,
});

export const Note = meta.story({
  render: () => (
    <RecordNote>This plugin ships with Overture and reads the same.</RecordNote>
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  args: { definition: deepAgent, missingRights: [] },
});
