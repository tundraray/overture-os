'use client';

import { useState, type FC } from 'react';
import { useAuiState, type QuoteInfo } from '@assistant-ui/react';
import { LoaderCircle, MessageSquareQuote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { canFork, selectThreadId } from '@/features/chat/feed/to-feed';
import { toolFreeSeqOf } from '@/features/chat/thread/message.aui';
import {
  SELECTION_ACTION_CLASS,
  useSelectedFragment,
} from '@/features/chat/thread/selection-actions';
import { messageTextOf } from '@/features/chat/thread/to-main-chat';
import { useForkThread } from '@/features/chat/thread/use-open-branch';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * "Ask aside" (improvements IM-05; composer-context SQ-03): a branch of the conversation on screen, cut after an
 * answer, opens as the beside conversation's tab of its panel with the quote over its field (feed-widgets
 * design-beside.md, KD-1, KD-4; AC-13.2; composer-context KD-3).
 */

/** The longest quote put in the branch's field (IM-05). */
const QUOTE_MAX_LENGTH = 200;

/** The start of the answer on one line, at most 200 characters with «…» cut at a word boundary (IM-05). */
function startOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= QUOTE_MAX_LENGTH) return line;
  const head = line.slice(0, QUOTE_MAX_LENGTH - 1);
  const boundary = head.lastIndexOf(' ');
  return `${(boundary > 0 ? head.slice(0, boundary) : head).trimEnd()}…`;
}

type AskAside = {
  pending: boolean;
  /** Opens the branch cut after the answer `seq` with `quote` over its field; false when the fork was refused. */
  ask: (
    seq: number,
    quote: QuoteInfo,
    opener: HTMLElement | null,
  ) => Promise<boolean>;
};

/** The one path of "Ask aside" for the feed's conversation; null while it cannot be forked (improvements KD-7). */
function useAskAside(): AskAside | null {
  const { panel, composerSeed, announcer } = useShellServices();
  const threadId = useFeedSelector((state) => selectThreadId(state.view), null);
  const forkable = useFeedSelector((state) => canFork(state.view), false);
  const fork = useForkThread();
  const feed = useFeed();
  const [pending, setPending] = useState(false);

  if (threadId === null || !forkable) return null;

  const ask = async (
    seq: number,
    quote: QuoteInfo,
    opener: HTMLElement | null,
  ): Promise<boolean> => {
    setPending(true);
    const branch = await fork(threadId, { throughSeq: seq });
    setPending(false);
    // A refusal is logged and noticed by the fork; the tab does not open (FR-09).
    if (branch === null) return false;
    // The conversation stays on screen: its re-read brings the header's count of branches.
    void feed?.load();
    // The quote waits under the branch's target and stands over its field when the tab opens; never in its text.
    composerSeed.put(branch.id, { quote });
    // The branch takes the beside conversation's tab in place (AC-13.2); focus goes into its field on any width.
    panel.open(
      threadId,
      { kind: 'beside', threadId: branch.id },
      opener,
      'beside-composer',
    );
    announcer.getState().announce('announce.besideOpened');
    return true;
  };

  return { pending, ask };
}

const AskAsideIcon: FC<{ pending: boolean }> = ({ pending }) =>
  pending ? (
    <LoaderCircle className="animate-spin" aria-hidden />
  ) : (
    <MessageSquareQuote aria-hidden />
  );

/** "Ask aside" (IM-05) after "Copy" of an answer without tool calls: the quote is the answer's start. */
export const AskAsideButton: FC = () => {
  const t = useTranslations('chat.aside');
  const seq = useAuiState(toolFreeSeqOf);
  const text = useAuiState(messageTextOf);
  const messageId = useAuiState((s) => s.message.id);
  const aside = useAskAside();

  if (seq === null || aside === null) return null;

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={aside.pending}
      onClick={(event) =>
        void aside.ask(
          seq,
          { text: startOf(text), messageId },
          event.currentTarget,
        )
      }
    >
      <AskAsideIcon pending={aside.pending} />
      {t('ask')}
    </Button>
  );
};

/**
 * "Ask aside" of the selection actions (composer-context SQ-01, SQ-03): on a selection in an answer a branch can be
 * cut after (DC-3); the quote is the whole fragment.
 */
export const AskAsideSelectionAction: FC = () => {
  const t = useTranslations('chat.aside');
  const { quote, answerSeq } = useSelectedFragment();
  const aside = useAskAside();

  if (answerSeq === null || aside === null) return null;

  const ask = async (): Promise<void> => {
    // The panel leaves with the selection; Esc on the tab row has no opener to return to.
    if (await aside.ask(answerSeq, quote, null))
      document.getSelection()?.removeAllRanges();
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className={SELECTION_ACTION_CLASS}
      // The panel is the pointer's path: Tab does not reach it (selection-actions.md, Accessibility).
      tabIndex={-1}
      disabled={aside.pending}
      onClick={() => void ask()}
    >
      <AskAsideIcon pending={aside.pending} />
      {t('ask')}
    </Button>
  );
};
