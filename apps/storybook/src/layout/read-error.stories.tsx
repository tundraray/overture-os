import preview from '#.storybook/preview';

import { ReadError } from '@ui/elements/read-error';

const meta = preview.meta({
  title: 'Components/Loading and errors/Read error',
  component: ReadError,
  args: {
    text: "Couldn't load the conversations.",
    onRetry: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component: `A page's list, or its next page, could not be read. It takes the place of what did not arrive; what is already shown stays.

The text is announced as an alert. "Try again" reads once more.`,
      },
    },
  },
});

export const Default = meta.story();

export const LongText = meta.story({
  args: {
    text: "Couldn't load the next page of notifications. The server did not answer in time; the ones above are still up to date.",
  },
  globals: { viewport: { value: 'mobile2' } },
});
