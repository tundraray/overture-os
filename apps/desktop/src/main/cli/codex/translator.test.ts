import { describe, expect, it } from 'vitest';

import type { CliOutput } from '../adapter';

import { KNOWN_NOTIFICATIONS, NotificationSchema } from './protocol';
import { openTranslator, type ProgramEnd } from './translator';

const MAIN = 'main';
const SUB = 'sub';

type Line = { method: string; params: object };

const line = (threadId: string, method: string, params: object): Line => ({
  method,
  params: { threadId, ...params },
});

const status = (threadId: string, type: string) =>
  line(threadId, 'thread/status/changed', { status: { type } });

const turnStarted = (threadId: string, id = 'turn') =>
  line(threadId, 'turn/started', {
    turn: { id, status: 'inProgress', error: null },
  });

const turnCompleted = (
  threadId: string,
  outcome = 'completed',
  error: object | null = null,
) => [
  status(threadId, 'idle'),
  line(threadId, 'turn/completed', {
    turn: { id: 'turn', status: outcome, error },
  }),
];

const started = (threadId: string, item: object) =>
  line(threadId, 'item/started', { turnId: 'turn', item });

const completed = (threadId: string, item: object) =>
  line(threadId, 'item/completed', { turnId: 'turn', item });

const textItem = (id: string, text: string) => ({
  type: 'agentMessage',
  id,
  text,
  phase: null,
});

const delta = (threadId: string, itemId: string, text: string) =>
  line(threadId, 'item/agentMessage/delta', { itemId, delta: text });

const said = (threadId: string, id: string, text: string) => [
  started(threadId, textItem(id, '')),
  delta(threadId, id, text),
  completed(threadId, textItem(id, text)),
];

const command = (id: string, changes: object = {}) => ({
  type: 'commandExecution',
  id,
  command: `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -NoProfile -Command 'npm test'`,
  cwd: 'C:\\project',
  status: 'inProgress',
  commandActions: [{ type: 'unknown', command: 'npm test' }],
  aggregatedOutput: null,
  exitCode: null,
  ...changes,
});

const printed = (itemId: string, text: string) =>
  line(MAIN, 'item/commandExecution/outputDelta', { itemId, delta: text });

const action = (state: string) => ({
  type: 'mcpToolCall',
  id: 'action',
  server: 'overture',
  tool: 'create_task',
  arguments: { title: 'x' },
  status: state,
  result: null,
  error: null,
});

const agentActivity = (kind: string) =>
  completed(MAIN, {
    type: 'subAgentActivity',
    id: `agent-${kind}`,
    kind,
    agentThreadId: SUB,
    agentPath: '/root/checks',
  });

const agentStarted = [
  agentActivity('started'),
  status(SUB, 'idle'),
  status(SUB, 'active'),
  turnStarted(SUB),
];

const mainStarted = [status(MAIN, 'active'), turnStarted(MAIN)];

function open({ compact = false } = {}) {
  const events: CliOutput[] = [];
  const live: string[] = [];
  const ends: ProgramEnd[] = [];

  const translator = openTranslator({
    threadId: MAIN,
    folder: 'C:\\project',
    emit: (event) => events.push(event),
    write: (_generationId, text) => live.push(text),
    hasActions: true,
    compact,
    signInsShown: [],
    onEnd: (end) => ends.push(end),
  });

  translator.ask();

  const play = (lines: readonly Line[]) => {
    for (const each of lines) {
      if (KNOWN_NOTIFICATIONS.has(each.method)) {
        translator.take(NotificationSchema.parse(each));
      }
    }
  };

  return { translator, play, events, live, ends };
}

