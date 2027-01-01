import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import type { PluginActions } from '@overture-os/contracts';
import { conversationView, fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { RECORD_NOT_FOUND } from '@/test/fixtures';
import { AppTab } from '@ui/features/apps/app-tab';
import { InConversation } from '../environments';
import { conversationHandlers } from '../handlers';
import { PanelTab } from '../testing/panel-tab';

import { APP, appReads, appSummary, dashboard } from './data';

const PLUGIN = {
  id: fixtureId(31),
  name: 'project_folder',
  key: 'project_folder',
} as const;

const ACTIONS: PluginActions[] = [
  {
    pluginId: PLUGIN.id,
    key: 'project_folder',
    name: PLUGIN.name,
    enabled: true,
    appId: APP,
    tab: true,
    actions: [],
  },
];

const PLUGIN_PROGRAM = [
  'root = App("Project folder", [note])',
  'note = Text("The app of a shipped plugin: no version, and the arrow leads to the plugin.")',
].join('\n');

const meta = preview.meta({
  title: 'Blocks/Generated apps/App tab',
  component: AppTab,
  args: {
    appId: APP,
    plugins: {
      status: 'ready',
      data: [],
      error: undefined,
      reload: fn(),
    },
    place: { threadId: 't1' },
    projectId: null,
    onClose: fn(),
  },
  render: (args) => (
    <InConversation threadId="t1">
      <PanelTab>
        <AppTab {...args} />
      </PanelTab>
    </InConversation>
  ),
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'The app’s tab of the side panel: a row that does not scroll, with “version {N}” and the arrow “Open “{name}” as page”, then the app’s screen. The app of a shipped plugin has no version, and its arrow leads to the plugin’s page in the Library. Only the selected tab makes calls. An app that is deleted or closed shows “no longer exists”; a failed read has “Retry”.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      ...conversationHandlers(conversationView()),
      ...appReads(appSummary()),
      ...dashboard,
    );
  },
});

export const Personal = meta.story();

export const ShippedPlugin = meta.story({
  tags: ['!autodocs'],
  args: {
    plugins: {
      status: 'ready',
      data: ACTIONS,
      error: undefined,
      reload: fn(),
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      ...appReads(
        appSummary({
          name: 'Project folder',
          mine: false,
          author: null,
          plugin: PLUGIN,
        }),
        PLUGIN_PROGRAM,
      ),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
  },
});

export const NoLongerExists = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, () =>
        HttpResponse.json(RECORD_NOT_FOUND, { status: 404 }),
      ),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(`/api/library/${APP}`, () =>
        apiError(500, 'INTERNAL_ERROR', 'Server error'),
      ),
    );
  },
});
