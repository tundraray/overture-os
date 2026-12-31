import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  render,
  screen,
  ShellServicesProvider,
  waitFor,
} from '../../test-support';

import { AppButton } from './app-controls';
import {
  AppScreenContext,
  type AppScreen,
  type ChatMessage,
} from './app-screen-context';
import { createCallLog } from './call-log';

const triggerAction = vi.hoisted(() => vi.fn());

vi.mock('@openuidev/react-lang', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openuidev/react-lang')>()),
  useTriggerAction: () => triggerAction,
  useFormName: () => undefined,
  useIsStreaming: () => false,
}));

// The chat must get the button's text and the data the program passed with it, and nothing from the other steps;
// the send card shows the same two parts the sent text is made of.
describe('a button sends its messages to the conversation', () => {
  it.each<{ name: string; steps: unknown[]; messages: ChatMessage[] }>([
    {
      name: 'a message with context gets it as JSON after a blank line',
      steps: [
        {
          type: 'continue_conversation',
          message: 'Explain the spike',
          context: { errors: 12, day: '2026-12-01' },
        },
      ],
      messages: [
        {
          message: 'Explain the spike',
          context: '{"errors":12,"day":"2026-12-01"}',
          text: 'Explain the spike\n\n{"errors":12,"day":"2026-12-01"}',
        },
      ],
    },
    {
      name: 'a message without context goes as it is; other steps send nothing',
      steps: [
        { type: 'run', statementId: 'errors', refType: 'query' },
        { type: 'continue_conversation', message: 'Summarize' },
      ],
      messages: [{ message: 'Summarize', context: null, text: 'Summarize' }],
    },
  ])('$name', async ({ steps, messages }) => {
    const user = userEvent.setup();
    const sent: ChatMessage[] = [];

    const appScreen = {
      plugin: null,
      program: null,
      cardWaiting: false,
      log: createCallLog(),
      send: async (message: ChatMessage) => {
        sent.push(message);
        return true;
      },
    } as unknown as AppScreen;

    render(
      <ShellServicesProvider>
        <AppScreenContext.Provider value={appScreen}>
          <AppButton label="Ask" action={{ steps }} />
        </AppScreenContext.Provider>
      </ShellServicesProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(sent).toEqual(messages));
  });
});
