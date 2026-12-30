import type { CliEvent, CliTurn } from '@overture-os/contracts';
import { createLogger } from '@overture-os/common';
import type { ConversationCli } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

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
function conversation(turn: ConversationCli['turn'], computers: Computer[]) {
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
    sessions: { get: async () => session(), getMany: async () => new Map() },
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
    messages: [],
    stepNo: 1,
    deadline: Date.now() + STEP_MS,
    signal: new AbortController().signal,
    logger: createLogger({ sinks: [], minLevel: 'error' }),
    guard,
    guardWithDelivery: guard,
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
        interrupted: false,
        compact: false,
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
  };
}

const batch = (events: CliEvent[]) => ({
  conversationId: CONVERSATION,
  events,
  requests: [],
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
});
