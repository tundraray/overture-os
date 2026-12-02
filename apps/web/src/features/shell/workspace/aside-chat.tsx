'use client';

import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
  AssistantRuntimeProvider,
  useAui,
  useAuiState,
  type AssistantState,
} from '@assistant-ui/react';
import { LoaderCircle, MessageSquareQuote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Thread,
  type ThreadComponents,
} from '@/features/chat/thread/thread.aui';
import { Button } from '@/components/ui/button';
import {
  FeedProvider,
  useFeed,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedState, FeedStore } from '@/features/chat/feed/feed-store';
import {
  canFork,
  feedSeqOf,
  selectThreadId,
} from '@/features/chat/feed/to-feed';
import { useFeedRuntime } from '@/features/chat/feed/use-feed-runtime';
import { focusShellTarget } from '@/lib/focus';
import type { PanelTab } from '@/features/shell/workspace/panel-store';
import { threadPath } from '@/lib/shell-route';
import { useShellServices } from '../shell-actions';
import { ShellLink } from '@/components/shell-link';
import { ThreadNotice } from '@/components/thread-notice';
import { appendQuote } from '@/features/chat/quote';
import {
  SELECTION_ACTION_CLASS,
  SelectionActions,
  type SelectionAction,
} from '@/features/chat/thread/selection-actions';
import {
  messageTextOf,
  ToMainChatButton,
  ToMainSelectionAction,
} from './to-main-chat';
import { useForkThread } from './use-open-branch';

/**
 * The side chat (improvements design-web.md KD-1, Flow 1; UXRD IM-05, IM-06): a branch of the conversation cut after
 * an answer, shown on the panel's tab "Aside" while the conversation stays on screen. Its feed is a second
 * runtime over the branch's own store, as on an agent page; the live stream watches only the main conversation,
 * so the branch's answer arrives whole with its live change.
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

const threadIdOf = (state: FeedState): string | null =>
  selectThreadId(state.view);

/** The answer's history number when it is an answer without tool calls, the only boundary a side chat takes (KD-3). */
const toolFreeSeqOf = (s: AssistantState): number | null => {
  const custom = s.message.metadata.custom;
  return custom['kind'] === 'answer' && custom['toolFree'] === true
    ? feedSeqOf(s.message.id)
    : null;
};

/** The side chat's tab: the branch and the answer it was cut after (improvements KD-1). */
export type AsideTab = Extract<PanelTab, { kind: 'aside' }>;

type AskAside = {
  pending: boolean;
  /** Opens the side chat cut after the answer `seq` with `quote` in its field; false when the fork was refused. */
  ask: (
    seq: number,
    quote: string,
    opener: HTMLElement | null,
  ) => Promise<boolean>;
};

/**
 * The one path of "Ask aside" (IM-05; composer-context SQ-03) for the feed's conversation; null while it cannot be
 * forked (improvements KD-7).
 */
function useAskAside(): AskAside | null {
  const { panel, composerSeed, announcer } = useShellServices();
  const threadId = useFeedSelector(threadIdOf, null);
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
    // A new side chat replaces the branch on the same tab (AC-07.3).
    panel.open(
      threadId,
      { kind: 'aside', branchId: branch.id, throughSeq: seq },
      opener,
    );
    focusShellTarget('aside-composer');
    announcer.getState().announce('announce.asideOpened');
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
 * "Ask aside" of the selection actions (composer-context SQ-01, SQ-03): on a selection in an answer a side chat can be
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
      // The selection stays until the side chat opens.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void ask()}
    >
      <AskAsideIcon pending={aside.pending} />
      {t('ask')}
    </Button>
  );
};

const LINK_CLASS =
  'text-foreground self-start truncate rounded-sm text-sm leading-5 font-medium underline underline-offset-2';

/** "Copy" and, on an answer, "To main chat" (IM-06, IM-07); no "Ask aside" and no "Edit". */
const ASIDE_COMPONENTS: ThreadComponents = {
  AssistantActions: ToMainChatButton,
};

/**
 * The tab "Aside" (IM-06): the branch's title as a link to its page, its feed and composer, and the selection actions
 * over a selection in its messages (IM-07). The field takes the quote once and is its own focus target. A history that does
 * not load shows the main feed's notice. Keyed by the branch at its use, so a new side chat starts with a fresh runtime.
 */
export function AsideChatTab({ aside }: { aside: AsideTab }) {
  const { feeds } = useShellServices();
  const feed = useMemo(
    () => feeds.forThread(aside.branchId),
    [feeds, aside.branchId],
  );
  const runtime = useFeedRuntime(feed);
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <FeedProvider feed={feed}>
      <div
        ref={rootRef}
        data-slot="aside-chat"
        className="flex h-full min-h-0 flex-col gap-2"
      >
        <AsideTitle branchId={aside.branchId} />
        <div className="min-h-0 flex-1">
          <AssistantRuntimeProvider runtime={runtime}>
            <AsideThread branchId={aside.branchId} feed={feed} />
          </AssistantRuntimeProvider>
        </div>
        <SelectionActions root={rootRef} Actions={ToMainSelectionAction} />
      </div>
    </FeedProvider>
  );
}

/** The branch's title as a link to its page; nothing until its history is read. */
function AsideTitle({ branchId }: { branchId: string }) {
  const title = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.thread.title : null),
    null,
  );
  if (title === null) return null;
  return (
    <ShellLink href={threadPath(branchId)} className={LINK_CLASS}>
      {title}
    </ShellLink>
  );
}

function AsideThread({
  branchId,
  feed,
}: {
  branchId: string;
  feed: FeedStore;
}) {
  const aui = useAui();
  const { composerSeed } = useShellServices();
  const loaded = useFeedSelector((state) => state.loaded, false);
  const loadError = useFeedSelector((state) => state.loadError, null);

  // The tab moves between the panel and the drawer at 1024 px and mounts anew with a fresh runtime: the unsent
  // text goes back to the seed, and the new field takes it.
  useEffect(
    () => () => {
      const text = aui.composer.getState().text;
      if (text !== '') composerSeed.put(branchId, { text });
    },
    [aui, composerSeed, branchId],
  );

  const retry = async (): Promise<void> => {
    await feed.load();
    if (feed.getState().loaded) focusShellTarget('aside-composer');
  };

  if (!loaded && loadError === 'not_found')
    return <ThreadNotice variant="aside-not-found" />;
  if (!loaded && loadError === 'failed')
    return (
      <ThreadNotice variant="aside-load-error" onRetry={() => void retry()} />
    );
  return (
    <Thread
      components={ASIDE_COMPONENTS}
      historyPending={!loaded}
      textTarget={branchId}
      focusTarget="aside-composer"
    />
  );
}
