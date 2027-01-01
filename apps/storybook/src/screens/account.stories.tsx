import preview from '#.storybook/preview';

import { ACCOUNT_PATH } from '@overture-os/contracts';

import { WebShell } from '../environments';

import { inCompany } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Account',
  component: WebShell,
  args: { path: ACCOUNT_PATH },
  parameters: pageParameters(
    'What the agents may reach in the name of the user, what they remember about him and how the interface looks to him.',
  ),
  ...inCompany(),
});

export const MyAccess = meta.story();

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
