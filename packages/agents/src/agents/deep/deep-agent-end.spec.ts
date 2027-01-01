import type { StepContext } from '@overture-os/runtime';

import { DeepAgent } from './deep-agent';

/** What the run has when its answer comes. */
interface Run {
  readonly documentWritten?: boolean;
  readonly finalSubagent?: string;
  /** The last answer of the final subagent; without it the subagent has no report. */
  readonly subagentAnswer?: string;
  /** A subagent of the run has not finished. */
  readonly subagentAtWork?: boolean;
}

/** The end of the turn of a deep agent built anew for this step, as every step builds it. */
async function endOf(text: string, run: Run) {
  const agent = Object.assign(Object.create(DeepAgent.prototype), {
    launch: {
      run: {
        version: {
          kind: 'deep_agent',
          content: { finalSubagent: run.finalSubagent ?? null },
        },
        subagent: null,
      },
    },
    tasks: {
      listTree: async () =>
        run.subagentAtWork
          ? [
              {
                taskId: 'child',
                type: 'agent',
                parentId: 'a1',
                status: 'queued',
              },
            ]
          : [],
      get: async () => ({
        status: 'completed',
        result: { report: run.subagentAnswer, document: null },
      }),
    },
    inbox: { listPending: async () => [] },
    messageRows: {
      lastSingleTask: async () =>
        run.subagentAnswer === undefined ? undefined : 'child',
    },
    documentRows: {
      latestReport: async () =>
        run.documentWritten ? { id: 1, title: 'Report' } : undefined,
    },
  }) as DeepAgent;

  const { ending } = await agent.endOfTurn(
    {
      taskId: 'a1',
      rootId: 'a1',
      messages: [],
      logger: { info: () => undefined },
    } as unknown as StepContext,
    {
      text,
      cutOff: false,
      answerFields: [],
      continues: false,
      turnEnded: false,
      goesOnFromCut: false,
    },
  );

  return ending;
}

// Catches: a run ended as done by an empty answer with no written result.
describe('an empty answer of a deep agent', () => {
  it.each<{ row: string; run: Run; kind: string }>([
    {
      row: 'ends the run by its report document',
      run: { documentWritten: true },
      kind: 'complete',
    },
    { row: 'fails without a document', run: {}, kind: 'empty_answer' },
    {
      row: 'fails while the final subagent has no report, the document written or not',
      run: { documentWritten: true, finalSubagent: 'answer' },
      kind: 'empty_answer',
    },
  ])('$row', async ({ run, kind }) => {
    expect((await endOf('', run)).kind).toBe(kind);
  });
});

// Catches: a run that hands in its result over a subagent still at work, whose report then reaches nobody.
it.each<[string, string, Run]>([
  ['an answer', 'Done', {}],
  ['a written report document', '', { documentWritten: true }],
])('%s does not end the run while a subagent works', async (_, text, run) => {
  expect(await endOf(text, { ...run, subagentAtWork: true })).toEqual({
    kind: 'wait',
  });
});

// Catches: a finished answer sent back to the model for want of a document, and the final subagent's answer lost.
describe('an answer of a deep agent without a report document', () => {
  it.each<{ row: string; text: string; run: Run; report: string }>([
    { row: 'ends the run with its text', text: '42', run: {}, report: '42' },
    {
      row: 'ends the run with the last answer of the final subagent',
      text: 'Done',
      run: {
        finalSubagent: 'answer',
        subagentAnswer: 'The cause is a timeout',
      },
      report: 'The cause is a timeout',
    },
  ])('$row', async ({ text, run, report }) => {
    expect(await endOf(text, run)).toEqual({
      kind: 'complete',
      report,
      document: null,
    });
  });
});