describe('the end of a turn', () => {
  // Catches: a turn cut off while something still works, or one that never ends.
  it.each<{
    name: string;
    before: Line[];
    last: Line[];
    end: ProgramEnd;
  }>([
    {
      name: 'waits for a sub-agent that works longer than its parent',
      before: [...mainStarted, ...agentStarted, ...turnCompleted(MAIN)],
      last: [agentActivity('completed'), ...turnCompleted(SUB)],
      end: { outcome: 'completed' },
    },
    {
      name: 'waits for a new answer beside a sub-agent that has finished',
      before: [
        ...mainStarted,
        ...agentStarted,
        ...turnCompleted(MAIN),
        ...mainStarted,
        ...turnCompleted(SUB),
      ],
      last: turnCompleted(MAIN),
      end: { outcome: 'completed' },
    },
    {
      name: 'comes with an idle session that started no turn, but not with the idle of a resumed one',
      before: [status(MAIN, 'idle'), status(MAIN, 'active')],
      last: [status(MAIN, 'idle')],
      end: { outcome: 'completed' },
    },
    {
      name: 'waits for an open action of a plugin',
      before: [
        ...mainStarted,
        started(MAIN, action('inProgress')),
        ...turnCompleted(MAIN),
      ],
      last: [completed(MAIN, action('completed'))],
      end: { outcome: 'completed' },
    },
    {
      name: 'waits for a request the program repeats after an error',
      before: [
        ...mainStarted,
        line(MAIN, 'error', {
          error: { message: 'Reconnecting... 1/5', codexErrorInfo: null },
          willRetry: true,
        }),
      ],
      last: [...said(MAIN, 't1', 'Done'), ...turnCompleted(MAIN)],
      end: { outcome: 'completed' },
    },
    {
      name: 'comes at once with a failure of the main agent',
      before: [...mainStarted, ...agentStarted],
      last: turnCompleted(MAIN, 'failed', {
        message: 'Overloaded',
        codexErrorInfo: 'serverOverloaded',
      }),
      end: {
        outcome: 'failed',
        error: { message: 'Overloaded', codexErrorInfo: 'serverOverloaded' },
      },
    },
  ])('$name', ({ before, last, end }) => {
    const { play, ends } = open();
    play(before);
    expect(ends).toEqual([]);
    play(last);
    expect(ends).toEqual([end]);
  });

  // Catches: a stop that waits for an action nobody will answer, or counts as finished work.
  it('comes interrupted, without the action the stop has left open', () => {
    const { translator, play, ends } = open();
    play([...mainStarted, started(MAIN, action('inProgress'))]);
    translator.interrupt();
    expect(ends).toEqual([]);
    play(turnCompleted(MAIN, 'interrupted'));
    expect(ends).toEqual([{ outcome: 'interrupted' }]);
  });
});

