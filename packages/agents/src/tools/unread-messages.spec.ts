import { holdsExternalChange } from './unread-messages';

const typed = { kind: 'user_message', payload: { text: 'only the first one' } };
const passedOn = {
  kind: 'user_message',
  payload: { text: 'only the first one', fromAssistant: true },
};
const scheduled = {
  kind: 'user_message',
  payload: {
    text: 'go',
    schedule: { scheduleId: 'night', name: 'Night', manual: false },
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
      name: "a schedule's message",
      waiting: [scheduled],
      assistant: false,
      chat: false,
    },
    { name: 'a report', waiting: [report], assistant: false, chat: false },
    {
      name: 'passed-on words behind a report and a schedule',
      waiting: [report, scheduled, passedOn],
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
