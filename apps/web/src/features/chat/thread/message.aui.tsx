'use client';

import { File, getFileHref } from '@/features/chat/content/file';
import { Image as MessageImage } from '@/features/chat/content/image';
import {
  VisualizationPlaceContext,
  visualizationLanguages,
  type OpenVisualization,
} from '@/features/chat/inline-vis/inline-visualization';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { ReplyErrorBlock } from '@/features/chat/thread/reply-error';
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from '@/features/chat/thread/reasoning.aui';
import {
  SEARCH_MARK_CLASS,
  useMessageMarkProps,
} from '@/features/chat/feed/search-target';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { sourceOfKey } from '@/lib/shell/feed-source';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeedSelector, useOpenTab } from '@/features/chat/feed/feed-context';
import { feedSeqOf } from '@/features/chat/feed/to-feed';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import {
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  MessagePrimitive,
  type FileMessagePartComponent,
  useAuiState,
} from '@assistant-ui/react';
import {
  CheckIcon,
  CopyIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from 'lucide-react';
import { useContext, useEffect, type FC } from 'react';
import { MESSAGE_ACTIONS_CLASS } from './message-action';
import {
  answerSeqProps,
  MESSAGE_TEXT_PROPS,
  SELECTION_HOST_CLASS,
  SelectionActionsPlace,
} from './selection-actions';
import {
  ThreadComponentsContext,
  feedKindOf,
} from '@/features/chat/thread/thread-context';
import {
  DefaultToolGroup,
  messageGroupBy,
  reasoningDuration,
  taskAwareGroupBy,
} from './message-groups';
import { SourceCaption, useSourceCaption } from './source-caption';

/**
 * A card, a report or an event line of the feed: across the column, 8 px from its neighbours like any feed row (TH-01);
 * a report and the document it names stand as two cards in a row.
 */
export const FeedPartMessage: FC = () => {
  const markProps = useMessageMarkProps();
  const { feedParts } = useShellServices().slots;
  return (
    <MessagePrimitive.Root
      data-slot="aui_feed-part"
      {...markProps}
      className={cn('relative flex flex-col gap-2', SEARCH_MARK_CLASS)}
    >
      <MessagePrimitive.Parts components={feedParts} />
    </MessagePrimitive.Root>
  );
};
/** TH-08 under a failed reply, with «Try again» where the server takes a retry (turn-context KD-4). */
const MessageError: FC = () => (
  <MessagePrimitive.Error>
    <ReplyErrorBlock />
  </MessagePrimitive.Error>
);

/**
 * An answer's text: its visualization blocks offer "Open in panel" (feed-widgets FW-08) where the feed can open a tab,
 * by the same rule as a card's «Открыть» (KD-6).
 */
const AnswerText: FC = () => {
  const openTab = useOpenTab('visualization');
  const seq = useAuiState((s) => feedSeqOf(s.message.id));
  const { SelectionAction: selectionTakesAnswer } = useContext(
    ThreadComponentsContext,
  );
  // DC-3: "Ask aside" cuts its branch only after an answer without tool calls (improvements KD-3); a nested feed's answers
  // stand under no such action.
  const toolFree = useAuiState(
    (s) => s.message.metadata.custom['toolFree'] === true,
  );
  const sourceKey = useFeedSelector(
    (state) => viewSourceKeyOf(state.view),
    null,
  );
  const open: OpenVisualization | null =
    seq === null || sourceKey === null || openTab === null
      ? null
      : ({ start, end, name }, button) =>
          openTab(
            {
              kind: 'visualization',
              source: sourceOfKey(sourceKey),
              seq,
              start,
              end,
              name,
            },
            button,
          );
  return (
    <>
      <div
        {...MESSAGE_TEXT_PROPS}
        {...answerSeqProps(
          selectionTakesAnswer !== undefined && toolFree ? seq : null,
        )}
        className="outline-none"
      >
        <VisualizationPlaceContext value={{ kind: 'answer', open }}>
          <MarkdownText componentsByLanguage={visualizationLanguages} />
        </VisualizationPlaceContext>
      </div>
      <SelectionActionsPlace />
    </>
  );
};

export const AssistantMessage: FC = () => {
  const {
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
  } = useContext(ThreadComponentsContext);
  const t = useTranslations('chat');
  const groupBy = TaskGroupComponent ? taskAwareGroupBy : messageGroupBy;
  const isBlank = useAuiState(isBlankReply);
  const isDraftReasoning = useAuiState(reasonsInDraft);
  const caption = useSourceCaption();
  const markProps = useMessageMarkProps();

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      {...markProps}
      className={cn(
        'group/message relative [contain-intrinsic-size:auto_200px] [content-visibility:auto]',
        SELECTION_HOST_CLASS,
        SEARCH_MARK_CLASS,
        // The band reaches 4 px past the message on each side, half the feed's 8 px gap; the margin keeps the layout.
        'data-search-target:-my-1 data-search-target:py-1',
      )}
    >
      {isBlank ? (
        <MessageError />
      ) : (
        <>
          <div
            data-slot="aui_assistant-message-content"
            className="text-foreground px-2 text-sm leading-relaxed wrap-break-word"
          >
            {caption !== null && (
              <SourceCaption text={caption} className="mb-1" />
            )}
            <MessagePrimitive.GroupedParts groupBy={groupBy}>
              {({ part, children }) => {
                switch (part.type) {
                  case 'group-chainOfThought':
                    return (
                      <div data-slot="aui_chain-of-thought">{children}</div>
                    );
                  case 'group-task':
                    return TaskGroupComponent ? (
                      <TaskGroupComponent group={part} />
                    ) : null;
                  case 'group-tool':
                    if (ToolGroup) {
                      return <ToolGroup group={part}>{children}</ToolGroup>;
                    }
                    return (
                      <DefaultToolGroup group={part}>
                        {children}
                      </DefaultToolGroup>
                    );
                  case 'group-reasoning': {
                    if (ReasoningGroup) {
                      return (
                        <ReasoningGroup group={part}>{children}</ReasoningGroup>
                      );
                    }
                    const running =
                      part.status.type === 'running' || isDraftReasoning;
                    return (
                      <ReasoningRoot streaming={running}>
                        <ReasoningTrigger
                          active={running}
                          duration={reasoningDuration(part.timing)}
                        />
                        <ReasoningContent aria-busy={running}>
                          <ReasoningText>{children}</ReasoningText>
                        </ReasoningContent>
                      </ReasoningRoot>
                    );
                  }
                  case 'text':
                    return <AnswerText />;
                  case 'reasoning':
                    return <Reasoning {...part} />;
                  case 'tool-call':
                    return part.toolUI ?? <ToolFallbackComponent {...part} />;
                  case 'data':
                    return part.dataRendererUI;
                  case 'file':
                    return (
                      <div
                        data-slot="aui_assistant-message-file"
                        className="py-1"
                      >
                        <MessageFile {...part} />
                      </div>
                    );
                  case 'image':
                    return (
                      <div
                        data-slot="aui_assistant-message-image"
                        className="py-1"
                      >
                        <MessageImage {...part} />
                      </div>
                    );
                  case 'indicator':
                    return (
                      <span
                        data-slot="aui_assistant-message-indicator"
                        className="animate-pulse font-sans"
                        aria-label={t('replying')}
                      >
                        {'●'}
                      </span>
                    );
                  default:
                    return null;
                }
              }}
            </MessagePrimitive.GroupedParts>
            <MessageError />
          </div>

          {/* TH-10: the row's place is kept while the answer is written, so the end of a reply does not shift the feed. */}
          <div
            data-slot="aui_assistant-message-footer"
            className="ms-1 min-h-6 pt-1 touch:min-h-10"
          >
            <AssistantActionBar />
          </div>
        </>
      )}
    </MessagePrimitive.Root>
  );
};

