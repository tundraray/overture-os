import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';

import type { AgentTasksView } from '@overture-os/contracts';
import {
  agentPageView,
  conversationView,
  historyEntry,
  recordSummary,
} from '@overture-os/contracts/testing';

import { deepAgentOrigin } from '@/test/fixtures';
import { AgentChat, type AgentView } from '@ui/features/agents/agent-chat';
import { AgentFeedProvider } from '@ui/features/chat/feed/agent-feed-provider';
import { InConversation } from '../environments';
import { reads } from '../handlers';
import { PanelTab } from '../testing/panel-tab';

import { AGENT_ENTRIES, agentHistory, PARENT } from './agent-data';

function Chat({
  agentId,
  initial = 'activity',
}: {
  agentId: string;
  initial?: AgentView;
}) {
  const [view, setView] = useState(initial);
  return (
    <InConversation threadId="t1">
      <PanelTab>
        <AgentFeedProvider agentId={agentId}>
          <div className="min-h-0 flex-1">
            <AgentChat agentId={agentId} view={view} onView={setView} />
          </div>
        </AgentFeedProvider>
      </PanelTab>
    </InConversation>
  );
}

const sub = agentPageView({
  agent: { status: 'working', description: 'Collect the logs' },
  entries: AGENT_ENTRIES,
});

const deep = agentPageView({
  agent: {
    description: 'Review the payment incidents',
    status: 'working',
    origin: deepAgentOrigin(),
  },
  entries: AGENT_ENTRIES,
});

const fork = agentPageView({
  agent: {
    description: 'Check the other gateway',
    forkedFrom: { agentId: PARENT, throughSeq: 3 },
  },
  entries: AGENT_ENTRIES,
});

const TASKS: AgentTasksView = {
  tasks: [
    {
      id: 1,
      subject: 'Collect the incidents of the week',
      description: 'From the payment logs',
      progressLabel: null,
      status: 'completed',
    },
    {
      id: 2,
      subject: 'Find their causes',
      description: 'One cause per incident',
      progressLabel: 'Finding the causes',
      status: 'in_progress',
    },
    {
      id: 3,
      subject: 'Write the review',
      description: 'A page for the team',
      progressLabel: null,
      status: 'pending',
    },
  ],
  delegations: [
    {
      agentId: 'a2',
      subagent: 'Analyst',
      item: 'the gateway timeouts',
      status: 'running',
      answer: null,
      reason: null,
    },
  ],
};

const deepHandlers = [
  agentHistory(deep),
  http.get('/api/library', () =>
    HttpResponse.json([
      recordSummary({
        id: deepAgentOrigin().recordId,
        kind: 'deep_agent',
        name: 'Research',
      }),
    ]),
  ),
  http.get('/api/agents/:agentId/run', () =>
    HttpResponse.json({
      origin: deepAgentOrigin(),
      brief: {
        question: 'Why did the payments fail this week?',
        boundaries: 'Only the payment services',
        result: 'A page with the causes and what to do',
      },
    }),
  ),
  http.get('/api/agents/:agentId/tasks', () => HttpResponse.json(TASKS)),
];

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Agent chat',
  component: Chat,
  args: { agentId: 'a1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'An agent’s chat: the line of model, start and origin, what a fork inherited, the task, the feed and the message field with the sub-agent’s placeholder. There is no welcome, an agent always starts with its task. A deep agent’s task shows as the parts of its brief, and only its chat has the tabs “Activity” and “Tasks · {N}”; the tabs do not scroll with the content and the field stays under both.',
      },
    },
  },
  ...reads(conversationView(), agentHistory(sub)),
});

export const SubAgent = meta.story();

export const Forked = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView(),
    agentHistory(fork),
    http.get('/api/agents/:agentId/inherited', () =>
      HttpResponse.json({
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Why did the checkout time out?' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'The gateway answered too slowly.' },
          }),
        ],
        nextAfterSeq: null,
      }),
    ),
  ),
});

export const DeepAgent = meta.story({
  tags: ['!autodocs'],
  ...reads(conversationView(), ...deepHandlers),
});

export const DeepAgentTasks = meta.story({
  tags: ['!autodocs'],
  args: { initial: 'tasks' },
  ...reads(conversationView(), ...deepHandlers),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  ...reads(conversationView(), ...deepHandlers),
});
