import preview from '#.storybook/preview';
import { useRef, useState, type ComponentProps } from 'react';
import { fn } from 'storybook/test';

import { AccessField } from '@ui/features/tracker/access-field';

function Demo({
  value: initialValue,
  consent: initialConsent,
  ...props
}: Omit<ComponentProps<typeof AccessField>, 'consentRef'>) {
  const consentRef = useRef<HTMLButtonElement>(null);
  const [value, setValue] = useState(initialValue);
  const [consent, setConsent] = useState(initialConsent);
  return (
    <AccessField
      {...props}
      value={value}
      consent={consent}
      consentRef={consentRef}
      onChange={(access, agreed) => {
        setValue(access);
        setConsent(agreed);
      }}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Tasks/Schedule access',
  component: Demo,
  args: {
    value: 'read',
    consent: false,
    onChange: fn(),
    granted: false,
    disabled: false,
  },
  decorators: [
    (Story) => (
      <div className="max-w-lg p-4">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `"Access" in the form of a task and of an activity that run by time: what the agent may do without the user. Full access is turned on only with a consent ticked right here, so the user agrees where they see what runs and when.

- The consent says what the agent will do without confirmation: it is never shortened or folded away.
- It is asked only when the user turns full access on; a record that has it already is saved without it. Every new choice of the access starts with an empty tick.
- While the consent is shown and not ticked, the form's main button has \`aria-disabled\` and is described by the line above the buttons; it stays in the Tab order, and a press moves focus to the tick (see the [task window](?path=/docs/blocks-tasks-task-dialog--docs)).

Keyboard and screen readers:

- A radio group named "Access"; the hint of an option is its description; arrows move the choice.
- The consent is a checkbox named by its text. Its appearance does not move focus: focus stays on "Full access", whose description says that a tick is needed below.
- While the form is sent the options and the tick are unavailable.`,
      },
    },
  },
});

export const ReadOnly = meta.story();

export const ConsentAsked = meta.story({ args: { value: 'full' } });

export const Consented = meta.story({
  args: { value: 'full', consent: true },
});

export const AlreadyGranted = meta.story({
  args: { value: 'full', granted: true },
});

export const Disabled = meta.story({
  args: { value: 'full', disabled: true },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  args: { value: 'full' },
  globals: { viewport: { value: 'mobile2' } },
});
