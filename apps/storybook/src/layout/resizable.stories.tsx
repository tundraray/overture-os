import preview from '#.storybook/preview';

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@ui/elements/resizable';

const meta = preview.meta({
  title: 'Components/Page layout/Resizable',
  component: ResizablePanelGroup,
  parameters: {
    docs: {
      description: {
        component: `Two panels with a line the user drags.

The line is a separator that takes focus: the arrow keys move it, Home and End go to the limits. It needs a name.`,
      },
    },
  },
  render: () => (
    <ResizablePanelGroup orientation="horizontal" className="h-48! border">
      <ResizablePanel minSize="120px" className="p-3 text-ui">
        Feed
      </ResizablePanel>
      <ResizableHandle aria-label="Resize the panel" />
      <ResizablePanel defaultSize="40%" minSize="120px" className="p-3 text-ui">
        Panel
      </ResizablePanel>
    </ResizablePanelGroup>
  ),
});

export const Horizontal = meta.story();
