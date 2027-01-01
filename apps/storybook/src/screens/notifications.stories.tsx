import preview from '#.storybook/preview';

import { WebShell } from '../environments';

import { inCompany } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Notifications',
  component: WebShell,
  args: { path: '/notifications' },
  parameters: pageParameters(
    'One place for everything that waits for the user, whichever list its chat stands in.',
  ),
  ...inCompany(),
});

export const Center = meta.story();

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
