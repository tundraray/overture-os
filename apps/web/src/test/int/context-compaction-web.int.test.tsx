// context-compaction / manual compaction Integration Test - Design Doc: docs/features/context-compaction/design-core.md (KD-10, Flow 4);
//   plan docs/features/context-compaction/core/20261205-feature-context-compaction-manual.md.
// Test Type: Integration (Vitest + RTL + MSW, jsdom, the real shell over its services)
//
// Harness: renderWithRuntime from '@/test/render-with-runtime', MSW from '@/test/msw-server'.
// Mock boundary: the network (MSW), the live event source and next/navigation. Real: the feed store, the composer and its `/` list.
// Proven elsewhere and not repeated here: the palette's command by `compactable` (`palette-commands.test.ts`); when the server offers
//   compaction and refuses it with 409 (API e2e).

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ConversationView } from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { historyEntry } from '@overture-os/contracts/testing';
import { conversationView, threadList, threadSummary } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD = threadSummary({ id: 'k1', title: 'Quarter review' });

/** An idle conversation with an answer; `compactable` as the server says. */
const viewOf = (compactable: boolean): ConversationView => {
  const view = conversationView({
    thread: THREAD,
    entries: [
      historyEntry({ kind: 'task', seq: 1, content: { text: 'Sum up Q3' } }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Q3 closed above plan.' },
      }),
    ],
  });
  return { ...view, chat: { ...view.chat, compactable } };
};

describe('context-compaction / web - «Compact context» in the `/` list', () => {
  // KD-10, Flow 4. Catches: the row offered while the view is not `compactable`, choosing it not sending `POST .../compact`, a 409
  //   `COMPACT_NOT_AVAILABLE` (the screen behind the server) left without a re-read, so the stale row stays, or shown as an error.
  it.each([
    { name: 'accepted (202)', status: 202 },
    { name: 'refused as no longer available (409)', status: 409 },
  ])(
    'the row shows only while compactable; chosen, it compacts and the view is re-read: $name',
    async ({ status }) => {
      let compactable = true;
      const compacts: string[] = [];
      server.use(
        threadListHandler(() => HttpResponse.json(threadList([THREAD]))),
        http.get(`${API}/api/threads/k1`, () => HttpResponse.json(THREAD)),
        http.get(`${API}/api/threads/k1/history`, () =>
          HttpResponse.json(viewOf(compactable)),
        ),
        http.post(`${API}/api/threads/k1/compact`, ({ request }) => {
          compacts.push(request.method);
          // Either way the next read says the command is not offered: compacted now, or already not compactable.
          compactable = false;
          return status === 202
            ? new HttpResponse(null, { status })
            : HttpResponse.json(
                {
                  statusCode: 409,
                  message: 'Compaction is not available now',
                  errorCode: 'COMPACT_NOT_AVAILABLE',
                },
                { status },
              );
        }),
      );
      const user = userEvent.setup();
      renderWithRuntime({ pathname: '/chat/k1' });
      await screen.findByText('Q3 closed above plan.');
      const field = screen.getByRole('textbox', { name: 'Message' });

      await user.type(field, '/');
      await user.click(
        await screen.findByRole('option', { name: /Compact context/ }),
      );

      await waitFor(() => expect(compacts).toEqual(['POST']));
      expect(field).toHaveValue('');
      await user.clear(field);
      await user.type(field, '/');
      await screen.findByRole('option', { name: /Schedule/ });
      await waitFor(() =>
        expect(
          screen.queryByRole('option', { name: /Compact context/ }),
        ).toBeNull(),
      );
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );
});
