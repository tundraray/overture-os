import type { FileSummary } from '@overture-os/contracts';

import { LocalActionRuns, type LocalAction } from './local-action-runs';
import type { LocalActionAnswer, LocalActionRun } from './local-actions';

const STORE_FROM_CHARS = 1000;

const READ: LocalAction = {
  name: 'read_file',
  title: 'Read file',
  description: 'Reads a file.',
  inputs: [],
  changes: false,
  executor: 'local',
  timeoutSeconds: 30,
};

const CHANGE: LocalAction = { ...READ, name: 'run_program', changes: true };
const SECRET = 'sk-1234';

/** A call of the action whose computer answers so; the user owns no file. */
function launched(
  action: LocalAction,
  answer: LocalActionAnswer,
  {
    projectId = 'project-1',
    installationId = 'computer-1',
    placeId,
    ran = () => {},
  }: {
    readonly projectId?: string | null;
    readonly installationId?: string | null;
    readonly placeId?: string;
    readonly ran?: (run: LocalActionRun) => void;
  } = {},
) {
  const runs = new LocalActionRuns(
    {
      run: async (run) => {
        ran(run);
        return answer;
      },
    },
    { find: async () => ({ projectId }) as never },
    { ownSummaries: async () => undefined },
    {
      read: async () =>
        ({
          value: {
            storeFromChars: STORE_FROM_CHARS,
            previewChars: 200,
            readMaxTokens: 5000,
          },
        }) as never,
    },
    (text) => text.replaceAll(SECRET, '***'),
  );

  return runs.launch({
    action,
    ownerId: 'user-1',
    rootId: 'root-1',
    callId: 'call-1',
    installationId,
    placeId,
    args: {},
    signal: new AbortController().signal,
    step: { deadline: Date.now() + 120_000, yieldSlot: () => {} },
  });
}

describe("the end of a call on the user's computer", () => {
  // Red if a change that may have been made reads as one that was not, or another user's file enters the conversation.
  it.each<[string, LocalAction, LocalActionAnswer, object]>([
    [
      'a changing action whose connection was lost is unknown',
      CHANGE,
      { outcome: 'connection_lost' },
      { kind: 'done', outcome: 'unknown' },
    ],
    [
      'a reading action whose connection was lost only had no connection',
      READ,
      { outcome: 'connection_lost' },
      {
        outcome: 'tool_error',
        text: expect.stringContaining('no connection') as unknown,
      },
    ],
    [
      'an action that needs a missing program fails and names it',
      READ,
      { outcome: 'refused', reason: 'program_missing', detail: 'git' },
      {
        outcome: 'tool_error',
        text: expect.stringContaining('(git)') as unknown,
      },
    ],
    [
      'a file that is not of this user is not taken',
      CHANGE,
      {
        outcome: 'success',
        value: { name: 'foreign.txt' } satisfies Partial<FileSummary>,
        fileId: 'file-of-another',
      },
      { kind: 'done', outcome: 'tool_error' },
    ],
  ])('%s', async (_, action, answer, expected) => {
    expect(await launched(action, answer)).toMatchObject(expected);
  });

  // Red if a call with no folder or no computer to go to is sent somewhere, or breaks the step.
  it.each([
    ['outside projects', { projectId: null }],
    ['for a message from the web', { installationId: null }],
  ])('an action called %s fails and is sent nowhere', async (_, place) => {
    const end = await launched(
      READ,
      { outcome: 'success', value: 'done' },
      {
        ...place,
        ran: () => {
          throw new Error('sent');
        },
      },
    );

    expect(end).toMatchObject({ kind: 'done', outcome: 'tool_error' });
  });

  // Red if an action of a CLI is refused outside projects or works in another folder than the CLI.
  it('an action a CLI calls outside projects runs in the folder of its conversation', async () => {
    const runs: LocalActionRun[] = [];

    const end = await launched(
      CHANGE,
      { outcome: 'success', value: 'done' },
      { projectId: null, placeId: 'place-1', ran: (run) => runs.push(run) },
    );

    expect(end).toMatchObject({ outcome: 'success' });
    expect(runs).toMatchObject([{ projectId: null, placeId: 'place-1' }]);
  });

  // Red if the lines that say why a program failed are cut off, or its secrets are shown.
  it('a long output of a stopped program keeps its exit code and last lines, without secrets', async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `"line" ${index}`);
    const output = [...lines, `token ${SECRET}`, 'the last line'].join('\n');

    const end = await launched(CHANGE, {
      outcome: 'tool_error',
      text: JSON.stringify({ exitCode: 1, output }),
      timedOut: true,
    });

    if (end.kind !== 'done') throw new Error('the call was refused');

    expect(end).toMatchObject({
      outcome: 'tool_error',
      interruption: 'timed_out',
    });

    expect(end.text.length).toBeLessThanOrEqual(STORE_FROM_CHARS);
    const program = JSON.parse(end.text) as { output: string };
    expect(program).toMatchObject({ exitCode: 1 });
    expect(program.output).toMatch(/token \*\*\*\nthe last line$/);
  });
});
