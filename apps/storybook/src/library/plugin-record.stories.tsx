import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { signedIn } from '../handlers';
import { SLOW, startingWith, text } from '../testing/play';

import {
  at,
  CLI_PLUGIN,
  COMPOSITION,
  detailOf,
  FOLDER_ACTIONS,
  FOLDER_PLUGIN,
  MY_PLUGIN,
  OTHER_PLUGIN,
  recordReads,
} from './data';

const LED = detailOf(MY_PLUGIN);

/** The composition as the last version released it. */
const RELEASED = detailOf(MY_PLUGIN, {
  composition: {
    ...COMPOSITION,
    records: COMPOSITION.records
      .filter(({ draft }) => draft !== 'removed')
      .map((record) => ({ ...record, draft: null })),
  },
});

const EMPTY = detailOf(MY_PLUGIN, {
  composition: { ...COMPOSITION, records: [], servers: [] },
});

const lead = signedIn({ managePlugins: true });

const meta = preview.meta({
  title: 'Blocks/Library/Plugin record',
  render: at(LED),
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The page of a plugin at /library/{id}: the set of agents, skills and apps a team lead releases to colleagues. The lead sees the composition, the draft, the versions and the recipient; a recipient sees what the released version holds and the systems it asks for; a plugin shipped with the product adds its actions or its command-line program; an administrator opens a plugin from his section. A plugin that is not visible reads "not found", like any record.',
          'Keyboard and screen reader: h1 is the plugin’s name; h2 are "Contents", "Systems", "Versions", "Actions" and "Program", h3 the kinds of records. Composition, versions, actions and systems are lists with the action’s name in text. The answer of the program check is announced and focus stays on "Check again". The switch is named "Plugin “{name}”". A change of the release number is a status. Row actions are "Open: {name}", "Actions: {name}" and "Remove: {system}", of one height.',
          'Release and rollback: with nothing to release the button is unavailable (aria-disabled) and its reason describes it. Rolling back asks in an alert dialog with focus on "Cancel"; after a release focus lands on "Version {N} is active". A removed record stays in the composition, marked, until the next release, and can be restored.',
        ].join('\n\n'),
      },
    },
  },
  ...recordReads(LED, lead),
});

export const Lead = meta.story();

/** Every change is released: the release button waits for the next one. */
export const NothingToRelease = meta.story({
  tags: ['!autodocs'],
  render: at(RELEASED),
  ...recordReads(RELEASED, lead),
});

export const EmptyComposition = meta.story({
  tags: ['!autodocs'],
  render: at(EMPTY),
  ...recordReads(EMPTY, lead),
});

export const Recipient = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(OTHER_PLUGIN)),
  ...recordReads(detailOf(OTHER_PLUGIN)),
});

export const Shipped = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(FOLDER_PLUGIN)),
  ...recordReads(
    detailOf(FOLDER_PLUGIN),
    http.get('/api/plugin-actions', () => HttpResponse.json([FOLDER_ACTIONS])),
  ),
});

export const ShippedCliProgram = meta.story({
  tags: ['!autodocs'],
  render: at(detailOf(CLI_PLUGIN)),
  ...recordReads(detailOf(CLI_PLUGIN)),
});

export const RowMenu = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    const [first] = await screen.findAllByRole(
      'button',
      { name: startingWith(text('library.row.actions', { name: '' })) },
      SLOW,
    );

    await userEvent.click(first!);
  },
});

export const RollbackConfirmation = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    const [first] = await screen.findAllByRole('button', {
      name: startingWith(text('library.pluginPage.rollback', { version: '' })),
    });

    await userEvent.click(first!);
  },
});

export const SwitchRefused = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    LED,
    lead,
    http.get('/api/tracker/tasks', () => HttpResponse.json([])),
    http.put(`/api/library/${MY_PLUGIN.id}/enabled`, () =>
      apiError(500, 'INTERNAL', 'Database is unavailable'),
    ),
  ),
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole(
        'switch',
        { name: text('library.plugin.switch', { name: MY_PLUGIN.name }) },
        SLOW,
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
