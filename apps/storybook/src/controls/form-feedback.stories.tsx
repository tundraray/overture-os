import preview from '#.storybook/preview';

import { FormError, FormNote } from '@ui/elements/form-feedback';

const meta = preview.meta({
  title: 'Components/Forms/Form feedback',
  parameters: {
    docs: {
      description: {
        component:
          '`FormError` is the error of a whole form, above its actions: an alert that takes focus, again each time its text changes. An error of one field stands under the field instead. `FormNote` is a quiet remark that asks for nothing.',
      },
    },
  },
});

export const Failed = meta.story({
  render: () => (
    <FormError>Couldn't save: the directory did not answer.</FormError>
  ),
});

export const Note = meta.story({
  render: () => <FormNote>Changes apply at the next sign-in.</FormNote>,
});
