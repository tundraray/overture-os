import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { createFeedStore, type ThreadsApiClient } from '@overture-os/client';
import type { GrantedTool, ToolPair } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { createAnnouncerStore } from '../../../lib/announcer-store';
import { ShellServicesContext } from '../../../lib/shell/shell-services';
import {
  createTestShellServices,
  render,
  screen,
  waitFor,
} from '../../../test-support';
import { FeedProvider, useFeedSelector } from '../../chat/feed/feed-context';

import { GrantedToolsWidget } from './granted-tools-widget';

const NO_TOOLS: GrantedTool[] = [];

function GrantedOfFeed() {
  const items = useFeedSelector(
    ({ view }) => (view?.kind === 'thread' ? view.grantedTools : NO_TOOLS),
    NO_TOOLS,
  );

  return <GrantedToolsWidget widget={{ status: 'ready', items }} />;
}

// Catches: a refused permission that cannot be tried again or is announced as revoked, and a revocation that takes
//   another row away.
it('keeps a refused permission available for retry, then removes only the revoked row', async () => {
  let grantedTools: GrantedTool[] = [
    { server: 'training', tool: 'note', title: 'Save a note' },
    { server: 'training', tool: 'draft', title: null },
  ];

  let refuse = true;

  const api = {
    getConversation: () => Promise.resolve(conversationView({ grantedTools })),
    revokeTool: async (_threadId: string, { server, tool }: ToolPair) => {
      if (refuse) throw new Error('refused');

      grantedTools = grantedTools.filter(
        (row) => row.server !== server || row.tool !== tool,
      );
    },
  };

  const feed = createFeedStore({
    source: { kind: 'thread', threadId: 't1' },
    // The widget's only calls: the read of the view and the revocation.
    api: api as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });

  await feed.load();
  const services = createTestShellServices();

  const announced = () =>
    services.announcer.getState().queue.map(({ announcement }) => announcement);

  const user = userEvent.setup();

  render(
    <ShellServicesContext.Provider value={services}>
      <FeedProvider feed={feed}>
        <GrantedOfFeed />
      </FeedProvider>
    </ShellServicesContext.Provider>,
  );

  const name = 'Revoke permission: Save a note, training';

  await user.click(screen.getByRole('button', { name }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    "Couldn't revoke. Try again.",
  );

  expect(announced()).toEqual([]);

  refuse = false;
  await user.click(screen.getByRole('button', { name }));

  await waitFor(() =>
    expect(screen.queryByRole('button', { name })).toBeNull(),
  );

  expect(
    screen.getByRole('button', { name: 'Revoke permission: draft, training' }),
  ).toBeEnabled();

  await waitFor(() =>
    expect(announced()).toEqual([
      { key: 'announce.toolRevoked', values: { tool: 'Save a note' } },
    ]),
  );
});
