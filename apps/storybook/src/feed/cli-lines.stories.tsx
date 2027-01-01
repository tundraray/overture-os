import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { SLOW, startingWith, text } from '../testing/play';
import { ask, turnOf } from '../testing/turns';

import { cliView, onComputer } from './cli';
import { loaded, typeInField } from './view';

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
  ...reads(cliView([ask()], { offline: true }, { status: 'working' })),
});

export const Offline = meta.story();

const COMPACTABLE = cliView(turnOf([]), {}, { compactable: true });

/** “/compact” was sent: the line stands until the turn ends. */
export const Compacting = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    let view = COMPACTABLE;

    msw.use(
      http.get('/api/threads/t1/history', () => HttpResponse.json(view)),
      http.post('/api/threads/t1/compact', () => {
        view = { ...view, chat: { ...view.chat, status: 'working' } };
        return new HttpResponse(null, { status: 204 });
      }),
    );
  },
  play: async () => {
    await loaded();
    await typeInField('/')();

    await userEvent.click(
      await screen.findByRole(
        'option',
        { name: startingWith(text('chat.composer.commands.compact')) },
        SLOW,
      ),
    );

    await screen.findByText(
      text('chat.cli.compacting', { cli: 'Claude Code' }),
      {},
      SLOW,
    );
  },
});
