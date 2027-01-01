import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';
import { PluginActionList } from '@ui/features/library/plugin-action-list';

import {
  FOLDER_ACTIONS,
  FOLDER_PLUGIN,
  libraryHandler,
  LibraryParts,
} from './data';

const answers = (body: () => Response | Promise<Response>) =>
  http.get('/api/plugin-actions', body);

const meta = preview.meta({
  title: 'Blocks/Library/Plugin action list',
  component: PluginActionList,
  args: { pluginId: FOLDER_PLUGIN.id },
  decorators: [
    (Story) => (
      <LibraryParts>
        <Story />
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The actions of a plugin shipped with the product, on its page: a list of what it does, each with its name in words and whether it changes anything.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      answers(() => HttpResponse.json([FOLDER_ACTIONS])),
      libraryHandler(),
    );
  },
});

export const Actions = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      answers(async () => {
        await delay('infinite');
        return HttpResponse.json([]);
      }),
      libraryHandler(),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      answers(() => apiError(500, 'INTERNAL', 'Database is unavailable')),
      libraryHandler(),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
