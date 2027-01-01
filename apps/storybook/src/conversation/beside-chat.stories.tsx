import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import {
  AskAsideAction,
  AskAsideSelection,
  BesideHeading,
} from '@ui/elements/beside-chat';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Beside chat',
  parameters: {
    docs: {
      description: {
        component:
          'The parts of a conversation held beside the main one: its heading in the panel tab and "Ask aside" on an answer or on selected text. The action is disabled while the side conversation is being made; pressing on the selection button keeps the selection, and it takes no Tab stop.',
      },
    },
  },
});

export const Heading = meta.story({
  render: () => (
    <div className="max-w-sm">
      <BesideHeading title="Why is the gateway slow?" open={fn()} />
    </div>
  ),
});

export const LongTitle = meta.story({
  render: () => (
    <div className="max-w-sm">
      <BesideHeading
        title="A very long title of a side conversation that does not fit in the heading"
        open={fn()}
      />
    </div>
  ),
});

export const Actions = meta.story({
  render: () => (
    <div className="flex items-center gap-3">
      <AskAsideAction pending={false} ask={fn()} text="The gateway" />
      <AskAsideSelection pending={false} ask={fn()} text="The gateway" />
      <AskAsideSelection pending ask={fn()} text="The gateway" />
    </div>
  ),
});
