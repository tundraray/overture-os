// chat-library / phase 2 - the conversation's composer over a feed runtime: "Interrupt" is the library's cancel and
// every send goes through the form (unit: a real FeedStore over a stub api, the shell's real services).
// PRD: docs/features/chat-library/prd.md (AC-08.1, FR-09); design: agent-platform design-web.md KD-1.
//
// Not tested: the queue tray (queue-tray), the store's own send and interrupt (feed-store tests), the library's queue
// adapter (use-feed-runtime.test.tsx).

import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import userEvent from '@testing-library/user-event';
import { AssistantRuntimeProvider } from '@assistant-ui/react';
import type { ChipRecord, ConversationView } from '@overture-os/contracts';
import type { ThreadsApiClient } from '@overture-os/client';
import {
  confirmation,
  currentUser,
  conversationView,
} from '@overture-os/contracts/testing';

import {
  NEW_THREAD_TARGET,
  type Pill,
  type SendFailure,
  createFeedStore,
  type FeedStore,
} from '@overture-os/client';
import { TooltipProvider } from '../../../tooltip';
import { createAnnouncerStore } from '../../../announcer-store';
import {
  ShellServicesContext,
  type ShellServices,
} from '../../../lib/shell/shell-services';
import { FeedProvider } from '../feed/feed-context';
import { sendFromSeat, useFeedRuntime } from '../feed/use-feed-runtime';
import { Composer } from './composer.aui';
import {
  act,
  render,
  screen,
  waitFor,
  createTestShellServices,
} from '../../../test-support';

const LOGS: ChipRecord = {
  id: '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40',
  kind: 'agent',
  name: 'Log review',
};
const OUTAGE: Pill = {
  ref: { kind: 'conversation', id: '9c1e7b40-2f5a-4d8e-a3b6-1e0f4c7d2a95' },
  title: 'Payment outage',
};

function stubApi(view: ConversationView) {
  return {
    getConversation: vi.fn(() => Promise.resolve(view)),
    sendThreadMessage: vi.fn(() => Promise.resolve({ messageId: 'm-1' })),
    interruptThread: vi.fn(() =>
      Promise.resolve({ outcome: 'interrupted' as const }),
    ),
  };
}

