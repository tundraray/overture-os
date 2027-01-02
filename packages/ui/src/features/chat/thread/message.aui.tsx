'use client';

import {
  ActionBarPrimitive,
  AuiIf,
  MessagePrimitive,
  useAui,
  useAuiState,
  useMessageTiming,
  type AssistantState,
} from '@assistant-ui/react';
import {
  createElement,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type FC,
} from 'react';
import { useTranslations } from 'use-intl';
import { useShallow } from 'zustand/react/shallow';

import {
  feedFileOf,
  feedSeqOf,
  sourceOfKey,
  viewSourceKeyOf,
} from '@overture-os/client';
import { activityPath } from '@overture-os/contracts';

import {
  actionVisibility,
  AnswerFooter,
  AnswerRoot,
  AnswerSourcesContext,
  ChatMessageRow,
  MessageActions,
  QuoteAction,
  RunActivitySteps,
  TurnTimeCaption,
} from '../../../elements';
import { cn, outcomeOf } from '../../../lib';
import { useAssistant, useShellServices } from '../../../lib/shell';
import {
  CAPTION_LINK,
  CopyTextButton,
  SEARCH_MARK_CLASS,
  ShellLink,
  SourceCaption,
} from '../../../shared';
import { MarkdownText } from '../content/markdown-text';
import { sourcesBefore } from '../content/source-link';
import { useFeedSelector, useOpenTab } from '../feed/feed-context';
import { useMessageMarkProps, useSeqMarkProps } from '../feed/search-target';
import {
  visualizationLanguages,
  VisualizationPlaceContext,
  type OpenVisualization,
} from '../inline-vis/inline-visualization';

import { CallFile } from './call-file';
import { ComposerPlacementContext } from './composer-placement';
import { Reasoning, ReasoningBody, ReasoningRoot } from './reasoning.aui';
import { ReplyErrorBlock } from './reply-error';
import { answerSeqProps } from './selection-actions';
import { useSourceCaption } from './source-caption';
import { feedKindOf, ThreadComponentsContext } from './thread-context';
import {
  useWarnUnknownToolValue,
  type WarnUnknownToolValue,
} from './tool-call-outcome';
import { ToolFallback } from './tool-fallback.aui';
import {
  isLaunchGroup,
  LaunchGroup,
  TurnChain,
  useTurnGroupBy,
} from './turn-chain';
import { thinkingOf, useHeldThought, useThought } from './use-thought';

/**
 * A card, a report or an event line of the feed: across the column, 8 px from its neighbours like any feed row;
 * a report and the document it names stand as two cards in a row.
 */
export const FeedPartMessage: FC = () => {
  const markProps = useMessageMarkProps();
  const { feedParts } = useShellServices().slots;
  return (
    <MessagePrimitive.Root
      data-slot="aui_feed-part"
      // A card or an event line is no message's text: no selection actions over it.
      data-aui-quote-selectable="false"
      {...markProps}
      className={cn('relative flex flex-col gap-2', SEARCH_MARK_CLASS)}
    >
      <MessagePrimitive.Parts components={feedParts} />
    </MessagePrimitive.Root>
  );
};

/** The block under a failed reply, with «Try again» where the server takes a retry. */
const MessageError: FC = () => (
  <MessagePrimitive.Error>
    <ReplyErrorBlock />
  </MessagePrimitive.Error>
);

/**
 * An answer's text: its visualization blocks offer "Open in panel" where the feed can open a tab,
 * by the same rule as a card's «Открыть».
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

  // Every text of a turn is found and marked by its own `seq`; the draft's has none.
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

/** The file `save_file` saved, right after its call: a picture is shown large. */
const TurnFile: FC = () => {
  const part = useAuiState((s) => s.part);
  const file = useMemo(() => feedFileOf(part), [part]);
  return file === null ? null : <CallFile file={file} size="large" />;
};

/** The calls of the message that wait for the user: they stand under the chain. */
const waitingCallsOf = (
  s: AssistantState,
  warn: WarnUnknownToolValue,
): string[] =>
  s.message.parts.flatMap((part) =>
    part.type === 'tool-call' &&
    outcomeOf(part, warn) === 'awaiting_confirmation'
      ? [part.toolCallId]
      : [],
  );

/**
 * Answered follows it — to its row when the chain is open, else to the chain's summary.
 */