// A reply with no parts that is not being generated (e.g. the stub an error before the first token
// leaves) shows no row: only its error block, if any.
const isBlankReply = (s: AssistantState) =>
  s.message.parts.length === 0 && s.message.status?.type !== 'running';

export const hasVisibleText = (s: AssistantState) =>
  s.message.parts.some(
    (part) => part.type === 'text' && part.text.trim() !== '',
  );

/** The feed's draft is `complete` for the library, so its reasoning is going while the answer has no text (model-catalogue KD-5). */
const reasonsInDraft = (s: AssistantState) =>
  feedKindOf(s) === 'draft' &&
  !s.message.parts.some((part) => part.type === 'text');

// The feed's draft is `complete` for the library (so "Send" stays open) and is still being written.
const isGeneratingReply = (s: AssistantState) =>
  s.message.status?.type === 'running' || feedKindOf(s) === 'draft';

/**
 * TH-10: the action bar stays rendered (and in Tab order) on every message. Only the last message
 * shows it at rest; earlier ones reveal it on hover or focus within the message, and a coarse
 * pointer always shows it. Hidden by opacity only — never display:none or visibility:hidden.
 */
export const useActionBarVisibility = () => {
  const isLast = useAuiState((s) => s.message.isLast);
  return isLast
    ? undefined
    : 'opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 group-focus-within/message:opacity-100 pointer-coarse:opacity-100';
};

