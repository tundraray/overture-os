import type {
  CodeCallsRepository,
  MessageRow,
  MessagesRepository,
  NewMessageRow,
  ToolResultsRepository,
} from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import { foldCalls } from '../../session/call-state';
import { History, type NewHistoryEntry } from '../../session/history';
import { CallRecords } from '../../tools/call-records';
import type { BackgroundRuns } from '../../tools/run-code/background-runs';

import { closeSentCalls } from './sent-calls';

const AT = '2026-12-30T10:00:00.000Z';
const END = { taskId: 'agent-1', rootId: 'agent-1', ownerId: 'user-1' };

const answer = (
  ...calls: readonly (readonly [string, string, string | null])[]
): NewHistoryEntry => ({
  kind: 'model_answer',
  content: {
    generationId: 'g1',
    text: '',
    toolCalls: calls.map(([callId, tool, server]) => ({
      callId,
      tool,
      server,
      args: {},
    })),
    firstTokenAt: null,
  },
});

const card = (callId: string): NewHistoryEntry => ({
  kind: 'tool_confirmation',
  content: { callId, questionId: `q-${callId}`, parked: true },
});

const sent = (
  callId: string,
  more: { taskIds?: string[] } = {},
): NewHistoryEntry => ({
  kind: 'tool_sent',
  content: { callId, startedAt: AT, ...more },
});

/** Ends an agent with this history, of which it sees the entries after `compactedThrough`. */
async function end(
  entries: readonly NewHistoryEntry[],
  status: 'stopped' | 'failed',
  compactedThrough = 0,
) {
  const rows: MessageRow[] = [];
  const closedRuns: string[] = [];

  const callIdOf = ({ content }: MessageRow) =>
    (content as { callId?: string }).callId;

  const messageRows = {
    lastSeq: async () => rows.length,
    insert: async (added: readonly NewMessageRow[]) => {
      const inserted = added.map(({ seq, kind, content }) => ({
        seq,
        kind,
        content,
        createdAt: new Date(AT),
      }));

      rows.push(...inserted);
      return inserted;
    },
    visible: async () => rows.filter(({ seq }) => seq > compactedThrough),
    callRecords: async (_taskId: string, callIds: readonly string[]) =>
      rows.filter((row) => callIds.includes(callIdOf(row) ?? '')),
    unansweredCards: async () => {
      const ofKind = (kind: string) =>
        new Set(rows.filter((row) => row.kind === kind).map(callIdOf));

      const asked = ofKind('tool_confirmation');
      const closed = ofKind('tool_result');
      return rows.filter(
        (row) => asked.has(callIdOf(row)) && !closed.has(callIdOf(row)),
      );
    },
  } as unknown as MessagesRepository;

  const history = new History(messageRows);
  await history.append(END.taskId, entries);

  await closeSentCalls(
    {
      history,
      callRecords: new CallRecords(
        history,
        {
          closeOpenOfRun: async ({ callId }: { callId: string }) => {
            closedRuns.push(callId);
          },
        } as unknown as CodeCallsRepository,
        {} as ToolResultsRepository,
        { drop: () => false } as unknown as BackgroundRuns,
        { after: async (text) => text },
        async () => {},
        (text) => text,
      ),
      tasks: {
        get: async (questionId: string) =>
          ({
            taskId: questionId,
            status: 'completed',
            input: {
              kind: 'agents.tool_confirmation',
              payload: {
                callId: questionId.slice('q-'.length),
                tool: 'send_mail',
                server: 'mail',
                args: {},
                content: null,
              },
            },
            result: { approve: true },
          }) as unknown as Task,
      } as unknown as Parameters<typeof closeSentCalls>[0]['tasks'],
      logger: { info: () => undefined } as unknown as Parameters<
        typeof closeSentCalls
      >[0]['logger'],
    },
    { ...END, status },
  );

  const results = rows.flatMap(({ kind, content }) => {
    if (kind !== 'tool_result') return [];

    const { callId, outcome, interruption } = content as {
      callId: string;
      outcome: string;
      interruption?: string;
    };

    return [[callId, outcome, interruption ?? null]];
  });

  return { results, closedRuns, history };
}

// Catches: a letter that went out before the stop left without an outcome, so a repeat goes out unnoticed, and a call
// that never went out recorded as one that may have run.
describe('the end of an agent records the outcome of what it had sent', () => {
  it.each<[string, NewHistoryEntry[], 'stopped' | 'failed', unknown[]]>([
    [
      'a sent external call is unknown, the others stay open',
      [
        answer(
          ['sent', 'send_mail', 'mail'],
          ['asked', 'send_mail', 'mail'],
          ['next', 'send_mail', 'mail'],
        ),
        card('sent'),
        sent('sent'),
        card('asked'),
      ],
      'stopped',
      [['sent', 'unknown', null]],
    ],
    [
      'a task call waits for its subagents',
      [answer(['task', 'task', null]), sent('task', { taskIds: ['child'] })],
      'stopped',
      [],
    ],
    [
      'a script the user stopped',
      [answer(['run', 'run_code', null]), sent('run')],
      'stopped',
      [['run', 'interrupted', 'stopped']],
    ],
    [
      'a script lost with its step',
      [answer(['run', 'run_code', null]), sent('run')],
      'failed',
      [['run', 'interrupted', 'restarted']],
    ],
  ])('%s', async (_case, entries, status, expected) => {
    expect((await end(entries, status)).results).toEqual(expected);
  });

  it('a sent call whose answer was compacted away is closed too', async () => {
    const { results } = await end(
      [answer(['sent', 'send_mail', 'mail']), card('sent'), sent('sent')],
      'stopped',
      3,
    );

    expect(results).toEqual([['sent', 'unknown', null]]);
  });

  it('the calls of a stopped script are closed with it', async () => {
    const { closedRuns } = await end(
      [answer(['run', 'run_code', null]), sent('run')],
      'stopped',
    );

    expect(closedRuns).toEqual(['run']);
  });

  it('the continuation finds nothing to close a second time', async () => {
    const { history } = await end(
      [answer(['sent', 'send_mail', 'mail']), card('sent'), sent('sent')],
      'stopped',
    );

    const calls = foldCalls(await history.visible(END.taskId));
    expect(calls.map(({ state }) => state)).toEqual(['done']);
  });
});
