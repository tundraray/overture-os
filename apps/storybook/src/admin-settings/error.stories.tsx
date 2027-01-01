import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import ShellError from '@/app/error';

const meta = preview.meta({
  title: 'Components/Loading and errors/Error',
  component: ShellError,
  args: { error: new Error('Render failed'), retry: fn() },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'What is left when a render of the shell fails: a heading and "Reload page". The text of the error is neither shown nor logged.',
      },
    },
  },
});

export const Failed = meta.story();
