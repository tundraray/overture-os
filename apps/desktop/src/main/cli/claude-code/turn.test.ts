import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import { CliError, type CliOutput, type CliRunning } from '../adapter';

import { startTurn } from './turn';

/** Numbers in the history, as the server sends them; the recorded session has already seen both. */
const FIRST = '1';
const SECOND = '2';
const RECORDED = join(import.meta.dirname, 'recorded');
const message = (id: string) => ({ id, text: 'Go', files: [] });

const children: ReturnType<typeof spawn>[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill();
});

/** One line for an event: what came, in whose row, with which calls or which outcome. */
function summaryOf(event: CliOutput): string {
  switch (event.kind) {
    case 'answer': {
      const { text, calls, parentCallId } = event;
      const names = calls.map(({ callId, name }) => `${callId} ${name}`);
      const from = parentCallId === undefined ? '' : `in ${parentCallId}: `;
      return `${from}${[text, ...names].filter(Boolean).join(' + ')}`;
    }
    case 'result': {
      const { callId, outcome, text, withAnswer } = event;
      const mark = withAnswer ? ' with the answer' : '';
      return `${callId} ${outcome}${mark}${text && `: ${text}`}`;
    }
    case 'compacted':
      return `compacted ${event.ok}`;
  }
}

/** The events of a recorded stream, then its end. */
async function replay(stream: string, late?: string): Promise<unknown[]> {
  const flow: unknown[] = [];

  const running: CliRunning = await startTurn({
    file: process.execPath,
    folder: tmpdir(),
    env: { ...process.env, CLAUDE_CONFIG_DIR: RECORDED },
    launch: () => {
      const child = spawn(process.execPath, [
        join(RECORDED, 'program.mjs'),
        join(RECORDED, `${stream}.jsonl`),
      ]);

      children.push(child);
      return child;
    },
    logger: createLogger({ sinks: [], minLevel: 'debug' }),
    filesFolder: tmpdir(),
    saveSession: async () => {},
    model: null,
    effort: null,
    compact: false,
    messages: [message(FIRST)],
    actions: [],
    actionServer: () => {
      throw new Error('No actions');
    },
    emit: (event) => flow.push(summaryOf(event)),
    write: () => {},
    ask: () => new Promise(() => {}),
  });

  const taken = late === undefined ? undefined : running.send(message(late));

  const end = await running.end.catch((error: unknown) =>
    error instanceof CliError ? { failure: error.failure } : error,
  );

  flow.push(end);
  if (taken) flow.push(await taken);

  return flow;
}

it.each<{ stream: string; late?: string; flow: unknown[] }>([
  {
    stream: 'background-sub-agent',
    flow: [
      'start + call-1 cli_agent',
      'call-2 cli_command',
      'in call-1: Sub works + call-3 cli_command',
      'started',
      'call-3 success: (Bash completed with no output)',
      'in call-1: SUBDONE',
      'call-1 success: SUBDONE',
      'real answer',
      'call-2 interrupted with the answer',
      { outcome: 'completed' },
    ],
  },
  {
    stream: 'message-at-the-end',
    late: SECOND,
    flow: ['answer 0', 'answer 1', { outcome: 'completed' }, 'taken'],
  },
  {
    stream: 'overloaded',
    flow: [{ outcome: 'failed', reason: 'cli_overloaded' }],
  },
  {
    stream: 'payment-required',
    flow: [{ outcome: 'failed', reason: 'cli_billing' }],
  },
  {
    stream: 'killed',
    flow: [
      'run + call-1 cli_command',
      'call-1 unknown',
      { failure: { reason: 'cli_failed', detail: 'Out of memory' } },
    ],
  },
  {
    stream: 'hook-blocked',
    flow: [
      {
        outcome: 'failed',
        reason: 'cli_hook_blocked',
        detail: 'Not on my watch',
      },
    ],
  },
])(
  'leads the turn to its real end: $stream',
  async ({ stream, late, flow }) => {
    expect(await replay(stream, late)).toEqual(flow);
  },
);
