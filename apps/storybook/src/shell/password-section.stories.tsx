import preview from '#.storybook/preview';
import { http } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { IdentityValidationReason } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { PasswordSection } from '@ui/features/account/password-section';
import { uses } from '../handlers';
import { text } from '../testing/play';

import { inSection } from './section-frame';

const meta = preview.meta({
  title: 'Blocks/Account/Password section',
  component: PasswordSection,
  args: { hasPassword: true },
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component:
          'The change of the password. A refusal stands at its field: a wrong current password, or a new one that is too weak. An account that signs in without a password has no such section.',
      },
    },
  },
});

export const Filled = meta.story();

export const WrongCurrentPassword = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.post('/api/auth/password/change', () =>
      apiError(400, 'IDENTITY_VALIDATION', 'Wrong password', {
        reason: IdentityValidationReason.WRONG_CURRENT_PASSWORD,
      }),
    ),
  ),
  play: async () => {
    for (const field of ['current', 'next'] as const) {
      await userEvent.type(
        await screen.findByLabelText(text(`account.password.${field}`), {
          selector: 'input',
        }),
        'correct horse battery',
      );
    }

    await userEvent.keyboard('{Enter}');
  },
});
