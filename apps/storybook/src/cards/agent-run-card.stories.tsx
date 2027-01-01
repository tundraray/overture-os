import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { AgentNode } from '@overture-os/contracts';
import {
  agentNode,
  conversationView,
  FIXTURE_TIME,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

import { LaunchBlock, type LaunchCall } from '@ui/shared/subagent-block';
import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask, resultOf, say, toolCall } from '../testing/turns';

const LOGS = fixtureId(51);
const INCIDENT = fixtureId(52);
const ROLLOUTS = fixtureId(53);

const node = (
  agentId: string,
  description: string,
  overrides: Partial<AgentNode> = {},
): AgentNode => agentNode({ agentId, description, ...overrides });

const call = (
  agentIds: string[],
  extra: Partial<LaunchCall> = {},
): LaunchCall => ({
  callId: 'c1',
  toolName: 'start_agent',
  args: { description: 'Collect the logs' },
  agentIds,
  reports: [],
  ...extra,
});

const report = (agentId: string) => ({
  agentId,
  text: 'The gateway answered after **31 seconds** on 14 requests.',
  toolCalls: 9,
  durationMs: 220_000,
  createdAt: FIXTURE_TIME,
});

/** One agent of the block in the state `status`. */
const one = (
  overrides: Partial<AgentNode>,
  extra: Partial<LaunchCall> = {},
) => ({
  args: {
    calls: [call([LOGS], extra)],
    tree: [node(LOGS, 'Collect the logs', overrides)],
  },
});

const fleet = (statuses: AgentNode['status'][]) => {
  const nodes = statuses.map((status, index) =>
    node(fixtureId(60 + index), 'Review a service', {
      status,
      name: 'Analyst',
    }),
  );

  return {
    args: {
      calls: [
        call(
          nodes.map((item) => item.agentId),
          { toolName: 'task', args: { subagentType: 'Analyst' } },
        ),
      ],
      tree: nodes,
    },
  };
};

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent run card',
  component: LaunchBlock,
  args: {
    calls: [call([LOGS]), call([INCIDENT], { callId: 'c2' })],
    tree: [
      node(LOGS, 'Collect the logs'),
      node(INCIDENT, 'Analyse the incident', {
        status: 'awaiting_confirmation',
        model: 'claude-sonnet-4-5',
      }),
    ],
    feedAgent: null,
    openAgent: fn(),
    renderMarkdown: (text) => <p>{text}</p>,
    onAnnounce: fn(),
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The agents one step of a turn started (sub-agents, background and deep agents, the trainer) in one block on the place of that step, below the chain of the turn and always visible. One item per agent. While it works, waits, is queued, interrupted, failed or stopped the item is a row; the name opens the agent’s chat in a tab of the side panel, where its work is read and controlled. An agent that finished well stands on the place of its row as a report handoff, collapsed to one line without the report text. A list delegation is one item with a count and a bar. The documents the agents handed over stand below the list as artifact cards.',
          '',
          '**When not.** A rejected launch, or one that failed before the agent started, gives no block: it is a row of a tool call in the chain. The tree above the message field shows every agent of the conversation; this block shows one step.',
          '',
          '**Text.** The name is the description of the task as the launch gave it, never the name of a library record; cut at the end, whole in a tooltip. The same words name the agent in the tree and on its tab. Before the agent exists the name comes from the call, as plain text. No tokens, cost or task text in the block; the number of calls, duration and time are only in a handoff.',
          '',
          '**Keyboard.** Tab goes through the items in order: the name button of a row; the toggle and the two buttons that open the chat on a handoff; then the artifact cards. An item that cannot be pressed takes no focus. Enter on a name opens the tab.',
          '',
          '**Announced.** The block is a `list` named by the number of agents started, each item a `listitem`; the status is an image with its name, read before the agent’s name, and the model is read even where the row is too narrow to show it. The bar of a delegation is a `progressbar`. A change of status is not announced by the block; the end of the work is announced by the screen. The shape of the icon and its name carry the status, colour only adds to them.',
        ].join('\n'),
      },
    },
  },
});

/** One works, the other waits for the user. */
export const Running = meta.story();

/** The launch is under way and the agent has no record yet. */
export const NotCreatedYet = meta.story({
  args: { calls: [call([LOGS])], tree: [] },
});

/** The agent waits for a free place among the working agents. */
export const Queued = meta.story(one({ waitReason: 'agent_limit' }));

export const Interrupted = meta.story(one({ status: 'interrupted' }));

export const Failed = meta.story(one({ status: 'failed' }));

export const Stopped = meta.story(one({ status: 'stopped' }));

export const Completed = meta.story(
  one({ status: 'completed' }, { reports: [report(LOGS)] }),
);

export const Delegation = meta.story(
  fleet(['completed', 'completed', 'completed', 'failed', 'working']),
);

export const DelegationEnded = meta.story(
  fleet(['completed', 'completed', 'completed', 'completed']),
);

export const LongName = meta.story(
  one({
    description:
      'Collect the logs of the gateway, the checkout and the payment services for the whole night and mark every timeout',
    model: 'anthropic/claude-sonnet-4-5',
  }),
);

export const Narrow = meta.story({
  args: LongName.input.args,
  globals: { viewport: { value: 'mobile2' } },
});

const AGENTS = [
  node(LOGS, 'Collect the logs', { status: 'completed' }),
  node(ROLLOUTS, 'Compare the rollouts'),
];

const launches = [LOGS, ROLLOUTS].map((agentId, index) =>
  toolCall(
    `c${index + 1}`,
    'start_agent',
    { description: AGENTS[index]!.description },
    { agentIds: [agentId] },
  ),
);

/** The block in the feed, below the chain of its turn. */
export const InFeed = meta.story({
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  render: () => <Conversation threadId="t1" />,
  ...reads(
    conversationView({
      agents: AGENTS,
      entries: [
        ask(),
        say(2, 'I will ask two agents.', launches),
        ...launches.map((launch, index) => resultOf(launch, index + 3)),
        historyEntry({
          kind: 'child_report',
          seq: 5,
          content: {
            agentId: LOGS,
            description: 'Collect the logs',
            text: report(LOGS).text,
            toolCalls: 9,
            durationMs: 220_000,
          },
        }),
      ],
    }),
  ),
});
