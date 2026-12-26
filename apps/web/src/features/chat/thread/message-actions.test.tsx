import { act, render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { describe, expect, it, vi } from 'vitest';
import { Thread } from '@/features/chat/thread/thread.aui';
import type { ThreadComponents } from '@/features/chat/thread/thread-context';
import { Announcer } from '@/components/announcer';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createShellServices } from '@/features/shell/create-shell-services';
import { type ShellServices } from '@/lib/shell/shell-services';

const COPY = 'Copy';

const TWO_EXCHANGES: readonly ThreadMessageLike[] = [
  { id: 'u1', role: 'user', content: 'First question' },
  { id: 'a1', role: 'assistant', content: 'First answer' },
  { id: 'u2', role: 'user', content: 'Second question' },
  { id: 'a2', role: 'assistant', content: 'Second answer' },
];

const IDLE_ADAPTER: ChatModelAdapter = {
  async run() {
    return { content: [{ type: 'text', text: 'Reply' }] };
  },
};

function Harness({
  adapter,
  initialMessages,
  services,
  components,
}: {
  adapter: ChatModelAdapter;
  initialMessages: readonly ThreadMessageLike[];
  services: ShellServices;
  components?: ThreadComponents;
}) {
  const runtime = useLocalRuntime(adapter, { initialMessages });
  return (
    <ShellServicesContext.Provider value={services}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TooltipProvider>
          <Thread components={components} />
        </TooltipProvider>
      </AssistantRuntimeProvider>
      <div data-testid="announcer">
        <Announcer announcer={services.announcer} />
      </div>
    </ShellServicesContext.Provider>
  );
}

function renderThread(
  initialMessages: readonly ThreadMessageLike[],
  adapter: ChatModelAdapter = IDLE_ADAPTER,
  components?: ThreadComponents,
) {
  const services = createShellServices();
  return {
    ...render(
      <Harness
        adapter={adapter}
        initialMessages={initialMessages}
        services={services}
        components={components}
      />,
    ),
    services,
  };
}

/** Message roots of the feed in document order. */
function messageRoots(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      '[data-role="user"], [data-role="assistant"]',
    ),
  );
}

type Gate = { open: () => void; wait: Promise<void> };

function createGate(): Gate {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

// improvements IM-13: «Edit» and the branch buttons come only from the conversation's overrides (main-view.tsx);
//   a thread without them — a sub-agent's chat — keeps «Copy» alone.
describe('Message action bar — without overrides only «Copy», always reachable (AC-08.6; D-13, TH-10)', () => {
  it('without action overrides (the chat of a sub-agent) every message has only «Copy»; edit, reload, more, export and the branch picker are gone', async () => {
    const user = userEvent.setup();
    const { container } = renderThread(TWO_EXCHANGES);

    const roots = messageRoots(container);
    expect(roots.map((root) => root.dataset.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    for (const root of roots) {
      expect(within(root).getAllByRole('button', { name: COPY })).toHaveLength(
        1,
      );
      expect(within(root).getAllByRole('button')).toHaveLength(1);
    }
    for (const forbidden of [
      /edit/i,
      /refresh/i,
      /regenerate/i,
      /more/i,
      /export/i,
      /previous/i,
      /next/i,
    ]) {
      expect(screen.queryByRole('button', { name: forbidden })).toBeNull();
    }
    expect(container).not.toHaveTextContent(/\d+\s*\/\s*\d+/);

    await user.dblClick(screen.getByText('First question'));
    expect(screen.getAllByRole('textbox')).toEqual([
      screen.getByRole('textbox', { name: 'Message' }),
    ]);
    expect(screen.getByText('First question')).toBeInTheDocument();
  });

  // chat-library AC-07.2: while the feed's own agent works no message has its actions; they come back when it ends.
  it('during a run no message has «Copy»; every message has it again once the run ends', async () => {
    const user = userEvent.setup();
    const gate = createGate();
    const adapter: ChatModelAdapter = {
      async *run() {
        yield { content: [{ type: 'text', text: 'Partial' }] };
        await gate.wait;
        yield { content: [{ type: 'text', text: 'Partial answer' }] };
      },
    };
    const { container } = renderThread(TWO_EXCHANGES.slice(0, 2), adapter);

    await user.type(
      screen.getByRole('textbox', { name: 'Message' }),
      'New question{Enter}',
    );
    expect(await screen.findByText('Partial')).toBeInTheDocument();

    const running = messageRoots(container);
    expect(running.map((root) => root.dataset.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(screen.queryByRole('button', { name: COPY })).toBeNull();

    await act(async () => {
      gate.open();
    });
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    await waitFor(() => {
      for (const root of messageRoots(container))
        expect(
          within(root).getByRole('button', { name: COPY }),
        ).toBeInTheDocument();
    });
  });

  it('«Copy» writes the text of its message to the clipboard and announces «Copied» through the shell announcer', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const { container } = renderThread(TWO_EXCHANGES);
    const announcer = screen.getByTestId('announcer');
    expect(announcer.textContent).toBe('');

    for (const [index, text] of [
      [1, 'First answer'],
      [0, 'First question'],
    ] as const) {
      const message = messageRoots(container)[index];
      // UXRD «Announcements»: one live region per page — the message itself holds none.
      expect(within(message).queryByRole('status')).toBeNull();

      await user.click(within(message).getByRole('button', { name: COPY }));

      expect(writeText).toHaveBeenLastCalledWith(text);
      await waitFor(() => expect(announcer).toHaveTextContent('Copied'));
    }
  });

  it('a refused clipboard shows a notice and announces nothing', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new DOMException('denied', 'NotAllowedError'),
    );
    renderThread(TWO_EXCHANGES);
    render(<Toaster />);

    await user.click(screen.getAllByRole('button', { name: COPY })[0]);

    expect(await screen.findByText("Couldn't copy")).toBeInTheDocument();
    expect(screen.getByTestId('announcer').textContent).toBe('');
  });
});

describe('Message action bar — replies without text (TH-10 «Reply without text», «Empty reply»)', () => {
  // Catches: a waiting call's reply keeps an action row of its own, where «Link to message» stands alone under the call.
  it('a reply with only a tool call renders the call but has no «Copy» and no action row', () => {
    const { container } = renderThread([
      { id: 'u1', role: 'user', content: 'Find it' },
      {
        id: 'a1',
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'search',
            args: { q: 'x' },
            result: { ok: true },
          },
        ],
      },
      { id: 'u2', role: 'user', content: 'More' },
      { id: 'a2', role: 'assistant', content: '   ' },
    ]);

    const roots = messageRoots(container);
    expect(
      // One call is its own row, named by the tool (run-activity.md: a series of one step).
      within(roots[1]).getByRole('button', { name: /search/ }),
    ).toBeInTheDocument();
    expect(within(roots[1]).queryByRole('button', { name: COPY })).toBeNull();
    expect(within(roots[3]).queryByRole('button', { name: COPY })).toBeNull();
    for (const reply of [roots[1], roots[3]])
      expect(
        reply.querySelector('[data-slot="aui_assistant-message-footer"]'),
      ).toBeNull();
    expect(
      within(roots[0]).getByRole('button', { name: COPY }),
    ).toBeInTheDocument();
  });
});
