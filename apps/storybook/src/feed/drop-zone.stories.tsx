import preview from '#.storybook/preview';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { turnOf } from '../testing/turns';

import { drag, FIELD } from './view';

const meta = preview.meta({
  title: 'Blocks/Chat composer/Drop zone',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The area over the conversation that takes dragged files.

**When.** Only files show it, never dragged text, links or parts of the page. It adds no way to attach of its own: “Attach files” does the same.

**Text.** The title says what happens on drop, starting with a verb. The line under it names the limit known before the drop.

**Keyboard and announcements.** The zone is hidden from screen readers, takes no focus and has no keyboard action of its own. The result of a drop is announced by the field that receives the files.`,
      },
    },
  },
  ...reads(conversationView({ entries: turnOf([]) })),
  play: () => drag(FIELD, [new File(['a'], 'orders.csv')]),
});

export const Dragging = meta.story();
