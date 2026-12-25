import { CHILD_FINISHED_KIND } from '@overture-os/contracts';
import type { StepContext, StepMessage, Task } from '@overture-os/runtime';

import { ChatAgent } from './chat-agent';

const TASK_ID = 'chat';

const childEnd = (status: string): StepMessage =>
  ({
    messageId: 'm1',
    kind: CHILD_FINISHED_KIND,
    payload: {
      taskId: '4f0c1c1e-6d0a-4c57-9a55-0d0f1f6f8f11',
      status,
      durationMs: 5,
    },
  }) as StepMessage;

// A chat that ended on an empty answer stayed silent: no reply, no error and nothing to repeat.
describe('the end of a turn of the chat', () => {
  it.each<{
    row: string;
    text: string;
    messages?: StepMessage[];
    child?: string;
    turnEnded?: boolean;
    cutOff?: boolean;
    goesOnFromCut?: boolean;
    kind: string;
  }>([
    { row: 'a text is the reply', text: 'Done.', kind: 'wait' },
    // A cut-off answer once stood as the whole reply.
    {
      row: 'a cut-off text goes on, a child at work or not',
      text: 'The first half of',
      cutOff: true,
      child: 'running',
      kind: 'notice',
    },
    {
      row: 'an empty cut-off answer fails',
      text: '',
      cutOff: true,
      kind: 'empty_answer',
    },
    {
      row: 'nothing to add to a cut-off answer ends the reply',
      text: '',
      goesOnFromCut: true,
      kind: 'wait',
    },
    { row: 'an empty answer fails', text: ' \n', kind: 'empty_answer' },
    {
      row: 'an empty answer waits while a child works',
      text: '',
      child: 'running',
      kind: 'wait',
    },
    {
      row: 'an empty answer to a finished child fails',
      text: '',
      child: 'completed',
      messages: [childEnd('completed')],
      kind: 'empty_answer',
    },
    {
      row: 'an empty answer to work stopped after the reply is allowed',
      text: '',
      child: 'stopped',
      messages: [childEnd('stopped')],
      kind: 'wait',
    },
    {
      row: 'an empty answer to work stopped while the user waits for the reply fails',
      text: '',
      child: 'stopped',
      messages: [childEnd('stopped')],
      turnEnded: false,
      kind: 'empty_answer',
    },
  ])(
    '$row',
    async ({
      text,
      messages = [],
      child,
      turnEnded = true,
      cutOff = false,
      goesOnFromCut = false,
      kind,
    }) => {
      const chat = Object.assign(Object.create(ChatAgent.prototype), {
        tasks: {
          listTree: async () =>
            child === undefined
              ? []
              : [
                  {
                    taskId: 'child',
                    parentId: TASK_ID,
                    type: 'agent',
                    status: child,
                  } as Task,
                ],
        },
        inbox: { listPending: async () => [] },
      }) as ChatAgent;
      const ctx = {
        taskId: TASK_ID,
        rootId: TASK_ID,
        messages,
      } as unknown as StepContext;

      const { ending } = await chat.endOfTurn(ctx, {
        text,
        cutOff,
        answerFields: [],
        continues: false,
        turnEnded,
        goesOnFromCut,
        remindedOfReport: false,
      });

      expect(ending.kind).toBe(kind);
    },
  );
});
