import preview from '#.storybook/preview';

import { ShowMoreButton } from '@ui/elements/show-more-button';

const meta = preview.meta({
  title: 'Components/Buttons/Show more button',
  component: ShowMoreButton,
  args: { label: 'Show more', onLoadMore: () => undefined },
  parameters: {
    docs: {
      description: {
        component:
          "The end of a page's list: a press, or the button coming close to the visible edge of the page, reads the next page.",
      },
    },
  },
});

export const Default = meta.story();
