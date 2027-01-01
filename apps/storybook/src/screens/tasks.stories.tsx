import preview from '#.storybook/preview';

import { trackerTaskPath } from '@overture-os/contracts';

import { WebShell } from '../environments';

import { inCompany, MORNING_TASK } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Tasks',
  component: WebShell,
  args: { path: '/tasks' },
  parameters: pageParameters(
    'Everything the agents do for the user without being asked again: when it runs, what came out and what waits.',
  ),
  ...inCompany(),
});

export const List = meta.story();

export const OpenTask = meta.story({
  args: { path: trackerTaskPath(MORNING_TASK.id) },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
