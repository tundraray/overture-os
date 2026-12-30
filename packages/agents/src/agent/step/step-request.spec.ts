import type { NewHistoryEntry } from '../../session/history';
import type { NewPlatformMessage } from '../rules/request-start';

import { stepEntries } from './step-request';

const CONTINUED: NewHistoryEntry = {
  kind: 'event',
  content: { event: 'continued', reason: null, model: null },
};

const CHANGE: NewPlatformMessage = {
  kind: 'platform_message',
  content: {
    sections: [{ key: 'tasks', text: 'a list', gone: false }],
    timeZone: null,
  },
};

const WORDS: NewHistoryEntry = {
  kind: 'user_message',
  content: {
    text: 'go on',
    tools: [],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
};

// Red if the last thing the model reads is the platform's message and it answers that one.
it('a step adds the continuation, then the platform message, then the words of the user', () => {
  expect(
    stepEntries([CONTINUED], {
      state: {
        kind: 'stored',
        start: {
          tools: [],
          prompt: 'You help.',
          sections: [],
          timeZone: 'UTC',
          seq: 1,
        },
        change: CHANGE,
      },
      delivered: [WORDS],
    }),
  ).toEqual([CONTINUED, CHANGE, WORDS]);
});
