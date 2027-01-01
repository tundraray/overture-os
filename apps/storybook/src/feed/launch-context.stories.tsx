import preview from '#.storybook/preview';

import type { RunOrigin } from '@overture-os/contracts';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { ChangedAfterRun } from '@ui/features/chat/cards/launch-context';
import { InShell } from '../environments';
import { ANNA } from '../testing/people';

const ORIGIN: RunOrigin = {
  recordId: fixtureId(7),
  kind: 'agent',
  version: 1,
  name: 'Log review',
  author: ANNA,
  builtinKey: null,
  subagent: null,
};

const meta = preview.meta({
  title: 'Blocks/Chat messages/Launch context',
  component: ChangedAfterRun,
  args: {
    origin: ORIGIN,
    live: recordSummary({ id: ORIGIN.recordId, version: 3 }),
  },
  parameters: {
    docs: {
      description: {
        component:
          'A badge of a run whose library record has a newer version than the one it started with. Nothing is shown when the version is the same or the record cannot be read.',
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

export const Changed = meta.story();
