import preview from '#.storybook/preview';

import { ShellServicesProvider } from '@ui/testing/shell-services';

import { Answer } from './answer';

const SOURCE = 'flowchart LR\n  web --> api --> db';

const fence = (body: string, title = '') =>
  `The request path.\n\n\`\`\`mermaid ${title}\n${body}\n\`\`\``;

const meta = preview.meta({
  title: 'Blocks/Answer content/Mermaid fence',
  component: Answer,
  args: { text: fence(SOURCE, 'Request path') },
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
        component:
          'A `mermaid` block of an answer, a report or a document, drawn once its closing fence has arrived, with a caption row and “Show code”. Written still, cut off, empty or refused by Mermaid, it stays an ordinary code block. The picture takes the colours of the theme.',
      },
    },
  },
});

export const Drawn = meta.story();

export const Untitled = meta.story({ args: { text: fence(SOURCE) } });

export const Broken = meta.story({
  args: { text: fence('flowchart LR\n  web -->') },
});
