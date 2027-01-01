import preview from '#.storybook/preview';

import {
  lazyScreen,
  NarrowPageLoading,
  PageLoadError,
  WidePageLoading,
} from '@ui/elements/lazy-screen';

const NeverArrives = lazyScreen(() => new Promise<never>(() => undefined), {
  Loading: WidePageLoading,
  Fallback: PageLoadError,
});

const meta = preview.meta({
  title: 'Components/Loading and errors/Lazy screen',
  component: PageLoadError,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `What stands in a screen's place while its code loads, and when it did not arrive (an old tab after a deploy, a lost network).

- The failure stays in the screen's place; the rest of the app works on.
- "Try again" reloads the page: only a reload asks for the code again.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="h-80">
        <Story />
      </div>
    ),
  ],
});

export const Failed = meta.story();

export const Loading = meta.story({ render: () => <NeverArrives /> });

export const NarrowLoading = meta.story({
  render: () => <NarrowPageLoading />,
});
