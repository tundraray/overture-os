import preview from '#.storybook/preview';
import { useState } from 'react';

import { SearchField } from '@ui/elements/search-field';

function Demo({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="max-w-sm">
      <SearchField label="Search records" value={value} onChange={setValue} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Fields/Search field',
  parameters: {
    docs: {
      description: {
        component:
          'The search of the list of a screen. The label is both its accessible name and its placeholder. Esc and "✕" empty it, and after "✕" focus is in the field; Esc in an empty field goes on to what is around it.',
      },
    },
  },
});

export const Empty = meta.story({ render: () => <Demo /> });
export const Filled = meta.story({ render: () => <Demo initial="refund" /> });
