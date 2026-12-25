import type { StepContext } from '@overture-os/runtime';

import { noticeContent, remindedOfReport } from '../agent/rules/turn-rules';
import {
  HistoryContentSchemas,
  type HistoryContent,
  type HistoryEntry,
} from '../session/history-entries';
import { DeepAgent } from './deep-agent';

/** What the run has when its answer comes. */
interface Run {
  /** The own entries the agent reads from its history. */
  readonly entries?: readonly HistoryEntry[];
  readonly documentWritten?: boolean;
  readonly finalSubagent?: string;
  /** The last answer of the final subagent; without it the subagent has no report. */
  readonly subagentAnswer?: string;
}

/** The end of the turn of a deep agent built anew for this step, as every step builds it. */
async function endOf(text: string, run: Run) {
  const agent = Object.assign(Object.create(DeepAgent.prototype), {
    finalSubagent: run.finalSubagent ?? null,
    tasks: {
      listTree: async () => [],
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
      remindedOfReport: remindedOfReport(run.entries ?? []),
    },
  );
  return ending;
}

// A blank answer once was reminded of the report until the turns ran out; it may end a run only by its written result.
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

// Catches: a right answer repeated until the turns run out, a run that ends without one reminder, and a continued run
// that gets none.
describe('an answer of a deep agent without a report document', () => {
  const createdAt = new Date('2026-12-21T10:00:00.000Z');
  const continued: HistoryEntry = {
    seq: 4,
    kind: 'event',
    createdAt,
    content: { event: 'continued', reason: null, model: null },
  };
  const answerWithCall: HistoryEntry = {
    seq: 3,
    kind: 'model_answer',
    createdAt,
    content: {
      generationId: 'g1',
      text: '',
      toolCalls: [{ callId: 'c1', tool: 'task_list', server: null, args: {} }],
      firstTokenAt: null,
    },
  };

  /** The reminder the first such answer gets, as the history gives it back to the next step. */
  async function reminder(): Promise<HistoryEntry> {
    const ending = await endOf('42', {});
    if (ending.kind !== 'notice') throw new Error(`Ended as ${ending.kind}`);
    const content: HistoryContent<'notice'> =
      HistoryContentSchemas.notice.parse(noticeContent(ending));
    return { seq: 2, kind: 'notice', createdAt, content };
  }

  it('is reminded of the document the first time', async () => {
    expect((await endOf('42', {})).kind).toBe('notice');
  });

  it.each<{ row: string; after: HistoryEntry[]; text: string; end: object }>([
    {
      row: 'ends the run with its text after the reminder',
      after: [],
      text: '42',
      end: { kind: 'complete', report: '42', document: null },
    },
    {
      row: 'ends the run with its text after calls that followed the reminder',
      after: [answerWithCall],
      text: '42',
      end: { kind: 'complete', report: '42', document: null },
    },
    {
      row: 'is reminded again once the run was continued',
      after: [continued],
      text: '42',
      end: { kind: 'notice' },
    },
    {
      row: 'fails when it is empty after the reminder',
      after: [],
      text: ' \n',
      end: { kind: 'empty_answer' },
    },
  ])('$row', async ({ after, text, end }) => {
    const entries = [await reminder(), ...after];

    expect(await endOf(text, { entries })).toMatchObject(end);
  });

  it('ends the run after the reminder with the last answer of the final subagent', async () => {
    const ending = await endOf('Done', {
      entries: [await reminder()],
      finalSubagent: 'answer',
      subagentAnswer: 'The cause is a timeout',
    });

    expect(ending).toEqual({
      kind: 'complete',
      report: 'The cause is a timeout',
      document: null,
    });
  });
});
