'use client';

import {
  createContext,
  useContext,
  useSyncExternalStore,
  type FC,
  type ReactNode,
} from 'react';
import { SelectionToolbarPrimitive, type QuoteInfo } from '@assistant-ui/react';
import { Quote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

/**
 * Selection actions (DS selection-actions; composer-context design-web.md KD-3): the library's panel over text selected
 * in one message of a feed, laid over the page and out of the Tab order. The variant is the set of buttons its place
 * gives — "Main conversation" or "Beside conversation" — as children.
 */

/** The panel's buttons: `outline` `sm`, 40 px under a coarse pointer (DS selection-actions, "Variants & Sizes"). */
export const SELECTION_ACTION_CLASS = 'pointer-coarse:h-10 [&_svg]:size-3.5';

/**
 * Puts a quote over the feed's field (SQ-02): a given quote replaces the field's; then the selection goes, focus goes into
 * the field and MC-1 is announced. Without a quote only the second half runs — the panel's quote is set by the library.
 * Null in a feed without a field: no panel and no "Quote" there.
 */
export type PlaceQuote = (quote?: QuoteInfo) => void;

export const PlaceQuoteContext = createContext<PlaceQuote | null>(null);

/** Marks an answer "Ask aside" can cut a branch after (DC-3): its history number on the message's root. */
export const answerSeqProps = (seq: number | null) =>
  seq === null ? {} : { 'data-answer-seq': String(seq) };

const subscribeToSelection = (onChange: () => void): (() => void) => {
  document.addEventListener('selectionchange', onChange);
  return () => document.removeEventListener('selectionchange', onChange);
};

const selectedText = (): string =>
  document.getSelection()?.toString().trim() ?? '';

/** The root of the message the selection starts in. */
const selectedMessage = (): HTMLElement | null => {
  const node = document.getSelection()?.anchorNode ?? null;
  const element =
    node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest<HTMLElement>('[data-message-id]') ?? null;
};

const selectedMessageId = (): string =>
  selectedMessage()?.dataset['messageId'] ?? '';

const selectedAnswerSeq = (): number | null => {
  const seq = selectedMessage()?.dataset['answerSeq'];
  return seq === undefined ? null : Number(seq);
};

const noSelection = (): string => '';
const noAnswer = (): number | null => null;

/**
 * The fragment under the panel for a variant's own button, as the library's quote takes it: the selection's text as the
 * browser copies it and the message it lies in; `answerSeq` is that message's history number when "Ask aside" can cut a
 * branch after it, otherwise null.
 */
export function useSelectedFragment(): {
  quote: QuoteInfo;
  answerSeq: number | null;
} {
  const text = useSyncExternalStore(
    subscribeToSelection,
    selectedText,
    noSelection,
  );
  const messageId = useSyncExternalStore(
    subscribeToSelection,
    selectedMessageId,
    noSelection,
  );
  const answerSeq = useSyncExternalStore(
    subscribeToSelection,
    selectedAnswerSeq,
    noAnswer,
  );
  return { quote: { text, messageId }, answerSeq };
}

/**
 * The panel (DS selection-actions, "Anatomy" and "States"): the library shows it only over a selection inside one message
 * of this thread, always above it, and takes it away with the selection or on any scroll; pressing it keeps the
 * selection, and it never takes focus.
 */
export function SelectionActions({ children }: { children: ReactNode }) {
  const t = useTranslations('chat.selection');
  return (
    <SelectionToolbarPrimitive.Root
      role="toolbar"
      aria-label={t('label')}
      data-slot="selection-actions"
      className="bg-popover text-popover-foreground flex items-start gap-1 rounded-md border p-1 shadow-md duration-(--duration-fast) ease-out animate-in fade-in-0 motion-reduce:animate-none"
    >
      {children}
    </SelectionToolbarPrimitive.Root>
  );
}

/** "Quote in message" (SQ-02): the library sets the fragment as the field's quote; the field takes focus. */
export const QuoteInComposer: FC = () => {
  const t = useTranslations('chat.selection');
  const place = useContext(PlaceQuoteContext);
  return (
    <SelectionToolbarPrimitive.Quote
      // The panel is the pointer's path: Tab does not reach it (selection-actions.md, Accessibility).
      tabIndex={-1}
      onClick={() => place?.()}
      render={
        <Button
          variant="outline"
          size="sm"
          className={SELECTION_ACTION_CLASS}
        />
      }
    >
      <Quote aria-hidden />
      {t('toComposer')}
    </SelectionToolbarPrimitive.Quote>
  );
};