async function loadedFeed(
  view: ConversationView,
  api: ReturnType<typeof stubApi>,
): Promise<FeedStore> {
  const feed = createFeedStore({
    source: { kind: 'thread', threadId: view.thread.id },
    api: api as unknown as ThreadsApiClient,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  await feed.load();
  return feed;
}

/** The conversation's place: its runtime sends from its seat, as the thread's and the beside tab's do. */
function Place({
  feed,
  services,
  target,
  ...field
}: {
  feed: FeedStore;
  services: ShellServices;
  target: string;
} & Partial<ComponentProps<typeof Composer>>) {
  const runtime = useFeedRuntime(
    feed,
    services.slots.feedWidgets.tools,
    (text) =>
      sendFromSeat(feed, text, { composerSeed: services.composerSeed, target }),
  );
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Composer
        sendBlocked={false}
        placeholder="Ask"
        chip={null}
        savedTarget={target}
        {...field}
      />
    </AssistantRuntimeProvider>
  );
}

async function renderPlace(
  status: 'working' | 'idle',
  services = createTestShellServices(),
  decisions: ConversationView['decisions'] = [],
) {
  const view = conversationView({
    chat: { ...conversationView().chat, status },
    decisions,
  });
  const api = stubApi(view);
  const feed = await loadedFeed(view, api);
  const target = view.thread.id;
  const submitted = renderFeed(feed, services, target);
  return { api, services, target, submitted, threadId: view.thread.id };
}

/** The composer over a loaded feed; returns the spy of its form's submits. */
function renderFeed(feed: FeedStore, services: ShellServices, target: string) {
  const submitted = vi.fn();
  render(
    <ShellServicesContext.Provider value={services}>
      <FeedProvider feed={feed}>
        <TooltipProvider>
          {/* React's submit bubbles: a form submit of the composer reaches this wrapper. */}
          <div onSubmit={submitted}>
            <Place feed={feed} services={services} target={target} />
          </div>
        </TooltipProvider>
      </FeedProvider>
    </ShellServicesContext.Provider>,
  );
  return submitted;
}

describe('Composer - "Interrupt" is the library cancel of this place (AC-08.1, AC-08.2)', () => {
  // Catches: the cancel going to the library's local cancel instead of this feed's interrupt, clearing the field, or
  //   standing while the agent is idle.
  it('while the agent works «Interrupt» interrupts this conversation and keeps the typed text', async () => {
    const user = userEvent.setup();
    const { api, threadId } = await renderPlace('working');
    const field = screen.getByRole('textbox', { name: 'Message' });
    await user.type(field, 'keep me');

    await user.click(screen.getByRole('button', { name: 'Interrupt' }));

    await waitFor(() =>
      expect(api.interruptThread).toHaveBeenCalledWith(threadId),
    );
    expect(field).toHaveValue('keep me');
    expect(api.sendThreadMessage).not.toHaveBeenCalled();
  });

  // Catches: the button missing over the idle assistant's own open card, or doing nothing because the thread is not running.
  it('an idle agent with its own card open is interrupted too', async () => {
    const user = userEvent.setup();
    const { api, threadId } = await renderPlace('idle', undefined, [
      confirmation({
        decisionId: 'd1',
        agentId: conversationView().chat.rootAgentId,
      }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Interrupt' }));

    expect(api.interruptThread).toHaveBeenCalledWith(threadId);
  });

  it('an idle agent has no «Interrupt», a card of its sub-agent included', async () => {
    await renderPlace('idle', undefined, [
      confirmation({ decisionId: 'd1', agentId: 'sub-agent' }),
    ]);
    expect(
      screen.getByRole('textbox', { name: 'Message' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Interrupt' })).toBeNull();
  });
});

describe('Composer - Ctrl/⌘+Shift+Enter goes through the form (FR-09, agent-platform KD-1)', () => {
  // Catches: the combination taking the library's `steer` path past the form, which takes the chip, pills, files and
  //   quote of the message.
  it.each([
    {
      row: 'Ctrl+Shift+Enter',
      keys: '{Control>}{Shift>}{Enter}{/Shift}{/Control}',
    },
    { row: '⌘+Shift+Enter', keys: '{Meta>}{Shift>}{Enter}{/Shift}{/Meta}' },
  ])(
    '$row to a working agent sends the text with its chip and pill through the form',
    async ({ keys }) => {
      const user = userEvent.setup();
      const { api, services, target, submitted, threadId } =
        await renderPlace('working');
      services.composerSeed.put(target, { record: LOGS });
      services.composerSeed.addPills(target, [OUTAGE]);
      await user.type(
        screen.getByRole('textbox', { name: 'Message' }),
        'later',
      );

      await user.keyboard(keys);

      await waitFor(() =>
        expect(api.sendThreadMessage).toHaveBeenCalledWith(
          threadId,
          'later',
          expect.any(String),
          expect.objectContaining({
            tools: [{ kind: 'agent', id: LOGS.id }],
            mentions: [OUTAGE.ref],
          }),
        ),
      );
      expect(submitted).toHaveBeenCalledTimes(1);
    },
  );
});

/** The services of a page signed in as the fixture user. */
function signedInServices(): ShellServices {
  const services = createTestShellServices();
  services.currentUser.setState({ user: currentUser() });
  return services;
}

// Catches: a text appended before the field opened replacing the draft saved in the browser, or an open field losing
// what is typed in it or the order of two texts.
describe('Composer - a waiting text goes after the draft', () => {
  it('a field not opened on this page keeps its saved draft, and a second text goes after the first', async () => {
    const target = conversationView().thread.id;
    const before = signedInServices().composerSeed;
    before.open(target);
    before.type(target, 'Add a filter');
    before.put(target, { record: LOGS });
    before.addPills(target, [OUTAGE]);
    before.quote(target, { text: 'upstream stopped', messageId: 'm1' });

    const services = signedInServices();
    services.composerSeed.append(target, 'Fix the first');
    await renderPlace('idle', services);

    const field = screen.getByRole('textbox', { name: 'Message' });
    await waitFor(() =>
      expect(field).toHaveValue('Add a filter\n\nFix the first'),
    );
    act(() => services.composerSeed.append(target, 'Fix the second'));
    await waitFor(() =>
      expect(field).toHaveValue(
        'Add a filter\n\nFix the first\n\nFix the second',
      ),
    );
    const { chips, pills, quotes } = services.composerSeed.getState();
    expect(chips.get(target)).toEqual([LOGS]);
    expect(pills.get(target)).toEqual([OUTAGE]);
    expect(quotes.get(target)?.text).toBe('upstream stopped');
  });

  it('an empty field takes the text alone', async () => {
    const services = signedInServices();
    const { target } = await renderPlace('idle', services);

    act(() => services.composerSeed.append(target, 'Fix the first'));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
        'Fix the first',
      ),
    );
  });
});

// Catches: a refused message doubled in a field that already opened with it as its saved draft.
describe('Composer - the text of a refused message comes back once', () => {
  it.each([
    {
      row: 'a field opened with the same draft',
      draft: 'Make a plan',
      shown: 'Make a plan',
    },
    {
      row: 'a field opened with the text already put before what was typed',
      draft: 'Make a plan\nAnd a budget',
      shown: 'Make a plan\nAnd a budget',
    },
    {
      row: 'a field with another text, which stays after it',
      draft: 'And a budget',
      shown: 'Make a plan\nAnd a budget',
    },
  ])('$row', async ({ draft, shown }) => {
    const view = conversationView();
    const target = view.thread.id;
    const before = signedInServices().composerSeed;
    before.open(target);
    before.type(target, draft);
    const feed = await loadedFeed(view, {
      ...stubApi(view),
      sendThreadMessage: vi.fn(() => Promise.reject(new Error('refused'))),
    });
    await expect(feed.send('Make a plan')).rejects.toThrow('refused');

    renderFeed(feed, signedInServices(), target);

    expect(
      await screen.findByText("Couldn't send the message. Try again."),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(shown);
  });

  // Catches: the refused text put in the new chat's field before it opens, so that its saved draft — the text with
  // what was typed after it — is not taken and is then saved over.
  it('a new chat opened after its refusal shows the draft with what was typed after the refused text', async () => {
    const services = signedInServices();
    services.composerSeed.type(NEW_THREAD_TARGET, 'Make a plan\nAnd a budget');
    const view = conversationView();
    const feed = await loadedFeed(view, stubApi(view));
    const failure: SendFailure = {
      text: 'Make a plan',
      files: [],
      uploadFailed: false,
      sendKey: 'k-1',
      cause: new Error('refused'),
      context: { where: 'first_message' },
    };
    const page = (own: boolean) => (
      <ShellServicesContext.Provider value={services}>
        <FeedProvider feed={null}>
          <TooltipProvider>
            <Place
              feed={feed}
              services={services}
              target={NEW_THREAD_TARGET}
              textTarget={own ? NEW_THREAD_TARGET : view.thread.id}
              savedTarget={own ? NEW_THREAD_TARGET : undefined}
              newThreadFailure={failure}
            />
          </TooltipProvider>
        </FeedProvider>
      </ShellServicesContext.Provider>
    );

    // The runtime shows the new chat's field while the page still stands on the removed conversation.
    const { rerender } = render(page(false));
    rerender(page(true));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
        'Make a plan\nAnd a budget',
      ),
    );
    expect(services.composerSeed.getState().typed.get(NEW_THREAD_TARGET)).toBe(
      'Make a plan\nAnd a budget',
    );
  });
});
