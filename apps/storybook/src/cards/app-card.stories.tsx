import preview from '#.storybook/preview';
import { useEffect, type ReactNode } from 'react';
import { fn } from 'storybook/test';

import type { AppBuildData } from '@overture-os/client';
import { fixtureId } from '@overture-os/contracts/testing';

import { AppCard } from '@ui/features/apps/app-card';
import { useShellServices } from '@ui/lib/shell';
import { InShell } from '../environments';

const APP = fixtureId(21);

const PROGRAM = [
  'root = App("Release checklist", [list, add])',
  'tasks = Query("store_list", {collection: "tasks"})',
  'list = RecordList("tasks", tasks, ["title"], "done")',
  '$title = ""',
  'save = Mutation("store_create", {collection: "tasks", data: {title: $title}})',
  'add = Form([TextField("Title", $title)], Button("Add", Action([@Run(save), @Run(tasks)])))',
].join('\n');

const BUILD: AppBuildData = {
  appId: null,
  name: 'Release checklist',
  stage: 'building',
  saved: null,
  preview: { program: PROGRAM },
};

const settled = (
  overrides: Partial<AppBuildData> & Pick<AppBuildData, 'stage'>,
): AppBuildData => ({ ...BUILD, preview: null, ...overrides });

/** Reads the library list, which the screen around a card does in the product. */
function LibraryRead({ children }: { children: ReactNode }) {
  const { libraryIndex } = useShellServices();
  useEffect(() => void libraryIndex.refresh(), [libraryIndex]);
  return children;
}

const meta = preview.meta({
  title: 'Blocks/Chat cards/App card',
  component: AppCard,
  args: { data: BUILD, onOpen: fn() },
  render: (args) => (
    <InShell>
      <div className="max-w-3xl">
        <AppCard {...args} />
      </div>
    </InShell>
  ),
  parameters: {
    docs: {
      description: {
        component:
          'The app the chat builds, on the first build call of a turn: its name and the stage of the build. While the program is written its preview stands under the line; no query or action of it runs. There is no “Open” before the app exists; after a failed or stopped change it opens the version that was saved before.',
      },
    },
  },
});

export const Building = meta.story({ args: { onOpen: null } });

export const Fixing = meta.story({
  args: { data: { ...BUILD, stage: 'fixing' }, onOpen: null },
});

export const Saved = meta.story({
  args: {
    data: settled({
      appId: APP,
      stage: 'saved',
      saved: { version: 1, edited: false },
    }),
  },
});

export const Changed = meta.story({
  args: {
    data: settled({
      appId: APP,
      stage: 'saved',
      saved: { version: 3, edited: true },
    }),
  },
});

export const ChangeNotSaved = meta.story({
  args: {
    data: settled({
      appId: APP,
      stage: 'not_saved',
      saved: { version: 2, edited: true },
    }),
  },
});

export const ChangeStopped = meta.story({
  args: {
    data: settled({
      appId: APP,
      stage: 'stopped',
      saved: { version: 2, edited: true },
    }),
  },
});

export const NotBuilt = meta.story({
  args: { data: settled({ stage: 'not_saved' }), onOpen: null },
});

export const BuildStopped = meta.story({
  args: { data: settled({ stage: 'stopped', name: null }), onOpen: null },
});

/** The app was deleted, or is no longer shared with the reader. */
export const Unavailable = meta.story({
  args: Saved.input.args,
  render: (args) => (
    <InShell>
      <LibraryRead>
        <div className="max-w-3xl">
          <AppCard {...args} />
        </div>
      </LibraryRead>
    </InShell>
  ),
});

export const Narrow = meta.story({
  args: Saved.input.args,
  globals: { viewport: { value: 'mobile2' } },
});
