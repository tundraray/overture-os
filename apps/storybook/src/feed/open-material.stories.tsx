import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { MaterialPill } from '@ui/features/chat/thread/open-material';
import { InShell } from '../environments';

const meta = preview.meta({
  title: 'Blocks/Agent steps/Open material',
  component: MaterialPill,
  args: {
    onRemove: fn(),
    material: {
      kind: 'document',
      documentId: 3,
      title: 'Report on the payment outage',
      version: 4,
    },
  },
  parameters: {
    docs: {
      description: {
        component:
          'The pill of the document, file or activity of the assistant open in the side panel, which goes with the next message; “✕” leaves it out. A document seen only in its current text is not sent and has no pill.',
      },
    },
  },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
});

export const Document = meta.story();

export const Activity = meta.story({
  args: {
    material: {
      kind: 'activity',
      activityId: 'a2',
      title: 'Watch the payment errors',
    },
  },
});

export const LongFileName = meta.story({
  args: {
    material: {
      kind: 'file',
      fileId: '1',
      name: 'checkout-incident-report-for-the-payments-team.csv',
    },
  },
});
