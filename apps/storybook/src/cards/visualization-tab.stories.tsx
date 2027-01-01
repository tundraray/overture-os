import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { fn } from 'storybook/test';

import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { VisualizationTab } from '@ui/features/chat/inline-vis/visualization-tab';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { reads } from '../handlers';

const TEXT = `\`\`\`inline-vis Errors by day
<style>body{margin:0;font:13px system-ui;color:var(--foreground)}
.bars{display:flex;align-items:flex-end;gap:12px;height:240px}
.bar{width:48px;background:var(--chart-1)}</style>
<div class="bars"><div class="bar" style="height:40%"></div>
<div class="bar" style="height:100%"></div><div class="bar" style="height:60%"></div></div>
\`\`\``;

const VIEW = conversationView({
  entries: [
    historyEntry({ kind: 'model_answer', seq: 2, content: { text: TEXT } }),
  ],
});

const meta = preview.meta({
  title: 'Blocks/Side panel/Visualization tab',
  component: VisualizationTab,
  args: {
    visualization: {
      source: { kind: 'thread', threadId: 't1' },
      seq: 2,
      start: 0,
      end: TEXT.length,
    },
    onClose: fn(),
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div data-slot="tabs-content" className="h-96 overflow-auto p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'A visualization block of an answer in its own tab of the side panel: the frame runs to the bottom of the tab body. Its rules are those of the block in the answer.',
      },
    },
  },
  ...reads(VIEW),
});

export const Drawn = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/threads/t1/history', () => delay('infinite')));
  },
});

export const Gone = meta.story({
  tags: ['!autodocs'],
  ...reads(conversationView()),
});

export const ReadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/threads/t1/history', () =>
        apiError(500, 'INTERNAL', 'Something went wrong'),
      ),
    );
  },
});
