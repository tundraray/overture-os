// enterprise-access / personal-token web - the connect card (RTL; the card's `onDecide` is its only way out).
// UXRD: docs/features/enterprise-access/uxrd.md v2.9 (CC-01, KD-14, MC-44). Design Doc: design-personal-token.md (§C3 web,
// Security Considerations 9).
//
// Not tested here: the server's check of the decision (DC-3, packages/agents), the OAuth sign-in (a navigation).

import userEvent from '@testing-library/user-event';
import {
  AGENTS_CONNECT_CONFIRMATION,
  DecisionRequestSchema,
  type DecisionRequest,
} from '@overture-os/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ThreadsApiClient } from '@overture-os/client';
import { agentPageView, confirmation } from '@overture-os/contracts/testing';
import { createFeedStore } from '@overture-os/client';
import { render, screen, ShellServicesProvider } from '../../../test-support';
import { ConnectCardView } from '../../../connect-card';
import { WaitingFrameContext } from '../../../card-parts';
import { createAnnouncerStore } from '../../../announcer-store';
import { FeedProvider } from '../feed/feed-context';
import { ConnectCard } from './connect-card';

const TOKEN = 'glpat-known-value';

describe('ConnectCard (CC-01, KD-14)', () => {
  // AC-42.2, AC-42.5, Security 9. Catches: a token that stays in the field after a refused send (it must be pasted
  //   again and never kept on the page); a token sent anywhere but the decision's body, or a «Connect» without it;
  //   «Not now» that sends a token or approves.
  it('«Connect» sends the token only in the decision and empties the field whatever the outcome; «Not now» declines', async () => {
    const sent: DecisionRequest[] = [];
    const state = { refuse: true };
    const onDecide = async (decision: DecisionRequest): Promise<void> => {
      // What leaves the card must pass the contract as it is.
      expect(DecisionRequestSchema.parse(decision)).toEqual(decision);
      sent.push(decision);
      if (state.refuse) throw new Error('404 MCP_SERVER_NOT_FOUND');
    };
    const feed = createFeedStore({
      source: { kind: 'agent', agentId: 'a1' },
      // The card takes only its conversation from the feed.
      api: {
        getAgentPage: async () => agentPageView(),
      } as unknown as ThreadsApiClient,
      announcer: createAnnouncerStore(),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    await feed.load();
    const user = userEvent.setup();
    render(
      <FeedProvider feed={feed}>
        <WaitingFrameContext.Provider
          value={{
            head: null,
            matter: null,
            expanded: true,
            bodyId: 'body',
            fold: () => undefined,
          }}
        >
          <ConnectCard
            byChat
            onDecide={onDecide}
            confirmation={confirmation({
              decisionId: 'c1',
              kind: AGENTS_CONNECT_CONFIRMATION,
              tool: 'connect_server',
              server: 'tracker',
              args: { server: 'tracker' },
              content: {
                server: 'tracker',
                url: 'https://tracker.example/mcp',
                mode: 'token',
              },
            })}
          />
        </WaitingFrameContext.Provider>
      </FeedProvider>,
      { wrapper: ShellServicesProvider },
    );
    const field = screen.getByLabelText('Personal token tracker');
    const connect = screen.getByRole('button', { name: 'Connect' });

    // Empty field: «Connect» says why it is unavailable and sends nothing
    expect(connect).toHaveAttribute('aria-disabled', 'true');
    expect(connect).toHaveAccessibleDescription('Paste a token first');
    await user.click(connect);
    expect(sent).toEqual([]);

    // A refused send: the token went in the body, the field is empty, the card says to paste it again
    await user.type(field, TOKEN);
    await user.click(connect);
    expect(sent).toEqual([{ approve: true, token: TOKEN }]);
    expect(field).toHaveValue('');
    expect(
      await screen.findByText(
        "Couldn't connect tracker. Paste the token again.",
      ),
    ).toBeInTheDocument();

    // Enter in the field sends the card; a taken send also leaves the field empty
    state.refuse = false;
    await user.type(field, `${TOKEN}{Enter}`);
    expect(sent[1]).toEqual({ approve: true, token: TOKEN });
    expect(field).toHaveValue('');

    // «Not now» declines without a token
    await user.type(field, TOKEN);
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(sent[2]).toEqual({ approve: false });
  });

  it('starts and cancels browser sign-in without deciding for the user', async () => {
    const begin = vi.fn(async () => {});
    const cancel = vi.fn();
    const onDecide = vi.fn(async () => {});
    const request = confirmation({
      decisionId: 'oauth1',
      kind: AGENTS_CONNECT_CONFIRMATION,
      content: {
        server: 'tracker',
        url: 'https://tracker.example/mcp',
        mode: 'oauth',
      },
    });
    function card(pending: boolean) {
      return (
        <WaitingFrameContext.Provider
          value={{
            head: null,
            matter: null,
            expanded: true,
            bodyId: 'body',
            fold: () => undefined,
          }}
        >
          <ConnectCardView
            byChat
            confirmation={request}
            onDecide={onDecide}
            onConnected={() => undefined}
            oauth={{ begin, cancel, pending, failed: false }}
          />
        </WaitingFrameContext.Provider>
      );
    }
    const user = userEvent.setup();
    const { rerender } = render(card(false));
    await user.click(
      screen.getByRole('button', { name: 'Sign in to tracker' }),
    );
    expect(begin).toHaveBeenCalledOnce();
    rerender(card(true));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(onDecide).not.toHaveBeenCalled();
    rerender(card(false));
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDecide).toHaveBeenCalledWith({ approve: false });
  });
});
