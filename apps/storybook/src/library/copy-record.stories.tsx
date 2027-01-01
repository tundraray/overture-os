import preview from '#.storybook/preview';
import { screen } from 'storybook/test';

import type { RecordDetail } from '@overture-os/contracts';
import { agentContent, fixtureId } from '@overture-os/contracts/testing';

import { Button } from '@ui/elements/button';
import { useCopyRecord } from '@ui/features/library/copy-record';
import { choicesHandler } from '../testing/library-choices';

import {
  detailOf,
  libraryHandler,
  LibraryParts,
  SHARED_AGENT,
  SYSTEM_AGENT,
} from './data';

/** The button that asks for the copy, with what the hook shows next to it. */
function Copy({ record }: { record: RecordDetail }) {
  const { copy, pending, error, dialog } = useCopyRecord();

  return (
    <div className="flex min-h-96 flex-col items-start gap-2">
      <Button variant="outline" disabled={pending} onClick={() => copy(record)}>
        Copy to yourself
      </Button>
      {error}
      {dialog}
    </div>
  );
}

const LOSING_A_SKILL = detailOf(SHARED_AGENT, {
  content: agentContent({ servers: ['logs', 'jira'] }),
  connectedSkills: [
    { id: fixtureId(95), name: 'Handover notes', description: 'Closed to you' },
  ],
});

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Copy record',
  component: Copy,
  args: { record: LOSING_A_SKILL },
  decorators: [
    (Story) => (
      <LibraryParts>
        <Story />
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          '"Copy to yourself": the copy is made at once when nothing is lost. Before it, a dialog names the systems the copier has no right to, the skills closed to them and, for a company record with "All systems", the copier’s own systems that replace it. A refusal stands next to the button.',
      },
    },
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy to yourself' }),
    );
  },
  beforeEach: ({ msw }) => {
    msw.use(choicesHandler, libraryHandler());
  },
});

export const WhatTheCopyLoses = meta.story();

export const AllSystems = meta.story({
  tags: ['!autodocs'],
  args: {
    record: detailOf(SYSTEM_AGENT, {
      content: agentContent({ servers: ['*'] }),
    }),
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
