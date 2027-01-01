import preview from '#.storybook/preview';
import { useState } from 'react';

import { ToolGroupBlock } from '@/features/admin/levels/tool-group';
import { Checkbox } from '@ui/elements/checkbox';

type DemoProps = { checkbox: boolean; summary: string | null };

function Demo({ checkbox, summary }: DemoProps) {
  const [open, setOpen] = useState(true);
  return (
    <ToolGroupBlock
      server="jira"
      group="changes"
      open={open}
      onOpenChange={setOpen}
      head={
        checkbox ? (
          <Checkbox indeterminate aria-label="All changing tools jira" />
        ) : undefined
      }
      title="Change"
      summary={summary}
    >
      <p className="py-1 text-ui">Create a task</p>
      <p className="py-1 text-ui">Delete a task</p>
    </ToolGroupBlock>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin servers/Tool group',
  component: Demo,
  args: { checkbox: true, summary: 'checked 1 of 2' },
  parameters: {
    docs: {
      description: {
        component:
          'A group of tools under its title and count. The chevron is a button that says whether the group is open and is named with the server, "Change: jira". The group stays as it was left while the page is open.',
      },
    },
  },
});

export const WithCheckbox = meta.story({});

export const WithoutCheckbox = meta.story({
  args: { checkbox: false, summary: null },
});
