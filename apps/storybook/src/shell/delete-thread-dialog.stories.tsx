import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { agentNode } from '@overture-os/contracts/testing';

import { DeleteThreadDialog } from '@ui/lib/shell/delete-thread-dialog';
import { InShell } from '../environments';
import { uses } from '../handlers';

const meta = preview.meta({
  title: 'Blocks/Chat list/Delete thread dialog',
  component: DeleteThreadDialog,
  args: {
    open: true,
    threadId: 't1',
    threadTitle: 'Payment errors after the release',
    onConfirm: fn(),
    onOpenChange: fn(),
  },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `The question before a conversation is deleted, from the history, the archive or a selection.

- It says what stays: the items created in the conversation. A conversation with agents also says what happens to them.
- "Cancel" is the default: focus starts on it, and Esc or a click outside cancel.`,
      },
    },
  },
});

export const Plain = meta.story();

export const WithAgents = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/threads/:threadId/agents', () =>
      HttpResponse.json([agentNode({ agentId: 'a1' })]),
    ),
  ),
});

export const LongTitle = meta.story({
  args: {
    threadTitle:
      'Compare the two vendor contracts and list every difference in the payment terms, the penalties and the notice period',
  },
});
