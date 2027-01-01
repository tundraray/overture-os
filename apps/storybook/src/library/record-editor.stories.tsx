import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { agentContent, fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { choicesHandler } from '../testing/library-choices';
import { SLOW, text } from '../testing/play';

import {
  AGENT,
  button,
  detailOf,
  libraryHandler,
  MY_PLUGIN,
  PLUGIN_AGENT,
  recordReads,
} from './data';

const SAVED = detailOf(AGENT);

const LOST = detailOf(AGENT, {
  content: agentContent({
    servers: ['logs', 'billing'],
    model: 'anthropic/claude-opus-4-5',
  }),
});

const IN_PLUGIN = detailOf({
  ...PLUGIN_AGENT,
  id: fixtureId(52),
  mine: true,
  canEdit: true,
});

const saves = (answer: () => Response | Promise<Response>) =>
  http.put(`/api/library/${AGENT.id}`, answer);

type Play = {
  userEvent: {
    type: (element: Element, text: string) => Promise<void>;
    clear: (element: Element) => Promise<void>;
    click: (element: Element) => Promise<void>;
  };
};

const field = (name: string) => screen.findByRole('textbox', { name }, SLOW);

const edit = async ({ userEvent }: Play) => {
  await userEvent.type(
    await field(text('library.fields.description')),
    ' and tickets',
  );
};

const save = async (context: Play) => {
  await edit(context);

  await context.userEvent.click(
    await button(text('library.editor.panel.save')),
  );
};

const meta = preview.meta({
  title: 'Blocks/Library/Record editor',
  render: () => <WebShell path={`/library/${AGENT.id}`} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The form of one’s own agent or skill, and in the administrator panel of a system agent. A deep agent has no form: it is created and changed in words in the chat. The same editor changes a plugin’s record for its lead.',
          'Fields: name, description with its counter, instruction, the systems of the author’s own rights, "Skills", and under "More" the model, the maximum of steps and the agents it may start. A system the author lost stays first, ticked and marked; it can be unticked but not brought back. A model the author cannot use keeps its mark and shows a banner with a replacement. A hint under a field says the consequence, not the format.',
          'Saving: "Save", or "Create" on a new record, is unavailable (aria-disabled) until something changes. A failed check or refusal puts the focus on the first wrong field, a server refusal keeps what was typed. While saving, fields and buttons are unavailable and focus stays on "Save". After a save the next step takes the buttons’ place and gets the focus. A version conflict keeps the typed values and offers "Save my changes" or "Take the saved version". Leaving with changes asks first, and focus starts on "Stay". "Discard changes" returns the saved values at once and offers "Restore".',
          'Keyboard and screen reader: h1 is the name or "New agent". The systems are a fieldset "Systems", "not available to you" describes its checkbox; "More" is a button with aria-expanded; the counter is a description said only past the limit. The panel is the region "Saving" and "Saved" is announced politely; the conflict, the error and the banner are alerts, focus moves to the conflict and the error but not to the banner. Ctrl+S or Cmd+S saves while focus is inside the form; Enter in a multiline field breaks the line.',
        ].join('\n\n'),
      },
    },
  },
  ...recordReads(SAVED),
});

export const Clean = meta.story();

export const NewAgent = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/library/new/agent" />,
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler(), choicesHandler);
  },
});

export const Changed = meta.story({ tags: ['!autodocs'], play: edit });

export const More = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(await button(text('library.agentFields.advanced')));
  },
});

export const FieldErrors = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.clear(await field(text('library.fields.name')));
    await userEvent.clear(await field(text('library.fields.prompt')));
    await userEvent.click(await button(text('library.editor.panel.save')));
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    SAVED,
    saves(async () => {
      await delay('infinite');
      return HttpResponse.json(SAVED);
    }),
  ),
  play: save,
});

export const Saved = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    SAVED,
    saves(() => HttpResponse.json({ ...SAVED, version: 2 })),
  ),
  play: save,
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    SAVED,
    saves(() => apiError(500, 'INTERNAL', 'Database is unavailable')),
  ),
  play: save,
});

export const Conflict = meta.story({
  tags: ['!autodocs'],
  ...recordReads(
    SAVED,
    saves(() => apiError(409, 'RECORD_VERSION_CONFLICT', 'The record changed')),
  ),
  play: save,
});

export const LostSystemAndModel = meta.story({
  tags: ['!autodocs'],
  ...recordReads(LOST),
});

export const LeavingWithChanges = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await edit(context);
    await context.userEvent.click(await button(text('shell.sidebar.newChat')));
  },
});

export const InAPlugin = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={`/library/${IN_PLUGIN.id}`} />,
  ...recordReads(
    IN_PLUGIN,
    http.get(`/api/library/${MY_PLUGIN.id}`, () =>
      HttpResponse.json(detailOf(MY_PLUGIN)),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: edit,
});
