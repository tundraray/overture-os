import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  agentNode,
  agentPageView,
  conversationView,
  fixtureTime,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';
import { createTestLiveSource } from '@overture-os/ui/testing';

import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };
const THREAD = threadSummary({ id: 'a', title: 'Export' });

const panel = (): HTMLElement | null =>
  screen.queryByRole('complementary', { name: 'Panel' });

/** The pills of the panel, left to right — the pinned Overview first — each as «name» or «name (selected)». */
const pills = (inside: HTMLElement): string[] =>
  within(inside)
    .queryAllByRole('tab')
    .map(
      (tab) =>
        `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? ' (selected)' : ''}`,
    );

/** GET /threads, /threads/:id and /threads/:id/history of the conversations; `views` is read at every request. */
function serveThreads(
  views: () => Record<string, ReturnType<typeof conversationView>>,
) {
  server.use(
    threadListHandler(() =>
      HttpResponse.json(
        threadList(Object.values(views()).map((view) => view.thread)),
      ),
    ),
    http.get(`${API}/api/threads/:id`, ({ params }) =>
      HttpResponse.json(views()[String(params['id'])]?.thread),
    ),
    http.get(`${API}/api/threads/:id/history`, ({ params, request }) => {
      const view = views()[String(params['id'])];

      const afterSeq = Number(
        new URL(request.url).searchParams.get('afterSeq'),
      );

      return HttpResponse.json(
        view === undefined
          ? undefined
          : {
              ...view,
              entries: view.entries.filter((entry) => entry.seq > afterSeq),
            },
      );
    }),
  );
}

const LOG_READER_PAGE = agentPageView({
  agent: { agentId: 'a1', description: 'Log reader', threadId: 'a' },
  entries: [
    historyEntry({
      kind: 'task',
      seq: 1,
      content: { text: 'Read the night logs' },
    }),
  ],
});

describe('feed-widgets / web - integration (jsdom + MSW)', () => {
  // Catches a sub-agent's item that does not open the agent's chat, a status that does not follow the agent's record
  // without a reload, a block that reads the agent's steps, and a block that opens the panel.
  it("the sub-agent's item follows its status live without reading its steps, and its name alone opens its chat as a panel tab", async () => {
    const subagent = (status: 'working' | 'completed') =>
      agentNode({
        agentId: 'a1',
        description: 'Log reader',
        status,
        createdAt: fixtureTime(2),
      });

    let agents = [subagent('working')];

    // The block stands at the call that started the subagent.
    serveThreads(() => ({
      a: conversationView({
        thread: THREAD,
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Why does the export fail?' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: {
              text: '',
              toolCalls: [
                {
                  callId: 'c1',
                  tool: 'start_agent',
                  server: null,
                  args: {},
                  state: 'done',
                  agentIds: ['a1'],
                },
              ],
            },
          }),
          historyEntry({
            kind: 'tool_result',
            seq: 3,
            content: {
              callId: 'c1',
              tool: 'start_agent',
              server: null,
              text: 'Started',
            },
          }),
        ],
        agents,
      }),
    }));

    let stepsRead = 0;

    server.use(
      http.get(`${API}/api/agents/a1/history`, () => {
        stepsRead += 1;
        return HttpResponse.json(LOG_READER_PAGE);
      }),
    );

    const live = createTestLiveSource();
    const user = userEvent.setup();

    renderWithRuntime({
      pathname: '/chat/a',
      media: DESKTOP,
      liveSource: live,
    });

    const block = await screen.findByRole('list', { name: 'One agent' });
    expect(within(block).getByRole('img', { name: 'Working' })).toBeVisible();

    // The agent's record changes: the item follows it without a reload
    agents = [subagent('completed')];
    live.emit('change', { threadId: 'a', kind: 'state' });

    expect(
      await within(block).findByRole('img', { name: 'Completed' }),
    ).toBeInTheDocument();

    expect(stepsRead).toBe(0);
    expect(panel()).toBeNull();

    await user.click(within(block).getByRole('button', { name: 'Log reader' }));
    const shown = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(shown)).toEqual(['Overview', 'Log reader (selected)']);

    expect(
      await within(shown).findByText('Read the night logs'),
    ).toBeInTheDocument();
  });
});
