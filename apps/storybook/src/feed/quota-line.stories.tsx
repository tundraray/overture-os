import preview from '#.storybook/preview';

import { Conversation } from '../environments';
import { myModels, reads } from '../handlers';

import { VIEW } from './view';

/** The month of today: the line names when the quota starts again. */
const month = new Date().toISOString().slice(0, 7);

const meta = preview.meta({
  title: 'Blocks/Chat notices/Quota line',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A line under the message field about the quota of the chosen model: it shows once a tenth or less is left. It is announced when it appears and when the quota turns to used up.',
      },
    },
  },
  ...reads(
    VIEW,
    myModels({ spentUsd: 19, quotaUsd: 20, remainingUsd: 1 }, month),
  ),
});

export const RunningOut = meta.story();

export const UsedUp = meta.story({
  tags: ['!autodocs'],
  ...reads(
    VIEW,
    myModels(
      { spentUsd: 20, quotaUsd: 20, remainingUsd: 0, exhausted: true },
      month,
    ),
  ),
});
