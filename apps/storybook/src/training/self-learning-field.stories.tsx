import preview from '#.storybook/preview';
import { useState } from 'react';

import { SelfLearningField } from '@ui/features/training/self-learning-field';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { press } from '../testing/play';

function Field({
  initial = false,
  save,
  memoryHref = null,
}: {
  initial?: boolean;
  save?: () => Promise<void>;
  memoryHref?: string | null;
}) {
  const [checked, setChecked] = useState(initial);
  return (
    <SelfLearningField
      checked={checked}
      memoryHref={memoryHref}
      onSave={async (next) => {
        await save?.();
        setChecked(next);
      }}
    />
  );
}

const toggle = press('[role="switch"]');

const meta = preview.meta({
  title: 'Blocks/Training/Self learning field',
  component: Field,
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-md">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The “Self-learning” switch on the card of a deep agent. It saves at once: while saving it stands in its new position, unavailable, with a spinner; a refusal moves it back and says so in an alert. A note that what was learned is kept follows a switch-off made here. The hint and the note describe the switch and are not alerts. `memoryHref` adds the link to the agent’s memory where the page has no entry of its own.',
      },
    },
  },
});

export const Off = meta.story();

export const On = meta.story({
  args: { initial: true, memoryHref: '/library/log-review/memory' },
});

export const Saving = meta.story({
  args: { save: () => new Promise<void>(() => undefined) },
  play: toggle,
  tags: ['!autodocs'],
});

export const SaveFailed = meta.story({
  args: { save: () => Promise.reject(new Error('The save was refused')) },
  play: toggle,
  tags: ['!autodocs'],
});

export const TurnedOff = meta.story({
  args: { initial: true },
  play: toggle,
  tags: ['!autodocs'],
});
