import preview from '#.storybook/preview';
import { fireEvent } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { find, press } from '../testing/play';
import { turnOf } from '../testing/turns';

import { fieldReads, loaded } from './view';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Send later dialog',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'When the message of the field goes later: ready times or an own one. Focus opens on the first time and returns to the field however the dialog closes.',
      },
    },
  },
  ...fieldReads(conversationView({ entries: turnOf([]) }), {
    text: 'Collect the weekly summary',
  }),
  play: async () => {
    await loaded();
    await press('button[data-tour="composer-add"]')();
    // The menu ignores the pointer while it opens.
    await fireEvent.click(await find('[role="menuitem"]:has(.lucide-clock)'));
  },
});

export const Times = meta.story();
