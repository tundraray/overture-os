import preview from '#.storybook/preview';
import { useState } from 'react';

import { Button } from '@ui/elements/button';
import { SidebarProvider } from '@ui/elements/sidebar';
import { WorkspaceLayout } from '@ui/elements/workspace-panel';
import { useShellServices } from '@ui/lib/shell';
import { ShellServicesProvider } from '@ui/testing/shell-services';

function Beside({ open }: { open: boolean }) {
  const { panel } = useShellServices();

  useState(() => {
    if (panel.getState().open !== open) panel.toggle();
  });

  return (
    <WorkspaceLayout
      panel={panel}
      workspaceAllowed
      workspaceReady
      renderPanel={(hide) => (
        <div className="flex flex-col items-start gap-3 p-4 text-ui">
          The content of the panel.
          <Button variant="outline" size="sm" onClick={hide}>
            Hide the panel
          </Button>
        </div>
      )}
    >
      {(shown, toggle) => (
        <div className="p-4">
          <Button
            variant="outline"
            aria-expanded={shown}
            data-shell-focus="workspace-toggle"
            onClick={toggle}
          >
            Panel
          </Button>
        </div>
      )}
    </WorkspaceLayout>
  );
}

const meta = preview.meta({
  title: 'Components/Page layout/Workspace panel',
  component: Beside,
  args: { open: true },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The place of the side panel: beside the feed from 1024 px, a shelf over it below.

- Beside the feed the user drags its left line; below its minimum of 360 px it closes. The width lasts while the browser tab lives.
- A sidebar that leaves no room for both folds while the panel is open.
- The line takes focus: left and right arrows move it by 16 px, with Shift by 64 px, End gives the minimum.
- The shelf opens with focus on the selected tab. Esc, "×" or a tap on the page close it, and focus returns to the button that opened the tab, else to the panel button.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <SidebarProvider defaultOpen={false}>
          <Story />
        </SidebarProvider>
      </ShellServicesProvider>
    ),
  ],
});

export const Open = meta.story();

export const Closed = meta.story({
  tags: ['!autodocs'],
  args: { open: false },
});

export const Shelf = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
