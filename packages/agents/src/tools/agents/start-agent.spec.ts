import { silentLogger } from '@overture-os/common/testing';
import type { MessagesRepository } from '@overture-os/db';
import type { StepEffects } from '@overture-os/runtime';

import type { SessionStart } from '../../session/sessions';
import {
  createAccessGateDouble,
  createLibraryDouble,
  createProviderRegistryDouble,
} from '../../testing';
import type { Attendance, ToolCaller } from '../tool';

import { createStartAgentTool } from './start-agent';

const OWNER = '00000000-0000-4000-8000-0000000000b2';
const DESKTOP = '00000000-0000-4000-8000-0000000000d1';
const MODEL = 'anthropic/claude-haiku-5-5';

const ARGS = {
  agent: 'Codex',
  description: 'Fix the import',
  prompt: 'Fix the import of invoices',
};

interface Situation {
  readonly installationId?: string;
  readonly attendance?: Attendance;
  readonly trainingId?: string;
}

/** Calls the tool as the tool step does; the user sees Codex. */
async function callStartAgent({
  installationId,
  attendance = { kind: 'user' },
  trainingId,
}: Situation) {
  const library = createLibraryDouble();

  library.add({
    kind: 'agent',
    name: 'Codex:Codex',
    ownerId: null,
    viewers: [OWNER],
    content: {
      executor: 'codex',
      prompt: '',
      servers: [],
      model: null,
      maxTurns: 1,
      agents: [],
      tools: [],
      skills: [],
    },
  });

  const started: { type: string; cli: SessionStart['cli'] }[] = [];
  const types: string[] = [];

  const tool = createStartAgentTool({
    library,
    access: createAccessGateDouble({ prices: {} }),
    providers: createProviderRegistryDouble({ anthropic: 'ready' }),
    audit: async () => undefined,
    maxDepth: 3,
    sessions: {
      ensureSession: async (_task, { cli }) => {
        started.push({ type: types.at(-1) ?? '', cli });
      },
    },
    messageRows: {} as MessagesRepository,
    history: { answeredRecords: async () => [] },
    files: { givenBy: async () => [] },
    cliAccess: {
      startRefusal: async (_rootId, computer) =>
        computer === null ? 'desktop_required' : null,
    },
    logger: silentLogger,
  });

  const call = {
    callId: 'call-1',
    args: ARGS,
    caller: {
      agentId: 'chat-1',
      ownerId: OWNER,
      rootId: 'chat-1',
      depth: 0,
      run: { model: MODEL },
      attendance,
      trackerTaskIds: [],
      trainingId: trainingId ?? null,
      listed: await library.listVisible(OWNER),
    } as unknown as ToolCaller,
    ...(installationId === undefined ? {} : { installationId }),
  };

  const result = await tool.execute({
    ...call,
    prepared: (await tool.prepare?.(call))!,
    effects: {
      spawn: async ({ type }: { type: string }) => {
        types.push(type);
        return 'child-1';
      },
    } as unknown as StepEffects,
  });

  return { result, started };
}

async function startCodex(situation: Situation) {
  const { result, started } = await callStartAgent(situation);
  return {
    outcome: result.kind === 'refused' ? result.reason : result.outcome,
    started,
  };
}

// A CLI changes files on the user's computer: it starts only there and on his message, and no other agent starts
// instead of it.
describe('start_agent with the name of a CLI', () => {
  it('starts it at once on the computer of the call', async () => {
    expect(await startCodex({ installationId: DESKTOP })).toEqual({
      outcome: 'success',
      started: [
        {
          type: 'cli_agent',
          cli: {
            installationId: DESKTOP,
            placeId: 'chat-1:call-1',
            model: null,
            effort: null,
            feed: null,
            turn: null,
            lastTurnAfterSeq: null,
          },
        },
      ],
    });
  });

  it.each<[string, Situation, string]>([
    ['from the web', {}, 'desktop_required'],
    [
      'in a run of a task at its time',
      {
        installationId: DESKTOP,
        attendance: {
          kind: 'tracker_task',
          trackerTaskId: 't-1',
          access: 'full',
        },
      },
      'desktop_required',
    ],
    [
      'in a training',
      { installationId: DESKTOP, trainingId: 't-1' },
      'desktop_required',
    ],
  ])('starts nothing %s', async (_, situation, outcome) => {
    expect(await startCodex(situation)).toEqual({ outcome, started: [] });
  });
});
