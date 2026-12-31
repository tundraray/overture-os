import type {
  CodeCallsRepository,
  ToolResultsRepository,
} from '@overture-os/db';

import type { CallState } from '../session/call-state';
import type { History, NewHistoryEntry } from '../session/history';

import {
  CallRecords,
  interruptedResults,
  lostEnding,
  type CallEnding,
} from './call-records';
import type { BackgroundRuns } from './run-code/background-runs';

const SENT_AT = '2026-11-20T10:00:05.000Z';

function sent(
  tool: string,
  server: string | null,
  args: unknown = {},
): CallState {
  return {
    callId: 'c1',
    origin: { kind: 'model' },
    answerSeq: 2,
    position: 0,
    tool,
    server,
    args,
    state: 'sending',
    sentAt: SENT_AT,
    delegation: null,
    result: null,
  };
}

const PARTLY =
  'Some calls of the script may have been carried out: check before repeating them.';

const LOST =
  'The run stopped while this call was in flight, so its answer was lost. Nobody rejected the call. ' +
  'The action may have been carried out. Do not repeat it before checking whether it was.';

// Catches: a restart shown as the user's stop or the other way round, a code run closed as one unknown call, and an
// MCP call closed as a script.
describe('a sent call without a result closes by its kind and by what cut it off', () => {
  it.each([
    ['a read run', sent('run_code', null, { class: 'read' }), true],
    ['a write run', sent('run_code', null, { class: 'write' }), true],
    ['a saved script', sent('script__collect', null), true],
    ['an MCP call named as a run', sent('run_code', 'logs'), false],
  ])('%s', (_case, call, isRun) => {
    expect(lostEnding(call, 'restarted')).toEqual(
      isRun
        ? {
            outcome: 'interrupted',
            interruption: 'restarted',
            resultText: `the run was interrupted by a server restart. ${PARTLY}`,
          }
        : { outcome: 'unknown', resultText: LOST },
    );

    const [stopped] = interruptedResults([call], new Date(SENT_AT));

    expect(stopped?.content).toMatchObject(
      isRun
        ? {
            outcome: 'interrupted',
            interruption: 'stopped',
            text: `the run was stopped. ${PARTLY}`,
          }
        : { outcome: 'unknown', text: LOST },
    );

    expect(stopped?.content.interruption).toBe(isRun ? 'stopped' : undefined);
  });

  // Red if a lost change of the user's folder reads as one that may simply be repeated.
  it("a sent action on the user's computer is unknown and sends the agent to its folder", () => {
    const call = sent('plugin__project_folder__write_file', null);

    const lost = lostEnding(
      { ...call, installationId: 'computer-1' },
      'restarted',
    );

    expect(lost.outcome).toBe('unknown');
    expect(lost.resultText).toContain('Check the project folder');
  });

  it('a script that never started is only interrupted', () => {
    const [closed] = interruptedResults(
      [{ ...sent('run_code', null), sentAt: null }],
      new Date(SENT_AT),
    );

    expect(closed?.content).toMatchObject({
      outcome: 'interrupted',
      text: null,
    });

    expect(closed?.content.interruption).toBeUndefined();
  });
});

// Red if a script that failed or was stopped ends without the list of its changes, or if one that goes on in the
// background gets it before its end.
describe('the end of a code run tells the changes it made', () => {
  const run = sent('run_code', null, { class: 'write' });

  it.each<[string, CallState, CallEnding, string | null]>([
    [
      'a failed run',
      run,
      { outcome: 'tool_error', resultText: 'boom' },
      'boom + changes of c1',
    ],
    [
      'a stopped run',
      run,
      lostEnding(run, 'stopped'),
      `the run was stopped. ${PARTLY} + changes of c1`,
    ],
    [
      'a run that goes on in the background',
      run,
      { outcome: 'success', resultText: 'later', background: true },
      'later',
    ],
    [
      'a call that is not a run',
      sent('send_mail', 'mail'),
      { outcome: 'success', resultText: 'sent' },
      'sent',
    ],
  ])('%s', async (_, call, ending, expected) => {
    const history = {
      callRecords: async () => [],
      append: async (_taskId: string, entries: readonly NewHistoryEntry[]) =>
        entries,
    } as unknown as History;

    const records = new CallRecords(
      history,
      { closeOpenOfRun: async () => {} } as unknown as CodeCallsRepository,
      {} as ToolResultsRepository,
      { drop: () => false } as unknown as BackgroundRuns,
      { after: async (text, { callId }) => `${text} + changes of ${callId}` },
      async () => {},
      (text) => text,
    );

    const closed = await records.close(
      { agentId: 'agent-1', rootId: 'agent-1', ownerId: 'user-1' },
      call,
      ending,
    );

    expect(closed?.content.text).toBe(expected);
  });
});
