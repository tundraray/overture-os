import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import type { ProjectPreferences } from '@overture-os/contracts';

import { WebShell } from '../environments';
import { uses } from '../handlers';

import { PROJECT_VIEW, PROJECTS } from './data';

const keeps = (preferences: ProjectPreferences) =>
  uses(
    http.get('/api/projects', () => HttpResponse.json({ projects: PROJECTS })),
    http.get(`/api/projects/${PROJECT_VIEW.id}`, () =>
      HttpResponse.json({ ...PROJECT_VIEW, preferences }),
    ),
  );

const meta = preview.meta({
  title: 'Blocks/Projects/Project sidebar',
  component: WebShell,
  args: { path: `/projects/${PROJECT_VIEW.id}` },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The sidebar takes the settings the user keeps for a project, on its page and in its chats, and leaves them outside it. Nothing of its own is drawn: the marks are in the [project’s actions](?path=/docs/blocks-projects-project-actions--docs). A setting that could not be saved is told in a toast.',
      },
    },
  },
});

export const WideSidebar = meta.story({ ...keeps({ sidebarWidth: 460 }) });

export const HiddenSidebar = meta.story({
  tags: ['!autodocs'],
  ...keeps({ sidebarOpen: false }),
});
