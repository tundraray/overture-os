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
  ScheduleMarkSchema,
  type FileSummary,
  type ScheduleMark,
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
import { ShellLink } from '../../../shell-link';
import { ScheduleCaption, SourceCaption } from '../../../source-caption';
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

function isScheduleMark(value: unknown): value is ScheduleMark {
  return ScheduleMarkSchema.safeParse(value).success;
}

/** conversation-files CF-06: the message's files over its bubble, addressed by the conversation the feed stands in. */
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
  // custom-agents KD-5: the chips of the records the message was sent with.
  const records = chosenRecords(tools);
  // schedules SH-07: the schedule that sent the message (`FeedMessageMeta.schedule`).
  const sentBy = useAuiState(
    (s): unknown => s.message.metadata.custom['schedule'],
  );
  const schedule = isScheduleMark(sentBy) ? sentBy : null;
  const fromAssistant = useAuiState(
    (s) => s.message.metadata.custom['fromAssistant'] === true,
  );
  // create-and-test CT-03: a message for the trainer carries the action chip, without «✕».
  const testRun = choosesTrainer(tools);
  // AV-03: a deep agent's task reads as its brief.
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
  // CF-06: a message of files only has no bubble — the library draws its empty text part, which `:empty` misses.
  const textShown = useAuiState(hasVisibleText);
  const bubbleShown = textShown || Brief !== undefined || files.length === 0;
  return (
    <MessagePrimitive.Root asChild {...markProps}>
      <UserMessageRoot className={UPPER_THIRD_CLASS}>
        {schedule !== null && Brief === undefined ? (
          <ScheduleCaption
            mark={schedule}
            link={(props) => <ShellLink {...props} />}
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
        {/* MN-03: the message's pills over the bubble, before its tiles. */}
        <MessagePills mentions={mentions} />
        <UserMessageFiles files={files} />

        {/* The bubble (foundations, Conversation) on the right, at most 70 % of the column: Reading, 10 / 16 px padding, so one line
          is 46 px — its 1 px seam is an inset ring and adds no height; TH-10: its actions under it at its right edge. */}
        <UserMessageBody>
          <UserMessageContent actions={<UserActionBar />}>
            {bubbleShown && (
              <ChatMessageRow
                role="user"
                // A task's brief is not the message's text: no selection actions over it (DC-1).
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
    // AC-07.2: hidden while the feed's own agent works, as the reply's.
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
