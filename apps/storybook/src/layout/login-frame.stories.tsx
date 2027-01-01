import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { LoginFrame } from '@ui/elements/login-frame';

const meta = preview.meta({
  title: 'Blocks/Sign-in/Login frame',
  component: LoginFrame,
  args: {
    heading: 'Sign in',
    className: 'min-h-svh',
    children: <Button>Sign in with SSO</Button>,
  },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          "The frame of the screens before sign-in: the product's name, one heading of the page (`h1`) and a narrow column under it.",
      },
    },
  },
});

export const Default = meta.story();

export const NarrowScreen = meta.story({
  args: { heading: 'Confirm your address to finish signing in' },
  globals: { viewport: { value: 'mobile2' } },
});
