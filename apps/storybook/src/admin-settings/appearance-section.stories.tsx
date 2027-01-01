import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { screen } from 'storybook/test';

import { AppearanceSection } from '@/features/admin/appearance-section';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

const appearance = '/api/admin/appearance/settings';

const shown = () => screen.findByRole('radiogroup', {}, { timeout: 10_000 });

const meta = preview.meta({
  title: 'Blocks/Admin settings/Appearance section',
  component: AppearanceSection,
  render: () => <WebShell path="/admin/appearance" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The theme of the organization, seen by users who have not chosen their own. A choice saves at once, with a "Saved" toast; a refusal returns the check to the saved theme and stands under the list. The rules of the list itself stand with the theme picker.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }));
  },
});

export const Chosen = meta.story({
  play: async () => {
    await shown();
  },
});

export const SaveRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put(appearance, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
  play: async ({ userEvent }) => {
    await shown();
    await userEvent.click(screen.getByRole('radio', { name: /Nord/ }));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(appearance, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(appearance, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});
