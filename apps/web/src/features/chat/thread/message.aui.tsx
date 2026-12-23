'use client';

import {
  VisualizationPlaceContext,
  visualizationLanguages,
  type OpenVisualization,
} from '@/features/chat/inline-vis/inline-visualization';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import {
  AnswerSourcesContext,
  sourcesBefore,
} from '@/features/chat/content/source-link';
import { CallFile } from '@/features/chat/thread/call-file';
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
  SEARCH_MARK_ROOT_CLASS,
  useMessageMarkProps,
  useSeqMarkProps,
} from '@/features/chat/feed/search-target';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { sourceOfKey } from '@/lib/shell/feed-source';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeedSelector, useOpenTab } from '@/features/chat/feed/feed-context';
import { feedFileOf, feedSeqOf } from '@/features/chat/feed/to-feed';
import { formatDuration } from '@/i18n/formats';
import { useSecondsSince } from '@/hooks/use-seconds-since';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import {
  ActionBarPrimitive,
  AuiIf,
  type AssistantState,
  MessagePrimitive,
  useAui,
  useAuiState,
  useMessageTiming,
} from '@assistant-ui/react';
import {
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type FC,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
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
  ChainSteps,
  LaunchGroup,
  TurnChain,
  isLaunchGroup,
  reasoningDuration,
  useTurnGroupBy,
} from './turn-chain';
import { outcomeOf } from './tool-call-outcome';
import { thinkingOf, useHeldThought, useThought } from './use-thought';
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
  // Each text of a turn keeps its own entry: its `seq` opens its visualizations and marks it.
  const textId = useAuiState((s) =>
    s.part.type === 'text' ? (s.part.id ?? null) : null,
  );
  const intermediate = useAuiState(
    (s) =>
      s.part.type === 'text' && Reflect.get(s.part, 'intermediate') === true,
  );
  const parts = useAuiState((s) => s.message.parts);
  const caption = useSourceCaption();
  const sources = useMemo(() => sourcesBefore(parts, textId), [parts, textId]);
  const seq = textId === null ? null : feedSeqOf(textId);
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
  // Every text of a turn is found and marked by its own `seq` (KD-1); the draft's has none.
  const markProps = useSeqMarkProps(seq);
  return (
    <div data-slot="answer-text" {...markProps} className={SEARCH_MARK_CLASS}>
      {/* «Report» names the answer that ends the turn, so it stands over the answer's text, under the chain. */}
      {caption !== null && !intermediate && (
        <SourceCaption text={caption} className="mb-1" />
      )}
      <AnswerSourcesContext value={sources}>
        <VisualizationPlaceContext value={{ kind: 'answer', open }}>
          <MarkdownText componentsByLanguage={visualizationLanguages} />
        </VisualizationPlaceContext>
      </AnswerSourcesContext>
    </div>
  );
};

/** The file `save_file` saved, right after its call (KD-5; conversation-file.md): a picture «Крупная». */
const TurnFile: FC = () => {
  const part = useAuiState((s) => s.part);
  const file = useMemo(() => feedFileOf(part), [part]);
  return file === null ? null : <CallFile file={file} size="large" />;
};

/** The calls of the message that wait for the user: they stand under the chain (TL-03). */
const waitingCallsOf = (s: AssistantState): string[] =>
  s.message.parts.flatMap((part) =>
    part.type === 'tool-call' && outcomeOf(part) === 'awaiting_confirmation'
      ? [part.toolCallId]
      : [],
  );

/**
 * UXRD §Accessibility, «Строка, которая уходит»: focus on a waiting call's row that goes back into the chain once
 * answered follows it — to its row when the chain is open, else to the chain's summary.
 */
function useFocusFollowsAnsweredCall() {
  const rootRef = useRef<HTMLDivElement>(null);
  const waiting = useAuiState(useShallow(waitingCallsOf));
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const callId = focused.current;
    const root = rootRef.current;
    if (callId === null || root === null || waiting.includes(callId)) return;
    focused.current = null;
    if (
      document.activeElement !== null &&
      document.activeElement !== document.body
    )
      return;
    const target =
      root.querySelector<HTMLElement>(
        `[data-call-id="${CSS.escape(callId)}"] [data-slot="tool-fallback-trigger"]`,
      ) ?? root.querySelector<HTMLElement>('[data-slot="chain-trigger"]');
    target?.focus();
  }, [waiting]);
  const onFocus = (event: React.FocusEvent) => {
    const callId =
      event.target.closest('[data-call-id]')?.getAttribute('data-call-id') ??
      null;
    focused.current =
      callId !== null && waiting.includes(callId) ? callId : null;
  };
  return { rootRef, onFocus };
}

const messageThinking = (s: AssistantState) => thinkingOf(s.message);

/** A `data-*` part of a turn (an event line, a document or a card): the registry's view of its name. */
const FeedDataPart: FC<{ name: string; data: unknown }> = ({ name, data }) => {
  const { feedParts } = useShellServices().slots;
  const part = Reflect.get(feedParts.data.by_name, name);
  return part === undefined ? null : createElement(part, { name, data });
};