function useFocusFollowsAnsweredCall() {
  const rootRef = useRef<HTMLDivElement>(null);
  const warn = useWarnUnknownToolValue();
  const waiting = useAuiState(useShallow((s) => waitingCallsOf(s, warn)));
  const focused = useRef<string | null>(null);

  useLayoutEffect(() => {
    const callId = focused.current;
    const root = rootRef.current;
    if (callId === null || root === null || waiting.includes(callId)) return;

    focused.current = null;

    if (
      document.activeElement !== null &&
      document.activeElement !== document.body
    ) {
      return;
    }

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

/** The activities of the assistant the message is about, by their current titles; a deleted one is not among them. */
function useMessageActivities() {
  const ids = useAuiState(
    (s): unknown => s.message.metadata.custom['activityIds'],
  );

  const tasks = useFeedSelector(
    ({ view }) => (view?.kind === 'thread' ? view.trackerTasks : null),
    null,
  );

  if (tasks === null || !Array.isArray(ids)) return [];

  return ids.flatMap(
    (id) =>
      tasks.find((task) => task.ledBy === 'assistant' && task.id === id) ?? [],
  );
}

/**
 * The assistant's name over what it did in a turn, one message per turn, then the activities the turn is about, each a
 * link that opens it in the panel; any other conversation's answers have none.
 */
const AssistantCaption: FC = () => {
  const assistant = useAssistant();
  const activities = useMessageActivities();

  const threadId = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.threadId : null),
    null,
  );

  if (assistant === null || assistant.threadId !== threadId) return null;

  return (
    <SourceCaption
      className="mb-1 flex flex-wrap gap-x-1"
      text={
        <>
          <span className="min-w-0 wrap-break-word">
            {assistant.name}
            {activities.length > 0 && <span aria-hidden> ·</span>}
          </span>
          {activities.map(({ id, title }, index) => (
            <span key={id} className="flex max-w-full min-w-0 gap-1">
              <ShellLink
                href={activityPath(threadId, id)}
                title={title}
                className={cn(CAPTION_LINK, 'min-w-0 truncate rounded-sm')}
              >
                {title}
              </ShellLink>
              {index < activities.length - 1 && <span aria-hidden>·</span>}
            </span>
          ))}
        </>
      }
    />
  );
};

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

  // "Ask aside" on a selection cuts its branch only after an answer without tool calls, and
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
      asChild
      {...markProps}
      {...answerSeqProps(selectionTakesAnswer === undefined ? null : answerSeq)}
    >
      <AnswerRoot
        className={cn(
          SEARCH_MARK_CLASS,
          // The band reaches 4 px past the message on each side, half the feed's 8 px gap; the margin keeps the layout.
          'data-search-target:-my-1 data-search-target:py-1',
        )}
      >
        {isBlank ? (
          <MessageError />
        ) : (
          <>
            {/* The answer starts at the column's text edge; its rows follow the turn's rhythm. Rows are UI, the
                answer's text sets its own Reading. */}
            <ChatMessageRow
              role="assistant"
              ref={contentRef}
              onFocus={onContentFocus}
              data-slot="aui_assistant-message-content"
            >
              <AssistantCaption />
              <MessagePrimitive.GroupedParts groupBy={groupBy}>
                {({ part, children }) => {
                  if (isLaunchGroup(part.type) && 'indices' in part) {
                    return <LaunchGroup group={part}>{children}</LaunchGroup>;
                  }

                  switch (part.type) {
                    case 'group-chain':
                      return (
                        <TurnChain group={part} thought={thought}>
                          {children}
                        </TurnChain>
                      );
                    case 'group-steps':
                      return <RunActivitySteps>{children}</RunActivitySteps>;
                    case 'group-reasoning': {
                      const running =
                        part.status.type === 'running' || isDraftReasoning;

                      return (
                        <ReasoningRoot streaming={running}>
                          <ReasoningBody
                            streaming={running}
                            timing={part.timing}
                          >
                            {children}
                          </ReasoningBody>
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
                      // A call's row draws its sources: the part itself shows nothing.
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
            </ChatMessageRow>

            {/* The row's place is kept while the answer is written, so the end of a reply does not shift the feed; a
              finished reply without text has no row at all («Reply without text»). Its first icon stands on the text's
              edge: the 28 px button centres a 16 px icon (36 and 20 px under a finger). */}
            <AuiIf condition={hasActionRow}>
              <AnswerFooter>
                <AssistantActionBar />
                <MessageTime />
              </AnswerFooter>
            </AuiIf>
          </>
        )}
      </AnswerRoot>
    </MessagePrimitive.Root>
  );
};

/**
 * The reasoning row of the draft while the model reasons counts its seconds itself, so the tick re-renders this row
 * alone, not the message or the feed; the first second reads «Reasoning».
 */

// A reply with no parts that is not being generated (e.g. the stub an error before the first token
// leaves) shows no row: only its error block, if any.
const isBlankReply = (s: AssistantState) =>
  s.message.parts.length === 0 && s.message.status?.type !== 'running';

/** The text of the final answer: the message's text parts without a step's intermediate text. */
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
 * The action bar stays rendered (and in Tab order) on every message while the agent is idle. Only the last
 * message shows it at rest; earlier ones reveal it on hover or focus within the message, and a coarse pointer always
 * shows it. Hidden by opacity only — never display:none or visibility:hidden.
 */
export const useActionBarVisibility = () =>
  actionVisibility(useAuiState((s) => s.message.isLast));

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

/** The history number of the turn's final answer without tool calls, the only boundary a branch takes. */
export const toolFreeSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  return custom['kind'] === 'answer' && typeof custom['answerSeq'] === 'number'
    ? custom['answerSeq']
    : null;
};

/**
 * "Quote" right after "Copy", on a message with text in a feed with a field: the
 * selection inside this message, else the whole text "Copy" takes, becomes the quote over the field — the keyboard's
 * path
 * to what the selection panel does.
 */
export const MessageQuote: FC = () => {
  const aui = useAui();
  const place = useContext(ComposerPlacementContext)?.quote ?? null;
  const messageId = useAuiState((s) => s.message.id);
  if (place === null) return null;

  return (
    <AuiIf condition={hasVisibleText}>
      <QuoteAction
        getText={() => answerTextOf(aui.message.getState().parts)}
        quote={(text) => place({ text, messageId })}
      />
    </AuiIf>
  );
};

const MessageTime: FC = () => (
  <TurnTimeCaption
    time={useMessageTiming()}
    running={useAuiState((s) => s.thread.isRunning)}
    last={useAuiState((s) => s.message.isLast)}
  />
);

/** No message of the feed has its actions while the feed's own agent works. */
const AssistantActionBar: FC = () => {
  const { AssistantActions, MessageLink } = useContext(ThreadComponentsContext);
  const visibility = useActionBarVisibility();
  return (
    <ActionBarPrimitive.Root hideWhenRunning asChild>
      <MessageActions className={visibility}>
        <MessageCopy />
        <MessageQuote />
        {MessageLink !== undefined && <MessageLink />}
        {AssistantActions !== undefined && <AssistantActions />}
      </MessageActions>
    </ActionBarPrimitive.Root>
  );
};
