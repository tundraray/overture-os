import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { ThreadForksResponse } from '@overture-os/contracts';
import { threadSummary } from '@overture-os/contracts/testing';

import {
  ForksMenu,
  ForksMenuItems,
  ForksOverview,
} from '@ui/elements/conversation-forks';
import type { Resource } from '@ui/lib';

import { openByButton } from './open-by-button';

const FORKS = [
  threadSummary({ id: 't2', title: 'Retry with a longer timeout' }),
  threadSummary({ id: 't3', title: null }),
];

const read = (
  status: Resource<ThreadForksResponse>['status'],
): Resource<ThreadForksResponse> => ({
  status,
  data: status === 'ready' ? { threads: FORKS } : undefined,
  error: null,
  reload: fn(),
});

const meta = preview.meta({
  title: 'Blocks/Chat header/Conversation forks',
  parameters: {
    docs: {
      description: {
        component:
          'The forks of a conversation: a count button in the header that opens a menu, and a list in the Overview tab. The button is named with the count; a row of the list is named by the title and the time.',
      },
    },
  },
});

function Menu({ status }: { status: Resource<ThreadForksResponse>['status'] }) {
  return (
    <ForksMenu count={FORKS.length}>
      <ForksMenuItems
        forks={read(status)}
        link={(fork) => <a href={`/chat/${fork.id}`} />}
      />
    </ForksMenu>
  );
}

export const MenuOpen = meta.story({
  render: () => <Menu status="ready" />,
  play: openByButton,
});

export const MenuLoading = meta.story({
  render: () => <Menu status="loading" />,
  play: openByButton,
});

export const MenuFailed = meta.story({
  render: () => <Menu status="error" />,
  play: openByButton,
});

export const Overview = meta.story({
  render: () => (
    <div className="max-w-sm">
      <ForksOverview
        widget={{ status: 'ready', items: FORKS }}
        renderLink={(fork, props) => <a href={`/chat/${fork.id}`} {...props} />}
      />
    </div>
  ),
});
