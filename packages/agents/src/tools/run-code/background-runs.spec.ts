import type {
  CodeRunner,
  RunOutcome,
  RunRequest,
} from '@overture-os/code-runner';
import { createLogger } from '@overture-os/common';
import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';
import type {
  CodeCallsRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import type {
  StepContext,
  StepEffects,
  TaskControl,
  TaskEndHookInput,
} from '@overture-os/runtime';

import type { ConversationFiles } from '../../files/conversation-files';
import type { ScriptTaskInput } from '../../session/task-tree';
import type { AgentsConfig } from '../../shared/config';
import type { CallRecords } from '../call-records';
import type { CodeCalls } from '../code-call';
import type { OutsideAgentTool, ToolCaller } from '../tool';
import type { ToolRegistry } from '../tool-registry';

import { BackgroundRuns } from './background-runs';
import { CodeRunTask } from './code-run-task';
import { BACKGROUND_AFTER_MS, RunCodeTool } from './run-code';

const PAYLOAD_MAX_BYTES = 2000;
const TASK_ID = 'script-1';

const CALL = {
  op: 'call',
  id: 1,
  name: 'mcp__logs__search',
  args: {},
} as const;

/** A process the executor double started; it ends by `end` or when its signal fires. */
interface Process {
  readonly request: RunRequest;
  readonly end: (outcome: RunOutcome) => void;
}

/** One place per user, so a place that stays taken refuses the next run. */
function setUp() {
  const warnings: string[] = [];

  const logger = createLogger({
    sinks: [{ write: ({ message }) => warnings.push(message) }],
    minLevel: 'warn',
  });

  const processes: Process[] = [];

  const codeRunner: CodeRunner = {
    run: (request) =>
      new Promise<RunOutcome>((resolve) => {
        processes.push({ request, end: resolve });

        request.signal?.addEventListener('abort', () =>
          resolve({
            status: 'failed',
            reason: 'aborted',
            text: null,
            line: null,
            output: '',
          }),
        );
      }),
  };

  /** The audit rows in the order they were opened, each with every outcome it was closed with. */
  const rows: string[][] = [];

  const codeCallRows = {
    open: async () => {
      rows.push([]);
    },
    close: async ({ seq }: { seq: number }, { outcome }: { outcome: string }) =>
      rows[seq - 1]?.push(outcome),
    closeOpenOfRun: async () => {
      for (const row of rows) if (row.length === 0) row.push('unknown');
    },
  } as unknown as CodeCallsRepository;

  const settingsRows = {
    read: async () => ({
      value: {
        storeFromChars: 100_000,
        previewChars: 200,
        readMaxTokens: 25_000,
      },
    }),
  } as unknown as SettingsRepository;

  /** The calls that reached the server; with `hang` they end only by their signal. */
  const server = { sent: 0, hang: false };

  const codeCalls = {
    call: async (_call: unknown, scope: { signal: AbortSignal }) => {
      server.sent += 1;

      if (server.hang) {
        await new Promise((resolve) =>
          scope.signal.addEventListener('abort', resolve),
        );

        return { kind: 'aborted' };
      }

      return {
        kind: 'done',
        outcome: 'success',
        text: 'found',
        fullResult: { value: 'found' },
      };
    },
  } as unknown as CodeCalls;

  const runs = new BackgroundRuns();

  const tool = new RunCodeTool(
    codeRunner,
    { markIntent: async () => true } as unknown as CallRecords,
    codeCallRows,
    {} as ToolResultsRepository,
    settingsRows,
    {} as ToolRegistry,
    codeCalls,
    {
      codeRun: {
        timeoutMs: 600_000,
        memoryMb: 512,
        maxToolCalls: 200,
        maxConcurrent: 16,
        maxConcurrentPerUser: 1,
        resultMaxBytes: 16_384,
        budgets: {},
      },
    } as unknown as Pick<AgentsConfig, 'codeRun'>,
    (text) => text,
    {} as ConversationFiles,
    runs,
    { holdChangeOf: async () => false },
  ).runCodeTool as OutsideAgentTool<unknown>;

  /** The agent's step: once it has ended, its `guard` is `fenced`. */
  const step = { ended: false };

  const call = (toEnd = false) =>
    tool.execute({
      args: { description: 'Count errors', class: 'read', script: 'return 1;' },
      caller: {
        agentId: 'agent',
        ownerId: 'owner',
        servers: [],
        attendance: { kind: 'user' },
        trackerTaskIds: [],
        run: { version: { number: 1 } },
      } as unknown as ToolCaller,
      callId: 'call',
      signal: new AbortController().signal,
      logger,
      guard: async (work) =>
        step.ended
          ? { outcome: 'fenced' }
          : { outcome: 'committed', value: await work() },
      toEnd,
      deadline: Number.MAX_SAFE_INTEGER,
      yieldSlot: () => {},
    });

  const input: ScriptTaskInput = {
    callId: 'call',
    title: 'Count errors',
    script: null,
    startedAt: '2026-12-23T10:00:00.000Z',
  };

  const task = {
    taskId: TASK_ID,
    type: CODE_RUN_TASK_TYPE,
    parentId: 'agent',
    ownerId: 'owner',
    input,
  };

  const stored: unknown[] = [];

  const handler = new CodeRunTask(
    runs,
    {
      storeResult: async (...args: unknown[]) => {
        stored.push(args);
      },
    } as unknown as CallRecords,
    codeCallRows,
    settingsRows,
    { get: async () => task } as unknown as TaskControl,
    { inboxPayloadMaxBytes: PAYLOAD_MAX_BYTES },
    logger,
  );

  return {
    warnings,
    step,
    processes,
    rows,
    server,
    stored,
    call,
    /** Starts a run and lets it go to the background. */
    async toBackground() {
      const pending = call();
      await vi.advanceTimersByTimeAsync(BACKGROUND_AFTER_MS);
      const execution = await pending;
      step.ended = true;
      const process = processes[0];
      if (process === undefined) throw new Error('no process was started');

      return { execution, process };
    },
    /** The one step of the script's task. */
    taskStep: () =>
      handler.step({
        ...task,
        signal: new AbortController().signal,
        logger,
        guard: async (work: () => Promise<unknown>) => ({
          outcome: 'committed',
          value: await work(),
        }),
        yieldSlot: () => {},
      } as unknown as StepContext),
    /** The end of the script's task, as the hook gets it. */
    taskEnds: () =>
      handler.ended({
        ...task,
        rootId: 'agent',
        status: 'stopped',
        failure: null,
        delivered: [],
        finishedAt: new Date(0),
      } as TaskEndHookInput),
  };
}

const returned = (value: string): RunOutcome => ({
  status: 'returned',
  value,
  output: 'printed',
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a long script goes to the background and ends once', () => {
  // Catches: an agent that waits for the whole script, a script started a second time, an outcome given twice.
  it('the call ends after 30 seconds, the same process ends as the task, and only once', async () => {
    const run = setUp();
    let early: unknown;
    const pending = run.call().then((result) => (early = result));
    await vi.advanceTimersByTimeAsync(BACKGROUND_AFTER_MS - 1);
    expect(early).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(await pending).toMatchObject({
      kind: 'background',
      task: { callId: 'call', title: 'Count errors', script: null },
    });

    const end = run.taskStep();
    run.processes[0]?.end(returned('"42 errors"'));

    expect(await end).toEqual({
      outcome: 'complete',
      result: { outcome: 'success', text: '42 errors', output: 'printed' },
    });

    await run.taskEnds();

    expect(await run.taskStep()).toMatchObject({
      outcome: 'fail',
      reason: 'restarted',
    });

    expect(run.processes).toHaveLength(1);
  });

  // Catches: a procedure or a trainer that reads «in the background» as the script's result.
  it('a call that needs the result waits for it', async () => {
    const run = setUp();
    const pending = run.call(true);
    await vi.advanceTimersByTimeAsync(BACKGROUND_AFTER_MS * 2);
    run.processes[0]?.end(returned('"late"'));

    expect(await pending).toMatchObject({ kind: 'done', text: 'late' });
  });

  // Catches: a script that is started again, or called failed, when its process died with the server.
  it('a task without a live run fails as restarted and starts nothing', async () => {
    const run = setUp();

    expect(await run.taskStep()).toMatchObject({
      outcome: 'fail',
      reason: 'restarted',
    });

    expect(run.processes).toHaveLength(0);
  });
});

// Catches: a call cut off as fenced, sent without its audit row, or sent twice while nobody holds the run.
it('a call made between the step and the task waits for the task and is sent once', async () => {
  const run = setUp();
  const { process } = await run.toBackground();

  const answer = process.request.onRequest(CALL, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(1000);
  expect(run.server.sent).toBe(0);

  const end = run.taskStep();
  expect(await answer).toEqual({ kind: 'value', value: 'found' });
  expect(run.server.sent).toBe(1);
  expect(run.rows).toEqual([['success']]);
  process.end(returned('1'));
  await end;
});

describe('the end of the task kills a live run', () => {
  // Catches: a stopped script that works on, holds the user's place, or leaves an audit row open or closed twice,
  //   or is logged as a lost one.
  it('the process gets the signal, the place is free, the open row is closed once', async () => {
    const run = setUp();
    run.server.hang = true;
    const { process } = await run.toBackground();
    const end = run.taskStep();

    const answer = process.request.onRequest(
      CALL,
      new AbortController().signal,
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(run.server.sent).toBe(1);

    await run.taskEnds();
    await answer;
    await end;

    expect(process.request.signal?.aborted).toBe(true);
    expect(run.rows).toEqual([['interrupted']]);
    expect(run.warnings).toEqual([]);
    run.step.ended = false;
    void run.call();
    await vi.advanceTimersByTimeAsync(0);
    expect(run.processes).toHaveLength(2);
  });

  // Catches: a call of a script stopped before its task adopted it that still reaches the server.
  it('a call that waits for the task is not sent', async () => {
    const run = setUp();
    const { process } = await run.toBackground();

    const answer = process.request.onRequest(
      CALL,
      new AbortController().signal,
    );

    await run.taskEnds();

    expect(await answer).toEqual({ kind: 'finish', reason: 'aborted' });
    expect(run.server.sent).toBe(0);
    expect(run.rows).toEqual([]);
  });
});

// Catches: an outcome the task cannot hold, which the runtime would refuse and the agent would read as a restart.
describe('an outcome larger than a task holds still arrives', () => {
  it('a result is stored whole and named by its wrapper', async () => {
    const run = setUp();
    const { process } = await run.toBackground();
    const text = 'x'.repeat(PAYLOAD_MAX_BYTES);
    process.end(returned(JSON.stringify(text)));

    const end = await run.taskStep();

    if (end.outcome !== 'complete') throw new Error(`ended ${end.outcome}`);

    expect(end.result).toMatchObject({
      outcome: 'success',
      text: expect.stringMatching(/^\[stored result\]/),
    });

    expect(Buffer.byteLength(JSON.stringify(end.result))).toBeLessThanOrEqual(
      PAYLOAD_MAX_BYTES,
    );

    await end.commit?.({} as StepEffects);
    expect(run.stored).toEqual([['agent', 'call', { value: text, text }]]);
  });

  it("the script's failure is cut and stays its own", async () => {
    const run = setUp();
    const { process } = await run.toBackground();

    process.end({
      status: 'failed',
      reason: 'exception',
      text: 'y'.repeat(PAYLOAD_MAX_BYTES * 2),
      line: null,
      output: '',
    });

    const end = await run.taskStep();

    if (end.outcome !== 'fail') throw new Error(`ended ${end.outcome}`);

    expect(end.reason).toBe('script_failed');
    expect(end.message.length).toBeLessThanOrEqual(1000);
  });
});
