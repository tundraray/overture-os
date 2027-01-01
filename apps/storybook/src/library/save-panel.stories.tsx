import preview from '#.storybook/preview';

import { ConflictBlock, SavePanel } from '@ui/features/library/save-panel';

const meta = preview.meta({
  title: 'Blocks/Library/Save panel',
  component: SavePanel,
  args: {
    form: 'record',
    status: 'clean',
    isNew: false,
    scriptOpen: false,
    nextStep: null,
    onDiscard: () => undefined,
    nextStepRef: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component:
          'The panel that sticks to the bottom of the record editor: the state on the left, "Discard changes" and "Save" ("Create" for a new record) on the right, and after a save the next step in their place. The buttons stay in the Tab order while unavailable (aria-disabled). It is the region "Saving"; its height does not change with its state. A version conflict stands above it as an alert that takes the focus.',
      },
    },
  },
});

export const Clean = meta.story();

export const NewRecord = meta.story({
  args: { isNew: true, onCancel: () => undefined },
});

export const Changed = meta.story({ args: { status: 'changed' } });

export const Saving = meta.story({ args: { status: 'saving' } });

export const Saved = meta.story({
  args: {
    status: 'saved',
    nextStep: { label: 'Use in chat', run: () => undefined },
  },
});

export const ScriptUnderEdit = meta.story({
  args: { status: 'changed', scriptOpen: true },
});

export const Conflict = meta.story({
  render: () => (
    <ConflictBlock
      text="You saved changes in another window: Description, Instructions. What you typed stays here."
      canTakeSaved
      scriptOpen={false}
      onSaveMine={() => undefined}
      onTakeSaved={() => undefined}
    />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  args: {
    status: 'saved',
    nextStep: {
      label: 'To the plugin “a plugin with a very long name of the team”',
      run: () => undefined,
    },
  },
});
