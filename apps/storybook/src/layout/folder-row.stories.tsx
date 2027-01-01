import preview from '#.storybook/preview';
import { useState, type ComponentProps } from 'react';

import { FolderName, FolderRow } from '@ui/elements/folder-row';

const PATH = 'C:\\Users\\anna\\work\\reports\\checkout';

function Folder({ folder, choose }: ComponentProps<typeof FolderRow>) {
  const [chosen, setChosen] = useState(folder);
  return (
    <div className="w-96">
      <FolderRow folder={chosen} choose={choose} onChosen={setChosen} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Tables and lists/Folder row',
  component: Folder,
  args: {
    folder: PATH,
    choose: () => Promise.resolve('D:\\projects\\billing'),
    onChosen: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component: `A folder on this computer and the button that opens the system's window to choose it. Only the Desktop app has one.

- A long path is cut in the middle, so its last folder stays; the path takes focus and its tooltip has the whole of it.
- While the window is open the button cannot be pressed but keeps focus.
- A choice that failed is told in a toast.`,
      },
    },
  },
});

export const Chosen = meta.story();

export const NotChosen = meta.story({ args: { folder: null } });

export const LongPath = meta.story({
  args: {
    folder:
      '/home/anna/work/company/reliability/incident-reviews/2026/november/checkout-service',
  },
});

export const Choosing = meta.story({
  args: { folder: null, choose: () => new Promise<null>(() => undefined) },
  play: ({ canvasElement }) => {
    canvasElement.querySelector('button')?.click();
  },
});

export const NameOnly = meta.story({
  render: () => (
    <div className="flex w-64">
      <FolderName path={PATH} />
    </div>
  ),
});
