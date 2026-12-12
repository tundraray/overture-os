'use client';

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
  useSeqMarkProps,
} from '@/features/chat/feed/search-target';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { sourceOfKey } from '@/lib/shell/feed-source';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeedSelector, useOpenTab } from '@/features/chat/feed/feed-context';
import { commentarySeqOf, feedSeqOf } from '@/features/chat/feed/to-feed';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import {
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  MessagePrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import { useContext, type FC, type PropsWithChildren } from 'react';
import { CopyTextButton } from './copy-text-button';
import { MESSAGE_ACTIONS_CLASS } from './message-action';
import { answerSeqProps } from './selection-actions';
import { ComposerPlacementContext } from './composer-placement';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Quote } from 'lucide-react';
import {
  ThreadComponentsContext,
  feedKindOf,
} from '@/features/chat/thread/thread-context';
import {
  ChainOfThought,
  reasoningDuration,
  useChainGroupBy,
} from './chain-of-thought';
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
      // A card or an event line is no message's text: no selection actions over it (DC-1).
      data-aui-quote-selectable="false"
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
  // An earlier answer's text in a joined message keeps its own entry: its `seq` opens its visualizations and marks it.
  const commentarySeq = useAuiState((s) =>
    s.part.type === 'text' ? commentarySeqOf(s.part) : null,
  );
  const messageSeq = useAuiState((s) => feedSeqOf(s.message.id));
  const caption = useSourceCaption();
  const seq = commentarySeq ?? messageSeq;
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
  return commentarySeq === null ? (
    <div data-slot="answer-text">
      {/* «Report» names the answer that ends the turn, so it stands over the answer's text, under the chain of thought. */}
      {caption !== null && <SourceCaption text={caption} className="mb-1" />}
      <VisualizationPlaceContext value={{ kind: 'answer', open }}>
        <MarkdownText componentsByLanguage={visualizationLanguages} />
      </VisualizationPlaceContext>
    </div>
  ) : (
    <CommentaryText seq={commentarySeq}>
      <VisualizationPlaceContext value={{ kind: 'answer', open }}>
        <MarkdownText componentsByLanguage={visualizationLanguages} />
      </VisualizationPlaceContext>
    </CommentaryText>
  );
};

/** An earlier answer's text between the turn's chains of thought: found and marked by its own `seq`. */
const CommentaryText: FC<PropsWithChildren<{ seq: number }>> = ({
  seq,
  children,
}) => {
  const markProps = useSeqMarkProps(seq);
  return (
    <div data-slot="answer-text" {...markProps} className={SEARCH_MARK_CLASS}>
      {children}
    </div>
  );
};

