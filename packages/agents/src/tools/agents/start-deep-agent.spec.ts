import { silentLogger } from '@overture-os/common/testing';
import { FIXTURE_PRICE } from '@overture-os/contracts/testing';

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
const CHAT_MODEL = 'anthropic/claude-haiku-5-5';

const BRIEF = {
  question: 'Why did checkout errors rise on Monday?',
  boundaries: 'Last 3 days',
  result: 'A short list of causes with numbers',
};

/** The user sees a deep agent without a model of its own. */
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

  return library;
}

/** `prepare` and `execute` as the runner calls them after the decision, with the confirmed arguments. */
async function runConfirmed(deepAgent: string) {
  const library = createLibrary();
  /** The sessions the tool wrote in the commit. */
  const started: unknown[] = [];

  const tool = createStartDeepAgentTool({
    library,
    access: createAccessGateDouble({
      prices: { [CHAT_MODEL]: FIXTURE_PRICE },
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
    logger: silentLogger,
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

// The deep agent of the confirmed name starts on its version and the chat's model with the confirmed brief as JSON.
describe('start_deep_agent on the confirmed brief', () => {
  it.each<[string, string, unknown[], object]>([
    [
      'a deep agent starts on its version',
      DEEP_AGENT_NAME,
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
  ])('%s', async (_case, name, expectedStarts, expected) => {
    const { started, result } = await runConfirmed(name);

    expect(started).toEqual(expectedStarts);
    expect(result).toMatchObject(expected);
  });
});
