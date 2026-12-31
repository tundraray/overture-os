import type { AgentContent, DeepAgentContent } from '@overture-os/contracts';
import type { AheadTaskRow } from '@overture-os/db';

import { createLibraryDouble, type LibraryDouble } from '../testing';

import { ServerTasks } from './server-tasks';

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const COLLEAGUE = '00000000-0000-4000-8000-0000000000b2';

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

/** A record that runs a kind of conversations, on these servers. */
function addBuiltin(
  library: LibraryDouble,
  builtinKey: 'chat' | 'assistant',
  servers: string[],
): void {
  library.add({
    kind: 'agent',
    name: builtinKey,
    ownerId: null,
    everyone: true,
    builtinKey,
    content: agentContent(servers),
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

function taskRow(title: string, agentId: string | null): AheadTaskRow {
  return { id: title, title, agentId, ledBy: 'user' };
}

// A user is told which of his tasks stop working with a server: one missed or named in vain misleads him.
describe('the tasks with a run ahead that may use a server', () => {
  it.each<{
    label: string;
    tasks: (library: LibraryDouble) => AheadTaskRow[];
    titles: string[];
  }>([
    {
      label: 'only a subagent of its agent has the server',
      tasks: (library) => [
        taskRow(
          'digest',
          library.add({
            kind: 'deep_agent',
            name: 'research',
            ownerId: OWNER,
            content: deepContent(['logs']),
          }),
        ),
      ],
      titles: ['digest'],
    },
    {
      label: 'its agent has all servers',
      tasks: (library) => [taskRow('digest', addAgent(library, ['*']))],
      titles: ['digest'],
    },
    {
      label: 'no agent: the main chat runs it',
      tasks: () => [taskRow('digest', null)],
      titles: ['digest'],
    },
    {
      label: 'an activity of the assistant, which has no such server',
      tasks: () => [{ ...taskRow('digest', null), ledBy: 'assistant' }],
      titles: [],
    },
    {
      label:
        'several, in the order of the list, without the agent of another server',
      tasks: (library) => [
        taskRow('morning', addAgent(library, ['logs', 'wiki'])),
        taskRow('noon', addAgent(library, ['wiki'])),
        taskRow('evening', null),
      ],
      titles: ['morning', 'evening'],
    },
    {
      label: 'its agent is no longer available to the user',
      tasks: (library) => [
        taskRow('digest', addAgent(library, ['logs'], COLLEAGUE)),
      ],
      titles: [],
    },
  ])('$label', async ({ tasks, titles }) => {
    const library = createLibraryDouble();
    addBuiltin(library, 'chat', ['*']);
    addBuiltin(library, 'assistant', ['wiki']);
    const rows = tasks(library);

    const serverTasks = new ServerTasks(
      { listAhead: async () => rows },
      library,
    );

    const byServer = await serverTasks.titlesByServer(OWNER, ['logs']);

    expect(byServer.get('logs')).toEqual(titles);
  });
});
