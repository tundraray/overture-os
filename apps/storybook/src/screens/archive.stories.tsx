import preview from '#.storybook/preview';

import { WebShell } from '../environments';

import { inCompany } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Archive',
  component: WebShell,
  args: { path: '/chat/archive' },
  parameters: pageParameters(
    'Chats put away and still found: read one again or bring it back.',
  ),
  ...inCompany(),
});

export const List = meta.story();

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
