import { createLogger } from '@overture-os/common';
import type { MessagesRepository } from '@overture-os/db';
import type { StepEffects } from '@overture-os/runtime';

import type { SessionStart } from '../../session/sessions';
import {
  createAccessGateDouble,
  createLibraryDouble,
  createProviderRegistryDouble,
} from '../../testing';
import type { Attendance, ToolCaller, ToolRunResult } from '../tool';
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
  /** The user turns the plugin off after he has confirmed the card. */
  readonly offAfterCard?: boolean;
}

/** Asks for Codex as the tool step does: the review, the user's approval of the card it made, then the call itself. */
async function startCodex({
  installationId,
  attendance = { kind: 'user' },
  trainingId,
  offAfterCard = false,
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
    logger: createLogger({ sinks: [], minLevel: 'error' }),
  });
  const caller = {
    agentId: 'chat-1',
    ownerId: OWNER,
    rootId: 'chat-1',
    depth: 0,
    run: { model: MODEL },
    attendance,
    trainingId: trainingId ?? null,
    listed: await library.listVisible(OWNER),
  } as unknown as ToolCaller;
  const call = {
    callId: 'call-1',
    ...(installationId === undefined ? {} : { installationId }),
  };

  const review = await tool.confirmation?.review?.(ARGS, caller, call);
  const now: ToolCaller = offAfterCard ? { ...caller, listed: [] } : caller;
  const prepared = await tool.prepare?.({ ...call, args: ARGS, caller: now });
  const result: ToolRunResult = await tool.execute({
    ...call,
    args: ARGS,
    caller: now,
    prepared,
    effects: {
      spawn: async ({ type }: { type: string }) => {
        types.push(type);
        return 'child-1';
      },
    } as unknown as StepEffects,
    ...(review?.kind === 'card' ? { confirmed: review.content } : {}),
  });
  return {
    card: review?.kind === 'card' ? review.content : null,
    outcome: result.kind === 'refused' ? result.reason : result.outcome,
    started,
  };
}

// A CLI changes files on the user's computer: it starts only on his decision, and no other agent starts instead of it.
describe('start_agent with the name of a CLI', () => {
  it('starts it on the confirmed card, on the computer of the call', async () => {
    expect(await startCodex({ installationId: DESKTOP })).toEqual({
      card: {
        executor: 'codex',
        task: ARGS.prompt,
        files: [],
        placeId: 'chat-1:call-1',
      },
      outcome: 'success',
      started: [
        {
          type: 'cli_agent',
          cli: {
            installationId: DESKTOP,
            placeId: 'chat-1:call-1',
            model: null,
            effort: null,
            costUsd: null,
            turn: null,
            lastTurnAfterSeq: null,
          },
        },
      ],
    });
  });

  it.each<[string, Situation]>([
    ['from the web', {}],
    [
      'in a run of a schedule',
      {
        installationId: DESKTOP,
        attendance: { kind: 'schedule', scheduleId: 's-1', access: 'full' },
      },
    ],
    ['in a training', { installationId: DESKTOP, trainingId: 't-1' }],
  ])('%s asks nothing and starts nothing', async (_, situation) => {
    expect(await startCodex(situation)).toEqual({
      card: null,
      outcome: 'desktop_required',
      started: [],
    });
  });

  it('starts nothing when the plugin went off after the card', async () => {
    const { outcome, started } = await startCodex({
      installationId: DESKTOP,
      offAfterCard: true,
    });
    expect({ outcome, started }).toEqual({
      outcome: 'plugin_off',
      started: [],
    });
  });
});
