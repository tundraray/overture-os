import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { INSTRUCTIONS_MAX_LENGTH } from '@overture-os/contracts';

import { InstructionsSection } from '@/features/admin/instructions-section';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

const instructions = '/api/admin/instructions';

const TEXT =
  'File tickets in the OPS project.\nThe "cashier" service is called payments in the logs.';

const reads = (text: string) =>
  http.get(instructions, () =>
    HttpResponse.json({ text, updatedAt: '2026-12-01T10:00:00.000Z' }),
  );

const saves = http.put(instructions, async ({ request }) => {
  const body = (await request.json()) as { text: string };
  return HttpResponse.json({
    text: body.text,
    updatedAt: '2026-12-31T10:00:00.000Z',
  });
});

const field = () =>
  screen.findByRole(
    'textbox',
    { name: text('admin.section.instructions') },
    { timeout: 10_000 },
  );

type Played = {
  userEvent: {
    type: (element: Element, text: string) => Promise<void>;
    clear: (element: Element) => Promise<void>;
    click: (element: Element) => Promise<void>;
  };
};

const edit = async ({ userEvent }: Played) => {
  await userEvent.type(await field(), ' Ask before closing a ticket.');
};

const editAndSave = async (context: Played) => {
  await edit(context);

  await context.userEvent.click(
    screen.getByRole('button', { name: text('common.instructionField.save') }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/Instruction field',
  component: InstructionsSection,
  render: () => <WebShell path="/admin/instructions" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `One long text that agents receive, with a counter of the characters left up to the limit. It stands in two places: the organization's instruction in the panel, shown here, and the body of the personal instruction card, shown with the waiting cards. The text of a notepad document is edited in the block editor instead.

**Text**
- The text is kept as typed, spaces and line breaks included.
- The counter is "{N} characters left", past the limit "{N} characters over the limit".

**Organization instruction**
- A warning says that every user can get the text through their agent. It does not block saving.
- No field until the text is read: an empty field would look like an empty instruction.
- Input is never cut. "Save" past the limit sets the field's error and focus stays in the field; nothing is sent.
- "Save" stays focusable but does nothing while the field equals the saved text. Erasing a saved text is a change: saving it clears the instruction.
- "Discard changes" returns the saved text at once.
- After a save "Saved" stands for a few seconds, focus is on "Save", and there is no toast.
- A refusal of the server stands above the save row and takes focus; the typed text stays.
- With unsaved changes a link, "Back" and closing the tab ask first.

**In the card**
- Only the field and the counter; the card gives the title, the buttons and the saving.
- While the card waits, the text is shown as typed, without cutting. "Edit" puts it into the field and focus there.
- "Save with edits" past the limit sets the field's error and focus; nothing is sent.
- Enter is a new line, only the button saves, and Esc is "Cancel".

**Accessibility**
- In the panel the section has an "h2" that names the field; the explanation and the counter describe it.
- The counter is announced only when the limit is crossed, either way. "Saved" is announced politely.
- A field error marks the field invalid and describes it; a refusal is an alert.
- Enter is a new line. Ctrl+S and Cmd+S save while the field has focus.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), reads(TEXT), saves);
  },
});

export const Saved = meta.story({
  play: async () => {
    await field();
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(reads(''));
  },
  play: async () => {
    await field();
  },
});

export const Changed = meta.story({
  tags: ['!autodocs'],
  play: edit,
});

export const OverLimit = meta.story({
  tags: ['!autodocs'],
  // Pasted: the server never holds a text past the limit.
  play: async ({ userEvent }) => {
    await userEvent.clear(await field());
    await userEvent.paste('x'.repeat(INSTRUCTIONS_MAX_LENGTH + 12));

    await userEvent.click(
      screen.getByRole('button', {
        name: text('common.instructionField.save'),
      }),
    );
  },
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.put(instructions, () => delay('infinite')));
  },
  play: editAndSave,
});

export const JustSaved = meta.story({
  tags: ['!autodocs'],
  play: editAndSave,
});

export const Cleared = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.clear(await field());

    await userEvent.click(
      screen.getByRole('button', {
        name: text('common.instructionField.save'),
      }),
    );
  },
});

export const SaveRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put(instructions, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
  play: editAndSave,
});

/** The narrow header's "New chat" leaves the panel. */
export const LeavingNarrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: async (context) => {
    await edit(context);

    await context.userEvent.click(
      screen.getByRole('button', { name: text('shell.sidebar.newChat') }),
    );

    await screen.findByRole('alertdialog');
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(instructions, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(instructions, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: edit,
});
