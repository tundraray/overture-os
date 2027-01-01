import preview from '#.storybook/preview';

import {
  confirmation,
  conversationView,
  fixtureId,
} from '@overture-os/contracts/testing';

import { ActionCard } from '@ui/features/chat/cards/decision/action-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { SignedIn, WaitingCards } from '../environments';
import { conversationHandlers, signedIn } from '../handlers';

import { CODE_RUN, REFUND } from './requests';
import { Stacked, taken } from './stack';

const ONE = conversationView({ decisions: [REFUND] });

const SEVERAL = conversationView({
  decisions: [
    REFUND,
    CODE_RUN,
    confirmation({
      decisionId: 'd7',
      description: 'Collect the logs of the checkout',
      toolTitle: 'Create a ticket',
    }),
  ],
});

const ASSISTANT_THREAD = fixtureId(3);

const ASSISTANT_REQUEST = confirmation({
  agentId: ASSISTANT_THREAD,
  decisionId: 'd8',
  description: 'Plan the week of the on-call engineers',
  toolTitle: 'Create a ticket',
});

const meta = preview.meta({
  title: 'Blocks/Decision cards/Waiting stack',
  component: WaitingCards,
  args: { threadId: ONE.thread.id },
  parameters: {
    docs: {
      description: {
        component:
          'The "Waiting for your answer" stack between the queue and the message field: the open decisions in the order they were made, one card open and the others as heads of one line. The head says who asks, the title of the card and when. A new card stays folded while another is open; after an answer the next one opens. The stack takes no focus when it appears. After an answer given in it, focus goes to the head of the next open card, or to the message field when none is left. An answer given elsewhere leaves focus where it is. Esc in a card folds it and puts focus into the message field. A head is a `button` with `aria-expanded`.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(ONE));
  },
});

export const One = meta.story();

export const Several = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(SEVERAL));
  },
});

export const Folded = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { expanded: true }),
    );
  },
});

/** In the assistant's conversation the card names the assistant and says what the turn is about. */
export const InTheAssistantsConversation = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ assistant: { threadId: ASSISTANT_THREAD, name: 'Mark' } }),
    );
  },
  render: () => (
    <ShellServicesProvider>
      <SignedIn>
        <Stacked
          card={ActionCard}
          chat={{ ...conversationView().chat, rootAgentId: ASSISTANT_THREAD }}
          confirmation={ASSISTANT_REQUEST}
          onDecide={taken}
        />
      </SignedIn>
    </ShellServicesProvider>
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(SEVERAL));
  },
});
