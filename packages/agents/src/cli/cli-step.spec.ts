import type {
  CliAnswer,
  CliEvent,
  CliRequest,
  CliTurn,
  PluginAction,
} from '@overture-os/contracts';
import { createLogger } from '@overture-os/common';
import type { ConversationCli } from '@overture-os/db';
import {
  QUESTION_TASK_TYPE,
  type StepContext,
  type StepMessage,
  type Task,
} from '@overture-os/runtime';

import type { PluginActionCallEntry } from '../access-gate';
import type { TurnWork } from '../agent/base-agent';
import { interruptedEvent } from '../agent/step/step-common';
import type { LocalActionRuns, LocalLaunch } from '../apps/local-action-runs';
import { PluginActionTools } from '../apps/plugin-action-tools';
import type { AskedCall } from '../mcp/mid-step-questions';
import { CallRecords } from '../session/call-records';
import type { NewHistoryEntry } from '../session/history';
import type { ActionCall, HistoryEntry } from '../session/history-entries';
import { ToolRunner } from '../tools/tool-runner';
import type { CliAgent } from './cli-agent';
import { runCliStep } from './cli-step';
import type { CliAttachment, CliAttachmentEnd, CliBatchEnd } from './cli-turns';

const CONVERSATION = '00000000-0000-4000-8000-000000000001';
const STEP_MS = 120_000;
const OPEN_COMMAND = {
  callId: 'call-1',
  name: 'cli_command',
  args: { command: 'npm test' },
} as const;
const RUNNING = { id: 'turn-1', accepted: 1, fromSeq: 1 };

