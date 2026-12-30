import type { AgentContent, DeepAgentContent } from '@overture-os/contracts';
import type { OwnedScheduleRow, ScheduleRow } from '@overture-os/db';

import { createLibraryDouble, type LibraryDouble } from '../testing';
import { ServerSchedules } from './server-schedules';

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const COLLEAGUE = '00000000-0000-4000-8000-0000000000b2';
const NOW = new Date('2026-12-23T09:00:00Z');

function agentContent(servers: string[]): AgentContent {
  return {
    executor: 'model',
    prompt: 'You help.',
    servers,
    model: null,
    maxTurns: 10,
    agents: [],
    tools: [],
    skills: [],
  };
}

function deepContent(subagentServers: string[]): DeepAgentContent {
  return {
    prompt: 'You research.',
    servers: [],
    model: null,
    maxTurns: 10,
    subagents: [
      {
        name: 'gather',
        description: 'Gathers facts.',
        prompt: 'You gather.',
        servers: subagentServers,
        model: null,
        maxTurns: 10,
        maxRuns: 1,
      },
    ],
    finalSubagent: null,
    listDelegation: true,
    selfLearning: false,
    scripts: [],
    procedures: [],
    skills: [],
  };
}

/** The main chat on "all servers", as it is built in. */
function addChat(library: LibraryDouble): void {
  library.add({
    kind: 'agent',
    name: 'chat',
    ownerId: null,
    everyone: true,
    builtinKey: 'chat',
    content: agentContent(['*']),
  });
}

function addAgent(
  library: LibraryDouble,
  servers: string[],
  ownerId = OWNER,
): string {
  return library.add({
    kind: 'agent',
    name: 'triage',
    ownerId,
    content: agentContent(servers),
  });
}

function scheduleRow(
  name: string,
  agentId: string | null,
  state: ScheduleRow['state'] = 'active',
): OwnedScheduleRow {
  return {
    schedule: {
      id: name,
      ownerId: OWNER,
      name,
      instruction: 'Check the logs.',
      agentId,
      rule: {},
      timeZone: 'UTC',
      language: 'en',
      target: 'new_conversation',
      conversationId: null,
      access: 'read',
      state,
      pausedBecause: null,
      nextRunAt: state === 'active' ? NOW : null,
      ruleSetAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    },
    conversationTitle: null,
    conversationOpen: false,
  };
}

// A user is told which of his schedules stop working with a server: one missed or named in vain misleads him.
describe('the active schedules that may use a server', () => {
  it.each<{
    label: string;
    schedules: (library: LibraryDouble) => OwnedScheduleRow[];
    names: string[];
  }>([
    {
      label: 'only a subagent of its agent has the server',
      schedules: (library) => [
        scheduleRow(
          'digest',
          library.add({
            kind: 'deep_agent',
            name: 'research',
            ownerId: OWNER,
            content: deepContent(['logs']),
          }),
        ),
      ],
      names: ['digest'],
    },
    {
      label: 'its agent has all servers',
      schedules: (library) => [scheduleRow('digest', addAgent(library, ['*']))],
      names: ['digest'],
    },
    {
      label: 'no agent: the main chat runs it',
      schedules: () => [scheduleRow('digest', null)],
      names: ['digest'],
    },
    {
      label:
        'several, in the order of the list, without the agent of another server',
      schedules: (library) => [
        scheduleRow('morning', addAgent(library, ['logs', 'wiki'])),
        scheduleRow('noon', addAgent(library, ['wiki'])),
        scheduleRow('evening', null),
      ],
      names: ['morning', 'evening'],
    },
    {
      label: 'paused and completed ones are left out',
      schedules: (library) => {
        const agentId = addAgent(library, ['logs']);
        return [
          scheduleRow('paused', agentId, 'paused'),
          scheduleRow('completed', agentId, 'completed'),
        ];
      },
      names: [],
    },
    {
      label: 'its agent is no longer available to the user',
      schedules: (library) => [
        scheduleRow('digest', addAgent(library, ['logs'], COLLEAGUE)),
      ],
      names: [],
    },
  ])('$label', async ({ schedules, names }) => {
    const library = createLibraryDouble();
    addChat(library);
    const rows = schedules(library);
    const serverSchedules = new ServerSchedules(
      { listOwned: async () => rows },
      library,
    );

    const byServer = await serverSchedules.namesByServer(OWNER, ['logs']);

    expect(byServer.get('logs')).toEqual(names);
  });
});
