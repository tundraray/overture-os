import userEvent from '@testing-library/user-event';
import {
  AGENTS_CLI_START_CONFIRMATION,
  type DecisionRequest,
  type FileSummary,
  type PreparedPlace,
} from '@overture-os/contracts';
import { createFeedStore, type ThreadsApiClient } from '@overture-os/client';
import {
  confirmation,
  conversationView,
  historyEntry,
} from '@overture-os/contracts/testing';
import { describe, expect, it, vi } from 'vitest';
import type { CliOnComputer } from '../../../app-platform';
import { createAnnouncerStore } from '../../../announcer-store';
import { WaitingFrameContext } from '../../../card-parts';
import {
  render,
  screen,
  ShellServicesProvider,
  waitFor,
} from '../../../test-support';
import { TestAppPlatform } from '../../../testing/app-platform';
import { TooltipProvider } from '../../../tooltip';
import {
  FeedProvider,
  FeedRuntimeProvider,
  useFeed,
} from '../feed/feed-context';
import { useFeedRuntime } from '../feed/use-feed-runtime';
import { CliStartCard } from './cli-start-card';

const fileOf = (id: string, name: string): FileSummary => ({
  id,
  name,
  mediaType: 'text/plain',
  kind: 'text',
  size: 10,
});
const NAMED = fileOf('3b6c9b1e-52a8-4a8e-9d0c-1f8f0f6f0a01', 'report.txt');
const OTHER = fileOf('3b6c9b1e-52a8-4a8e-9d0c-1f8f0f6f0a02', 'draft.txt');

/** Draws `children` over the feed's own runtime. */
function Runtime({ children }: { children: React.ReactNode }) {
  const runtime = useFeedRuntime(useFeed(), {});
  return (
    <FeedRuntimeProvider runtime={runtime}>{children}</FeedRuntimeProvider>
  );
}

/** The card of a task for Claude Code outside a project, in a conversation with two attached files. */
async function openCard({
  place = { status: 'ready' },
  ready = true,
}: { place?: PreparedPlace; ready?: boolean } = {}) {
  const steps: unknown[] = [];
  const state = () =>
    Promise.resolve(
      ready
        ? {
            status: 'ready' as const,
            version: '2.1.0',
            account: null,
            models: [],
          }
        : { status: 'missing' as const },
    );
  const computer: CliOnComputer = {
    state,
    check: state,
    chooseFolder: () => Promise.resolve('C:/work'),
    placeOf: () => Promise.resolve(null),
    preparePlace: (placeId, source, files) => {
      steps.push(['computer', placeId, source, files.map(({ name }) => name)]);
      return Promise.resolve(place);
    },
  };
  const view = conversationView({
    entries: [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { files: [NAMED, OTHER] },
      }),
    ],
  });
  const feed = createFeedStore({
    source: { kind: 'thread', threadId: view.thread.id },
    api: {
      getConversation: () => Promise.resolve(view),
    } as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  await feed.load();
  render(
    <TestAppPlatform overrides={{ cliOnComputer: computer }}>
      <ShellServicesProvider>
        <TooltipProvider>
          <FeedProvider feed={feed}>
            <Runtime>
              <WaitingFrameContext.Provider
                value={{
                  head: null,
                  expanded: true,
                  bodyId: 'body',
                  fold: vi.fn(),
                }}
              >
                <CliStartCard
                  confirmation={confirmation({
                    decisionId: 'd1',
                    kind: AGENTS_CLI_START_CONFIRMATION,
                    agentId: view.chat.rootAgentId ?? '',
                    content: {
                      executor: 'claude_code',
                      task: 'Fix the tests',
                      files: [NAMED],
                      placeId: 'root:call',
                    },
                  })}
                  byChat
                  onDecide={(decision: DecisionRequest) => {
                    steps.push(['server', decision]);
                    return Promise.resolve();
                  }}
                />
              </WaitingFrameContext.Provider>
            </Runtime>
          </FeedProvider>
        </TooltipProvider>
      </ShellServicesProvider>
    </TestAppPlatform>,
  );
  return { user: userEvent.setup(), steps };
}

const startButton = () => screen.getByRole('button', { name: 'Start' });

describe('the card that hands work to a CLI', () => {
  // Catches: the CLI started before its folder and files are on the computer, or with a file the user did not check.
  it('prepares the folder with the checked files and only then agrees to the corrected task', async () => {
    const { user, steps } = await openCard();

    await waitFor(() =>
      expect(startButton()).toHaveAccessibleDescription(
        'Choose the folder Claude Code will work in',
      ),
    );
    await user.click(startButton());
    expect(steps).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Choose folder' }));
    await user.click(screen.getByRole('checkbox', { name: /report\.txt/ }));
    await user.click(screen.getByRole('checkbox', { name: /draft\.txt/ }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.type(screen.getByRole('textbox', { name: 'Task' }), ' first');
    await user.click(screen.getByRole('button', { name: 'Run with edits' }));

    expect(steps).toEqual([
      ['computer', 'root:call', { folder: 'C:/work' }, ['draft.txt']],
      [
        'server',
        {
          approve: true,
          args: { task: 'Fix the tests first', files: [OTHER.id] },
        },
      ],
    ]);
  });

  // Catches: a CLI started in a folder that is not there or without the file it was promised.
  it.each<{ place: PreparedPlace; text: string }>([
    {
      place: { status: 'folder_unavailable' },
      text: 'The folder is unavailable: C:/work',
    },
    {
      place: {
        status: 'file_not_saved',
        file: 'report.txt',
        reason: 'No space',
      },
      text: "Couldn't save report.txt on the computer: No space. Claude Code was not started.",
    },
  ])(
    'names the reason and starts nothing: $place.status',
    async ({ place, text }) => {
      const { user, steps } = await openCard({ place });

      await user.click(screen.getByRole('button', { name: 'Choose folder' }));
      await user.click(startButton());

      expect(await screen.findByText(text)).toBeVisible();
      expect(steps).toHaveLength(1);
    },
  );

  // Catches: a start offered while the program is not installed, or a card that cannot be declined then.
  it('starts nothing without the program and can still be declined', async () => {
    const { user, steps } = await openCard({ ready: false });

    await user.click(screen.getByRole('button', { name: 'Choose folder' }));
    expect(await screen.findByText('Claude Code: Not installed')).toBeVisible();
    await user.click(startButton());
    await user.click(screen.getByRole('button', { name: 'Decline' }));

    expect(steps).toEqual([['server', { approve: false }]]);
  });
});
