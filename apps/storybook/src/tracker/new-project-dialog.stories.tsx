import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { useState, type ComponentProps } from 'react';
import { fn, screen } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { NewProjectDialog } from '@ui/features/projects/new-project-dialog';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';
import { text } from '../testing/play';

function Demo({
  initiallyOpen = true,
  onCreated,
}: Pick<ComponentProps<typeof NewProjectDialog>, 'onCreated'> & {
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <Button variant="outline" className="m-4" onClick={() => setOpen(true)}>
        New project
      </Button>
      <NewProjectDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={onCreated}
      />
    </>
  );
}

const submit = async ({
  userEvent,
}: {
  userEvent: {
    type: (element: Element, text: string) => Promise<void>;
    click: (element: Element) => Promise<void>;
  };
}) => {
  await userEvent.type(
    await screen.findByRole('textbox', { name: text('projects.new.name') }),
    'Checkout reliability',
  );

  await userEvent.click(
    screen.getByRole('button', { name: text('projects.new.create') }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Projects/New project dialog',
  component: Demo,
  args: { onCreated: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A new project takes one name. Every opening starts empty; "Create" is unavailable without a name. A refusal keeps the name, stands under the field and returns focus to it. On a narrow screen the window takes the whole of it.',
      },
    },
  },
});

export const Closed = meta.story({ args: { initiallyOpen: false } });

export const Open = meta.story({ tags: ['!autodocs'] });

export const Creating = meta.story({
  tags: ['!autodocs'],
  ...uses(http.post('/api/projects', () => delay('infinite'))),
  play: submit,
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.post('/api/projects', () =>
      apiError(500, 'INTERNAL', 'Database is down'),
    ),
  ),
  play: submit,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