export const MessageCopy: FC = () => {
  const t = useTranslations('chat');
  return (
    <>
      <AuiIf condition={hasVisibleText}>
        <ActionBarPrimitive.Copy
          render={<TooltipIconButton tooltip={t('copy')} />}
        >
          <AuiIf condition={(s) => s.message.isCopied}>
            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
          </AuiIf>
          <AuiIf condition={(s) => !s.message.isCopied}>
            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
          </AuiIf>
        </ActionBarPrimitive.Copy>
      </AuiIf>
      <CopiedStatus />
    </>
  );
};

/** "Copied" goes to the shell's only live region (UXRD, announcements). */
const CopiedStatus: FC = () => {
  const { announcer } = useShellServices();
  const isCopied = useAuiState((s) => s.message.isCopied);
  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);
  return null;
};

const AssistantActionBar: FC = () => {
  const t = useTranslations('chat');
  const { AssistantActions, MessageLink } = useContext(ThreadComponentsContext);
  const visibility = useActionBarVisibility();
  return (
    <AuiIf condition={(s) => !isGeneratingReply(s)}>
      <ActionBarPrimitive.Root
        className={cn(MESSAGE_ACTIONS_CLASS, visibility)}
      >
        <MessageCopy />
        {MessageLink !== undefined && <MessageLink />}
        {AssistantActions !== undefined && <AssistantActions />}
        <AuiIf condition={(s) => s.thread.capabilities.feedback}>
          <ActionBarPrimitive.FeedbackPositive
            render={
              <TooltipIconButton
                tooltip={t('feedback.positive')}
                className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
              />
            }
          >
            <ThumbsUpIcon />
          </ActionBarPrimitive.FeedbackPositive>
          <ActionBarPrimitive.FeedbackNegative
            render={
              <TooltipIconButton
                tooltip={t('feedback.negative')}
                className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
              />
            }
          >
            <ThumbsDownIcon />
          </ActionBarPrimitive.FeedbackNegative>
        </AuiIf>
      </ActionBarPrimitive.Root>
    </AuiIf>
  );
};

const MessageFile: FileMessagePartComponent = (part) => {
  const image = part.mimeType.toLowerCase().startsWith('image/')
    ? getFileHref(part.data, part.mimeType, part.sourceType)
    : null;
  if (!image) return <File {...part} />;
  return (
    <MessageImage
      type="image"
      image={image}
      status={part.status}
      {...(part.filename !== undefined && { filename: part.filename })}
    />
  );
};
