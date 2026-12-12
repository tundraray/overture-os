'use client';

import { TEST_RUN_ICON } from '@/features/chat/thread/composer-actions';
import {
  SEARCH_MARK_USER_BUBBLE_CLASS,
  UPPER_THIRD_CLASS,
  useMessageMarkProps,
} from '@/features/chat/feed/search-target';
import { Chip, RecordLabel } from '@/features/library/record-label';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedThreadIdOf } from '@/features/chat/feed/to-feed';
import { useTranslations } from 'next-intl';
import { recordPath } from '@/lib/shell-route';
import {
  MessagePills,
  useMessageMentions,
} from '@/features/chat/thread/mention-pill';
import { cn } from '@/lib/utils';
import {
  choosesTrainer,
  chosenRecords,
  ScheduleMarkSchema,
  type FileSummary,
  type ScheduleMark,
} from '@overture-os/contracts';
import {
  MessageFiles,
  useMessageFiles,
} from '@/features/chat/conversation-file';
import {
  ActionBarPrimitive,
  MessagePrimitive,
  type TextMessagePartComponent,
  useAuiState,
} from '@assistant-ui/react';
import { useContext, type FC, type ReactNode } from 'react';
import { useMessageTools } from './message-tools';
import { MESSAGE_ACTIONS_CLASS } from './message-action';
import { quotePieces } from '@/features/chat/quote';
import {
  ThreadComponentsContext,
  TaskHiddenContext,
  feedKindOf,
} from '@/features/chat/thread/thread-context';
import {
  MessageCopy,
  MessageQuote,
  hasVisibleText,
  useActionBarVisibility,
} from './message.aui';
import {
  ScheduleCaption,
  SourceCaption,
  useSourceCaption,
} from './source-caption';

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
  // create-and-test CT-03: a message for the trainer carries the action chip, without «✕».
  const testRun = choosesTrainer(tools);
  // AV-03: a deep agent's task reads as its brief.
  const Brief = isTask ? TaskBrief : undefined;
  const t = useTranslations('chat');
  const sourceCaptionText = useSourceCaption();
  const caption = Brief ? t('caption.brief') : sourceCaptionText;
  const markProps = useMessageMarkProps();
  const taskHidden = useContext(TaskHiddenContext);
  const files = useMessageFiles();
  const mentions = useMessageMentions();
  // CF-06: a message of files only has no bubble — the library draws its empty text part, which `:empty` misses.
  const textShown = useAuiState(hasVisibleText);
  const bubbleShown = textShown || Brief !== undefined || files.length === 0;
  // A deep agent's run shows its task above the feed: only the task's files stay, first in the feed (CF-06).
  if (isTask && taskHidden)
    return files.length === 0 ? null : (
      <MessagePrimitive.Root className="flex flex-col items-end">
        <UserMessageFiles files={files} />
      </MessagePrimitive.Root>
    );
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      className={cn(
        'group/message flex flex-col items-end gap-1 [contain-intrinsic-size:auto_120px] [content-visibility:auto]',
        UPPER_THIRD_CLASS,
      )}
      data-role="user"
      {...markProps}
    >
      {schedule !== null && Brief === undefined ? (
        <ScheduleCaption mark={schedule} />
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
        <div className="flex w-full min-w-0 flex-col items-end">
          {bubbleShown && (
            <div
              // A task's brief is not the message's text: no selection actions over it (DC-1).
              {...(Brief && { 'data-aui-quote-selectable': 'false' })}
              className={cn(
                'aui-user-message-content peer ring-border-seam bg-surface-recessed text-foreground text-reading max-w-[70%] rounded-2xl px-4 py-2.5 ring-1 ring-inset wrap-break-word outline-none empty:hidden',
                SEARCH_MARK_USER_BUBBLE_CLASS,
              )}
            >
              {Brief ? (
                <Brief />
              ) : (
                <MessagePrimitive.Parts components={USER_PART_COMPONENTS} />
              )}
            </div>
          )}
          {/* A message of files only keeps its actions: it can be edited (CF-11). */}
          <div
            className={cn(
              'pt-1 pe-3',
              files.length === 0 && 'peer-empty:hidden',
            )}
          >
            <UserActionBar />
          </div>
        </div>
      </UserMessageBody>
    </MessagePrimitive.Root>
  );
};

/**
 * A user's text (composer-context KD-4, SQ-04): runs of «> » lines as a quote block styled as an answer's
 * quote, without the marks; other lines as text with their line breaks. No Markdown: the text stays as typed.
 */
const UserText: TextMessagePartComponent = ({ text }) => (
  <>
    {quotePieces(text).map((piece, index) =>
      piece.quote ? (
        <blockquote
          key={index}
          className="text-muted-foreground border-border my-4 border-s-2 ps-4 whitespace-pre-line first:mt-0 last:mb-0"
        >
          {piece.text}
        </blockquote>
      ) : (
        <p key={index} className="m-0 whitespace-pre-line">
          {piece.text}
        </p>
      ),
    )}
  </>
);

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
    <ActionBarPrimitive.Root
      hideWhenRunning
      className={cn(MESSAGE_ACTIONS_CLASS, visibility)}
    >
      {UserActions !== undefined && <UserActions />}
      <MessageCopy />
      <MessageQuote />
      {MessageLink !== undefined && <MessageLink />}
      {UserTrailingActions !== undefined && <UserTrailingActions />}
    </ActionBarPrimitive.Root>
  );
};
