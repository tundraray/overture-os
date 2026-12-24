import type { StepContext } from '@overture-os/runtime';

import { DeepAgent } from './deep-agent';

// A blank answer once was reminded of the report until the turns ran out; it may end a run only by its written result.
describe('an empty answer of a deep agent', () => {
  it.each([
    {
      row: 'ends the run by its report document',
      finalSubagent: null,
      documentWritten: true,
      kind: 'complete',
    },
    {
      row: 'fails without a document',
      finalSubagent: null,
      documentWritten: false,
      kind: 'empty_answer',
    },
    {
      row: 'fails while the final subagent has no report, the document written or not',
      finalSubagent: 'answer',
      documentWritten: true,
      kind: 'empty_answer',
    },
  ])('$row', async ({ finalSubagent, documentWritten, kind }) => {
    const agent = Object.assign(Object.create(DeepAgent.prototype), {
      finalSubagent,
      tasks: { listTree: async () => [] },
      inbox: { listPending: async () => [] },
      messageRows: { lastSingleTask: async () => undefined },
      documentRows: {
        latestReport: async () =>
          documentWritten ? { id: 1, title: 'Report' } : undefined,
      },
    }) as DeepAgent;

    const { ending } = await agent.endOfTurn(
      { taskId: 'a1', rootId: 'a1', messages: [] } as unknown as StepContext,
      {
        text: '',
        cutOff: false,
        answerFields: [],
        continues: false,
        turnEnded: false,
        goesOnFromCut: false,
      },
    );

    expect(ending.kind).toBe(kind);
  });
});
