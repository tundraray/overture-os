import preview from '#.storybook/preview';

import { FolderResultView } from '@ui/elements/folder-result-view';

const meta = preview.meta({
  title: 'Components/Tables and lists/Folder result view',
  component: FolderResultView,
  args: {
    result: {
      kind: 'found',
      lines: ['src/app.ts', 'src/cart.ts'],
      incomplete: false,
    },
  },
  parameters: {
    docs: {
      description: {
        component: `What an action on the project's folder returned, in the details of its call: found files, the text of a file, or how a program ended and what it printed.

- A change of a file adds nothing here: the call already shows it.
- A list or an output of which only a part is kept says so in one line.`,
      },
    },
  },
});

export const FoundFiles = meta.story();

export const NothingFound = meta.story({
  args: { result: { kind: 'found', lines: [], incomplete: false } },
});

export const IncompleteList = meta.story({
  args: { result: { kind: 'found', lines: ['src/app.ts'], incomplete: true } },
});

export const FileText = meta.story({
  args: { result: { kind: 'text', text: 'export const total = 42;\n' } },
});

export const FailedProgram = meta.story({
  args: {
    result: {
      kind: 'program',
      exitCode: 1,
      output: 'Error: cannot find module "./cart"',
      cut: true,
    },
  },
});
