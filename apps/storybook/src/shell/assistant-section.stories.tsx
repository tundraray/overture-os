import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { AssistantSection } from '@ui/features/account/assistant-section';
import { uses } from '../handlers';

import { inSection } from './section-frame';

const meta = preview.meta({
  title: 'Blocks/Account/Assistant section',
  component: AssistantSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          'The name of the assistant. It is shown in the rail, in the header of its conversation and in notifications. Saving is announced; a refused name keeps the typed text with the reason under the field.',
      },
    },
  },
});

export const Filled = meta.story();

export const SaveFailed = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.put(
      '/api/auth/me/assistant-name',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
  play: async () => {
    const field = await screen.findByRole('textbox');
    await userEvent.type(field, ' Max');
    await userEvent.keyboard('{Enter}');
  },
});
