import preview from '#.storybook/preview';
import { http } from 'msw';
import { useState } from 'react';

import { adminApi } from '@/features/admin/admin-api';
import { apiError } from '@/test/api-error';
import {
  SavingSwitch,
  type SavingSwitchProps,
} from '@ui/elements/saving-switch';

function Saved(props: Partial<SavingSwitchProps>) {
  const [checked, setChecked] = useState(props.checked ?? false);
  return (
    <SavingSwitch
      label="Enabled"
      logEvent="story: switch"
      onSave={(next) => Promise.resolve(setChecked(next))}
      {...props}
      checked={checked}
    />
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Saving switch',
  parameters: {
    docs: {
      description: {
        component:
          'A switch that saves as soon as it is pressed. It stands in the new position and is unavailable until the answer; a refusal moves it back and names the reason under it, announced as an alert, and focus stays on the switch. In a table row the label is hidden and the column header names it. Where switching needs a confirmation, the switch does not move until the confirmed change is read back.',
      },
    },
  },
});

export const Off = meta.story({ render: () => <Saved /> });
export const On = meta.story({ render: () => <Saved checked /> });

export const WithHint = meta.story({
  render: () => <Saved hint="People see this server in their connections." />,
});

export const HiddenLabel = meta.story({
  render: () => <Saved label="On: tracker" labelHidden checked />,
});

export const Disabled = meta.story({
  render: () => <Saved checked disabled />,
});

export const Saving = meta.story({
  tags: ['!autodocs'],
  render: () => <Saved onSave={() => new Promise<void>(() => undefined)} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('switch'));
  },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.put('/api/admin/appearance/settings', () =>
        apiError(409, 'REFUSED', 'The server is in use'),
      ),
    );
  },
  render: () => (
    <Saved
      onSave={async () => {
        await adminApi.appearance.save({ theme: 'nord' });
      }}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('switch'));
    await canvas.findByRole('alert');
  },
});
