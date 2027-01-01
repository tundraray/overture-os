import preview from '#.storybook/preview';

import { historyEntry } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { ask } from '../testing/turns';

import { cliView, onComputer } from './cli';

const failed = (reason: string, detail?: string) =>
  reads(
    cliView(
      [
        ask(),
        historyEntry({
          kind: 'event',
          seq: 2,
          content: { event: 'failed', reason, model: null, detail },
        }),
      ],
      {},
      { status: 'failed' },
    ),
  );

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI reply error',
  component: Conversation,
  args: { threadId: 't1' },
  decorators: [onComputer()],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The reply of a CLI failed: what stopped it and the user’s own step, announced as an alert. There is no retry: the user sends the message again. When the session or the folder is gone, only a new conversation helps.',
      },
    },
  },
  ...failed('cli_sign_in'),
});

export const SignIn = meta.story();

export const Failed = meta.story({
  tags: ['!autodocs'],
  ...failed('cli_failed', 'exit code 1: unexpected end of input'),
});

export const SessionMissing = meta.story({
  tags: ['!autodocs'],
  ...failed('cli_session_missing'),
});
