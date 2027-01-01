import preview from '#.storybook/preview';

import { SectionHeader } from '@ui/elements/section-header';

const meta = preview.meta({
  title: 'Components/Page layout/Section header',
  component: SectionHeader,
  args: {
    section: { id: 's1', name: 'Incidents' },
    headingId: 'section-s1',
    first: false,
    last: false,
    onRename: () => Promise.resolve(true),
    onMove: () => Promise.resolve(true),
    onRequestDelete: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component: `The name of a section of the history with its "⋯" menu: rename, move up, move down, delete.

- "Move up" is not offered on the first section, "Move down" not on the last.
- Rename turns the name into a field; an empty name is refused with a reason.
- The name is an \`h2\` that labels the section's list. The menu button is named "Actions for {name}".
- Focus returns to "⋯" after the field closes and after a move.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="w-72 bg-sidebar p-2">
        <Story />
      </div>
    ),
  ],
});

export const Middle = meta.story();

export const First = meta.story({ args: { first: true } });

export const LongName = meta.story({
  args: {
    section: {
      id: 's2',
      name: 'Everything about the checkout service and its releases',
    },
  },
});
