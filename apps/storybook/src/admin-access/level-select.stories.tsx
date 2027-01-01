import preview from '#.storybook/preview';
import { useState } from 'react';
import { screen } from 'storybook/test';

import type { UserLevel } from '@overture-os/contracts';

import {
  FilterRadios,
  LevelSelect,
  LevelTotal,
  ServerName,
  ToolsToggle,
  type LevelFilter,
} from '@/features/admin/levels/level-select';

type DemoProps = {
  variant: 'role' | 'personal';
  canPick: boolean;
  disabled: boolean;
};

function Demo({ variant, canPick, disabled }: DemoProps) {
  const [value, setValue] = useState<UserLevel>('read');
  const levels: UserLevel[] = ['none', 'read', 'all', 'pick'];
  return (
    <div className="w-52">
      <LevelSelect
        label="Access: jira"
        variant={variant}
        levels={variant === 'personal' ? [...levels, 'denied'] : levels}
        value={value}
        onChange={setValue}
        canPick={canPick}
        disabled={disabled}
      />
    </div>
  );
}

/** The other parts of a row: the server's name, the total, the filter and the button of the tools. */
function RowParts() {
  const [filter, setFilter] = useState<LevelFilter>('all');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-3">
      <ServerName name="jira" status="enabled" changed />
      <ServerName name="notion" status="disabled" />
      <ServerName name="linear" status="awaiting_admin_account" />
      <LevelTotal gives={{ n: 6, total: 32 }} />
      <LevelTotal gives={null} />
      <FilterRadios value={filter} onChange={setFilter} disabled={false} />
      <ToolsToggle
        server="jira"
        expanded={open}
        controls="jira-tools"
        onToggle={() => setOpen(!open)}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin servers/Level select',
  component: Demo,
  args: { variant: 'role', canPick: true, disabled: false },
  parameters: {
    docs: {
      description: {
        component:
          'The choice of a level in a row of the access editor: each item is the level and a phrase of what it gives. A user\'s own level also has "Denied". "Selected" is unavailable, with the reason as its phrase, while the server has not given its tool list.',
      },
    },
  },
});

const open = async ({
  userEvent,
}: {
  userEvent: { click: (element: Element) => Promise<void> };
}) => {
  await userEvent.click(await screen.findByRole('combobox'));
};

export const RoleLevels = meta.story({ tags: ['!autodocs'], play: open });

export const PersonalLevels = meta.story({
  tags: ['!autodocs'],
  args: { variant: 'personal' },
  play: open,
});

export const NoToolList = meta.story({
  tags: ['!autodocs'],
  args: { canPick: false },
  play: open,
});

export const Disabled = meta.story({ args: { disabled: true } });

export const PartsOfARow = meta.story({ render: () => <RowParts /> });
