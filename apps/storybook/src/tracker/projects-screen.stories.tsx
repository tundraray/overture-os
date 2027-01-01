import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { Project } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { uses } from '../handlers';

import { PROJECTS } from './data';

const projects = (list: Project[]) =>
  uses(http.get('/api/projects', () => HttpResponse.json({ projects: list })));

const meta = preview.meta({
  title: 'Blocks/Projects/Projects screen',
  component: WebShell,
  args: { path: '/projects' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `Every project the user sees, by name; a row opens the project, and a colleague's one names its owner. The list is a list named "Projects" without a heading of its own: the header of the screen holds it. The page's title takes focus when the screen opens. A failed re-read keeps the rows on screen.`,
      },
    },
  },
  ...projects(PROJECTS),
});

export const List = meta.story();

export const Empty = meta.story({ tags: ['!autodocs'], ...projects([]) });

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/projects', () => delay('infinite'))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/projects', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
