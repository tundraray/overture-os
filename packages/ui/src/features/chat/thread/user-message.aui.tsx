'use client';

import {
  ActionBarPrimitive,
  MessagePrimitive,
  useAuiState,
} from '@assistant-ui/react';
import { useContext, type FC, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { feedThreadIdOf, recordPath } from '@overture-os/client';
import {
  choosesTrainer,
  chosenRecords,
  trackerTaskPath,
  type FileSummary,
} from '@overture-os/contracts';

import {
  ChatMessageRow,
  UserMessageContent,
  UserMessageRoot,
} from '../../../chat';
import { Chip } from '../../../chip';
import { TEST_RUN_ICON } from '../../../composer-records';
import { MessageActions } from '../../../message-actions';
import {
  SEARCH_MARK_USER_BUBBLE_CLASS,
  UPPER_THIRD_CLASS,
} from '../../../search-result';
import { SourceCaption, TaskCaption } from '../../../source-caption';
import { UserText } from '../../../user-text';
import { RecordLabel } from '../../library/record-label';
import { useMessageFiles } from '../conversation-file';
import { MessageFiles } from '../feed-image';
import { useFeedSelector } from '../feed/feed-context';
import { useMessageMarkProps } from '../feed/search-target';

import { MessagePills, useMessageMentions } from './mention-pill';
import { useMessageTools } from './message-tools';
import {
  hasVisibleText,
  MessageCopy,
  MessageQuote,
  useActionBarVisibility,
} from './message.aui';
import { AssistantSource, useSourceCaption } from './source-caption';
import { feedKindOf, ThreadComponentsContext } from './thread-context';

/**
 * The task or the assistant's activity that sent the message at its time; `null` for any other message, for a deleted task and
 * in the chat the task opened, which its header already names.
 */
function useSenderTask() {
  const sentBy = useAuiState(
    (s): unknown => s.message.metadata.custom['trackerTaskId'],
  );

  return useFeedSelector(({ view }) => {
    if (view?.kind !== 'thread' || view.trackerTask?.id === sentBy) return null;

    return view.trackerTasks.find(({ id }) => id === sentBy) ?? null;
  }, null);
}

/** The message's files over its bubble, addressed by the conversation the feed stands in. */
const UserMessageFiles: FC<{ files: readonly FileSummary[] }> = ({ files }) => {
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  if (files.length === 0 || threadId === null) return null;

  return <MessageFiles files={files} threadId={threadId} />;
};

export const UserMessage: FC = () => {
  const { TaskBrief, UserMessageBody = PlainUserMessageBody } = useContext(
    ThreadComponentsContext,
  );

  const isTask = useAuiState((s) => feedKindOf(s) === 'task');
  const tools = useMessageTools();
  // The chips of the records the message was sent with.
  const records = chosenRecords(tools);
  const senderTask = useSenderTask();

  const fromAssistant = useAuiState(
    (s) => s.message.metadata.custom['fromAssistant'] === true,
  );

  // A message for the trainer carries the action chip, without «✕».
  const testRun = choosesTrainer(tools);
  // A deep agent's task reads as its brief.
  const Brief = isTask ? TaskBrief : undefined;
  const t = useTranslations('chat');
  const sourceCaptionText = useSourceCaption();

  const caption = Brief ? (
    t('caption.brief')
  ) : fromAssistant ? (
    <AssistantSource />
  ) : (
    sourceCaptionText
  );

  const markProps = useMessageMarkProps();
  const files = useMessageFiles();
  const mentions = useMessageMentions();
  // A message of files only has no bubble — the library draws its empty text part, which `:empty` misses.
  const textShown = useAuiState(hasVisibleText);
  const bubbleShown = textShown || Brief !== undefined || files.length === 0;
  return (
    <MessagePrimitive.Root asChild {...markProps}>
      <UserMessageRoot className={UPPER_THIRD_CLASS}>
        {senderTask !== null && Brief === undefined ? (
          <TaskCaption
            title={senderTask.title}
            href={
              senderTask.ledBy === 'user'
                ? trackerTaskPath(senderTask.id)
                : null
            }
          />
        ) : (
          caption !== null && <SourceCaption text={caption} />
        )}
        {records.length > 0 && (
          <div className="flex max-w-full flex-wrap justify-end gap-x-2 gap-y-1">
            {records.map((record) => (
              <RecordLabel
                key={record.id}
                chip={record}
                variant="under"
                href={recordPath(record.id)}
              />
            ))}
          </div>
        )}
        {testRun && (
          <Chip icon={TEST_RUN_ICON} name={t('composer.testRun.name')} />
        )}
        {/* The message's pills over the bubble, before its tiles. */}
        <MessagePills mentions={mentions} />
        <UserMessageFiles files={files} />

        {/* The bubble on the right, at most 70 % of the column: Reading, 10 / 16 px padding, so one line is 46 px —
            its 1 px seam is an inset ring and adds no height; its actions under it at its right edge. */}
        <UserMessageBody>
          <UserMessageContent actions={<UserActionBar />}>
            {bubbleShown && (
              <ChatMessageRow
                role="user"
                // A task's brief is not the message's text: no selection actions over it.
                {...(Brief && { 'data-aui-quote-selectable': 'false' })}
                className={SEARCH_MARK_USER_BUBBLE_CLASS}
              >
                {Brief ? (
                  <Brief />
                ) : (
                  <MessagePrimitive.Parts components={USER_PART_COMPONENTS} />
                )}
              </ChatMessageRow>
            )}
          </UserMessageContent>
        </UserMessageBody>
      </UserMessageRoot>
    </MessagePrimitive.Root>
  );
};

const USER_PART_COMPONENTS = { Text: UserText };

const PlainUserMessageBody: FC<{ children: ReactNode }> = ({ children }) =>
  children;

const UserActionBar: FC = () => {
  const { UserActions, MessageLink, UserTrailingActions } = useContext(
    ThreadComponentsContext,
  );

  const visibility = useActionBarVisibility();
  return (
    // Hidden while the feed's own agent works, as the reply's.
    <ActionBarPrimitive.Root hideWhenRunning asChild>
      <MessageActions className={visibility}>
        {UserActions !== undefined && <UserActions />}
        <MessageCopy />
        <MessageQuote />
        {MessageLink !== undefined && <MessageLink />}
        {UserTrailingActions !== undefined && <UserTrailingActions />}
      </MessageActions>
    </ActionBarPrimitive.Root>
  );
};
