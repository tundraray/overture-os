import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { conversationView } from '@overture-os/contracts/testing';

import {
  AgentsWidget,
  DelayedWidget,
  DocumentsWidget,
  FilesWidget,
  WaitingWidget,
} from '@ui/shared/conversation-overview';
import { InConversation } from '../environments';
import { conversationHandlers, uses } from '../handlers';

import { AGENTS, DECISIONS, DELAYED, DOCUMENTS, FILES } from './overview-data';

const ready = <T,>(items: readonly T[]) => ({
  status: 'ready' as const,
  items,
});

const meta = preview.meta({
  title: 'Blocks/Side panel/Conversation overview',
  component: WaitingWidget,
  decorators: [
    (Story) => (
      <InConversation threadId="t1">
        <div className="flex w-80 flex-col gap-2">
          <Story />
        </div>
      </InConversation>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The widgets of "Overview" that other screens of a conversation share.

- "Waiting for you": a row opens its card in the stack above the message field and focuses the card's head.
- "Agents": the name opens the agent's tab.
- "Documents" and "Files": a row opens the item, the heading the whole view.
- "Scheduled": nothing presses; sending and deleting are above the message field.`,
      },
    },
  },
  ...uses(...conversationHandlers(conversationView())),
});

export const Waiting = meta.story({
  render: () => (
    <WaitingWidget widget={ready(DECISIONS)} view={null} reveal={fn()} />
  ),
});

export const Agents = meta.story({
  render: () => <AgentsWidget widget={ready(AGENTS)} onOpen={fn()} />,
});

export const Documents = meta.story({
  render: () => (
    <DocumentsWidget
      widget={ready(DOCUMENTS)}
      onOpen={fn()}
      openDocument={fn()}
    />
  ),
});

export const Files = meta.story({
  render: () => (
    <FilesWidget
      widget={ready(FILES)}
      onOpen={fn()}
      renderTarget={(_, className, children) => (
        <button type="button" className={className}>
          {children}
        </button>
      )}
    />
  ),
});

export const Scheduled = meta.story({
  render: () => <DelayedWidget widget={ready(DELAYED)} />,
});
