import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { fileContentUrl } from '@overture-os/client';
import { conversationView } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';
import { press } from '../testing/play';
import { IMAGE, imageContent, toolCall, turnOf } from '../testing/turns';

const SAVED = conversationView({
  entries: turnOf([
    [toolCall('c1', 'save_file', { name: IMAGE.name }), { file: IMAGE }],
  ]),
});

const meta = preview.meta({
  title: 'Blocks/Chat messages/Feed image',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A picture of the conversation in the feed: large when the answer made it, small inside a call. Its name stands under it.',
      },
    },
  },
  ...reads(SAVED, imageContent),
});

export const Large = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...reads(
    SAVED,
    http.get(fileContentUrl(IMAGE.id), () => delay('infinite')),
  ),
});

/** The bytes did not come: the request answers 404 on purpose. */
export const Failed = meta.story({
  tags: ['!autodocs'],
  ...reads(
    SAVED,
    http.get(
      fileContentUrl(IMAGE.id),
      () => new HttpResponse(null, { status: 404 }),
    ),
  ),
});

export const Small = meta.story({
  tags: ['!autodocs'],
  ...reads(
    conversationView({
      entries: turnOf([
        [
          toolCall('c1', 'render_chart', {}, { server: 'logs' }),
          { file: IMAGE },
        ],
      ]),
    }),
    imageContent,
  ),
  play: press('[data-slot="tool-fallback-trigger"]'),
});
