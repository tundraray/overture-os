import preview from '#.storybook/preview';

import { AdminForm } from '@ui/elements/admin-form';
import { FolderRow } from '@ui/elements/folder-row';

const meta = preview.meta({
  title: 'Components/Loading and errors/Toaster',
  parameters: {
    docs: {
      description: {
        component:
          'A short notice of what has happened, bottom right, above the save row of a page. It never holds the only copy of an error that needs an action, and never a secret. It is announced by its own live region and closed by "✕"; focus does not move to it by itself. One toaster stands in the app: a screen only sends the notice.',
      },
    },
  },
});

export const Success = meta.story({
  render: () => (
    <AdminForm
      variant="page"
      initialValues={{}}
      validate={() => ({})}
      onSubmit={() => Promise.resolve()}
      submitLabel="Save"
      logEvent="story: notice"
    >
      {() => null}
    </AdminForm>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
  },
});

export const Failure = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <FolderRow
      folder={null}
      choose={() => Promise.reject(new Error('The folder window failed'))}
      onChosen={() => undefined}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});