describe('the events of a turn', () => {
  // Catches: the text a message of the user has cut off is lost or goes on in the next answer.
  it('keeps the text a message has cut off', () => {
    const { play, events, live } = open();

    play([
      ...mainStarted,
      started(MAIN, textItem('t1', '')),
      delta(MAIN, 't1', 'Half an '),
      started(MAIN, { type: 'userMessage', id: 'u2', content: [] }),
      ...said(MAIN, 't2', 'Another answer'),
      ...turnCompleted(MAIN),
    ]);

    expect(events).toMatchObject([
      { kind: 'answer', text: 'Half an ', calls: [] },
      { kind: 'answer', text: 'Another answer', calls: [] },
    ]);

    expect(live).toEqual(['Half an ', 'Another answer']);
  });

  // Catches: results given to the wrong one of two calls, a diff lost from its edit, a read shown as a command.
  it('gives every call its own result and an edit its comparison', () => {
    const { play, events } = open();

    const read = command('c2', {
      commandActions: [
        { type: 'read', command: 'cat a.ts', path: 'C:\\project\\src\\a.ts' },
      ],
    });

    const edit = {
      type: 'fileChange',
      id: 'e1',
      status: 'inProgress',
      changes: [
        {
          path: 'C:\\project\\src\\a.ts',
          kind: { type: 'update', move_path: null },
          diff: '@@ -1 +1 @@\n-one\n+two\n',
        },
      ],
    };

    play([
      ...mainStarted,
      ...said(MAIN, 't1', 'Looking'),
      started(MAIN, command('c1')),
      started(MAIN, read),
      completed(MAIN, {
        ...read,
        status: 'completed',
        aggregatedOutput: 'one',
        exitCode: 0,
      }),
      completed(
        MAIN,
        command('c1', {
          status: 'failed',
          aggregatedOutput: '1 failed',
          exitCode: 1,
        }),
      ),
      started(MAIN, edit),
      completed(MAIN, { ...edit, status: 'declined' }),
    ]);

    expect(events).toMatchObject([
      {
        text: 'Looking',
        calls: [
          { callId: 'c1', name: 'cli_command', args: { command: 'npm test' } },
        ],
      },
      { calls: [{ callId: 'c2', name: 'cli_read' }] },
      { callId: 'c2', outcome: 'success', text: 'one', exitCode: 0 },
      { callId: 'c1', outcome: 'error', text: '1 failed', exitCode: 1 },
      {
        calls: [
          {
            callId: 'e1',
            name: 'cli_edit',
            args: {
              files: [{ change: 'update', diff: '@@ -1 +1 @@\n-one\n+two\n' }],
            },
          },
        ],
      },
      { callId: 'e1', outcome: 'refused' },
    ]);
  });

  // Catches: an edit of many files too large for the card that asks to allow it.
  it('keeps the comparisons of one edit within 512 KB together', () => {
    const { play, events } = open();
    const diff = `+${'x'.repeat(300 * 1024)}`;

    play([
      ...mainStarted,
      started(MAIN, {
        type: 'fileChange',
        id: 'e1',
        status: 'inProgress',
        changes: ['a.ts', 'b.ts', 'c.ts'].map((path) => ({
          path,
          kind: { type: 'update', move_path: null },
          diff,
        })),
      }),
    ]);

    expect(JSON.stringify(events).length).toBeLessThan(513 * 1024);

    expect(events).toMatchObject([
      {
        calls: [
          {
            args: {
              files: [{ diff }, { cut: true }, { diff: undefined, cut: true }],
            },
          },
        ],
      },
    ]);
  });

  // Catches: the words of a sub-agent shown as the main answer, or its row left without what it came to.
  it('keeps a sub-agent inside its call', () => {
    const { play, events, live } = open();

    play([
      ...mainStarted,
      ...agentStarted,
      ...turnCompleted(MAIN),
      ...said(SUB, 's1', 'All checks pass'),
      ...turnCompleted(SUB),
    ]);

    expect(events).toMatchObject([
      {
        calls: [
          {
            callId: 'agent-started',
            name: 'cli_agent',
            args: { task: 'checks' },
          },
        ],
      },
      { text: 'All checks pass', parentCallId: 'agent-started' },
      { callId: 'agent-started', outcome: 'success', text: 'All checks pass' },
    ]);

    expect(live).toEqual([]);
  });

  // Catches: a command left in the background told as failed by the code of its closed terminal.
  it('closes a command left in the background with the answer', () => {
    const { play, events } = open();

    play([
      ...mainStarted,
      started(MAIN, command('c1')),
      printed('c1', 'Listening'),
      ...turnCompleted(MAIN),
      completed(MAIN, command('c1', { status: 'failed', exitCode: -1 })),
    ]);

    expect(events.slice(1)).toEqual([
      {
        kind: 'result',
        callId: 'c1',
        outcome: 'interrupted',
        text: 'Listening',
        cut: false,
        withAnswer: true,
      },
    ]);
  });

  // Catches: a call of a program that has gone told as finished or as stopped by the user.
  it('leaves the outcome of an open call unknown when the program has gone', () => {
    const { translator, play, events } = open();

    play([
      ...mainStarted,
      started(MAIN, command('c1')),
      printed('c1', '10%'),
      started(MAIN, textItem('t1', '')),
      delta(MAIN, 't1', 'Still '),
    ]);

    translator.lose();

    expect(events.slice(1)).toMatchObject([
      { kind: 'answer', text: 'Still ' },
      { kind: 'result', callId: 'c1', outcome: 'unknown', text: '10%' },
    ]);
  });

  // Catches: a failed compaction told as done.
  it.each([
    { items: [{ type: 'contextCompaction', id: 'k1' }], ok: true },
    { items: [], ok: false },
  ])('tells whether the compaction worked: $ok', ({ items, ok }) => {
    const { play, events } = open({ compact: true });

    play([
      ...mainStarted,
      ...items.map((item) => completed(MAIN, item)),
      ...turnCompleted(MAIN),
    ]);

    expect(events).toEqual([{ kind: 'compacted', ok }]);
  });
});
