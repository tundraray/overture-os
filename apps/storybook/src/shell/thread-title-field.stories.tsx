import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { ThreadTitleField } from '@ui/elements/thread-title-field';

const meta = preview.meta({
  title: 'Blocks/Chat header/Thread title field',
  component: ThreadTitleField,
  args: {
    label: 'Conversation title',
    initialTitle: 'Payment errors after the release',
    onSave: fn(),
    onCancel: fn(),
  },
  decorators: [
    (Story) => (
      <div className="w-72 bg-sidebar p-2">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `Renaming in place: the field takes the row's place with the title selected.

- Enter saves the trimmed title, Esc cancels and does not close the drawer around the list. Leaving the field saves a changed, non-empty title.
- Enter on an empty value keeps the field with the error under it, tied to it by its description.
- For something not created yet (a new section) Enter saves the offered name as it is, and leaving the field creates nothing.
- Global shortcuts do not fire while the field has focus.`,
      },
    },
  },
});

export const Renaming = meta.story();

export const EmptyName = meta.story({
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByRole('textbox');
    await userEvent.clear(field);
    await userEvent.type(field, '{Enter}');
  },
});

export const NewSection = meta.story({
  args: {
    label: 'Section name',
    initialTitle: 'New section',
    creating: true,
    requiredText: 'Enter a name',
  },
});
