import preview from '#.storybook/preview';

import { LINK_CLASS } from '@ui/lib';
import { ShellLink } from '@ui/shared/shell-link';

const meta = preview.meta({
  title: 'Blocks/Answer content/Shell link',
  component: ShellLink,
  args: {
    href: '/library',
    className: LINK_CLASS,
    children: 'Open the library',
  },
  parameters: {
    docs: {
      description: {
        component:
          'The app\'s link that respects unsaved changes: with nothing to save it is a plain link; otherwise it asks and goes only on "Leave without saving". Every link visible beside an editor is this one. In the side conversation\'s tab a link to a conversation opens there.',
      },
    },
  },
});

export const Link = meta.story();
