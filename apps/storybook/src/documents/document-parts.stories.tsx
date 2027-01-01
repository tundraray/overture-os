import preview from '#.storybook/preview';

import { BackButton, DocumentText } from '@ui/documents/document-parts';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { RICH_TEXT } from './harness';

const meta = preview.meta({
  title: 'Blocks/Documents/Document parts',
  component: DocumentText,
  args: { text: RICH_TEXT },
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
          'The parts every view of a document shares. The text of a document that is read and not edited looks exactly like the text of an answer, its charts and diagrams drawn in place. Every view that takes the place of the text starts with a button that leads back.',
      },
    },
  },
});

export const Text = meta.story();

export const Back = meta.story({
  render: () => (
    <BackButton label="Back to document" onClick={() => undefined} />
  ),
});
