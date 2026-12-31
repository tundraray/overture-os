import { holdsExternalChange } from './unread-messages';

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

describe('holdsExternalChange', () => {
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
    ({ waiting, assistant, chat }) => {
      expect(holdsExternalChange({ inAssistant: true, waiting })).toBe(
        assistant,
      );

      expect(holdsExternalChange({ inAssistant: false, waiting })).toBe(chat);
    },
  );
});
