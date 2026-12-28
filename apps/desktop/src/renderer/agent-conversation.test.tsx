import { afterEach, expect, it, vi } from 'vitest';
import type { LiveEvent } from '@overture-os/contracts';
import { agentPageView, historyEntry } from '@overture-os/contracts/testing';
import { createPanelStore } from '@overture-os/client';
import { formats, uiMessages } from '@overture-os/ui';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntlProvider } from 'use-intl';
import { AgentConversation } from './agent-conversation';
import { logger } from './logger';

afterEach(() => vi.unstubAllGlobals());

// Catches: a reconnect that loses the typed message, sends it twice or leaves the agent's old answers on screen.
it('keeps an unsent message and its send key over a reconnect and reads the agent again', async () => {
  const sent: { text: string; key: string }[] = [];
  const listeners = new Set<(id: string, event: LiveEvent) => void>();
  let answer = 'Before the break';
  vi.stubGlobal('desktop', {
    onEvent: () => () => {},
    onAgentEvent(listener: (id: string, event: LiveEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watchAgent: async (id: string) => {
      for (const listener of listeners)
        listener(id, { type: 'ready', data: {} });
    },
    unwatchAgent: async () => {},
    getAgentPage: async (_id: string, query: { afterSeq?: number }) => {
      const seq = answer === 'Before the break' ? 1 : 2;
      return agentPageView({
        entries:
          (query.afterSeq ?? 0) < seq
            ? [
                historyEntry({
                  kind: 'user_message',
                  seq,
                  content: { text: answer },
                }),
              ]
            : [],
      });
    },
    sendAgentMessage: async (_id: string, text: string, key: string) => {
      sent.push({ text, key });
      if (sent.length === 1) throw new Error('The server is unavailable.');
    },
  });
  const panel = createPanelStore({ logger, storage: () => sessionStorage });
  const view = (connected: boolean) => (
    <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
      <AgentConversation
        tab={{ kind: 'agent', agentId: 'a1', name: 'researcher' }}
        connected={connected}
        panel={panel}
        owner="t1"
        openThread={async () => {}}
        target={null}
        onClose={() => {}}
      />
    </IntlProvider>
  );
  const { rerender } = render(view(true));
  await screen.findByText('Before the break');
  const field = screen.getByRole('textbox');
  await userEvent.type(field, 'Check the totals{Enter}');
  await waitFor(() => expect(sent).toHaveLength(1));

  rerender(view(false));
  answer = 'After the break';
  await act(async () => rerender(view(true)));

  await screen.findByText('After the break');
  expect(screen.getByRole('textbox')).toHaveValue('Check the totals');
  await userEvent.type(screen.getByRole('textbox'), '{Enter}');
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
  expect(sent).toEqual([
    { text: 'Check the totals', key: sent[0].key },
    { text: 'Check the totals', key: sent[0].key },
  ]);
});
