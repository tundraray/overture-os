import { z } from 'zod';

import { READ_SKILL_TOOL } from '@overture-os/contracts';

import type { McpTool } from '../../../mcp/registry/mcp-tool';
import type {
  AgentToolDefinition,
  HistoryEntry,
  RequestTool,
} from '../../../session/history-entries';
import { LOAD_TOOLS_TOOL } from '../../../tools/load-tools';
import type { SessionTool } from '../../../tools/tool-registry';

import {
  awaitsLoading,
  requestTools,
  startTools,
  toolsToLoad,
  unavailableTools,
} from './request-tools';

function own(name: string, deferred = false): SessionTool {
  const argsSchema = z.object({});
  return {
    kind: 'own',
    name,
    description: `${name} now`,
    inputSchema: argsSchema,
    tool: {
      name,
      description: name,
      argsSchema,
      mode: 'outside',
      deferred,
      execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
    },
  };
}

function mcp(name: string): SessionTool {
  return {
    kind: 'external',
    name,
    description: `${name} now`,
    inputSchema: { type: 'object' },
    mcp: { server: 'logs', tool: name, readOnly: true } as McpTool,
    serverNote: '',
  };
}

const ASK = own('ask_user');
const SEARCH = mcp('search');
const TAIL = mcp('tail');
const APP = own('create_app', true);
const SCRIPT = own('script__sum');

const described = (name: string, when: string): AgentToolDefinition => ({
  name,
  description: `${name} ${when}`,
  schema: '{"type":"object","properties":{"b":{},"a":{}}}',
});

/** A tool of a stored start. */
const held = (name: string, loaded = false): RequestTool => ({
  ...described(name, 'at the start'),
  loaded,
});

/** The result of the call at `seq`, which opened the tools as they read `when`. */
function opening(
  seq: number,
  names: readonly string[],
  when = 'as opened',
  tool: string = LOAD_TOOLS_TOOL,
): HistoryEntry {
  return {
    seq,
    kind: 'tool_result',
    createdAt: new Date(0),
    content: {
      callId: `call-${seq}`,
      tool,
      server: null,
      args: {},
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: '',
      tools: names.map((name) => described(name, when)),
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
    },
  };
}

const read = (list: readonly RequestTool[]): string[] =>
  list.map(
    ({ description, loaded }) => `${description}${loaded ? ', loaded' : ''}`,
  );

// Red if what stands in the list already is changed or moved: the provider's cache and the signed reasoning go with it.
describe('a request repeats the tools of its start and adds the opened ones to the end', () => {
  it.each<[string, RequestTool[], HistoryEntry[], string[]]>([
    [
      'opened twice: one place, the first description, the order of first opening',
      [held('ask_user')],
      [opening(6, ['tail'], 'first'), opening(8, ['search', 'tail'], 'second')],
      ['ask_user at the start', 'tail first, loaded', 'search second, loaded'],
    ],
    [
      'opened up to the start: only what the start took of it',
      [held('ask_user'), held('tail', true)],
      [opening(3, ['tail', 'search'])],
      ['ask_user at the start', 'tail at the start, loaded'],
    ],
    [
      'a tool of the start opened again keeps its place and text',
      [held('tail', true), held('search', true)],
      [opening(6, ['search'])],
      ['tail at the start, loaded', 'search at the start, loaded'],
    ],
  ])('%s', (_, tools, entries, expected) => {
    expect(read(requestTools({ tools, seq: 5 }, entries))).toEqual(expected);
  });
});

// Red if a compaction loses a loaded tool, brings back one without a right, or takes a text out of an imported history.
it('a new start holds the ordinary tools, then those opened before it that may still be called, as they read now', () => {
  expect(
    read(
      startTools({
        ordinary: [ASK, APP],
        candidates: [ASK, SEARCH, SCRIPT, APP],
        history: [
          opening(1, ['script__sum'], 'as opened', READ_SKILL_TOOL),
          opening(2, ['tail', 'search', 'create_app']),
        ],
      }),
    ),
  ).toEqual([
    'ask_user now',
    'create_app now',
    'script__sum now, loaded',
    'search now, loaded',
  ]);
});

// Red if every load repeats the list of its server.
it.each<[string, SessionTool[], HistoryEntry[], string[]]>([
  [
    'a deferred tool stays in its list once loaded, a tool of the start is in none',
    [ASK, SEARCH],
    [opening(6, ['search'])],
    ['search'],
  ],
  [
    'a script loaded by name stays named: a load tells nothing new',
    [ASK, SCRIPT],
    [opening(6, ['script__sum'])],
    ['script__sum'],
  ],
  [
    'a script of a skill read after the start needs no loading',
    [ASK, SCRIPT],
    [opening(6, ['script__sum'], 'as opened', READ_SKILL_TOOL)],
    [],
  ],
])('the tools to load: %s', (_, candidates, entries, expected) => {
  const start = { tools: [held('ask_user')], seq: 5 };

  expect(
    toolsToLoad({ candidates, start, entries }).map(({ name }) => name),
  ).toEqual(expected);
});

// Red if the model is not told of a tool it lost, or reads of one it never saw.
it.each<[string, SessionTool[], HistoryEntry[], string[]]>([
  [
    'a tool of the start and one loaded after it, both revoked',
    [],
    [opening(6, ['search'])],
    ['ask_user', 'search'],
  ],
  [
    'one the tail opened before the start was built',
    [ASK, TAIL],
    [opening(3, ['search', 'tail'])],
    ['search'],
  ],
])(
  'the tools that cannot be called now: %s',
  (_, candidates, history, expected) => {
    const start = { tools: [held('ask_user')], seq: 5 };

    expect(unavailableTools({ candidates, start, history })).toEqual(expected);
  },
);

// Red if a model that repeats a call after a compaction is not told to load the tool, or is sent to load one it cannot.
it.each<[string, string, boolean]>([
  ['opened before the start and not taken into it', 'search', true],
  ['held by the start', 'ask_user', false],
  ['without a right', 'tail', false],
])('a tool %s: awaits loading or not', (_, name, expected) => {
  expect(
    awaitsLoading(name, {
      candidates: [ASK, SEARCH, APP],
      start: { tools: [held('ask_user')], seq: 5 },
      entries: [opening(3, ['search', 'tail']), opening(6, ['create_app'])],
    }),
  ).toBe(expected);
});
