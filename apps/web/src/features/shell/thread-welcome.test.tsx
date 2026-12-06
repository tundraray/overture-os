import { render, screen, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Suggestions,
  useLocalRuntime,
  type ChatModelAdapter,
  type ChatModelRunOptions,
} from '@assistant-ui/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Thread } from '@/features/chat/thread/thread.aui';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { welcomeSuggestions } from '@/features/shell/welcome-suggestions';
import { testTranslator } from '@/test/intl';
import { ShellWelcome } from '@/features/chat/thread/shell-welcome';

const config = AuiConfig({
  suggestions: Suggestions(welcomeSuggestions(testTranslator('chat'))),
});

function WelcomeHarness({ adapter }: { adapter: ChatModelAdapter }) {
  const runtime = useLocalRuntime(adapter);
  const [services] = useState(() => createShellServices());
  return (
    <ShellServicesContext.Provider value={services}>
      <AssistantRuntimeProvider runtime={runtime} config={config}>
        <TooltipProvider>
          <Thread components={{ Welcome: ShellWelcome }} />
        </TooltipProvider>
      </AssistantRuntimeProvider>
    </ShellServicesContext.Provider>
  );
}

/** Text of the last user message the model adapter received. */
function lastUserText(options: ChatModelRunOptions): string {
  const last = options.messages.at(-1);
  if (last === undefined || last.role !== 'user') return '';
  return last.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
}

describe('ShellWelcome + welcome suggestions — TH-02 / TH-03 (AC-08.2, S-9)', () => {
  it('shows the greeting and four suggestions; clicking one sends its joined text at once', async () => {
    const user = userEvent.setup();
    const run = vi.fn<(options: ChatModelRunOptions) => void>();
    const adapter: ChatModelAdapter = {
      async run(options) {
        run(options);
        return { content: [{ type: 'text', text: 'Done.' }] };
      },
    };
    render(<WelcomeHarness adapter={adapter} />);

    expect(screen.getByText('How can I help?')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Ask a question, request a text or a breakdown of a task.',
      ),
    ).toBeInTheDocument();
    const suggestions = screen.getByRole('group', { name: 'Suggestions' });
    const cards = within(suggestions).getAllByRole('button');
    expect(cards.map((card) => card.textContent)).toEqual([
      'Draft a meeting plan for kicking off a new project',
      'Write an email to a client about a deadline change',
      'Explain in simple words what OKRs are and how to set them',
      'Suggest ideas for a team-building event for 15 people',
    ]);
    expect(suggestions).not.toHaveTextContent('>');

    await user.click(
      within(suggestions).getByRole('button', {
        name: /Explain in simple words/,
      }),
    );

    expect(await screen.findByText('Done.')).toBeInTheDocument();
    expect(run).toHaveBeenCalledOnce();
    expect(lastUserText(run.mock.calls[0][0])).toBe(
      'Explain in simple words what OKRs are and how to set them',
    );
    expect(screen.queryByText('How can I help?')).toBeNull();
  });
});
