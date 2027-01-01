import preview from '#.storybook/preview';
import {
  FileTextIcon,
  ListTreeIcon,
  NetworkIcon,
  TableOfContentsIcon,
} from 'lucide-react';
import { useState, type ComponentProps } from 'react';

import { tabKey, type PanelTab } from '@overture-os/client';

import { WorkspaceTabs } from '@ui/elements/workspace-tabs';
import { useShellServices } from '@ui/lib/shell';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const DOCUMENT: PanelTab = {
  kind: 'document',
  documentId: 1,
  name: 'Incident review',
};

const AGENT: PanelTab = { kind: 'agent', agentId: 'a1', name: 'Log search' };

const VIEWS: PanelTab[] = [{ kind: 'schema' }, { kind: 'outline' }];

const presentation = (tab: PanelTab) => {
  switch (tab.kind) {
    case 'document':
      return { label: tab.name, icon: <FileTextIcon aria-hidden /> };
    case 'agent':
      return {
        label: tab.name,
        hint: `${tab.name} · 14:20`,
        icon: <NetworkIcon aria-hidden />,
      };
    case 'outline':
      return { label: 'Outline', icon: <TableOfContentsIcon aria-hidden /> };
    default:
      return { label: 'Schema', icon: <ListTreeIcon aria-hidden /> };
  }
};

function Row({ tabs, width }: { tabs: PanelTab[]; width: string }) {
  const { panel } = useShellServices();

  useState(() => {
    for (const tab of tabs) panel.open(null, tab, null, null);
  });

  return (
    <div className="flex h-72 flex-col bg-sidebar" style={{ width }}>
      <WorkspaceTabs
        panel={panel}
        views={VIEWS}
        presentation={presentation}
        onHide={() => undefined}
        close={(key) => panel.close(key)}
      >
        {(selected) => (
          <p className="text-ui">
            {selected === null ? 'Overview' : tabKey(selected)}
          </p>
        )}
      </WorkspaceTabs>
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Navigation/Tab pill',
  component: Row,
  args: { tabs: [DOCUMENT, AGENT], width: '32rem' } satisfies ComponentProps<
    typeof Row
  >,
  parameters: {
    docs: {
      description: {
        component: `The row of tabs of the conversation's side panel (\`workspace-tabs\`). A tab holds an open item (a document, a report, a file, a task, an app, a sub-agent's chat) or a view of the conversation (schema, outline, plan, documents, files), or another chat beside this one. It is not the segmented \`Tabs\`: the row stands in the header line and its tabs close.

**Rules**
- "Overview" is pinned first and cannot be closed; it does not scroll.
- Tabs stand in the order they were opened and never shrink: the row scrolls, and the selected tab is always in view.
- One tab per item: opening it again selects it. Tabs survive a reload.
- There is one tab for the chat beside: another chat takes its place.
- Closing the selected tab selects its right neighbour, else the left one. A tab with an unsaved change asks first.
- "+" lists the views the conversation has; an open one is selected, another opens at the end. It also reopens the last closed tab.

**Text**
- The label is the item's name, one line, cut at the end with the full name in a tooltip. The name an agent or a person gave is not translated.
- A sub-agent's tab always has a tooltip: its name and launch time.

**Accessibility**
- A \`tablist\` named "Panel tabs"; a tab has \`aria-selected\`; the body is its \`tabpanel\`.
- Focus enters on the selected tab. Left and right arrows move, Home and End go to the ends, Enter or Space selects.
- Delete closes the focused tab and focus goes to the tab that becomes selected. It does nothing on "Overview".
- Esc on the row returns to the button that opened the tab, else to the panel button.
- The "×" of a tab is for the pointer only; the tab's description says "Delete — close the tab".
- Tab leads to "+", then to the panel's "×" and the body.
- From anywhere in the conversation Alt+[ and Alt+] select the previous or next tab without moving focus.
- "+" is a menu button; up and down move, Enter chooses and focus goes to the selected tab, Esc returns it to "+".

**Window tabs of the Desktop app**
They take the same pill, and differ: a chat has the message icon; the name is always in a tooltip; "×" is a separate button and Tab stop named "Close {title}"; Delete closes nothing; there is no pinned tab; closing the last one leaves a tab with a new chat.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
});

export const Tabs = meta.story();

export const OverviewOnly = meta.story({ args: { tabs: [] } });

export const Overflow = meta.story({
  args: {
    width: '22rem',
    tabs: [
      {
        kind: 'document',
        documentId: 1,
        name: 'Review of the checkout outage of the third week of November',
      },
      AGENT,
      { kind: 'schema' },
      { kind: 'outline' },
    ],
  },
});
