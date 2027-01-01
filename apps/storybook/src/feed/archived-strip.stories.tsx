import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { FIXTURE_TIME } from '@overture-os/contracts/testing';

import { Conversation } from '../environments';
import { reads } from '../handlers';

import { VIEW } from './view';

const meta = preview.meta({
  title: 'Blocks/Chat notices/Archived strip',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Above the field of an archived conversation: the fact “Archived” and “Restore”, named “Restore conversation from archive”, after which the focus is in the field.',
      },
    },
  },
  ...reads(
    { ...VIEW, thread: { ...VIEW.thread, archivedAt: FIXTURE_TIME } },
    http.delete(
      '/api/threads/t1/archive',
      () => new HttpResponse(null, { status: 204 }),
    ),
  ),
});

export const Archived = meta.story();
