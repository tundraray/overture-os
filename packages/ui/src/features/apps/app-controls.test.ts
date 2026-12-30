import { describe, expect, it } from 'vitest';

import { chatMessagesOf } from './app-controls';

// The chat must get the button's text and the data the program passed with it, and nothing from the other steps;
// the send card shows the same two parts the sent text is made of.
describe('chatMessagesOf', () => {
  it.each<{
    name: string;
    steps: Parameters<typeof chatMessagesOf>[0]['steps'];
    messages: ReturnType<typeof chatMessagesOf>;
  }>([
    {
      name: 'a message with context gets it as JSON after a blank line',
      steps: [
        {
          type: 'continue_conversation',
          message: 'Explain the spike',
          context: { errors: 12, day: '2026-12-01' },
        },
      ],
      messages: [
        {
          message: 'Explain the spike',
          context: '{"errors":12,"day":"2026-12-01"}',
          text: 'Explain the spike\n\n{"errors":12,"day":"2026-12-01"}',
        },
      ],
    },
    {
      name: 'a message without context goes as it is; other steps send nothing',
      steps: [
        { type: 'run', statementId: 'errors', refType: 'query' },
        { type: 'continue_conversation', message: 'Summarize' },
      ],
      messages: [{ message: 'Summarize', context: null, text: 'Summarize' }],
    },
  ])('$name', ({ steps, messages }) => {
    expect(chatMessagesOf({ steps })).toEqual(messages);
  });
});
