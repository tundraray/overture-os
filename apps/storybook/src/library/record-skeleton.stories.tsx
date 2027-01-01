import preview from '#.storybook/preview';

import { RecordSkeleton } from '@ui/features/library/record-skeleton';

const meta = preview.meta({
  title: 'Blocks/Library/Record skeleton',
  component: RecordSkeleton,
  parameters: {
    docs: {
      description: {
        component:
          'The place of a record’s page or of the editor while it loads. The block is aria-busy, the skeletons are hidden from a screen reader.',
      },
    },
  },
});

export const Loading = meta.story();
