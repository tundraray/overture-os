'use client';

import { createContext } from 'react';
import { useAui } from '@assistant-ui/react';
import { shellTargetElement } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';

/**
 * Puts text into the feed's field without sending it (mcp-app-frame.md, «Текст из виджета»): an empty field gets the
 * text, a filled one gets it on a new line after what was typed; focus goes into the field with the caret at the end.
 * Null in a feed without a field — the same feeds that take no quote (`PlaceQuoteContext`); a nested feed takes the
 * field of the conversation around it.
 */
type PlaceText = (text: string) => void;

export const PlaceTextContext = createContext<PlaceText | null>(null);

/** `PlaceText` of this thread's composer and its focus target. */
export function usePlaceText(): PlaceText {
  const aui = useAui();
  const target = useComposerFocusTarget();
  return (text) => {
    const typed = aui.composer.getState().text;
    const next = typed === '' ? text : `${typed}\n${text}`;
    aui.composer.setText(next);
    // After the next paint the field holds the new text.
    requestAnimationFrame(() => {
      const field = shellTargetElement(target);
      if (!(field instanceof HTMLTextAreaElement)) return;
      field.focus();
      field.setSelectionRange(next.length, next.length);
    });
  };
}
