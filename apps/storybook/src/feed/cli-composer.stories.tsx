import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { conversationHandlers, reads, uses, usesAfter } from '../handlers';
import { SLOW, text } from '../testing/play';
import { ask, turnOf } from '../testing/turns';

import { cliView, onComputer } from './cli';
import { keepField } from './view';

const library = http.get('/api/library', () =>
  HttpResponse.json([
    recordSummary({
      id: fixtureId(41),
      name: 'Claude Code',
      builtinKey: 'claude_code',
      offerInChat: true,
    }),
  ]),
);

/** A new chat whose field holds the chip of a CLI. */
const newChatWithCli = {
  args: { threadId: undefined },
  ...usesAfter(
    () =>
      keepField(
        {
          chips: [
            { cli: 'claude_code', id: fixtureId(41), name: 'Claude Code' },
          ],
        },
        'new',
      ),
    library,
  ),
};

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI composer',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The field of a conversation with the user’s own CLI: the folder it works in, its model and effort, and before the first message what keeps the CLI from starting.',
      },
    },
  },
  ...reads(cliView(turnOf([]))),
});

export const Started = meta.story();

/** In the browser or on another computer: files and the text, without the model and the folder. */
export const OtherComputer = meta.story({
  tags: ['!autodocs'],
  ...reads(cliView(turnOf([]), { here: false })),
});

/** The computer of a running turn is not connected, so the interrupt did not reach it. */
export const InterruptRefused = meta.story({
  tags: ['!autodocs'],
  ...uses(
    ...conversationHandlers(
      cliView([ask()], { here: false, offline: true }, { status: 'working' }),
    ),
    http.post('/api/threads/t1/interrupt', () =>
      HttpResponse.json(
        {
          statusCode: 409,
          message: 'The computer is not connected',
          errorCode: 'ACTION_UNAVAILABLE',
          reason: 'desktop_offline',
        },
        { status: 409 },
      ),
    ),
  ),
  play: async () => {
    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: text('agents.interrupt') },
        SLOW,
      ),
    );

    await screen.findByText(text('chat.cli.interruptRefused'), {}, SLOW);
  },
});

export const NewChat = meta.story({
  tags: ['!autodocs'],
  ...newChatWithCli,
});

/** The CLI on this computer asks to sign in first. */
export const Blocked = meta.story({
  tags: ['!autodocs'],
  decorators: [onComputer({ status: 'sign_in', version: '2.0.0' })],
  ...newChatWithCli,
});