export const AssistantMessage: FC = () => {
  const t = useTranslations('chat');
  const isBlank = useAuiState(isBlankReply);
  const isDraftReasoning = useAuiState(reasonsInDraft);
  const markProps = useMessageMarkProps();
  // DC-3: "Ask aside" on a selection cuts its branch only after an answer without tool calls (improvements KD-3), and
  // only in the feed whose screen gives that action; a nested feed's answers stand under none.
  const { SelectionAction: selectionTakesAnswer } = useContext(
    ThreadComponentsContext,
  );
  const answerSeq = useAuiState(toolFreeSeqOf);
  const groupBy = useChainGroupBy();

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      {...markProps}
      {...answerSeqProps(selectionTakesAnswer === undefined ? null : answerSeq)}
      className={cn(
        'group/message relative [contain-intrinsic-size:auto_200px] [content-visibility:auto]',
        SEARCH_MARK_CLASS,
        // The band reaches 4 px past the message on each side, half the feed's 8 px gap; the margin keeps the layout.
        'data-search-target:-my-1 data-search-target:py-1',
      )}
    >
      {isBlank ? (
        <MessageError />
      ) : (
        <>
          {/* The answer starts at the column's text edge; its rows follow the turn's rhythm (foundations, Conversation). Rows are UI,
              the answer's text sets its own Reading. */}
          <div
            data-slot="aui_assistant-message-content"
            className="turn text-foreground text-ui wrap-break-word"
          >
            <MessagePrimitive.GroupedParts groupBy={groupBy}>
              {({ part, children }) => {
                switch (part.type) {
                  case 'group-chainOfThought':
                    return (
                      <ChainOfThought group={part}>{children}</ChainOfThought>
                    );
                  case 'group-reasoning': {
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
                    return part.toolUI ?? <ToolFallback {...part} />;
                  case 'data':
                    return part.dataRendererUI;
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

          {/* TH-10: the row's place is kept while the answer is written, so the end of a reply does not shift the feed; a
              finished reply without text has no row at all («Reply without text»). Its first icon stands on the text's
              edge: the 28 px button centres a 16 px icon (36 and 20 px under a finger). */}
          <AuiIf condition={hasActionRow}>
            <div
              data-slot="aui_assistant-message-footer"
              className="-ms-1.5 min-h-8 pt-1 touch:-ms-2 touch:min-h-10"
            >
              <AssistantActionBar />
            </div>
          </AuiIf>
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

/** The action row: under a reply with text, and in its place while the reply is still written. */
const hasActionRow = (s: AssistantState) =>
  hasVisibleText(s) ||
  feedKindOf(s) === 'draft' ||
  s.message.status?.type === 'running';

/** The feed's draft is `complete` for the library, so its reasoning is going while the answer has no text (model-catalogue KD-5). */
const reasonsInDraft = (s: AssistantState) =>
  feedKindOf(s) === 'draft' &&
  !s.message.parts.some((part) => part.type === 'text');

/**
 * TH-10: the action bar stays rendered (and in Tab order) on every message while the agent is idle. Only the last
 * message shows it at rest; earlier ones reveal it on hover or focus within the message, and a coarse pointer always
 * shows it. Hidden by opacity only — never display:none or visibility:hidden.
 */
export const useActionBarVisibility = () => {
  const isLast = useAuiState((s) => s.message.isLast);
  return isLast
    ? undefined
    : 'opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 group-focus-within/message:opacity-100 pointer-coarse:opacity-100';
};

export const MessageCopy: FC = () => {
  const aui = useAui();
  // The list reuses a row for another message: the key drops the check of the previous one.
  const id = useAuiState((s) => s.message.id);
  return (
    <AuiIf condition={hasVisibleText}>
      <CopyTextButton key={id} getText={() => aui.message.getCopyText()} />
    </AuiIf>
  );
};

/** The answer's history number when it is an answer without tool calls, the only boundary a branch takes (KD-3). */
export const toolFreeSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  return custom['kind'] === 'answer' && custom['toolFree'] === true
    ? feedSeqOf(s.message.id)
    : null;
};

/**
 * The selection when it lies whole in the message `root` (composer-context DC-16): its text as the browser copies it;
 * null without one there.
 */
function selectionIn(root: Element | null): string | null {
  const selection = document.getSelection();
  if (root === null || selection === null || selection.isCollapsed) return null;
  const inside = (node: Node | null) =>
    node !== null &&
    root.contains(node) &&
    (node instanceof Element ? node : node.parentElement)?.closest(
      '[data-message-id]',
    ) === root;
  const text = selection.toString().trim();
  return text !== '' &&
    inside(selection.anchorNode) &&
    inside(selection.focusNode)
    ? text
    : null;
}

/**
 * "Quote" (composer-context KD-9, SQ-05) right after "Copy", on a message with text in a feed with a field: the
 * selection inside this message, else the whole text "Copy" takes, becomes the quote over the field — the keyboard's path
 * to what the selection panel does.
 */
export const MessageQuote: FC = () => {
  const t = useTranslations('chat.selection');
  const aui = useAui();
  const place = useContext(ComposerPlacementContext)?.quote ?? null;
  const messageId = useAuiState((s) => s.message.id);
  if (place === null) return null;
  return (
    <AuiIf condition={hasVisibleText}>
      <TooltipIconButton
        tooltip={t('quote')}
        // A press keeps the selection until the button reads it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) =>
          place({
            text:
              selectionIn(event.currentTarget.closest('[data-message-id]')) ??
              aui.message.getCopyText(),
            messageId,
          })
        }
      >
        <Quote />
      </TooltipIconButton>
    </AuiIf>
  );
};

/** AC-07.2: no message of the feed has its actions while the feed's own agent works. */
const AssistantActionBar: FC = () => {
  const { AssistantActions, MessageLink } = useContext(ThreadComponentsContext);
  const visibility = useActionBarVisibility();
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      className={cn(MESSAGE_ACTIONS_CLASS, visibility)}
    >
      <MessageCopy />
      <MessageQuote />
      {MessageLink !== undefined && <MessageLink />}
      {AssistantActions !== undefined && <AssistantActions />}
    </ActionBarPrimitive.Root>
  );
};
