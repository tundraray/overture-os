import { useRef, useState, type ComponentType } from 'react';
import { fn } from 'storybook/test';

import { feedViewOf } from '@overture-os/client';
import type { Confirmation, ConversationView } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import type { WaitingCardProps } from '@ui/elements/card-parts';
import { pageColumn } from '@ui/elements/page-column';
import { useWaitingStack, WaitingStackView } from '@ui/shared/waiting-stack';

/** What the server does with an answer: takes it, refuses it, or has not answered yet. */
export const taken = fn(() => Promise.resolve());
export const refused = () =>
  Promise.reject(new Error('The answer was refused'));
export const pending = () => new Promise<void>(() => undefined);

type StackedProps = Pick<WaitingCardProps, 'confirmation' | 'onDecide'> & {
  card: ComponentType<WaitingCardProps>;
  /** The conversation the card waits in, apart from its one decision. */
  chat?: ConversationView['chat'];
};

/**
 * One card as the open card of the stack above the message field, with the stack's head. A taken answer removes the
 * card, as the next read of the conversation does.
 */
export function Stacked({
  card: Card,
  confirmation,
  chat,
  onDecide,
}: StackedProps) {
  const area = useRef<HTMLDivElement>(null);
  const [answered, setAnswered] = useState(false);
  const decisions: Confirmation[] = answered ? [] : [confirmation];
  const stack = useWaitingStack(decisions, area);

  const view = feedViewOf(
    conversationView({ decisions, ...(chat !== undefined && { chat }) }),
  );

  return (
    <div ref={area} className={pageColumn('narrow')}>
      <WaitingStackView
        stack={stack}
        view={view}
        renderCard={(decision, byChat) => (
          <Card
            confirmation={decision}
            byChat={byChat}
            onDecide={async (answer) => {
              await onDecide(answer);
              setAnswered(true);
            }}
          />
        )}
      />
    </div>
  );
}
