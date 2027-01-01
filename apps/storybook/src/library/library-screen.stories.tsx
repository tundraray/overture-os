import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { apiError } from '@/test/api-error';
import { LibraryScreen } from '@ui/features/library/library-screen';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { libraryHandler } from './data';

const meta = preview.meta({
  title: 'Blocks/Library/Library screen',
  component: LibraryScreen,
  render: () => <WebShell path="/library" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          '"Library": groups of cards one under another: "Mine", "Open to you", "Plugins", a group per turned-on plugin and "System". The header creates a record: "Create in chat" puts a template into a new chat, "Fill in a form" opens the empty editor, "New skill"; who may lead plugins also gets "New plugin". In a narrow header the actions share the menu "+". A deep agent has no form: it is created in the chat.',
          'A failed re-read keeps the cards already on screen. A plugin’s group folds by its own button (aria-expanded); the heading is a link to the plugin’s page. Focus lands on the title of the page.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Filled = meta.story();

export const PluginLead = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ managePlugins: true }));
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler([]));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library', async () => {
        await delay('infinite');
        return HttpResponse.json([]);
      }),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library', () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
