import { type ComponentType } from 'react';

import { InShell } from '../environments';

/** One section of "My access" at the width of the page's column. */
export const inSection = (Story: ComponentType) => (
  <InShell path="/account">
    <div className="max-w-2xl p-4">
      <Story />
    </div>
  </InShell>
);
