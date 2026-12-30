import { describe, expect, it } from 'vitest';

import { consentGate, openedGate, type ConsentEvent } from './app-consent';

// A colleague's app must not run without the viewer's consent to the open version, and one's own app never asks.
describe('consentGate', () => {
  it.each<{
    name: string;
    mine: boolean;
    consented: boolean;
    events: ConsentEvent[];
    running: boolean;
  }>([
    {
      name: 'one own app runs',
      mine: true,
      consented: true,
      events: [],
      running: true,
    },
    {
      name: 'one own app keeps running whatever a call answers',
      mine: true,
      consented: true,
      events: ['required'],
      running: true,
    },
    {
      // Also a new version the host gives: the screen is opened anew with the consent read for it.
      name: "a colleague's app without consent shows the consent screen",
      mine: false,
      consented: false,
      events: [],
      running: false,
    },
    {
      name: "a colleague's app with consent runs",
      mine: false,
      consented: true,
      events: [],
      running: true,
    },
    {
      name: 'a call answered that consent is required brings the screen back',
      mine: false,
      consented: true,
      events: ['required'],
      running: false,
    },
    {
      name: 'a saved consent runs the app',
      mine: false,
      consented: false,
      events: ['given'],
      running: true,
    },
    {
      name: 'a consent saved after the screen came back runs the app again',
      mine: false,
      consented: true,
      events: ['required', 'given'],
      running: true,
    },
  ])('$name', ({ mine, consented, events, running }) => {
    const gate = events.reduce(consentGate, openedGate({ mine, consented }));
    expect(gate.running).toBe(running);
  });
});
