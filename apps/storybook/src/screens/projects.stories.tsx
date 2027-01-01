import preview from '#.storybook/preview';

import { WebShell } from '../environments';

import { inCompany, TRAIL } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Projects',
  component: WebShell,
  args: { path: '/projects' },
  parameters: pageParameters(
    'Work of several people on one thing: its chats, its documents and who may see them.',
  ),
  ...inCompany(),
});

export const List = meta.story();

export const Project = meta.story({
  args: { path: `/projects/${TRAIL.id}` },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({
  args: { path: `/projects/${TRAIL.id}` },
  tags: ['!autodocs'],
  globals: NARROW,
});
