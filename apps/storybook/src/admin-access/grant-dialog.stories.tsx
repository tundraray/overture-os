import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { useState } from 'react';
import { expect, screen, waitFor } from 'storybook/test';

import type { GrantEffect } from '@overture-os/contracts';

import { GrantDialog } from '@/features/admin/grants/grant-dialog';
import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { CATALOG, GRANTS, SRE_ID } from './data';

function Demo({ effect }: { effect: GrantEffect }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {effect === 'allow' ? 'Allow a model' : 'Deny a model'}
      </Button>
      <GrantDialog
        open={open}
        onOpenChange={setOpen}
        holder={{ kind: 'role', id: SRE_ID }}
        effect={effect}
        grants={GRANTS}
        onSaved={() => setOpen(false)}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Grant dialog',
  component: Demo,
  args: { effect: 'allow' },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'One dialog for a role\'s permission, a personal one and a personal block. A model the holder already has stays in the list, marked "already given" and unavailable. Only a permission has a quota; an empty field means none.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/models', () => HttpResponse.json(CATALOG)));
  },
});

export const Allow = meta.story();

export const Deny = meta.story({
  tags: ['!autodocs'],
  args: { effect: 'deny' },
});

export const ModelList = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    const model = await screen.findByRole('combobox');
    await waitFor(() => expect(model).toBeEnabled());
    await userEvent.click(model);
  },
});

export const ModelsLoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/models', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const ModelsLoading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/models', () => delay('infinite')));
  },
});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.grants.dialog.allow'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
