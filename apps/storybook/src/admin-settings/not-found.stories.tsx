import preview from '#.storybook/preview';

import NotFound from '@/app/not-found';

const meta = preview.meta({
  title: 'Components/Loading and errors/Not found',
  component: NotFound,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'An address that does not exist. It reads nothing from the API; the link opens the start page.',
      },
    },
  },
});

export const Missing = meta.story();
