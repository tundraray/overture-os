import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { ShellHeader } from '@ui/elements/sidebar';
import { StateBadge } from '@ui/elements/state-badge';
import {
  PageHeader,
  PageHeaderSlot,
  PageHeaderSlotProvider,
} from '@ui/shared/page-header';
import { ANNA } from '../testing/people';

const meta = preview.meta({
  title: 'Components/Page layout/Page header',
  component: PageHeader,
  args: { title: 'Projects', children: <Button size="sm">Create</Button> },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `A screen's title and actions, drawn into the header of the shell. Every screen but a conversation has one; the column below has no title of its own.

- The title is the section's name on a list and the record's name on its page; parents stand before it as links.
- The title also names the window's tab: "{title} — {parents} — {area} — Overture OS".
- Below 768 px the parents are hidden and the actions take a second line, unless they are small enough to stay.
- The title is the \`h1\` of the page and takes focus when nothing else on the screen can, such as after the last row left.
- Where the title stands on the window's tab, the header keeps it for screen readers only.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <PageHeaderSlotProvider>
        <ShellHeader>
          <PageHeaderSlot />
        </ShellHeader>
        <Story />
      </PageHeaderSlotProvider>
    ),
  ],
});

export const WithAction = meta.story();

export const RecordWithParents = meta.story({
  args: {
    title: ANNA.name,
    parents: [{ title: 'Users', href: '/admin/users' }],
    area: 'Admin panel',
    badge: <StateBadge state="ok">Enabled</StateBadge>,
    children: (
      <Button size="sm" variant="outline">
        Disable
      </Button>
    ),
  },
});

export const Loading = meta.story({
  args: { title: 'Users', loading: true, children: undefined },
});

export const LongTitleOnNarrowScreen = meta.story({
  args: {
    title:
      'Review of the checkout outage of the third week of November and what follows',
    children: (
      <>
        <Button size="sm" variant="outline">
          Share
        </Button>
        <Button size="sm">Publish</Button>
      </>
    ),
  },
  globals: { viewport: { value: 'mobile2' } },
});
