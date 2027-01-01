import type { ReactNode } from 'react';

import type {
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
        closed: null,
        model: null,
        effort: null,
        ...cli,
      },
      ...chat,
    }),
    entries,
    ...overrides,
  });

const READY: CliState = {
  status: 'ready',
  version: '2.0.0',
  account: 'anna@example.com',
  models: [{ id: 'large', name: 'Large', efforts: ['low', 'high'] }],
};

/** The Desktop app's computer with the CLI in `state`. */
export const onComputer = (state: CliState = READY) => {
  const cli = cliOnComputer(state);
  const projects = projectsOnComputer();

  return (Story: () => ReactNode) => (
    <Platform cliOnComputer={cli} projectsOnComputer={projects}>
      <Story />
    </Platform>
  );
};
