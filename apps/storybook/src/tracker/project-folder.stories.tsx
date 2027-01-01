import preview from '#.storybook/preview';

import { ProjectFolder } from '@ui/features/projects/project-folder';
import { projectsOnComputer } from '@ui/testing/computer';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { PROJECT_VIEW } from './data';

const meta = preview.meta({
  title: 'Blocks/Projects/Project folder',
  component: ProjectFolder,
  args: { projectId: PROJECT_VIEW.id, computer: projectsOnComputer() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-md p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The user’s folder of the project on this computer, on the page of the project in the Desktop app only. It is chosen in the system’s window and kept at once; colleagues have folders of their own.',
      },
    },
  },
});

export const Chosen = meta.story();

export const NotChosen = meta.story({
  args: { computer: projectsOnComputer({ folder: null }) },
});

export const Unreadable = meta.story({
  args: {
    computer: {
      ...projectsOnComputer(),
      read: () => Promise.reject(new Error('The disk is not there')),
    },
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
