import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { ProjectView } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { uses } from '../handlers';

import { COLLEAGUE_PROJECT, PROJECT_VIEW, PROJECTS } from './data';

const path = ({ id }: ProjectView) => `/projects/${id}`;

const read = (project: ProjectView) =>
  uses(
    http.get('/api/projects', () => HttpResponse.json({ projects: PROJECTS })),
    http.get(`/api/projects/${project.id}`, () => HttpResponse.json(project)),
  );

const answer = (resolver: Parameters<typeof http.get>[1]) =>
  uses(http.get('/api/projects/:id', resolver));

const meta = preview.meta({
  title: 'Blocks/Projects/Project page',
  component: WebShell,
  args: { path: path(PROJECT_VIEW) },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The page of a project: its header, the chats and documents of it and the field of a new chat in it. The first message starts a conversation in the project.

- The message field takes focus with a mouse, the page's title on a touch screen.
- A missing project and one closed to the user read the same.
- A colleague's page names the owner.`,
      },
    },
  },
  ...read(PROJECT_VIEW),
});

export const Own = meta.story();

export const Colleagues = meta.story({
  tags: ['!autodocs'],
  args: { path: path(COLLEAGUE_PROJECT) },
  ...read(COLLEAGUE_PROJECT),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...read({ ...PROJECT_VIEW, threads: [], documents: [] }),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...answer(() => delay('infinite')),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...answer(() => apiError(500, 'INTERNAL', 'Database is down')),
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  ...answer(() => apiError(404, 'PROJECT_NOT_FOUND', 'Project not found')),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
