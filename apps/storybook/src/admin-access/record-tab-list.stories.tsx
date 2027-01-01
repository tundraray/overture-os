import preview from '#.storybook/preview';

import { adminRecordTabPath } from '@overture-os/client';

import { RecordTabList } from '@/features/admin/record-tab-list';
import { Tabs } from '@ui/elements/tabs';

import { SRE_ID } from './data';

type Tab = 'tools' | 'models' | 'rights' | 'members';

const LABELS: Record<Tab, string> = {
  tools: 'Tools',
  models: 'Models',
  rights: 'Permissions',
  members: 'Members',
};

function Demo({ changedTab }: { changedTab: Tab | null }) {
  return (
    <Tabs value="models">
      <RecordTabList<Tab>
        tabs={['tools', 'models', 'rights', 'members']}
        label={(tab) => LABELS[tab]}
        href={(tab) => adminRecordTabPath('roles', SRE_ID, tab)}
        changedTab={changedTab}
      />
    </Tabs>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin panel/Record tab list',
  component: Demo,
  args: { changedTab: null },
  parameters: {
    docs: {
      description: {
        component:
          'The tabs of a record page; each is a link to its own address, so switching keeps the unsaved changes of the page and asks nothing. A tab whose changes are not saved has a dot, which a screen reader hears as "has unsaved changes". At a narrow width the strip scrolls sideways from the first tab.',
      },
    },
  },
});

export const Default = meta.story({});

export const UnsavedTab = meta.story({ args: { changedTab: 'tools' } });

export const Narrow = meta.story({
  args: { changedTab: 'tools' },
  globals: { viewport: { value: 'mobile2' } },
});
