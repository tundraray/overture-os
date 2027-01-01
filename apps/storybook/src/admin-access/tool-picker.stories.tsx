import preview from '#.storybook/preview';
import { useState } from 'react';

import type { ToolMark } from '@overture-os/contracts';

import { FIRST_OPEN_GROUPS } from '@/features/admin/levels/tool-group';
import {
  PersonalToolPicker,
  ToolPicker,
} from '@/features/admin/levels/tool-picker';
import { text } from '../testing/play';

import { JIRA_TOOLS } from './data';

type DemoProps = { disabled: boolean };

function Demo({ disabled }: DemoProps) {
  const [openGroups, setOpenGroups] = useState(FIRST_OPEN_GROUPS);

  const [picked, setPicked] = useState<readonly string[]>([
    'create_issue',
    'list_issues',
    'old_search',
  ]);

  return (
    <ToolPicker
      server="jira"
      id="role-tools"
      tools={JIRA_TOOLS}
      picked={picked}
      savedPicked={['create_issue', 'list_issues', 'old_search']}
      onPickedChange={setPicked}
      openGroups={openGroups}
      onOpenGroupsChange={setOpenGroups}
      disabled={disabled}
    />
  );
}

/** A user's tools; the choice per tool is there only under a personal "Selected". */
function PersonalDemo({ selected }: { selected: boolean }) {
  const [openGroups, setOpenGroups] = useState(FIRST_OPEN_GROUPS);

  const saved: ToolMark[] = [
    { tool: 'create_issue', effect: 'allow' },
    { tool: 'update_issue', effect: 'deny' },
    { tool: 'old_search', effect: 'allow' },
  ];

  const [marks, setMarks] = useState<readonly ToolMark[]>(saved);
  return (
    <PersonalToolPicker
      server="jira"
      id="user-tools"
      tools={JIRA_TOOLS}
      accessOf={(tool) => {
        if (!tool.enabled) return { state: 'disabled', from: null };

        const effect = marks.find((mark) => mark.tool === tool.name)?.effect;
        if (selected && effect === 'deny') {
          return { state: 'denied', from: null };
        }

        return tool.readOnly || effect === 'allow'
          ? { state: 'available', from: 'SRE · personally' }
          : { state: 'none', from: null };
      }}
      marks={selected ? marks : null}
      savedMarks={saved}
      onMarksChange={setMarks}
      openGroups={openGroups}
      onOpenGroupsChange={setOpenGroups}
      disabled={false}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin servers/Tool picker',
  component: Demo,
  args: { disabled: false },
  parameters: {
    docs: {
      description: {
        component:
          'The tools under a row of the access editor, in the groups "Change" and "Read", with a search by title and technical name; a closed group with matches opens by itself and the counts keep counting the whole group. A role\'s tools are checkboxes, and the group\'s checkbox marks what the search shows. A tool off for everyone can still be checked: the mark acts once it is turned on. A checked tool the server no longer has stands under "Not on the server" and can be unchecked, and checked back until the save.',
      },
    },
  },
});

export const RoleTools = meta.story({});

export const Disabled = meta.story({ args: { disabled: true } });

export const NoMatches = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      canvas.getByRole('searchbox', { name: text('admin.levels.searchTool') }),
      'deploy',
    );
  },
});

export const UserSelected = meta.story({
  render: () => <PersonalDemo selected />,
});

export const UserByRoles = meta.story({
  tags: ['!autodocs'],
  render: () => <PersonalDemo selected={false} />,
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  render: () => <PersonalDemo selected />,
});
