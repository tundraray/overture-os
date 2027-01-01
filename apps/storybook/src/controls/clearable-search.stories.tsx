import preview from '#.storybook/preview';
import { useState } from 'react';

import { ClearableSearch } from '@/components/clearable-search';

function Demo({
  initial = '',
  disabled,
}: {
  initial?: string;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ClearableSearch
      label="Search tools"
      value={value}
      onChange={setValue}
      disabled={disabled}
      className="max-w-sm"
    />
  );
}

const meta = preview.meta({
  title: 'Components/Fields/Clearable search',
  parameters: {
    docs: {
      description: {
        component:
          'A search inside something that also closes on Esc, such as a dialog: Esc empties a filled field and stops there, and in an empty field goes on to what is around it. The label is its accessible name and its placeholder.',
      },
    },
  },
});

export const Empty = meta.story({ render: () => <Demo /> });
export const Filled = meta.story({ render: () => <Demo initial="jira" /> });
export const Disabled = meta.story({ render: () => <Demo disabled /> });
