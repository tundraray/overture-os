'use client';

import {
  useCallback,
  useEffect,
  useState,
  type ComponentType,
  type FC,
  type RefObject,
} from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { useAui } from '@assistant-ui/react';
import { Quote } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { appendQuote } from '@/features/chat/quote';
import { useShellServices } from '@/lib/shell/shell-services';
import { shellTargetElement } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';

/**
 * Selection actions (DS selection-actions; composer-context design-web.md KD-3): a panel of buttons over text selected
 * in one message of a feed. The variant is the set of buttons its place gives — "Main conversation" here, "Beside
 * conversation" from the shell.
 */

/**
 * A variant's buttons for the selected fragment; `done` hides the panel and clears the selection (state "Done").
 * `answerSeq` is the history number of the answer the selection lies in when "Ask aside" can cut a branch after it — an
 * answer of the conversation's own agent without tool calls (DC-3) — otherwise null.
 */
export type SelectionAction = ComponentType<{
  text: string;
  answerSeq: number | null;
  done: () => void;
}>;

/** The panel's buttons: `outline` `sm`, 40 px under a coarse pointer (DS selection-actions, "Variants & Sizes"). */
export const SELECTION_ACTION_CLASS = 'pointer-coarse:h-10 [&_svg]:size-3.5';

/** Props of a message's text: the only place a selection is taken from (DC-1); Esc in the panel focuses it. */
export const MESSAGE_TEXT_PROPS = {
  'data-message-text': '',
  tabIndex: -1,
} as const;

/** Marks the text of an answer "Ask aside" can cut a branch after (`answerSeq` of `SelectionAction`). */
export const answerSeqProps = (seq: number | null) =>
  seq === null ? {} : { 'data-answer-seq': String(seq) };

/**
 * Where the panel of a selection in the text just before it is put (KD-3): right after the text in the message's
 * root, so the panel is the next Tab stop after the text.
 */
export const SelectionActionsPlace: FC = () => (
  <div data-slot="selection-actions-place" />
);

/**
 * While the panel stands in a message, its root drops `content-visibility: auto`: that containment clips descendants
 * to the root's box and would cut the panel standing above the first line.
 */
export const SELECTION_HOST_CLASS =
  'has-[[data-slot=selection-actions]]:[content-visibility:visible]';

type Picked = {
  text: string;
  answerSeq: number | null;
  /** The selection's live range: the panel follows it while the feed scrolls. */
  range: Range;
  /** The message text the selection lies in. */
  owner: HTMLElement;
  /** The panel's place right after that text. */
  place: HTMLElement;
  /** Under a coarse pointer the browser's own menu stands above the selection: the panel goes under it. */
  below: boolean;
};

const textOf = (node: Node | null): HTMLElement | null =>
  (node instanceof Element
    ? node
    : (node?.parentElement ?? null)
  )?.closest<HTMLElement>('[data-message-text]') ?? null;

/** The selection when both its ends lie in one message text under `root`, otherwise null (DC-1). */
function pickedIn(root: HTMLElement): Picked | null {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0)
    return null;
  const text = selection.toString().trim();
  if (text === '') return null;
  const owner = textOf(selection.anchorNode);
  if (
    owner === null ||
    owner !== textOf(selection.focusNode) ||
    !root.contains(owner)
  )
    return null;
  const place = owner.nextElementSibling;
  if (
    !(place instanceof HTMLElement) ||
    place.dataset['slot'] !== 'selection-actions-place'
  )
    return null;
  const answerSeq = owner.dataset['answerSeq'];
  return {
    text,
    answerSeq: answerSeq === undefined ? null : Number(answerSeq),
    range: selection.getRangeAt(0),
    owner,
    place,
    below: window.matchMedia('(pointer: coarse)').matches,
  };
}

/**
 * The panel over a selection in a message of the feed under `root`: no focus taken, hidden with the selection, by
 * Esc and when the selection leaves the visible feed (DS selection-actions, "States").
 */
export function SelectionActions({
  root,
  Actions,
}: {
  root: RefObject<HTMLElement | null>;
  Actions: SelectionAction;
}) {
  const t = useTranslations('chat.selection');
  const [picked, setPicked] = useState<Picked | null>(null);

  const follow = useCallback(() => {
    const element = root.current;
    setPicked(element === null ? null : pickedIn(element));
  }, [root]);

  useEffect(() => {
    document.addEventListener('selectionchange', follow);
    return () => document.removeEventListener('selectionchange', follow);
  }, [follow]);

  const done = useCallback(() => {
    setPicked(null);
    document.getSelection()?.removeAllRanges();
  }, []);

  return (
    <PopoverPrimitive.Root
      open={picked !== null}
      onOpenChange={(open, details) => {
        if (open || picked === null) return;
        // Esc hides the panel and keeps the selection; from inside the panel focus goes back to the message text.
        if (
          details.reason === 'escape-key' &&
          picked.place.contains(document.activeElement)
        )
          picked.owner.focus({ preventScroll: true });
        setPicked(null);
      }}
    >
      {picked !== null && (
        <PopoverPrimitive.Portal container={picked.place}>
          <PopoverPrimitive.Positioner
            side={picked.below ? 'bottom' : 'top'}
            sideOffset={8}
            anchor={{
              getBoundingClientRect: () => picked.range.getBoundingClientRect(),
              contextElement: picked.owner,
            }}
            className="isolate z-50 data-anchor-hidden:invisible"
          >
            <PopoverPrimitive.Popup
              data-slot="selection-actions"
              role="toolbar"
              aria-label={t('label')}
              initialFocus={false}
              finalFocus={false}
              className="bg-popover text-popover-foreground flex items-start gap-1 rounded-md border p-1 shadow-md duration-(--duration-fast) ease-out data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none"
            >
              {/* A new selection starts with fresh buttons and no error line. */}
              <Actions
                key={picked.text}
                text={picked.text}
                answerSeq={picked.answerSeq}
                done={done}
              />
            </PopoverPrimitive.Popup>
          </PopoverPrimitive.Positioner>
        </PopoverPrimitive.Portal>
      )}
    </PopoverPrimitive.Root>
  );
}

/**
 * "Quote in message" (UXRD SQ-02): the fragment goes whole to the end of the field's text as a quote, the caret under
 * it, focus in the field; the chip, pills and files of the field stay, and nothing goes to the server (DC-2).
 */
export const QuoteInComposer: SelectionAction = ({ text, done }) => {
  const t = useTranslations('chat.selection');
  const aui = useAui();
  const { announcer } = useShellServices();
  // The beside conversation's own field inside its tab (feed-widgets design-beside.md, KD-5; FW-13).
  const target = useComposerFocusTarget();

  const quote = (): void => {
    aui.composer.setText(appendQuote(aui.composer.getState().text, text));
    done();
    // After the next paint the field holds the new text: the caret goes to its end, the line under the quote.
    requestAnimationFrame(() => {
      const field = shellTargetElement(target);
      if (!(field instanceof HTMLTextAreaElement)) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
    announcer.getState().announce('announce.quoteInComposer');
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className={SELECTION_ACTION_CLASS}
      // The selection stays until the quote is taken.
      onMouseDown={(event) => event.preventDefault()}
      onClick={quote}
    >
      <Quote aria-hidden />
      {t('toComposer')}
    </Button>
  );
};
