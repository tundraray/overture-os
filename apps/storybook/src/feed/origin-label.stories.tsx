import preview from '#.storybook/preview';

import { confirmation, fixtureId } from '@overture-os/contracts/testing';

import { OriginLabel } from '@ui/features/chat/cards/origin-label';
import { InShell } from '../environments';
import { ANNA } from '../testing/people';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Origin label',
  component: OriginLabel,
  args: {
    byChat: false,
    confirmation: confirmation({
      decisionId: 'd1',
      origin: {
        recordId: fixtureId(7),
        kind: 'agent',
        version: 2,
        name: 'Log review',
        author: ANNA,
        builtinKey: null,
        subagent: null,
      },
    }),
  },
  parameters: {
    docs: {
      description: {
        component:
          'Under the head of a waiting card: the library record of the agent that asks, with a link to it. The chat’s own request has none.',
      },
    },
  },
  decorators: [
    (Story) => (
      <InShell path="/">
        <Story />
      </InShell>
    ),
  ],
});

export const Record = meta.story();
