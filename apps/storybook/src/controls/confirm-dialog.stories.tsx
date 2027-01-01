import preview from '#.storybook/preview';
import { http } from 'msw';
import { useState, type ReactNode } from 'react';

import { ConfirmDialog as WebConfirmDialog } from '@/components/confirm-dialog';
import { adminApi } from '@/features/admin/admin-api';
import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { ConfirmDialog } from '@ui/elements/confirm-dialog';
import { FormError } from '@ui/elements/form-feedback';

type DemoProps = {
  onConfirm?: () => Promise<void>;
  address?: string;
  confirmVariant?: 'destructive' | 'default';
  children?: ReactNode;
};

function Demo({ onConfirm, ...props }: DemoProps) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Delete role
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={'Delete the role "Sales"?'}
        body="Its members lose the rights it gave."
        confirmLabel="Delete"
        onConfirm={onConfirm ?? (() => Promise.resolve())}
        renderError={() => (
          <FormError>Couldn't delete: the role is in use.</FormError>
        )}
        {...props}
      />
    </>
  );
}

/** The confirmation of Web: it words a refusal of the server itself. */
function WebDemo() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Delete role
      </Button>
      <WebConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={'Delete the role "Sales"?'}
        body="Its members lose the rights it gave."
        confirmLabel="Delete"
        logEvent="story: role delete"
        onConfirm={async () => {
          await adminApi.appearance.save({ theme: 'nord' });
        }}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Components/Dialogs/Confirm dialog',
  parameters: {
    docs: {
      story: { inline: false, height: '320px' },
      description: {
        component:
          'The one confirmation of an action that destroys, grants rights or leaves the app. The title asks about the thing by name, the body says what will happen, the button names the action. Focus starts on "Cancel". While the request runs both buttons are unavailable and Esc closes nothing; a refusal keeps the dialog open with the reason as an alert. After a cancel focus returns to what opened it; after a confirmed removal of that control it goes to the title of the page. `confirmVariant="default"` is for an action that destroys nothing.',
      },
    },
  },
});

export const Destructive = meta.story({
  render: () => <Demo />,
});

export const Harmless = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <Demo
      confirmVariant="default"
      address="https://charts.example.com/view?dataset=orders&period=2026-11"
    />
  ),
});

export const Running = meta.story({
  tags: ['!autodocs'],
  render: () => <Demo onConfirm={() => new Promise<void>(() => undefined)} />,
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
  },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put('/api/admin/appearance/settings', () =>
        apiError(409, 'IN_USE', 'The role is in use'),
      ),
    );
  },
  render: () => <WebDemo />,
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <Demo />,
});
