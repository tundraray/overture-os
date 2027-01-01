import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { fixtureId } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { AppPreview } from '@ui/features/apps/app-preview';
import type { OpenPlugin } from '@ui/features/apps/plugin-calls';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import {
  APP,
  appRecord,
  code,
  codeFailed,
  lines,
  records,
  Screen,
} from './data';

const FILTERS = lines(
  'root = App("Controls", [service, search])',
  '$service = null',
  '$text = ""',
  'service = Select("Service", $service, null, false, ["payments", "search"])',
  'search = TextField("Search", $text)',
);

/** A field of every kind, then the form’s button. */
const FORM = lines(
  'root = App("Controls", [add])',
  '$title = ""',
  '$details = ""',
  '$count = 0',
  '$day = ""',
  '$service = null',
  '$urgent = false',
  'save = Mutation("store_create", {collection: "reviews", data: {title: $title}})',
  'add = Form([TextField("Summary", $title, "What happened", true), TextField("Details", $details, null, false, null, null, null, true), NumberField("Errors", $count), DateField("Day", $day), Select("Service", $service, null, false, ["payments", "search"]), Checkbox("Urgent", $urgent)], Button("Add", Action([@Run(save)])), "New review")',
);

const RUN = lines(
  'root = App("Controls", [recount])',
  'run = Mutation("recount", {})',
  'recount = Button("Recount", Action([@Run(run)]))',
);

const CHAT = lines(
  'root = App("Controls", [ask])',
  'ask = Button("Create an incident note", Action([@ToAssistant("Write a note about the incident", {service: "payments"})]))',
);

const plugin = (threadId?: string): OpenPlugin => ({
  actions: {
    pluginId: fixtureId(31),
    key: 'project_folder',
    name: 'Project folder',
    enabled: true,
    appId: APP,
    tab: true,
    actions: [],
  },
  place: threadId === undefined ? {} : { threadId },
  projectId: null,
});

const meta = preview.meta({
  title: 'Blocks/Generated apps/App control',
  component: Screen,
  args: { record: appRecord(FORM) },
  parameters: {
    docs: {
      description: {
        component: [
          'What a user works with in an app: a filter, a form, a button, a check mark in a row and a button to the conversation. A filter changes which data the blocks show; a form, a button and a mark change the records of the app’s own store; a button to the conversation writes a message there. No control changes an external system: that goes as a message to the conversation and a confirmation card. The button of a plugin’s tab runs the plugin’s action at once. A question card, unlike a form, answers the agent and waits above the message field; a form of an app writes at once, stays on screen and has no save bar and no guard of unsaved input.',
          '**Text.** Labels, options and titles are the program’s own and are not translated; the platform writes only “All”, “Delete”, the question of deletion, errors and announcements. A button that removes a record is always “Delete”. A button to the conversation carries its icon, so it is told from one that changes a record.',
          '**Behaviour.** A choice acts at once, search 300 ms after the last character or on Enter. A saved form is cleared and the focus goes to its first field. A failure keeps what was entered; the next press takes the error line away. A button to the conversation runs its other steps first and sends only when they succeeded; from the app’s page it starts a new conversation.',
          '**Keyboard and names.** A filter is a field named by its label, search is a `searchbox`. A form is a `form` named by its title and Enter in a one-line field sends it. A row’s mark is a `checkbox` named by the record; a row button is “{label}: {record}”, deletion is “Delete “{record}””. The question of deletion is an `alertdialog`: “Cancel” and Esc return the focus to the button.',
          '**Announcements.** A form error and “Not done” are an `alert`. A button to the conversation is described as sending a message, keeps the focus while it is on screen, and announces politely that it was sent. “Saved” and “Deleted” are announced politely once. A plugin’s action announces “Done” politely once; without a conversation the button stays in place with `aria-disabled`, takes focus, does nothing and is described by “Start a chat first”.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...records(), code('recount', null));
  },
});

export const Form = meta.story();

export const Filters = meta.story({
  args: { record: appRecord(FILTERS) },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(`/api/apps/${APP}/collections/reviews`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: /Summary/ }),
      'Slow search',
    );

    await userEvent.click(canvas.getByRole('button', { name: 'Add' }));
  },
});

export const NotSaved = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(`/api/apps/${APP}/collections/reviews`, () =>
        apiError(400, 'VALIDATION_FAILED', 'Invalid'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole('textbox', { name: /Summary/ }),
      'Slow search',
    );

    await userEvent.click(canvas.getByRole('button', { name: 'Add' }));
  },
});

export const FunctionNotDone = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(RUN) },
  beforeEach: ({ msw }) => {
    msw.use(codeFailed('recount', 'exception', 'x is undefined'));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Recount' }),
    );
  },
});

export const ButtonRunning = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(RUN) },
  beforeEach: ({ msw }) => {
    msw.use(code('recount', 'never'));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Recount' }),
    );
  },
});

export const ToConversation = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(CHAT) },
});

export const SendRefused = meta.story({
  tags: ['!autodocs'],
  args: {
    record: appRecord(CHAT),
    toChat: fn(() => Promise.reject(new Error('refused'))),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /Create an incident note/ }),
    );
  },
});

export const PluginActionWithoutChat = meta.story({
  tags: ['!autodocs'],
  args: { record: appRecord(RUN), plugin: plugin() },
});

/** In the preview of a program being written the controls are disabled. */
export const DisabledInPreview = meta.story({
  render: () => (
    <ShellServicesProvider>
      <div className="max-w-3xl">
        <AppPreview source={{ program: FORM }} />
      </div>
    </ShellServicesProvider>
  ),
});

export const Narrow = meta.story({
  args: { record: appRecord(FILTERS) },
  globals: { viewport: { value: 'mobile2' } },
});
