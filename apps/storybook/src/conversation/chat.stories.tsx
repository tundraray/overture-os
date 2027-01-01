import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import {
  AnswerRoot,
  ChatComposer,
  ChatFeed,
  ChatFrame,
  ChatMessageRow,
  COMPOSER_INPUT,
  ComposerInterruptButton,
  ComposerToolbar,
  UserMessageContent,
  UserMessageRoot,
} from '@ui/elements/chat';

const meta = preview.meta({
  title: 'Blocks/Chat messages/Chat',
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: [
          'The frame of a conversation: the feed and the message field in one narrow column; each client owns scrolling and input.',
          '',
          '- "Send" stays available while the agent works; stopping the agent is a separate "Interrupt" button.',
          '- While a file failed to upload, "Send" is disabled but stays focusable, so its tooltip can say why.',
          '- In a new chat the welcome and the field stand in the middle of the screen; on a narrow screen the field sticks to the bottom.',
        ].join('\n'),
      },
    },
  },
});

type FrameProps = {
  empty?: boolean;
  working?: boolean;
  blocked?: boolean;
};

function Frame({
  empty = false,
  working = false,
  blocked = false,
}: FrameProps) {
  const composer = (
    <ChatComposer
      toolbar={
        <ComposerToolbar
          sendDisabled={blocked}
          sendHint={blocked ? 'A file did not upload' : 'Send'}
          sendBlockedHint={blocked}
          actions={null}
          picker={null}
          interrupt={
            working && (
              <ComposerInterruptButton label="Interrupt" onClick={fn()} />
            )
          }
        />
      }
    >
      <textarea
        aria-label="Message"
        placeholder="Write a message"
        rows={1}
        className={COMPOSER_INPUT}
      />
    </ChatComposer>
  );

  return (
    <div className="h-dvh">
      <ChatFrame
        viewport={<div />}
        welcome={
          empty && (
            <h1 className="text-display pb-4 text-center font-semibold">
              What shall we do?
            </h1>
          )
        }
        footer={<div>{composer}</div>}
      >
        {!empty && (
          <ChatFeed>
            <UserMessageRoot>
              <UserMessageContent actions={null}>
                <ChatMessageRow role="user">
                  Why did the checkout time out last night?
                </ChatMessageRow>
              </UserMessageContent>
            </UserMessageRoot>
            <AnswerRoot>
              <ChatMessageRow role="assistant">
                The payment gateway answered in 31 seconds, and the checkout
                waits for 30.
              </ChatMessageRow>
            </AnswerRoot>
          </ChatFeed>
        )}
      </ChatFrame>
    </div>
  );
}

export const Conversation = meta.story({ render: () => <Frame /> });
export const NewChat = meta.story({ render: () => <Frame empty /> });
export const AgentWorking = meta.story({ render: () => <Frame working /> });
export const SendBlocked = meta.story({ render: () => <Frame blocked /> });

export const Narrow = meta.story({
  render: () => <Frame working />,
  globals: { viewport: { value: 'mobile2' } },
});
