import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import {
  AddToPluginDialog,
  NewPluginDialog,
} from '@ui/features/library/plugin-dialogs';

import {
  AGENT,
  LIBRARY,
  libraryHandler,
  LibraryParts,
  MY_PLUGIN,
} from './data';

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Plugin dialogs',
  component: NewPluginDialog,
  args: { open: true, onOpenChange: () => undefined },
  decorators: [
    (Story) => (
      <LibraryParts>
        <div className="min-h-128">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The two dialogs of a plugin’s lead: "New plugin" with its name and description, and "Add to a plugin", opened from a record (which plugin) or from a plugin (which records). The record is copied into the plugin; the original stays.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const NewPlugin = meta.story();

export const AddARecordToAPlugin = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <AddToPluginDialog record={AGENT} open onOpenChange={() => undefined} />
  ),
});

export const AddRecordsFromAPlugin = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <AddToPluginDialog
      plugin={MY_PLUGIN}
      onAdded={() => undefined}
      open
      onOpenChange={() => undefined}
    />
  ),
});

export const NothingToAdd = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/library', () =>
        HttpResponse.json(LIBRARY.filter((row) => row.kind === 'plugin')),
      ),
    );
  },
  render: () => (
    <AddToPluginDialog
      plugin={MY_PLUGIN}
      onAdded={() => undefined}
      open
      onOpenChange={() => undefined}
    />
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
