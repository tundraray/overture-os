import preview from '#.storybook/preview';
import { http } from 'msw';
import { screen } from 'storybook/test';

import { adminNewPath, adminRecordPath } from '@overture-os/client';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { AGENT, DEEP_AGENT, libraryHandlers } from './library';

const shown = async () => {
  await screen.findByRole('heading', { level: 1 }, { timeout: 10_000 });
};

const page = (path: string) => () => <WebShell path={path} />;

const meta = preview.meta({
  title: 'Blocks/Admin settings/System record page',
  render: page(adminRecordPath('library', AGENT)),
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A company record in the panel: an agent or a skill in the record editor with every server and model of the platform, a deep agent in its card. A plugin or an app has no page here. The rules of the editor and of the card stand with them in the library.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...libraryHandlers);
  },
});

export const Agent = meta.story({ play: shown });

export const DeepAgent = meta.story({
  tags: ['!autodocs'],
  render: page(adminRecordPath('library', DEEP_AGENT)),
  play: shown,
});

export const NewAgent = meta.story({
  tags: ['!autodocs'],
  render: page(adminNewPath('library', 'agent')),
});

export const NewSkill = meta.story({
  tags: ['!autodocs'],
  render: page(adminNewPath('library', 'skill')),
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/library/:id', () =>
        apiError(404, 'RECORD_NOT_FOUND', 'Record not found'),
      ),
    );
  },
});
