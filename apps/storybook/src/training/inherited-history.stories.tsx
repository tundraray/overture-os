import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { historyEntry } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { InheritedHistory } from '@ui/features/agents/inherited-history';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { press } from '../testing/play';

const inherited = http.get('/api/agents/:agentId/inherited', () =>
  HttpResponse.json({
    entries: [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Why did the checkout time out last night?' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'The payment gateway answered in 31 seconds.' },
      }),
      historyEntry({
        kind: 'user_message',
        seq: 3,
        content: { text: 'Check whether the other gateway was slow too.' },
      }),
    ],
    nextAfterSeq: null,
  }),
);

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Inherited history',
  component: InheritedHistory,
  args: { agentId: 'a1' },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-2xl">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The parent’s history before the fork, at the top of a forked agent’s chat, collapsed. It reads once, so its caption carries the number of messages; only messages sent and answered show, tool calls and events stay out. While it reads, or when the read fails, the caption stands without a count and cannot be opened. The caption is a button with `aria-expanded`.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(inherited);
  },
});

export const Collapsed = meta.story();

export const Open = meta.story({
  tags: ['!autodocs'],
  play: press('[data-slot="inherited-history"] > button'),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/agents/:agentId/inherited', () => delay('infinite')),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/agents/:agentId/inherited', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});
