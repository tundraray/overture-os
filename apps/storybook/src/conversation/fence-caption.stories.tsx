import preview from '#.storybook/preview';
import { DownloadIcon } from 'lucide-react';

import { Button } from '@ui/elements/button';
import { FenceCaption } from '@ui/elements/fence-caption';
import { CODE_BLOCK_CLASS } from '@ui/lib';

const CODE = (
  <pre className={CODE_BLOCK_CLASS}>
    <code>graph LR; checkout --&gt; gateway</code>
  </pre>
);

const meta = preview.meta({
  title: 'Blocks/Answer content/Fence caption',
  component: FenceCaption,
  args: { label: 'Diagram', children: CODE },
  decorators: [
    (Story) => (
      <div className="bg-surface-recessed mx-auto max-w-lg">
        <div className="text-muted-foreground grid h-32 place-items-center">
          The drawn fragment
        </div>
        <div className="bg-background">
          <Story />
        </div>
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The row under a fragment the answer draws itself, a visualization or a diagram: its name, its actions and "Show code". The toggle is a button with `aria-pressed` and `aria-controls`; the hidden code takes no focus.',
      },
    },
  },
});

export const Closed = meta.story();

export const CodeShown = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const WithActions = meta.story({
  args: {
    label: 'A very long name of a visualization that does not fit in one line',
    actions: (
      <Button variant="ghost" size="sm">
        <DownloadIcon aria-hidden />
        Download
      </Button>
    ),
  },
});
