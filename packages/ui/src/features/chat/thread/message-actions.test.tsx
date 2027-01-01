import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Announcer } from '../../../elements/announcer';
import { TooltipProvider } from '../../../elements/tooltip';
import {
  ShellServicesContext,
  type ShellServices,
} from '../../../lib/shell/shell-services';
import {
  createTestShellServices,
  render,
  screen,
  waitFor,
  within,
} from '../../../test-support';

import type { ThreadComponents } from './thread-context';
import { Thread } from './thread.aui';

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
  const services = createTestShellServices();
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

// «Edit» and the branch buttons come only from the conversation's overrides (main-view.tsx);
//   a thread without them — a sub-agent's chat — keeps «Copy» alone.
describe('Message action bar — without overrides only «Copy», always reachable (D-13)', () => {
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
      expect(within(message).queryByRole('status')).toBeNull();

      await user.click(within(message).getByRole('button', { name: COPY }));

      expect(writeText).toHaveBeenLastCalledWith(text);
      await waitFor(() => expect(announcer).toHaveTextContent('Copied'));
    }
  });
});
