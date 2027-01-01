import preview from '#.storybook/preview';

import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import {
  IMAGE,
  imageContent,
  REPORT,
  toolCall,
  turnOf,
} from '../testing/turns';

const answered = (file: typeof IMAGE) =>
  reads(
    conversationView({
      entries: turnOf([
        [toolCall('c1', 'save_file', { name: file.name }), { file }],
      ]),
    }),
    imageContent,
  );

const meta = preview.meta({
  title: 'Blocks/Agent steps/Call file',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A file a call gave: a picture as an image, any other file as a compact card with its name and size.',
      },
    },
  },
  ...answered(IMAGE),
});

export const Picture = meta.story();

export const OtherFile = meta.story({
  tags: ['!autodocs'],
  ...answered(REPORT),
});
