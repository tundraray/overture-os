import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads, usesAfter } from '../handlers';
import { turnOf } from '../testing/turns';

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
