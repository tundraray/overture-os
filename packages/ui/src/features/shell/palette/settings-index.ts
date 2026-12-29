import { ACCOUNT_PATH } from '@overture-os/contracts';
import { adminPath, type SettingsAnchor } from '@overture-os/client';

/**
 * A setting group the palette finds by name: a section of "My access" or a form of the panel. `label` is its key in
 * `shell.palette.settings`; `anchor` leads focus to the group, none — to the page title of a one-group page.
 */
type SettingsEntryShape = {
  label: string;
  path: string;
  anchor: SettingsAnchor | null;
  admin: boolean;
};

/** The palette's group «Settings», in the order of the pages and of their groups on screen. */
export const SETTINGS_INDEX = [
  {
    label: 'connections',
    path: ACCOUNT_PATH,
    anchor: 'connections',
    admin: false,
  },
  { label: 'myModels', path: ACCOUNT_PATH, anchor: 'models', admin: false },
  { label: 'memory', path: ACCOUNT_PATH, anchor: 'memory', admin: false },
  { label: 'password', path: ACCOUNT_PATH, anchor: 'password', admin: false },
  { label: 'theme', path: ACCOUNT_PATH, anchor: 'theme', admin: false },
  { label: 'language', path: ACCOUNT_PATH, anchor: 'language', admin: false },
  {
    label: 'notifications',
    path: ACCOUNT_PATH,
    anchor: 'notifications',
    admin: false,
  },
  {
    label: 'signIn',
    path: adminPath('sign-in'),
    anchor: 'sign-in-settings',
    admin: true,
  },
  {
    label: 'toolResults',
    path: adminPath('servers'),
    anchor: 'tool-results',
    admin: true,
  },
  {
    label: 'modelDefaults',
    path: adminPath('models'),
    anchor: 'model-defaults',
    admin: true,
  },
  {
    label: 'modelProviders',
    path: adminPath('models'),
    anchor: 'model-providers',
    admin: true,
  },
  {
    label: 'modelCatalog',
    path: adminPath('models'),
    anchor: 'model-catalog',
    admin: true,
  },
  {
    label: 'conversationFiles',
    path: adminPath('models'),
    anchor: 'file-settings',
    admin: true,
  },
  {
    label: 'newRecords',
    path: adminPath('library'),
    anchor: 'library-settings',
    admin: true,
  },
  {
    label: 'agentRuns',
    path: adminPath('library'),
    anchor: 'running-agents',
    admin: true,
  },
  {
    label: 'selfLearning',
    path: adminPath('library'),
    anchor: 'self-learning',
    admin: true,
  },
  {
    label: 'instructions',
    path: adminPath('instructions'),
    anchor: null,
    admin: true,
  },
  {
    label: 'organizationTheme',
    path: adminPath('appearance'),
    anchor: null,
    admin: true,
  },
] as const satisfies readonly SettingsEntryShape[];

export type SettingsEntry = (typeof SETTINGS_INDEX)[number];
export type SettingsLabel = SettingsEntry['label'];

/** The entry's address: its page and, for a group with an anchor, the anchor. */
export const settingsHref = (entry: SettingsEntry): string =>
  entry.anchor === null ? entry.path : `${entry.path}#${entry.anchor}`;
