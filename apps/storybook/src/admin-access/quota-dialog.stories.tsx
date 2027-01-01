import preview from '#.storybook/preview';
import { useState } from 'react';
import { screen } from 'storybook/test';

import type { Grant } from '@overture-os/contracts';

import { QuotaDialog } from '@/features/admin/grants/quota-dialog';
import { Button } from '@ui/elements/button';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { GRANTS } from './data';

function Demo({ grant }: { grant: Grant }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Change quota
      </Button>
      <QuotaDialog
        open={open}
        onOpenChange={setOpen}
        grant={grant}
        onSaved={() => setOpen(false)}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Quota dialog',
  component: Demo,
  args: { grant: GRANTS[0]! },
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
          "Changes the monthly quota of a permitted model; the model is named under the title. The amount is shown with the language's decimal mark and no grouping; an empty field removes the quota.",
      },
    },
  },
});

export const WithQuota = meta.story();

export const NoQuota = meta.story({
  tags: ['!autodocs'],
  args: { grant: GRANTS[1]! },
});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    const field = await screen.findByRole('textbox');
    await userEvent.clear(field);
    await userEvent.type(field, 'ten');

    await userEvent.click(
      screen.getByRole('button', { name: text('admin.grants.quota.submit') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
