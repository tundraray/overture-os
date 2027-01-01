import preview from '#.storybook/preview';
import { MessageSquareIcon } from 'lucide-react';

import {
  RAIL_BUTTON,
  ShellHeader,
  Sidebar,
  SidebarInset,
  SidebarProvider,
  SidebarToggle,
} from '@ui/elements/sidebar';

const meta = preview.meta({
  title: 'Components/Navigation/Sidebar',
  component: SidebarProvider,
  args: { defaultOpen: true },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The frame of the shell: the rail, the sidebar with the history and the card with the screen. Below 768 px there is no frame, and the sidebar is a drawer with the same rail.

- The toggle says whether the sidebar is open (\`aria-expanded\`). A collapsed sidebar leaves the Tab order; the rail stays.
- The line beside the sidebar is a separator that takes focus: left and right arrows move it by 16 px, with Shift by 64 px, Home and End give the limits of 240 and 460 px.
- The drawer is a modal dialog named by the history. Its first Tab stop is "Close", seen only while focused. A tap or a swipe of the page strip closes it.`,
      },
    },
  },
  render: (args) => (
    <SidebarProvider {...args}>
      <Sidebar
        labels={{
          history: 'History',
          close: 'Close',
          resize: 'Resize the sidebar',
        }}
        rail={
          <nav aria-label="Sections" className="flex flex-col p-1.5">
            <a href="#" aria-label="Chats" className={RAIL_BUTTON}>
              <MessageSquareIcon aria-hidden />
            </a>
          </nav>
        }
      >
        <p className="p-3 text-ui">The history of conversations.</p>
      </Sidebar>
      <SidebarInset>
        <ShellHeader>
          <SidebarToggle aria-label="Sidebar" />
        </ShellHeader>
        <p className="p-4 text-ui">The screen.</p>
      </SidebarInset>
    </SidebarProvider>
  ),
});

export const Expanded = meta.story();

export const Collapsed = meta.story({
  tags: ['!autodocs'],
  args: { defaultOpen: false },
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
