import { describe, expect, it } from 'vitest';

import type { ChatMessage } from './app-screen-context';
import { createSendGate } from './send-gate';

const MESSAGE: ChatMessage = {
  message: 'Explain the spike',
  context: '{"errors":12}',
  text: 'Explain the spike\n\n{"errors":12}',
};

const OTHER: ChatMessage = {
  message: 'Summarize',
  context: null,
  text: 'Summarize',
};

type Decision = 'none' | 'confirm' | 'decline' | 'press again';

// A colleague's app's message must not leave before «Confirm», nor after «Decline»; one's own goes at once.
describe('createSendGate', () => {
  it.each<{
    name: string;
    mine: boolean;
    refuses: boolean;
    decision: Decision;
    sent: string[];
    answer: boolean | 'waiting' | 'rejected';
    waiting: ChatMessage | null;
  }>([
    {
      name: 'one own app sends at once',
      mine: true,
      refuses: false,
      decision: 'none',
      sent: [MESSAGE.text],
      answer: true,
      waiting: null,
    },
    {
      name: "one own app's refused send rejects",
      mine: true,
      refuses: true,
      decision: 'none',
      sent: [MESSAGE.text],
      answer: 'rejected',
      waiting: null,
    },
    {
      name: "a colleague's app sends nothing before the decision",
      mine: false,
      refuses: false,
      decision: 'none',
      sent: [],
      answer: 'waiting',
      waiting: MESSAGE,
    },
    {
      name: '«Confirm» sends the text the card shows and answers sent',
      mine: false,
      refuses: false,
      decision: 'confirm',
      sent: [MESSAGE.text],
      answer: true,
      waiting: null,
    },
    {
      name: '«Confirm» refused by the conversation keeps the card and does not reject the press',
      mine: false,
      refuses: true,
      decision: 'confirm',
      sent: [MESSAGE.text],
      answer: 'waiting',
      waiting: MESSAGE,
    },
    {
      name: '«Decline» sends nothing and answers not sent',
      mine: false,
      refuses: false,
      decision: 'decline',
      sent: [],
      answer: false,
      waiting: null,
    },
    {
      name: 'a new press settles the waiting message as not sent and replaces it',
      mine: false,
      refuses: false,
      decision: 'press again',
      sent: [],
      answer: false,
      waiting: OTHER,
    },
  ])('$name', async ({ mine, refuses, decision, sent, answer, waiting }) => {
    const texts: string[] = [];

    const toChat = async (text: string) => {
      texts.push(text);
      if (refuses) throw new Error('refused');
    };

    const gate = createSendGate({ mine });
    let answered: boolean | 'waiting' | 'rejected' = 'waiting';

    void gate
      .getState()
      .send(MESSAGE, toChat)
      .then(
        (value) => {
          answered = value;
        },
        () => {
          answered = 'rejected';
        },
      );

    // A refused confirm rejects for the card's error line; the press it answers keeps waiting.
    if (decision === 'confirm') {
      await Promise.allSettled([gate.getState().confirm(toChat)]);
    }
    if (decision === 'decline') gate.getState().decline();
    if (decision === 'press again') void gate.getState().send(OTHER, toChat);

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(texts).toEqual(sent);
    expect(answered).toBe(answer);
    expect(gate.getState().pending?.message ?? null).toEqual(waiting);
  });
});
