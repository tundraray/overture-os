import preview from '#.storybook/preview';

import { confirmation } from '@overture-os/contracts/testing';

import { deepAgentOrigin } from '@/test/fixtures';
import { ActionCard } from '@ui/features/chat/cards/decision/action-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { REFUND } from './requests';
import { Stacked, taken } from './stack';

const meta = preview.meta({
  title: 'Blocks/Decision cards/Action card',
  component: ActionCard,
  args: { confirmation: REFUND, byChat: true, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked
      key={asked.decisionId}
      card={ActionCard}
      confirmation={asked}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component:
          'An agent or the chat calls a changing tool. The action is named by the title the MCP server gave the tool, with "tool · server" under it; without a title the technical name stands with the server on one line. A changing MCP tool has a third answer, "Allow in this conversation"; a built-in tool has two. An agent started from a library record shows the record under the head. A request the card cannot read is asked this way too. Keyboard, focus and announcements are those of the decision card.',
      },
    },
  },
});

/** A changing MCP tool: three answers. */
export const Open = meta.story();

export const WithoutServerTitle = meta.story({
  args: {
    confirmation: confirmation({
      agentId: 'root',
      decisionId: 'd3',
      args: { title: 'Refund the double charge', priority: 'high' },
    }),
  },
});

/** A sub-agent asks: its description in the head, its library record under it. */
export const AskedByAgent = meta.story({
  args: {
    confirmation: confirmation({
      decisionId: 'd4',
      description: 'Collect the logs of the checkout',
      origin: deepAgentOrigin(),
      toolTitle: 'Create a ticket',
    }),
  },
});

/** A deletion of a task is read by its title, not by its identifier; a built-in tool has two answers. */
export const TaskDeletion = meta.story({
  args: {
    confirmation: confirmation({
      agentId: 'root',
      decisionId: 'd5',
      tool: 'manage_task',
      server: null,
      args: { action: 'delete', taskId: 'task-1' },
      content: { title: 'Weekly report of the payment errors' },
    }),
  },
});

export const LongArguments = meta.story({
  args: {
    confirmation: confirmation({
      agentId: 'root',
      decisionId: 'd6',
      toolTitle:
        'Send a message to the whole on-call rotation of the payment platform',
      args: {
        text: 'The payment gateway failed for 70 minutes. '.repeat(12),
        link: `https://status.example.com/incidents/${'a'.repeat(80)}`,
      },
    }),
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
