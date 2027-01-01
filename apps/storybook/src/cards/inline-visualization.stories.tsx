import { TextMessagePartProvider } from '@assistant-ui/react';
import preview from '#.storybook/preview';
import { fn, userEvent, within } from 'storybook/test';

import { MarkdownText } from '@ui/features/chat/content/markdown-text';
import {
  visualizationLanguages,
  VisualizationPlaceContext,
} from '@ui/features/chat/inline-vis/inline-visualization';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

const CHART = `<style>body{margin:0;font:13px system-ui;color:var(--foreground)}
.bars{display:flex;align-items:flex-end;gap:12px;height:160px}
.bar{width:36px;background:var(--chart-1)}</style>
<div class="bars">
<div class="bar" style="height:40%"></div><div class="bar" style="height:55%"></div>
<div class="bar" style="height:100%"></div><div class="bar" style="height:30%"></div>
</div><p>Mon · Tue · Wed · Thu</p>`;

const fence = (body: string, title = 'Errors by day') =>
  `Errors of the week.\n\n\`\`\`inline-vis ${title}\n${body}\n\`\`\``;

function Answer({
  text,
  isRunning = false,
}: {
  text: string;
  isRunning?: boolean;
}) {
  return (
    <div className="max-w-3xl">
      <TextMessagePartProvider text={text} isRunning={isRunning}>
        <MarkdownText componentsByLanguage={visualizationLanguages} />
      </TextMessagePartProvider>
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Answer content/Inline visualization',
  component: Answer,
  args: { text: fence(CHART) },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'A chart, a diagram or a coloured table the agent drew as an HTML page inside its own text: an answer, a report, a document. The person sees the page, and the code on request. It shows neither pictures of documents nor files from disk. A report of catalogue blocks is the visual report.',
          '',
          '**In the frame.** The page is isolated: no new window, form, navigation or network. A link, or a script asking to open an address, leads to the address confirmation; an anchor scrolls the page. A button with a handler written in the markup, and a script added while it runs, do nothing. It is painted in the theme’s colours and repainted on a change without a restart.',
          '',
          '**Text.** The title is a short sentence about the picture; without one the caption is “Visualization”. Every series has a label in the legend or by its line, nothing blinks and there is no animation under reduced motion. The error text is the browser’s own words.',
          '',
          '**Keyboard and focus.** The frame is named “Visualization: {title}”. Tab enters it — the first element of the page, or the frame itself so the arrows scroll it — and leaves after the last one, with no trap; a ring shows while focus is inside. “Show code” is a toggle button. “Open in panel” (only in an answer of the feed) is always in the Tab order and shows itself on focus; after it focus moves to the chosen tab.',
          '',
          '**Announced.** The line shown while it is prepared is a `status`, once; a failure before drawing is “The visualization did not render”, a failure after it the error line, both politely. A screen reader reads the page as the agent wrote it.',
        ].join('\n'),
      },
    },
  },
});

export const Drawn = meta.story();

export const Untitled = meta.story({ args: { text: fence(CHART, '') } });

export const CodeShown = meta.story({
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole(
        'button',
        { name: text('chat.codeFence.show') },
        { timeout: 5000 },
      ),
    );
  },
});

/** In an answer of the feed: «Open in panel» shows under the pointer and on focus. */
export const InAnswer = meta.story({
  decorators: [
    (Story) => (
      <VisualizationPlaceContext value={{ kind: 'answer', open: fn() }}>
        <Story />
      </VisualizationPlaceContext>
    ),
  ],
});

/** The block is still written: the code does not show and the page does not run. */
export const Writing = meta.story({
  args: {
    text: 'Errors of the week.\n\n```inline-vis Errors by day\n<div>',
    isRunning: true,
  },
});

/** The answer broke off inside the block. */
export const CutOff = meta.story({
  args: { text: 'Errors of the week.\n\n```inline-vis Errors by day\n<div>' },
});

export const FailedBeforeDrawing = meta.story({
  args: {
    text: fence('<script>throw new Error("chart data is missing")</script>'),
  },
});

export const FailedAfterDrawing = meta.story({
  args: {
    text: fence(
      `${CHART}<script>setTimeout(() => { throw new Error("tooltip failed") }, 300)</script>`,
    ),
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
