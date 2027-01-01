import preview from '#.storybook/preview';

import { adminPath, adminRecordPath } from '@overture-os/client';

import { WebShell } from '../environments';
import { ANNA } from '../testing/people';

import {
  COMPANY_LOGIN,
  HELPDESK,
  MEETING_NOTES,
  OPERATIONS,
  panel,
} from './admin-data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Admin',
  component: WebShell,
  args: { path: adminPath('users') },
  parameters: pageParameters(
    'The panel of the administrator: who works here, what each may reach, which models and servers there are and what was done.',
  ),
  ...panel,
});

export const Users = meta.story();

export const User = meta.story({
  args: { path: adminRecordPath('users', ANNA.id) },
  tags: ['!autodocs'],
});

export const Roles = meta.story({
  args: { path: adminPath('roles') },
  tags: ['!autodocs'],
});

export const Role = meta.story({
  args: { path: adminRecordPath('roles', OPERATIONS.id) },
  tags: ['!autodocs'],
});

export const SignIn = meta.story({
  args: { path: adminPath('sign-in') },
  tags: ['!autodocs'],
});

export const SignInProvider = meta.story({
  args: { path: adminRecordPath('sign-in', COMPANY_LOGIN.id) },
  tags: ['!autodocs'],
});

export const Servers = meta.story({
  args: { path: adminPath('servers') },
  tags: ['!autodocs'],
});

export const Server = meta.story({
  args: { path: adminRecordPath('servers', HELPDESK.name) },
  tags: ['!autodocs'],
});

export const Models = meta.story({
  args: { path: adminPath('models') },
  tags: ['!autodocs'],
});

export const Library = meta.story({
  args: { path: adminPath('library') },
  tags: ['!autodocs'],
});

export const LibraryRecord = meta.story({
  args: { path: adminRecordPath('library', MEETING_NOTES.id) },
  tags: ['!autodocs'],
});

export const Instructions = meta.story({
  args: { path: adminPath('instructions') },
  tags: ['!autodocs'],
});

export const Appearance = meta.story({
  args: { path: adminPath('appearance') },
  tags: ['!autodocs'],
});

export const Actions = meta.story({
  args: { path: adminPath('actions') },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({ tags: ['!autodocs'], globals: NARROW });
