import type { ReactNode } from 'react';

import type {
  CliLedState,
  CliState,
  ConversationView,
  HistoryEntry,
} from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { cliOnComputer, projectsOnComputer } from '@ui/testing/computer';
import { Platform } from '../environments';
import { chatOf } from '../testing/turns';

type Cli = NonNullable<ConversationView['chat']['cli']>;

/** A conversation with a CLI as this computer reads it. */
export const cliView = (
  entries: HistoryEntry[],
  cli: Partial<Cli> = {},
  chat: Partial<ConversationView['chat']> = {},
  overrides: Partial<ConversationView> = {},
) =>
  conversationView({
    chat: chatOf({
      model: 'claude_code',
      cli: {
        executor: 'claude_code',
        placeId: 't1',
        offline: false,
        pluginOff: false,
        here: true,
        firstPending: false,
        model: null,
        effort: null,
        ...cli,
      },
      ...chat,
    }),
    entries,
    ...overrides,
  });

export const READY: CliState = {
  status: 'ready',
  version: '2.0.0',
  account: 'anna@example.com',
  models: [{ id: 'large', name: 'Large', efforts: ['low', 'high'] }],
};

/** The Desktop app's computer with the CLI in `state`; `led` — what it holds of the conversation it leads. */
export const onComputer = (
  state: CliState = READY,
  led?: Partial<CliLedState>,
) => {
  const cli = cliOnComputer(
    state,
    led === undefined
      ? null
      : {
          from: 1,
          entries: [],
          live: null,
          state: {
            turn: { status: 'idle' },
            choice: { model: null, effort: null },
            cards: [],
            queue: [],
            held: [],
            ...led,
          },
        },
  );

  const projects = projectsOnComputer();

  return (Story: () => ReactNode) => (
    <Platform cliOnComputer={cli} projectsOnComputer={projects}>
      <Story />
    </Platform>
  );
};
