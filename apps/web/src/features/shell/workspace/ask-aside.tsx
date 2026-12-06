'use client';

import { useState, type FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { LoaderCircle, MessageSquareQuote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  canFork,
  feedSeqOf,
  selectThreadId,
} from '@/features/chat/feed/to-feed';
import { appendQuote } from '@/features/chat/quote';
import {
  SELECTION_ACTION_CLASS,
  type SelectionAction,
} from '@/features/chat/thread/selection-actions';
import { messageTextOf } from '@/features/chat/thread/to-main-chat';
import { useForkThread } from '@/features/chat/thread/use-open-branch';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * "Ask aside" (improvements IM-05; composer-context SQ-03): a branch of the conversation on screen, cut after an
 * answer, opens as the beside conversation's tab of its panel with the quote in its field (feed-widgets
 * design-beside.md, KD-1, KD-4; AC-13.2).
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

/** The answer's history number when it is an answer without tool calls, the only boundary a branch takes (KD-3). */
export const toolFreeSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  return custom['kind'] === 'answer' && custom['toolFree'] === true
    ? feedSeqOf(s.message.id)
    : null;
};

type AskAside = {
  pending: boolean;
  /** Opens the branch cut after the answer `seq` with `quote` in its field; false when the fork was refused. */
  ask: (
    seq: number,
    quote: string,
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
    quote: string,
    opener: HTMLElement | null,
  ): Promise<boolean> => {
    setPending(true);
    const branch = await fork(threadId, { throughSeq: seq });
    setPending(false);
    // A refusal is logged and noticed by the fork; the tab does not open (FR-09).
    if (branch === null) return false;
    // The conversation stays on screen: its re-read brings the header's count of branches.
    void feed?.load();
    composerSeed.put(branch.id, { text: quote });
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
  const aside = useAskAside();

  if (seq === null || aside === null) return null;

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={aside.pending}
      onClick={(event) =>
        void aside.ask(seq, appendQuote('', startOf(text)), event.currentTarget)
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
export const AskAsideSelectionAction: SelectionAction = ({
  text,
  answerSeq,
  done,
}) => {
  const t = useTranslations('chat.aside');
  const aside = useAskAside();

  if (answerSeq === null || aside === null) return null;

  const ask = async (): Promise<void> => {
    // The panel leaves with the selection; Esc on the tab row has no opener to return to.
    if (await aside.ask(answerSeq, appendQuote('', text), null)) done();
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className={SELECTION_ACTION_CLASS}
      disabled={aside.pending}
      // The selection stays until the tab opens.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void ask()}
    >
      <AskAsideIcon pending={aside.pending} />
      {t('ask')}
    </Button>
  );
};
