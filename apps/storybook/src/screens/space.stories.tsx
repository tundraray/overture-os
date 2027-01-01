import preview from '#.storybook/preview';

import { filePath } from '@overture-os/client';
import { documentPagePath, SPACE_PATH } from '@overture-os/contracts';

import { WebShell } from '../environments';

import { inCompany, RETURNS_APP_PATH, RETURNS_FILE, REVIEW } from './data';
import { NARROW, pageParameters } from './page';

const meta = preview.meta({
  title: 'Screens/Space',
  component: WebShell,
  args: { path: SPACE_PATH },
  parameters: pageParameters(
    'What the work left behind: documents, files and small apps, the own ones and those colleagues shared.',
  ),
  ...inCompany(),
});

export const List = meta.story();

export const Document = meta.story({
  args: { path: documentPagePath(REVIEW.id) },
  tags: ['!autodocs'],
});

export const App = meta.story({
  args: { path: RETURNS_APP_PATH },
  tags: ['!autodocs'],
});

export const File = meta.story({
  args: { path: filePath(RETURNS_FILE.id) },
  tags: ['!autodocs'],
});

export const Narrow = meta.story({
  args: { path: documentPagePath(REVIEW.id) },
  tags: ['!autodocs'],
  globals: NARROW,
});
