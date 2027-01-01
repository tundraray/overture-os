import preview from '#.storybook/preview';
import { useState } from 'react';

import { OnceFields, type OnceFieldsProps } from '@ui/elements/once-fields';

function Demo({ error }: { error: OnceFieldsProps['error'] }) {
  const [value, setValue] = useState({ date: '2026-11-18', time: '09:30' });
  return (
    <div className="flex flex-col gap-1">
      <OnceFields
        value={value}
        onChange={setValue}
        error={error}
        errorId="once-error"
      />
      {error !== null && (
        <p
          id="once-error"
          role="alert"
          className="text-caption text-destructive"
        >
          {error === 'past'
            ? 'This moment has passed.'
            : 'Enter the time as HH:MM.'}
        </p>
      )}
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Forms/Once fields',
  parameters: {
    docs: {
      description: {
        component:
          '"Date" and "Time" of something that happens once. The time is typed as 24-hour `HH:MM` text, whatever the locale of the browser. An emptied date keeps the last one. A moment in the past marks both fields, a wrong time only "Time"; the line with the error describes the marked fields.',
      },
    },
  },
});

export const Filled = meta.story({ render: () => <Demo error={null} /> });
export const PastMoment = meta.story({ render: () => <Demo error="past" /> });
export const WrongTime = meta.story({ render: () => <Demo error="time" /> });
