import { createLogger } from '@overture-os/common';
import type { ModelPrice } from '@overture-os/contracts';

import {
  createAccessGateDouble,
  createLibraryDouble,
  createProviderRegistryDouble,
} from '../../testing';

import {
  createStartDeepAgentTool,
  type StartDeepAgentArgs,
} from './start-deep-agent';

const OWNER = 'owner-1';
const DEEP_AGENT_NAME = 'Demo research';
const DEEP_AGENT_ID = '7d2e4f61-1a3b-4c5d-8e9f-0a1b2c3d4e5f';
const AGENT_NAME = 'Log reader';
const CHAT_MODEL = 'anthropic/claude-haiku-5-5';

const PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
  longContext: null,
};

const BRIEF = {
  question: 'Why did checkout errors rise on Monday?',
  boundaries: 'Last 3 days',
  result: 'A short list of causes with numbers',
};

/** The user sees a deep agent without a model of its own and an agent. */
function createLibrary() {
  const library = createLibraryDouble();

  library.add({
    id: DEEP_AGENT_ID,
    kind: 'deep_agent',
    name: DEEP_AGENT_NAME,
    ownerId: null,
    everyone: true,
    content: {
      prompt: 'Research.',
      servers: [],
      model: null,
      maxTurns: 20,
      subagents: [],
      finalSubagent: null,
      listDelegation: true,
      selfLearning: false,
      scripts: [],
      procedures: [],
      skills: [],
    },
  });

  library.add({
    kind: 'agent',
    name: AGENT_NAME,
    ownerId: null,
    everyone: true,
    content: {
      executor: 'model',
      prompt: 'Read logs.',
      servers: [],
      model: null,
      maxTurns: 10,
      agents: [],
      tools: [],
      skills: [],
    },
  });

  return library;
}

/** `prepare` and `execute` as the runner calls them after the decision, with the confirmed arguments. */
async function runConfirmed(deepAgent: string, modelAllowed: boolean) {
  const library = createLibrary();
  /** The sessions the tool wrote in the commit. */
  const started: unknown[] = [];

  const tool = createStartDeepAgentTool({
    library,
    access: createAccessGateDouble({
      prices: { [CHAT_MODEL]: PRICE },
      refusedModels: modelAllowed
        ? {}
        : { [CHAT_MODEL]: { kind: 'refused', reason: 'model_not_allowed' } },
    }),
    providers: createProviderRegistryDouble({ anthropic: 'ready' }),
    audit: async () => undefined,
    history: { answeredRecords: async () => [] },
    sessions: {
      ensureSession: async (_task, { run, ...start }) => {
        started.push({
          ...start,
          agentId: run.version.agentId,
          model: run.model,
        });
      },
    },
    files: { givenBy: async () => [] },
    maxDepth: 3,
    logger: createLogger({ sinks: [], minLevel: 'error' }),
  });

  const args: StartDeepAgentArgs = { deepAgent, ...BRIEF };

  const call = {
    callId: 'call-1',
    args,
    caller: {
      agentId: 'chat-1',
      ownerId: OWNER,
      rootId: 'chat-1',
      root: true,
      depth: 0,
      attendance: { kind: 'user' },
      trackerTaskIds: [],
      run: { model: CHAT_MODEL },
      listed: await library.listVisible(OWNER),
    },
  };

  const result = await tool.execute({
    ...call,
    effects: { spawn: async () => 'run-42' },
    prepared: await tool.prepare?.(call as never),
  } as unknown as Parameters<typeof tool.execute>[0]);

  return { started, result };
}

// The deep agent of the confirmed name starts on its version and the chat's model with the confirmed brief as JSON;
// the name of an agent and a refused model start nothing.
describe('start_deep_agent on the confirmed brief', () => {
  it.each<[string, string, boolean, unknown[], object]>([
    [
      'a deep agent starts on its version',
      DEEP_AGENT_NAME,
      true,
      [
        {
          agentId: DEEP_AGENT_ID,
          model: CHAT_MODEL,
          prompt:
            '{"question":"Why did checkout errors rise on Monday?","boundaries":"Last 3 days","result":"A short list of causes with numbers"}',
          description: 'Why did checkout errors rise on Monday?',
          files: [],
          startCallId: 'call-1',
        },
      ],
      { kind: 'done', outcome: 'success', childAgentId: 'run-42' },
    ],
    [
      'the name of an agent starts nothing and names the tool that starts it',
      AGENT_NAME,
      true,
      [],
      {
        kind: 'refused',
        reason: 'not_allowed',
        refusalDetail: null,
        text: 'This name is an agent, not a deep agent: start it with start_agent.',
      },
    ],
    [
      'a model not allowed starts nothing and names the model',
      DEEP_AGENT_NAME,
      false,
      [],
      {
        kind: 'refused',
        reason: 'model_not_allowed',
        refusalDetail: { model: CHAT_MODEL },
      },
    ],
  ])('%s', async (_case, name, modelAllowed, expectedStarts, expected) => {
    const { started, result } = await runConfirmed(name, modelAllowed);

    expect(started).toEqual(expectedStarts);
    expect(result).toMatchObject(expected);
  });
});
