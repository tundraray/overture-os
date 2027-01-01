import preview from '#.storybook/preview';

import { confirmation, conversationView } from '@overture-os/contracts/testing';

import type { WaitingCardProps } from '@ui/elements/card-parts';
import { ConnectCardView } from '@ui/elements/connect-card';
import type { McpSignIn } from '@ui/lib/app-platform';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { WaitingCards } from '../environments';
import { conversationHandlers } from '../handlers';
import { text } from '../testing/play';

import { pending, refused, Stacked, taken } from './stack';

const connectRequest = (mode: 'token' | 'oauth') => {
  const content = {
    server: 'tracker',
    url: 'https://tracker.corp.example/mcp',
    mode,
  };

  return confirmation({
    agentId: 'root',
    decisionId: `connect-${mode}`,
    kind: 'agents.connect',
    tool: 'connect_server',
    server: null,
    args: content,
    content,
  });
};

const SIGN_IN: McpSignIn = { href: '/sign-in', failed: false };

/** The card of one way of signing in, as the stack's card. */
const cardOf = (oauth: McpSignIn) =>
  function Card(props: WaitingCardProps) {
    return (
      <ConnectCardView {...props} oauth={oauth} onConnected={() => undefined} />
    );
  };

const Plain = cardOf(SIGN_IN);
const Failed = cardOf({ href: '/sign-in', failed: true });

const Going = cardOf({
  begin: () => Promise.resolve(),
  pending: true,
  failed: false,
  cancel: () => undefined,
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/Connect card',
  component: ConnectCardView,
  args: {
    confirmation: connectRequest('token'),
    byChat: true,
    onDecide: taken,
    onConnected: () => undefined,
    oauth: SIGN_IN,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked
      key={asked.decisionId}
      card={Plain}
      confirmation={asked}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'An agent needs an MCP server the user has the right to but is not connected to. The card names the server, its address and why. A personal-token server takes the token in the card; a personal-OAuth server signs in at the owner of the server in the same tab and comes back to this conversation. "Not now" declines and is always available. The card also goes once the server is connected any other way.',
          '**Token.** Only the server sees it, and the hint says so. "Connect" stays in the Tab order while the field is empty, with the reason as its description; Enter in an empty field does nothing and in a filled one equals "Connect". The field empties at the moment of the press whatever the outcome: after a refusal the token is pasted again. The token is never announced or repeated.',
          '**Accessibility.** The card is a `group` named "Connect server". A failed connection is one `alert`.',
        ].join('\n\n'),
      },
    },
  },
});

export const Token = meta.story();

export const TokenSending = meta.story({
  args: { onDecide: pending },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByPlaceholderText(
        text('agents.connect.tokenPlaceholder'),
      ),
      'secret-token',
    );

    await userEvent.click(
      canvas.getByRole('button', { name: text('agents.connect.connect') }),
    );
  },
});

export const TokenRefused = meta.story({
  args: { onDecide: refused },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByPlaceholderText(
        text('agents.connect.tokenPlaceholder'),
      ),
      'wrong-token{Enter}',
    );
  },
});

export const SignIn = meta.story({
  args: { confirmation: connectRequest('oauth') },
});

export const SignInNotFinished = meta.story({
  render: ({ onDecide }) => (
    <Stacked
      card={Failed}
      confirmation={connectRequest('oauth')}
      onDecide={onDecide}
    />
  ),
});

/** The Desktop app signs in in the system browser: the wait can be cancelled. */
export const SigningIn = meta.story({
  render: ({ onDecide }) => (
    <Stacked
      card={Going}
      confirmation={connectRequest('oauth')}
      onDecide={onDecide}
    />
  ),
});

const VIEW = conversationView({ decisions: [connectRequest('token')] });

/** The card as the conversation draws it. */
export const InConversation = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(VIEW));
  },
  render: () => <WaitingCards threadId={VIEW.thread.id} />,
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
