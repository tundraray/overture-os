import preview from '#.storybook/preview';

import { Button } from '@ui/elements/button';
import { ErrorLine, WaitingCard } from '@ui/elements/card-parts';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { REFUND } from './requests';
import { Stacked, taken } from './stack';

/** The bare frame every waiting card is built on. */
const cardOf = (paragraphs: number, failed = false) =>
  function Card() {
    return (
      <WaitingCard
        label="Decision needed: example"
        state="open"
        narrow="column"
        body={
          <>
            {Array.from({ length: paragraphs }, (_, index) => (
              <p key={index} className="text-foreground text-ui">
                The body says what is asked, and scrolls when it is long.
              </p>
            ))}
            {failed && (
              <ErrorLine>Couldn&apos;t send the decision. Try again.</ErrorLine>
            )}
          </>
        }
        actions={
          <>
            <Button size="sm">Main answer</Button>
            <Button size="sm" variant="outline">
              Refusal
            </Button>
          </>
        }
      />
    );
  };

const Short = cardOf(1);
const Long = cardOf(30);
const Refused = cardOf(1, true);

const meta = preview.meta({
  title: 'Blocks/Decision cards/Card parts',
  component: WaitingCard,
  args: {
    label: 'Decision needed: example',
    state: 'open',
    narrow: 'column',
    body: null,
    actions: null,
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: () => <Stacked card={Short} confirmation={REFUND} onDecide={taken} />,
  parameters: {
    docs: {
      description: {
        component:
          'The shell of every card of the waiting stack: the head of the stack, a body that scrolls, and the row of answers pinned under it, so a button never scrolls out of view. A folded card stays mounted, so a draft and marked answers survive. The line of a failed send is one `alert`.',
      },
    },
  },
});

export const Frame = meta.story();

export const LongBody = meta.story({
  render: () => <Stacked card={Long} confirmation={REFUND} onDecide={taken} />,
});

export const SendError = meta.story({
  render: () => (
    <Stacked card={Refused} confirmation={REFUND} onDecide={taken} />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
