import preview from '#.storybook/preview';
import { FileTextIcon } from 'lucide-react';

import { Button } from '@ui/elements/button';
import { DropdownMenu } from '@ui/elements/dropdown-menu';
import {
  CardGrid,
  GridCard,
  MenuTrigger,
  RecordCard,
  RecordCardSkeleton,
} from '@ui/features/library/record-card';
import { LoadingGroups, RecordGroup } from '@ui/features/library/record-group';

import { AGENT, LibraryParts, SHARED_AGENT } from './data';

const menu = (name: string, pending = false) => (
  <DropdownMenu>
    <MenuTrigger name={name} pending={pending} />
  </DropdownMenu>
);

const meta = preview.meta({
  title: 'Blocks/Library/Record card',
  component: RecordCard,
  args: {
    record: AGENT,
    href: '/library/1',
    showSource: true,
    menu: menu(AGENT.name),
    children: null,
  },
  decorators: [
    (Story) => (
      <LibraryParts width="max-w-240">
        <div className="@container">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The frame of the card grids: the grid, a group with its heading and count, the card of a record and the place of a card while the list loads. A click on the card’s background opens its page for mouse and touch; the keyboard has the name’s link. The heading of a group takes the focus when its last card is deleted. While the lists load a screen reader hears one status, the skeletons are hidden from it.',
      },
    },
  },
});

export const Group = meta.story({
  render: () => (
    <RecordGroup
      title="Mine"
      count={2}
      action={
        <Button variant="ghost" size="sm">
          New plugin
        </Button>
      }
    >
      <CardGrid>
        {[AGENT, SHARED_AGENT].map((record) => (
          <RecordCard
            key={record.id}
            record={record}
            href={`/library/${record.id}`}
            showSource
            menu={menu(record.name)}
          >
            {null}
          </RecordCard>
        ))}
      </CardGrid>
    </RecordGroup>
  ),
});

export const MenuPending = meta.story({
  args: { menu: menu(AGENT.name, true) },
  render: (args) => (
    <CardGrid>
      <RecordCard {...args} />
    </CardGrid>
  ),
});

export const OtherItem = meta.story({
  render: () => (
    <CardGrid>
      <GridCard
        Icon={FileTextIcon}
        href="/space/documents/1"
        name={<span className="text-ui font-medium">Payment review</span>}
        menu={menu('Payment review')}
      >
        <p className="text-muted-foreground text-caption">26 Dec, 14:32</p>
      </GridCard>
    </CardGrid>
  ),
});

export const Loading = meta.story({
  render: () => (
    <LoadingGroups
      label="Loading the library"
      titles={['Mine', 'Plugins', 'System']}
    />
  ),
});

export const Skeleton = meta.story({
  render: () => (
    <CardGrid>
      <RecordCardSkeleton />
    </CardGrid>
  ),
});
