import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import {
  agentNode,
  backgroundScript,
  conversationView,
  fixtureId,
} from '@overture-os/contracts/testing';

import { ConversationAgents } from '@ui/features/chat/cards/conversation-agents';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { WaitingCards } from '../environments';
import { reads } from '../handlers';
import { press, pressButton, text } from '../testing/play';
import { chatOf } from '../testing/turns';

/** The time `minutes` ago: the time of a working agent ticks from its start. */
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const AGENTS = [
  agentNode({
    agentId: fixtureId(71),
    description: 'Fix the ticket',
    status: 'awaiting_confirmation',
    createdAt: ago(1),
  }),
  agentNode({
    agentId: fixtureId(72),
    description: 'Analyse the failure',
    createdAt: ago(4),
    children: [
      agentNode({
        agentId: fixtureId(73),
        description: 'Collect the metrics',
        status: 'completed',
        createdAt: ago(3),
        finishedAt: ago(2),
      }),
    ],
  }),
  agentNode({
    agentId: fixtureId(74),
    description:
      'Search the logs of the last night for every timeout of the gateway',
    status: 'interrupted',
    createdAt: ago(9),
    finishedAt: ago(7),
  }),
];

const SCRIPT = {
  ...backgroundScript({ startedAt: ago(3) }),
  state: 'running' as const,
};

const open = press('[data-slot="conversation-agents"] > button');

const meta = preview.meta({
  title: 'Blocks/Sub-agents/Agent tree',
  component: ConversationAgents,
  args: { agents: AGENTS, scripts: [] },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-3xl">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The plate above the message field with every sub-agent of the conversation, the nested ones too, and its background scripts. Collapsed it says how many there are and how many wait and work; open it shows each with its status, name and run time. A name opens the agent’s chat in a tab of the side panel, a script has “Stop”. The same plate stands above the field of an agent’s tab for its own agents.',
          '',
          '**When not.** Records waiting to be delivered belong to the queue tray; the agents of one step of a turn belong to the subagent block.',
          '',
          '**Order and text.** On every level the waiting stand first, then the working and queued, then the rest, newest first in each group; an agent with someone waiting under it counts as waiting. The list is given already ordered. The name is the description of the task, at most 80 characters, not translated. A queued agent says why it waits.',
          '',
          '**Stopping a script** takes no confirmation. While it runs “Stop” is disabled with a spinner; if it fails the button is back and a toast says so. A script that ended dissolves, at once under reduced motion.',
          '',
          '**Keyboard and focus.** The heading is a button (`aria-expanded`, `aria-controls` while open); Enter and Space open it. The choice does not outlive the conversation or a reload. Tab goes through the heading, then the agent names and the “Stop” buttons in order. After a stop focus goes to the next button of the list, else the previous one, else the message field.',
          '',
          '**Announced.** A `region` named for what it holds, agents and scripts in a list, nested agents in a list inside the parent’s item. A row reads “{name}, {status}, {time}” and the queue reason; a script reads “{name}, running {time}” and its button “Stop script: {name}”. Appearing and changes of status are not announced.',
        ].join('\n'),
      },
    },
  },
});

export const Collapsed = meta.story();

export const Open = meta.story({ tags: ['!autodocs'], play: open });

/** The agent waits for a free place among the working agents. */
export const Queued = meta.story({
  tags: ['!autodocs'],
  args: {
    agents: [
      AGENTS[1]!,
      agentNode({
        agentId: fixtureId(75),
        description: 'Compare the rollouts',
        waitReason: 'agent_limit',
        createdAt: ago(1),
      }),
    ],
  },
  play: open,
});

export const WithScripts = meta.story({
  tags: ['!autodocs'],
  args: {
    scripts: [SCRIPT],
  },
  play: open,
});

export const ScriptsOnly = meta.story({
  tags: ['!autodocs'],
  args: { agents: [], scripts: [SCRIPT] },
  play: open,
});

/** «Stop» pressed: the answer has not come yet. */
export const Stopping = meta.story({
  tags: ['!autodocs'],
  render: () => <WaitingCards threadId="t1" />,
  ...reads(
    conversationView({
      chat: chatOf({ status: 'working' }),
      agents: AGENTS,
      scripts: [SCRIPT],
    }),
    http.post('/api/agents/:agentId/stop', () => delay('infinite')),
  ),
  play: async () => {
    await open();

    await pressButton(() =>
      text('chat.conversationAgents.stopScript', { name: SCRIPT.title }),
    )();
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  args: { scripts: [SCRIPT] },
  play: open,
});