const PERMISSION: CliRequest = {
  requestId: 'request-1',
  callId: OPEN_COMMAND.callId,
  kind: 'permission',
  subject: 'command',
  target: 'npm test',
  session: 'same',
};
const MESSAGE = {
  messageId: 'message-1',
  seq: 1,
  kind: 'user_message',
  payload: {
    text: 'And the lint',
    tools: [],
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
  createdAt: new Date(0),
} as unknown as StepMessage;
const INTERRUPT = {
  ...MESSAGE,
  messageId: 'message-2',
  seq: 2,
  kind: 'interrupt',
  payload: {},
} as StepMessage;
/** The question of the open card about `PERMISSION`. */
const CARD = {
  taskId: 'question-1',
  parentId: CONVERSATION,
  type: QUESTION_TASK_TYPE,
  status: 'waiting',
  input: {
    payload: { requestId: PERMISSION.requestId, callId: PERMISSION.callId },
  },
} as Task;

const ACTION: PluginAction = {
  name: 'run_program',
  title: 'Run a program',
  description: 'Runs a program.',
  inputs: [],
  changes: true,
  executor: 'local',
  timeoutSeconds: 10,
};
const ACTION_CALL: ActionCall = {
  callId: 'action-1',
  tool: 'plugin__project_folder__run_program',
  server: null,
  args: {},
  action: {
    plugin: { key: 'project_folder', name: 'Project folder' },
    title: ACTION.title,
  },
  installationId: 'computer-1',
};
const ACTION_REQUEST: CliRequest = {
  requestId: 'request-2',
  callId: ACTION_CALL.callId,
  kind: 'action',
  action: ACTION_CALL.tool,
  args: {},
};
/** The question of the open card about `ACTION_REQUEST`. */
const ACTION_CARD = {
  ...CARD,
  taskId: 'question-2',
  input: {
    payload: {
      requestId: ACTION_REQUEST.requestId,
      callId: ACTION_REQUEST.callId,
    },
  },
} as Task;
const APPROVED_CARD = {
  ...ACTION_CARD,
  status: 'completed',
  result: { approve: true },
} as Task;
/** What an earlier step wrote of the call up to its card, and up to its sending. */
const ASKED: readonly NewHistoryEntry[] = [
  { kind: 'action_call', content: { source: 'cli', call: ACTION_CALL } },
  {
    kind: 'tool_confirmation',
    content: { callId: ACTION_CALL.callId, questionId: ACTION_CARD.taskId },
  },
];
const SENT: readonly NewHistoryEntry[] = [
  ...ASKED,
  {
    kind: 'tool_sent',
    content: {
      callId: ACTION_CALL.callId,
      startedAt: new Date(0).toISOString(),
    },
  },
];
const PRESS = {
  ...MESSAGE,
  messageId: 'message-3',
  seq: 3,
  kind: 'action_call',
  payload: {
    call: { ...ACTION_CALL, callId: 'press-1', installationId: undefined },
  },
} as StepMessage;

const answer = (
  number: number,
  text: string,
  calls: Extract<CliEvent, { kind: 'answer' }>['calls'] = [],
): CliEvent => ({
  number,
  kind: 'answer',
  generationId: `generation-${number}`,
  text,
  calls,
});

/** What the computer does with each command the server sends it, in order. */
type Computer = (attachment: CliAttachment) => Promise<CliAttachmentEnd>;

/** A conversation whose rows are in memory and whose computer answers as told. */
function conversation(
  turn: ConversationCli['turn'],
  computers: Computer[],
  {
    messages = [],
    questions = [],
    compact = false,
    written = [],
    action = ACTION,
    pluginOn = true,
    stepMs = STEP_MS,
    child = false,
    lastTurnAfterSeq = turn === null ? null : 1,
  }: {
    readonly messages?: readonly StepMessage[];
    readonly questions?: Task[];
    readonly compact?: boolean;
    /** The entries after those every conversation has. */
    readonly written?: readonly NewHistoryEntry[];
    readonly action?: PluginAction;
    readonly pluginOn?: boolean;
    readonly stepMs?: number;
    /** Another agent started the conversation. */
    readonly child?: boolean;
    readonly lastTurnAfterSeq?: number | null;
  } = {},
) {
  const entries: HistoryEntry[] = [];
  const append = (added: readonly NewHistoryEntry[]) => {
    const written = added.map(
      (entry, index) =>
        ({
          ...entry,
          seq: entries.length + index + 1,
          createdAt: new Date(0),
        }) as HistoryEntry,
    );
    entries.push(...written);
    return written;
  };
  append([
    {
      kind: 'task',
      content: {
        text: 'Fix the test',
        tools: [],
        schedule: null,
        sentAt: null,
        files: [],
        mentions: [],
        context: null,
      },
    },
  ]);
  let cli: ConversationCli = {
    installationId: 'computer-1',
    placeId: CONVERSATION,
    model: null,
    effort: null,
    costUsd: null,
    turn,
    lastTurnAfterSeq,
  };
  if (turn !== null)
    append([
      {
        kind: 'model_answer',
        content: {
          generationId: 'generation-1',
          text: '',
          toolCalls: [
            {
              callId: OPEN_COMMAND.callId,
              tool: OPEN_COMMAND.name,
              server: null,
              args: OPEN_COMMAND.args,
            },
          ],
          firstTokenAt: null,
        },
      },
    ]);
  append(written);
  const session = () => ({ taskId: CONVERSATION, model: 'codex', cli });
  const sent: CliTurn[] = [];
  const attentions: string[] = [];
  /** The decisions written and the answers sent, in order. */
  const decided: unknown[] = [];
  const delayed: { refusal?: string; message: { text: string } }[] = [];
  const pending: StepMessage[] = [];
  const aborted = new AbortController();
  let taken = messages;
  let delivered: string[] = [];
  let heard: (notice: { taskId: string; status?: string }) => void = () => {};
  const history = {
    append: async (_: string, added: readonly NewHistoryEntry[]) =>
      append(added),
    visible: async () => entries,
    lastMessage: async () => undefined,
    callRecords: async (_: string, [callId]: readonly string[]) =>
      entries.filter(
        ({ content }) => 'callId' in content && content.callId === callId,
      ),
  };
  const audits: PluginActionCallEntry[] = [];
  const callRecords = new CallRecords(
    history as never,
    {} as never,
    {} as never,
    {} as never,
    async (entry) => {
      audits.push(entry as PluginActionCallEntry);
    },
    (text) => text,
  );
  /** Where the actions ran. */
  const ran: unknown[] = [];
  /** What the actions wait for before they end. */
  let running: Promise<void> = Promise.resolve();
  const agent = {
    run: { name: 'Codex', model: 'codex' },
    caller: {
      agentId: CONVERSATION,
      rootId: CONVERSATION,
      ownerId: 'user-1',
      attendance: { kind: 'user' },
    },
    history,
    library: {
      listVisible: async () =>
        pluginOn
          ? [
              {
                id: 'app-1',
                pluginActions: {
                  key: 'project_folder',
                  pluginName: 'Project folder',
                  actions: [action],
                },
              },
            ]
          : [],
    },
    usesPluginActions: true,
    pluginActions: new PluginActionTools(
      {
        launch: async ({ installationId, placeId }: LocalLaunch) => {
          ran.push({ installationId, placeId });
          await running;
          return { kind: 'done', outcome: 'success', text: 'Built' };
        },
      } as never,
      { resolve: async () => ({}) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      (text) => text,
    ),
    localActions: {
      computer: async ({
        actions,
        ...facts
      }: Parameters<LocalActionRuns['computer']>[0]) => ({
        ...facts,
        answers: new Map(actions.map((name) => [name, { available: true }])),
      }),
    },
    // Only its records and the action's own tool work in these tests.
    runner: Reflect.construct(ToolRunner, [
      callRecords,
      ...Array.from({ length: ToolRunner.length - 1 }, () => ({})),
    ]),
    resultRows: { findForRun: async () => undefined },
    conversationRows: {
      closedRoots: async () => [],
      grantedTools: async () => [],
      update: async (_: string, patch: { cli?: Partial<ConversationCli> }) => {
        cli = { ...cli, ...patch.cli };
      },
    },
    sessions: {
      get: async () => session(),
      getMany: async () => new Map(),
      interrupted: async () => {},
    },
    tasks: { listTree: async () => questions },
    control: {
      stop: async (taskId: string) => {
        const at = questions.findIndex(
          (question) => question.taskId === taskId,
        );
        if (questions[at].status === 'waiting')
          questions[at] = { ...questions[at], status: 'stopped' };
      },
    },
    questions: {
      hear: (_: string, listener: typeof heard) => {
        heard = listener;
        return () => {};
      },
      ask: async ({ callId }: AskedCall, kind: string, payload: object) => {
        questions.push({
          ...CARD,
          input: { kind, payload: { ...payload, callId } },
        });
        return CARD.taskId;
      },
    },
    callRecords: Object.assign(callRecords, {
      recordDecision: async (_: unknown, decision: unknown) => {
        decided.push(decision);
      },
    }),
    inbox: { listPending: async () => pending },
    messageRows: { lastSeq: async () => entries.length },
    settingsRows: {
      read: async () => ({
        value: {
          storeFromChars: 50_000,
          previewChars: 2_000,
          readMaxTokens: 25_000,
        },
      }),
    },
    delayedRows: {
      insert: async (row: (typeof delayed)[number]) => {
        delayed.push(row);
      },
    },
    signals: { notify: async () => {} },
    accessGate: { tools: async () => ({ kind: 'allowed' }) },
    attention: async (_: unknown, event: string) => {
      attentions.push(event);
    },
    turns: {
      attach: (attachment: CliAttachment) => {
        sent.push(attachment.turn);
        return computers[sent.length - 1](attachment);
      },
      answer: async (_: unknown, { answer: given }: CliAnswer) => {
        decided.push(given);
        return 'accepted';
      },
      untilConnected: async () => {},
    },
  } as unknown as CliAgent;
  const guard = async <T>(work: () => Promise<T>) => ({
    outcome: 'committed',
    value: await work(),
  });
  const ctx = {
    taskId: CONVERSATION,
    rootId: CONVERSATION,
    parentId: child ? 'parent-1' : null,
    ownerId: 'user-1',
    type: 'cli_agent',
    input: {},
    get messages() {
      return taken;
    },
    stepNo: 1,
    deadline: Date.now() + stepMs,
    signal: aborted.signal,
    logger: createLogger({ sinks: [], minLevel: 'error' }),
    guard,
    guardWithDelivery: async <T>(work: () => Promise<T>) => {
      const result = await guard(work);
      delivered = taken.map(({ messageId }) => messageId);
      return result;
    },
    leaveInQueue: (kept: readonly StepMessage[]) => {
      taken = taken.filter((message) => !kept.includes(message));
    },
    yieldSlot: () => {},
  } as unknown as StepContext;
  const step = () =>
    runCliStep(agent, ctx, {
      state: {
        session: session(),
        entries: [...entries],
        lastSeq: entries.length,
      },
      plan: {
        continuation: undefined,
        interrupted: messages.includes(INTERRUPT),
        compact,
        otherMessages: false,
        retried: false,
        open: [],
        choice: null,
      },
      prelude: undefined,
      startedAt: Date.now(),
    } as unknown as TurnWork);
  return {
    step,
    sent,
    attentions,
    kinds: () => entries.map(({ kind }) => kind),
    last: () => entries.at(-1),
    entries,
    turn: () => cli.turn,
    questions,
    decided,
    delayed,
    delivered: () => delivered,
    ran,
    audits,
    /** How the call ended, by each of its results. */
    outcomes: (callId: string) =>
      entries.flatMap((entry) =>
        entry.kind === 'tool_result' && entry.content.callId === callId
          ? [entry.content.outcome]
          : [],
      ),
    /** Holds the next actions until the returned function is called. */
    hold: () => {
      let release = (): void => {};
      running = new Promise((resolve) => {
        release = resolve;
      });
      return () => release();
    },
    /** The user sends a message while the step runs. */
    send: (message = MESSAGE) => {
      pending.push(message);
      heard({ taskId: CONVERSATION });
    },
    /** The user decides on the open card. */
    decide: (result: unknown) => {
      questions[0] = { ...questions[0], status: 'completed', result };
      heard({ taskId: CARD.taskId, status: 'completed' });
    },
    /** The server shuts down or the step is no longer current. */
    abort: () => aborted.abort(),
  };
}

/** The end of a turn; the CLI has got the messages `messageIds`. */
const end = (
  number: number,
  outcome: 'completed' | 'interrupted',
  messageIds = ['1'],
): CliEvent => ({ number, kind: 'end', outcome, messageIds });

const batch = (events: CliEvent[], requests: CliRequest[] = []) => ({
  conversationId: CONVERSATION,
  events,
  requests,
});

describe('a turn of a CLI', () => {
  // Catches: a turn started twice after a broken connection, or a repeated batch written twice.
  it('is started by one command and only attached to after a broken connection', async () => {
    const accepted: CliBatchEnd[] = [];
    const chat = conversation(null, [
      async (attachment) => {
        accepted.push(await attachment.accept(batch([answer(1, 'Looking')])));
        return { status: 'detached' };
      },
      async (attachment) => {
        accepted.push(
          await attachment.accept(
            batch([
              answer(1, 'Looking'),
              answer(2, 'Done'),
              end(3, 'completed'),
            ]),
          ),
        );
        return { status: 'ended' };
      },
    ]);

    expect(await chat.step()).toMatchObject({ outcome: 'wait' });

    expect(accepted).toEqual([{ accepted: 1 }, { accepted: 3 }]);
    expect(chat.sent.map(({ start }) => start !== undefined)).toEqual([
      true,
      false,
    ]);
    expect(chat.sent[1]).toMatchObject({
      turnId: chat.sent[0].turnId,
    });
    expect(chat.kinds()).toEqual(['task', 'model_answer', 'model_answer']);
    expect(chat.turn()).toBeNull();
    expect(chat.attentions).toEqual(['answer']);
  });

  // Catches: work the computer may have done runs again, or a call without a known outcome stays open or reads as failed.
  it('the computer does not know is closed as interrupted, with its open call unknown', async () => {
    const chat = conversation(RUNNING, [
      async () => ({ status: 'turn_unknown' }),
    ]);

    expect(await chat.step()).toMatchObject({ outcome: 'wait' });

    expect(chat.sent).toHaveLength(1);
    expect(chat.sent[0].start).toBeUndefined();
    expect(chat.entries.slice(-2)).toMatchObject([
      { content: { callId: OPEN_COMMAND.callId, outcome: 'unknown' } },
      { content: { event: 'interrupted', reason: 'turn_lost' } },
    ]);
    expect(chat.turn()).toBeNull();
  });

  // Catches: a command of a program that disappeared reads as stopped, though nobody knows what it did.
  it.each([
    { reason: 'cli_failed', outcome: 'unknown' },
    { reason: 'cli_limit', outcome: 'interrupted' },
  ] as const)(
    'that failed with $reason leaves its open call $outcome',
    async ({ reason, outcome }) => {
      const chat = conversation(RUNNING, [
        async (attachment) => {
          await attachment.accept(
            batch([
              {
                number: 2,
                kind: 'end',
                outcome: 'failed',
                reason,
                messageIds: ['1'],
              },
            ]),
          );
          return { status: 'ended' };
        },
      ]);

      await chat.step();

      expect(chat.entries.slice(-2)).toMatchObject([
        { content: { callId: OPEN_COMMAND.callId, outcome } },
        { content: { event: 'failed', reason } },
      ]);
    },
  );

  // Catches: a hole in the events reads as a whole answer.
  it('with a missing event fails', async () => {
    let taken: CliBatchEnd | undefined;
    const chat = conversation(RUNNING, [
      async (attachment) => {
        taken = await attachment.accept(batch([answer(3, 'Done')]));
        expect(attachment.signal.aborted).toBe(true);
        return { status: 'detached' };
      },
    ]);

    await chat.step();

    expect(taken).toBe('invalid');
    expect(chat.last()).toMatchObject({
      content: { event: 'failed', reason: 'cli_failed' },
    });
  });

  // Catches: a message that came as the turn was ending is lost.
  it('is followed by a new one with the message that came too late', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          await attachment.accept(batch([end(2, 'completed', ['1'])]));
          return { status: 'detached' };
        },
        async () => ({ status: 'refused', reason: 'cli_sign_in' }),
      ],
      { messages: [MESSAGE] },
    );

    await chat.step();

    expect(chat.sent[1].turnId).not.toBe(RUNNING.id);
    expect(chat.sent[1].start).toBeDefined();
    expect(chat.sent[1].messages.map(({ id }) => id)).toEqual(['3']);
    expect(chat.last()).toMatchObject({
      content: { event: 'failed', reason: 'cli_sign_in' },
    });
  });

  // Catches: the CLI never gets the first message or the assignment when another one came before its first turn, or gets
  // again what an earlier turn has brought.
  it.each([
    { name: 'a message came at once', options: {}, ids: ['1', '2'] },
    {
      name: 'the start was interrupted',
      options: { written: [interruptedEvent(null)] },
      ids: ['1', '3'],
    },
    {
      name: 'an earlier turn took the first message',
      options: { lastTurnAfterSeq: 1, written: [interruptedEvent(null)] },
      ids: ['3'],
    },
  ])('carries $ids when $name', async ({ options, ids }) => {
    const chat = conversation(
      null,
      [async () => ({ status: 'refused', reason: 'cli_sign_in' })],
      { messages: [MESSAGE], ...options },
    );

    await chat.step();

    expect(chat.sent[0].messages.map(({ id }) => id)).toEqual(ids);
  });

  // Catches: a child whose last turn completed fails by the turn before, or reports its old answer.
  it.each([
    { name: 'its answer', events: [answer(1, 'Done')], report: 'Done' },
    { name: 'nothing', events: [], report: '' },
  ])(
    'that completes after a failed one reports $name',
    async ({ events, report }) => {
      const chat = conversation(
        RUNNING,
        [
          async (attachment) => {
            await attachment.accept(
              batch([
                answer(2, 'Looking'),
                {
                  number: 3,
                  kind: 'end',
                  outcome: 'failed',
                  reason: 'cli_failed',
                  messageIds: ['1'],
                },
              ]),
            );
            return { status: 'ended' };
          },
          async (attachment) => {
            await attachment.accept(
              batch([...events, end(events.length + 1, 'completed', ['3'])]),
            );
            return { status: 'ended' };
          },
        ],
        { messages: [MESSAGE], child: true },
      );

      expect(await chat.step()).toMatchObject({
        outcome: 'complete',
        result: { report },
      });
    },
  );

  // Catches: a message enters the CLI ahead of the answer it waits for, or a decision is sent before it is recorded or twice.
  it('takes the decision on a card once, and only then lets a message in', async () => {
    const chat = conversation(RUNNING, [
      async (attachment) => {
        await attachment.accept(batch([], [PERMISSION]));
        chat.send();
        await attachment.accept(batch([], [PERMISSION]));
        expect(attachment.signal.aborted).toBe(false);
        chat.decide({ approve: true, forSession: true });
        await vi.waitFor(() => expect(attachment.signal.aborted).toBe(true));
        await attachment.accept(batch([], [PERMISSION]));
        return { status: 'detached' };
      },
    ]);

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.questions).toMatchObject([
      {
        input: {
          kind: 'agents.cli_permission',
          payload: {
            installationId: 'computer-1',
            content: { subject: 'command', target: 'npm test' },
          },
        },
      },
    ]);
    expect(chat.decided).toEqual([
      { approved: true, forSession: true },
      { kind: 'allow_session' },
    ]);
    expect(chat.turn()).not.toBeNull();
  });

  // Catches: a card asked about in an earlier step is asked again or stays after the CLI took its request back, or the
  // message that waited for it goes into the history early or is lost.
  it('keeps a message in the queue until the card it waits for is withdrawn', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          await attachment.accept(batch([], [PERMISSION]));
          expect(chat.questions).toEqual([CARD]);
          chat.send();
          await attachment.accept(batch([], []));
          expect(attachment.signal.aborted).toBe(true);
          return { status: 'detached' };
        },
      ],
      { messages: [MESSAGE], questions: [CARD] },
    );

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.questions).toMatchObject([{ status: 'stopped' }]);
    expect(chat.kinds()).not.toContain('user_message');
    expect(chat.delivered()).toEqual([]);
  });

  // Catches: an interrupt lost with a step cut off by a restart, a turn closed while the CLI still works, or a queued
  // message that leaves by itself after the interrupt.
  it.each([
    {
      name: 'its end',
      computer: async (attachment: CliAttachment) => {
        await attachment.accept(batch([end(2, 'interrupted')]));
        return { status: 'ended' } as const;
      },
      call: 'interrupted',
      reason: null,
    },
    {
      name: 'the computer being away',
      computer: async () => ({ status: 'offline' }) as const,
      call: 'unknown',
      reason: 'computer_offline',
    },
  ])(
    'that is interrupted is closed by $name with the queue kept aside',
    async ({ computer, call, reason }) => {
      const chat = conversation(RUNNING, [computer], {
        messages: [MESSAGE, INTERRUPT],
        questions: [CARD],
      });

      expect(await chat.step()).toEqual({ outcome: 'wait' });

      expect(chat.sent).toMatchObject([{ stop: true, messages: [] }]);
      expect(chat.entries.slice(-2)).toMatchObject([
        { content: { callId: OPEN_COMMAND.callId, outcome: call } },
        { content: { event: 'interrupted', reason } },
      ]);
      expect(chat.questions).toMatchObject([{ status: 'stopped' }]);
      expect(chat.delayed).toMatchObject([
        { refusal: 'interrupted', message: { text: 'And the lint' } },
      ]);
      expect(chat.delivered()).toEqual(['message-1', 'message-2']);
      expect(chat.turn()).toBeNull();
    },
  );

  // Catches: a server that restarts while the CLI is being stopped forgets the interrupt.
  it('keeps the interrupt in the queue when the step is cut off', async () => {
    const chat = conversation(
      RUNNING,
      [
        async () => {
          chat.abort();
          return { status: 'detached' };
        },
      ],
      { messages: [MESSAGE, INTERRUPT] },
    );

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.delivered()).toEqual([]);
    expect(chat.delayed).toEqual([]);
    expect(chat.turn()).toEqual(RUNNING);
  });

  // Catches: compacting sends the conversation's last message to the CLI again or tells the user of an answer.
  it('that compacts the context carries no message', async () => {
    const chat = conversation(
      null,
      [
        async (attachment) => {
          await attachment.accept(batch([end(1, 'completed')]));
          return { status: 'ended' };
        },
      ],
      { messages: [MESSAGE], compact: true },
    );

    expect(await chat.step()).toEqual({ outcome: 'wait' });

    expect(chat.sent).toMatchObject([
      { start: { compact: true }, messages: [] },
    ]);
    expect(chat.delivered()).toEqual([]);
    expect(chat.attentions).toEqual([]);
  });

  // Catches: a slow computer that is still stopping the CLI reads as one that is away.
  it('is stopped again by the next step when this one has too little time to wait', async () => {
    const chat = conversation(RUNNING, [async () => ({ status: 'detached' })], {
      messages: [MESSAGE, INTERRUPT],
      stepMs: 60_000,
    });

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.delivered()).toEqual([]);
    expect(chat.turn()).toEqual(RUNNING);
  });

  // Catches: the card of an earlier step goes when the new one hears of the conversation before the computer names the
  // open requests.
  it('keeps the card of an earlier step until the computer names the open requests', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          chat.send();
          await new Promise((resolve) => setTimeout(resolve));
          await attachment.accept(batch([], [PERMISSION]));
          chat.abort();
          return { status: 'detached' };
        },
      ],
      { questions: [CARD] },
    );

    await chat.step();

    expect(chat.questions).toEqual([CARD]);
  });

  // Catches: an action of a CLI that runs without the user's decision, on another computer or in another folder, or is
  // cut off by a message; a call that leaves no audit record of its own.
  it('runs an action once the user allows it, and a message waits for its end', async () => {
    const chat = conversation(null, [
      async (attachment) => {
        const release = chat.hold();
        await attachment.accept(batch([], [ACTION_REQUEST]));
        await vi.waitFor(() => expect(chat.questions).toHaveLength(1));
        expect(chat.ran).toEqual([]);
        chat.decide({ approve: true });
        await vi.waitFor(() => expect(chat.ran).toHaveLength(1));
        chat.send();
        await attachment.accept(batch([], [ACTION_REQUEST]));
        expect(attachment.signal.aborted).toBe(false);
        release();
        await vi.waitFor(() => expect(attachment.signal.aborted).toBe(true));
        return { status: 'detached' };
      },
    ]);

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.sent[0].start?.actions).toMatchObject([
      { name: ACTION_CALL.tool, argsSchema: { type: 'object' } },
    ]);
    expect(chat.questions[0].input).toMatchObject({
      kind: 'agents.tool_confirmation',
      payload: { installationId: 'computer-1', action: ACTION_CALL.action },
    });
    expect(chat.ran).toEqual([
      { installationId: 'computer-1', placeId: CONVERSATION },
    ]);
    expect(chat.outcomes(ACTION_CALL.callId)).toEqual(['success']);
    expect(chat.decided).toEqual([
      { kind: 'action', outcome: 'success', text: 'Built' },
    ]);
    expect(chat.audits).toMatchObject([
      {
        outcome: 'success',
        after: { place: { source: 'cli' }, basis: { kind: 'decision' } },
      },
    ]);
  });

  // Catches: an action that may have run is run again, one the CLI gave up is run, or an allowed one is lost with the
  // step that was to run it.
  it.each<
    [
      string,
      {
        readonly written: readonly NewHistoryEntry[];
        readonly card: Task;
        readonly pluginOn?: boolean;
        /** What the computer says of the turn: its open requests, its end, or that it knows none. */
        readonly says: CliRequest[] | 'ended' | 'unknown';
      },
      { readonly outcome: string; readonly told?: string; readonly runs?: 1 },
    ]
  >([
    [
      'that was sent is unknown and never runs again',
      { written: SENT, card: APPROVED_CARD, says: [ACTION_REQUEST] },
      { outcome: 'unknown', told: 'unknown' },
    ],
    [
      'that was allowed runs while the CLI waits for it',
      { written: ASKED, card: APPROVED_CARD, says: [ACTION_REQUEST] },
      { outcome: 'success', told: 'success', runs: 1 },
    ],
    [
      'of a plugin turned off since is refused',
      {
        written: ASKED,
        card: APPROVED_CARD,
        says: [ACTION_REQUEST],
        pluginOn: false,
      },
      { outcome: 'refused', told: 'refused' },
    ],
    [
      'the CLI no longer waits for never runs, though allowed',
      { written: ASKED, card: APPROVED_CARD, says: [] },
      { outcome: 'interrupted' },
    ],
    [
      'the CLI no longer waits for loses its card',
      { written: ASKED, card: ACTION_CARD, says: [] },
      { outcome: 'interrupted' },
    ],
    [
      'goes with its card at the end of the turn',
      { written: ASKED, card: ACTION_CARD, says: 'ended' },
      { outcome: 'interrupted' },
    ],
    [
      'that was sent is unknown when the turn is lost',
      { written: SENT, card: APPROVED_CARD, says: 'unknown' },
      { outcome: 'unknown' },
    ],
    [
      'that was not sent is interrupted when the turn is lost',
      { written: ASKED, card: APPROVED_CARD, says: 'unknown' },
      { outcome: 'interrupted' },
    ],
  ])(
    'an action of an earlier step %s',
    async (
      _,
      { written, card, pluginOn, says },
      { outcome, told, runs = 0 },
    ) => {
      const chat = conversation(
        RUNNING,
        [
          async (attachment) => {
            if (says === 'unknown') return { status: 'turn_unknown' };
            await attachment.accept(
              says === 'ended' ? batch([end(2, 'completed')]) : batch([], says),
            );
            await vi.waitFor(() => {
              expect(chat.outcomes(ACTION_CALL.callId)).toHaveLength(1);
              expect(chat.decided).toHaveLength(told === undefined ? 0 : 1);
            });
            chat.abort();
            return { status: 'detached' };
          },
        ],
        { written, questions: [card], pluginOn },
      );

      await chat.step();

      expect(chat.outcomes(ACTION_CALL.callId)).toEqual([outcome]);
      expect(chat.ran).toHaveLength(runs);
      expect(chat.decided).toMatchObject(
        told === undefined ? [] : [{ kind: 'action', outcome: told }],
      );
      expect(chat.questions[0].status).not.toBe('waiting');
      expect(chat.audits).toMatchObject([
        { outcome, after: { place: { source: 'cli' } } },
      ]);
    },
  );

  // Catches: an action cut off by the end of the step, so nobody knows how it ended.
  it('leaves an action the step has no time for to the next one', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          await attachment.accept(batch([], [ACTION_REQUEST]));
          await vi.waitFor(() => expect(attachment.signal.aborted).toBe(true));
          return { status: 'detached' };
        },
      ],
      { action: { ...ACTION, changes: false, timeoutSeconds: 600 } },
    );

    expect(await chat.step()).toEqual({ outcome: 'continue' });

    expect(chat.ran).toEqual([]);
    expect(chat.outcomes(ACTION_CALL.callId)).toEqual([]);
  });

  // Catches: a press that waited for the turn vanishes with the interrupt, or runs after it.
  it('that is interrupted closes the press that waited for its end', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          await attachment.accept(batch([end(2, 'interrupted')]));
          return { status: 'ended' };
        },
      ],
      { messages: [PRESS, INTERRUPT] },
    );

    await chat.step();

    expect(chat.outcomes('press-1')).toEqual(['interrupted']);
    expect(chat.audits).toMatchObject([
      { after: { place: { source: 'button' } } },
    ]);
    expect(chat.delivered()).toEqual(['message-3', 'message-2']);
  });

  // Catches: a press made between the turns is never run, or starts a turn.
  it('gives way to a press when none runs', async () => {
    const chat = conversation(null, [], {
      messages: [PRESS],
      written: [interruptedEvent(null)],
    });

    expect(await chat.step()).toMatchObject({
      outcome: 'continue',
      commit: expect.any(Function),
    });

    expect(chat.sent).toEqual([]);
    expect(chat.delivered()).toEqual([]);
  });

  // Catches: a press cuts the CLI's turn or is written into it, where nothing runs it.
  it('keeps a press in the queue until its end', async () => {
    const chat = conversation(
      RUNNING,
      [
        async (attachment) => {
          chat.send(PRESS);
          await attachment.accept(batch([]));
          expect(attachment.signal.aborted).toBe(false);
          await attachment.accept(batch([end(2, 'completed')]));
          return { status: 'ended' };
        },
      ],
      { messages: [PRESS] },
    );

    expect(await chat.step()).toEqual({ outcome: 'wait' });

    expect(chat.kinds()).not.toContain('action_call');
    expect(chat.delivered()).toEqual([]);
  });
});
