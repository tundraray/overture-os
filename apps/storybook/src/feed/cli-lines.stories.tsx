import preview from '#.storybook/preview';

import { historyEntry } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask, turnOf } from '../testing/turns';

import { cliView, onComputer, READY } from './cli';

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI lines',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Lines of a CLI’s turn that no entry of the history draws: its computer is not connected, or it compacts its context because the user asked here.',
      },
    },
  },
  ...reads(
    cliView([ask()], { here: false, offline: true }, { status: 'working' }),
  ),
});

export const Offline = meta.story();

const INTERRUPTED = historyEntry({
  kind: 'event',
  seq: 2,
  content: { event: 'interrupted', reason: null, model: null },
});

/** The conversation was stopped from another one while the computer was away: the program is stopped later. */
export const StopPending = meta.story({
  tags: ['!autodocs'],
  ...reads(cliView([ask(), INTERRUPTED], { here: false, offline: true })),
});

/** The computer took no message: its folder is gone. */
export const NotAccepted = meta.story({
  tags: ['!autodocs'],
  ...reads(
    cliView(
      [
        ...turnOf([]),
        ask(20, 'Run the tests too'),
        historyEntry({
          kind: 'event',
          seq: 21,
          content: {
            event: 'message_refused',
            reason: 'folder_unavailable',
            model: null,
          },
        }),
      ],
      { here: false },
    ),
  ),
});

/** “/compact” was sent: the line stands until the turn ends. */
export const Compacting = meta.story({
  tags: ['!autodocs'],
  decorators: [
    onComputer(READY, { turn: { status: 'working', compact: true } }),
  ],
  ...reads(cliView(turnOf([]))),
});
