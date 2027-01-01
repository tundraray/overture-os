import preview from '#.storybook/preview';
import { useState } from 'react';
import { fn } from 'storybook/test';

import {
  AnswerFooter,
  BranchAction,
  ComposerQuote,
  CopyAction,
  MessageActions,
  MessageLinkAction,
  QuoteAction,
  StarAction,
  TurnTimeCaption,
} from '@ui/elements/message-actions';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Message actions',
  parameters: {
    docs: {
      description: {
        component: [
          'The actions under a message and the time of its turn.',
          '',
          '- Under the last answer they are always shown; under earlier ones they appear on hover and when focus is inside the message, and are always shown under a finger.',
          '- "Quote" takes the selected text when the selection lies inside that message, else the whole message.',
          '- "Copy" and "Link to message" show a check for a moment after they worked.',
          '- The star is a toggle button with one name and `aria-pressed`.',
          '- The quote above the message field has its own "Remove quote" button.',
        ].join('\n'),
      },
    },
  },
});

type FooterProps = {
  starred?: boolean;
  copied?: boolean;
  last?: boolean;
};

function Footer({ starred = false, copied = false, last = true }: FooterProps) {
  const [star, setStar] = useState(starred);

  return (
    <div className="group/message max-w-lg" data-message-id="m1">
      <p className="text-reading">
        The payment gateway answered in 31 seconds.
      </p>
      <AnswerFooter>
        <MessageActions>
          <CopyAction copied={copied} onCopy={fn()} />
          <QuoteAction getText={() => 'The payment gateway'} quote={fn()} />
          <BranchAction branch={() => Promise.resolve()} />
          <MessageLinkAction copy={() => Promise.resolve(true)} />
          <StarAction starred={star} toggle={() => setStar(!star)} />
        </MessageActions>
        <TurnTimeCaption
          time={{ firstTokenTime: 1400, totalStreamTime: 42_000 }}
          running={false}
          last={last}
        />
      </AnswerFooter>
    </div>
  );
}

export const UnderLastAnswer = meta.story({ render: () => <Footer /> });
export const StarredAndCopied = meta.story({
  render: () => <Footer starred copied />,
});
export const UnderEarlierAnswer = meta.story({
  render: () => <Footer last={false} />,
});

export const Narrow = meta.story({
  render: () => <Footer />,
  globals: { viewport: { value: 'mobile2' } },
});

export const QuoteInComposer = meta.story({
  render: () => (
    <div className="max-w-lg rounded-3xl border">
      <ComposerQuote
        text={
          'The payment gateway answered in 31 seconds, and the checkout waits for 30.\nEvery slow request came after the release.\nThe retries made it worse.\nThe fourth line is cut.'
        }
        dismiss={fn()}
      />
    </div>
  ),
});
