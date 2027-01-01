import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { useRef, type ComponentProps } from 'react';
import { fn, screen } from 'storybook/test';

import { ProjectActions } from '@ui/features/projects/project-actions';
import { InShell } from '../environments';
import { uses } from '../handlers';
import { noPeopleHandler } from '../testing/people';
import { text } from '../testing/play';

import { PROJECT_VIEW } from './data';

const NAME = PROJECT_VIEW.name;

function Demo(props: Omit<ComponentProps<typeof ProjectActions>, 'menuRef'>) {
  const menuRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex min-h-80 items-start justify-end gap-2 p-4">
      <ProjectActions {...props} menuRef={menuRef} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Projects/Project actions',
  component: Demo,
  args: { id: PROJECT_VIEW.id, name: NAME, own: true, onRename: fn() },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The actions of a project in its header. Only the owner shares and renames; the marks of the sidebar are anyone's.

- "Share" opens the window of the circle of colleagues, which says what they will and will not see.
- The menu is named "Actions for project “name”". Below 768 px the sidebar is a shelf with nothing to mark, so a colleague has no menu.
- The menu's button takes focus back once the field of the new name closes.`,
      },
    },
  },
  ...uses(
    http.get(`/api/projects/${PROJECT_VIEW.id}`, () =>
      HttpResponse.json(PROJECT_VIEW),
    ),
    noPeopleHandler,
  ),
});

export const Owner = meta.story();

export const Colleague = meta.story({ args: { own: false } });

export const OwnerMenu = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('projects.actions', { name: NAME }),
      }),
    );
  },
});

export const Sharing = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: text('projects.share') }),
    );

    await screen.findByRole('dialog');
  },
});

export const NarrowOwner = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
