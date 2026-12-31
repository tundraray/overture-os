import { ASSISTANT_TASK_TYPE } from '@overture-os/contracts';
import type { RuntimeTaskRow } from '@overture-os/db';
import type { Inbox } from '@overture-os/runtime';

import { UnreadMessages } from './unread-messages';

const typed = { kind: 'user_message', payload: { text: 'only the first one' } };

const passedOn = {
  kind: 'user_message',
  payload: { text: 'only the first one', fromAssistant: true },
};

const sentByTask = {
  kind: 'user_message',
  payload: {
    text: 'go',
    trackerTaskId: 'night',
  },
};

const fromParent = { kind: 'agent_message', payload: { text: 'stop at one' } };
const report = { kind: 'child_finished', payload: {} };

type Waiting = Awaited<ReturnType<Inbox['listPending']>>;

/** Whether the waiting messages hold a change of an agent in the conversation whose root task is of `rootType`. */
function holds(rootType: string, waiting: readonly object[]): Promise<boolean> {
  const messages = new UnreadMessages(
    { listPending: async () => waiting as Waiting },
    { find: async () => ({ type: rootType }) as RuntimeTaskRow },
  );

  return messages.holdChangeOf({
    agentId: 'agent',
    ownerId: 'owner',
    rootId: 'root',
  });
}

describe('the waiting messages that hold an external change', () => {
  it.each([
    {
      name: "the user's words",
      waiting: [typed],
      assistant: true,
      chat: false,
    },
    {
      name: 'words the assistant passed on',
      waiting: [passedOn],
      assistant: true,
      chat: true,
    },
    {
      name: "the parent agent's words",
      waiting: [fromParent],
      assistant: true,
      chat: false,
    },
    {
      name: 'a message a task sent at its time',
      waiting: [sentByTask],
      assistant: false,
      chat: false,
    },
    { name: 'a report', waiting: [report], assistant: false, chat: false },
    {
      name: 'passed-on words behind a report and the message of a task',
      waiting: [report, sentByTask, passedOn],
      assistant: true,
      chat: true,
    },
  ])(
    '$name: held in the assistant $assistant, in an ordinary chat $chat',
    async ({ waiting, assistant, chat }) => {
      expect(await holds(ASSISTANT_TASK_TYPE, waiting)).toBe(assistant);
      expect(await holds('agent', waiting)).toBe(chat);
    },
  );
});
