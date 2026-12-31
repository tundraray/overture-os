import { describe, expect, it } from 'vitest';

import {
  recordListText,
  type ChatRecord,
  type RecordOwnership,
  type UsableServer,
} from './record-listing';

const ID = '00000000-0000-4000-8000-000000000001';

function record(ownership: RecordOwnership, shared: boolean): ChatRecord {
  return {
    id: ID,
    kind: 'deep_agent',
    name: 'Log review',
    description: 'Collects the logs\nand answers',
    version: 1,
    versionId: '00000000-0000-4000-8000-000000000002',
    builtinKey: null,
    author: null,
    mine: ownership === 'own',
    offerInChat: true,
    ownership,
    shared,
    body: {
      kind: 'deep_agent',
      content: {
        prompt: 'Look into it',
        servers: [],
        model: null,
        maxTurns: 20,
        subagents: [
          {
            name: 'collector',
            description: 'Collects',
            prompt: 'Collect',
            servers: ['logs'],
            model: null,
            maxTurns: 10,
            maxRuns: 2,
          },
        ],
        finalSubagent: null,
        listDelegation: true,
        selfLearning: false,
        scripts: [],
        procedures: [],
        skills: [],
      },
    },
  };
}

const JIRA: UsableServer = { server: 'jira', tools: ['search_issues'] };
const NO_TOOLS: UsableServer = { server: 'logs', tools: [] };

/** Twenty records of about a thousand characters a line, more than one answer holds. */
const MANY_RECORDS = Array.from({ length: 20 }, () => ({
  ...record('own', false),
  name: 'n'.repeat(900),
}));

// 1 (rule), deep-agents Risks (a long description of the servers): whose a record is, which servers
// are named, and the cut of a long answer.
describe('recordListText', () => {
  it.each([
    {
      label: 'own record, not shared',
      records: [record('own', false)],
      servers: [JIRA],
      has: [
        `- ${ID} | deep_agent | Log review | yours | not shared | Collects the logs and answers`,
      ],
      lacks: [],
    },
    {
      label: 'a record of a turned-on plugin',
      records: [record('plugin', false)],
      servers: [JIRA],
      has: ['| plugin | not shared |'],
      lacks: ['| yours |'],
    },
    {
      label: 'system record',
      records: [record('system', true)],
      servers: [JIRA],
      has: ['| system | shared |'],
      lacks: [],
    },
    {
      label: 'a server without an allowed tool is not named',
      records: [],
      servers: [JIRA, NO_TOOLS],
      has: ['You see no library records.', '- jira: search_issues'],
      lacks: ['logs'],
    },
    {
      label: 'no usable server',
      records: [],
      servers: [NO_TOOLS],
      has: ['You may use no MCP server.'],
      lacks: ['logs'],
    },
    {
      label: 'cut past the limit with a note',
      records: MANY_RECORDS,
      servers: [JIRA],
      has: [
        'Library records you see',
        '[cut: 8 more lines are not shown, the answer is limited to 16000 characters]',
      ],
      lacks: ['jira'],
    },
  ])('$label', ({ records, servers, has, lacks }) => {
    const text = recordListText(records, servers);
    for (const part of has) expect(text).toContain(part);
    for (const part of lacks) expect(text).not.toContain(part);
  });
});
