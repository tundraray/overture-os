import type {
  CliAnswer,
  CliEvent,
  CliRequest,
  CliTurn,
} from '@overture-os/contracts';
import { createLogger } from '@overture-os/common';
import type { ConversationCli } from '@overture-os/db';
import {
  QUESTION_TASK_TYPE,
  type StepContext,
  type StepMessage,
  type Task,
} from '@overture-os/runtime';

import type { TurnWork } from '../agent/base-agent';
import type { NewHistoryEntry } from '../session/history';
import type { HistoryEntry } from '../session/history-entries';
import type { CliAgent } from './cli-agent';
import { runCliStep } from './cli-step';
import type { CliAttachment, CliAttachmentEnd, CliBatchEnd } from './cli-turns';

const CONVERSATION = '00000000-0000-4000-8000-000000000001';
const STEP_MS = 60_000;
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
  }: {
    readonly messages?: readonly StepMessage[];
    readonly questions?: Task[];
    readonly compact?: boolean;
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
  const session = () => ({ taskId: CONVERSATION, model: 'codex', cli });
  const sent: CliTurn[] = [];
  const attentions: string[] = [];
  /** The decisions written and the answers sent, in order. */
  const decided: unknown[] = [];
  const delayed: { refusal?: string; message: { text: string } }[] = [];
  const pending: StepMessage[] = [];
  const aborted = new AbortController();
  let left: readonly StepMessage[] = [];
  let delivered: string[] = [];
  let heard: (notice: { taskId: string; status?: string }) => void = () => {};
  const agent = {
    run: { name: 'Codex', model: 'codex' },
    history: {
      append: async (_: string, added: readonly NewHistoryEntry[]) =>
        append(added),
      visible: async () => entries,
    },
    conversationRows: {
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
      ask: async (_: unknown, kind: string, payload: object) => {
        questions.push({
          ...CARD,
          input: {
            kind,
            payload: {
              ...payload,
              callId: OPEN_COMMAND.callId,
            },
          },
        });
        return CARD.taskId;
      },
    },
    callRecords: {
      recordDecision: async (_: unknown, decision: unknown) => {
        decided.push(decision);
      },
    },
    inbox: { listPending: async () => pending },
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
    parentId: null,
    ownerId: 'user-1',
    type: 'cli_agent',
    input: {},
    messages,
    stepNo: 1,
    deadline: Date.now() + STEP_MS,
    signal: aborted.signal,
    logger: createLogger({ sinks: [], minLevel: 'error' }),
    guard,
    guardWithDelivery: async <T>(work: () => Promise<T>) => {
      const result = await guard(work);
      delivered = messages
        .filter((message) => !left.includes(message))
        .map(({ messageId }) => messageId);
      return result;
    },
    leaveInQueue: (kept: readonly StepMessage[]) => {
      left = kept;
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
    /** The user sends a message while the step runs. */
    send: () => {
      pending.push(MESSAGE);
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
              { number: 3, kind: 'end', outcome: 'completed' },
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
      after: 1,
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
            batch([{ number: 2, kind: 'end', outcome: 'failed', reason }]),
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
    const chat = conversation(RUNNING, [
      async (attachment) => {
        await attachment.accept(
          batch([{ number: 2, kind: 'end', outcome: 'completed' }]),
        );
        return { status: 'turn_ended', messageIds: ['1'] };
      },
      async () => ({ status: 'refused', reason: 'cli_sign_in' }),
    ]);

    await chat.step();

    expect(chat.sent[1].turnId).not.toBe(RUNNING.id);
    expect(chat.sent[1].start).toBeDefined();
    expect(chat.sent[1].messages.map(({ id }) => id)).toEqual(['1']);
    expect(chat.last()).toMatchObject({
      content: { event: 'failed', reason: 'cli_sign_in' },
    });
  });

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
        await attachment.accept(
          batch([{ number: 2, kind: 'end', outcome: 'interrupted' }]),
        );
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
          await attachment.accept(
            batch([{ number: 1, kind: 'end', outcome: 'completed' }]),
          );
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
});