export const AssistantMessage: FC = () => {
  const t = useTranslations('chat');
  const isBlank = useAuiState(isBlankReply);
  const isDraftReasoning = useAuiState(reasonsInDraft);
  const markProps = useMessageMarkProps();
  // DC-3: "Ask aside" on a selection cuts its branch only after an answer without tool calls (improvements KD-3), and
  // only in the feed whose screen gives that action.
  const { SelectionAction: selectionTakesAnswer } = useContext(
    ThreadComponentsContext,
  );
  const answerSeq = useAuiState(toolFreeSeqOf);
  const groupBy = useTurnGroupBy();
  // Held here, not in the chain: the chain mounts again when the draft's reasoning becomes a stored one.
  const thought = useHeldThought(useThought(messageThinking));
  const { rootRef: contentRef, onFocus: onContentFocus } =
    useFocusFollowsAnsweredCall();

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      {...markProps}
      {...answerSeqProps(selectionTakesAnswer === undefined ? null : answerSeq)}
      className={cn(
        'group/message relative [contain-intrinsic-size:auto_200px] [content-visibility:auto]',
        SEARCH_MARK_CLASS,
        SEARCH_MARK_ROOT_CLASS,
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
            ref={contentRef}
            onFocus={onContentFocus}
            data-slot="aui_assistant-message-content"
            className="turn text-foreground text-ui wrap-break-word"
          >
            <MessagePrimitive.GroupedParts groupBy={groupBy}>
              {({ part, children }) => {
                if (isLaunchGroup(part.type) && 'indices' in part)
                  return <LaunchGroup group={part}>{children}</LaunchGroup>;
                switch (part.type) {
                  case 'group-chain':
                    return (
                      <TurnChain group={part} thought={thought}>
                        {children}
                      </TurnChain>
                    );
                  case 'group-steps':
                    return <ChainSteps>{children}</ChainSteps>;
                  case 'group-reasoning': {
                    const running =
                      part.status.type === 'running' || isDraftReasoning;
                    const startedAt = part.timing?.startedAt;
                    return (
                      <ReasoningRoot streaming={running}>
                        {running &&
                        startedAt !== undefined &&
                        part.timing?.completedAt === undefined ? (
                          <LiveReasoningTrigger startedAt={startedAt} />
                        ) : (
                          <ReasoningTrigger
                            active={running}
                            duration={reasoningDuration(part.timing)}
                          />
                        )}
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
                  case 'file':
                    return <TurnFile />;
                  case 'source':
                    // A call's row draws its sources (KD-6): the part itself shows nothing.
                    return <></>;
                  case 'data':
                    return <FeedDataPart name={part.name} data={part.data} />;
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
              // EL-08: the turn's time at the row's right edge; without room it goes under the buttons, at the left.
              className="-ms-1.5 flex min-h-8 flex-wrap items-center justify-between gap-x-3 pt-1 touch:-ms-2 touch:min-h-10"
            >
              <AssistantActionBar />
              <TurnTimeCaption />
            </div>
          </AuiIf>
        </>
      )}
    </MessagePrimitive.Root>
  );
};

/**
 * EL-09: the reasoning row of the draft while the model reasons counts its seconds itself, so the tick re-renders this
 * row alone, not the message or the feed (DD §Risks); the first second reads «Reasoning».
 */
const LiveReasoningTrigger: FC<{ startedAt: number }> = ({ startedAt }) => (
  <ReasoningTrigger active duration={useSecondsSince(startedAt)} />
);

// A reply with no parts that is not being generated (e.g. the stub an error before the first token
// leaves) shows no row: only its error block, if any.
const isBlankReply = (s: AssistantState) =>
  s.message.parts.length === 0 && s.message.status?.type !== 'running';

/** The text of the final answer: the message's text parts without a step's intermediate text (chat-aui-model KD-2). */
const answerTextOf = (parts: AssistantState['message']['parts']): string =>
  parts
    .flatMap((part) =>
      part.type === 'text' && Reflect.get(part, 'intermediate') !== true
        ? [part.text]
        : [],
    )
    .join('\n\n');

export const hasVisibleText = (s: AssistantState) =>
  answerTextOf(s.message.parts).trim() !== '';

/** The action row: under a reply with text, and in its place while the reply is still written. */
const hasActionRow = (s: AssistantState) =>
  hasVisibleText(s) ||
  feedKindOf(s) === 'draft' ||
  s.message.status?.type === 'running';

/**
 * The feed's draft is `complete` for the library, so its reasoning is going while the answer has no text and no call.
 */
const reasonsInDraft = (s: AssistantState) =>
  feedKindOf(s) === 'draft' &&
  !s.message.parts.some(
    (part) => part.type === 'text' || part.type === 'tool-call',
  );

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
      <CopyTextButton
        key={id}
        getText={() => answerTextOf(aui.message.getState().parts)}
      />
    </AuiIf>
  );
};

/** The history number of the turn's final answer without tool calls, the only boundary a branch takes (KD-3). */
export const toolFreeSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  return custom['kind'] === 'answer' && typeof custom['answerSeq'] === 'number'
    ? custom['answerSeq']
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
              answerTextOf(aui.message.getState().parts),
            messageId,
          })
        }
      >
        <Quote />
      </TooltipIconButton>
    </AuiIf>
  );
};

/** EL-08, MC-6: shown with the action row — at rest on the last answer, else on hover and focus, never while the agent works. */
const TurnTimeCaption: FC = () => {
  const t = useTranslations('chat.turnTime');
  const tFormats = useTranslations('formats');
  // The turn's time the feed build put on its message (chat-aui-model KD-6).
  const time = useMessageTiming();
  const running = useAuiState((s) => s.thread.isRunning);
  const visibility = useActionBarVisibility();
  if (time?.totalStreamTime === undefined || running) return null;
  const total = formatDuration(tFormats, time.totalStreamTime);
  return (
    <span
      data-slot="turn-time"
      // The wrapped line starts at the text's edge, past the row's pull towards the icons.
      className={cn(
        'text-muted-foreground ps-1.5 text-caption tabular-nums touch:ps-2',
        visibility,
      )}
    >
      {time.firstTokenTime === undefined
        ? t('total', { total })
        : t('full', {
            firstToken: formatDuration(tFormats, time.firstTokenTime),
            total,
          })}
    </span>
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
