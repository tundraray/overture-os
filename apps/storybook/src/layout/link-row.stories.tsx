import preview from '#.storybook/preview';

import {
  ButtonRow,
  LinkRow,
  LinkRowsSkeleton,
  PlainRow,
} from '@ui/shared/link-row';

const text = (title: string, detail: string) => (
  <>
    <span className="truncate text-ui">{title}</span>
    <span className="truncate text-caption text-muted-foreground">
      {detail}
    </span>
  </>
);

const meta = preview.meta({
  title: 'Components/Tables and lists/Link row',
  component: LinkRow,
  args: {
    href: '/library',
    children: text('Weekly digest', 'Changed yesterday'),
  },
  parameters: {
    docs: {
      description: {
        component: `A row of a list that leads to its record. The whole row is the target.

- A link row when the record has its own address, a button row when it opens in place, a plain row when there is nothing to open.
- A link asks before it leaves unsaved changes.`,
      },
    },
  },
});

export const Rows = meta.story({
  render: (args) => (
    <ul className="w-96">
      <LinkRow {...args} />
      <ButtonRow onClick={() => undefined}>
        {text('Release checklist', 'Opens beside the list')}
      </ButtonRow>
      <PlainRow>{text('Removed record', 'Nothing to open')}</PlainRow>
    </ul>
  ),
});

export const LongText = meta.story({
  args: {
    children: text(
      'Weekly digest of the incidents, the releases and the open questions of the reliability team',
      'Changed yesterday by Anna Smith, who also shared it with the on-call engineers',
    ),
  },
  render: (args) => (
    <ul className="w-72">
      <LinkRow {...args} />
    </ul>
  ),
});

export const Loading = meta.story({
  render: () => (
    <div className="w-96">
      <LinkRowsSkeleton />
    </div>
  ),
});
